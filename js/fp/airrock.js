/* global Dune2 */
/**
 * Weathered broken rock around the shelves, as seen from the ornithopter.
 *
 * The command terrain lays out its plates and loose stones as a few faceted prisms. For the
 * flight only, each of them is rebuilt in the same place and at about the same size: plates
 * get worn, chipped outlines, rounded shoulders, bedding ledges and relief on their tops, and
 * loose stones take the photo-scanned shapes of js/fp/stones.js, bedded into the ground with
 * contact shade and, for the small ones, a soft cast shadow. The shared meshes are hidden
 * while these are shown and are never changed, so soldiers still walk round the same stones.
 * Boulders of the rim cliffs keep their own shapes and material.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 200; // meters per merged mesh
  const SMALL_REACH = 250; // meters at which the smallest stones have sunk away
  const SHADE_REACH = 230;
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

  // ---------- scanned surfaces already in the game ----------
  const images = {};
  let arrived = null;
  const FILES = { nor: 'stones_nor', arm: 'stones_arm', rel: 'bedrelief_nor' };
  if (typeof Image !== 'undefined' && typeof document !== 'undefined' && document.baseURI) {
    for (const k in FILES) {
      const im = new Image();
      im.onload = () => { images[k] = im; if (arrived) arrived(); };
      im.src = new URL('assets/fp/' + FILES[k] + '.jpg', document.baseURI).href;
    }
  }
  let shared = null;
  function textures(THREE) {
    if (shared) return shared;
    const flat = (r, g, b) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t; };
    shared = { tRkN: { value: flat(128, 255, 128) }, tRkA: { value: flat(128, 205, 128) }, tRkR: { value: flat(128, 128, 128) }, uRkOn: { value: new THREE.Vector2() } };
    const make = (im, wrap) => {
      const t = new THREE.Texture(im);
      t.flipY = wrap; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
      if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      return t;
    };
    arrived = () => {
      const on = shared.uRkOn.value;
      if (!on.x && images.nor && images.arm) { shared.tRkN.value = make(images.nor, false); shared.tRkA.value = make(images.arm, false); on.x = 1; }
      if (!on.y && images.rel) { shared.tRkR.value = make(images.rel, true); on.y = 1; }
    };
    arrived();
    return shared;
  }

  // ---------- growable vertex store ----------
  function store(cap) {
    const S = { n: 0, m: 0, cap, icap: cap * 6 };
    const alloc = (c, ic) => {
      const grow = (T, a, k) => { const b = new T(k); if (a) b.set(a); return b; };
      S.p = grow(Float32Array, S.p, c * 3); S.nr = grow(Int8Array, S.nr, c * 4);
      S.st = grow(Uint8Array, S.st, c * 4); S.rk = grow(Float32Array, S.rk, c * 4); S.sk = grow(Float32Array, S.sk, c * 4);
      S.i = grow(Uint32Array, S.i, ic); S.cap = c; S.icap = ic;
    };
    alloc(cap, cap * 6);
    S.room = (v, i) => { if (S.n + v > S.cap || S.m + i > S.icap) alloc(Math.max(S.cap * 2, S.n + v), Math.max(S.icap * 2, S.m + i)); };
    return S;
  }
  function vert(S, x, y, z, tone, ao, dust, kind, above, soft, reach, seed, u, v, cx, cz) {
    const n = S.n++, a = n * 3, b = n * 4;
    S.p[a] = x; S.p[a + 1] = y; S.p[a + 2] = z;
    S.st[b] = tone * 255; S.st[b + 1] = sat(ao) * 255; S.st[b + 2] = sat(dust) * 255; S.st[b + 3] = kind * 127;
    S.rk[b] = above; S.rk[b + 1] = soft; S.rk[b + 2] = reach; S.rk[b + 3] = seed;
    S.sk[b] = u; S.sk[b + 1] = v; S.sk[b + 2] = cx; S.sk[b + 3] = cz;
    return n;
  }
  function pack(src, n, k) {
    const o = new Int16Array(n), f = k.map((v) => 32767 / v);
    for (let i = 0; i < n; i++) o[i] = Math.round(clamp(src[i] * f[i & 3], -32767, 32767));
    return o;
  }
  const acc = { a: new Float32Array(3 * 2048) };
  /** Smooth normals over the vertices [v0, S.n) and indices [i0, S.m). */
  function smooth(S, v0, i0) {
    const cnt = S.n - v0;
    if (acc.a.length < cnt * 3) acc.a = new Float32Array(cnt * 6);
    const A = acc.a, P = S.p, I = S.i;
    A.fill(0, 0, cnt * 3);
    for (let t = i0; t < S.m; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, o = v0 * 3;
      A[a - o] += nx; A[a - o + 1] += ny; A[a - o + 2] += nz;
      A[b - o] += nx; A[b - o + 1] += ny; A[b - o + 2] += nz;
      A[c - o] += nx; A[c - o + 1] += ny; A[c - o + 2] += nz;
    }
    for (let k = 0; k < cnt; k++) {
      const x = A[k * 3], y = A[k * 3 + 1], z = A[k * 3 + 2], l = 127 / (Math.sqrt(x * x + y * y + z * z) || 1), o = (v0 + k) * 4;
      S.nr[o] = Math.round(x * l); S.nr[o + 1] = Math.round(y * l); S.nr[o + 2] = Math.round(z * l);
      if (!S.nr[o] && !S.nr[o + 1] && !S.nr[o + 2]) S.nr[o + 1] = 127;
    }
  }

  // ---------- plates ----------
  /** What the shared prism of a plate holds: its outline, the plane of its top and its foot. */
  function readPlate(P) {
    const T = P.shape, m = T.length / 27;
    if (!(m >= 3) || m !== Math.floor(m)) return null;
    const ring = [];
    let sxx = 0, sxz = 0, szz = 0, sxy = 0, szy = 0, sy = 0, sx = 0, sz = 0, area = 0, cx = 0, cz = 0;
    for (let i = 0; i < m; i++) {
      const f = T[i * 6], t = T[12 * m + i * 6 + 1];
      const x = f[0] / 1.03, z = f[2] / 1.03;
      ring.push([x, z]);
      sx += t[0]; sz += t[2]; sy += t[1];
    }
    sx /= m; sz /= m; sy /= m;
    for (let i = 0; i < m; i++) {
      const t = T[12 * m + i * 6 + 1], x = t[0] - sx, z = t[2] - sz, y = t[1] - sy;
      sxx += x * x; sxz += x * z; szz += z * z; sxy += x * y; szy += z * y;
      const A = ring[i], B = ring[(i + 1) % m], c = A[0] * B[1] - B[0] * A[1];
      area += c; cx += (A[0] + B[0]) * c; cz += (A[1] + B[1]) * c;
    }
    const det = sxx * szz - sxz * sxz;
    let tx = 0, tz = 0;
    if (det > 1e-6) { tx = clamp((sxy * szz - szy * sxz) / det, -0.4, 0.4); tz = clamp((szy * sxx - sxy * sxz) / det, -0.4, 0.4); }
    if (Math.abs(area) < 1e-3) return null;
    return { ring, area: area / 2, cx: cx / (3 * area), cz: cz / (3 * area), tx, tz, y0: sy - tx * sx - tz * sz + 0.05, foot: T[0][1] };
  }

  /** The outline of a plate, worn round at its corners and bitten into here and there. */
  function wornOutline(Q, r, gn, ox, oz) {
    const ring = Q.area > 0 ? Q.ring : Q.ring.slice().reverse();
    const m = ring.length, len = [0];
    for (let i = 0; i < m; i++) { const A = ring[i], B = ring[(i + 1) % m]; len.push(len[i] + Math.hypot(B[0] - A[0], B[1] - A[1])); }
    const L = len[m], N = clamp(Math.round(L / 1.15), 14, 30);
    let X = new Float32Array(N), Z = new Float32Array(N);
    for (let k = 0, i = 0; k < N; k++) {
      const s = (k / N) * L;
      while (i < m - 1 && len[i + 1] < s) i++;
      const A = ring[i], B = ring[(i + 1) % m], t = (s - len[i]) / (len[i + 1] - len[i] || 1);
      X[k] = mix(A[0], B[0], t); Z[k] = mix(A[1], B[1], t);
    }
    const passes = clamp(Math.round((1.3 / (L / N)) ** 2 * 1.5), 2, 5);
    for (let p = 0; p < passes; p++) {
      const X2 = new Float32Array(N), Z2 = new Float32Array(N);
      for (let k = 0; k < N; k++) {
        const a = (k + N - 1) % N, b = (k + 1) % N;
        // Sharp corners wear fastest; straighter runs keep more of their line.
        const ux = X[k] - X[a], uz = Z[k] - Z[a], vx = X[b] - X[k], vz = Z[b] - Z[k];
        const turn = 1 - (ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1);
        const w = p === 0 ? 0.25 : 0.1 + 0.15 * sstep(0.02, 0.2, turn);
        X2[k] = X[k] * (1 - 2 * w) + (X[a] + X[b]) * w; Z2[k] = Z[k] * (1 - 2 * w) + (Z[a] + Z[b]) * w;
      }
      X = X2; Z = Z2;
    }
    // Acute tips are broken back over a couple of meters.
    const span = clamp(Math.round(2.2 / (L / N)), 1, 4);
    for (let p = 0; p < 3; p++) {
      const X2 = X.slice(), Z2 = Z.slice();
      for (let k = 0; k < N; k++) {
        const a = (k + N - span) % N, b = (k + span) % N;
        const ux = X[a] - X[k], uz = Z[a] - Z[k], vx = X[b] - X[k], vz = Z[b] - Z[k];
        const cosA = (ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1);
        if (ux * vz - uz * vx > 0) continue; // only outward corners
        const w = 0.22 * sstep(-0.3, 0.5, cosA);
        X2[k] = mix(X[k], (X[a] + X[b]) / 2, w); Z2[k] = mix(Z[k], (Z[a] + Z[b]) / 2, w);
      }
      for (let k = 0; k < N; k++) { const a = (k + N - 1) % N, b = (k + 1) % N; X[k] = X2[k] * 0.7 + (X2[a] + X2[b]) * 0.15; Z[k] = Z2[k] * 0.7 + (Z2[a] + Z2[b]) * 0.15; }
    }
    let A2 = 0;
    for (let k = 0; k < N; k++) { const b = (k + 1) % N; A2 += X[k] * Z[b] - X[b] * Z[k]; }
    const grow = clamp(Math.sqrt(Math.abs(Q.area) / Math.max(1e-3, A2 / 2)), 1, 1.3) * 1.02;
    // Knife-like splinters break off shorter and blunter.
    let mxx = 0, mxz = 0, mzz = 0;
    for (let k = 0; k < N; k++) { const x = X[k] - Q.cx, z = Z[k] - Q.cz; mxx += x * x; mxz += x * z; mzz += z * z; }
    const ang = 0.5 * Math.atan2(2 * mxz, mxx - mzz), ax = Math.cos(ang), az = Math.sin(ang);
    const mid = (mxx + mzz) / 2, dev = Math.hypot((mxx - mzz) / 2, mxz), asp = Math.sqrt((mid + dev) / Math.max(1e-4, mid - dev));
    if (asp > 2.4) {
      const ka = Math.max(0.72, Math.sqrt(2.4 / asp) ** 0.8), kb = Math.min(1.5, 1 / ka);
      for (let k = 0; k < N; k++) {
        const x = X[k] - Q.cx, z = Z[k] - Q.cz, u = (x * ax + z * az) * ka, v = (z * ax - x * az) * kb;
        X[k] = Q.cx + u * ax - v * az; Z[k] = Q.cz + u * az + v * ax;
      }
    }
    const R = Math.sqrt(Math.abs(Q.area) / Math.PI);
    // A few bites where pieces have broken away.
    const bites = [];
    for (let b = 0, nb = 1 + Math.floor(r() * 3); b < nb; b++) bites.push([r() * N, 1.2 + r() * 2.0, (0.2 + r() * 0.4) * Math.min(1.3, R / 2.5)]);
    const bite = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      let x = Q.cx + (X[k] - Q.cx) * grow, z = Q.cz + (Z[k] - Q.cz) * grow;
      const dx = x - Q.cx, dz = z - Q.cz, d = Math.hypot(dx, dz) || 1;
      let off = (gn((x + ox) / 4.5, (z + oz) / 4.5) * 0.8 + gn((x + ox) / 2.0 + 40, (z + oz) / 2.0) * 0.25) * Math.min(1.2, R / 3);
      let bt = 0;
      for (const [c, w, dep] of bites) { let e = Math.abs(k - c); e = Math.min(e, N - e); bt = Math.max(bt, dep * Math.max(0, 1 - (e / w) ** 2)); }
      bite[k] = bt;
      off = Math.max(-d * 0.4, off - bt);
      X[k] = x + (dx / d) * off; Z[k] = z + (dz / d) * off;
    }
    return { X, Z, N, R, bite };
  }

  function plate(S, P, env, r) {
    const Q = readPlate(P);
    if (!Q) return null;
    const { gn, gnd } = env;
    const O = wornOutline(Q, r, gn, P.x, P.z), { X, Z, N, R } = O;
    const top = (x, z) => P.y + Q.y0 + Q.tx * x + Q.tz * z;
    const G = new Float32Array(N), H = new Float32Array(N), NX = new Float32Array(N), NZ = new Float32Array(N), W = new Float32Array(N), B = new Float32Array(N), C = new Float32Array(N);
    const upper = Math.abs(Q.foot + 0.8) < 0.01; // a surviving bed lying on another plate
    const base = P.y + Q.foot;
    const wear = 0.35 + r() * 0.75, ledge = r() < 0.65 ? 0.35 + r() * 0.3 : -1, ledgeD = 0.15 + r() * 0.3, ph = r() * 100;
    let hmax = 0;
    for (let k = 0; k < N; k++) {
      const a = (k + N - 1) % N, b = (k + 1) % N;
      let ex = Z[b] - Z[a], ez = -(X[b] - X[a]); // outward for a ring turning from +x to +z
      const l = Math.hypot(ex, ez) || 1; ex /= l; ez /= l;
      const dx = X[k] - Q.cx, dz = Z[k] - Q.cz, d = Math.hypot(dx, dz) || 1;
      ex = ex * 0.6 + (dx / d) * 0.4; ez = ez * 0.6 + (dz / d) * 0.4;
      const l2 = Math.hypot(ex, ez) || 1;
      NX[k] = ex / l2; NZ[k] = ez / l2;
      const wx = P.x + X[k], wz = P.z + Z[k], t = top(X[k], Z[k]);
      let g = gnd(wx + NX[k] * 0.3, wz + NZ[k] * 0.3);
      if (upper) g = Math.max(g, base + 0.75);
      G[k] = g; H[k] = Math.max(0.12, t - g);
      hmax = Math.max(hmax, t - g);
      // How worn this stretch is: sheer in places, slumped in others.
      W[k] = sat(0.4 + gn(wx / 6 + ph, wz / 6) * 1.6) * wear;
      B[k] = ledge < 0 ? 0 : sstep(-0.15, 0.25, gn(wx / 5 + 9, wz / 5 + ph)) * ledgeD;
      C[k] = Math.max(0, gn(wx / 2.4 + 70, wz / 2.4 + ph) - 0.12) * 1.5 + O.bite[k] * 0.7;
    }
    const soft = upper ? 0 : env.soft(P.x, P.z);
    const seed = r();
    // A fracture runs across some tops.
    const fa = r() * 6.283, fx = Math.cos(fa), fz = Math.sin(fa), fo = (r() - 0.5) * R * 0.8, fd = r() < 0.55 ? 0.12 + r() * 0.16 : 0;
    const dome = 0.02 + r() * 0.06;
    const relief = (x, z) => {
      const wx = P.x + x, wz = P.z + z;
      let h = gn(wx / 4.5 + 13, wz / 4.5) * 0.22 + gn(wx / 2.2, wz / 2.2 + 21) * 0.06;
      if (fd) { const e = (x - Q.cx) * fx + (z - Q.cz) * fz - fo + gn(wx / 2, wz / 2) * 0.5; h -= fd * Math.max(0, 1 - Math.abs(e) / 0.7); h += e > 0 ? fd * 0.4 : 0; }
      return h;
    };
    const RINGS = 7;
    S.room(N * RINGS + 1, N * RINGS * 6);
    const v0 = S.n, i0 = S.m;
    const scale = clamp(R / 3, 0.55, 1.3);
    const put = (x, y, z, g, ao) => vert(S, P.x + x, y, P.z + z, P.tone, ao, P.dust, 1, y - g, soft, 0, seed, 0, 0, 0, 0);
    for (let k = 0; k < N; k++) {
      const x = X[k], z = Z[k], g = G[k], h = Math.min(H[k], 4), t = top(x, z), w = W[k], c = Math.min(C[k], 0.8);
      const dx = x - Q.cx, dz = z - Q.cz, d = Math.hypot(dx, dz) || 1;
      const hk = clamp(h / 1.0, 0.35, 1.5) * scale;
      const sh = (0.16 + w * 0.5) * hk + c * 0.45; // width of the worn shoulder
      const lim = (o) => Math.max(o, -d * 0.55);
      const at = (o) => { o = lim(o); return [x + NX[k] * o, z + NZ[k] * o]; };
      const jit = gn((P.x + x) / 2.0 + 3, (P.z + z) / 2.0) * 0.2 * scale;
      const lt = ledge < 0 ? 0.45 : ledge, bd = B[k] * hk;
      const drop = Math.min(h * 0.7, (0.14 + w * 0.32) * Math.min(1.4, hk) + c * 0.45);
      const low = t - drop;
      const yAt = (f) => mix(g, low, f);
      let q;
      // Foot, buried and spread.
      q = at(0.3 * hk + 0.1 + w * 0.2); put(q[0], Math.min(g, t) - 0.7, q[1], g, 0.6);
      // Where it leaves the ground.
      q = at(0.18 * hk + w * 0.25 + jit); put(q[0], Math.min(g, t - 0.1) + 0.02, q[1], g, 0.7);
      // Lower bed and the step back to the upper one.
      q = at(0.1 + jit * 0.6 + bd * 0.6); put(q[0], yAt(lt), q[1], g, 0.92);
      q = at(0.06 - bd * 0.6 + jit * 0.5 - w * 0.1); put(q[0], yAt(Math.min(0.92, lt + 0.14)), q[1], g, bd > 0.05 ? 0.82 : 0.95);
      // Shoulder and lip.
      q = at(0.12 - bd * 0.5 - sh * 0.3 + jit * 0.4); put(q[0], low + drop * 0.15, q[1], g, 1);
      q = at(0.12 - bd * 0.5 - sh); put(q[0], top(q[0], q[1]) - drop * 0.22 + relief(q[0], q[1]) * 0.5, q[1], g, 1);
      const f = 0.52, ix = Q.cx + (q[0] - Q.cx) * f, iz = Q.cz + (q[1] - Q.cz) * f, rl = relief(ix, iz);
      put(ix, top(ix, iz) + dome * 0.7 + rl, iz, g - 0.5, 1 + rl * 0.5);
    }
    const rc = relief(Q.cx, Q.cz);
    const c0 = put(Q.cx, top(Q.cx, Q.cz) + dome + rc, Q.cz, G[0] - 0.5, 1 + rc * 0.5);
    const I = S.i;
    for (let k = 0; k < N; k++) {
      const a = v0 + k * RINGS, b = v0 + ((k + 1) % N) * RINGS;
      for (let l = 0; l < RINGS - 1; l++) { I[S.m++] = a + l; I[S.m++] = a + l + 1; I[S.m++] = b + l; I[S.m++] = b + l; I[S.m++] = a + l + 1; I[S.m++] = b + l + 1; }
      I[S.m++] = a + RINGS - 1; I[S.m++] = c0; I[S.m++] = b + RINGS - 1;
    }
    smooth(S, v0, i0);
    // Keep the top reading as a bed rather than a cushion.
    const pl = Math.hypot(Q.tx, 1, Q.tz);
    for (let k = 0; k < N; k++) {
      const o = (v0 + k * RINGS + 5) * 4;
      const x = S.nr[o] / 127 - (Q.tx / pl) * 0.8, y = S.nr[o + 1] / 127 + 0.8 / pl, z = S.nr[o + 2] / 127 - (Q.tz / pl) * 0.8, l = 127 / Math.hypot(x, y, z);
      S.nr[o] = Math.round(x * l); S.nr[o + 1] = Math.round(y * l); S.nr[o + 2] = Math.round(z * l);
    }
    return { v0, n: S.n - v0, O, NX, NZ, H, upper, hmax, R };
  }

  // ---------- loose stones ----------
  const FINE = 16, SIDE = 17;
  function scanAt(s, u, v, out) {
    const fu = clamp(u, 0, 1) * FINE, fv = clamp(v, 0, 1) * FINE;
    const i = Math.min(FINE - 1, fu | 0), j = Math.min(FINE - 1, fv | 0), a = fu - i, b = fv - j, F = s.fine, o = (j * SIDE + i) * 3;
    for (let c = 0; c < 3; c++) out[c] = mix(mix(F[o + c], F[o + 3 + c], a), mix(F[o + SIDE * 3 + c], F[o + SIDE * 3 + 3 + c], a), b);
    return out;
  }
  /** A stand-in lump for when the scanned shapes are missing. */
  function lump(k) {
    const fine = new Float32Array(SIDE * SIDE * 3);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const a = (i / FINE) * 2 - 1, b = (j / FINE) * 2 - 1, r = Math.max(Math.abs(a), Math.abs(b)), th = Math.atan2(b, a);
      const phi = r * 1.75, w = 1 + 0.12 * Math.sin(th * 3 + k * 2) + 0.06 * Math.sin(th * 5 + k), o = (j * SIDE + i) * 3;
      fine[o] = Math.sin(phi) * Math.cos(th) * w; fine[o + 1] = Math.cos(phi) * 0.95; fine[o + 2] = Math.sin(phi) * Math.sin(th) * w * 0.85;
    }
    return { fine, ex: 1, ez: 0.85 };
  }

  const templates = new Map();
  /** One scanned stone on a grid of n cells, scaled to half extents of 1 and a height of 1. */
  function template(k, n, slab) {
    const key = k * 100 + n * 2 + (slab ? 1 : 0);
    let T = templates.get(key);
    if (T) return T;
    const scans = D.FPStones && D.FPStones.decode ? D.FPStones.decode() : null;
    const s = scans ? scans[k] : lump(k);
    const cnt = (n + 1) * (n + 1), pos = new Float32Array(cnt * 3), uv = new Float32Array(cnt * 2), q = [0, 0, 0];
    let hi = 0;
    for (let i = 1; i < s.fine.length; i += 3) hi = Math.max(hi, s.fine[i]);
    const cu = (k % 4) * 512, cv = Math.floor(k / 4) * 512;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n, v = j / n, o = j * (n + 1) + i;
      scanAt(s, u, v, q);
      if (n < 8) { // keep the bulk of the outline on coarse grids
        const e = 0.25 / n, t = [0, 0, 0], sum = [q[0] * 2, q[1] * 2, q[2] * 2];
        for (const [a, b] of [[e, 0], [-e, 0], [0, e], [0, -e]]) { scanAt(s, u + a, v + b, t); sum[0] += t[0]; sum[1] += t[1]; sum[2] += t[2]; }
        for (let c = 0; c < 3; c++) q[c] = (sum[c] / 6) * 1.05;
      }
      let x = q[0] / s.ex, y = q[1] / hi, z = q[2] / s.ez;
      if (slab && y > 0) {
        // Slabs keep a broader crown and steeper flanks than boulders.
        const f = 1 + 0.22 * sstep(0.15, 0.75, y);
        x *= f; z *= f; y = 1 - (1 - y) * (1 - y) * 0.55 - (1 - y) * 0.45;
      }
      pos[o * 3] = x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = z;
      uv[o * 2] = (cu + 16 + u * 480) / 2048; uv[o * 2 + 1] = (cv + 16 + v * 480) / 1024;
    }
    const idx = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + n + 2, a + 1, a + n + 1); }
    // Check the winding against the outward direction.
    let out = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      out += (uy * vz - uz * vy) * pos[a] + (uz * vx - ux * vz) * (pos[a + 1] + 0.5) + (ux * vy - uy * vx) * pos[a + 2];
    }
    if (out < 0) for (let t = 0; t < idx.length; t += 3) { const w = idx[t]; idx[t] = idx[t + 1]; idx[t + 1] = w; }
    T = { pos, uv, idx: Uint16Array.from(idx), cnt, n, ratio: hi / ((s.ex + s.ez) / 2) };
    templates.set(key, T);
    return T;
  }

  const fits = new Map();
  /** Half extents, centre and top of one of the shared prisms, in its own frame. */
  function fitOf(shape) {
    let F = fits.get(shape);
    if (F) return F;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y1 = -1e9;
    for (const v of shape) { if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0]; if (v[2] < z0) z0 = v[2]; if (v[2] > z1) z1 = v[2]; if (v[1] > y1) y1 = v[1]; }
    F = { a: (x1 - x0) / 2, b: (z1 - z0) / 2, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, top: y1 };
    fits.set(shape, F);
    return F;
  }

  function stone(S, P, env, r) {
    const F = fitOf(P.shape), { gnd } = env;
    const c = Math.cos(P.yaw), s = -Math.sin(P.yaw); // local x -> (c, s), local z -> (-s, c)
    // An ellipse of the same area as the prism's footprint.
    const a = F.a * P.sx * 0.9, b = F.b * P.sz * 0.9;
    const ox = F.cx * P.sx, oz = F.cz * P.sz;
    const x = P.x + ox * c - oz * s, z = P.z + ox * s + oz * c;
    const g = gnd(x, z);
    const h = clamp(P.y + F.top * P.sy - g, P.sy * 0.35, P.sy * 1.05) * 0.97;
    const rad = Math.max(a, b);
    const flat = h / rad < 0.5;
    const pick = r();
    const kind = flat ? [5, 6, 7, 3, 6][Math.floor(pick * 5)] : [0, 1, 2, 3, 4, 5][Math.floor(pick * 6)];
    const n = rad > 1.7 ? 8 : rad > 0.95 ? 6 : P.cast ? 4 : 3;
    const T = template(kind, n, flat);
    const e = Math.max(0.6, rad * 0.8);
    const gx = clamp((gnd(x + e, z) - gnd(x - e, z)) / (2 * e), -0.6, 0.6), gz = clamp((gnd(x, z + e) - gnd(x, z - e)) / (2 * e), -0.6, 0.6);
    // The prism's lean, gentled.
    const lx = -P.roll * 0.5, lz = P.pitch * 0.5;
    const soft = env.soft(x, z), seed = r();
    const reach = P.cast ? 0 : SMALL_REACH * (0.8 + 0.5 * sat(rad));
    // Ratio of the vertical to the horizontal stretch, carried in the length of the turn.
    const ratio = clamp((h / (T.ratio * Math.sqrt(a * b))), 0.3, 2.5);
    const kx = c * ratio, kz = s * ratio;
    S.room(T.cnt, T.idx.length);
    const v0 = S.n, i0 = S.m, sink = h * (0.06 + 0.06 * soft), lift = Math.max(1, 1.1 / h);
    for (let i = 0; i < T.cnt; i++) {
      const px = T.pos[i * 3], py = T.pos[i * 3 + 1], pz = T.pos[i * 3 + 2];
      const lxw = px * a, lzw = pz * b, wx = lxw * c - lzw * s, wz = lxw * s + lzw * c;
      let y = py * h - sink + (lx * lxw + lz * lzw) * sat(py) * 0.6;
      if (py < 0.05) y -= 0.12 + h * 0.25; // the rim runs on under the ground
      vert(S, x + wx, g + gx * wx + gz * wz + y, z + wz, P.tone, 0.7 + 0.3 * sat(py * 1.6), P.dust, 0, y * lift, soft, reach, seed, T.uv[i * 2], T.uv[i * 2 + 1], kx, kz);
    }
    for (let i = 0; i < T.idx.length; i++) S.i[S.m++] = v0 + T.idx[i];
    smooth(S, v0, i0);
    return { v0, n: S.n - v0, x, y: g, z, a, b, h, c, s, reach, soft };
  }

  // ---------- shade on the ground ----------
  function shadeStore() { return { p: [], a: [], b: [], i: [], n: 0 }; }
  function shadeStone(Q, o, cast) {
    const v0 = Q.n, sub = Math.max(o.a, o.b) > 1.2 ? 2 : 1;
    for (let j = 0; j <= sub; j++) for (let i = 0; i <= sub; i++) {
      Q.p.push(o.x, o.y, o.z);
      Q.a.push(i / sub, (j / sub) * 2 - 1, o.a, o.b);
      Q.b.push(Math.atan2(o.s, o.c), cast ? o.h : 0, mix(0.7, 1, o.soft), o.reach || 400);
      Q.n++;
    }
    for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) { const a = v0 + j * (sub + 1) + i; Q.i.push(a, a + sub + 1, a + 1, a + 1, a + sub + 1, a + sub + 2); }
    return { v0, n: Q.n - v0 };
  }
  function shadePlate(Q, P, o, gnd) {
    const v0 = Q.n, { X, Z, N } = o.O, step = N > 20 ? 2 : 1;
    let cnt = 0;
    for (let k = 0; k < N; k += step) {
      const h = clamp(o.H[k], 0, 2.5), w = 0.5 + h * 0.75, str = sstep(0.15, 0.8, h);
      for (const [off, amt] of [[-0.3, 1], [0.35, 0.85], [0.35 + w, 0]]) {
        const x = P.x + X[k] + o.NX[k] * off, z = P.z + Z[k] + o.NZ[k] * off;
        Q.p.push(x, gnd(x, z), z); Q.a.push(amt * str, 0, 0, 0); Q.b.push(0, 0, 0, -1); Q.n++;
      }
      cnt++;
    }
    for (let k = 0; k < cnt; k++) for (let l = 0; l < 2; l++) {
      const a = v0 + k * 3 + l, b = v0 + ((k + 1) % cnt) * 3 + l;
      Q.i.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { v0, n: Q.n - v0 };
  }

  // ---------- shaders ----------
  const VHEAD = `
    attribute vec4 rk0; attribute vec4 sk0; varying vec4 vRk; varying vec4 vSk; uniform vec4 uRkEye;
    vec4 rk, sk;`;
  // Packed as 16-bit integers.
  const VLIFT = `
    rk = rk0 * vec4(8.0, 1.0, 512.0, 1.0); sk = sk0 * vec4(1.0, 1.0, 4.0, 4.0);
    if (rk.z > 0.0) {
      float gone = smoothstep(rk.z * 0.7, rk.z, distance(position, uRkEye.xyz) * uRkEye.w);
      transformed.y -= gone * (max(rk.x, 0.0) + 0.4);
    }`;
  const FHEAD = `
    varying vec4 vRk; varying vec4 vSk; uniform sampler2D tRkN, tRkA, tRkR; uniform vec2 uRkOn; uniform vec4 uRkK;
    float rkAO = 1.0;
    // Scanned rock face: normal offset and height in standard deviations.
    vec4 rkRel(vec3 p, vec3 bw, vec3 dx, vec3 dy, float s) {
      vec3 q = p / s; dx /= s; dy /= s; vec4 r = vec4(0.0);
      if (bw.x > 0.0) { vec3 t = textureGrad(tRkR, q.zy, dx.zy, dy.zy).rgb; r += vec4(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0, t.z - 0.5) * bw.x; }
      if (bw.y > 0.0) { vec3 t = textureGrad(tRkR, q.xz, dx.xz, dy.xz).rgb; r += vec4(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0, t.z - 0.5) * bw.y; }
      if (bw.z > 0.0) { vec3 t = textureGrad(tRkR, q.xy, dx.xy, dy.xy).rgb; r += vec4(t.x * 2.0 - 1.0, t.y * 2.0 - 1.0, 0.0, t.z - 0.5) * bw.z; }
      r.w = clamp(r.w / 0.17, -2.2, 2.2);
      return r * uRkOn.y;
    }`;
  const FBODY = `
    vec3 q = vW;
    vec3 n = normalize(vWN);
    bool isCliff = false;
    float steep = 1.0 - smoothstep(0.5, 0.88, n.y);
    vec4 n1 = textureGrad(tN, q.xz / 410.0, odx / 410.0, ody / 410.0);
    vec4 n2 = textureGrad(tN, q.xz / 97.0 + 0.37, odx / 97.0, ody / 97.0);
    vec4 n3 = textureGrad(tN, (q.xz + q.y * 0.7) / 19.0 + 0.71, odx / 19.0, ody / 19.0);
    vec3 rc = uRock * mix(vec3(0.85, 0.86, 0.92), vec3(1.14, 1.05, 0.94), clamp(vSt.x * 0.6 + (n1.g - 0.2) * 0.8, 0.0, 1.0)) * (0.85 + 0.3 * n2.g);
    // Multisampling reads these past the edges of thin triangles; keep them in range.
    float above = clamp(vRk.x, -8.0, 8.0), sand = clamp(vRk.y, 0.0, 1.0);
    vec2 held_ = clamp(vSt.yz, 0.0, 1.0);
    float ratio = length(vSk.zw);
    vec3 N; float cav, tone, wrm = 0.0;
    vec2 sdx = dFdx(vSk.xy), sdy = dFdy(vSk.xy);
    float near = 1.0 - smoothstep(0.25, 0.9, gFoot);
    if (ratio > 0.1) {
      // Loose stone: the scan's own relief and tone.
      vec2 cs = vSk.zw / ratio;
      vec3 A = textureGrad(tRkA, vSk.xy, sdx, sdy).rgb;
      vec3 on = textureGrad(tRkN, vSk.xy, sdx, sdy).xyz * 2.0 - 1.0;
      on.y /= ratio;
      on = normalize(vec3(on.x * cs.x - on.z * cs.y, on.y, on.x * cs.y + on.z * cs.x));
      // Carry the scan's detail over onto the shape as built.
      N = normalize(mix(n, normalize(on + n * 0.6), uRkOn.x * 0.85));
      tone = (A.r - 0.5) * 2.2 * uRkOn.x;
      cav = clamp((A.g - 0.78) * 4.0, -1.6, 1.2) * uRkOn.x;
      wrm = (A.b - 0.5) * 0.5 * uRkOn.x;
      if (near > 0.0) {
        vec3 bw = pow(abs(n), vec3(4.0)); bw /= bw.x + bw.y + bw.z; bw = max(bw - 0.1, 0.0); bw /= bw.x + bw.y + bw.z;
        vec4 R = rkRel(q + vRk.w * 7.0, bw, wdx, wdy, 3.5);
        N = normalize(N + R.xyz * 1.0 * near);
        tone += R.w * 0.25 * near;
      }
    } else {
      const mat2 SR = mat2(0.877, 0.479, -0.479, 0.877);
      vec3 bw = pow(abs(n) + vec3(0.0, 0.12, 0.0), vec3(6.0)); bw /= bw.x + bw.y + bw.z; bw = max(bw - 0.1, 0.0); bw /= bw.x + bw.y + bw.z;
      vec4 a = vec4(0.0); vec3 dn = vec3(0.0);
      const float TS = 15.0, SS = 9.0;
      if (bw.y > 0.0) {
        vec2 tu = SR * q.xz / TS, tx = SR * odx / TS, ty = SR * ody / TS;
        a += tap(1.0, tu, tx, ty) * bw.y;
        vec2 ny = transpose(SR) * (tapN(1.0, tu, tx, ty) * vec2(1.0, -1.0));
        dn += vec3(ny.x, 0.0, ny.y) * bw.y;
      }
      // The flanks wear the same stone, with bedding laid through it.
      if (bw.x > 0.0) {
        vec2 u = vec2(q.z, -q.y) / SS, ux = wdx.zy / SS, uy = wdy.zy / SS;
        a += (0.5 + (mix(tap(1.0, u, ux, uy), tap(4.0, u * vec2(0.8, 0.7), ux * vec2(0.8, 0.7), uy * vec2(0.8, 0.7)), 0.4) - 0.5) * 1.35) * bw.x;
        vec2 nx = tapN(1.0, u, ux, uy) + tapN(4.0, u * vec2(0.8, 0.7), ux * vec2(0.8, 0.7), uy * vec2(0.8, 0.7)) * 0.6;
        dn += vec3(0.0, nx.y, nx.x) * bw.x;
      }
      if (bw.z > 0.0) {
        vec2 u = vec2(q.x, -q.y) / SS, ux = wdx.xy / SS, uy = wdy.xy / SS;
        a += (0.5 + (mix(tap(1.0, u, ux, uy), tap(4.0, u * vec2(0.8, 0.7), ux * vec2(0.8, 0.7), uy * vec2(0.8, 0.7)), 0.4) - 0.5) * 1.35) * bw.z;
        vec2 nz = tapN(1.0, u, ux, uy) + tapN(4.0, u * vec2(0.8, 0.7), ux * vec2(0.8, 0.7), uy * vec2(0.8, 0.7)) * 0.6;
        dn += vec3(nz.x, nz.y, 0.0) * bw.z;
      }
      vec4 R = rkRel(q + vRk.w * 11.0, bw, wdx, wdy, 12.0) * mix(0.45, 1.0, steep);
      tone = (a.r - 0.5) * 2.5 + R.w * 0.25;
      cav = (a.g - 0.5) * 2.5 + R.w * 0.4;
      wrm = a.b - 0.5;
      N = normalize(n + dn * 1.05 + R.xyz * 1.6);
      // Bedding: thin ledges that run level through the plate.
      float by = q.y * 2.6 + vRk.w * 5.0 + (n3.r - 0.5) * 1.5 + R.w * 0.12;
      float bed = textureGrad(tN, vec2(by * 0.06, (q.x + q.z) / 160.0), vec2(wdx.y * 0.16, 0.0), vec2(wdy.y * 0.16, 0.002)).g - 0.5;
      float bk = steep * (1.0 - smoothstep(0.15, 0.6, gFoot));
      tone += bed * 2.0 * bk;
      N = normalize(N + vec3(0.0, bed * 1.8 * bk, 0.0));
    }
    rc = warm(rc, wrm) * clamp(1.0 + tone * 0.5, 0.4, 1.7) * 0.97;
    rc *= mix(0.66, 1.06, smoothstep(-1.0, 0.75, cav));
    float up = 1.0 - steep;
    float dust = up * held_.y * smoothstep(0.3, 0.9, 0.5 - cav * 0.4 + n2.r * 0.4);
    rc = mix(rc, uSand * 0.72, clamp(dust, 0.0, 0.6));
    rc *= 0.5 + 0.5 * held_.x;
    // Sand and grit bank up against the foot and creep into its hollows.
    float hg = above + cav * 0.12 + (n3.g - 0.5) * 0.5;
    float foot = (1.0 - smoothstep(0.0, mix(0.25, 0.45, sand), hg)) * mix(0.3, 0.8, sand);
    vec3 under = mix(mix(uSand * 0.62, uRock * 0.95, 0.6), uSand * 0.9, sand) * clamp(1.0 + tone * 0.25, 0.7, 1.3);
    rc = mix(rc, under, foot);
    N = normalize(mix(N, vec3(0.0, 1.0, 0.0), foot * 0.55));
    diffuseColor.rgb = rc * vec3(1.02, 1.0, 0.95) * (ratio > 0.1 ? uRkK.y : uRkK.x) * mix(uRkK.z, 1.0, steep);
    gN = normalize(mix(N, n, soft * 0.6));
    rkAO = mix(0.85 - 0.15 * uRkK.w, 1.0 + 0.1 * uRkK.w, smoothstep(0.0, 0.5 + 0.5 * uRkK.w, above)) * mix(0.92 - 0.12 * uRkK.w, 1.04 + 0.06 * uRkK.w, smoothstep(-1.5, 0.8, cav));
    gSh = mix(0.92, 1.0, smoothstep(-1.8, 0.0, cav));
    gR = mix(0.97, 0.86, smoothstep(0.3, 1.2, tone) * (1.0 - foot)); gE = vec3(0.0);`;
  const FLIGHT = 'reflectedLight.indirectDiffuse *= rkAO; reflectedLight.indirectSpecular *= rkAO;';

  /** Splice the weathered surface into the flight's stone shader. False if an anchor is missing. */
  function splice(sh) {
    const f = sh.fragmentShader, v = sh.vertexShader;
    const a = f.indexOf('vec3 q = vW;'), end = 'gR = 0.95; gE = vec3(0.0);', b = f.indexOf(end);
    const L = 'reflectedLight.directDiffuse *= mix(0.25, 1.0, gSh);';
    if (a < 0 || b < a || !f.includes(L) || !v.includes('vSt = st;') || !v.includes('#include <begin_vertex>')) return false;
    sh.fragmentShader = (f.slice(0, a) + FBODY + f.slice(b + end.length)).replace('varying vec4 vSt;', 'varying vec4 vSt;' + FHEAD).replace(L, L + FLIGHT);
    sh.vertexShader = v.replace('varying vec4 vSt;', 'varying vec4 vSt;' + VHEAD).replace('vSt = st;', 'vSt = st; vSt.w *= 2.0; vRk = rk; vSk = sk;').replace('#include <begin_vertex>', '#include <begin_vertex>' + VLIFT);
    return true;
  }

  function material(THREE, src, U) {
    const m = new THREE.MeshStandardMaterial({ roughness: 1 });
    m.onBeforeCompile = (sh, r) => {
      src.onBeforeCompile.call(src, sh, r);
      Object.assign(sh.uniforms, U);
      if (!splice(sh)) console.warn('airrock: shader anchor missing');
    };
    m.customProgramCacheKey = () => 'fly-airrock';
    return m;
  }

  function shadeMaterial(THREE, U) {
    return new THREE.ShaderMaterial({
      uniforms: U, side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `
        attribute vec4 sa0; attribute vec4 sb0;
        uniform highp sampler2D tRkG; uniform vec4 uRkG; uniform vec4 uRkEye; uniform vec4 uRkSun; uniform vec4 uPA[4]; uniform float uPits;
        varying vec4 vQ; varying vec4 vE; varying vec3 vK;
        float gAt(vec2 p) {
          vec2 g = clamp((p + uRkG.y) / uRkG.x, vec2(0.0), uRkG.zw - 1.001);
          ivec2 i = ivec2(floor(g)); vec2 t = g - vec2(i);
          float a = texelFetch(tRkG, i, 0).r, d = texelFetch(tRkG, i + ivec2(1, 0), 0).r;
          float b = texelFetch(tRkG, i + ivec2(0, 1), 0).r, c = texelFetch(tRkG, i + ivec2(1, 1), 0).r;
          return t.x + t.y <= 1.0 ? a + (d - a) * t.x + (b - a) * t.y : c + (b - c) * (1.0 - t.x) + (d - c) * (1.0 - t.y);
        }
        void main() {
          vec4 sa = sa0 * 16.0, sb = sb0 * vec4(4.0, 16.0, 1.0, 512.0);
          float dist = distance(position, uRkEye.xyz);
          float R = min(sb.w < 0.0 ? 400.0 : sb.w, ${SHADE_REACH}.0 * (sb.w < 0.0 ? 1.6 : 1.0));
          float show = 1.0 - smoothstep(R * 0.6, R, dist * uRkEye.w);
          if (uPits > 0.5) for (int i = 0; i < 4; i++) if (uPA[i].z > 0.0) show *= smoothstep(uPA[i].z * 1.5, uPA[i].z * 2.5, distance(position.xz, uPA[i].xy));
          vec3 p = position;
          if (sb.w < 0.0) { vQ = vec4(0.0); vE = vec4(0.0); vK = vec3(sa.x * show, -1.0, 0.0); }
          else {
            vec2 f = uRkSun.xy, sd = vec2(-f.y, f.x), ax = vec2(cos(sb.x), sin(sb.x));
            float len = min(sb.y * uRkSun.z, 3.0);
            float m = max(sa.z, sa.w) * 1.5;
            float along = mix(-m, len + m, sa.x), across = sa.y * m;
            p.xz += f * along + sd * across;
            p.y = gAt(p.xz);
            vQ = vec4(along, across, len, show);
            vE = vec4(dot(ax, f), dot(ax, sd), sa.zw);
            vK = vec3(sb.z, sb.y > 0.0 ? uRkSun.w : 0.0, 0.0);
          }
          p.y += 0.04 + 0.0008 * dist;
          gl_Position = show > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec4 vQ; varying vec4 vE; varying vec3 vK; uniform vec4 uRkK;
        float ell(vec2 q) { return length(vec2(dot(q, vE.xy), dot(q, vec2(-vE.y, vE.x))) / vE.zw); }
        void main() {
          float k;
          // Multisampling reads these past the edges of thin triangles; shade must never brighten.
          if (vK.y < 0.0) { float e = clamp(vK.x, 0.0, 1.0); k = e * e * (0.36 + 0.14 * uRkK.w); }
          else {
            float d0 = ell(vQ.xy);
            float contact = ((1.0 - smoothstep(0.9, 1.25, d0)) * 0.26 + (1.0 - smoothstep(0.8, 1.5, d0)) * 0.16) * vK.x * (1.0 + 0.35 * uRkK.w);
            float t = clamp(vQ.x / max(vQ.z, 0.01), 0.0, 1.0);
            float d = ell((vQ.xy - vec2(t * vQ.z, 0.0)) / (1.0 - 0.3 * t));
            float w = 0.12 + 0.35 * t;
            float cast_ = (1.0 - smoothstep(1.0 - w, 1.0 + w, d)) * (1.0 - 0.55 * t * t) * vK.y;
            k = min(0.62, max(contact, cast_) + contact * 0.25 * cast_) * clamp(vQ.w, 0.0, 1.0);
          }
          k = clamp(k, 0.0, 0.62);
          gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 0.98, 0.92), 1.0);
        }`,
    });
  }

  // ---------- building ----------
  /** Heights of the drawn ground mesh. */
  function groundGrid(ground) {
    const vs = ground.kit.mesh || 2.5, pad = ground.kit.pad || 0, M = ground.U.uMap.value;
    const nx = Math.round((M.x + pad * 2) / vs) + 1, nz = Math.round((M.y + pad * 2) / vs) + 1;
    const h = new Float32Array(nx * nz);
    let filled = false;
    for (const o of ground.group.children) {
      if (o.material === ground.kit.stone || o === ground.kit.far || !o.geometry || !o.geometry.index) continue;
      const P = o.geometry.attributes.position.array;
      for (let i = 0; i < P.length; i += 3) {
        const a = Math.round((P[i] + pad) / vs), b = Math.round((P[i + 2] + pad) / vs);
        if (a >= 0 && b >= 0 && a < nx && b < nz) { h[b * nx + a] = P[i + 1]; filled = true; }
      }
    }
    if (!filled) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = ground.heightAt(i * vs - pad, j * vs - pad);
    const at = (x, z) => {
      const fx = clamp((x + pad) / vs, 0, nx - 1.001), fz = clamp((z + pad) / vs, 0, nz - 1.001);
      const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * nx + i;
      const a = h[k], d = h[k + 1], b = h[k + nx], c = h[k + nx + 1];
      return u + v <= 1 ? a + (d - a) * u + (b - a) * v : c + (b - c) * (1 - u) + (d - c) * (1 - v);
    };
    return { h, nx, nz, vs, pad, at };
  }

  const live = new WeakMap();

  function build(THREE, W) {
    const job = steps(THREE, W);
    let s;
    do s = job.next(); while (!s.done);
    return s.value;
  }
  const pending = new Map(); // stones cleared while their rocks were being built
  /** The same build a little at a time; each next() does a slice and the last returns the result. */
  function* steps(THREE, W) {
    const ground = W.ground;
    if (!ground.props || !ground.props.length || !W.mats || !W.mats.stone) return null;
    const t0 = performance.now();
    const { gn, rng } = D.CmdTerrain.util;
    const r = rng(5150);
    const grid = groundGrid(ground);
    const M = ground.U.uMap.value;
    const surf = ground.surfaceAt || (() => 'sand');
    const env = { gn, gnd: grid.at, soft: (x, z) => { const s = surf(x, z); return s === 'sand' ? 1 : s === 'pebbles' ? 0.55 : 0.1; } };
    const drop = W.tamed && W.tamed.dropAt;

    const gtex = new THREE.DataTexture(grid.h, grid.nx, grid.nz, THREE.RedFormat, THREE.FloatType);
    gtex.needsUpdate = true;
    const U = Object.assign({}, textures(THREE), {
      uRkEye: { value: new THREE.Vector4(0, 50, 0, 1) }, uRkK: { value: new THREE.Vector4(1.11, 1.12, 1.0, 0) },
      uRkSun: { value: new THREE.Vector4(1, 0, 2, 0.5) }, tRkG: { value: gtex }, uRkG: { value: new THREE.Vector4(grid.vs, grid.pad, grid.nx, grid.nz) },
    });
    const mat = material(THREE, W.mats.stone, U);
    const smat = shadeMaterial(THREE, { tRkG: U.tRkG, uRkG: U.uRkG, uRkEye: U.uRkEye, uRkSun: U.uRkSun, uRkK: U.uRkK, uPA: W.U.uPA || { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uPits: W.U.uPits || { value: 0 } });

    const cells = new Map(), kept = new Map();
    const cellOf = (x, z) => {
      const k = Math.floor((x + grid.pad) / CELL) * 1000 + Math.floor((z + grid.pad) / CELL);
      let C = cells.get(k);
      if (!C) cells.set(k, (C = { big: store(2048), small: store(1024), shade: shadeStore(), recs: [] }));
      return C;
    };
    const stats = { plates: 0, stones: 0, small: 0, kept: 0, tris: 0, shadeTris: 0, meshes: 0, ms: 0 };
    const recs = new Map(), late = [];
    pending.set(ground.kit, late);
    let seen = 0;
    for (const P of ground.props) {
      if ((++seen & 31) === 0) yield;
      if (P.gone || !P.arr || !P.shape) continue;
      const out = Math.max(-P.x, P.x - M.x, -P.z, P.z - M.y);
      let o = null, S = null, C = null;
      if (P.kind !== 2 && out < 10 && !(drop && drop(P.x, P.z) > 0.01)) {
        C = cellOf(P.x, P.z);
        S = P.cast ? C.big : C.small;
        o = P.kind === 1 ? plate(S, P, env, r) : stone(S, P, env, r);
      }
      if (!o) { let L = kept.get(P.arr); if (!L) kept.set(P.arr, (L = [])); L.push(P); stats.kept++; continue; }
      let sh = null;
      if (P.kind === 1) { stats.plates++; if (!o.upper && o.hmax > 0.3) sh = shadePlate(C.shade, P, o, grid.at); }
      else { if (P.cast) stats.stones++; else stats.small++; sh = shadeStone(C.shade, o, !P.cast || o.h < 0.7); }
      const rec = { S, v0: o.v0, n: o.n, C, sh };
      C.recs.push(rec); recs.set(P, rec);
    }

    const group = new THREE.Group();
    group.name = 'air-rock';
    const parts = [];
    const add = (g, m, cast, reach) => {
      g.computeBoundingBox(); g.computeBoundingSphere();
      const o = new THREE.Mesh(g, m);
      o.castShadow = cast; o.receiveShadow = m !== smat; o.matrixAutoUpdate = false;
      if (m === smat) { o.renderOrder = -2; g.boundingBox.expandByScalar(6); g.boundingSphere.radius += 6; }
      else if (cast) o.customDepthMaterial = W.mats.sunkStone;
      group.add(o);
      parts.push({ o, box: g.boundingBox, cast, reach });
      stats.meshes++;
      return o;
    };
    for (const C of cells.values()) {
      yield;
      for (const S of [C.big, C.small]) {
        if (!S.n) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(S.p.slice(0, S.n * 3), 3));
        g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(S.nr.slice(0, S.n * 4), 4), 3, 0, true));
        g.setAttribute('st', new THREE.BufferAttribute(S.st.slice(0, S.n * 4), 4, true));
        g.setAttribute('rk0', new THREE.BufferAttribute(pack(S.rk, S.n * 4, [8, 1, 512, 1]), 4, true));
        g.setAttribute('sk0', new THREE.BufferAttribute(pack(S.sk, S.n * 4, [1, 1, 4, 4]), 4, true));
        g.setIndex(new THREE.BufferAttribute(S.n < 65536 ? Uint16Array.from(S.i.subarray(0, S.m)) : S.i.slice(0, S.m), 1));
        stats.tris += S.m / 3;
        add(g, mat, S === C.big, S === C.big ? 0 : SMALL_REACH * 1.3);
        S.attr = g.attributes.position; S.p = S.nr = S.st = S.rk = S.sk = S.i = null;
      }
      const Q = C.shade;
      if (Q.n) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Q.p), 3));
        g.setAttribute('sa0', new THREE.BufferAttribute(pack(Q.a, Q.n * 4, [16, 16, 16, 16]), 4, true));
        g.setAttribute('sb0', new THREE.BufferAttribute(pack(Q.b, Q.n * 4, [4, 16, 1, 512]), 4, true));
        g.setIndex(Q.i);
        stats.shadeTris += Q.i.length / 3;
        add(g, smat, false, SHADE_REACH * 1.6);
        Q.attr = g.attributes.position; Q.sa = g.attributes.sa0; Q.sb = g.attributes.sb0;
      }
      Q.p = Q.a = Q.b = Q.i = null; C.recs = null;
    }
    // Rim boulders stay exactly as they were.
    for (const part of W.parts) {
      if (!part.stone) continue;
      const src = part.o.geometry.attributes, L = kept.get(src.position.array);
      if (!L) continue;
      let cnt = 0; for (const P of L) cnt += P.n;
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'st']) {
        const w = src[k].itemSize, a = new Float32Array(cnt * w); let o = 0;
        for (const P of L) { a.set(src[k].array.subarray(P.start * w, (P.start + P.n) * w), o); o += P.n * w; }
        g.setAttribute(k, new THREE.BufferAttribute(a, w));
      }
      let o = 0;
      for (const P of L) { recs.set(P, { attr: g.attributes.position, v0: o, n: P.n }); o += P.n; }
      add(g, W.mats.stone, part.cast, part.cast ? 0 : 260);
      yield;
    }
    // One mesh of each kind is drawn in the first frames wherever the camera looks, so that
    // every program is linked at takeoff.
    const first = [], kinds = new Set();
    for (const P of parts) { const k = P.o.material.uuid + P.cast; if (!kinds.has(k)) { kinds.add(k); first.push(P); } }
    stats.ms = performance.now() - t0;
    const R = { W, group, parts, first, early: 0, mat, smat, U, gtex, recs, stats, on: false, hidden: W.parts.filter((P) => P.stone) };
    live.set(ground.kit, R);
    if (pending.get(ground.kit) === late) pending.delete(ground.kit);
    for (const P of late) clear(ground.kit, P);
    return R;
  }

  function wipe(attr, v0, n) {
    attr.array.fill(0, v0 * 3, (v0 + n) * 3);
    attr.addUpdateRange(v0 * 3, n * 3);
    attr.needsUpdate = true;
  }
  /** A stone of the shared ground was cleared away. */
  function clear(kit, P) {
    const late = pending.get(kit);
    if (late) late.push(P);
    const R = live.get(kit), rec = R && R.recs.get(P);
    if (!rec) return;
    wipe(rec.attr || rec.S.attr, rec.v0, rec.n);
    if (rec.sh) {
      const Q = rec.C.shade, { v0, n } = rec.sh;
      Q.sa.array.fill(0, v0 * 4, (v0 + n) * 4); Q.sa.needsUpdate = true;
      for (let i = v0; i < v0 + n; i++) Q.sb.array[i * 4 + 3] = -1;
      wipe(Q.attr, v0, n);
      Q.sb.needsUpdate = true;
    }
    R.recs.delete(P);
  }

  const gap = (b, x, y, z) => Math.hypot(Math.max(b.min.x - x, 0, x - b.max.x), Math.max(0, y - b.max.y), Math.max(b.min.z - z, 0, z - b.max.z));
  let cur = null, cam = null, wait = 0;

  function show(R, on) {
    R.on = on; R.group.visible = on;
    for (const P of R.hidden) P.o.visible = !on;
    wait = 0;
  }
  function enter(R, scene, camera) {
    if (!R) return;
    cur = R; cam = camera;
    scene.add(R.group);
    R.early = 4;
    show(R, !api.off);
  }
  function leave() {
    if (!cur) return;
    if (cur.group.parent) cur.group.parent.remove(cur.group);
    cur.on = false; cur = cam = null;
  }
  /** Follow the light. k: 0 at sunset, 1 overcast. */
  function light(k, dull) {
    if (!cur) return;
    const s = cur.W.U.uSun.value, l = Math.hypot(s.x, s.z) || 1;
    cur.U.uRkK.value.w = sat(Math.max(k, dull));
    cur.U.uRkSun.value.set(-s.x / l, -s.z / l, Math.min(2.6, l / Math.max(0.2, s.y)), mix(0.45, 0.14, sat(k)) * (1 - sat(dull) * 0.8));
  }
  function update(dt, sunX, sunZ) {
    if (!cur) return;
    const R = cur;
    if (R.on === !!api.off) show(R, !api.off);
    if (!R.on) return;
    const c = cam.position, lens = clamp(Math.tan(((cam.fov || 70) * Math.PI) / 360) / 0.7002, 0.3, 1.2);
    R.U.uRkEye.value.set(c.x, c.y, c.z, lens);
    for (const P of R.hidden) P.o.visible = false;
    if (R.early > 0) {
      const on = --R.early > 0;
      for (const P of R.first) { P.o.frustumCulled = !on; if (on) { P.o.visible = true; P.o.castShadow = P.cast; } }
      wait = 0;
      if (on) return;
    }
    if ((wait -= dt) > 0) return;
    wait = 0.2;
    for (const P of R.parts) {
      if (P.reach) P.o.visible = gap(P.box, c.x, c.y, c.z) * lens < P.reach + 30;
      else if (P.cast) P.o.castShadow = gap(P.box, sunX, 0, sunZ) < 300;
    }
  }
  function probe(R) {
    if (!R) return [];
    const out = [];
    for (const m of [R.mat, R.smat]) { const P = R.parts.find((q) => q.o.material === m); if (P) out.push([P.o.geometry, m]); }
    return out;
  }
  function dispose(R) {
    if (!R) return;
    if (cur === R) leave();
    for (const P of R.parts) P.o.geometry.dispose();
    R.mat.dispose(); R.smat.dispose(); R.gtex.dispose();
    if (live.get(R.W.ground.kit) === R) live.delete(R.W.ground.kit);
  }

  const api = (D.AirRock = { build, steps, enter, leave, light, update, probe, dispose, clear, show, off: false, debug: () => cur,
    ready: () => !!(shared && shared.uRkOn.value.x && shared.uRkOn.value.y),
    maps: () => (shared ? [shared.tRkN.value, shared.tRkA.value, shared.tRkR.value] : []),
    util: { readPlate, wornOutline, plate, stone, store, template, fitOf, splice } });
})(typeof window !== 'undefined' ? window : globalThis);
