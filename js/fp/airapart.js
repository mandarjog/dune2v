/* global Dune2 */
/**
 * Soldiers seen from the ornithopter keep apart.
 *
 * A man on the move looks ahead, bears aside before he meets another and keeps to that
 * side until they have passed. Halted men stand apart. Men lying down or thrown by a
 * blast stay where they are, and the others go round them and round the fallen.
 *
 * The shift rides in that of js/fp/airberth.js, which calls this, so that hulls are still
 * avoided and shots, falls and blasts follow the drawn man. It is moved a little each
 * frame and never set at once. Presentation only. D.AirApart.off = true turns it off.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const GAP = 1.15; // room kept between two men on the move
  const STAND = 1.05; // room kept between two men standing
  const BODY = 0.7; // room kept from the middle of a man on the ground
  const WIDE = 2.1; // farthest a runner bears aside
  const LOOK = 1.1; // seconds looked ahead
  const CELL = 4;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const cellOf = (i, j) => ((i & 63) << 6) | (j & 63);
  const stats = { men: 0, aside: 0, stood: 0, blocked: 0, kept: 0, flips: 0 };

  const cells = new Array(4096), used = [], filled = new Int32Array(4096);
  let nUsed = 0;
  const work = { room: 0, stones: 0, costs: 0 };
  const men = [], dead = [], deadPool = [], near = [];
  let frameNo = 1, game = null, map = null, units = null, tick = 0, open = false, seq = 1;

  function put(O) {
    const q = cellOf(Math.floor(O.px / CELL), Math.floor(O.pz / CELL));
    let a = cells[q];
    if (!a) cells[q] = (a = []);
    const m = filled[q];
    if (!m) used[nUsed++] = q;
    a[m] = O; filled[q] = m + 1;
    O.cell = q;
  }
  function clearCells(all) {
    for (let i = 0; i < nUsed; i++) {
      const q = used[i], a = cells[q];
      if (!all) for (let k = 0; k < filled[q]; k++) a[k] = null;
      filled[q] = 0;
    }
    if (all) for (let i = 0; i < 4096; i++) if (cells[i] && cells[i].length) cells[i].length = 0;
    nUsed = 0;
  }

  const kit = () => D.AirBerth.kit;
  const live = () => open && !api.off;

  function forget(A) {
    if (A.P && A.P.ap === A) A.P.ap = null;
    if (A.B && A.B.ap === A) { A.B.ap = null; A.B.apx = A.B.apz = 0; }
    A.P = A.B = A.M = A.Q = A.S = null;
    A.x = A.z = 0; A.gone = true;
  }
  function reset() {
    for (let i = 0; i < men.length; i++) forget(men[i]);
    men.length = 0; dead.length = 0; near.length = 0;
    clearCells(true);
    seq = 1;
  }
  function clear() { reset(); game = map = units = null; tick = 0; open = false; }

  function wipe(A) {
    A.x = A.z = A.vx = A.vz = 0; A.tl = A.tf = A.vl = A.vf = 0; A.side = 0; A.sideT = 0; A.wait = 0; A.step = false; A.stood = false;
    A.sx = A.sz = A.ox = A.oz = 0; A.look = 0; A.calm = 0; A.ran = false; A.wx = A.wz = 0; A.fx = 1; A.fz = 0; A.px0 = A.pz0 = 0;
    A.bx = A.bz = 0; A.ex = A.ez = 0; A.rx = A.rz = 0; A.bvx = A.bvz = 0; A.dodging = false; A.hold = 0; A.seen = false; A.want = false;
    A.ax = A.az = 0; A.dx = A.dz = 0; A.was = false; A.lane = 0; A.tight = false; A.ux = A.uz = 0; A.fx0 = 1; A.fz0 = 0;
  }
  function of(P, Q, C, S, i) {
    let A = P.ap;
    if (A && !A.gone) return A;
    A = P.ap = { P, Q, C, S, M: null, B: null, i, id: seq++, px: 0, pz: 0, nx: 0, nz: 0, frame: frameNo, cell: -1, gone: false, down: false, flat: false,
      moving: false, dead: false, x0: 0, z0: 0, x1: 0, z1: 0, owner: C.owner, settled: 0, free: false, committed: false, move: false, running: false };
    wipe(A);
    men.push(A);
    return A;
  }

  // ---------- bodies on the ground ----------
  function seg(O, x, z) {
    const dx = O.x1 - O.x0, dz = O.z1 - O.z0, k = clamp(((x - O.x0) * dx + (z - O.z0) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return hyp(x - O.x0 - dx * k, z - O.z0 - dz * k);
  }
  function body(O, M, x, z, k, yaw) {
    const F = D.AirFight;
    const j = M.c && F && F.table && F.table() && F.joints ? F.joints(M) : null;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    if (j && j.head && j.hip) {
      O.x0 = x + (j.head[0] * c + j.head[2] * s) * k; O.z0 = z + (-j.head[0] * s + j.head[2] * c) * k;
      const hx = x + (j.hip[0] * c + j.hip[2] * s) * k, hz = z + (-j.hip[0] * s + j.hip[2] * c) * k;
      O.x1 = hx + (hx - O.x0) * 1.2; O.z1 = hz + (hz - O.z0) * 1.2;
    } else {
      O.x0 = x - s * 0.85 * k; O.z0 = z - c * 0.85 * k; O.x1 = x + s * 0.85 * k; O.z1 = z + c * 0.85 * k;
    }
  }
  function gatherDead(R) {
    let nd = 0;
    if (!R) { dead.length = 0; return; }
    const F = D.AirFight, flat = F && F.logic && F.logic.flatOf;
    for (let r0 = 0; r0 < R.length; r0++) {
      const r = R[r0];
      if (!r.man || r.sink > 0.35 || !r.v || !r.v.obj || !r.v.obj.crowd) continue;
      const S = r.v.obj.crowd.fight;
      if (!S || !S.dead || !S.Q) continue;
      const p = r.v.obj.position, k = S.k || 1.3;
      for (let i = 0; i < S.men.length; i++) {
        const M = S.men[i], P = S.Q.men[i];
        if (!M || !P || !M.fall) continue;
        const O = deadPool[nd] || (deadPool[nd] = { dead: true, down: true, flat: true, x0: 0, z0: 0, x1: 0, z1: 0, px: 0, pz: 0, nx: 0, nz: 0, bvx: 0, bvz: 0, ex: 0, ez: 0, rx: 0, rz: 0, id: 0, cell: -1, Q: null, B: null, moving: false, free: false, committed: false, gone: false, P: null });
        const x = p.x + P.ox + P.dx + M.ex + (M.sx || 0), z = p.z + P.oz + P.dz + M.ez + (M.sz || 0);
        const f = M.fall, baked = M.c && F && F.table && F.table();
        if (f.on && flat && flat(M.c, M.t) >= 0.8 && baked) body(O, M, x, z, k, M.yaw);
        else if (f.c && baked && f.on && F.joints) {
          // Where he is about to lie.
          const c0 = M.c, t0 = M.t;
          M.c = f.c; M.t = f.c.dur;
          body(O, M, x - (M.sx || 0) + (f.px || 0), z - (M.sz || 0) + (f.pz || 0), k, f.yaw0 + f.twist);
          M.c = c0; M.t = t0;
        } else {
          const go = ((f.c && f.c.go) || 0) * k, wx = f.wx || 0, wz = f.wz || 0;
          const cx = x - (M.sx || 0) + (f.px || 0) + wx * go, cz = z - (M.sz || 0) + (f.pz || 0) + wz * go;
          O.x0 = cx + wx * 0.8 * k; O.z0 = cz + wz * 0.8 * k; O.x1 = cx - wx * 0.8 * k; O.z1 = cz - wz * 0.8 * k;
        }
        O.px = O.nx = (O.x0 + O.x1) / 2; O.pz = O.nz = (O.z0 + O.z1) / 2;
        O.id = -1 - nd;
        dead[nd++] = O;
        put(O);
      }
    }
    if (dead.length !== nd) dead.length = nd;
  }

  function frame(g, views, left) {
    if (api.off && !men.length) { if (dead.length || nUsed) reset(); open = true; game = g; map = g && g.map; units = g && g.units; tick = (g && g.tick) || 0; return; }
    const t = (g && g.tick) || 0;
    if (g !== game || (g && (g.map !== map || (t < tick) || (g.units !== units && t === 0)))) reset();
    game = g; map = g && g.map; units = g && g.units; tick = t;
    open = true;
    frameNo++;
    clearCells();
    let k = 0;
    for (let i = 0; i < men.length; i++) {
      const A = men[i];
      if (A.gone) continue;
      if (frameNo - A.frame > 3 || (A.S && A.S.dead) || A.C.dead >= 0 || (A.B && A.P.b !== A.B) || A.P.ap !== A || (api.off && !A.x && !A.z && !A.stood)) {
        if (A.B && A.P.b === A.B && api.off) A.B.ap = null;
        forget(A);
        continue;
      }
      men[k++] = A;
      put(A);
    }
    men.length = k;
    if (api.off) { dead.length = 0; return; }
    gatherDead(left);
  }

  function gather(A, x, z, R) {
    let m = 0;
    const e = R + 1.5, i0 = Math.floor((x - R - 1.5) / CELL), i1 = Math.floor((x + R + 1.5) / CELL), j0 = Math.floor((z - R - 1.5) / CELL), j1 = Math.floor((z + R + 1.5) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const q = cellOf(i, j), n = filled[q];
      if (!n) continue;
      const a = cells[q];
      for (let k = 0; k < n; k++) {
        const O = a[k];
        if (Math.abs(O.px - x) > e || Math.abs(O.pz - z) > e || O === A || O.gone) continue;
        if (!O.dead && O.P.ap !== O) continue;
        near[m++] = O;
      }
    }
    if (near.length !== m) near.length = m;
    return near;
  }

  const frozen = (M, B) => !!M && (!!M.lie || M.u > 0.2 || M.seat > 0.2 || !!(M.sh && M.sh.on) || !!(B && B.sh));
  // A runner who only shields his face is still on his feet.
  const pinned = (M, B, running) => !!M && (!!M.lie || M.u > 0.2 || M.seat > 0.2 || !!(B && B.sh) || (!!M.sh && M.sh.on && !(running && M.sh.kind === 'shield' && !M.sh.held && !M.sh.down)));

  function read(A, P, B, M, hx, hz, vx, vz, running) {
    A.M = M;
    A.B = B;
    if (B) B.ap = A;
    const on = !!B && B.on;
    A.px = on ? B.x + (M && M.sx ? M.sx : 0) : hx;
    A.pz = on ? B.z + (M && M.sz ? M.sz : 0) : hz;
    const sh = M && M.sh && M.sh.on ? M.sh : null;
    const held = !!sh && !!sh.held;
    A.down = pinned(M, B, running);
    const F = D.AirFight;
    const fl = (!held && running) ? 0 : M && M.c && F && F.logic ? F.logic.flatOf(M.c, M.t) : 0;
    A.flat = !!M && (held ? !!sh.down || fl > 0.5 : !running && (fl > 0.5 || M.u > 0.5 || (!!M.lie && !M.turnUp && M.u > 0.1)));
    if (A.flat) {
      const k = (A.S && A.S.k) || 1.3;
      if (held && sh.down) {
        const ex = sh.ex, ez = sh.ez, ux = sh.ux || 0, uz = sh.uz || 0;
        if (fl > 0.6 && F && F.table && F.table()) {
          body(A, M, A.px, A.pz, k, M.yaw);
          A.x0 += ex - A.px; A.z0 += ez - A.pz; A.x1 += ex - A.px; A.z1 += ez - A.pz;
        } else { A.x0 = ex + ux * 0.85 * k; A.z0 = ez + uz * 0.85 * k; A.x1 = ex - ux * 0.85 * k; A.z1 = ez - uz * 0.85 * k; }
      } else if (fl > 0.5) body(A, M, A.px, A.pz, k, M.yaw);
      else { const fx = -Math.sin(M.yaw), fz = -Math.cos(M.yaw); A.x0 = A.px + fx * 0.85 * k; A.z0 = A.pz + fz * 0.85 * k; A.x1 = A.px - fx * 0.85 * k; A.z1 = A.pz - fz * 0.85 * k; }
    }
    A.moving = held ? false : running || (on && B.go);
    A.free = A.moving && !A.down;
    A.bvx = on ? B.vx : vx; A.bvz = on ? B.vz : vz;
    A.ex = A.ez = 0;
    const wx = P.w ? P.w.vx || 0 : 0, wz = P.w ? P.w.vz || 0 : 0;
    A.ux = A.uz = 0;
    if (held) { A.nx = sh.ex; A.nz = sh.ez; A.bvx = A.bvz = 0; }
    else if (running) {
      A.nx = A.px; A.nz = A.pz;
      if (on) {
        const tx = hx - B.fz * B.lane + A.x, tz = hz + B.fx * B.lane + A.z;
        A.ex = tx - B.x; A.ez = tz - B.z;
        A.bvx = vx; A.bvz = vz;
        if (B.soft > 0 || (B.wy && B.wy.on) || hyp(A.ex, A.ez) > 4 || (B.home && hyp(A.ex, A.ez) > 1.5)) { A.ex = A.ez = 0; A.bvx = B.vx; A.bvz = B.vz; }
        A.ux = B.vx - A.bvx - A.ex * 2.5; A.uz = B.vz - A.bvz - A.ez * 2.5;
      } else A.ux = A.uz = 0;
      if (wx || wz) { A.bvx += wx * 0.6; A.bvz += wz * 0.6; }
    } else if (on) {
      A.nx = B.home ? hx : B.tx; A.nz = B.home ? hz : B.tz;
      if (!B.go) { A.nx = A.px; A.nz = A.pz; A.bvx = A.bvz = 0; }
      else { A.ex = A.nx - A.px; A.ez = A.nz - A.pz; }
    } else { A.nx = A.px; A.nz = A.pz; }
    A.rx = A.rz = 0;
    if (A.free && A.moving) {
      const l = -A.x * A.fz + A.z * A.fx, f = A.x * A.fx + A.z * A.fz;
      if (!running) { A.rx = A.rz = 0; } else {
      A.rx = -A.fz * (A.tl - l) + A.fx * (A.tf - f); A.rz = A.fx * (A.tl - l) + A.fz * (A.tf - f); }
    }
    A.committed = A.side !== 0 || Math.abs(A.tl) > 0.1 || Math.abs(A.tf) > 0.1;
    A.running = running && !held;
    if (A.cell < 0) put(A);
  }

  /** Before the squad is stepped. True when its men need to be kept apart. */
  function squad(C, Q, vx, vz, running, fresh) {
    if (!open) return false;
    const S = C.fight && C.fight.Q === Q ? C.fight : null;
    let want = false;
    for (let i = 0; i < Q.men.length; i++) {
      const P = Q.men[i], B = P.b, M = S ? S.men[i] : null;
      if (api.off && !P.ap) continue;
      const A = of(P, Q, C, S, i);
      A.S = S; A.i = i;
      if (fresh) wipe(A);
      if (B && A.B && A.B !== B) wipe(A);
      A.frame = frameNo;
      const hx = Q.x + P.ox + (M ? M.ex : 0) + (P.w ? P.w.ox : 0), hz = Q.z + P.oz + (M ? M.ez : 0) + (P.w ? P.w.oz : 0);
      if (!B || !B.on) read(A, P, B, M, hx, hz, vx, vz, running);
      else if (fresh) read(A, P, null, M, hx, hz, vx, vz, running);
      else { A.M = M; A.B = B; B.ap = A; }
      if (A.x || A.z || A.stood || A.step) want = true;
    }
    if (api.off || want || fresh || !Q.men.length) return want;
    if ((frameNo + (Q.men[0].ap.id | 0)) % 3) return false;
    for (let i = 0; i < Q.men.length; i++) {
      const A = Q.men[i].ap;
      if (A.down) continue;
      const L = gather(A, A.px + vx * 0.5, A.pz + vz * 0.5, running ? 3 + hyp(vx, vz) * 1.1 : 2.5);
      for (let k = 0; k < L.length; k++) {
        const O = L[k];
        if (O.Q === Q && !O.flat && O.running === running) {
          if (hyp(O.px - A.px, O.pz - A.pz) < 0.95) return true;
          continue;
        }
        if (O.flat) { if (seg(O, A.px, A.pz) < 1.2) return true;
          if (running) for (let j = 1; j < 6; j++) if (seg(O, A.px + vx * j * 0.25, A.pz + vz * j * 0.25) < 1.5) return true; continue; }
        if (running) { if (closest(O, A.px, A.pz, vx, vz) < 1.6) return true; }
        else if (!O.moving && hyp(O.nx - A.px, O.nz - A.pz) < STAND + 0.2) return true;
      }
    }
    return false;
  }
  function closest(O, x, z, vx, vz) {
    const dx = O.px - x, dz = O.pz - z, rx = O.bvx - vx, rz = O.bvz - vz, v = rx * rx + rz * rz;
    const t = v > 1e-4 ? clamp(-(dx * rx + dz * rz) / v, 0, 1.2) : 0;
    return hyp(dx + rx * t, dz + rz * t);
  }

  // ---------- standing ----------
  /** How far (x, z) is taken by other men. 0 is clear. */
  function taken(B, x, z, gathered) {
    if (!live()) return 0;
    const A = B && B.ap, L = gathered ? near : gather(A, x, z, 2);
    let c = 0;
    for (let k = 0; k < L.length; k++) {
      const O = L[k];
      if (O.nx - x > 3 || x - O.nx > 3 || O.nz - z > 3 || z - O.nz > 3) continue;
      if (O.running && !O.dead && !O.flat) continue;
      work.costs++;
      c += cost(A, O, x, z, false);
    }
    return c;
  }
  function cost(A, O, x, z, yieldOnly) {
    if (O.dead || O.flat) {
      const d = seg(O, x, z);
      let c = d < BODY + 0.1 ? (BODY + 0.1 - d) * 3 + 0.5 : 0;
      if (!O.dead) { const e = hyp(O.px - x, O.pz - z); if (e < STAND) c = Math.max(c, (STAND - e) * 2 + 0.3); }
      return c;
    }
    if (O.running) return 0;
    if (yieldOnly && A && !O.down && !O.moving && !A.moving && (O.settled > A.settled || (O.settled === A.settled && O.id > A.id))) return 0;
    if (yieldOnly && A && !O.down && O.moving && !A.moving) return 0;
    if (yieldOnly && A && !O.down && O.moving && A.moving && O.id > A.id) return 0;
    const dx = O.nx - x, dz = O.nz - z;
    if (!O.moving && (dx > STAND || dx < -STAND || dz > STAND || dz < -STAND)) return 0;
    let d = hyp(dx, dz);
    if (O.moving) d = Math.min(d, hyp(O.px - x, O.pz - z) + 0.3);
    return d < STAND ? (STAND - d) * 2 + 0.2 : 0;
  }
  function crowd(A, x, z, yieldOnly) {
    let c = 0;
    for (let k = 0; k < near.length; k++) {
      const O = near[k];
      if (O.running && !O.dead && !O.flat) continue;
      c += cost(A, O, x, z, yieldOnly);
    }
    return c;
  }
  function onBody(x, z) {
    for (let k = 0; k < near.length; k++) { const O = near[k]; if ((O.dead || O.flat) && seg(O, x, z) < BODY) return true; }
    return false;
  }
  function onBodyNow(A, B) { gather(A, B.x, B.z, 2); return onBody(B.x, B.z); }
  function ground(x, z) {
    if (!map || !D.Map || !D.Map.isWalkable) return true;
    return D.Map.isWalkable(map, Math.floor(x / 10), Math.floor(z / 10));
  }
  function stones(F, Q) { return F && D.FPDetour ? D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, 12) : null; }

  /** Whether a man standing at (x, z) would be in line with a friend. */
  function inLine(A, x, z, fx, fz) {
    let c = 0;
    for (let k = 0; k < near.length; k++) {
      const O = near[k];
      if (O.dead || O.flat || O.running || O.owner !== A.owner) continue;
      const dx = O.nx - x, dz = O.nz - z, al = dx * fx + dz * fz;
      if (al > 8 || al < -8) continue;
      const l = Math.abs(dz * fx - dx * fz);
      if (l < 1) c += 1 - l;
    }
    return c;
  }

  const RC = new Float64Array(16), RS = new Float64Array(16), subH = [], subS = [], subM = [];
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; RC[i] = Math.cos(a); RS[i] = Math.sin(a); }
  /** The hulls in L that may come within e of the box. */
  function hullsIn(L, ax, az, bx, bz, e) {
    let m = 0;
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (H.x1 + e < ax || H.x0 - e > bx || H.z1 + e < az || H.z0 - e > bz) continue;
      subH[m++] = H;
    }
    if (subH.length !== m) subH.length = m;
    return subH;
  }
  function stonesIn(R, ax, az, bx, bz, e) {
    let m = 0;
    for (let i = 0; i < R.length; i++) {
      const r = R[i], g = r.r + e;
      if (r.x + g < ax || r.x - g > bx || r.z + g < az || r.z - g > bz) continue;
      subS[m++] = r;
    }
    if (subS.length !== m) subS.length = m;
    return subS;
  }

  function findSpot(A, B, L0, hx, hz, fx, fz, R, aim) {
    const K = kit(), L = hullsIn(L0, B.x - 2.4, B.z - 2.4, B.x + 2.4, B.z + 2.4, 1.25);
    const on0 = onBody(B.x, B.z);
    const here = K.room(L, B.x, B.z, true, 1.2), pad = Math.min(0.9, Math.max(on0 ? 0.45 : 0.6, here));
    const st0 = R && R.length ? D.FPDetour.room(R, B.x, B.z, 1) : 1, sp = Math.min(0.5, st0);
    const S = R && R.length ? stonesIn(R, B.x - 2.4, B.z - 2.4, B.x + 2.4, B.z + 2.4, 1.05) : null;
    let nm = 0;
    for (let i = 0; i < near.length; i++) {
      const O = near[i];
      if (O.running && !O.dead && !O.flat) continue;
      if (!O.dead && !O.flat && !O.moving && (Math.abs(O.nx - B.x) > 3.5 || Math.abs(O.nz - B.z) > 3.5)) continue;
      subM[nm++] = O;
    }
    const line0 = aim ? inLine(A, B.x, B.z, fx, fz) : 0;
    const walk0 = ground(B.x, B.z);
    let best = 1e9, bx = NaN, bz = NaN;
    const far0 = hyp(B.x - hx, B.z - hz);
    for (let ring = 1; ring <= 6; ring++) {
      const r = ring * 0.4;
      if (r > best) break;
      for (let i = 0; i < 16; i++) {
        const c = RC[i], s = RS[i];
        const x = B.x + c * r, z = B.z + s * r, far = hyp(x - hx, z - hz);
        if (far > 6 && far > far0) continue;
        let k = r + far * 0.8;
        if (k >= best) continue;
        const side = -fz * c + fx * s;
        if (aim) k += Math.abs(c * fx + s * fz) * 0.35;
        if (A.side && side * A.side < -0.2) k += 0.4;
        else if (!A.side && side < 0) k += 0.05;
        if (k >= best) continue;
        let cr = 0;
        for (let j = 0; j < nm; j++) { work.costs++; cr += cost(A, subM[j], x, z, false); }
        k += cr * 4 + (cr > 0 ? 0.5 : 0);
        if (k >= best) continue;
        if (L.length) {
          if (K.room(L, x, z, true, 1.2) < pad) continue;
          if (!K.open(L, B.x, B.z, x, z, 0.4) && here > 0.4) continue;
        }
        if (S && S.length) { work.stones++; if (D.FPDetour.room(S, x, z, 1) < 0.5 || !D.FPDetour.clear(S, B.x, B.z, x, z, sp - 0.05)) continue; }
        if (walk0 && !ground(x, z)) continue;
        if (aim) { const l = inLine(A, x, z, fx, fz); if (l > line0) k += (l - line0) * 3; else k -= (line0 - l) * 0.3; }
        if (!on0 && onBody((x + B.x) / 2, (z + B.z) / 2)) k += 0.6;
        if (k < best) { best = k; bx = x; bz = z; }
      }
    }
    for (let i = 0; i < nm; i++) subM[i] = null;
    if (bx !== bx) return false;
    A.ax = bx; A.az = bz;
    return true;
  }

  /** Before a halted man is stepped. True when he has to set off now. */
  function stand(P, B, L, hx, hz, dt, F, Q, M) {
    const A = P.ap;
    if (!A || A.gone) return false;
    if (api.off) {
      if (A.stood) { A.stood = false; A.step = false; B.wait = 0; B.calm = 2; }
      return false;
    }
    const K = kit();
    if (frozen(M, B)) {
      // He stays where he lies.
      if ((A.stood || A.step) && K.room(L, B.x, B.z, true, 1) > 0.5) {
        if (A.step) { B.go = false; B.vx = B.vz = 0; A.step = false; }
        if (!B.go) { B.home = false; B.held = true; B.tx = A.sx = B.x; B.tz = A.sz = B.z; B.calm = 0; A.stood = true; }
      }
      return false;
    }
    A.look -= dt;
    if (A.step && !B.go) A.step = false;
    if (A.step && A.stood && B.go && hyp(B.tx - A.sx, B.tz - A.sz) > 0.05) { A.step = A.stood = false; }
    if (A.look > 0) return false;
    A.look = 0.15 + (A.id % 4) * 0.02;
    if (B.soft > 0 || B.hurry) return false;
    if (M && M.sh && M.sh.stay > 0 && !onBodyNow(A, B)) return false;
    const tx = B.home ? hx : B.tx, tz = B.home ? hz : B.tz;
    gather(A, B.x, B.z, 4.5);
    const gx = B.go ? tx : B.x, gz = B.go ? tz : B.z;
    if (B.go && hyp(tx - B.x, tz - B.z) > 2.5) return false;
    const c = crowd(A, gx, gz, true);
    const firing = Q.aim > 0 || (!!A.S && A.S.mode === 'fight');
    if (c > (firing ? 0.7 : 0.25) || onBody(gx, gz)) {
      if (B.go && A.step && c < 0.8 && !onBody(gx, gz)) return false;
      if (K.room(L, B.x, B.z, true, 1) < 0.55 && !(onBody(gx, gz) && K.room(L, B.x, B.z, true, 1) > 0.4)) return false;
      const S = A.S, T = S && S.trig;
      let fx = -Math.sin(P.yaw || 0), fz = -Math.cos(P.yaw || 0);
      if (T && T.known) { const l = hyp(T.tx - B.x, T.tz - B.z); if (l > 1) { fx = (T.tx - B.x) / l; fz = (T.tz - B.z) / l; } }
      const aim = Q.aim > 0 || (!!S && S.mode === 'fight');
      if (B.go && hyp(tx - B.x, tz - B.z) > 0.8 && !onBody(B.x, B.z) && crowd(A, B.x, B.z, false) < 0.2 && K.room(L, B.x, B.z, true, 1) > 0.6) {
        A.ax = B.x; A.az = B.z;
      } else if (!findSpot(A, B, L, hx, hz, fx, fz, stones(F, Q), aim)) { stats.blocked++; A.look = 0.5; return false; }
      const ca = crowd(A, A.ax, A.az, false);
      if ((ca >= c || ca > 0.6) && !onBody(gx, gz)) { A.look = 0.5; return false; }
      const side = -(A.ax - B.x) * fz + (A.az - B.z) * fx;
      if (!A.side && Math.abs(side) > 0.1) A.side = side > 0 ? 1 : -1;
      B.tx = A.ax; B.tz = A.az; B.home = false; B.held = true; B.calm = 0; B.rest = false;
      A.stood = true; A.step = true; A.calm = 0; A.settled = frameNo;
      A.sx = A.ax; A.sz = A.az;
      B.go = true; B.stuck = 0; B.hurry = false;
      stats.stood++;
      return true;
    }
    if (A.stood && !B.go) {
      if (B.home || hyp(B.tx - A.sx, B.tz - A.sz) > 0.05) { A.stood = false; return false; }
      const back = hyp(hx - B.x, hz - B.z);
      if (crowd(A, hx, hz, false) > 0.01 || onBody(hx, hz) || K.room(L, hx, hz, true, 1.5) < 1.2) { A.calm = 0; return false; }
      A.calm += 0.18;
      if (A.calm < (firing ? 3.5 : 0.8)) return false;
      if (firing && back < 1.6) return false;
      if (L.length && !K.open(L, B.x, B.z, hx, hz, 0.3)) return false;
      A.stood = false; A.side = 0; A.calm = 0;
      B.home = true; B.tx = hx; B.tz = hz; B.rest = false; B.calm = 0;
      if (back > 0.15) { B.go = true; B.stuck = 0; B.hurry = false; A.step = true; }
      return true;
    }
    return false;
  }

  // ---------- on the move ----------
  const TS = [0.12, 0.3, 0.55, 0.85, 1.2];
  const mx = new Float64Array(5), mz = new Float64Array(5), mg = new Float64Array(5), ms = new Float64Array(5);
  const cand = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2, -2, 2.4, -2.4];
  const pred = new Float64Array(13 * 10), share = new Float64Array(12), leasts = new Float64Array(12), los = new Float64Array(12), his = new Float64Array(12), kept = new Array(12).fill(null), flo = new Float64Array(12), fhi = new Float64Array(12);
  const EK = TS.map((t) => 1 - Math.exp(-2.5 * t)), RK = TS.map((t) => Math.min(1, t * 1.8)), WK = [0.9, 1.1, 1.15, 1, 0.8], RK2 = new Float64Array(5), UK = TS.map((t) => t * Math.exp(-3 * t)), FK = new Float64Array(5);
  const cx = new Float64Array(5), cz = new Float64Array(5);
  let hx0 = 0, hz0 = 0;

  function predict(O, k) {
    let l2 = 0, v2 = 0;
    if (!O.flat && !O.dead && !O.running && O.moving) { l2 = hyp(O.ex, O.ez); v2 = hyp(O.bvx, O.bvz); }
    for (let j = 0; j < 5; j++) {
      const t = TS[j];
      let x, z;
      if (O.flat || O.dead) { x = O.px; z = O.pz; }
      else if (O.running) {
        const e = EK[j], r = RK[j];
        x = O.px + O.bvx * t + O.ex * e + O.rx * r + O.ux * UK[j]; z = O.pz + O.bvz * t + O.ez * e + O.rz * r + O.uz * UK[j];
      } else if (O.moving) {
        const e = l2 > 1e-3 ? Math.min(1, (v2 * t) / l2) : 0;
        x = O.px + O.ex * e; z = O.pz + O.ez * e;
      } else { x = O.nx; z = O.nz; }
      pred[k * 10 + j * 2] = x; pred[k * 10 + j * 2 + 1] = z;
    }
  }

  function choose(A, B, L0, bx, bz, tx, tz, fx, fz, sp, running, R0, l0, f0, e, rounded) {
    const K = kit(), nx = -fz, nz = fx;
    const ex = tx - bx, ez = tz - bz;
    for (let j = 0; j < 5; j++) {
      const t = TS[j];
      if (rounded) { mx[j] = bx + B.vx * t; mz[j] = bz + B.vz * t; }
      else if (running) { mx[j] = bx + fx * sp * t + ex * EK[j] + (B.vx - fx * sp - ex * 2.5) * UK[j]; mz[j] = bz + fz * sp * t + ez * EK[j] + (B.vz - fz * sp - ez * 2.5) * UK[j]; }
      else { const k = e > 1e-3 ? Math.min(1, (sp * t) / e) : 0; mx[j] = bx + ex * k; mz[j] = bz + ez * k; }
    }
    let n = 0, close = false, upright = false;
    for (let k = 0; k < near.length; k++) {
      const O = near[k];
      predict(O, 12);
      if (!O.flat) {
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (let j = 0; j < 5; j++) {
          const qx = pred[120 + j * 2] - mx[j], qz = pred[121 + j * 2] - mz[j];
          if (qx < x0) x0 = qx;
          if (qx > x1) x1 = qx;
          if (qz < z0) z0 = qz;
          if (qz > z1) z1 = qz;
        }
        if (x0 > WIDE + 1.01 || x1 < -WIDE - 1.01 || z0 > WIDE + 1.01 || z1 < -WIDE - 1.01) continue;
      }
      work.costs++;
      let least = 9, lo = 9, hi = -9, ax = 0, az = 0, a0 = 9, a1 = -9;
      for (let j = 0; j < 5; j++) {
        const qx = pred[120 + j * 2] - mx[j], qz = pred[121 + j * 2] - mz[j];
        let d = O.flat ? seg(O, mx[j], mz[j]) : hyp(qx, qz);
        if (j > 0 && !O.flat) { const ux = qx - ax, uz = qz - az, u = ux * ux + uz * uz; if (u > 1e-4) { const w = clamp(-(ax * ux + az * uz) / u, 0, 1); d = Math.min(d, hyp(ax + ux * w, az + uz * w)); } }
        ax = qx; az = qz;
        if (d < least) least = d;
        const l = qx * nx + qz * nz;
        if (l < lo) lo = l;
        if (l > hi) hi = l;
        const g = qx * fx + qz * fz;
        if (g < a0) a0 = g;
        if (g > a1) a1 = g;
      }
      if (least > WIDE + 1) continue;
      if (least < 1.5 + Math.abs(l0) * 0.5) close = true;
      let at = n;
      if (n === 10) {
        at = 0;
        for (let i = 1; i < 10; i++) if (leasts[i] > leasts[at]) at = i;
        if (leasts[at] <= least) continue;
      } else n++;
      if (!O.flat) upright = true;
      for (let j = 0; j < 10; j++) pred[at * 10 + j] = pred[120 + j];
      share[at] = O.free && O.running && !O.committed && O.id > A.id && running ? (O.bvx * fx + O.bvz * fz < 0 ? 0.85 : 1.05) : GAP;
      leasts[at] = least; los[at] = lo; his[at] = hi; flo[at] = a0; fhi[at] = a1;
      kept[at] = O;
    }
    A.tight = false;
    if (!n || (!close && Math.abs(l0) < 0.3)) { A.tl = 0; A.tf = 0; for (let i = 0; i < n; i++) kept[i] = null; return; }
    const lane = running ? (tx - hx0) * nx + (tz - hz0) * nz : 0;
    const stony = !!R0 && R0.length > 0;
    let ax0 = B.x, ax1 = B.x, az0 = B.z, az1 = B.z;
    for (let j = 0; j < 5; j++) {
      if (mx[j] < ax0) ax0 = mx[j];
      if (mx[j] > ax1) ax1 = mx[j];
      if (mz[j] < az0) az0 = mz[j];
      if (mz[j] > az1) az1 = mz[j];
    }
    const reach = (Math.max(2.4, Math.abs(l0), Math.abs(A.tl)) + Math.max(1.5, Math.abs(f0))) * Math.max(1, Math.abs(fx) + Math.abs(fz)) + 3.05;
    const L = hullsIn(L0, ax0, az0, ax1, az1, reach), R = stony ? stonesIn(R0, ax0, az0, ax1, az1, reach) : R0;
    for (let j = 0; j < 5; j++) {
      mg[j] = L.length ? K.room(L, mx[j], mz[j], true, 3) : 3;
      ms[j] = stony && R.length ? D.FPDetour.room(R, mx[j], mz[j], 3) : 3;
    }
    const st0 = stony && R.length ? D.FPDetour.room(R, B.x, B.z, 1) : 1;
    const walk0 = ground(B.x, B.z);
    let best = 1e9, bl = 0, bf = 0, bo = 0;
    const passes = running && upright ? 4 : 1;
    for (let p = 0; p < passes; p++) {
      const cf = p === 0 ? 0 : p === 1 ? -1 : p === 2 ? 0.6 : -1.5;
      if (p === 2 && L0.length && mg[2] < 2.5) continue;
      if (p > 0 && (best < 1.6 || bo < 1)) break;
      if (p === 3 && (bo < 2.5 || mg[2] < 2.5)) break;
      const fm = Math.abs(cf - f0), fk = fm > 1e-3 ? 1.6 / fm : 9;
      for (let j = 0; j < 5; j++) FK[j] = f0 + (cf - f0) * Math.min(1, TS[j] * Math.min(2.2, fk));
      for (let c = -1; c < cand.length; c++) {
        const cl = c < 0 ? A.tl : cand[c];
        if (c < 0 && Math.abs(cl) < 1e-3) continue;
        if (Math.abs(cl) > 2 && upright && (B.home || mg[2] < 3)) continue;
        if (!running && Math.abs(cl) > 1.6) continue;
        if (p > 0 && (Math.abs(cl) > 1.3 || (c >= 0 && c & 1) || (p === 3 && c > 0 && c < 3))) continue;
        let k = Math.abs(cl) * (upright ? 0.9 : 0.6) + Math.abs(cl - A.tl) * 0.7 + Math.abs(cf) * 0.6 + Math.abs(cf - A.tf) * 0.5;
        if (A.side && cl * A.side < -0.05) k += 5;
        if (cl < -0.05 && !A.side) k += 0.12;
        if (running) k += Math.abs(lane + cl) > Math.abs(lane) ? (Math.abs(lane + cl) - Math.abs(lane)) * 0.9 : 0;
        if (running && B.home && upright) k += Math.abs(cl) * 0.5;
        if (Math.abs(lane + cl) > 6.5 && running) k += 4;
        if (k >= best) continue;
        const lm = Math.abs(cl - l0), lk = lm > 1e-3 ? 1.9 / lm : 9;
        for (let j = 0; j < 5; j++) {
          const l = (RK2[j] = l0 + (cl - l0) * Math.min(1, TS[j] * Math.min(2.2, lk))), f = FK[j];
          cx[j] = mx[j] + nx * l + fx * f; cz[j] = mz[j] + nz * l + fz * f;
        }
        const k0 = k;
        for (let i = 0; i < n && k < best; i++) {
          const O = kept[i], want = O.flat ? BODY + 0.35 : share[i];
          if (!O.flat) {
            const c0 = cl < l0 ? cl : l0, c1 = cl < l0 ? l0 : cl;
            if (los[i] > c1 + want || his[i] < c0 - want) continue;
            const g0 = cf < f0 ? cf : f0, g1 = cf < f0 ? f0 : cf;
            if (flo[i] > g1 + want || fhi[i] < g0 - want) continue;
          }
          let worst = 0, sum = 0, ax = 0, az = 0;
          for (let j = 0; j < 5; j++) {
            const x = cx[j], z = cz[j];
            let d;
            if (O.flat) {
              d = seg(O, x, z);
              if (!O.dead) { const d2 = hyp(O.px - x, O.pz - z) - 0.15; if (d2 < d) d = d2; }
              if (j > 0) { const d3 = seg(O, (x + ax) / 2, (z + az) / 2); if (d3 < d) d = d3; }
              ax = x; az = z;
            } else {
              const qx = pred[i * 10 + j * 2] - x, qz = pred[i * 10 + j * 2 + 1] - z;
              if (j > 0 && ((qx > want && ax > want) || (qx < -want && ax < -want) || (qz > want && az > want) || (qz < -want && az < -want))) { ax = qx; az = qz; continue; }
              d = hyp(qx, qz);
              if (j > 0) {
                const ux = qx - ax, uz = qz - az, u = ux * ux + uz * uz;
                if (u > 1e-4) { const w = clamp(-(ax * ux + az * uz) / u, 0, 1); d = Math.min(d, hyp(ax + ux * w, az + uz * w)); }
              }
              ax = qx; az = qz;
            }
            if (d < want) {
              const w = ((want - d) * 4 + (d < 0.85 ? (0.85 - d) * 10 + 0.4 : 0)) * WK[j] * (O.flat ? 1.3 : 1);
              if (w > worst) worst = w;
              sum += w;
            }
          }
          k += worst * 1.5 + sum * 0.3;
        }
        if (k >= best) continue;
        if (cl || cf) {
          let blocked = false;
          for (let j = 0; j < 5; j += 1) {
            const o = Math.abs(RK2[j]) + Math.abs(FK[j]), x = cx[j], z = cz[j];
            if (mg[j] - o < 0.9) {
              work.room++;
              const g = K.room(L, x, z, true, 1);
              if (g < 0.75 && g < mg[j] - 0.01) { blocked = true; break; }
            }
            if (stony && ms[j] - o < 0.5) {
              work.stones++;
              const g = D.FPDetour.room(R, x, z, 0.6);
              if (g < 0.45 && g < Math.min(ms[j], st0 + 0.2) - 0.01) { blocked = true; break; }
            }
            if (walk0 && j === 2 && !ground(x, z)) { blocked = true; break; }
          }
          if (blocked) continue;
        }
        if (k < best) { best = k; bl = cl; bf = cf; bo = k - k0; }
      }
    }
    if (best >= 1e9) { stats.blocked++; bl = 0; bf = 0; }
    A.tight = bo > 1;
    for (let i = 0; i < n && !A.tight; i++) if (leasts[i] < 1) A.tight = true;
    if (Math.abs(bl) > 0.2) {
      const s = bl > 0 ? 1 : -1;
      if (!A.side) { stats.aside++; A.side = s; }
      else if (A.side !== s) { stats.flips++; A.side = s; }
      else stats.kept++;
      A.sideT = 1.1;
    }
    A.tl = bl; A.tf = bf;
    for (let i = 0; i < n; i++) kept[i] = null;
    if (n > 5) A.wait += 0.1;
  }

  /** Whether a man keeping to his place has to be stepped. */
  function wants(P) {
    const A = P.ap;
    return !!A && !A.gone && (A.want || A.x !== 0 || A.z !== 0);
  }

  /** Bear aside. (tx, tz) is where js/fp/airberth.js means him to go. Leaves the shift in P.ap. */
  function steer(P, B, L, hx, hz, tx, tz, vx, vz, sp, running, dt, F, Q, M, danger, rounded) {
    const A = P.ap;
    if (!A || A.gone || dt <= 0) return;
    B.apx = B.apz = 0;
    A.B = B; B.ap = A;
    const x0 = A.x, z0 = A.z;
    if (pinned(M, B, running)) {
      A.vl = A.vf = A.vx = A.vz = 0; A.tl = -A.x * A.fz + A.z * A.fx; A.tf = A.x * A.fx + A.z * A.fz;
      A.want = false;
      return;
    }
    if (running && !A.ran) {
      A.stood = A.step = false; A.wait = 0; A.side = 0; A.sideT = 0; A.tl = A.tf = A.vl = A.vf = 0; A.dx = A.dz = 0; A.lane = B.lane;
      A.fx = B.fx; A.fz = B.fz;
      A.ran = true;
    }
    if (!running && A.step) return;
    if (running && (Math.abs(B.lane - A.lane) > 0.3 || B.fx * A.fx0 + B.fz * A.fz0 < 0.95)) {
      // His lane round the hulls moved: look again at once.
      A.wait = 0; A.fx0 = B.fx; A.fz0 = B.fz;
      if (!B.home && A.side && (B.lane - A.lane) * A.side < -1.5) { A.side = 0; A.sideT = 0; }
      A.lane = B.lane;
    }
    let fx, fz, e = 0, v = sp;
    if (running) { fx = B.fx; fz = B.fz; }
    else {
      const dx = tx - B.x + A.dx, dz = tz - B.z + A.dz;
      e = hyp(dx, dz);
      if (e > 0.3) { fx = dx / e; fz = dz / e; } else { fx = A.fx; fz = A.fz; }
      v = Math.max(1.5, hyp(B.vx, B.vz));
    }
    A.fx = fx; A.fz = fz;
    const nx = -fz, nz = fx, sx = running ? A.x : A.dx, sz = running ? A.z : A.dz;
    const l = sx * nx + sz * nz, f = sx * fx + sz * fz;
    const bx = B.x - sx, bz = B.z - sz;
    A.wait -= dt;
    A.sideT -= dt;
    if (A.sideT <= 0 && Math.abs(A.tl) < 0.1) A.side = 0;
    if (api.off || (!running && e < 0.9)) { A.tl = A.tf = 0; A.wait = 0; }
    else if (running && B.soft > 0) { A.tl = A.tf = 0; A.wait = 0.1; }
    else if (A.wait <= 0) {
      A.wait = 0.15 + (A.id % 3) * 0.02;
      hx0 = hx; hz0 = hz;
      gather(A, B.x + fx * v * 0.5, B.z + fz * v * 0.5, 2.5 + v * 0.8);
      choose(A, B, L, bx, bz, tx, tz, fx, fz, v, running, stones(F, Q), l, f, e, rounded || B.soft > 0);
      if (!running && e < 2) A.tl *= clamp((e - 0.9) / 1.1, 0, 1);
    }
    let pl = 0, pf = 0;
    if (!api.off && running && B.soft <= 0) {
      // Shoulders that are about to touch give way at once.
      const i0 = Math.floor((B.x - 1) / CELL), i1 = Math.floor((B.x + 1) / CELL), j0 = Math.floor((B.z - 1) / CELL), j1 = Math.floor((B.z + 1) / CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const q = cellOf(i, j), e2 = filled[q];
        if (!e2) continue;
        const a = cells[q];
        for (let k = 0; k < e2; k++) {
          const O = a[k];
          if (O === A || O.gone || O.dead || O.flat) continue;
          const qx = B.x - O.px, qz = B.z - O.pz;
          if (qx > 1 || qx < -1 || qz > 1 || qz < -1) continue;
          const d = hyp(qx, qz);
          if (d > 0.95) continue;
          let ul = qx * nx + qz * nz, uf = qx * fx + qz * fz;
          if (Math.abs(ul) < 0.08) ul = 0.08 * (A.side || (A.id > O.id ? 1 : -1));
          const u = hyp(ul, uf), w = (0.95 - d) * (O.free ? 3 : 4) / u;
          pl += ul * w; pf += uf * w;
        }
      }
      if (pl || pf) { pl = clamp(pl, -1.5, 1.5); pf = clamp(pf, -1, danger ? 0 : 0.8); }
    }
    const top = Math.min(danger ? 1.5 : 2.3, Math.max(1.2, v * 0.38)), acc = 8;
    const back = Math.abs(A.tl) < Math.abs(l) && !api.off ? 0.7 : 1;
    let wl = clamp((A.tl - l) * 4, -top * back, top * back), wf = clamp((A.tf - f) * 3.5, -1.8, 1.6);
    if (pl) wl = clamp(wl + pl, -2.2, 2.2);
    if (pf) wf = clamp(wf + pf, -1.8, 1.4);
    const al = pl ? 14 : acc;
    A.vl += clamp(wl - A.vl, -al * dt, al * dt);
    A.vf += clamp(wf - A.vf, -acc * dt, acc * dt);
    let dl = A.vl * dt, df = A.vf * dt;
    if (!pl && Math.abs(A.tl - l) < 0.015 && Math.abs(A.vl) < 0.15) { dl = A.tl - l; A.vl = 0; }
    if (!pf && Math.abs(A.tf - f) < 0.015 && Math.abs(A.vf) < 0.15) { df = A.tf - f; A.vf = 0; }
    if (Math.abs(l + dl) > 2.4 && Math.abs(l + dl) > Math.abs(l)) dl = 0;
    if (pl && Math.abs(l + dl) > Math.abs(A.tl) && (l + dl) * pl > 0) A.tl = clamp(l + dl, -2, 2);
    if (Math.abs(f + df) > 1.6 && Math.abs(f + df) > Math.abs(f)) df = 0;
    if (hyp(l + dl, f + df) > 2.6 && hyp(l + dl, f + df) > hyp(l, f)) dl = df = 0;
    if (danger && df > 0 && f + df > 0.6) df = 0;
    let dx = nx * dl + fx * df, dz = nz * dl + fz * df;
    const len = hyp(dx, dz), most = Math.min(0.1, 2.5 * dt);
    if (len > most) { dx *= most / len; dz *= most / len; }
    if (len > 0) {
      const K = kit(), x = B.x + dx, z = B.z + dz;
      if (L.length) {
        const g1 = K.room(L, x, z, true, 1);
        work.room++;
        const h1 = K.room(L, x, z, false, 0.8);
        if (g1 < 0.7 || h1 < 0.65) {
          work.room++;
          const g0 = K.room(L, B.x, B.z, true, 1), h0 = K.room(L, B.x, B.z, false, 0.8);
          if ((g1 < 0.7 && g1 < g0 - 1e-4) || (h1 < 0.65 && h1 < h0 - 1e-4)) {
            if (Math.abs(dl) > 0 && Math.abs(df) > 0) { dx = fx * df; dz = fz * df; A.vl = 0; A.tl = l; }
            const g3 = K.room(L, B.x + dx, B.z + dz, true, 1), h3 = K.room(L, B.x + dx, B.z + dz, false, 0.8);
            if ((g3 < 0.7 && g3 < g0 - 1e-4) || (h3 < 0.65 && h3 < h0 - 1e-4)) { dx = dz = 0; A.vl = A.vf = 0; A.tl = l; A.tf = f; }
            A.wait = Math.min(A.wait, 0.08);
            stats.blocked++;
          }
        }
      }
      if (dx || dz) {
        const R = stones(F, Q);
        if (R && R.length) {
          const g1 = D.FPDetour.room(R, x, z, 0.6);
          work.stones++;
          if (g1 < 0.45 && g1 < D.FPDetour.room(R, B.x, B.z, 0.6)) { dx = dz = 0; A.vl = A.vf = 0; A.wait = Math.min(A.wait, 0.05); A.tl = l; A.tf = f; stats.blocked++; }
        }
      }
      if ((dx || dz) && hyp(B.ox + dx, B.oz + dz) > 7.2 && hyp(B.ox + dx, B.oz + dz) > hyp(B.ox, B.oz)) { dx = dz = 0; A.vl = A.vf = 0; }
    }
    if (!pl && !pf && A.tl === 0 && A.tf === 0 && Math.abs(sx + dx) + Math.abs(sz + dz) < 0.02) { dx = -sx; dz = -sz; A.vl = A.vf = 0; }
    A.x = x0 + dx; A.z = z0 + dz;
    if (running && A.tl === 0 && A.tf === 0 && Math.abs(A.x) + Math.abs(A.z) < 1e-6) A.x = A.z = 0;
    if (!running) { A.dx += dx; A.dz += dz; }
    B.x += dx; B.z += dz;
    A.vx += (dx / dt - A.vx) * Math.min(1, dt * 5); A.vz += (dz / dt - A.vz) * Math.min(1, dt * 5);
    B.apx = A.vx * 0.8; B.apz = A.vz * 0.8;
    A.want = A.tl !== 0 || A.tf !== 0;
    if (A.x || A.z) stats.men++;
  }

  /** A hull is at his side: hand the shift back to js/fp/airberth.js without moving him. */
  function yieldTo(A, dt) {
    if (!A.x && !A.z) { A.tl = A.tf = 0; A.want = false; return; }
    const l = hyp(A.x, A.z), k = Math.max(0, l - Math.min(0.08, 3 * dt)) / l;
    A.x *= k; A.z *= k;
    A.tl = -A.x * A.fz + A.z * A.fx; A.tf = A.x * A.fx + A.z * A.fz;
    A.vl = A.vf = 0; A.wait = 0; A.want = false;
    A.vx *= 0.8; A.vz *= 0.8;
  }
  function halt(A) {
    A.ran = false; A.tl = A.tf = A.vl = A.vf = 0; A.want = false; A.settled = frameNo; A.dx = A.dz = 0; A.look = 0; A.side = 0; A.sideT = 0;
  }
  /** After he has been stepped. */
  function end(P, B, hx, hz, vx, vz, running, dt, M) {
    const A = P.ap;
    if (!A || A.gone) return;
    if (!running) {
      if (A.ran) halt(A);
      if (!frozen(M, B) && dt > 0) {
        if (A.step) {
          const dx = B.ox - A.ox, dz = B.oz - A.oz, d = hyp(dx, dz), k = d > 0.1 ? 0.1 / d : 1;
          if (hyp(A.x + dx * k, A.z + dz * k) < 2.6 || hyp(A.x + dx * k, A.z + dz * k) < hyp(A.x, A.z)) { A.x += dx * k; A.z += dz * k; }
        } else if (!B.go || B.home) {
          // Back in step with his place.
          const l = hyp(A.x, A.z), o = hyp(B.ox, B.oz);
          if (api.off || (B.home && !B.go)) { const k = Math.max(0, l - 0.08) / (l || 1); A.x *= k; A.z *= k; }
          else if (l > o) { const k = Math.max(0, l - Math.min(0.1, l - o)) / l; A.x *= k; A.z *= k; }
        }
        const l = hyp(A.x, A.z);
        if (l > 2.6) { const k = Math.max(2.6, l - 0.02) / l; A.x *= k; A.z *= k; }
      }
      if (!B.go) { B.apx = B.apz = 0; A.dx = A.dz = A.tl = A.tf = A.vl = A.vf = 0; }
    } else if (!A.ran && !pinned(M, B, true)) { A.lane = B.lane;
      A.stood = A.step = false; A.dx = A.dz = 0; A.ran = true; A.wait = 0; A.side = 0; A.sideT = 0; A.tl = A.tf = A.vl = A.vf = 0;
      A.fx = B.fx; A.fz = B.fz;
    }
    A.ox = B.ox; A.oz = B.oz;
    read(A, P, B, M, hx, hz, vx, vz, running);
  }

  /** Whether an idle man should look about him. */
  function wake(P, B, hx, hz, vx, vz, running, dt, M) {
    const A = P.ap;
    if (!A || A.gone || api.off || pinned(M, B, running)) return false;
    if (running && (Math.abs(B.lane - A.lane) > 0.3 || B.fx * A.fx0 + B.fz * A.fz0 < 0.95)) { A.wait = 0; A.lane = B.lane; A.fx0 = B.fx; A.fz0 = B.fz; }
    A.wait -= dt;
    if (A.wait > 0) return A.want;
    A.wait = 0.1 + (A.id % 3) * 0.02;
    const L = gather(A, hx + vx * 0.5, hz + vz * 0.5, 2 + hyp(vx, vz) * 1);
    A.want = false;
    const ex = A.ex, ez = A.ez;
    for (let k = 0; k < L.length; k++) {
      const O = L[k];
      if (O.flat) {
        for (let j = 0; j < 6; j++) if (seg(O, hx + vx * j * 0.25, hz + vz * j * 0.25) < 1.2) { A.want = true; break; }
      } else {
        if (closest(O, hx, hz, vx, vz) < GAP + 0.1 || closest(O, hx, hz, B.vx, B.vz) < GAP + 0.1 || closest2(O, hx, hz, B.vx, B.vz, ex, ez) < GAP + 0.1 || (O.running && hyp(O.px + O.ex + O.rx - hx - ex, O.pz + O.ez + O.rz - hz - ez) < GAP) || (O.running && hyp(O.px + O.ex * 0.6 + (O.bvx - vx) * 0.4 - hx - ex * 0.6, O.pz + O.ez * 0.6 + (O.bvz - vz) * 0.4 - hz - ez * 0.6) < GAP) || (O.running && hyp(O.px + O.ex * 0.3 + (O.bvx - vx) * 0.2 - hx - ex * 0.3, O.pz + O.ez * 0.3 + (O.bvz - vz) * 0.2 - hz - ez * 0.3) < GAP)) A.want = true;
      }
      if (A.want) { A.wait = 0; break; }
    }
    return A.want;
  }

  function closest2(O, x, z, vx, vz, ex, ez) {
    const dx = O.px - x, dz = O.pz - z;
    if (dx > 6 || dx < -6 || dz > 6 || dz < -6) return 9;
    const ux = O.B && O.B.on ? O.B.vx : O.bvx, uz = O.B && O.B.on ? O.B.vz : O.bvz, rx = ux - vx, rz = uz - vz, v = rx * rx + rz * rz;
    const t = v > 1e-4 ? clamp(-(dx * rx + dz * rz) / v, 0, 0.6) : 0;
    return hyp(dx + rx * t, dz + rz * t);
  }

  const api = (D.AirApart = {
    off: false, stats, work, frame, squad, steer, stand, taken, clear, end, reset, wake, wants, live, halt, yieldTo, frozen, gather: (B, x, z, R) => gather(B.ap, x, z, R),
    count: () => men.length + dead.length + nUsed,
    /** Whether (x, z) lies on a man on the ground. */
    near(P, x, z, r) {
      if (!live() || !P.ap) return false;
      const L = gather(P.ap, x, z, 2);
      for (let k = 0; k < L.length; k++) {
        const O = L[k];
        if (O.flat ? seg(O, x, z) < r * 0.8 : !O.running && hyp(O.nx - x, O.nz - z) < r) return true;
      }
      return false;
    },
    body(x, z, r) {
      if (!live()) return false;
      const L = gather(null, x, z, 2);
      for (let k = 0; k < L.length; k++) if (L[k].flat && seg(L[k], x, z) < r) return true;
      return false;
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
