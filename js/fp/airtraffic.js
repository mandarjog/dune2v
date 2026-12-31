/* global Dune2 */
/**
 * Traffic among the vehicle hulls seen from the ornithopter.
 * Simulated units pass freely through one another and through wrecks. Here their drawn
 * hulls take a free lane beside their route, brake for and steer round other hulls and
 * wrecks, and park on free ground. Nothing feeds back into the simulation, so a hull
 * that falls too far behind its unit is let through for a moment. Positions are world meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const FIT = 1.05; // flight draws hulls a tenth larger; corners may brush
  const LEASH = 9; // meters a hull may fall behind its unit before it is let through
  const PASS = 2; // seconds it is let through for
  const LANE = 3.5; // widest lane offset to either side of the route
  const LOOK = 14; // meters of lane looked over
  const SHIFT = 2.5; // m/s at which a hull's lane moves over
  const KEEP = 1.5; // seconds a chosen lane is kept
  const ROLL = 1.8; // m/s at which a hull left inside another rolls clear
  const CELL = 20;

  function traffic(ghost) {
  const cells = new Map(), used = [], list = [], hulks = [];
  let crowd = null, wrecks = new WeakMap(), owner = null;
  const P = { c: 1, s: 0, l: 1, w: 1, r: 1 };
  let nUsed = 0, met = new Float64Array(320);
  const work = { sinks: 0, met: 0 };
  const key = (i, j) => (i + 512) * 4096 + (j + 512);

  function index(b) {
    const k = key(Math.floor(b.x / CELL), Math.floor(b.z / CELL));
    let a = cells.get(k);
    if (!a) cells.set(k, (a = { n: 0, l: [] }));
    if (!a.n) used[nUsed++] = a;
    a.l[a.n++] = b;
  }

  function around(x, z, r, out, self) {
    let m = 0;
    const i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL);
    const j0 = Math.floor((z - r) / CELL), j1 = Math.floor((z + r) / CELL);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const a = cells.get(key(i, j));
        if (!a) continue;
        for (let k = 0; k < a.n; k++) {
          const q = a.l[k];
          if (q !== self && Math.abs(q.x - x) < r && Math.abs(q.z - z) < r) out[m++] = q;
        }
      }
    }
    if (out.length !== m) out.length = m;
    return out;
  }

  function fit(s, type) {
    if (!s.box) s.box = D.Crash.box(type, FIT);
    s.type = type;
    s.hl = s.box.l;
    s.hw = s.box.w;
    const b = s.box;
    if (b.h !== s.heading) D.Crash.face(b, s.heading);
  }

  function probe(s, h, pl, pw) {
    P.c = Math.cos(h); P.s = Math.sin(h);
    P.l = s.box.l + pl; P.w = s.box.w + pw; P.r = s.box.r + (pl + pw);
  }

  function sunk(x, z, near) {
    let sum = 0;
    for (let i = 0; i < near.length; i++) {
      const b = near[i], dx = b.x - x, dz = b.z - z, r = P.r + b.box.r;
      if (dx * dx + dz * dz > r * r) continue;
      work.sinks++;
      const d = D.Crash.sink(P, x, z, b.box, b.x, b.z);
      if (d > 0) sum += d;
    }
    return sum;
  }

  function clear(free, ax, az, bx, bz) {
    if (!free) return true;
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
    for (let i = 1; i <= n; i++) if (!free(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)) return false;
    return true;
  }

  /** A hull about to be shown for the first time inside another is set down on the nearest free ground. */
  function settleIn(s, A, tx, tz, free) {
    around(tx, tz, 20, A.near, s);
    probe(s, s.heading, 0, 0);
    if (sunk(tx, tz, A.near) <= 0.3) return;
    probe(s, s.heading, 0.2, 0.2);
    let bx = tx, bz = tz, cost = sunk(tx, tz, A.near) * 6;
    for (let r = 1.5; r <= 7; r += 1.5) {
      for (let i = 0; i < 12; i++) {
        // Straight back first, then further round.
        const a = s.heading + Math.PI + ((i + 1) >> 1) * (i % 2 ? 1 : -1) * (Math.PI / 6);
        const x = tx + Math.cos(a) * r, z = tz + Math.sin(a) * r;
        if (r * 0.5 >= cost) continue;
        const k = sunk(x, z, A.near) * 6 + r * 0.5;
        if (k < cost && clear(free, tx, tz, x, z)) { cost = k; bx = x; bz = z; }
      }
    }
    s.x = s.lx = bx;
    s.z = s.lz = bz;
  }

  /** How much traffic stands in the lane `off` meters beside the route. */
  function laneCost(near, tx, tz, dx, dz, off, base, extra, least) {
    const n = near.length;
    let c = 0;
    for (let j = 0; j <= 4; j++) {
      const f = j * 3.5, x = tx + dx * (f + base) - dz * off, z = tz + dz * (f + base) + dx * off, w = 1.2 - f / (LOOK * 2);
      for (let i = 0; i < n; i++) {
        const b = near[i], q = (j * n + i) * 2, bx = met[q], bz = met[q + 1], ex = bx - x, ez = bz - z, r = P.r + b.box.r;
        if (ex * ex + ez * ez > r * r) continue;
        work.sinks++;
        const d = D.Crash.sink(P, x, z, b.box, bx, bz);
        if (d > 0) c += d * w;
      }
      if (c + extra >= least) return c;
    }
    return c;
  }

  function chooseLane(s, A, tx, tz, dx, dz, o) {
    const near = around(tx + dx * 6, tz + dz * 6, 24, A.near, s);
    if (!near.length && !A.lane) return;
    const v = Math.max(4, Math.abs(s.speed), o.top * 0.7);
    const cur = (s.z - tz) * dx - (s.x - tx) * dz;
    // Keeping right on a tie lets two hulls meeting head on choose opposite sides.
    const n = near.length;
    if (met.length < n * 10) met = new Float64Array(n * 20);
    for (let j = 0; j <= 4; j++) {
      const t = (j * 3.5) / v;
      for (let i = 0; i < n; i++) {
        // Others are met where their own lane will have carried them.
        const b = near[i], B = b.lane, k = B ? Math.min(1, t) : 0, q = (j * n + i) * 2;
        met[q] = b.x + b.box.c * b.speed * t + (B ? B.px * k : 0);
        met[q + 1] = b.z + b.box.s * b.speed * t + (B ? B.pz * k : 0);
        work.met++;
      }
    }
    probe(s, Math.atan2(dz, dx), 0.3, 0.4);
    const base = Math.min(0, (s.x - tx) * dx + (s.z - tz) * dz) * 0.5;
    let best = A.lane, least = laneCost(near, tx, tz, dx, dz, A.lane, base, 0, Infinity) + Math.abs(A.lane) * (A.lane > 0 ? 0.22 : 0.28) + Math.abs(A.lane - cur) * 0.3 - 1.5;
    if (least <= -0.5 && A.keep > 0) return;
    for (let i = -3; i <= 3; i++) {
      const off = (i * LANE) / 3;
      if (Math.abs(off - A.lane) < 0.1 || (off * A.lane < 0 && A.keep > 0)) continue;
      const e0 = Math.abs(off) * (off > 0 ? 0.22 : 0.28), e1 = Math.abs(off - cur) * 0.3;
      if (e0 + e1 >= least + 1e-9) continue;
      const c = laneCost(near, tx, tz, dx, dz, off, base, e0 + e1, least + 1e-9) + e0 + e1;
      if (c < least && clear(o.free, tx, tz, tx - dz * off + dx * 6, tz + dx * off + dz * 6)) { least = c; best = off; }
    }
    if (best !== A.lane) { A.lane = best; A.keep = KEEP; }
  }

  const rules = {
    STAY: 7, // furthest a hull waits short of a taken spot
    BRAKE: 80, // m/s², the hardest a hull pulls up
    /** A hull left standing inside another rolls clear along its own tracks. */
    ease(s, o, dt) {
      const c = s.box.c, n = s.box.s;
      for (let i = 0; i < s.near.length; i++) {
        const b = s.near[i];
        if (b.wreck) continue;
        const dx = b.x - s.x, dz = b.z - s.z, r = s.box.r + b.box.r;
        if (dx * dx + dz * dz > r * r) continue;
        work.sinks++;
        const deep = D.Crash.sink(s.box, s.x, s.z, b.box, b.x, b.z);
        if (deep <= 0.2) continue;
        const along = c * D.Crash.hit.nx + n * D.Crash.hit.ny;
        if (Math.abs(along) < 0.2) continue;
        const k = -Math.sign(along) * Math.min(deep, ROLL * dt);
        const x = s.x + c * k, z = s.z + n * k;
        if (!o.free || o.free(x, z)) { s.x = x; s.z = z; }
        return;
      }
    },
  };

  const api = {
    off: false, work,
    LEASH,

    /** Gather this frame's hulls and wrecks before any of them moves. */
    frame(game, units, remains) {
      if (!D.Crash) return;
      if (!ghost && D.AirRollout) D.AirRollout.frame(game, units, remains);
      if (!ghost && D.AirPivot) D.AirPivot.frame(game, units);
      if (!crowd || owner !== game) {
        owner = game;
        crowd = D.FPDrive.crowd({ hit: () => 0, air: rules });
        wrecks = new WeakMap();
        cells.clear();
        used.length = nUsed = 0;
      }
      for (let i = 0; i < nUsed; i++) {
        const a = used[i];
        for (let k = 0; k < a.n; k++) a.l[k] = null;
        a.n = 0;
      }
      nUsed = 0;
      let nl = 0, nh = 0;
      for (const v of units.values()) {
        if (!v.drive || !v.u || (!ghost && v.drive.airHide)) continue;
        fit(v.drive, v.u.type);
        list[nl++] = v.drive;
        index(v.drive);
      }
      if (list.length !== nl) list.length = nl;
      for (const r of remains || []) {
        const v = r.v;
        if (r.man || r.sink > 0.35 || !v || !v.u || (!ghost && r.airClear)) continue;
        let h = wrecks.get(r);
        if (!h) {
          const g = ghost && D.AirRollout ? D.AirRollout.insetWreck(r) : null, p = g || v.obj.position;
          h = { x: p.x, z: p.z, lx: p.x, lz: p.z, heading: (g ? g.hull : v.hull) || 0, speed: 0, mode: 0, fixed: false, wreck: r };
          fit(h, v.u.type);
          h.c = h.box.c; h.n = h.box.s;
          wrecks.set(r, h);
        }
        hulks[nh++] = h;
        index(h);
      }
      if (hulks.length !== nh) hulks.length = nh;
      crowd.hulks = hulks;
      crowd.update(list);
    },

    /** Advance hull s after its simulated unit at (tx, tz), in place of D.FPDrive.step. */
    step(u, s, tx, tz, dt, o) {
      if (!ghost && D.AirRollout && crowd && !api.off) {
        const fresh = !s.lane;
        if (D.AirRollout.step(u, s, tx, tz, dt, o)) {
          if (fresh && !s.airHide) { fit(s, o.type); index(s); }
          return s;
        }
        if (s.airAside > 0 && dt > 0) {
          if (o.travel || Math.hypot(tx - s.airFrom, tz - s.airFromZ) > 2) s.airAside = 0;
          else {
            s.airAside -= dt; tx = s.airX; tz = s.airZ; s.airJoin = 1;
            if (s.airGo) {
              s.airGo = false;
              s.gx = s.tx = s.lx = tx; s.gz = s.tz = s.lz = tz;
              s.mode = 1; s.gear = Math.cos(Math.atan2(tz - s.z, tx - s.x) - s.heading) < -0.3 ? -1 : 1;
              s.hold = 0; s.turning = s.passed = s.straight = s.clearing = s.spot = false;
              s.out = 4; s.way = null;
            }
          }
        }
      }
      if (!crowd || api.off || !(dt > 0)) return D.FPDrive.step(s, tx, tz, dt, o);
      let A = s.lane;
      if (!A) {
        fit(s, o.type);
        A = s.lane = { ox: 0, oz: 0, lane: 0, keep: 0, scan: 0, px: 0, pz: 0, near: [], ahead: { x: 0, z: 0 } };
        settleIn(s, A, tx, tz, o.free);
        index(s);
      }
      const lag = Math.hypot(tx - s.x, tz - s.z);
      A.scan -= dt;
      A.keep -= dt;

      let wx = 0, wz = 0;
      const ahead = o.ahead;
      if (o.travel && ahead) {
        let dx = ahead.x - tx, dz = ahead.z - tz;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        if (o.left > 6) {
          if (A.scan <= 0) {
            A.scan = 0.25 + ((u.id || 0) % 4) * 0.03;
            chooseLane(s, A, tx, tz, dx, dz, o);
          }
          // Close back onto the route over the last stretch, so the hull arrives on its spot.
          const off = A.lane * Math.min(1, (o.left - 6) / 25);
          wx = -dz * off; wz = dx * off;
        } else A.lane = 0;
      } else if (o.travel) { wx = A.ox; wz = A.oz; }
      else A.lane = 0;
      const ex = wx - A.ox, ez = wz - A.oz, e = Math.hypot(ex, ez), m = SHIFT * dt;
      if (e <= m) { A.ox = wx; A.oz = wz; }
      else { A.ox += (ex / e) * m; A.oz += (ez / e) * m; }
      A.px = wx - A.ox; A.pz = wz - A.oz;
      if (ahead && (A.ox || A.oz)) {
        A.ahead.x = ahead.x + A.ox; A.ahead.z = ahead.z + A.oz;
        o.ahead = A.ahead;
      }

      // Left too far behind: go on through for a moment rather than lose the unit.
      if (s.squeeze > 0) {
        if (s.squeeze < 0.2 && lag > LEASH * 0.6) s.squeeze = 0.3;
      } else if (lag > LEASH && !(s.airJoin > 0) && (o.travel || s.jam > 0.5 || lag > LEASH + 1)) {
        s.squeeze = PASS;
        s.way = s.by = null;
        s.jam = s.held = 0;
      }
      o.crowd = crowd;
      if (!ghost && D.AirPivot) D.AirPivot.step(u, s, tx + A.ox, tz + A.oz, dt, o);
      else D.FPDrive.step(s, tx + A.ox, tz + A.oz, dt, o);
      o.ahead = ahead;
      o.crowd = null;
      return s;
    },
  };
  return api;
  }
  const api = (D.AirTraffic = traffic(false));
  /** A separate traffic of its own, for js/fp/airrollout.js. */
  api.twin = () => traffic(true);
})(typeof window !== 'undefined' ? window : globalThis);
