/* global Dune2 */
/**
 * Presentation-only driving for computer-controlled vehicles in the 3D view.
 * The simulation slides and jostles units freely; this follows it with a hull
 * that only travels along its own heading, turns at a limited rate, and ignores
 * small shoves. Positions are world meters, headings are map facings.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  /**
   * Handling per vehicle: top turn rate (rad/s), seconds to reach top speed,
   * and hull length (m).
   */
  const HANDLING = {
    trike: { turn: 3.0, spool: 0.6, len: 4.2 },
    quad: { turn: 2.6, spool: 0.65, len: 5.2 },
    combatTank: { turn: 1.9, spool: 0.7, len: 7.4 },
    siegeTank: { turn: 1.2, spool: 0.7, len: 8.6 },
    harvester: { turn: 1.6, spool: 0.75, len: 9 },
    mcv: { turn: 1.4, spool: 0.75, len: 8.4 },
  };
  const DEFAULT = { turn: 1.8, spool: 0.7, len: 7 };
  const TELEPORT = 25; // a one-step jump this long is not driving
  const LOST = 60;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const approach = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
  const ease = (rate, dt) => 1 - Math.exp(-dt * rate);

  function handling(type) {
    return HANDLING[type] || DEFAULT;
  }

  function reset(s, x, z, heading) {
    s.x = s.gx = s.tx = s.lx = x;
    s.z = s.gz = s.tz = s.lz = z;
    s.heading = heading;
    s.speed = s.yaw = s.vx = s.vz = 0;
    s.mode = 0; // 0 parked, 1 repositioning, 2 travelling
    s.gear = 1;
    s.since = 10; // time since the previous move ended
    s.trip = 0; // how long the simulation has been travelling
    s.idle = 10; // how long since it last travelled
    s.hold = 0;
    s.stuck = 0;
    s.turning = s.passed = s.straight = s.clearing = false;
    s.trail = [];
    s.wrecks = null;
    s.near = null;
    s.spot = false;
    s.look = 0;
    s.yielded = 0;
    s.bend = s.bendSide = s.bendHold = 0;
    s.bendOn = null;
  }

  /** The wrecks a hull still has to respect; one it overlaps when first seen is let be until left. */
  function wrecksFor(s, list) {
    const W = s.wrecks || (s.wrecks = { seen: new Map(), side: 0, on: null, held: 0, idle: 0 });
    for (const id of W.seen.keys()) if (!list.some((w) => w.id === id)) W.seen.delete(id);
    const out = [];
    for (const w of list) {
      const d = Math.hypot(w.x - s.x, w.z - s.z);
      let skip = W.seen.get(w.id);
      if (skip === undefined) W.seen.set(w.id, (skip = d < w.r * 0.9 ? 1 : 0));
      if (skip && d > w.r + 0.5) W.seen.set(w.id, (skip = 0));
      if (!skip) out.push(w);
    }
    return out;
  }

  /** The first wreck across the line from the hull to (x, z). */
  function wreckAcross(list, s, x, z, pad) {
    const dx = x - s.x;
    const dz = z - s.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return null;
    let best = null;
    let at = Infinity;
    for (const w of list) {
      const ox = w.x - s.x;
      const oz = w.z - s.z;
      const along = (ox * dx + oz * dz) / len;
      if (along <= 0 || along - w.r > 22 || along >= at) continue;
      const t = Math.min(along, len);
      if (Math.hypot(ox - (dx / len) * t, oz - (dz / len) * t) < w.r + pad) (best = w), (at = along);
    }
    return best;
  }

  /** Heading that carries the hull past wreck `w` on its way to (x, z). */
  function roundWreck(s, w, x, z, tx, tz, free) {
    const F = D.FPFrame;
    const W = s.wrecks;
    const d = Math.hypot(w.x - s.x, w.z - s.z);
    const to = F.facingFromDir(w.x - s.x, w.z - s.z);
    const r = w.r + 2;
    const half = d > r ? Math.asin(r / d) : Math.PI / 2 + Math.min(0.5, (r - d) * 0.25);
    const open = (side) => {
      const v = F.dir(to + side * half);
      return clearLine(free, s.x, s.z, s.x + v.x * 8, s.z + v.z * 8);
    };
    if (W.on !== w.id) {
      // Go round the way the simulated unit went.
      let lean = Math.hypot(tx - s.x, tz - s.z) > 2 ? F.angleDiff(to, F.facingFromDir(tx - s.x, tz - s.z)) : 0;
      if (Math.abs(lean) < 0.05) lean = F.angleDiff(to, F.facingFromDir(x - s.x, z - s.z));
      W.side = lean >= 0 ? 1 : -1;
      if (!open(W.side) && open(-W.side)) W.side = -W.side;
      W.on = w.id;
    }
    return to + W.side * half;
  }

  function clearLine(free, ax, az, bx, bz) {
    if (!free) return true;
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
    for (let i = 1; i <= n; i++) if (!free(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)) return false;
    return true;
  }

  function begin(s, mode, gear) {
    s.mode = mode;
    s.gear = gear;
    s.hold = 0;
    s.turning = s.passed = s.straight = s.clearing = s.spot = false;
  }

  function park(s) {
    s.mode = 0;
    s.bend = s.yielded = 0;
    s.since = 0;
  }

  // ---- Keeping drawn hulls out of one another (opt-in through o.crowd) ----

  const CELL = 16;
  const cellKey = (i, j) => (i + 512) * 4096 + (j + 512);

  /** Half length and half width of the ground a hull takes up. */
  function fit(s, H) {
    s.hl = H.len * 0.45;
    s.hw = H.len * 0.24;
  }

  /** How deep two hull footprints interpenetrate (m); <= 0 when apart. */
  function depth(ax, az, ac, as, al, aw, b, bx, bz, bc, bs) {
    const dx = bx - ax;
    const dz = bz - az;
    const reach = al + b.hl + 1;
    if (dx * dx + dz * dz > reach * reach) return -1;
    const par = Math.abs(ac * bc + as * bs);
    const per = Math.abs(ac * bs - as * bc);
    const o1 = al + b.hl * par + b.hw * per - Math.abs(dx * ac + dz * as);
    if (o1 <= 0) return o1;
    const o2 = aw + b.hl * per + b.hw * par - Math.abs(dz * ac - dx * as);
    if (o2 <= 0) return o2;
    const o3 = b.hl + al * par + aw * per - Math.abs(dx * bc + dz * bs);
    if (o3 <= 0) return o3;
    const o4 = b.hw + al * per + aw * par - Math.abs(dz * bc - dx * bs);
    return Math.min(o1, o2, o3, o4);
  }

  /** Total overlap of hull s, were it at (x, z) heading h, with its resting neighbors. */
  function clash(s, x, z, h, pad) {
    const c = Math.cos(h);
    const n = Math.sin(h);
    let sum = 0;
    for (const b of s.near) {
      if (b.mode === 2 && Math.abs(b.speed) > 2) continue;
      const moving = b.mode === 1;
      const o = depth(x, z, c, n, s.hl + pad, s.hw + pad, b, moving ? b.lx : b.x, moving ? b.lz : b.z, b.c, b.n);
      if (o > 0) sum += o;
    }
    return sum;
  }

  /** A free place to park near (gx, gz), reached most cheaply by rolling straight along the hull. */
  function findSpot(s, gx, gz, o, L) {
    const F = D.FPFrame;
    const c = Math.cos(s.heading);
    const n = Math.sin(s.heading);
    const now = clash(s, s.x, s.z, s.heading, 0);
    let best = null;
    let cost = Infinity;
    const tryAt = (x, z, gear, straight, extra) => {
      const off = Math.hypot(x - gx, z - gz);
      if (off > L * 1.3) return;
      const h = straight ? s.heading : F.facingFromDir(x - s.x, z - s.z) + (gear < 0 ? Math.PI : 0);
      const left = clash(s, x, z, o.face != null ? o.face : h, 0.3);
      if (left > now - 0.5 || (gear !== s.gear && s.since < 3 && now < 1.5)) return;
      const k = left * 4 + off * 0.6 + Math.hypot(x - s.x, z - s.z) * 0.5 + extra + (gear !== s.gear && s.since < 5 ? 6 : 0);
      if (k >= cost) return;
      if (o.avoid && Math.hypot(x - o.avoid.x, z - o.avoid.z) < o.avoid.r) return;
      if (!clearLine(o.free, s.x, s.z, x, z)) return;
      if (o.wrecks && o.wrecks.some((w) => Math.hypot(w.x - x, w.z - z) < w.r + 0.6)) return;
      cost = k;
      best = { x, z, gear, straight };
    };
    for (const d of [1.5, 2.5, 3.5, 5, 6.5]) {
      tryAt(s.x + c * d, s.z + n * d, 1, true, 0);
      tryAt(s.x - c * d, s.z - n * d, -1, true, 0.3);
    }
    const consider = (x, z) => {
      const dx = x - s.x;
      const dz = z - s.z;
      if (Math.hypot(dx, dz) < 2.5) return;
      const along = dx * c + dz * n;
      const turn = Math.atan2(Math.abs(dz * c - dx * n), Math.abs(along));
      tryAt(x, z, along >= 0 ? 1 : -1, false, 1.5 + turn * 3);
    };
    consider(gx, gz);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      consider(gx + Math.cos(a) * 3.5, gz + Math.sin(a) * 3.5);
      consider(gx + Math.cos(a) * 6, gz + Math.sin(a) * 6);
    }
    return best;
  }

  function crowd() {
    const cells = new Map();
    let count = 0;
    return {
      /** Index this frame's hulls. */
      update(list) {
        cells.clear();
        for (const s of list) {
          if (!s.hl) continue;
          if (!s.rank) s.rank = ++count;
          s.c = Math.cos(s.heading);
          s.n = Math.sin(s.heading);
          const k = cellKey(Math.floor(s.x / CELL), Math.floor(s.z / CELL));
          const a = cells.get(k);
          if (a) a.push(s);
          else cells.set(k, [s]);
        }
      },
      /** Fill s.near with the hulls around s. */
      gather(s) {
        const out = s.near || (s.near = []);
        out.length = 0;
        const i = Math.floor(s.x / CELL);
        const j = Math.floor(s.z / CELL);
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            const list = cells.get(cellKey(i + a, j + b));
            if (!list) continue;
            for (const q of list) {
              if (q !== s && Math.abs(q.x - s.x) < 16 && Math.abs(q.z - s.z) < 16) out.push(q);
            }
          }
        }
        return out;
      },
    };
  }

  function tick(s, tx, tz, dt, o, H, top) {
    const F = D.FPFrame;
    const accel = top / H.spool + 4;
    const brake = accel * 1.6;

    // Smoothed velocity of the simulated unit; collision jolts are clipped.
    let ix = (tx - s.tx) / dt;
    let iz = (tz - s.tz) / dt;
    const iv = Math.hypot(ix, iz);
    const cap = top * 1.2;
    if (iv > cap) {
      ix *= cap / iv;
      iz *= cap / iv;
    }
    const kv = ease(5, dt);
    s.vx += (ix - s.vx) * kv;
    s.vz += (iz - s.vz) * kv;
    s.tx = tx;
    s.tz = tz;
    const tv = Math.hypot(s.vx, s.vz);

    // Without a route (escorts), only real motion counts.
    const drive = !!o.travel && (!!o.ahead || tv > Math.max(1, top * 0.15));
    if (drive) {
      s.trip = s.idle > 0.4 ? dt : s.trip + dt;
      s.idle = 0;
    } else {
      s.idle += dt;
      if (s.idle > 0.4) s.trip = 0;
    }
    const travelling = drive || (s.mode === 2 && s.idle < 0.25);

    const kg = ease(travelling ? 4 : 2, dt);
    s.gx += (tx - s.gx) * kg;
    s.gz += (tz - s.gz) * kg;

    // Keep clear of the player's vehicle.
    let gx = s.gx;
    let gz = s.gz;
    let crowded = false;
    if (o.avoid) {
      const ax = gx - o.avoid.x;
      const az = gz - o.avoid.z;
      const ad = Math.hypot(ax, az);
      if (ad < o.avoid.r && ad > 1e-3) {
        gx = o.avoid.x + (ax / ad) * o.avoid.r;
        gz = o.avoid.z + (az / ad) * o.avoid.r;
      }
      crowded = Math.hypot(s.x - o.avoid.x, s.z - o.avoid.z) < o.avoid.r * 0.85;
    }

    const L = H.len * 0.5 + 2; // scale for tolerances; keeps small hulls calm
    const rawX = tx - s.x;
    const rawZ = tz - s.z;
    const raw = Math.hypot(rawX, rawZ);
    let ahead = travelling && o.ahead ? o.ahead : null;
    // Some units are shoved against their own route; follow where they really go.
    if (ahead && !(o.loose && o.left < 5) && tv > 1 && (ahead.x - tx) * s.vx + (ahead.z - tz) * s.vz < 0) ahead = null;
    const left = ahead ? o.left : 0;

    // Breadcrumbs of the simulated route, followed when an obstacle is in the way.
    const trail = s.trail;
    if (raw < 2.5) trail.length = 0;
    else {
      const last = trail[trail.length - 1];
      if (!last || Math.hypot(tx - last.x, tz - last.z) > 3) {
        trail.push({ x: tx, z: tz });
        if (trail.length > 30) trail.shift();
      }
    }

    // Where to steer while travelling.
    let sx = tx + s.vx * 0.4;
    let sz = tz + s.vz * 0.4;
    if (ahead) {
      // Close the gap first when far behind.
      const k = clamp(1.5 - raw / 10, 0.2, 1);
      sx = tx + (ahead.x - tx) * k;
      sz = tz + (ahead.z - tz) * k;
    }
    let detour = false;
    const roam = !travelling;
    if (o.free && s.mode && raw > 3 && !clearLine(o.free, s.x, s.z, roam ? gx : sx, roam ? gz : sz)) {
      let pick = clearLine(o.free, s.x, s.z, tx, tz) ? { x: tx, z: tz } : null;
      if (!pick && trail.length) {
        while (trail.length > 1 && (Math.hypot(trail[0].x - s.x, trail[0].z - s.z) < 2.5 || clearLine(o.free, s.x, s.z, trail[1].x, trail[1].z))) trail.shift();
        pick = trail[0];
      }
      if (pick) {
        detour = true;
        sx = pick.x;
        sz = pick.z;
      }
    }

    const wrecks = o.wrecks && o.wrecks.length ? wrecksFor(s, o.wrecks) : null;
    if (!wrecks && s.wrecks) s.wrecks = null;
    const dist = Math.hypot(gx - s.x, gz - s.z);
    const crowdOn = !!(o.crowd && s.near);
    const busy = crowdOn && s.near.length > 0;

    const depart = () => {
      const off = Math.abs(F.angleDiff(s.heading, F.facingFromDir(sx - s.x, sz - s.z)));
      // A moving goal may be heading much further, so only fixed routes are reversed over.
      const short = !o.loose && (o.ahead ? o.left : 0) + raw < L * 1.5;
      begin(s, 2, off > 1.9 && short ? -1 : 1);
    };

    if (s.mode === 0) {
      s.since += dt;
      const fwd = F.dir(s.heading);
      const lead = rawX * fwd.x + rawZ * fwd.z;
      if (travelling && !crowded) {
        // Setting off. A hull that only just stopped lets brief nudges pass.
        const need = s.since < 2 ? 0.35 : 0.08;
        const go = raw > (s.since < 2 ? L * 0.5 : 0.3) || (lead > 0 && left > L * 3 && s.since >= 2);
        if ((s.trip > need && go) || raw > L * 2) depart();
      } else {
        const dx = gx - s.x;
        const dz = gz - s.z;
        const along = Math.abs(dx * fwd.x + dz * fwd.z);
        const side = Math.abs(dz * fwd.x - dx * fwd.z);
        // Sideways offsets are tolerated further than offsets along the hull.
        const far = along > L * 0.5 || side > L * 0.75;
        const off = Math.abs(F.angleDiff(s.heading, F.facingFromDir(dx, dz)));
        let gear = off > Math.PI / 2 && dist < L * (off > 2.2 ? 4 : 3) ? -1 : 1;
        const reverses = (off > Math.PI / 2 ? -1 : 1) !== s.gear && s.since < 4;
        const wait = dist > L * 1.4 ? (reverses ? 1.5 : 0.5) : reverses ? 3.5 : 1.2;
        let go = (crowded && dist > 0.8) || dist > L * 2.2 || (far && s.since > wait) || (!crowdOn && o.cramped && dist > 1.5 && s.since > 0.4);
        if (busy && !crowded && dist <= L * 2.2) {
          s.look -= dt;
          const due = s.look <= 0;
          if (due) s.look = 0.3 + (s.rank % 5) * 0.04;
          const h = o.face != null ? o.face : s.heading;
          if (go && dist < L * 1.5) {
            // The mark is taken by another hull: stay put rather than drive into it.
            if (clash(s, gx, gz, h, 0) > 0.3) go = false;
          }
          if (!go && due && s.since > 1.0 && clash(s, s.x, s.z, s.heading, 0) > 0.4) {
            const p = findSpot(s, gx, gz, o, L);
            if (p) {
              s.lx = p.x;
              s.lz = p.z;
              begin(s, 1, p.gear);
              s.straight = p.straight;
              s.spot = true;
            } else s.look = 1.2;
          }
        }
        if (go) {
          s.lx = gx;
          s.lz = gz;
          // Mostly along the hull: just roll there without turning.
          const straight = side < L * (o.cramped ? 0.25 : 0.45) && along > 1.5;
          if (straight) {
            gear = dx * fwd.x + dz * fwd.z > 0 ? 1 : -1;
            s.lx = s.x + fwd.x * gear * along;
            s.lz = s.z + fwd.z * gear * along;
          }
          if (crowded) {
            // Roll straight out along the hull, away from the other vehicle.
            const c = ((s.x - o.avoid.x) * fwd.x + (s.z - o.avoid.z) * fwd.z) >= 0 ? 1 : -1;
            const reach = o.avoid.r * 1.2 - Math.min(o.avoid.r * 0.6, Math.hypot(s.x - o.avoid.x, s.z - o.avoid.z));
            s.lx = s.x + fwd.x * c * reach;
            s.lz = s.z + fwd.z * c * reach;
            gear = c;
          }
          begin(s, 1, gear);
          s.straight = crowded || straight;
          s.clearing = crowded;
        }
      }
    } else if (s.mode === 1 && travelling && !crowded && s.trip > 0.2) {
      depart();
    }

    let want = s.heading;
    let throttle = 0;
    let turn = H.turn;
    if (s.mode) {
      s.hold += dt;
      // Let the mark settle with the unit, unless that would mean turning back.
      if (s.mode === 1 && !s.clearing && !s.spot) {
        const g = F.dir(s.heading + (s.gear < 0 ? Math.PI : 0));
        const ux = gx - s.x;
        const uz = gz - s.z;
        const onward = ux * g.x + uz * g.z;
        const aside = Math.abs(uz * g.x - ux * g.z);
        if (s.straight && onward > 0 && aside < L * 0.7) {
          s.lx = s.x + g.x * onward;
          s.lz = s.z + g.z * onward;
        } else if (Math.hypot(gx - s.lx, gz - s.lz) > L * 1.5 || (!s.straight && onward > 0)) {
          s.lx = gx;
          s.lz = gz;
          s.straight = false;
        }
      }
      if (s.mode === 2 && s.gear < 0 && (raw + (o.ahead ? o.left : 0) > L * 2.5 || (tv > top * 0.6 && raw > L))) s.gear = 1;

      const th = s.heading + (s.gear < 0 ? Math.PI : 0);
      const d = F.dir(th);
      let dx;
      let dz;
      let ex;
      let ez;
      if (s.mode === 1) {
        dx = ex = s.lx - s.x;
        dz = ez = s.lz - s.z;
      } else {
        dx = ex = rawX;
        dz = ez = rawZ;
        if (detour || (travelling && drive)) {
          const e = Math.hypot(sx - s.x, sz - s.z);
          if (e > 2) {
            ex = sx - s.x;
            ez = sz - s.z;
          }
        }
      }
      const gap = Math.hypot(dx, dz);
      const reach = Math.hypot(ex, ez);
      const err = reach > 0.3 ? F.angleDiff(th, F.facingFromDir(ex, ez)) : 0;
      const off = Math.abs(err);
      const along = dx * d.x + dz * d.z;
      const limit = s.gear < 0 ? Math.max(3, top * 0.6) : top * clamp(1.25 + (gap - 4) * 0.04, 1.25, 1.6);
      const stopping = Math.min(Math.sqrt(2 * brake * 0.6 * Math.max(0, along)), Math.max(0, along) * 3 + 1);

      let speed = 0;
      let done = false;
      if (s.mode === 1) {
        done = gap < 0.6 || (along < 0.4 && (gap < L * 0.8 || s.passed || s.straight)) || s.hold > 10;
        if (s.spot && !done && off > 2.2 && s.hold > 2) done = true;
        if (off < 0.8) s.passed = true;
        speed = Math.min(stopping, Math.max(3, top * clamp(0.45 + (gap - 5) * 0.06, 0.45, 1.1)));
        if (detour && Math.hypot(sx - s.x, sz - s.z) > 1) {
          done = s.hold > 10;
          speed = Math.max(3, top * 0.8);
          want = s.heading + F.angleDiff(th, F.facingFromDir(sx - s.x, sz - s.z));
        } else if (!s.straight) {
          want = s.heading + err * clamp((gap - 1.5) / 4, 0, 1);
        }
        turn *= 0.7;
      } else if (travelling) {
        speed = drive ? clamp(top + (along - 1) * 2.5, 0, limit) : Math.min(limit, stopping);
        if (detour && drive) speed = Math.min(limit, top * 1.3);
        if (ahead && !o.loose && left < 20) speed = Math.min(speed, Math.sqrt(2 * brake * 0.6 * Math.max(0, along + left)) + 0.5);
        if (!ahead && !detour && drive) speed = Math.min(limit, Math.max(0, s.vx * d.x + s.vz * d.z) + Math.max(0, along - 0.5) * 2.5);
        // Hold course through a momentary break in the route.
        if (detour || (drive && reach > 2 && s.trip > 0.15)) want = s.heading + err;
      } else {
        done = gap < 1 || (along < 0.6 && gap < L * 1.1) || (off > 1.6 && gap < L) || (s.idle > 0.6 && off > 2.2);
        speed = Math.min(limit, stopping);
        want = s.heading + err * clamp((gap - 1.5) / 4, 0, 1);
        if (busy && !detour && gap < L * 1.1) {
          const h = o.face != null ? o.face : s.heading;
          const here = clash(s, s.x, s.z, h, 0);
          if (here < 0.2 && gap > 1 && clash(s, tx, tz, h, 0) > 0.5) {
            done = true; // the mark is taken; this spot will do
          } else if (done && here > 0.4 && gap > 1.5 && clash(s, tx, tz, h, 0) < here - 0.3) {
            // Stopping short here would leave the hulls inside one another.
            const p = findSpot(s, tx, tz, o, L);
            if (p) {
              done = false;
              s.lx = p.x;
              s.lz = p.z;
              begin(s, 1, p.gear);
              s.straight = p.straight;
              s.spot = true;
              speed = 0;
              want = s.heading;
            }
          }
        }
        if (!done && s.idle > 0.6 && !s.spot) {
          s.mode = 1;
          s.lx = gx;
          s.lz = gz;
          s.hold = 0;
          s.passed = true;
          s.straight = s.clearing = false;
        }
      }
      // Steer round a wreck in the way.
      let rounding = false;
      if (wrecks && !done) {
        const W = s.wrecks;
        const px = s.x + ex;
        const pz = s.z + ez;
        const w = wreckAcross(wrecks, s, px, pz, W.on ? 1.2 : 0.6);
        if (w) {
          W.idle = 0;
          const inside = Math.hypot(px - w.x, pz - w.z) < w.r + 0.6;
          if (inside && (s.mode === 1 || !travelling)) {
            if (Math.hypot(w.x - s.x, w.z - s.z) < w.r + 4) done = true;
          } else if (!inside || Math.hypot(tx - w.x, tz - w.z) > w.r) {
            const qx = inside ? tx : px;
            const qz = inside ? tz : pz;
            const bend = F.angleDiff(th, roundWreck(s, w, qx, qz, tx, tz, o.free));
            want = s.heading + bend;
            rounding = true;
            const pace = s.mode === 1 || !travelling ? Math.max(3, top * 0.8) : Math.max(speed, Math.min(limit, top * 0.9 + Math.max(0, gap - 3)));
            speed = pace * clamp((1.4 - Math.abs(bend)) / 0.9, 0, 1);
            if (Math.hypot(w.x - s.x, w.z - s.z) < w.r + 3 && Math.abs(bend) > 0.6) speed *= 0.3;
          }
        } else if ((W.idle += dt) > 1) W.on = null;
      }
      if (done) {
        park(s);
      } else if (rounding) {
        throttle = s.gear * speed;
        turn = H.turn * 1.2;
      } else {
        // Pivot first on sharp turns, then drive.
        const bend = Math.abs(F.angleDiff(s.heading, want));
        const a = detour ? bend : s.straight ? 0 : off;
        const align = s.mode === 2 && travelling ? clamp((1.5 - a) / 0.9, 0, 1) : clamp((1.2 - a) / 0.8, 0, 1);
        throttle = s.gear * speed * align;
        if (gap > 8) turn *= 1.4;
        if (busy && s.mode === 2 && travelling && !o.loose && !detour && s.gear > 0 && throttle > 0) {
          // Give way to hulls ahead: ease off behind them and bear gently aside. Escorts hold formation.
          const w = F.dir(want);
          let cap = Infinity;
          let bend = 0;
          let pick = null;
          const look = 5 + Math.abs(s.speed) * 1;
          for (const b of s.near) {
            const bx = b.x - s.x;
            const bz = b.z - s.z;
            const fore = bx * w.x + bz * w.z;
            if (fore <= 0 || fore > s.hl + b.hl + look) continue;
            const par = Math.abs(w.x * b.c + w.z * b.n);
            const per = Math.abs(w.x * b.n - w.z * b.c);
            const side = bz * w.x - bx * w.z;
            const room = s.hw + b.hl * per + b.hw * par;
            if (Math.abs(side) > room + 0.5) continue;
            const space = fore - (s.hl + b.hl * par + b.hw * per);
            if (space > look) continue;
            const theirs = b.speed * (w.x * b.c + w.z * b.n);
            const same = theirs > 2;
            // Of two hulls crossing, the lower rank keeps going.
            if (!(!b.mode || same || theirs < -2 || b.rank < s.rank || Math.abs(b.speed) < 1)) continue;
            const give = clamp(1 - (raw - 5) / 6, 0, 1);
            if (Math.abs(side) < room - 0.3 && s.yielded < 2) cap = Math.min(cap, Math.max(0, theirs) + Math.max(0, space - 0.5) * 2 + clamp((raw - 5) / 5, 0, 1) * limit);
            const dirn = s.bendOn === b ? s.bendSide : Math.abs(side) > 0.4 ? (side > 0 ? -1 : 1) : s.rank % 2 ? 1 : -1;
            const need = Math.max(0, room + 0.5 - dirn * -side);
            const k = Math.min(0.3, Math.atan2(need, Math.max(8, fore))) * clamp(1.3 - space / look, 0, 1) * (same ? 0.6 : 1) * give;
            if (k > Math.abs(bend)) (bend = dirn * k), (pick = b);
          }
          // Once committed to a side, do not swing straight across to the other.
          if (bend * s.bendSide < 0 && s.bendHold > 0) (bend = 0), (pick = null);
          if (pick) (s.bendOn = pick), (s.bendSide = Math.sign(bend)), (s.bendHold = 2);
          else {
            s.bendHold -= dt;
            if (Math.abs(s.bend) < 0.02) s.bendOn = null;
          }
          // Hold a correction for a moment after the way clears, then let it go slowly.
          if (!pick && s.bendHold > 0.5) bend = s.bend;
          s.bend = approach(s.bend, bend, (Math.abs(bend) > Math.abs(s.bend) ? 0.5 : 0.15) * dt);
          if (Math.abs(s.bend) > 0.01) {
            const v = F.dir(want + s.bend);
            if (drive && reach > 2 && s.trip > 0.15 && clearLine(o.free, s.x, s.z, s.x + v.x * 6, s.z + v.z * 6)) {
              want += s.bend;
              if (off < 0.7 && s.speed > 3) turn = Math.min(turn, 0.38); // unhurried, like a heavy hull
            }
          }
          if (cap < throttle) {
            s.yielded += dt;
            throttle = cap;
          } else if (s.yielded < 2) s.yielded = Math.max(0, s.yielded - dt);
          else if ((s.yielded += dt) > 4) s.yielded = 0;
        } else if (s.bend || s.yielded) {
          s.bend = approach(s.bend, 0, 1 * dt);
          if (!detour && s.gear > 0 && !s.straight) want += s.bend;
          if (!s.bend) s.bendOn = null;
          if (s.mode !== 2) s.yielded = 0;
        }
      }
    }
    if (!s.mode && o.face != null) {
      const off = Math.abs(F.angleDiff(s.heading, o.face));
      if (off > 0.2 && s.since > 0.4) s.turning = true;
      else if (off < 0.02) s.turning = false;
      if (s.turning) want = o.face;
    }

    // Swing around the player's vehicle.
    if (o.avoid && s.mode === 2 && s.gear > 0) {
      const d = F.dir(s.heading);
      const ax = o.avoid.x - s.x;
      const az = o.avoid.z - s.z;
      const along = ax * d.x + az * d.z;
      const side = az * d.x - ax * d.z;
      if (along > 0 && along < o.avoid.r + 8 && Math.abs(side) < o.avoid.r) {
        want = s.heading + (side > 0 ? -0.9 : 0.9);
        if (along < o.avoid.r) throttle = 0;
      }
    }

    // Turn with limited rate and angular acceleration.
    const diff = F.angleDiff(s.heading, want);
    const yawWant = clamp(diff * 3.2, -turn, turn);
    s.yaw = approach(s.yaw, yawWant, H.turn * 6 * dt);
    s.heading += s.yaw * dt;
    if (s.heading > Math.PI * 2 || s.heading < 0) s.heading -= Math.floor(s.heading / (Math.PI * 2)) * Math.PI * 2;

    const speeding = Math.abs(throttle) > Math.abs(s.speed) && throttle * s.speed >= 0;
    s.speed = approach(s.speed, throttle, (speeding ? accel : brake) * dt);

    // Travel only along the hull.
    const d = F.dir(s.heading);
    const nx = s.x + d.x * s.speed * dt;
    const nz = s.z + d.z * s.speed * dt;
    const wall = wrecks && s.speed !== 0 && wrecks.find((w) => {
      const now = Math.hypot(w.x - s.x, w.z - s.z);
      const next = Math.hypot(w.x - nx, w.z - nz);
      return next < w.r * 0.85 && next < now;
    });
    if (wall) {
      s.speed = 0;
      s.wrecks.held += dt;
      if (s.mode === 1 && raw < L * 1.2) park(s);
      // Held up too long: drive on through rather than be left behind.
      else if (s.wrecks.held > 1.5) (s.wrecks.seen.set(wall.id, 1)), (s.wrecks.held = 0);
    } else if (o.free && s.speed !== 0 && !o.free(nx, nz) && o.free(s.x, s.z)) {
      s.stuck += dt;
      if (s.mode === 1 && raw < L * 1.2) {
        s.speed = 0;
        park(s);
      } else if (s.stuck < 0.6) {
        s.speed = 0;
      } else {
        // Wedged at a corner the simulated unit cut; drive on through.
        s.x = nx;
        s.z = nz;
      }
    } else {
      s.x = nx;
      s.z = nz;
      if (wrecks && Math.abs(s.speed) > 1) s.wrecks.held = Math.max(0, s.wrecks.held - dt);
      if (!s.mode) s.stuck = 0;
      else if (s.speed !== 0) s.stuck = Math.max(0, s.stuck - dt * 0.5);
    }
  }

  D.FPDrive = {
    handling,
    crowd,

    create(x, z, heading) {
      const s = {};
      reset(s, x, z, heading || 0);
      return s;
    },

    reset,

    /**
     * Fill `o` with the route of a simulated unit: whether it means to drive,
     * a point ahead on its path (which irons out zigzags) and the path left.
     * `goal` is an optional map point the unit steers straight for without a path.
     */
    route(o, u, goal) {
      const F = D.FPFrame;
      let path = u.path || [];
      o.loose = !path.length && !!goal;
      if (o.loose && Math.hypot(goal.x - u.x, goal.y - u.y) > 0.3) path = [goal];
      o.travel = path.length > 0 || !!(u.order && u.order.escort);
      o.ahead = null;
      o.left = 0;
      if (!path.length) return o;
      const look = Math.max(10, (o.top || 10) * 1.1);
      let x = F.toWorldX(u.x);
      let z = F.toWorldZ(u.y);
      let len = 0;
      for (let i = 0; i < path.length; i++) {
        const wx = F.toWorldX(path[i].x);
        const wz = F.toWorldZ(path[i].y);
        const seg = Math.hypot(wx - x, wz - z);
        if (!o.ahead && len + seg >= look && seg > 0) {
          const k = (look - len) / seg;
          o.ahead = { x: x + (wx - x) * k, z: z + (wz - z) * k };
        }
        len += seg;
        x = wx;
        z = wz;
        if (len > 60 && o.ahead) break;
      }
      if (!o.ahead) o.ahead = { x, z };
      o.left = len;
      return o;
    },

    /**
     * Bring a crippled hull to rest where it is. Returns false while it is still
     * too far from the simulated position to be left there.
     */
    halt(s, dt, tx, tz) {
      if (!s.halted) {
        if (Math.hypot(tx - s.x, tz - s.z) > 8) return false;
        s.halted = true;
        park(s);
        s.trail = [];
        s.trip = 0;
      }
      s.gx = s.tx = s.lx = tx;
      s.gz = s.tz = s.lz = tz;
      s.yaw = s.vx = s.vz = 0;
      s.speed *= Math.exp(-dt * 6);
      if (Math.abs(s.speed) < 0.1) s.speed = 0;
      const d = D.FPFrame.dir(s.heading);
      s.x += d.x * s.speed * dt;
      s.z += d.z * s.speed * dt;
      return true;
    },

    /**
     * Advance the hull by dt toward the simulated position (tx, tz).
     * o: { type, top (m/s), travel (sim is driving somewhere),
     *      ahead ({x, z} point along the route, or null), left (route length beyond (tx, tz)),
     *      face (heading to settle on, or null),
     *      avoid ({x, z, r} to stay clear of, or null),
     *      wrecks ([{id, x, z, r}] solid wrecks to steer round, or null),
     *      cramped (hull overlaps another parked hull), free ((x, z) => bool, or null),
     *      crowd (from crowd(), to keep hulls out of one another; replaces cramped) }
     */
    step(s, tx, tz, dt, o) {
      if (!(dt > 0)) return s;
      s.halted = false;
      if (Math.hypot(tx - s.tx, tz - s.tz) > TELEPORT || Math.hypot(tx - s.x, tz - s.z) > LOST) {
        reset(s, tx, tz, s.heading);
        return s;
      }
      const H = handling(o.type);
      const top = Math.max(1, o.top);
      if (o.crowd) {
        fit(s, H);
        o.crowd.gather(s);
      } else if (s.near) s.near = null;
      const n = Math.ceil(dt / 0.05 - 1e-6);
      const x0 = s.tx;
      const z0 = s.tz;
      for (let i = 1; i <= n; i++) tick(s, x0 + ((tx - x0) * i) / n, z0 + ((tz - z0) * i) / n, dt / n, o, H, top);
      return s;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
