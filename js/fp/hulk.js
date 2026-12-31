/* global Dune2 */
/**
 * Battle damage on the burnt-out hulls left in the ground view: a track parted and
 * thrown off one end, armor blown open on both flanks, a bent flag staff, and plates
 * and links lying in the sand around the hull. Everything is built once, when the
 * tank is knocked out and merged into the hull's own mesh. The damage to the hull is
 * worked out once per model and variant; what lies on the ground is fitted to each wreck.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const ATTR = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['surf', 4], ['rim', 4], ['occ', 1]];
  const STRIDE = 20; // floats per vertex in the working layout

  function rng(seed) {
    let s = Math.imul(seed | 0, 0x9e3779b1) >>> 0;
    const f = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.r = (a, b) => a + f() * (b - a);
    f.sign = () => (f() < 0.5 ? -1 : 1);
    return f;
  }

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  /** Growable triangle soup in the armor layout. */
  class Soup {
    constructor(cap) {
      this.d = new Float32Array(Math.max(64, cap || 4096) * STRIDE);
      this.n = 0;
      this.m = { kind: 0, c: [0.1, 0.09, 0.05], wear: 0.3, occ: 1, lift: 0, uo: 0, vo: 0, tag: 0 };
      this.pieces = [];
    }
    room(k) {
      if ((this.n + k) * STRIDE <= this.d.length) return;
      const d = new Float32Array(Math.max(this.d.length * 2, (this.n + k) * STRIDE));
      d.set(this.d);
      this.d = d;
    }
    use(m) { Object.assign(this.m, m); return this; }
    vert(p, n, u, v) {
      const d = this.d, o = this.n++ * STRIDE, m = this.m;
      d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
      d[o + 3] = n[0]; d[o + 4] = n[1]; d[o + 5] = n[2];
      d[o + 6] = u; d[o + 7] = v;
      d[o + 8] = m.c[0]; d[o + 9] = m.c[1]; d[o + 10] = m.c[2];
      d[o + 11] = m.kind; d[o + 12] = m.wear; d[o + 13] = p[1] + m.lift; d[o + 14] = m.tag;
      d[o + 15] = d[o + 16] = d[o + 17] = d[o + 18] = 9;
      d[o + 19] = m.occ;
    }
    /** Flat triangle; `out`, when given, is the way it should face. */
    tri(A, B, C, out) {
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) return;
      nx /= l; ny /= l; nz /= l;
      if (out && nx * out[0] + ny * out[1] + nz * out[2] < 0) { const t = B; B = C; C = t; nx = -nx; ny = -ny; nz = -nz; }
      this.room(3);
      const d = this.d, m = this.m, sc = m.kind === 0 ? 1 / 3.2 : 0.5;
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      const side = ax >= ay && ax >= az, top = !side && ay >= az;
      const c0 = m.c[0], c1 = m.c[1], c2 = m.c[2], kind = m.kind, wear = m.wear, lift = m.lift, tag = m.tag, occ = m.occ, uo = m.uo, vo = m.vo;
      for (let i = 0; i < 3; i++) {
        const p = i === 0 ? A : i === 1 ? B : C, o = this.n++ * STRIDE;
        const u = side || top ? p[2] : p[0], v = top ? p[0] : p[1];
        d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
        d[o + 3] = nx; d[o + 4] = ny; d[o + 5] = nz;
        d[o + 6] = u * sc + uo; d[o + 7] = v * sc + vo;
        d[o + 8] = c0; d[o + 9] = c1; d[o + 10] = c2;
        d[o + 11] = kind; d[o + 12] = wear; d[o + 13] = p[1] + lift; d[o + 14] = tag;
        d[o + 15] = d[o + 16] = d[o + 17] = d[o + 18] = 9;
        d[o + 19] = occ;
      }
    }
    quad(A, B, C, E, out) { this.tri(A, B, C, out); this.tri(A, C, E, out); }
    /** Box about c with half extents along the axes X, Y, Z. */
    box(c, X, Y, Z, hx, hy, hz) {
      const F = [[X, Y, Z, hx, hy, hz], [Y, Z, X, hy, hz, hx], [Z, X, Y, hz, hx, hy]];
      for (const [N, U, V, a, b, e] of F) for (const s of [-1, 1]) {
        const o = add(c, N, s * a), q = (i, j) => add(add(o, U, i * b), V, j * e);
        this.quad(q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), [N[0] * s, N[1] * s, N[2] * s]);
      }
    }
    /** A sheet of thickness t over the grid G[i][j] of points, closed on all sides. */
    slab(G, t, edge) {
      const ni = G.length - 1, nj = G[0].length - 1;
      const N = G.map((row, i) => row.map((p, j) => norm(cross(sub(G[Math.min(ni, i + 1)][j], G[Math.max(0, i - 1)][j]), sub(row[Math.min(nj, j + 1)], row[Math.max(0, j - 1)])))));
      const H = G.map((row, i) => row.map((p, j) => add(p, N[i][j], -t)));
      for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
        const n = N[i][j];
        this.quad(G[i][j], G[i + 1][j], G[i + 1][j + 1], G[i][j + 1], n);
        this.quad(H[i][j], H[i + 1][j], H[i + 1][j + 1], H[i][j + 1], [-n[0], -n[1], -n[2]]);
      }
      const keep = Object.assign({}, this.m);
      if (edge) this.use(edge);
      const mid = G[ni >> 1][nj >> 1];
      const rim = (a, b, c, e, inner) => this.quad(G[a][b], G[c][e], H[c][e], H[a][b], sub(G[a][b], inner || mid));
      for (let i = 0; i < ni; i++) { rim(i, 0, i + 1, 0, G[i][1]); rim(i, nj, i + 1, nj, G[i][nj - 1]); }
      for (let j = 0; j < nj; j++) { rim(0, j, 0, j + 1, G[1][j]); rim(ni, j, ni, j + 1, G[ni - 1][j]); }
      this.m = keep;
    }
    /** Append vertices [a, b) of an armor geometry. */
    copy(src, a, b) {
      this.room(b - a);
      let off = 0;
      for (const [name, k] of ATTR) {
        const s = src.attributes[name].array;
        const d = this.d;
        for (let i = a, o = this.n * STRIDE + off; i < b; i++, o += STRIDE) for (let c = 0; c < k; c++) d[o + c] = s[i * k + c];
        off += k;
      }
      this.n += b - a;
    }
    /** Write this soup's share of one attribute into `a` from vertex `at` on. */
    put(a, at, off, k) {
      const d = this.d, n = this.n;
      let o = at * k, s = off;
      if (k === 3) for (let i = 0; i < n; i++, o += 3, s += STRIDE) { a[o] = d[s]; a[o + 1] = d[s + 1]; a[o + 2] = d[s + 2]; }
      else if (k === 4) for (let i = 0; i < n; i++, o += 4, s += STRIDE) { a[o] = d[s]; a[o + 1] = d[s + 1]; a[o + 2] = d[s + 2]; a[o + 3] = d[s + 3]; }
      else if (k === 2) for (let i = 0; i < n; i++, o += 2, s += STRIDE) { a[o] = d[s]; a[o + 1] = d[s + 1]; }
      else for (let i = 0; i < n; i++, s += STRIDE) a[o++] = d[s];
    }
    trim() { this.d = this.d.slice(0, this.n * STRIDE); return this; }
  }

  /**
   * Geometry of a damaged hull: the kept ranges of its source, what was added to them,
   * and `L`, what lies around this one wreck. The damaged hull itself is held only as
   * those ranges and additions, a fraction of its full size.
   */
  function assemble(THREE, B, L) {
    const g = new THREE.BufferGeometry(), { src, keep, S, bent } = B;
    let off = 0;
    for (const [name, k] of ATTR) {
      const a = new Float32Array((B.count + (B.loaded || 0) + L.n) * k), from = src.attributes[name].array;
      let o = 0;
      for (let r = 0; r < keep.length; r += 2) {
        const i0 = keep[r] * k, i1 = keep[r + 1] * k;
        if (i1 - i0 > 192) { a.set(from.subarray(i0, i1), o); o += i1 - i0; } else for (let i = i0; i < i1; i++) a[o++] = from[i];
      }
      S.put(a, B.kept, off, k);
      if (B.load) {
        const l = B.load.attributes[name].array;
        o = B.count * k;
        for (const h of B.held) { a.set(l.subarray(h.a * k, h.b * k), o); o += (h.b - h.a) * k; }
      }
      L.put(a, B.count + (B.loaded || 0), off, k);
      if (bent && (name === 'position' || name === 'normal')) {
        const q = name === 'position' ? 1 : 4;
        for (let i = 0; i < bent.length; i += 7) { const o = bent[i] * 3; a[o] = bent[i + q]; a[o + 1] = bent[i + q + 1]; a[o + 2] = bent[i + q + 2]; }
      }
      g.setAttribute(name, new THREE.BufferAttribute(a, k));
      off += k;
    }
    g.computeBoundingSphere();
    return g;
  }

  const IRON = { kind: 3, c: [0.072, 0.061, 0.051], wear: 0.5, occ: 0.95 };
  const GROUSER = { kind: 3, c: [0.09, 0.076, 0.064], wear: 1, occ: 1 };
  const TORN = { kind: 2, c: [0.16, 0.15, 0.14], wear: 0.6, occ: 1 };
  const VOID = { kind: 6, c: [0.002, 0.002, 0.002], wear: 0.3, occ: 0.2 };

  // ---------- reading a hull ----------

  /** The links of each track: [{ x, w, links: [{ i0, i1, z, y, s }] }]. */
  function tracksOf(geo) {
    const R = geo.attributes.run && geo.attributes.run.array, P = geo.attributes.position.array;
    if (!R) return [];
    const out = [];
    const n = R.length / 4;
    let T = null, L = null;
    for (let i = 0; i < n; i++) {
      if (R[i * 4 + 3] !== 1) { L = null; continue; }
      const s = R[i * 4 + 2];
      if (!L || L.s !== s) {
        if (!T || s < T.links[T.links.length - 1].s) out.push((T = { links: [], x0: Infinity, x1: -Infinity }));
        T.links.push((L = { i0: i, i1: i, z: R[i * 4], y: R[i * 4 + 1], s }));
      }
      L.i1 = i + 1;
      if (P[i * 3] < T.x0) T.x0 = P[i * 3];
      if (P[i * 3] > T.x1) T.x1 = P[i * 3];
    }
    for (const t of out) {
      t.x = (t.x0 + t.x1) / 2; t.w = t.x1 - t.x0 - 0.03;
      const K = t.links, m = K.length;
      t.pitch = K[1].s - K[0].s;
      K.forEach((l, i) => {
        const a = K[(i + m - 1) % m], b = K[(i + 1) % m], d = Math.hypot(b.z - a.z, b.y - a.y) || 1;
        l.dz = (b.z - a.z) / d; l.dy = (b.y - a.y) / d;
      });
      t.z0 = Math.min(...K.map((l) => l.z)); t.z1 = Math.max(...K.map((l) => l.z));
      t.y0 = Math.min(...K.map((l) => l.y)); t.y1 = Math.max(...K.map((l) => l.y));
    }
    return out;
  }

  const CELL = 0.08;
  /** Outermost surface of a hull seen from each flank, on a grid over (z, y). */
  function* flanks(geo) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, S = geo.attributes.surf.array;
    geo.computeBoundingBox();
    const b = geo.boundingBox, z0 = b.min.z - CELL, nz = Math.ceil((b.max.z - z0) / CELL) + 2, ny = Math.ceil(b.max.y / CELL) + 2;
    const side = () => ({ d: new Float32Array(nz * ny).fill(-9), t: new Int32Array(nz * ny).fill(-1), flat: new Float32Array(nz * ny), kind: new Uint8Array(nz * ny) });
    const F = { z0, nz, ny, s: [side(), side()], box: b };
    for (let i = 0; i < P.length / 3; i += 3) {
      if (i % 12000 === 11997) yield;
      const o = i * 3;
      const az = P[o + 2], ay = P[o + 1], ax = P[o];
      const bz = P[o + 5] - az, by = P[o + 4] - ay, bx = P[o + 3] - ax, cz = P[o + 8] - az, cy = P[o + 7] - ay, cx = P[o + 6] - ax;
      const det = bz * cy - cz * by;
      if (Math.abs(det) < 1e-7) continue;
      const i0 = Math.max(0, Math.ceil((az + Math.min(0, bz, cz) - z0) / CELL - 0.5)), i1 = Math.min(nz - 1, Math.floor((az + Math.max(0, bz, cz) - z0) / CELL - 0.5));
      const j0 = Math.max(0, Math.ceil((ay + Math.min(0, by, cy)) / CELL - 0.5)), j1 = Math.min(ny - 1, Math.floor((ay + Math.max(0, by, cy)) / CELL - 0.5));
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
        const pz = z0 + (k + 0.5) * CELL - az, py = (j + 0.5) * CELL - ay;
        const u = (pz * cy - cz * py) / det, v = (bz * py - pz * by) / det;
        if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
        const x = ax + u * bx + v * cx, c = j * nz + k;
        for (let q = 0; q < 2; q++) {
          const sg = q ? 1 : -1, f = F.s[q];
          if (x * sg > f.d[c]) { f.d[c] = x * sg; f.t[c] = i; f.flat[c] = N[o] * sg; f.kind[c] = S[i * 4]; }
        }
      }
    }
    return F;
  }

  /** The best stretch of flat plate on flank `sg` to blow open. */
  function* site(F, sg, U, mounts, want, R0) {
    const f = F.s[sg > 0 ? 1 : 0], floor = U.height * 0.12 + 0.25;
    for (let R = R0; R > 0.22; R *= 0.8) {
      const rz = Math.ceil((R * 1.4) / CELL), ry = Math.ceil((R * 1.0) / CELL);
      let best = null;
      for (let j = ry; j < F.ny - ry; j += 2) {
        const y = (j + 0.5) * CELL;
        if (y - R < floor) continue;
        yield;
        for (let i = rz; i < F.nz - rz; i += 3) {
          const c = j * F.nz + i, d = f.d[c];
          if (d < 0.2 || f.flat[c] < 0.85 || f.kind[c] > 1.5) continue;
          const z = F.z0 + (i + 0.5) * CELL;
          let score = -Math.abs(z - want) - Math.abs(y - U.height * 0.5) * 1.5 + d * 0.5;
          if (best && score <= best.score) continue;
          for (const m of mounts) {
            if (!m.arc || m.t.position.x * sg < -0.3) continue;
            const dz = z - m.t.position.z, dy = y - m.t.position.y;
            if (Math.hypot(dz, dy * 1.2) < R * 1.45 + 0.45) { score = -Infinity; break; }
            // Rather not hide the breach behind a gun barrel.
            if (dz < 0 && dz > -m.reach - 1 && Math.abs(dy) < R + 0.4) score -= 2.5;
          }
          if (score === -Infinity) continue;
          let bad = 0, tot = 0, sum = 0, cnt = 0;
          for (let b = -ry; b <= ry && bad <= 4; b++) for (let a = -rz; a <= rz; a++) {
            if ((a * a) / (rz * rz) + (b * b) / (ry * ry) > 1) continue;
            const e = c + b * F.nz + a, dd = f.d[e] - d;
            tot++;
            // Fittings standing proud are blown away with the plate; a step back or a gap rules the spot out.
            if (dd < -0.07 || dd > 0.14 || f.kind[e] === 3) bad++;
            else if (Math.abs(dd) < 0.02) (sum += f.d[e]), cnt++;
          }
          if (bad > 4 || cnt < tot * 0.6) continue;
          score -= bad * 0.3 + (1 - cnt / tot);
          if (!best || score > best.score) best = { score, x: (sg * sum) / cnt, y, z, R, sg, t: f.t[c] };
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Keep the part of polygon `poly` (vertices of STRIDE floats) on one side of a line in (z, y). */
  function clip(poly, az, ay, nz, ny) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const A = poly[i], B = poly[(i + 1) % poly.length];
      const da = (A[2] - az) * nz + (A[1] - ay) * ny, db = (B[2] - az) * nz + (B[1] - ay) * ny;
      if (da >= 0) out.push(A);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db), M = new Float32Array(STRIDE);
        for (let c = 0; c < STRIDE; c++) M[c] = A[c] + (B[c] - A[c]) * t;
        out.push(M);
      }
    }
    return out;
  }

  // ---------- the damaged hull ----------

  function breach(S, H, col, rnd) {
    const { x, y, z, R, sg } = H;
    // Point in the breach's frame: a along the hull, b up, o outward.
    const P = (a, b, o) => [x + sg * o, y + b, z + a];
    const out = [sg, 0, 0];
    const plate = { kind: 0, c: col, wear: 0.3, occ: 0.9, uo: rnd(), vo: rnd() };
    const K = H.ring, n = K.length;
    // The dark inside of the hull, with a couple of frames crossing it.
    const deep = Math.min(0.35, Math.abs(x) * 0.8);
    S.use(VOID);
    const back = K.map(([a, b]) => P(a, b, -deep));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, A = P(K[i][0] * 1.02, K[i][1] * 1.02, 0.005), B = P(K[j][0] * 1.02, K[j][1] * 1.02, 0.005);
      S.quad(A, B, back[j], back[i], [0, -(K[i][1] + K[j][1]), -(K[i][0] + K[j][0])]);
      S.tri(P(0, 0, -deep), back[i], back[j], out);
    }
    S.use({ kind: 3, c: [0.04, 0.036, 0.032], wear: 0.3, occ: 0.35 });
    const bar = (a0, b0, a1, b1, o, t) => {
      const A = P(a0, b0, o), B = P(a1, b1, o), Z = norm(sub(B, A)), Y = cross(out, Z);
      S.box(add(A, sub(B, A), 0.5), out, Y, Z, t, t, Math.hypot(...sub(B, A)) / 2);
    };
    bar(-R * 0.5, -R * 0.95, -R * 0.2, R * 0.95, -deep * 0.5, 0.03);
    bar(-R * 1.3, -R * 0.3, R * 1.3, R * 0.15, -deep * 0.7, 0.025);

    // Buckled lip around the opening, hiding the cut.
    const lip = K.map(() => rnd.r(0.02, 0.1) * (R / 0.4));
    const bite = K.map(() => rnd.r(0.86, 0.99));
    const inner = K.map(([a, b], i) => P(a * bite[i], b * bite[i], lip[i]));
    const outer = K.map(([a, b]) => { const k = rnd.r(1.15, 1.35); return P(a * k, b * k, -0.006); });
    S.use(plate);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      S.quad(inner[i], inner[j], outer[j], outer[i], out);
    }
    S.use(TORN);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [a, b] = K[i], [c, d] = K[j];
      S.quad(inner[i], inner[j], P(c * bite[j], d * bite[j], -0.01), P(a * bite[i], b * bite[i], -0.01), [0, -b - d, -a - c]);
    }
    // Ragged teeth left along the torn edge.
    S.use(Object.assign({}, plate, { occ: 0.75 }));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [a, b] = K[i], [c, d] = K[j];
      for (let q = 0; q < 2; q++) {
        const f0 = q / 2, f1 = f0 + 0.5, fm = f0 + rnd.r(0.1, 0.4), k = rnd.r(0.74, 0.95);
        const at = (f, m, o) => P((a + (c - a) * f) * m, (b + (d - b) * f) * m, o);
        const o0 = lip[i] + (lip[j] - lip[i]) * f0, o1 = lip[i] + (lip[j] - lip[i]) * f1;
        const A = at(f0, 1.02, o0 * 0.8), B = at(f1, 1.02, o1 * 0.8), C = at(fm, k, (o0 + o1) / 2 + rnd.r(-0.05, 0.08));
        S.tri(A, B, C, out);
        S.tri(A, B, C, [-sg, 0, 0]);
      }
    }
    // Petals of plate peeled outward by the blast inside.
    let i = Math.floor(rnd() * n);
    for (let used = 0; used < n - 1; ) {
      const span = Math.min(n - used, 2 + Math.floor(rnd() * 2));
      const A = K[i % n], B = K[(i + span) % n];
      const i0 = i;
      i += span; used += span;
      if (rnd() < 0.3) continue;
      const M = K[(i0 + (span >> 1)) % n];
      const dir = norm([0, M[1], M[0]]);
      const len = R * rnd.r(0.5, 1.0), bend = rnd.r(0.8, 2.0), twist = rnd.r(-0.5, 0.5), skew = rnd.r(-0.3, 0.3), blunt = rnd.r(0.6, 0.95);
      const G = [];
      let ra = 0, ro = 0;
      for (let s = 0; s <= 4; s++) {
        const t = s / 4, w = 1 - t * blunt;
        const row = [];
        for (let q = 0; q <= 2; q++) {
          const f = 0.5 + (q / 2 - 0.5) * w + skew * t;
          const ca = A[0] + (B[0] - A[0]) * f, cb = A[1] + (B[1] - A[1]) * f;
          const bulge = Math.sin(Math.PI * Math.min(1, Math.max(0, f))) * 0.12;
          row.push(P(ca * (1 + bulge) * 0.99 - dir[2] * ra, cb * (1 + bulge) * 0.99 - dir[1] * ra, 0.02 + ro + (q - 1) * twist * t * R * 0.4));
        }
        G.push(row);
        const ang = bend * (0.45 + 0.75 * t);
        ra += (Math.cos(ang) * len) / 4; ro += (Math.sin(ang) * len) / 4;
      }
      S.use(Object.assign({}, plate, { uo: rnd(), vo: rnd() }));
      S.slab(G, 0.022, TORN);
    }
  }

  const seen = new WeakMap();
  /** Worked through a little at a time when there is leisure, or all at once. */
  function* damage(geo, U, mounts, variant) {
    const rnd = rng(variant * 7 + Math.round(U.len * 100) + geo.attributes.position.count);
    const P = geo.attributes.position.array, S0 = geo.attributes.surf.array, C0 = geo.attributes.color.array;
    const count = P.length / 3;
    const drop = new Uint8Array(count / 3);
    const sg = variant & 1 ? 1 : -1, end = variant & 1 ? 1 : -1, sg0 = sg, end0 = end;

    // Part one track at one end, and the other, less badly, at the opposite end.
    const all = tracksOf(geo).filter((t) => t.links.length > 12), thrown = [];
    for (const [sg, end, major] of [[sg0, end0, true], [-sg0, -end0, false]]) {
      const T = all.find((t) => t.x * sg > 0);
      if (!T) continue;
    const K = T.links, m = K.length, at = (i) => K[((i % m) + m) % m];
    // Counter-clockwise in (z, y): forward in the list climbs the rear end.
    const step = end;
    let lo = -1, far = -Infinity;
    K.forEach((l, i) => { if (l.y < T.y0 + 0.12 && l.z * end > far) (far = l.z * end), (lo = i); });
    if (lo >= 0) {
      // Walk round the end until the run has levelled out on top.
      let k = 1;
      const tip = end > 0 ? T.z1 : -T.z0;
      while (k < m / 2) {
        const l = at(lo + step * k);
        if (l.dz < -0.93 && l.y > (T.y0 + T.y1) / 2 && tip - l.z * end > 0.15) break;
        k++;
      }
      const tall = T.y1 > 1.8;
      const back = Math.round((!major ? 0 : tall ? rnd.r(1.2, 2.0) : rnd.r(0.4, 0.9)) / T.pitch);
      k += back;
      if (k < m * 0.6) {
        let len = 0;
        for (let q = 1; q < k; q++) {
          const l = at(lo + step * q);
          for (let i = l.i0; i < l.i1; i += 3) drop[i / 3] = 1;
          len += T.pitch;
        }
        const a = at(lo);
        // The way back round the end from the upper break, as far as the outermost point.
        const over = [];
        for (let q = k; q > 0; q--) {
          const l = at(lo + step * q);
          over.push(l);
          if (l.z * end >= tip - 0.06) break;
        }
        thrown.push({ T, sg, end, len, lo: a, tip: tip * end, over, tall, major });
      }
    }
    }

    // Blow open each flank.
    yield;
    const F = seen.get(geo) || (yield* flanks(geo));
    seen.set(geo, F);
    yield;
    const R0 = Math.max(0.3, Math.min(0.52, U.height * 0.17));
    const holes = [];
    for (const s of [sg, -sg]) {
      const want = (s === sg ? 0.12 : -0.14) * U.len * end;
      const H = yield* site(F, s, U, mounts, want, s === sg ? R0 : R0 * 0.9);
      if (!H) continue;
      // A convex, uneven outline, so that it can be cut out of the plate.
      const n = 12, ph = rnd() * TAU, tilt = rnd.r(-0.3, 0.3), long = rnd.r(1.25, 1.45);
      H.ring = [];
      for (let i = 0; i < n; i++) {
        const a = ph + ((i + rnd.r(-0.3, 0.3)) / n) * TAU, ca = Math.cos(a), sa = Math.sin(a);
        // Squarer than an ellipse, as plate tears along its seams.
        const sq = (q) => Math.sign(q) * Math.pow(Math.abs(q), 0.85);
        const u = sq(ca) * H.R * long, v = sq(sa) * H.R * 0.95;
        H.ring.push([u * Math.cos(tilt) - v * Math.sin(tilt), u * Math.sin(tilt) + v * Math.cos(tilt)]);
      }
      H.edges = H.ring.map((p, i) => {
        const q = H.ring[(i + 1) % n], dz = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dz, dy);
        return [H.z + p[0], H.y + p[1], dy / l, -dz / l]; // outward normal
      });
      holes.push(H);
    }

    const S = new Soup(8000), keep = [];
    let zlo = Infinity, zhi = -Infinity;
    for (const H of holes) (zlo = Math.min(zlo, H.z - H.R * 1.6)), (zhi = Math.max(zhi, H.z + H.R * 1.6));
    const tmp = new Soup(3);
    let run0 = 0;
    const extra = [];
    for (let t = 0; t < count; t += 3) {
      if (t % 12000 === 11997) yield;
      let cut = drop[t / 3] === 1;
      const o = t * 3;
      if (!cut && !(P[o + 2] < zlo && P[o + 5] < zlo && P[o + 8] < zlo) && !(P[o + 2] > zhi && P[o + 5] > zhi && P[o + 8] > zhi)) for (const H of holes) {
        const lim = H.R * 1.6;
        const xa = P[o] * H.sg, xb = P[o + 3] * H.sg, xc = P[o + 6] * H.sg, d = Math.abs(H.x);
        if (Math.max(xa, xb, xc) < d - 0.5 || Math.min(xa, xb, xc) > d + 0.3) continue;
        if (Math.min(P[o + 2], P[o + 5], P[o + 8]) > H.z + lim || Math.max(P[o + 2], P[o + 5], P[o + 8]) < H.z - lim) continue;
        if (Math.min(P[o + 1], P[o + 4], P[o + 7]) > H.y + lim || Math.max(P[o + 1], P[o + 4], P[o + 7]) < H.y - lim) continue;
        if (S0[t * 4] === 3 && S0[t * 4 + 1] > 0.4) continue; // track links stay
        let outside = false;
        for (const [ez, ey, nz, ny] of H.edges) {
          if ((P[o + 2] - ez) * nz + (P[o + 1] - ey) * ny >= 0 && (P[o + 5] - ez) * nz + (P[o + 4] - ey) * ny >= 0 && (P[o + 8] - ez) * nz + (P[o + 7] - ey) * ny >= 0) { outside = true; break; }
        }
        if (outside) continue;
        tmp.n = 0; tmp.copy(geo, t, t + 3);
        let poly = [0, 1, 2].map((q) => tmp.d.slice(q * STRIDE, (q + 1) * STRIDE));
        for (const [ez, ey, nz, ny] of H.edges) {
          const piece = clip(poly, ez, ey, nz, ny);
          for (let q = 1; q + 1 < piece.length; q++) extra.push(piece[0], piece[q], piece[q + 1]);
          poly = clip(poly, ez, ey, -nz, -ny);
          if (poly.length < 3) break;
        }
        cut = true;
        break;
      }
      if (cut) { if (t > run0) keep.push(run0, t); run0 = t + 3; }
    }
    if (count > run0) keep.push(run0, count);
    S.room(extra.length);
    for (const v of extra) S.d.set(v, S.n++ * STRIDE);

    let col = [0.1, 0.09, 0.05];
    for (let i = 0; i < count; i++) if (S0[i * 4] === 0) { col = [C0[i * 3], C0[i * 3 + 1], C0[i * 3 + 2]]; break; }
    yield;
    for (const H of holes) { breach(S, H, [C0[H.t * 3], C0[H.t * 3 + 1], C0[H.t * 3 + 2]], rnd); yield; }
    S.trim();
    let kept = 0;
    for (let r = 0; r < keep.length; r += 2) kept += keep[r + 1] - keep[r];
    // Bend the flag staff over.
    let bent = null;
    if (U.staff) {
      bent = [];
      const [sx, sy, sz] = U.staff, base = sy - 0.5, a = rnd() * TAU, lean = rnd.r(0.8, 1.2);
      const ax = [Math.cos(a), 0, Math.sin(a)], c = Math.cos(lean), s = Math.sin(lean);
      const rot = (v) => { const k = cross(ax, v), dd = dot(ax, v) * (1 - c); return [0, 1, 2].map((i) => v[i] * c + k[i] * s + ax[i] * dd); };
      const N = geo.attributes.normal.array, d = S.d;
      const bend = (i, x, y, z, nx, ny, nz) => {
        if (Math.abs(x - sx) > 0.02 || Math.abs(z - sz) > 0.02 || y < base + 0.3 || y > base + 0.65) return;
        const p = rot([x - sx, (y - base) * 0.8, z - sz]);
        bent.push(i, sx + p[0], base + p[1], sz + p[2], ...rot([nx, ny, nz]));
      };
      for (let r = 0, o = 0; r < keep.length; r += 2) for (let i = keep[r]; i < keep[r + 1]; i++, o++) {
        if (S0[i * 4] === 2) bend(o, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
      }
      for (let i = 0, q = 0; i < S.n; i++, q += STRIDE) if (d[q + 11] === 2) bend(kept + i, d[q], d[q + 1], d[q + 2], d[q + 3], d[q + 4], d[q + 5]);
    }
    return { src: geo, keep, kept, S, count: kept + S.n, bent, thrown, holes, col, box: F.box, sg };
  }

  // ---------- what lies on the ground ----------

  /** Links laid along a path of points; `up` is the side the grousers face. */
  function chain(S, path, w, pitch, up, rnd) {
    // Resample the path at the link pitch.
    const pts = [path[0]];
    let carry = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], l = Math.hypot(...sub(b, a));
      let s = pitch - carry;
      while (s <= l) { pts.push(add(a, sub(b, a), s / l)); s += pitch; }
      carry = l - (s - pitch);
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const Z = norm(sub(pts[i + 1], pts[i]));
      const X = Math.abs(Z[1]) > 0.95 ? [1, 0, 0] : norm(cross([0, 1, 0], Z));
      let Y = cross(Z, X);
      if (dot(Y, up(i / pts.length)) < 0) Y = Y.map((v) => -v);
      const c = add(pts[i], sub(pts[i + 1], pts[i]), 0.5), k = rnd.r(0.7, 1.3);
      S.use(Object.assign({}, IRON, { c: IRON.c.map((v) => v * k) }));
      S.box(c, X, Y, Z, w / 2, 0.025, pitch * 0.43);
      S.use(GROUSER);
      S.box(add(add(c, Y, 0.045), Z, 0.03), X, Y, Z, w * 0.48, 0.025, 0.018);
      S.use(IRON);
      for (const s of [-1, 1]) S.box(add(c, X, (s * w) / 2), X, Y, Z, 0.015, 0.02, pitch * 0.25);
    }
  }

  /** A torn piece of armor plate lying at (x, z), one corner bent up and the far edge dug into the sand. */
  function shard(S, g, x, z, size, col, rnd) {
    const yaw = rnd() * TAU, c = Math.cos(yaw), s = Math.sin(yaw);
    const L = size * rnd.r(0.9, 1.3), W = size * rnd.r(0.6, 0.85), bend = rnd.r(0.1, 0.28) * size, cut = rnd.r(0.3, 0.8);
    const G = [];
    for (let i = 0; i < 5; i++) {
      const row = [], t = i / 4;
      for (let j = 0; j < 4; j++) {
        const q = j / 3 - 0.5;
        // One end is sheared off at a slant and ragged.
        const u = (t - 0.5) * L - (i === 4 ? (q + 0.5) * cut * L * 0.6 + rnd.r(0, 0.12) * L : 0), v = q * W * (i === 4 ? 0.85 : 1);
        const px = x + u * c - v * s, pz = z + u * s + v * c;
        const lift = Math.max(0, t + q * 0.5 - 0.45);
        row.push([px, g(px, pz) + 0.005 + 0.035 * t + bend * lift * lift * 2.2, pz]);
      }
      G.push(row);
    }
    S.use({ kind: 0, c: col, wear: 0.3, occ: 1, uo: rnd(), vo: rnd() });
    const a = S.n;
    S.slab(G, 0.035, TORN);
    S.pieces.push({ a, b: S.n, fly: true, size });
  }

  function litter(B, U, g, rnd) {
    const S = new Soup(9000);
    S.use({ lift: 0.5, tag: -1.5 });
    // Remember each run of links, so that it can be seen coming off.
    const lay = (path, w, pitch, up, kind) => {
      const a = S.n;
      chain(S, path, w, pitch, up, rnd);
      S.pieces.push({ a, b: S.n, kind, link: 36 });
    };
    const half = Math.max(-B.box.min.x, B.box.max.x);
    for (const W of B.thrown) {
      const { T, sg, end, lo } = W, x = T.x;
      // The lower run carries on out from under the hull and slews aside.
      const run = Math.abs(W.tip - lo.z) + (W.major ? Math.min(1.5, Math.max(1.0, W.len * 0.3)) : 0.7), slew = rnd.r(0.25, 0.6);
      const path = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16, pz = lo.z + end * run * t, px = x + sg * slew * t * t;
        const gy = g(px, pz) + 0.06;
        path.push([px, i === 0 ? Math.max(gy, lo.y) : gy + Math.max(0, lo.y - gy) * Math.max(0, 1 - t * 4) * 0.6, pz]);
      }
      lay(path, T.w, T.pitch, () => [0, -1, 0], 'trail');
      // On a tall track the upper run has come away altogether, baring the frame.
      if (!W.tall) {
        // The upper run slips off over the end and hangs down to the sand.
        const fall = W.over.map((l, i) => { const t = i / Math.max(1, W.over.length - 1); return [x + sg * 0.12 * t * t, l.y + 0.02, l.z + end * 0.1 * t]; });
        const last = fall[fall.length - 1], gy = g(last[0], last[2]) + 0.15, drop = Math.max(0.05, last[1] - gy);
        for (let i = 1; i <= 6; i++) { const t = i / 6; fall.push([last[0] + sg * 0.1 * t, last[1] - drop * t, last[2] + end * (0.12 * t + 0.1 * t * t)]); }
        const e = fall[fall.length - 1], tail = Math.min(0.9, Math.max(0.45, W.len * 0.18));
        for (let i = 1; i <= 5; i++) {
          const t = i / 5, px = e[0] + sg * 0.35 * t, pz = e[2] + end * tail * t;
          fall.push([px, g(px, pz) + 0.15 - 0.03 * t, pz]);
        }
        lay(fall, T.w, T.pitch, (t) => [0, 1 - t * 0.6, end * (0.2 + t * 1.5)], 'fall');
      }
    }
    // Plates blown out of the breaches, lying close under them.
    const k = Math.max(0.75, Math.min(1.2, U.len / 6));
    for (const s of [-1, 1]) {
      const H = B.holes.find((h) => h.sg === s);
      const zc = H ? H.z : rnd.r(-1, 1), edge = H ? Math.max(Math.abs(H.x), U.tread + U.treadW / 2) : half;
      shard(S, g, s * (edge + 0.75 * k), zc + rnd.r(-0.4, 0.4), rnd.r(0.75, 0.95) * k, B.col, rnd);
      shard(S, g, s * (edge + rnd.r(1.1, 1.5)), zc + rnd.sign() * rnd.r(0.9, 1.4), rnd.r(0.45, 0.6) * k, B.col, rnd);
      for (let i = 0; i < 3; i++) shard(S, g, s * (edge + rnd.r(0.4, 1.8)), zc + rnd.r(-1.8, 1.8), rnd.r(0.18, 0.3), B.col, rnd);
    }
    // Loose links beside the thrown track.
    const W = B.thrown[0];
    if (W) for (let i = 0; i < 3; i++) {
      const a = rnd() * TAU, px = W.T.x + W.sg * rnd.r(1.1, 1.7), pz = W.tip + W.end * rnd.r(-0.2, 1.4), l = W.T.pitch * (1 + Math.floor(rnd() * 3)) + 0.01;
      const q = (t) => { const X = px + Math.cos(a) * l * t, Z = pz + Math.sin(a) * l * t; return [X, g(X, Z) + 0.03, Z]; };
      const a0 = S.n;
      chain(S, [q(0), q(0.5), q(1)], W.T.w, W.T.pitch, () => [0, 1, 0], rnd);
      S.pieces.push({ a: a0, b: S.n, fly: true, size: 0.4 });
    }
    return S;
  }

  const cache = new WeakMap();
  const live = [];
  let job = null; // damage being worked out ahead: { src, v, work }

  function variants(src) {
    let V = cache.get(src);
    if (!V) cache.set(src, (V = []));
    return V;
  }
  const variantOf = (rnd) => (rnd() < 0.5 ? 0 : 1);

  const stats = { variants: 0, fitted: 0, ms: 0, fittedMs: 0, loads: 0, torn: 0 };
  const shareOf = (g) => (g.userData.tankKit && D.FPTankKit && D.FPTankKit.share ? D.FPTankKit.share(g) : null);
  /** All loads of a fitted model share one pair of variants. */
  const coreOf = (g) => { const s = shareOf(g); return s ? s.core : g; };
  const late = (obj) => !!(obj.parent && !obj.charred && D.FPTankKit && !D.FPTankKit.off && D.FPTankKit.waiting && D.FPTankKit.waiting(obj));
  function store(V, v, B, fitted, ms) {
    V[v] = B;
    stats.variants++; stats.ms += ms;
    if (fitted) { stats.fitted++; stats.fittedMs += ms; }
  }
  /** The load of this wreck, without what the breaches tore off. */
  function loaded(B, share) {
    const held = share.held.filter((h) => {
      const b = h.box;
      return !B.holes.some((H) => {
        const x0 = H.sg > 0 ? b[0] : -b[3], x1 = H.sg > 0 ? b[3] : -b[0], d = Math.abs(H.x);
        return x1 > d - 0.3 && x0 < d + 0.3 && b[2] < H.z + H.R * 1.2 && b[5] > H.z - H.R * 1.2 && b[1] < H.y + H.R * 0.9 && b[4] > H.y - H.R * 0.9;
      });
    });
    stats.loads += held.length; stats.torn += share.held.length - held.length;
    return Object.assign({}, B, { load: share.shared, held, loaded: held.reduce((n, h) => n + h.b - h.a, 0) });
  }

  function hullOf(obj) {
    const lod = obj.children[0];
    if (!lod || !lod.isLOD || obj.broken) return null;
    const src = coreOf((D.FPTankKit && D.FPTankKit.kitOf && D.FPTankKit.kitOf(obj)) || lod.levels[0].object.geometry);
    return src.attributes.rim && src.attributes.surf ? src : null;
  }

  /** Whether make() has the damage for this vehicle and seed to hand. */
  function ready(obj, seed) {
    const src = hullOf(obj);
    if (!src || !Number.isFinite(seed)) return true;
    if (late(obj)) return false;
    const V = cache.get(src);
    return !!(V && V[variantOf(rng(seed))]);
  }

  /**
   * Work out ahead the damage make() will give this vehicle, about `ms` milliseconds at
   * a time. True once it is ready. One is under way at a time.
   */
  function prepare(THREE, obj, seed, ms) {
    const src = hullOf(obj);
    if (!src || !Number.isFinite(seed)) return true;
    if (late(obj)) return false;
    const V = variants(src), v = variantOf(rng(seed));
    if (V[v]) return true;
    if (!job || job.src !== src || job.v !== v) job = { src, v, ms: 0, work: damage(src, obj.userData, D.FPWW1.mounts(obj), v) };
    const t0 = performance.now(), end = t0 + ms;
    for (;;) {
      const s = job.work.next();
      if (s.done) { store(V, v, s.value, src !== obj.children[0].levels[0].object.geometry, job.ms + performance.now() - t0); job = null; return true; }
      const t = performance.now();
      if (t > end) { job.ms += t - t0; return false; }
    }
  }
  const forget = () => { job = null; };

  function sweep() {
    for (let i = live.length - 1; i >= 0; i--) if (!live[i].obj.parent) { live[i].geo.dispose(); live.splice(i, 1); }
  }

  /** Break up a wreck whose final pose is set. `heightAt(x, z)` gives the ground. */
  function make(THREE, obj, heightAt, seed) {
    sweep();
    const lod = obj.children[0];
    if (!lod || !lod.isLOD || obj.broken) return null;
    const hull = lod.levels[0].object, share = shareOf(hull.geometry), src = share ? share.core : hull.geometry;
    if (!src.attributes.rim || !src.attributes.surf) return null;
    const rnd = rng(Number.isFinite(seed) ? seed : Math.floor(Math.random() * 1e6) + 1);
    const mounts = D.FPWW1.mounts(obj), U = obj.userData;
    const V = variants(src), v = variantOf(rnd);
    if (!V[v]) {
      let work = damage(src, U, mounts, v), ms = 0;
      if (job && job.src === src && job.v === v) (work = job.work), (ms = job.ms), (job = null);
      let s;
      const t0 = performance.now();
      do s = work.next(); while (!s.done);
      store(V, v, s.value, !!share, ms + performance.now() - t0);
    }
    const B = share ? loaded(V[v], share) : V[v];

    // A turret lifted off its ring and dropped back askew.
    for (const m of mounts) {
      if (m.arc) { m.gun.rotation.x = -rnd.r(0.1, 0.2); m.gun.rotation.y = rnd.r(-0.12, 0.12); continue; }
      m.t.rotation.order = 'YXZ';
      m.t.rotation.z = B.sg * rnd.r(0.13, 0.2);
      m.t.rotation.x = rnd.r(-0.1, 0.1);
      m.t.position.x = -B.sg * rnd.r(0.15, 0.25);
      m.t.position.y -= 0.03;
    }

    obj.updateMatrixWorld(true);
    const M = obj.matrixWorld, inv = M.clone().invert(), p = new THREE.Vector3();
    const g = (x, z) => {
      if (!heightAt) return U.height * 0.12;
      p.set(x, 0, z).applyMatrix4(M);
      p.y = heightAt(p.x, p.z);
      return p.applyMatrix4(inv).y;
    };
    // One mesh with the hull, so the wreck costs no extra draw calls.
    const from = B.count + (B.loaded || 0);
    const L = litter(B, U, g, rnd), geo = assemble(THREE, B, L);
    hull.geometry = geo;
    live.push({ obj, geo });
    if (obj.addEventListener) obj.addEventListener('removed', () => geo.dispose());
    obj.broken = { holes: B.holes.length, thrown: B.thrown.length, from, sg: B.sg,
      at: B.holes.map((H) => [H.x, H.y, H.z, H.R]), pieces: L.pieces.map((q) => Object.assign(q, { a: q.a + from, b: q.b + from })) };
    return obj.broken;
  }

  D.FPHulk = { stats, make, sweep, ready, prepare, forget };
})(typeof window !== 'undefined' ? window : globalThis);
