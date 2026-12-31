/* global Dune2 */
/**
 * Leads men on foot seen from the ornithopter round halted tanks and wrecks.
 *
 * js/fp/airberth.js shifts a runner sideways into a free lane. Where hulls stand across
 * the way or crowd together there is no such lane, and a man left behind is let through.
 * Here he looks for a way round the whole group on a small grid, follows it, and is let
 * through only when there is none or he has fallen too far behind. His stride slides
 * along a halted hull. Presentation only. D.AirWay.off = true restores the old rule.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const N = 29, MID = 14, S = 0.85, NN = N * N;
  const WALL = 0.4; // nearest a cell comes to a hull
  const EDGE = 0.3; // nearest a stride comes to it
  const HOLD = 10.8; // how far he may stray while he has a way round
  const PLANS = 5; // ways looked for in one frame
  const MAXW = 12;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
  const still = (H) => H.wreck || Math.abs(H.sp) < 1.5;

  const room = new Float32Array(NN), cost = new Float32Array(NN), g = new Float32Array(NN), pen = new Float32Array(NN);
  const from = new Int16Array(NN), shut = new Uint8Array(NN), folk = new Float32Array(NN), old = new Uint8Array(NN);
  const heap = new Int16Array(NN * 4), hf = new Float32Array(NN * 4), chain = new Int16Array(NN);
  let hn = 0, gx0 = 0, gz0 = 0, t0x = 0, t0z = 0;
  const tiles = new Uint8Array(16);
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];

  const men = new Set(), L = [];
  let game = null, map = null, tick = 0, frameNo = 0, plans = 0, live = false, broken = false, faults = 0, K = null;
  const stats = { plans: 0, ways: 0, none: 0, held: 0, freed: 0, slides: 0, moved: 0, let: 0 };
  const out = { x: 0, z: 0, vx: 0, vz: 0 };

  function clear() {
    for (const B of men) B.wy = null;
    men.clear(); L.length = 0; stones.length = row.length = seg.length = 0;
    game = map = null; tick = 0; plans = 0; live = false; K = null;
  }
  function fail(e) {
    clear(); broken = true; faults++;
    if (faults < 3 && typeof console !== 'undefined' && !api.quiet) console.warn('airway: ' + (e && e.message));
  }
  function frame(gm) {
    if (api.off) { if (live) clear(); return false; }
    if (broken) return false;
    const t = (gm && gm.tick) || 0, m = (gm && gm.map) || null;
    if (gm !== game || m !== map || t < tick) clear();
    game = gm; map = m; tick = t; frameNo++; plans = 0; live = true;
    if (frameNo % 30 === 0) for (const B of men) if (!B.wy || frameNo - B.wy.seen > 20 || !B.on) { B.wy = null; men.delete(B); }
    return true;
  }
  function of(B) {
    let W = B.wy;
    if (!W) {
      W = B.wy = { on: false, n: 0, i: 0, px: new Float64Array(MAXW), pz: new Float64Array(MAXW), wait: 0, age: 0, seen: frameNo, run: false, tx: 0, tz: 0, fx: 0, fz: 0, none: 0, look: 0, dir: NaN, far: 0, stall: 0, lx: 0, lz: 0, cut: 0, check: 0, rest: 0, keep: 0, flee: false, sx: 0, sz: 0, sg: 0, sgt: 0, warn: false, side: 0, mx: 0, mz: 0, mf: -9, ex: 0, ez: 0, ef: -9, mh: 0 };
      men.add(B);
    }
    W.seen = frameNo;
    return W;
  }

  // ---------- the grid ----------
  function push(c, f) {
    if (hn >= heap.length) return;
    let i = hn++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p] <= f) break;
      heap[i] = heap[p]; hf[i] = hf[p]; i = p;
    }
    heap[i] = c; hf[i] = f;
  }
  function pop() {
    const top = heap[0], c = heap[--hn], f = hf[hn];
    let i = 0;
    for (;;) {
      let k = 2 * i + 1;
      if (k >= hn) break;
      if (k + 1 < hn && hf[k + 1] < hf[k]) k++;
      if (hf[k] >= f) break;
      heap[i] = heap[k]; hf[i] = hf[k]; i = k;
    }
    heap[i] = c; hf[i] = f;
    return top;
  }
  const ci = (x) => clamp(Math.round((x - gx0) / S), 0, N - 1), cj = (z) => clamp(Math.round((z - gz0) / S), 0, N - 1);
  const walkable = (x, z) => !map || !D.Map || !D.Map.isWalkable || D.Map.isWalkable(map, Math.floor(x / 10), Math.floor(z / 10));

  const XS = new Float64Array(N), ZS = new Float64Array(N), TI = new Int16Array(N), TJ = new Int16Array(N);
  const CI = new Uint8Array(NN), CJ = new Uint8Array(NN), stony = new Uint8Array(NN), stones = [], row = [], seg = [];
  const wt = new Float64Array(NN), heur = new Float64Array(NN), back = new Uint8Array(8);
  const SA = new Int16Array(N * 4), SB = new Int16Array(N * 4);
  for (let c = 0; c < NN; c++) { CI[c] = (c / N) | 0; CJ[c] = c % N; }
  const UNSEEN = Math.fround(1e9), work = { gaps: 0, stones: 0, pens: 0, relax: 0 };
  const copy = (A) => { for (let i = 0; i < A.length; i++) L[i] = A[i]; if (L.length !== A.length) L.length = A.length; };

  function grid(B, W, cx, cz, hx, hz, R) {
    gx0 = cx - MID * S; gz0 = cz - MID * S;
    room.fill(2); cost.fill(0); folk.fill(0); old.fill(0); shut.fill(0); g.fill(1e9); from.fill(-1);
    for (let i = 0; i < N; i++) { XS[i] = gx0 + i * S; ZS[i] = gz0 + i * S; }
    const lead = 0.4, gap = K.gap;
    for (let k = 0; k < L.length; k++) {
      const H = L[k];
      if (H.x1 + 2 < gx0 || H.z1 + 2 < gz0 || H.x0 - 2 > gx0 + N * S || H.z0 - 2 > gz0 + N * S) continue;
      const st = still(H), i0 = ci(H.x0 - 1), i1 = ci(H.x1 + 1), j0 = cj(H.z0 - 1), j1 = cj(H.z1 + 1);
      // Outside these bounds the hull is farther off than any room kept, and its way ahead is clear.
      const lx = H.vx * lead, lz = H.vz * lead, ex = H.bx + 2.01, ez = H.bz + 2.01;
      const ax = H.x - ex + (st || lx > 0 ? 0 : lx), bx = H.x + ex + (st || lx < 0 ? 0 : lx);
      const az = H.z - ez + (st || lz > 0 ? 0 : lz), bz = H.z + ez + (st || lz < 0 ? 0 : lz);
      const sx0 = H.x0 - 0.51, sx1 = H.x1 + 0.51, sz0 = H.z0 - 0.51, sz1 = H.z1 + 0.51;
      const x1 = H.x - ex, x2 = H.x + ex, z1 = H.z - ez, z2 = H.z + ez;
      for (let i = i0; i <= i1; i++) {
        const x = XS[i], inX = x >= ax && x <= bx, swX = !st && x >= sx0 && x <= sx1;
        if (!inX && !swX) continue;
        const nowX = x >= x1 && x <= x2, nextX = !st && x - lx >= x1 - 0.01 && x - lx <= x2 + 0.01;
        if (st) {
          for (let j = j0; j <= j1; j++) {
            const z = ZS[j];
            if (z < z1 || z > z2) continue;
            const c = i * N + j, d = gap(H, x, z, false);
            work.gaps++;
            if (d < room[c]) room[c] = d;
          }
          continue;
        }
        for (let j = j0; j <= j1; j++) {
          const z = ZS[j], c = i * N + j;
          let d = 1e9;
          if (nowX && z >= z1 && z <= z2) { d = gap(H, x, z, false); work.gaps++; }
          if (nextX && z - lz >= z1 - 0.01 && z - lz <= z2 + 0.01) {
            const d2 = gap(H, x - lx, z - lz, false);
            work.gaps++;
            if (d2 < d) d = d2;
          }
          if (swX && z >= sz0 && z <= sz1) { work.gaps++; if (gap(H, x, z, true) < 0.5) cost[c] += 1.5; }
          if (d < room[c]) room[c] = d;
        }
      }
    }
    const far = hyp(B.x - hx, B.z - hz), most = Math.max(HOLD - 0.5, far + 0.5);
    let any = false, ns = 0;
    if (R && R.length) {
      const ax = Math.min(gx0, B.x), bx = Math.max(XS[N - 1], B.x), az = Math.min(gz0, B.z), bz = Math.max(ZS[N - 1], B.z);
      for (let k = 0; k < R.length; k++) {
        const r = R[k], e = r.r + 1.01;
        if (!any) any = !r.off && Math.abs(r.x - cx) < 13 + r.r && Math.abs(r.z - cz) < 13 + r.r;
        if (r.x + e >= ax && r.x - e <= bx && r.z + e >= az && r.z - e <= bz) stones[ns++] = r;
      }
    }
    if (stones.length !== ns) stones.length = ns;
    if (ns && any) {
      stony.fill(0);
      for (let k = 0; k < stones.length; k++) {
        const r = stones[k], e = r.r + 0.91;
        const i0 = ci(r.x - e - 0.5), i1 = ci(r.x + e + 0.5), j0 = cj(r.z - e - 0.5), j1 = cj(r.z + e + 0.5);
        for (let i = i0; i <= i1; i++) {
          if (Math.abs(XS[i] - r.x) > e) continue;
          for (let j = j0; j <= j1; j++) if (Math.abs(ZS[j] - r.z) <= e) stony[i * N + j] = 1;
        }
      }
      for (let i = 0; i < N; i++) {
        const x = XS[i];
        let m = 0;
        for (let k = 0; k < stones.length; k++) {
          const r = stones[k], dx = x - r.x, e = r.r + 1;
          if (dx > e || dx < -e) continue;
          row[m++] = r;
        }
        if (!m) continue;
        if (row.length !== m) row.length = m;
        for (let j = 0; j < N; j++) {
          const c = i * N + j;
          if (!stony[c] || room[c] < WALL) continue;
          const d = D.FPDetour.room(row, x, ZS[j], 1);
          work.stones++;
          if (d < 0.55) cost[c] += 6 + (0.55 - d) * 10;
          else if (d < 0.9) cost[c] += 0.7;
        }
      }
    }
    const onGround = walkable(B.x, B.z);
    if (onGround) {
      t0x = Math.floor(gx0 / 10); t0z = Math.floor(gz0 / 10);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) tiles[i * 4 + j] = walkable((t0x + i) * 10 + 5, (t0z + j) * 10 + 5) ? 1 : 0;
      for (let i = 0; i < N; i++) { TI[i] = (Math.floor(XS[i] / 10) - t0x) * 4; TJ[i] = Math.floor(ZS[i] / 10) - t0z; }
    }
    for (let i = 0; i < N; i++) {
      const x = XS[i] - hx, ti = TI[i];
      for (let j = 0; j < N; j++) {
        const c = i * N + j;
        if (room[c] < WALL) continue;
        const d = hyp(x, ZS[j] - hz);
        if (d > most) { room[c] = -1; continue; }
        if (room[c] < 0.95) cost[c] += (0.95 - room[c]) * 1.5;
        if (d > 6) cost[c] += (d - 6) * 0.25;
        if (onGround && !tiles[ti + TJ[j]]) cost[c] += 6;
      }
    }
    const AP = B.ap && D.AirApart && D.AirApart.live() ? D.AirApart.gather(B, cx, cz, 12) : null, F = AP ? null : K.folk(B, cx, cz, 12);
    if (AP) {
      for (let k = 0; k < AP.length; k++) {
        const O = AP[k];
        if (O === B.ap) continue;
        if (O.flat || O.dead) { stamp((O.x0 + O.x1) / 2, (O.z0 + O.z1) / 2, 1.5, 3.5); stamp(O.x0, O.z0, 1.1, 2); stamp(O.x1, O.z1, 1.1, 2); }
        else stamp(O.nx, O.nz, 1.3, O.running ? 0.7 : 1.8);
        const V = O.B && O.B.wy;
        if (V && V.on && V.i < V.n) {
          let x = O.px, z = O.pz;
          for (let q = V.i; q < V.n && q < V.i + 3; q++) {
            const dx = V.px[q] - x, dz = V.pz[q] - z, n = Math.ceil(hyp(dx, dz) / 0.8) || 1;
            for (let j = 1; j <= n; j++) stamp(x + (dx * j) / n, z + (dz * j) / n, 1.1, 0.35);
            x = V.px[q]; z = V.pz[q];
          }
        } else if (O.running) stamp(O.px + O.bvx * 0.5, O.pz + O.bvz * 0.5, 1.1, 0.5);
      }
    } else for (let k = 0; k < F.length; k++) stamp(F[k].nx, F[k].nz, 1.3, 0.8);
    if (W.on) {
      let x = B.x, z = B.z;
      for (let k = W.i; k < W.n; k++) {
        const dx = W.px[k] - x, dz = W.pz[k] - z, n = Math.ceil(hyp(dx, dz) / 0.6) || 1;
        for (let q = 0; q <= n; q++) old[ci(x + (dx * q) / n) * N + cj(z + (dz * q) / n)] = 1;
        x = W.px[k]; z = W.pz[k];
      }
    }
  }
  function stamp(x, z, r, w) {
    if (x + r < gx0 || z + r < gz0 || x - r > gx0 + N * S || z - r > gz0 + N * S) return;
    const i0 = ci(x - r), i1 = ci(x + r), j0 = cj(z - r), j1 = cj(z + r);
    for (let i = i0; i <= i1; i++) {
      const a = XS[i] - x;
      for (let j = j0; j <= j1; j++) {
        const d = hyp(a, ZS[j] - z);
        if (d < r) folk[i * N + j] += (r - d) * w;
      }
    }
  }

  /** Whether the straight way stays clear of hulls. */
  function open(x0, z0, x1, z1, pad, only) {
    const dx = x1 - x0, dz = z1 - z0, ax = x0 < x1 ? x0 : x1, bx = x0 < x1 ? x1 : x0, az = z0 < z1 ? z0 : z1, bz = z0 < z1 ? z1 : z0;
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (only && !still(H)) continue;
      if (H.x + H.bx + pad < ax || H.x - H.bx - pad > bx || H.z + H.bz + pad < az || H.z - H.bz - pad > bz) continue;
      let p = pad;
      const d = K.gap(H, x0, z0, false);
      if (d < p) {
        if (d < 0) return false;
        // He may walk away from a hull he stands beside.
        p = d - 0.03;
        if (K.gap(H, x1, z1, false) < d) return false;
      }
      if (K.enters(H, x0, z0, dx, dz, p) < 1) return false;
    }
    return true;
  }
  function openRocks(R, x0, z0, x1, z1, at0) {
    if (!R || !R.length) return true;
    const ax = x0 < x1 ? x0 : x1, bx = x0 < x1 ? x1 : x0, az = z0 < z1 ? z0 : z1, bz = z0 < z1 ? z1 : z0;
    let m = 0;
    for (let i = 0; i < R.length; i++) {
      const r = R[i], e = r.r + 0.61;
      if (r.x + e < ax || r.x - e > bx || r.z + e < az || r.z - e > bz) continue;
      seg[m++] = r;
    }
    if (!m) return true;
    if (seg.length !== m) seg.length = m;
    const n = Math.ceil(hyp(x1 - x0, z1 - z0) / 0.6), d0 = at0 !== undefined ? at0 : Math.min(0.55, D.FPDetour.room(R, x0, z0, 1));
    for (let i = 1; i <= n; i++) if (D.FPDetour.room(seg, x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n, 0.6) < d0) return false;
    return true;
  }

  function search(B, W, hx, hz, fx, fz, ahead, running, tx, tz, R) {
    hn = 0;
    let s = ci(B.x) * N + cj(B.z);
    const si = ci(B.x), sj = cj(B.z);
    let sd = 1e9;
    for (let i = Math.max(0, si - 2); i <= Math.min(N - 1, si + 2); i++) for (let j = Math.max(0, sj - 2); j <= Math.min(N - 1, sj + 2); j++) {
      const c = i * N + j;
      if (room[c] < WALL) continue;
      const x = gx0 + i * S, z = gz0 + j * S, d = hyp(x - B.x, z - B.z);
      if (d < sd && open(B.x, B.z, x, z, 0.3, false)) { sd = d; s = c; }
    }
    if (sd > 1e8) return false;
    const far0 = hyp(B.x - hx, B.z - hz), cur = -(B.x - hx) * fz + (B.z - hz) * fx, a0 = (B.x - hx) * fx + (B.z - hz) * fz, least = Math.max(a0 + 1.5, Math.min(2.5, a0 + 5));
    const gx = running ? hx + fx * ahead : tx, gz = running ? hz + fz * ahead : tz;
    const hk = 1;
    for (let q = 0; q < 8; q++) back[q] = running && DX[q] * fx + DZ[q] * fz < -0.4 ? 1 : 0;
    if (running) for (let i = 0; i < N; i++) for (let k = 1; k <= 4; k++) { SA[i * 4 + k - 1] = Math.round(i + fx * k); SB[i * 4 + k - 1] = Math.round(i + fz * k); }
    const young = W.on && W.age < 1, cross = Math.abs(cur) > 1, crossP = W.on ? 2 : 1;
    g[s] = sd; push(s, sd);
    let best = 1e9, pick = -1;
    while (hn > 0) {
      if (hf[0] >= best) break;
      const c = pop();
      if (shut[c]) continue;
      shut[c] = 1;
      const i = CI[c], j = CJ[c];
      // What it costs to end here, worked out only for the cells the search reaches.
      const x = XS[i] - hx, z = ZS[j] - hz;
      work.pens++;
      if (running) {
        const a = x * fx + z * fz, l = -x * fz + z * fx;
        if (a < least || Math.abs(l) > 8.5) pen[c] = 1e6;
        else {
          let p = Math.abs(l) * 0.6 + (a < ahead ? (ahead - a) * 1.8 : (a - ahead) * 0.5) + folk[c] * 2 + cost[c] * 0.5;
          if (l * B.lean < 0) p += 0.1;
          if (young && Math.abs(W.side - l) > 3) p += 1.5;
          if (l * cur < 0 && cross) p += crossP;
          if (room[c] < 0.7) p += 0.6;
          if (shutAhead(i, j)) p += 4;
          if (old[c]) p -= 3;
          pen[c] = p;
        }
      } else pen[c] = hyp(x + hx - tx, z + hz - tz) * 2.2 + folk[c] * 4 + cost[c] * 0.5 + (room[c] < 0.7 ? 0.8 : 0);
      const gc = g[c], k = gc + pen[c];
      if (k < best && pen[c] < 1e5) { best = k; pick = c; }
      for (let q = 0; q < 8; q++) {
        const a = i + DX[q], b = j + DZ[q];
        if (a < 0 || b < 0 || a >= N || b >= N) continue;
        const e = a * N + b;
        if (shut[e] || room[e] < WALL) continue;
        if (q > 3 && (room[a * N + j] < WALL - 0.1 || room[i * N + b] < WALL - 0.1)) continue;
        if (g[e] === UNSEEN) {
          let w0 = 1 + cost[e] + (folk[e] > 1.5 ? 1.5 : folk[e]);
          if (old[e]) w0 -= 0.4;
          wt[e] = w0;
          heur[e] = hyp(XS[a] - gx, ZS[b] - gz) * hk;
        }
        const w = back[q] ? wt[e] + 1.5 : wt[e];
        const ng = gc + w * S * (q > 3 ? 1.414 : 1);
        if (ng >= g[e]) continue;
        if (running && ng > 2) { work.relax++; const t = ng * 0.3, dd = hyp(XS[a] - hx - fx * t, ZS[b] - hz - fz * t); if (dd > HOLD - 0.3 && dd > far0 + 0.3) continue; }
        g[e] = ng; from[e] = c;
        push(e, ng + heur[e]);
      }
    }
    if (pick < 0) return false;
    let n = 0;
    for (let c = pick; c >= 0; c = from[c]) chain[n++] = c;
    // Pull the way straight.
    let x = B.x, z = B.z, k = n - 1;
    const st = R && R.length && stones.length > 0;
    W.n = 0; W.i = 0;
    while (k >= 0 && W.n < MAXW) {
      let m = k;
      const d0 = st && m > 0 ? Math.min(0.55, D.FPDetour.room(stones, x, z, 1)) : 0.55;
      while (m > 0) {
        const e = chain[m - 1], ex = XS[CI[e]], ez = ZS[CJ[e]];
        if (!open(x, z, ex, ez, 0.4, false) || !clearCells(x, z, ex, ez) || (st && !openRocks(stones, x, z, ex, ez, d0))) break;
        m--;
      }
      const e = chain[m];
      x = XS[CI[e]]; z = ZS[CJ[e]];
      W.px[W.n] = x; W.pz[W.n] = z; W.n++;
      k = m - 1;
    }
    if (!running && k < 0 && hyp(x - tx, z - tz) < 1 && !(B.ap && D.AirApart && D.AirApart.live() && D.AirApart.taken(B, tx, tz) > 0.3) && open(x, z, tx, tz, 0.4, false) && K.room(L, tx, tz, false, 1) > 0.45) { W.px[W.n - 1] = tx; W.pz[W.n - 1] = tz; }
    return W.n > 0;
  }
  /** Whether the way on from cell c is shut. */
  function shutAhead(i, j) {
    for (let k = 0; k < 4; k++) {
      const a = SA[i * 4 + k], b = SB[j * 4 + k];
      if (a < 0 || b < 0 || a >= N || b >= N) return false;
      const e = a * N + b;
      if (room[e] < WALL && room[e] !== -1) return true;
    }
    return false;
  }
  function clearCells(x0, z0, x1, z1) {
    const n = Math.ceil(hyp(x1 - x0, z1 - z0) / S);
    for (let i = 1; i < n; i++) {
      const c = ci(x0 + ((x1 - x0) * i) / n) * N + cj(z0 + ((z1 - z0) * i) / n);
      if (folk[c] > 0.8 || cost[c] > 2) return false;
    }
    return true;
  }

  function plan(B, W, hx, hz, fx, fz, sp, running, tx, tz, F, Q) {
    plans++; stats.plans++;
    const ahead = clamp(sp * 1.4, 6, 8.5);
    const cx = running ? (B.x + hx + fx * ahead) / 2 : (B.x + tx) / 2, cz = running ? (B.z + hz + fz * ahead) / 2 : (B.z + tz) / 2;
    K.about(cx, cz, 13, L);
    const R = F && D.FPDetour ? D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, 16) : null;
    grid(B, W, cx, cz, hx, hz, R);
    const was = W.on;
    const ok = search(B, W, hx, hz, fx, fz, ahead, running, tx, tz, R);
    if (!ok) { if (was && running && kept(B, W, hx, hz, fx, fz)) return true; W.on = false; stats.none++; return false; }
    const ex = W.px[W.n - 1], ez = W.pz[W.n - 1];
    if (running) {
      const a = (ex - hx) * fx + (ez - hz) * fz, a0 = (B.x - hx) * fx + (B.z - hz) * fz;
      const l = Math.abs(-(ex - hx) * fz + (ez - hz) * fx);
      if (a < a0 + 1 || l > 9.5) { W.on = false; stats.none++; return false; }
    }
    if (running) W.side = -(ex - hx) * fz + (ez - hz) * fx;
    if (!was) { W.age = 0; W.stall = 0; W.lx = B.x; W.lz = B.z; W.dir = NaN; }
    W.on = true; W.run = running; W.fx = fx; W.fz = fz; W.tx = tx; W.tz = tz; W.wait = 0.5 + B.berth * 0.3; W.look = 0; W.check = 0.1; W.keep = 0;
    stats.ways++;
    return true;
  }

  /** Keep the way he has when no better one is found. */
  function kept(B, W, hx, hz, fx, fz) {
    if (W.fx * fx + W.fz * fz < 0.85 || hyp(W.px[W.n - 1] - B.x, W.pz[W.n - 1] - B.z) < 1.6) return false;
    let x = B.x, z = B.z;
    for (let i = W.i; i < W.n; i++) { if (!open(x, z, W.px[i], W.pz[i], 0.25, false)) return false; x = W.px[i]; z = W.pz[i]; }
    if (hyp(x - hx, z - hz) > HOLD - 0.5) return false;
    W.wait = 0.2; W.check = 0.1;
    return true;
  }
  function drop(B, W, running, hx, hz) {
    if (!W.on) return;
    W.on = false; W.rest = 0.25;
    if (running) {
      B.lane = clamp(-(B.x - hx) * B.fz + (B.z - hz) * B.fx, -7, 7);
      B.keep = 0.4; B.wait = 0; B.home = Math.abs(B.lane) < 0.3;
    } else B.wait = 0;
  }

  /** Whether he has a way round, and in `out` the stride along it. */
  function steer(B, near, hx, hz, vx, vz, sp, running, tx, tz, here, dt, F, Q, M) {
    const W = of(B);
    W.ex = B.x; W.ez = B.z; W.ef = frameNo;
    W.wait -= dt; W.rest -= dt; W.none -= dt; W.cut -= dt;
    if (W.on && W.run !== running) drop(B, W, running, hx, hz);
    if (!near.length && !W.on) { return false; }
        if (here < 0.02 || (!running && !B.go) || (M && M.sh && M.sh.on && M.sh.held) || (!running && B.ap && B.ap.step)) { drop(B, W, running, hx, hz); return false; }
    K = D.AirBerth.kit;
    const far = hyp(B.x - hx, B.z - hz);
    W.warn = false;
    for (let i = 0; i < near.length; i++) {
      const H = near[i];
      // An oncoming hull close by: airberth.js gets him out of its way.
      if (!still(H) && K.gap(H, B.x, B.z, true) < 0.5 && (B.x - H.x) * H.vx + (B.z - H.z) * H.vz > 0) {
        if (running) {
          const hv = hyp(H.vx, H.vz) || 1, close = hv - (B.vx * H.vx + B.vz * H.vz) / hv;
          if (K.gap(H, B.x, B.z, false) > Math.max(1.8, close * 0.4)) { W.warn = true; continue; }
        }
        drop(B, W, running, hx, hz); W.flee = true; return false;
      }
    }
    W.flee = false;
    const fx = running ? vx / sp : 0, fz = running ? vz / sp : 0;
    if (B.soft > 0 && running && far < 10.5 && W.none <= 0 && W.cut > 0) {
      copy(near);
      if (!open(B.x, B.z, B.x + B.vx * 0.3, B.z + B.vz * 0.3, 0.2, true)) W.cut = 0;
    }
    if (B.soft > 0 && (W.cut > 0 || far > 10.5)) { return false; }
    if (W.on) {
      W.age += dt; W.look -= dt; W.check -= dt;
      copy(near);
      if (running && W.fx * fx + W.fz * fz < 0.85) { W.wait = 0; W.keep = 2; }
      if (!running && hyp(W.tx - tx, W.tz - tz) > 0.8) W.wait = 0;
      if (W.check <= 0) {
        W.check = 0.1;
        if (!open(B.x, B.z, W.px[W.i], W.pz[W.i], 0.25, false)) { W.wait = 0; W.keep = 2; }
        else if (W.i + 1 < W.n && !open(W.px[W.i], W.pz[W.i], W.px[W.i + 1], W.pz[W.i + 1], 0.25, false)) { W.wait = Math.min(W.wait, 0.05); W.keep = 2; }
      }
      if (W.look <= 0) {
        W.look = 0.1;
        if (running && W.age > 0.3 && !W.warn) {
          const e = hyp(tx - B.x, tz - B.z);
          if (e < 2.5 && K.room(L, tx, tz, false, 1) > 0.6 && open(B.x, B.z, tx + vx * 0.8, tz + vz * 0.8, 0.5, false) && open(B.x, B.z, tx, tz, 0.45, false)) { drop(B, W, running, hx, hz); return false; }
        } else if (!running && open(B.x, B.z, tx, tz, 0.4, false)) { drop(B, W, running, hx, hz); return false; }
        if (W.i + 1 < W.n && open(B.x, B.z, W.px[W.i + 1], W.pz[W.i + 1], 0.45, false)) {
          const R = F && D.FPDetour ? D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, 16) : null;
          if (openRocks(R, B.x, B.z, W.px[W.i + 1], W.pz[W.i + 1]) && (!B.ap || !D.AirApart || !D.AirApart.near(B.ap.P, (B.x + W.px[W.i + 1]) / 2, (B.z + W.pz[W.i + 1]) / 2, 0.7))) W.i++;
        }
      }
      if (W.i === W.n - 1 && hyp(W.px[W.i] - B.x, W.pz[W.i] - B.z) < (running ? 1.5 : 0.5)) { if (running && !W.warn && K.room(L, tx, tz, false, 1) > 0.5 && open(B.x, B.z, tx + vx * 0.5, tz + vz * 0.5, 0.4, false)) { drop(B, W, running, hx, hz); return false; } W.wait = 0; }
      if (hyp(B.x - W.lx, B.z - W.lz) > 0.6) { W.stall = 0; W.lx = B.x; W.lz = B.z; } else W.stall += dt;
      if (W.stall > 0.8) { W.stall = 0; W.wait = 0; W.none = 0; W.keep = 2; if (running) { drop(B, W, running, hx, hz); W.none = 0.3; W.cut = 0.5; return false; } }
    } else {
      if (W.rest > 0 || W.none > 0) return false;
      W.rest = 0.06;
      copy(near);
      let need;
      if (running) {
        const ax = tx + vx * 1.1, az = tz + vz * 1.1;
        need = far > 8.5 || W.warn || B.soft > 0 ? !open(B.x, B.z, ax, az, 0.4, false) || K.room(L, tx, tz, false, 1) < 0.4 || (W.warn && (B.jam || far > 5 || !open(B.x, B.z, B.x + vx, B.z + vz, 0.4, true)))
          : !open(B.x, B.z, ax, az, 0.4, true) || !open(B.x, B.z, tx, tz, 0.35, true) || blocked(tx, tz) || (B.jam && blocked(ax, az));
      } else need = hyp(tx - B.x, tz - B.z) > 1 && !open(B.x, B.z, tx, tz, 0.3, true);
      if (!need) {
        if (B.soft > 0 && here > 0.6 && far < 9.6) { B.soft = 0; stats.freed++; }
        return false;
      }
      W.wait = 0;
    }
    if (W.wait <= 0 && W.on && running && W.i + 1 < W.n && W.fx * fx + W.fz * fz > 0.95 && far < 8 && W.keep < 2 && hyp(W.px[W.n - 1] - hx, W.pz[W.n - 1] - hz) < 9 && (W.px[W.n - 1] - hx) * fx + (W.pz[W.n - 1] - hz) * fz > 3) {
      let ok = open(B.x, B.z, W.px[W.i], W.pz[W.i], 0.25, false);
      for (let i = W.i; ok && i + 1 < W.n; i++) ok = open(W.px[i], W.pz[i], W.px[i + 1], W.pz[i + 1], 0.3, false);
      if (ok) { W.wait = 0.3; W.keep++; }
    }
    if (W.wait <= 0) {
      if (plans >= PLANS && !(far > 8.5 && plans < PLANS + 3)) { if (!W.on) { W.rest = 0; return false; } }
      else if (!plan(B, W, hx, hz, fx, fz, sp, running, tx, tz, F, Q)) {
        W.on = false; W.none = 0.3; if (running && far > 8) W.none = 0.2;
        return false;
      } else {
        if (B.soft > 0) { B.soft = 0; stats.freed++; }
        if (!running) {
          const ex = W.px[W.n - 1], ez = W.pz[W.n - 1];
          if (hyp(ex - tx, ez - tz) > 0.3) {
            if (B.ap) { B.ap.stood = false; B.ap.look = 0; }
            B.tx = W.tx = ex; B.tz = W.tz = ez; B.home = false; B.held = true; B.calm = -1; stats.moved++;
          }
        }
      }
    }
    if (!W.on) return false;
    let dx = W.px[W.i] - B.x, dz = W.pz[W.i] - B.z, d = hyp(dx, dz);
    if (d < 0.6 && W.i + 1 < W.n) { W.i++; dx = W.px[W.i] - B.x; dz = W.pz[W.i] - B.z; d = hyp(dx, dz); }
    if (d < 1e-3) return false;
    dx /= d; dz /= d;
    // Ease round the corner.
    if (W.dir !== W.dir) W.dir = B.vx * B.vx + B.vz * B.vz > 1 ? Math.atan2(B.vz, B.vx) : Math.atan2(dz, dx);
    const want = Math.atan2(dz, dx), err = wrap(want - W.dir), turn = 5.5 * dt;
    let dir = Math.abs(err) <= turn ? want : W.dir + Math.sign(err) * turn;
    if (dir !== want && !open(B.x, B.z, B.x + Math.cos(dir) * 1.2, B.z + Math.sin(dir) * 1.2, 0.25, false)) dir = Math.abs(err) <= turn * 1.6 ? want : W.dir + Math.sign(err) * turn * 1.6;
    W.dir = wrap(dir);
    let v;
    if (running) {
      const lag = -(B.x - hx) * fx - (B.z - hz) * fz;
      let left = d;
      for (let i = W.i; i + 1 < W.n; i++) left += hyp(W.px[i + 1] - W.px[i], W.pz[i + 1] - W.pz[i]);
      const ahead = (W.px[W.n - 1] - hx) * fx + (W.pz[W.n - 1] - hz) * fz;
      const extra = left - Math.max(0, ahead - Math.max(0, -lag));
      v = sp + clamp(lag * 1.1 + extra * 0.6 + 0.8, -sp * 0.3, 3.2 * K.pace());
      if (far > 6.5) v = Math.max(v, sp + 3.2 * K.pace());
      if (far > 9.5) v = Math.max(v, Math.min(sp + 3.5 * K.pace(), 10 * K.pace()));
      v = Math.max(v, Math.min(sp, 3.5));
      if (Math.abs(err) > 0.8) v *= 0.75;
    } else {
      v = Math.min(B.hurry ? 6.5 : 4.8, W.i + 1 < W.n ? 6 : d * 3.5 + 0.6) * K.pace();
      if (M && D.AirAbout && D.AirAbout.live()) v *= D.AirAbout.pace(M, Math.atan2(-dx, -dz), here, here < 1.2, v, dt);
    }
    out.vx = Math.cos(dir) * v; out.vz = Math.sin(dir) * v;
    out.x = W.px[W.i]; out.z = W.pz[W.i];
    if (!Number.isFinite(out.vx) || !Number.isFinite(out.vz)) throw new Error('bad stride');
    return true;
  }
  function blocked(x, z) {
    for (let i = 0; i < L.length; i++) if (still(L[i]) && K.gap(L[i], x, z, false) < 0.4) return true;
    return false;
  }

  /** Keep a body's width from other men beside a hull, along its side. */
  function part(B, near, dt, M, running, F, Q) {
    const A = B.ap;
    if (!A || B.soft > 0 || D.AirApart.frozen(M, B) || (!running && A.step)) return;
    K = D.AirBerth.kit;
    const O0 = D.AirApart.gather(B, B.x, B.z, 0.5);
    let px = 0, pz = 0;
    for (let i = 0; i < O0.length; i++) {
      const O = O0[i];
      let dx = B.x - O.px, dz = B.z - O.pz, r = 1.1;
      if (O.flat || O.dead) {
        const ex = O.x1 - O.x0, ez = O.z1 - O.z0, k = clamp(((B.x - O.x0) * ex + (B.z - O.z0) * ez) / (ex * ex + ez * ez || 1), 0, 1);
        dx = B.x - O.x0 - ex * k; dz = B.z - O.z0 - ez * k; r = 1.15;
      }
      if (dx > r || dx < -r || dz > r || dz < -r) continue;
      let d = hyp(dx, dz);
      if (d >= r) continue;
      if (d < 0.02) { dx = 0.02 * (A.id > O.id ? 1 : -1); dz = 0; d = 0.02; }
      const w = ((r - d) / d) * (O.free ? 5 : 7);
      px += dx * w; pz += dz * w;
    }
    if (!px && !pz) { if (B.wy) { B.wy.sx *= 0.6; B.wy.sz *= 0.6; } return; }
    for (let i = 0; i < near.length; i++) {
      const H = near[i];
      if (Math.abs(B.x - H.x) > H.bx + 0.7 || Math.abs(B.z - H.z) > H.bz + 0.7) continue;
      const g0 = K.gap(H, B.x, B.z, false);
      if (g0 > 0.7) continue;
      normal(H, B.x, B.z);
      const into = px * nrm.x + pz * nrm.z;
      if (into < 0) {
        px -= nrm.x * into; pz -= nrm.z * into;
        // Pinned against the hull: along it instead.
        const along = pz * nrm.x - px * nrm.z, W1 = of(B);
        let sg = W1.sg;
        if (!sg || W1.sgt < frameNo - 15 || along * sg < -1.5) sg = Math.abs(along) > 0.3 ? Math.sign(along) : B.lean;
        W1.sg = sg; W1.sgt = frameNo;
        px -= nrm.z * sg * -into * 0.6; pz += nrm.x * sg * -into * 0.6;
      }
    }
    if (running) { const bk = px * B.fx + pz * B.fz; if (bk < 0) { px -= B.fx * bk * 0.3; pz -= B.fz * bk * 0.3; } }
    const W = of(B);
    if (W.ef !== frameNo) { W.ex = B.x - B.vx * dt; W.ez = B.z - B.vz * dt; W.ef = frameNo; }
    px = W.sx + (px - W.sx) * 0.6; pz = W.sz + (pz - W.sz) * 0.6;
    W.sx = px; W.sz = pz;
    let l = hyp(px, pz);
    if (l < 0.1) return;
    const most = Math.min(0.09, 2.5 * dt * K.pace());
    l = Math.min(l * dt, most) / l;
    px *= l; pz *= l;
    if (W.mf === frameNo - 1) {
      const l0 = hyp(W.mx, W.mz);
      if (l0 > 0.005) {
        const ux = W.mx / l0, uz = W.mz / l0, bk = (B.x - W.ex + px) * ux + (B.z - W.ez + pz) * uz;
        if (bk < 0) { const k = Math.min(-bk, 0.1); px += ux * k; pz += uz * k; }
      }
    }
    const g0 = K.room(near, B.x, B.z, false, 1), g1 = K.room(near, B.x + px, B.z + pz, false, 1);
    if (g1 < 0.35 && g1 < g0) return;
    if (F && D.FPDetour) {
      const R = D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, 16);
      if (R && R.length) { const r1 = D.FPDetour.room(R, B.x + px, B.z + pz, 0.5); if (r1 < 0.4 && r1 < D.FPDetour.room(R, B.x, B.z, 0.5)) return; }
    }
    if (B.ox * B.ox + B.oz * B.oz > 64 && B.ox * px + B.oz * pz > 0) return;
    B.x += px; B.z += pz;
    W.mx = B.x - W.ex; W.mz = B.z - W.ez; W.mf = frameNo;
    B.apx = (B.apx || 0) + (px / dt) * 0.7; B.apz = (B.apz || 0) + (pz / dt) * 0.7;
  }
  const nrm = { x: 0, z: 0 };
  function normal(H, x, z) {
    const rx = x - H.x, rz = z - H.z, a = rx * H.c + rz * H.s, b = rz * H.c - rx * H.s;
    const ea = Math.abs(a) - H.l, eb = Math.abs(b) - H.w;
    let na = 0, nb = 0;
    if (ea > 0 && eb > 0) { const l = hyp(ea, eb); na = Math.sign(a) * ea / l; nb = Math.sign(b) * eb / l; }
    else if (ea > eb) na = a < 0 ? -1 : 1; else nb = b < 0 ? -1 : 1;
    nrm.x = na * H.c - nb * H.s; nrm.z = na * H.s + nb * H.c;
  }

  /** Whether a man beyond the leash may go on round. */
  function hold(B, far, near, hx, hz) {
    const W = B.wy;
    if (!W) { return false; }
    if (!W.on && near && far < HOLD - 0.4 && B.running && K) {
      // Nothing stands between him and his place: he catches up without being let through.
      copy(near);
      if (K.room(L, B.x, B.z, false, 1) > 0.02 && K.room(L, hx, hz, false, 1) > 0.4 && open(B.x, B.z, hx, hz, 0.3, false)) { stats.held++; return true; }
    }
    if (W.on && W.age < 5 && (far < HOLD - 0.2 || (far < HOLD && (B.x - hx) * B.vx + (B.z - hz) * B.vz < 0.7 * far * hyp(B.vx, B.vz)))) { stats.held++; return true; }
    if (W.on) { W.on = false; W.none = 0.2; W.cut = 0.3; stats.let++; }
    else { if (W.cut <= 0) W.cut = 0.15; if (W.flee) W.cut = 0; }
    if (hx !== undefined && B.running) { const o = ((B.x - hx) * B.vx + (B.z - hz) * B.vz) / far; if (o > 0) { B.vx -= ((B.x - hx) / far) * o * 0.5; B.vz -= ((B.z - hz) / far) * o * 0.5; } }
    return false;
  }

  /** Slide along a hull rather than stride into it. */
  function slide(B, near, x0, z0) {
    if (B.soft > 0) return;
    K = D.AirBerth.kit;
    let hit = false;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < near.length; i++) {
      const H = near[i];
      if (Math.abs(B.x - H.x) > H.bx + EDGE || Math.abs(B.z - H.z) > H.bz + EDGE) continue;
      const d = K.gap(H, B.x, B.z, false);
      if (d >= EDGE) continue;
      const d0 = K.gap(H, x0, z0, false);
      if (d0 < 0.01 || d >= d0) continue;
      const lim = Math.min(EDGE, d0);
      const rx = x0 - H.x, rz = z0 - H.z, a = rx * H.c + rz * H.s, b = rz * H.c - rx * H.s;
      const ea = Math.abs(a) - H.l, eb = Math.abs(b) - H.w;
      let na = 0, nb = 0;
      if (ea > 0 && eb > 0) { const l = hyp(ea, eb); na = Math.sign(a) * ea / l; nb = Math.sign(b) * eb / l; }
      else if (ea > eb) na = a < 0 ? -1 : 1; else nb = b < 0 ? -1 : 1;
      const ux = na * H.c - nb * H.s, uz = na * H.s + nb * H.c;
      const into = (B.x - x0) * ux + (B.z - z0) * uz;
      const allow = lim - d0;
      if (into < allow) { B.x += ux * (allow - into); B.z += uz * (allow - into); }
      const vi = B.vx * ux + B.vz * uz;
      if (vi < 0) {
        const v0 = hyp(B.vx, B.vz);
        B.vx -= ux * vi; B.vz -= uz * vi;
        const v1 = hyp(B.vx, B.vz);
        if (B.running && v1 > 1 && still(H)) { const k = Math.min(1.5, v0 / v1); B.vx *= k; B.vz *= k; }
      }
      hit = true;
      if (B.wy && !B.wy.on && B.wy.rest > 0 && still(H)) B.wy.rest = 0;
    }
    if (hit) {
      stats.slides++;
      if (K.room(near, B.x, B.z, false, 0.2) < 0.01 && K.room(near, x0, z0, false, 0.2) >= 0.01) { B.x = x0; B.z = z0; B.vx *= 0.5; B.vz *= 0.5; }
    }
    if (B.wy && B.wy.ef === frameNo) {
      const W = B.wy, l0 = hyp(W.mx, W.mz);
      if (W.mf === frameNo - 1 && W.mh < 4 && l0 > 0.015 && (B.x - W.ex) * W.mx + (B.z - W.ez) * W.mz < -0.3 * l0 * hyp(B.x - W.ex, B.z - W.ez) && hyp(B.x - W.ex, B.z - W.ez) < 0.08) {
        const ux = W.mx / l0, uz = W.mz / l0, bk = (B.x - W.ex) * ux + (B.z - W.ez) * uz, nx = B.x - ux * bk, nz = B.z - uz * bk;
        if (K.room(near, nx, nz, false, 0.4) >= Math.min(0.25, K.room(near, B.x, B.z, false, 0.4))) { B.x = nx; B.z = nz; W.mf = frameNo; W.mh++; return; }
      }
      W.mx = B.x - W.ex; W.mz = B.z - W.ez; W.mf = frameNo; W.mh = 0;
    }
  }

  const api = (D.AirWay = {
    off: false, quiet: false, out, work,
    frame(gm) { try { return frame(gm); } catch (e) { fail(e); return false; } },
    live: () => live && !api.off && !broken,
    steer(B, near, hx, hz, vx, vz, sp, running, tx, tz, here, dt, F, Q, M) {
      if (!live || api.off || broken) return false;
      const soft = B.soft, lane = B.lane, x = B.tx, z = B.tz, home = B.home, held = B.held;
      try { return steer(B, near, hx, hz, vx, vz, sp, running, tx, tz, here, dt, F, Q, M); } catch (e) { B.soft = soft; B.lane = lane; B.tx = x; B.tz = z; B.home = home; B.held = held; fail(e); return false; }
    },
    hold(B, far, near, hx, hz) {
      if (!live || api.off || broken) return false;
      try { return hold(B, far, near, hx, hz); } catch (e) { fail(e); return false; }
    },
    part(B, near, dt, M, running, F, Q) {
      if (!live || api.off || broken) return;
      const x = B.x, z = B.z;
      try {
        part(B, near, dt, M, running, F, Q);
        if (!Number.isFinite(B.x + B.z)) throw new Error('bad part');
      } catch (e) { B.x = x; B.z = z; fail(e); }
    },
    slide(B, near, x0, z0) {
      if (!live || api.off || broken) return;
      const x = B.x, z = B.z, vx = B.vx, vz = B.vz;
      try {
        slide(B, near, x0, z0);
        if (!Number.isFinite(B.x + B.z + B.vx + B.vz)) throw new Error('bad slide');
      } catch (e) { B.x = x; B.z = z; B.vx = vx; B.vz = vz; fail(e); }
    },
    on: (B) => live && !api.off && !broken && !!B.wy && B.wy.on,
    forget(B) { if (B.wy) { B.wy = null; men.delete(B); } },
    clear,
    leave() { clear(); broken = false; frameNo = 0; },
    stats: () => Object.assign({ on: live, broken, faults, held2: men.size, refs: (game ? 1 : 0) + (map ? 1 : 0) + L.length }, stats),
  });
})(typeof window !== 'undefined' ? window : globalThis);
