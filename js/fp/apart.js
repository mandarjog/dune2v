/* global Dune2 */
/**
 * Soldiers keeping apart from each other and finding a way round jammed hulls, seen from the tank.
 *
 * A man on the move sees whom he is about to meet, bears aside early and keeps to that side.
 * Whoever is in cover, lying down, thrown by a blast or holding his ground stays where he is.
 * Left behind among hulls, a man looks for a way round all of them and cuts through only when
 * there is none, or when that way would cost him his squad.
 *
 * Works on the dodge state of js/fp/idle.js, so gait, facing and shots follow.
 * Presentation only, and only where hulls are known.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const PASS = 0.9; // metres between men passing each other
  const BODY = 0.72; // metres below which they are eased apart
  const SPOT = 0.95; // metres between the spots men make for
  const LOOK = 0.7; // seconds ahead a man looks for others
  const SKIN = 0.5; // room js/fp/idle.js keeps from a hull
  const LOST = 15; // metres behind at which he cuts through after all
  const LAID = 0.7; // metres between a spot and a fallen man
  const BEHIND = 7; // metres behind at which he looks for a way round

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const live = () => api.on && !!D.FPIdle && !!D.FPIdle.hulls && !D.FPIdle.held;
  const stats = { passes: 0, spots: 0, rounds: 0, spared: 0, cuts: 0, ended: 0, fallen: 0, handed: 0 };
  const out = { x: 0, z: 0, k: 1 };
  let hulls = [], stones = [], squadQ = null, squadS = null, on = false, serial = 0, gameNow = null, swept = 0;
  const near = [];
  let nn = 0;

  const along = (h, x, z) => (x - h.x) * h.c + (z - h.z) * h.n;
  const across = (h, x, z) => (z - h.z) * h.c - (x - h.x) * h.n;
  function gap(h, x, z) {
    const a = Math.abs(along(h, x, z)) - h.l, b = Math.abs(across(h, x, z)) - h.w;
    return a > 0 || b > 0 ? hyp(a > 0 ? a : 0, b > 0 ? b : 0) : a > b ? a : b;
  }
  function crosses(h, x, z, dx, dz, r) {
    const a = along(h, x, z), b = across(h, x, z);
    const da = dx * h.c + dz * h.n, db = dz * h.c - dx * h.n, A = h.l + r, B = h.w + r;
    let t0 = 0, t1 = 1;
    if (da > -1e-9 && da < 1e-9) { if (a >= A || a <= -A) return false; }
    else {
      let p = (-A - a) / da, q = (A - a) / da;
      if (p > q) { const t = p; p = q; q = t; }
      if (p > t0) t0 = p; if (q < t1) t1 = q;
      if (t0 >= t1) return false;
    }
    if (db > -1e-9 && db < 1e-9) return b < B && b > -B;
    let p = (-B - b) / db, q = (B - b) / db;
    if (p > q) { const t = p; p = q; q = t; }
    if (p > t0) t0 = p; if (q < t1) t1 = q;
    return t0 < t1;
  }
  const stony = (x, z, r) => stones.length > 0 && D.FPDetour.blocked(stones, x, z, r);

  function of(m) {
    return m.apart || (m.apart = {
      id: ++serial, game: gameNow, by: null, side: 0, keep: 0, lat: 0, slow: 1, held: 0, on: 0, balk: 0, free: 0,
      ox: 0, oz: 0, spot: false, path: new Float64Array(24), n: 0, at: 0, replan: 0, tx: 0, tz: 0, jam: false, none: 0,
      best: 0, stall: 0, squeeze: false, t: 0, gx: 0, gz: 0, moved: false, spared: false, cutT: 0, pressed: 0, lx: 0, lz: 0, ux: 0, uz: 0, idx: -1, long: 0, at2: -1, rx: 0, rz: 0, vx: 0, vz: 0, firm: false, yields: false, loose: false, retry: 0, look: 0, back: 0, retry2: 0, shut: 0, again: 0,
    });
  }
  function reset(m) {
    const A = m && m.apart;
    if (!A) return;
    A.by = null; A.side = A.keep = A.lat = A.held = A.on = A.balk = A.free = A.ox = A.oz = A.n = A.at = A.replan = A.none = A.stall = A.t = A.cutT = A.pressed = A.long = A.retry = 0; A.at2 = -1; A.idx = -1; A.best = A.tx = A.tz = A.gx = A.gz = A.lx = A.lz = A.ux = A.uz = A.look = A.back = A.retry2 = A.shut = A.again = 0;
    A.slow = 1; A.spot = A.jam = A.squeeze = A.moved = A.spared = false;
  }

  // ---------- who is about ----------

  const isDown = (m) => { const G = m.fight && m.fight.gnd; return !!G && G.u > 0.15; };
  /** Whether he stays put and others have to go round him. */
  function firm(m) {
    const C = m.cover, S = m.shock, g = m.dodge && m.dodge.on ? m.dodge : null;
    if (m.plant || m.hold || m.low > 0.2 || isDown(m)) return true;
    if (S && S.held && S.phase !== 'flee') return true;
    if (C && (C.on || C.back)) return !g || !g.go;
    return !!g && !g.go;
  }
  const moving = (m) => { const g = m.dodge && m.dodge.on ? m.dodge : null; return g ? !!g.go : !!m.ss[0].squadIdle.moving; };
  let ovx = 0, ovz = 0;
  function velOf(m) {
    const g = m.dodge && m.dodge.on ? m.dodge : null;
    if (g) { ovx = g.vx; ovz = g.vz; return; }
    const q = m.ss[0].squadIdle;
    if (q.moving && !isDown(m)) { ovx = q.vx; ovz = q.vz; } else ovx = ovz = 0;
  }
  /** Whether a man standing still in the open can be eased aside. */
  const loose = (m) => !m.plant && !m.hold && !(m.low > 0.2) && !isDown(m) && !(m.shock && m.shock.held) && !(m.cover && (m.cover.on || m.cover.back));

  const pool = [];
  function read(N, o) {
    const f = N.f, m = f.m, g = m.dodge && m.dodge.on ? m.dodge : null, A = m.apart || of(m);
    if (A.at2 !== f.at || A.rx !== f.x || A.rz !== f.z || o === squadQ) {
      velOf(m);
      A.at2 = f.at; A.rx = f.x; A.rz = f.z;
      A.vx = ovx; A.vz = ovz;
      A.firm = firm(m);
      A.yields = !A.firm && (g ? !!g.go : !!o.moving);
      A.loose = A.yields || (A.firm && !!g && loose(m));
    }
    N.vx = A.vx; N.vz = A.vz; N.firm = A.firm; N.yields = A.yields; N.loose = A.loose;
    N.x = f.x; N.z = f.z;
    if (g && !g.rock && o.pre > 0 && o !== squadQ) { N.x += N.vx * o.pre; N.z += N.vz * o.pre; }
  }

  // ---------- the fallen ----------

  const fallen = [], laid = [];
  let nl = 0, bx = 0, bz = 0;
  /** He has fallen. Where he lies is kept clear. */
  function fell(m) {
    if (!m || !m.s || !m.s.holder) return;
    const s = m.s, was = s.apartFell;
    if (was && was.game === gameNow && fallen.indexOf(was) >= 0) return;
    const model = s.model && s.model.getObjectByName ? s.model : null;
    const F = { s, game: gameNow, at: performance.now(), read: -1e9, ax: 0, az: 0, bx: 0, bz: 0, mx: 0, mz: 0, r: 0, up: 0,
      head: model && model.getObjectByName('Head'), l: model && model.getObjectByName('LeftFoot'), rt: model && model.getObjectByName('RightFoot') };
    const h = s.holder;
    h.updateWorldMatrix(true, false);
    const e = h.matrixWorld.elements;
    F.mx = F.ax = F.bx = e[12]; F.mz = F.az = F.bz = e[14]; F.up = 0.5;
    s.apartFell = F;
    if (fallen.length > 80) fallen.shift();
    fallen.push(F);
    laid[nl++] = F;
    api.dead = nl;
  }
  function lie(F, now) {
    F.read = now;
    if (!F.head || !F.l || !F.rt) return;
    F.head.updateWorldMatrix(true, false); F.l.updateWorldMatrix(true, false); F.rt.updateWorldMatrix(true, false);
    const a = F.head.matrixWorld.elements, b = F.l.matrixWorld.elements, c = F.rt.matrixWorld.elements;
    F.ax = a[12]; F.az = a[14]; F.bx = (b[12] + c[12]) / 2; F.bz = (b[14] + c[14]) / 2;
    F.mx = (F.ax + F.bx) / 2; F.mz = (F.az + F.bz) / 2;
    F.r = hyp(F.ax - F.bx, F.az - F.bz) / 2;
    // Still falling: he may land to any side.
    F.up = now - F.at < 2500 ? Math.max(0, 0.8 - F.r) * 0.6 : 0;
  }
  function gatherFallen(now, x0, x1, z0, z1) {
    nl = 0;
    for (let i = fallen.length - 1; i >= 0; i--) {
      const F = fallen[i], h = F.s.holder;
      if (!h.parent || h.parent.parent === null || now - F.at > 40000) { fallen.splice(i, 1); F.s.apartFell = null; continue; }
      if (!h.visible) continue;
      const young = now - F.at < 3500;
      if (young && (now - F.read > 120 || !F.r)) lie(F, now);
      if (F.mx + 3 < x0 || F.mx - 3 > x1 || F.mz + 3 < z0 || F.mz - 3 > z1) continue;
      if (!young && now - F.read > 3000) lie(F, now);
      laid[nl++] = F;
    }
    laid.length = nl;
    api.dead = nl;
  }
  /** Whether (x, z) is on a fallen man. The nearest point of him is left in bx, bz. */
  function onFallen(x, z, r = LAID) {
    for (let i = 0; i < nl; i++) {
      const F = laid[i], k = F.r + r + F.up;
      if (Math.abs(x - F.mx) > k || Math.abs(z - F.mz) > k) continue;
      const ex = F.bx - F.ax, ez = F.bz - F.az, l = ex * ex + ez * ez;
      const t = l > 1e-6 ? clamp(((x - F.ax) * ex + (z - F.az) * ez) / l, 0, 1) : 0;
      const X = F.ax + ex * t, Z = F.az + ez * t, R = r + F.up;
      if ((x - X) * (x - X) + (z - Z) * (z - Z) < R * R) { bx = X; bz = Z; return true; }
    }
    return false;
  }
  const onDead = (x, z, r) => nl > 0 && on && onFallen(x, z, r);

  /** Once per squad update, after hulls and stones have been gathered. */
  function squad(ss, q, H, L, folk, game) {
    hulls = H; stones = L; squadQ = q; squadS = ss;
    on = live();
    if (!on) { nn = nl = 0; api.dead = 0; return false; }
    if (game !== gameNow) {
      // Men of another game, left over from before.
      folk.clear();
      for (let i = 0; i < pool.length; i++) { near[i] = null; pool[i].f = null; }
      for (let i = 0; i < fallen.length; i++) fallen[i].s.apartFell = null;
      fallen.length = laid.length = 0;
      nn = nl = serial = swept = 0; gameNow = game;
    }
    let x0 = q.px - 6, x1 = q.px + 6, z0 = q.pz - 6, z1 = q.pz + 6;
    for (let i = 0; i < ss.length; i++) {
      const I = ss[i].idle, A = I && I.apart;
      if (A && A.game !== game) { reset(I); A.id = ++serial; A.game = game; }
      const g = I && I.dodge;
      if (!g || !g.on) continue;
      if (g.x - 5 < x0) x0 = g.x - 5;
      if (g.x + 5 > x1) x1 = g.x + 5;
      if (g.z - 5 < z0) z0 = g.z - 5;
      if (g.z + 5 > z1) z1 = g.z + 5;
    }
    const was = nn, now = q.seen, sweep = now - swept > 300;
    if (sweep) swept = now;
    nn = 0;
    for (const f of folk) {
      if (f.baked || (sweep && (f.m.gone || now - f.at > 2000))) { folk.delete(f); continue; }
      if (f.x > x1 || f.x < x0 || f.z > z1 || f.z < z0) continue;
      const m = f.m, h = m.s.holder;
      if (m.gone || now - f.at > 400 || !h.visible) continue;
      const o = m.ss[0].squadIdle;
      if (!o || !o.on || !h.parent || h.parent.parent === null) continue;
      if (o.u && o.u.hp <= 0) { if (!m.s.apartFell) fell(m); continue; }
      const N = pool[nn] || (pool[nn] = { f: null, x: 0, z: 0, vx: 0, vz: 0, firm: false, yields: false, loose: false, id: 0 });
      const A = m.apart || of(m);
      N.f = f; N.id = A.id;
      read(N, o);
      A.idx = nn;
      near[nn++] = N;
    }
    for (let i = nn; i < was; i++) { near[i] = null; pool[i].f = null; }
    // Cover may be sought further off.
    if (fallen.length) gatherFallen(now, x0 - 8, x1 + 8, z0 - 8, z1 + 8);
    else { nl = 0; api.dead = 0; }
    return true;
  }
  /** His mates may have moved since. */
  function mates(m) {
    for (let k = 0; k < squadS.length; k++) {
      const o = squadS[k].idle;
      if (o === m || !o.apart) continue;
      const i = o.apart.idx;
      if (i >= 0 && i < nn && near[i].f.m === o && (near[i].x !== near[i].f.x || near[i].z !== near[i].f.z)) read(near[i], squadQ);
    }
  }

  let okFn = null, okArg = null, skinNow = SKIN;
  function clear(x0, z0, x1, z1) {
    if (okFn) return okFn(x0, z0, x1, z1, okArg);
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (Math.abs(x1 - h.x) > h.l + h.w + 1 || Math.abs(z1 - h.z) > h.l + h.w + 1) continue;
      const e = gap(h, x1, z1);
      if (e < skinNow && e < gap(h, x0, z0) - 0.01) return false;
    }
    if (stones.length && stony(x1, z1, 0.3)) return D.FPDetour.room(stones, x1, z1, 0.3) >= D.FPDetour.room(stones, x0, z0, 0.3) - 0.01;
    return true;
  }

  // ---------- passing ----------

  /** Velocity (vx, vz) bent away from the men he is about to meet. `left` is how far he has to go. */
  function steer(m, x, z, vx, vz, left, dt, ok, arg, q) {
    out.x = vx; out.z = vz; out.k = 1;
    if (!on) return out;
    const A = of(m);
    let back = 0;
    if (q && left < 2.5) {
      const c = hyp(q.vx, q.vz);
      if (c > 2) {
        // The pull back to his place in the squad waits until he is past.
        back = (vz * q.vx - vx * q.vz) / c;
        vx += (q.vz / c) * back; vz -= (q.vx / c) * back;
      }
    }
    if (q) left += hyp(q.vx, q.vz) * LOOK * 0.8;
    const v = hyp(vx, vz);
    A.keep -= dt;
    if (v <= 0.8 || nn < 2) { A.lat = 0; A.slow = 1; return out; }
    mates(m);
    okFn = ok || null; okArg = arg || null; skinNow = skin(m);
    const ux = vx / v, uz = vz / v, R = Math.min(7, 1.1 + (v + 4) * LOOK), escaping = !!(m.dodge && m.dodge.lane), top = Math.max(1.6, v * 0.75) * (escaping ? 0.6 : 1);
    const reach = okFn ? Math.min(1, left / 1.5) : 1;
    let want = 0, slow = 1, best = LOOK, who = null, bLat = 0, bShare = 1, bHead = 0, push = 0, hold = 0;
    for (let i = 0; i < nn; i++) {
      const N = near[i], rx = N.x - x, rz = N.z - z;
      if (rx > R || rx < -R || rz > R || rz < -R || N.f.m === m) continue;
      const d2 = rx * rx + rz * rz;
      const share = N.yields ? 0.6 : 1;
      if (d2 < 1) {
        // Side by side: lean away from him.
        const d = Math.sqrt(d2) || 0.01, l = rz * ux - rx * uz, ah = rx * ux + rz * uz;
        const sg = A.by === N.f && A.keep > 0 ? A.side : Math.abs(l) > 0.06 ? (l > 0 ? -1 : 1) : A.id < N.id ? 1 : -1;
        if (ah > -0.5) push += sg * (1 - d) * 3.5 * share * reach;
        if (A.by === N.f && A.keep > 0 && ah > -0.4) hold = 1;
      }
      const wx = vx - N.vx, wz = vz - N.vz, w2 = wx * wx + wz * wz;
      if (w2 < 0.5) continue;
      const rw = rx * wx + rz * wz;
      if (rw <= 0) continue;
      const t = rw / w2;
      if (t >= best) continue;
      const mx = rx - wx * t, mz = rz - wz * t;
      if (mx * mx + mz * mz >= PASS * PASS) continue;
      // He will be where he is going before they meet.
      if (t * v > left + 0.3) continue;
      best = t; who = N; bShare = share;
      bLat = mz * ux - mx * uz;
      bHead = (wx * ux + wz * uz) / v;
    }
    if (who) {
      const B = of(who.f.m), agreed = B.by === m.folk && B.keep > 0 && B.side !== 0;
      if (A.by !== who.f || A.keep <= 0) {
        let side = Math.abs(bLat) > 0.08 ? (bLat > 0 ? -1 : 1) : 1;
        if (agreed) side = ux * B.ux + uz * B.uz < 0 ? B.side : -B.side;
        const k = Math.min(1.2, 0.5 + best * v);
        const sx = x + ux * k - uz * side * 0.8, sz = z + uz * k + ux * side * 0.8;
        if (!clear(x, z, sx, sz) && clear(x, z, x + ux * k + uz * side * 0.8, z + uz * k - ux * side * 0.8)) side = -side;
        A.by = who.f; A.side = side;
        stats.passes++;
      }
      A.keep = 0.4;
      // How far aside he has to be by the time they meet.
      const shift = Math.max(0, PASS + A.side * bLat) * bShare;
      want = A.side * Math.min((shift / Math.max(best, 0.18)) * 1.15, top);
      const k = Math.min(0.8, 0.3 + best * v);
      if (!clear(x, z, x + ux * k - uz * A.side * 0.45, z + uz * k + ux * A.side * 0.45)) {
        if (!agreed && clear(x, z, x + ux * k + uz * A.side * 0.45, z + uz * k - ux * A.side * 0.45) && Math.abs(bLat) < 0.5) {
          A.side = -A.side;
          want = A.side * Math.min((Math.max(0, PASS + A.side * bLat) * bShare) / Math.max(best, 0.18) * 1.15, top);
        } else {
          want = 0;
          // No room to pass: let the other go first, for a while.
          if (bHead < 1.3 && best < 0.4 && A.balk < 0.5 && !escaping && !okFn && left < 4) slow = 0.6;
        }
      }
    } else if (hold) {
      // He holds that line until he is past.
      want = A.side * Math.max(0, A.lat * A.side) * 0.7;
    }
    if (push && !escaping) {
      if (want * push < 0 && who) push = 0;
      if (Math.abs(push) > 0.3 && Math.abs(push) > Math.abs(want) && (!A.lat || A.lat * push > 0 || Math.abs(push) > 0.8)) {
        const sg = push > 0 ? 1 : -1;
        if (clear(x, z, x + ux * 0.3 - uz * sg * 0.3, z + uz * 0.3 + ux * sg * 0.3)) want = sg * Math.min(Math.abs(push), top * 0.7);
      }
    }
    A.ux = ux; A.uz = uz;
    if (slow < 1) A.balk += dt; else if (A.balk > 0) A.balk = Math.max(0, A.balk - dt * 0.5);
    const lim = (Math.abs(want) > Math.abs(A.lat) ? 14 : 8) * dt;
    A.lat += clamp(want - A.lat, -lim, lim);
    A.slow += clamp(slow - A.slow, -4 * dt, 4 * dt);
    const fwd = Math.max(0.6, Math.sqrt(Math.max(0, 1 - (A.lat * A.lat) / (v * v))));
    out.x = ux * v * fwd * A.slow - uz * A.lat; out.z = uz * v * fwd * A.slow + ux * A.lat;
    if (back) {
      if (back * A.lat < 0) back *= 1 - Math.min(1, Math.abs(A.lat) * 2);
      out.x -= uz * back; out.z += ux * back;
    }
    okFn = null;
    return out;
  }

  /** Ease him off men he is touching. Returns the shift in out. `g` loses the speed he closes on them with. */
  function part(m, x, z, dt, ok, arg, g) {
    out.x = out.z = 0;
    if (!on || nn < 2 || dt <= 0) return out;
    let px = 0, pz = 0;
    mates(m);
    for (let i = 0; i < nn; i++) {
      const N = near[i];
      let dx = x - N.x, dz = z - N.z;
      if (dx > BODY || dx < -BODY || dz > BODY || dz < -BODY || N.f.m === m) continue;
      let d = hyp(dx, dz);
      if (d >= BODY) continue;
      const A = of(m), l = g ? hyp(g.vx, g.vz) : 0;
      if (d < 0.03) {
        const s = A.id < N.id ? 1 : -1;
        if (l > 0.5) { dx = (-g.vz / l) * s; dz = (g.vx / l) * s; } else { dx = s; dz = 0; }
        d = 0.03;
      } else { dx /= d; dz /= d; }
      const share = N.yields ? 0.75 : N.loose ? 0.9 : 1;
      if (g && l > 1.5) {
        const ux = g.vx / l, uz = g.vz / l, ah = -(dx * ux + dz * uz);
        if (ah > 0.5) {
          // Head on: go round rather than back.
          const lt = dz * ux - dx * uz;
          const sg = A.by === N.f && A.keep > 0 ? A.side : Math.abs(lt) > 0.08 ? (lt > 0 ? 1 : -1) : A.id < N.id ? 1 : -1;
          dx = dx * 0.6 - uz * sg * 0.8; dz = dz * 0.6 + ux * sg * 0.8;
          const e = hyp(dx, dz) || 1;
          dx /= e; dz /= e;
        }
      }
      px += dx * (BODY - d) * share; pz += dz * (BODY - d) * share;
    }
    const l = hyp(px, pz);
    if (l < 1e-4) return out;
    const k = Math.min(1, (4.2 * dt) / l, 25 * dt);
    px *= k; pz *= k;
    okFn = ok || null; okArg = arg || null; skinNow = skin(m);
    if (clear(x, z, x + px, z + pz) && !(nl && g && !g.go && onFallen(x + px, z + pz, 0.5) && !onFallen(x, z, 0.5))) { out.x = px; out.z = pz; }
    else {
      // Slide round him rather than into a hull.
      const s = m.apart.side || 1;
      for (let j = 0; j < 4; j++) {
        const sg = j & 1 ? -s : s, c = j < 2 ? 0.7 : 0, e = j < 2 ? 0.7 : 1, qx = px * c - pz * sg * e, qz = pz * c + px * sg * e;
        if (clear(x, z, x + qx, z + qz) && !(nl && g && !g.go && onFallen(x + qx, z + qz, 0.5) && !onFallen(x, z, 0.5))) { out.x = qx; out.z = qz; break; }
      }
    }
    okFn = null;
    return out;
  }

  // ---------- where to stand ----------

  let takenX = 0, takenZ = 0;
  function taker(m, A, x, z, r, run) {
    let hit = null, hd = r;
    for (let i = 0; i < nn; i++) {
      const N = near[i], o = N.f.m;
      if (o === m) continue;
      const g = o.dodge && o.dodge.on ? o.dodge : null, C = o.cover, S = o.shock;
      let ox = N.x, oz = N.z;
      if (C && C.on) { ox = C.x; oz = C.z; }
      else if (o.cl && o.cl.go && o.plant && D.FPClearLine && D.FPClearLine.on) { ox = o.cl.x; oz = o.cl.z; }
      else if (S && S.held && S.phase === 'flee') { if (N.id > A.id) continue; ox = S.tx; oz = S.tz; }
      else if (!N.firm || (N.loose && g)) {
        if (N.id > A.id && !(N.firm && m.shock && m.shock.held)) continue;
        if (g) { ox = g.tx; oz = g.tz; }
        else {
          if (run && moving(o)) continue;
          const q = o.ss[0].squadIdle;
          ox = q.px + o.homeX * q.c + o.homeZ * q.sn; oz = q.pz - o.homeX * q.sn + o.homeZ * q.c;
        }
        if (ox - x > hd || x - ox > hd || oz - z > hd || z - oz > hd) continue;
        if (run && moving(o)) {
          // Running the same way, one of the two keeps his lane.
          if ((C && C.back) || N.vx * squadQ.vx + N.vz * squadQ.vz < 0) continue;
          if (!g || g.rock) continue;
        }
      }
      const ex = ox - x, ez = oz - z;
      if (ex > hd || ex < -hd || ez > hd || ez < -hd) continue;
      const d = hyp(ex, ez);
      if (d < hd) { hd = d; hit = N; takenX = ox; takenZ = oz; }
    }
    return hit;
  }
  function freeSpot(x, z, r) {
    for (let i = 0; i < hulls.length; i++) { const h = hulls[i]; if (Math.abs(x - h.x) < h.l + h.w + r && Math.abs(z - h.z) < h.l + h.w + r && gap(h, x, z) < r) return false; }
    return !stony(x, z, 0.3) && !(nl && onFallen(x, z));
  }

  /** A spot clear of hulls near (x, z), for when the one found is still under a hull. */
  function outOfJam(A, x, z, px, pz, hx, hz) {
    if (A.moved && hyp(A.gx - x, A.gz - z) < 2 && freeSpot(A.gx, A.gz, SKIN)) { out.x = A.gx; out.z = A.gz; return true; }
    let best = 1e9;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (gap(h, x, z) > 4) continue;
      const a = clamp(along(h, x, z), -h.l, h.l), b = clamp(across(h, x, z), -h.w, h.w), L = h.l + SKIN + 0.15, W = h.w + SKIN + 0.15;
      for (let k = 0; k < 12; k++) {
        const j = k >> 2, o = j === 0 ? 0 : j === 1 ? 1.5 : -1.5;
        const na = k & 2 ? clamp(a + o * 1.5, -L, L) : k & 1 ? L : -L, nb = k & 2 ? (k & 1 ? W : -W) : clamp(b + o, -W, W);
        const X = h.x + na * h.c - nb * h.n, Z = h.z + na * h.n + nb * h.c;
        const c = hyp(X - x, Z - z) + 0.35 * hyp(X - px, Z - pz) + 0.25 * hyp(X - hx, Z - hz);
        if (c >= best || !freeSpot(X, Z, SKIN)) continue;
        if (c < best) { best = c; out.x = X; out.z = Z; }
      }
    }
    A.moved = best < 1e9;
    if (A.moved) { A.gx = out.x; A.gz = out.z; }
    return A.moved;
  }

  const RC = new Float64Array(10), RS = new Float64Array(10);
  for (let k = 0; k < 10; k++) { const a = (k & 1 ? 1 : -1) * ((k + 1) >> 1) * 0.628; RC[k] = Math.cos(a); RS[k] = Math.sin(a); }
  /** Move the spot (x, z) he makes for off anyone already there. */
  function spot(m, g, x, z, px, pz, run) {
    out.x = x; out.z = z;
    if (!on) return out;
    const A = m.apart || of(m);
    mates(m);
    const hx = squadQ.px + m.homeX * squadQ.c + m.homeZ * squadQ.sn, hz = squadQ.pz - m.homeX * squadQ.sn + m.homeZ * squadQ.c;
    if (hulls.length > 1) {
      let under = false;
      for (let i = 0; i < hulls.length; i++) if (gap(hulls[i], x, z) < SKIN * 0.6) { under = true; break; }
      if (under) { if (outOfJam(A, x, z, px, pz, hx, hz)) { x = out.x; z = out.z; } }
      else if (!g.lane && !g.hull && hyp(x - hx, z - hz) > 6) {
        // Sent round the far side of a hull: the near side of the jam is closer to his squad.
        if (A.retry2 > 0) A.retry2--;
        else if (outOfJam(A, hx, hz, px, pz, hx, hz) && hyp(out.x - hx, out.z - hz) < hyp(x - hx, z - hz) - 3 && hyp(out.x - px, out.z - pz) < hyp(x - px, z - pz) + 1) { x = out.x; z = out.z; }
        else { out.x = x; out.z = z; A.retry2 = 8; A.moved = false; }
      } else A.moved = false;
    }
    // Running past, he steps over the fallen. He does not stop on them.
    const dead = nl > 0 && (!run || x !== hx || z !== hz) && onFallen(x, z);
    const dx = bx, dz = bz;
    if (g.lane || (nn < 2 && !dead)) { A.spot = false; return out; }
    if (A.spot) {
      if (!dead && !taker(m, A, x, z, SPOT, run)) { A.spot = false; return out; }
      if (!taker(m, A, x + A.ox, z + A.oz, SPOT - 0.2, run) && freeSpot(x + A.ox, z + A.oz, SKIN * 0.8)) { out.x = x + A.ox; out.z = z + A.oz; return out; }
    }
    A.spot = false;
    if (A.retry > 0) { A.retry--; return out; }
    if (!dead && !taker(m, A, x, z, SPOT - 0.15, run)) return out;
    const tx = dead ? dx : takenX, tz = dead ? dz : takenZ;
    let a0 = Math.atan2(z - tz, x - tx);
    if (hyp(x - tx, z - tz) < 0.15) a0 = Math.atan2(pz - tz, px - tx);
    if (run && !dead) {
      const c = hyp(squadQ.cx, squadQ.cz) || 1, cx = squadQ.cx / c, cz = squadQ.cz / c;
      const s = (z - tz) * cx - (x - tx) * cz >= 0 ? 1 : -1;
      a0 = Math.atan2(cx * s, -cz * s);
    }
    let best = 1e9;
    const ca = Math.cos(a0), sa = Math.sin(a0);
    for (let ring = 0; ring < (dead ? 4 : 2) && best === 1e9; ring++) {
      const r = SPOT + ring * 0.5;
      for (let k = 0; k < 10; k++) {
        const X = tx + (ca * RC[k] - sa * RS[k]) * r, Z = tz + (sa * RC[k] + ca * RS[k]) * r;
        const c = hyp(X - x, Z - z) + 0.2 * hyp(X - px, Z - pz) + 0.2 * hyp(X - hx, Z - hz) + ((k + 1) >> 1) * 0.05;
        if (c >= best || !freeSpot(X, Z, SKIN) || (dead && onFallen(X, Z, LAID + 0.15)) || taker(m, A, X, Z, SPOT - 0.1, run)) continue;
        best = c; A.ox = X - x; A.oz = Z - z;
      }
    }
    if (best < 1e9) { A.spot = true; stats.spots++; if (dead) stats.fallen++; out.x = x + A.ox; out.z = z + A.oz; }
    else { A.retry = 8; out.x = x; out.z = z; }
    return out;
  }

  /** Whether a man may step straight from (px, pz) to (x, z) and stand there. */
  function roomFor(m, px, pz, x, z, cover) {
    if (!on) return true;
    if (m.apart && m.apart.jam) return false;
    mates(m);
    if (!cover && !clear(px, pz, x, z)) return false;
    if (nl && onFallen(x, z, LAID)) return false;
    if (!cover && !freeSpot(x, z, SKIN)) return false;
    const ex = x - px, ez = z - pz, l2 = ex * ex + ez * ez || 1;
    if (nl && onFallen(px + ex * 0.5, pz + ez * 0.5, 0.5)) return false;
    for (let i = 0; i < nn; i++) {
      const N = near[i], o = N.f.m;
      if (o === m) continue;
      const g = o.dodge && o.dodge.on ? o.dodge : null, C = o.cover;
      let ox = N.x, oz = N.z;
      if (C && C.on) { ox = C.x; oz = C.z; }
      else if (o.cl && o.cl.go && o.plant) { ox = o.cl.x; oz = o.cl.z; }
      else if (g && !o.plant) { ox = g.tx; oz = g.tz; }
      else if (!o.plant && !N.firm) {
        const q = o.ss[0].squadIdle;
        ox = q.px + o.homeX * q.c + o.homeZ * q.sn; oz = q.pz - o.homeX * q.sn + o.homeZ * q.c;
      }
      const r = isDown(o) ? 1.5 : SPOT + 0.05;
      if (hyp(ox - x, oz - z) < r || hyp(N.x - x, N.z - z) < r) return false;
      const t = clamp(((N.x - px) * ex + (N.z - pz) * ez) / l2, 0, 1), d = hyp(N.x - px - ex * t, N.z - pz - ez * t);
      if (d < 0.85 && d < hyp(N.x - px, N.z - pz) - 0.03) return false;
      const w = hyp(N.vx || 0, N.vz || 0);
      if (w > 1 && hyp(N.x + N.vx * 0.8 - x, N.z + N.vz * 0.8 - z) < r) return false;
    }
    return true;
  }

  /** Whether a man in his place in the squad has to step out of it for another. */
  function meets(m, q, x, z) {
    if (!on || (nn < 2 && !nl) || m.hold || m.low > 0.2 || isDown(m) || !q.busy) return false;
    const vx = q.moving ? q.vx : 0, vz = q.moving ? q.vz : 0, A = m.apart || of(m);
    if (!m.dodge || !m.dodge.on) A.spot = false;
    if (nl && q.cx * q.cx + q.cz * q.cz < 12 && onFallen(x, z)) return true;
    for (let i = 0; i < nn; i++) {
      const N = near[i], rx = N.x - x, rz = N.z - z;
      if (rx > 6 || rx < -6 || rz > 6 || rz < -6 || N.f.m === m) continue;
      const d2 = rx * rx + rz * rz, wx = vx - N.vx, wz = vz - N.vz, w2 = wx * wx + wz * wz;
      if (d2 < 0.4) {
        if (w2 < 0.25 && !N.firm && N.id > A.id) continue;
        return true;
      }
      if (w2 < 1 || vx * vx + vz * vz < 1) continue;
      const t = (rx * wx + rz * wz) / w2;
      if (t <= 0 || t > LOOK) continue;
      const mx = rx - wx * t, mz = rz - wz * t;
      if (mx * mx + mz * mz < 0.64) return true;
    }
    return false;
  }

  /** Whether he should stay out of his place a little longer. */
  function passing(m, dt) {
    const A = of(m);
    if (A.keep > 0.1 || Math.abs(A.lat) > 0.4) { A.held += dt; return A.held < 1.5; }
    A.held = 0;
    return false;
  }

  /** Whether a man holding his ground in the open stands in another who was there first. */
  function crowded(m, x, z) {
    if (!on) return false;
    if (nl && onFallen(x, z, 0.6) && !(m.cover && m.cover.back && squadQ.cx * squadQ.cx + squadQ.cz * squadQ.cz >= 12)) return true;
    const A = m.apart || of(m);
    for (let i = 0; i < nn; i++) {
      const N = near[i], o = N.f.m, dx = N.x - x, dz = N.z - z;
      if (dx > 0.55 || dx < -0.55 || dz > 0.55 || dz < -0.55 || o === m || dx * dx + dz * dz > 0.3) continue;
      if (!N.firm || N.loose) continue;
      if ((o.plant || (o.shock && o.shock.held && o.shock.phase === 'stay')) && !isDown(o) && N.id > A.id) continue;
      return true;
    }
    return false;
  }

  /** Ease a man standing in the open off another. */
  function stand(m, g, dt) {
    if (!on) return false;
    if (nl && onFallen(g.x, g.z, 0.65)) {
      let dx = g.x - bx, dz = g.z - bz, d = hyp(dx, dz);
      if (d < 0.05) { dx = 1; dz = 0; d = 1; }
      dx /= d; dz /= d;
      okFn = null; skinNow = skin(m);
      for (let j = 0; j < 5; j++) {
        const a = (j & 1 ? 1 : -1) * ((j + 1) >> 1) * 0.8, c = Math.cos(a), s = Math.sin(a), ex = dx * c - dz * s, ez = dx * s + dz * c;
        if (!clear(g.x, g.z, g.x + ex * 0.2, g.z + ez * 0.2)) continue;
        g.x += ex * 2 * dt; g.z += ez * 2 * dt;
        return true;
      }
    }
    if (nn < 2) return false;
    const A = m.apart || of(m);
    let hit = false;
    for (let i = 0; i < nn; i++) {
      const N = near[i], dx = N.x - g.x, dz = N.z - g.z;
      if (dx > 0.65 || dx < -0.65 || dz > 0.65 || dz < -0.65 || N.f.m === m || N.yields) continue;
      if (dx * dx + dz * dz > 0.42 || (N.loose && N.id > A.id)) continue;
      hit = true;
      break;
    }
    if (!hit) return false;
    part(m, g.x, g.z, dt);
    g.x += out.x * 0.5; g.z += out.z * 0.5;
    return true;
  }

  /** A place to flee to that no other is fleeing to. */
  function refuge(m, g, x, z) {
    const A = of(m);
    A.spot = false;
    const lane = g.lane;
    g.lane = null; A.retry = 0;
    spot(m, g, x, z, g.x, g.z, false);
    g.lane = lane;
    A.spot = false;
    return out;
  }

  // ---------- stones ----------

  /** Keep a man going round stones apart from others. W holds his shift from (hx, hz). */
  function skirt(m, q, W, hx, hz, dt) {
    if (!on || (nn < 2 && !nl) || dt <= 0) return;
    const A = m.apart || of(m), x = hx + W.ox, z = hz + W.oz;
    const vx = (q.moving ? q.vx : 0) + W.vx, vz = (q.moving ? q.vz : 0) + W.vz;
    const v = hyp(vx, vz);
    let sx = 0, sz = 0;
    if (v > 0.8) {
      steer(m, x, z, vx, vz, 4, dt);
      sx = (out.x - vx) * dt; sz = (out.z - vz) * dt;
    } else { A.lat = 0; A.keep -= dt; }
    part(m, x + sx, z + sz, dt, null, null, m.dodge);
    sx += out.x; sz += out.z;
    if (!q.moving && ((nl && onFallen(hx + W.tx, hz + W.tz)) || (hyp(W.tx - W.ox, W.tz - W.oz) < 0.3 && taker(m, A, hx + W.tx, hz + W.tz, 0.75, false)))) {
      const B = spot(m, m.dodge, hx + W.tx, hz + W.tz, x, z, false);
      if (A.spot) { if (hyp(B.x - hx, B.z - hz) < 4) { W.tx = B.x - hx; W.tz = B.z - hz; W.rx = B.x; W.rz = B.z; } A.spot = false; }
    }
    if (!sx && !sz) return;
    if (hyp(W.ox + sx, W.oz + sz) > 3.8) return;
    okFn = null; skinNow = SKIN;
    if (!clear(x, z, x + sx, z + sz)) return;
    W.ox += sx; W.oz += sz;
    // He holds that line while they pass.
    if (A.keep > 0 && v > 0.8) { W.vx *= 0.9; W.vz *= 0.9; }
  }

  /** Dodging back to within reach of the way round stones: slide round those in between. */
  function rim(m, g, ox, oz, L, dt) {
    const A = m.apart || of(m);
    if (A.back > 2.5 || !L.length) return;
    const skin = 0.28, ex = g.tx - g.x, ez = g.tz - g.z;
    let x = g.x, z = g.z;
    for (let i = 0; i < L.length; i++) {
      const S = L[i], dx = x - S.x, dz = z - S.z, R = S.r + skin;
      if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const e = D.FPDetour.gap(S, x, z);
      if (e >= skin) continue;
      const d = hyp(dx, dz) || 1, ux = dx / d, uz = dz / d;
      let sg = -uz * ex + ux * ez < 0 ? -1 : 1;
      if (A.side) sg = A.side;
      const k = Math.min(0.5, skin - e), l = hyp(g.vx, g.vz);
      x += ux * k - uz * sg * l * dt * 0.8; z += uz * k + ux * sg * l * dt * 0.8;
    }
    let cx = x - g.x, cz = z - g.z;
    const cd = hyp(cx, cz), cap = 8 * dt;
    if (cd < 1e-6) return;
    if (cd > cap) { cx *= cap / cd; cz *= cap / cd; }
    if (inside(g.x + cx, g.z + cz, 0.2) && !inside(g.x, g.z, 0.2)) return;
    g.x += cx; g.z += cz;
    if (hyp(g.x - ox, g.z - oz) < 1.5 * dt) A.back += dt * 3;
  }

  // ---------- jams ----------

  const MAXH = 10, MAXN = MAXH * 8 + 2;
  const jh = [], jhd = new Float64Array(MAXH);
  let jn = 0, kn = 0;
  const nx = new Float64Array(MAXN), nz = new Float64Array(MAXN), cost = new Float64Array(MAXN), est = new Float64Array(MAXN);
  const from = new Int16Array(MAXN), shut = new Uint8Array(MAXN), vis = new Int8Array(MAXN * MAXN);
  const rad = new Float64Array(MAXH);

  function sees(i, j) {
    const key = i * MAXN + j;
    if (vis[key]) return vis[key] > 0;
    const x = nx[i], z = nz[i], dx = nx[j] - x, dz = nz[j] - z;
    let ok = 1;
    for (let k = 0; k < jn; k++) if (crosses(jh[k], x, z, dx, dz, rad[k])) { ok = -1; break; }
    vis[key] = vis[j * MAXN + i] = ok;
    return ok > 0;
  }
  function node(x, z, r) {
    for (let k = 0; k < jn; k++) if (gap(jh[k], x, z) < r) return;
    nx[kn] = x; nz[kn] = z; kn++;
  }

  function plan(A, x, z, tx, tz, r, pad) {
    const dx = tx - x, dz = tz - z, d2 = dx * dx + dz * dz || 1;
    jn = 0;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i], t = clamp(((h.x - x) * dx + (h.z - z) * dz) / d2, 0, 1);
      const d = hyp(h.x - x - dx * t, h.z - z - dz * t);
      if (d > 8) continue;
      if (jn < MAXH) { jh[jn] = h; jhd[jn++] = d; continue; }
      let w = 0;
      for (let k = 1; k < MAXH; k++) if (jhd[k] > jhd[w]) w = k;
      if (d < jhd[w]) { jh[w] = h; jhd[w] = d; }
    }
    for (let k = 0; k < jn; k++) rad[k] = Math.min(r, gap(jh[k], x, z) - 0.03, gap(jh[k], tx, tz) - 0.03);
    nx[0] = x; nz[0] = z; nx[1] = tx; nz[1] = tz; kn = 2;
    for (let k = 0; k < jn; k++) {
      const h = jh[k], L = h.l + pad, W = h.w + pad;
      for (let c = 0; c < 4; c++) {
        const a = c === 0 || c === 3 ? L : -L, b = c < 2 ? W : -W;
        node(h.x + a * h.c - b * h.n, h.z + a * h.n + b * h.c, r + 0.05);
        // Where a corner is shut in, the middle of a side may still be open.
        const a2 = c & 2 ? 0 : c & 1 ? L : -L, b2 = c & 2 ? (c & 1 ? W : -W) : 0;
        node(h.x + a2 * h.c - b2 * h.n, h.z + a2 * h.n + b2 * h.c, r + 0.05);
      }
    }
    for (let k = 0; k < kn; k++) vis.fill(0, k * MAXN, k * MAXN + kn);
    for (let k = 0; k < kn; k++) { cost[k] = 1e9; est[k] = hyp(nx[k] - tx, nz[k] - tz); from[k] = -1; shut[k] = 0; }
    cost[0] = 0;
    const kept = A.n > 0 && A.at < A.n;
    for (let it = 0; it < kn; it++) {
      let u = -1, b = 1e9;
      for (let k = 0; k < kn; k++) if (!shut[k] && cost[k] < 1e9 && cost[k] + est[k] < b) { b = cost[k] + est[k]; u = k; }
      if (u < 0) return -1;
      if (u === 1) break;
      shut[u] = 1;
      for (let k = 1; k < kn; k++) {
        if (shut[k]) continue;
        let c = cost[u] + hyp(nx[k] - nx[u], nz[k] - nz[u]);
        // Keep to the way already taken.
        if (u === 0 && kept && k > 1 && hyp(nx[k] - A.path[A.at * 2], nz[k] - A.path[A.at * 2 + 1]) > 1.5) c += 1.2;
        if (c >= cost[k] || !sees(u, k)) continue;
        cost[k] = c; from[k] = u;
      }
    }
    if (cost[1] >= 1e9) return -1;
    let n = 0;
    for (let k = 1; k > 0; k = from[k]) n++;
    if (n > 12) n = 12;
    let all = 0;
    for (let k = 1; k > 0; k = from[k]) all++;
    let i = all - 1;
    for (let k = 1; k > 0; k = from[k], i--) if (i < 12) { A.path[i * 2] = nx[k]; A.path[i * 2 + 1] = nz[k]; }
    A.n = n; A.at = 0;
    return cost[1];
  }

  function inside(x, z, r) {
    for (let i = 0; i < hulls.length; i++) if (gap(hulls[i], x, z) < r) return true;
    return false;
  }
  function blocked(x, z, tx, tz, r) {
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (crosses(h, x, z, tx - x, tz - z, Math.min(r, gap(h, x, z) - 0.03, gap(h, tx, tz) - 0.03))) return true;
    }
    return false;
  }

  /** The next point on a way round all the hulls between. False when there is none. */
  function find(A, g, tx, tz, way, dt) {
    A.replan -= dt;
    if (!blocked(g.x, g.z, tx, tz, SKIN * 0.6)) {
      A.n = 0; A.squeeze = false; A.none = 0;
      way.x = tx; way.z = tz; way.round = false; way.left = hyp(tx - g.x, tz - g.z);
      return true;
    }
    const moved = hyp(tx - A.tx, tz - A.tz);
    let ok = A.n > 0;
    if (ok && A.replan < A.again) {
      const ax = A.path[A.at * 2], az = A.path[A.at * 2 + 1];
      if (blocked(g.x, g.z, ax, az, A.squeeze ? 0.05 : 0.25)) ok = false;
    }
    if (!ok && A.none > 0 && moved < 2) { A.none -= dt; return false; }
    if (!ok || A.replan <= 0 || moved > 3) {
      A.replan = g.far > 1 ? 0.5 : 0.8; A.again = A.replan - 0.15; A.tx = tx; A.tz = tz;
      let len = plan(A, g.x, g.z, tx, tz, SKIN * 0.7, SKIN + 0.25 + g.lane0 * 0.5);
      A.squeeze = false;
      if (len < 0) { len = plan(A, g.x, g.z, tx, tz, 0.12, 0.3); A.squeeze = len >= 0; }
      if (len < 0) { A.n = 0; A.none = 0.25; return false; }
      A.none = 0;
      stats.rounds++;
    }
    if (A.n < 12) { A.path[A.n * 2 - 2] = tx; A.path[A.n * 2 - 1] = tz; }
    while (A.at < A.n - 1) {
      const ax = A.path[A.at * 2], az = A.path[A.at * 2 + 1];
      const e = hyp(ax - g.x, az - g.z);
      if (e < 0.3 || (e < 0.8 && !blocked(g.x, g.z, A.path[A.at * 2 + 2], A.path[A.at * 2 + 3], 0.05)) || !blocked(g.x, g.z, A.path[A.at * 2 + 2], A.path[A.at * 2 + 3], A.squeeze ? 0.1 : 0.35)) A.at++;
      else break;
    }
    let left = 0, px = g.x, pz = g.z;
    for (let i = A.at; i < A.n; i++) { left += hyp(A.path[i * 2] - px, A.path[i * 2 + 1] - pz); px = A.path[i * 2]; pz = A.path[i * 2 + 1]; }
    way.x = A.path[A.at * 2]; way.z = A.path[A.at * 2 + 1];
    way.round = A.at < A.n - 1 || blocked(g.x, g.z, tx, tz, 0.1);
    way.left = left;
    if (!way.round) { way.x = tx; way.z = tz; }
    return true;
  }

  /**
   * Whether to cut through, and the way round. Returns true when `way` holds that way.
   * False leaves the way to js/fp/idle.js, or cuts through when g.cut is set.
   */
  function jam(m, q, g, tx, tz, lag, way, dt, off) {
    const A = m.apart || of(m);
    if (!g.on) return false;
    if (!A.jam) {
      let go = g.far > 0.6 || lag > 10.5 || g.cut || (lag > 5 && off > 10);
      if (!go && lag > BEHIND && !g.lane && hulls.length > 1) {
        // Before he is held up.
        if ((A.look -= dt) <= 0) { A.look = 0.4; go = blocked(g.x, g.z, tx, tz, SKIN * 0.6); }
      }
      if (!go) return false;
      A.jam = true; A.n = 0; A.t = A.stall = A.none = A.shut = A.long = 0; A.best = lag; A.spared = false; A.lx = g.x; A.lz = g.z;
    }
    if (lag < 1.5 || (lag < (g.cut ? 12 : 9) && !blocked(g.x, g.z, tx, tz, SKIN * 0.6))) {
      A.long = 0;
      A.jam = A.squeeze = A.spared = false; A.n = 0; A.cutT = 0;
      if (g.cut && !inside(g.x, g.z, 0.2)) { g.cut = false; g.far = 0; stats.ended++; }
      if (!g.cut) return false;
      A.jam = true;
    }
    const late = g.far > 1 || lag > 12 || (lag > 5 && off > 12.5);
    if (late) A.t += dt;
    A.long = late && (off > 11.5 || lag > 11) ? A.long + dt : Math.max(0, A.long - dt);
    if (g.cut) {
      A.cutT += dt;
      if (A.cutT < A.free || inside(g.x, g.z, 0.2) || lag > LOST - 1.5) return false;
      // Past what held him up: hulls are solid again.
      if (find(A, g, tx, tz, way, dt) && way.left < lag + (off > 14 ? 6 : 10)) {
        g.cut = false; g.far = 0; A.t = A.stall = A.cutT = A.long = A.shut = 0; A.best = way.left; A.lx = g.x; A.lz = g.z;
        stats.ended++;
        return true;
      }
      return false;
    }
    if (g.lane) {
      if (A.long > 2 || lag > LOST) { g.cut = true; A.cutT = 0; A.n = 0; A.free = 0.6; A.squeeze = false; A.replan = 0; stats.cuts++; }
      return false;
    }
    const ok = find(A, g, tx, tz, way, dt);
    if (ok) {
      if (hyp(g.x - A.lx, g.z - A.lz) > 1.5) { A.stall = 0; A.lx = g.x; A.lz = g.z; }
      else if (late) A.stall += dt;
      if (way.left < A.best - 1) { A.best = way.left; A.t = Math.min(A.t, 1.5); }
    }
    A.shut = ok ? 0 : A.shut + dt;
    // A gap may open again. Until then he follows the hulls.
    const lost = !ok ? lag > LOST || ((g.far > 1 || lag > 12) && A.shut > 0.3) : way.round && (lag > LOST + 1 || A.long > 2.4 || (off > 15.5 && lag > 6) || A.stall > 1.5 || (late && way.left > lag + 16) || A.t > 4.5);
    if (lost) {
      g.cut = true; A.cutT = 0; A.n = 0; A.free = ok ? 0.4 : 0.25; A.squeeze = false; A.replan = 0;
      stats.cuts++;
      return false;
    }
    if (!ok) return false;
    if (!A.spared) { A.spared = true; stats.spared++; }
    return true;
  }

  /** How close to a hull he may go. */
  function skin(m) { return on && m.apart && m.apart.squeeze && m.apart.jam ? 0.15 : SKIN; }

  /** Where a man dodging hulls is to go, and how. */
  function dodge(m, q, g, T, dt, back) {
    const A = m.apart || of(m);
    const d = hyp(T.x - g.x, T.z - g.z), lag = back ? Math.max(1.6, d - back) : d, off = hyp(m.x - m.homeX, m.z - m.homeZ);
    const rush = d > 3 ? Math.min(3, (d - 3) * 0.6 + Math.max(0, off - 8) * 0.5) : 0;
    if (!A.jam && g.far <= 0.6 && lag <= 5 && !g.cut) { A.long = 0; way.jam = false; way.skin = SKIN; way.rush = rush; return way; }
    const r = jam(m, q, g, T.x, T.z, lag, way, dt, off);
    way.jam = r;
    way.skin = skin(m);
    way.rush = rush;
    return way;
  }
  const way = { x: 0, z: 0, round: false, left: 0, jam: false, skin: SKIN, rush: 0 };

  /** After his step: off other men, and whether to stay out of his place. */
  function after(m, q, g, v, dt) {
    if (g.go || q.moving || v > 0.5) { part(m, g.x, g.z, dt, null, null, g); g.x += out.x; g.z += out.z; }
    else if (loose(m)) stand(m, g, dt);
  }

  const api = (D.FPApart = { on: true, dead: 0, stats, live, squad, steer, part, spot, meets, passing, crowded, roomFor, stand, refuge, skirt, dodge, after, reset, fell, onDead, rim });
})(typeof window !== 'undefined' ? window : globalThis);
