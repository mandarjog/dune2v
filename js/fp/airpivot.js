/* global Dune2 */
/**
 * How a halted tank with hull-mounted guns turns to face its target, seen from the ornithopter.
 * The guns take up what their own traverse covers. The hull comes round only when they cannot,
 * with a heavy pivot, toward what js/fp/airride.js has laid the guns on, and keeps clear of
 * neighbors, wrecks, walls and soldiers. Moving hulls are left to js/fp/airtraffic.js.
 *
 * The inset mirrors the hulls as drawn. Landing clears all state and leaves hulls and wrecks where they are.
 * Presentation only. D.AirPivot.off = true restores the older rule. If anything here throws, the module
 * steps aside until the next takeoff and D.FPDrive.step carries on.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = (a) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };

  const PIVOT = 0.5; // share of the driving turn rate used to pivot on the spot
  const BRISK = 0.65; // and when a shot is due outside every gun's arc
  const TOP = 1.15; // rad/s at most, for light hulls as well
  const RUSH = 1.9; // rad/s at most when the shot is due before the hull would be round
  const RELIEF = 0.5; // seconds between looks for a way out of a parked overlap
  const PATIENCE = 0.45; // seconds a target must stay out of reach before the hull moves
  const AGAIN = 2.5; // seconds before a turn is undone without good cause
  const REACH = 1.6; // tiles beyond range at which the hull begins to come round
  const PRESS = 0.15; // meters a pivoting corner may press into a neighbor
  const BRUSH = 0.29; // and when hemmed in with nothing bearing (D.FPDrive stops at 0.3)
  const GRAZE = 0.12; // and this far past the end of the traverse a gun still bears (D.AirRide allows 0.15)
  const SKIN = 0.25; // meters kept clear of a soldier
  const STALL = 0.5; // seconds a settling hull may stand still before it is taken as parked

  let on = false, broken = false, game = null, units = null, cur = null, clock = 0, faults = 0;
  const held = new Set(), squads = [];

  const probe = { c: 1, s: 0, l: 1, w: 1, r: 1 };

  const outside = (mounts, rel) => D.FPSteady.outside(mounts, rel);

  /** The turn that brings a bearing `rel` off the nose comfortably into the guns' reach. */
  const turnFor = (S, rel) => rel - Math.sign(rel) * S.rest;

  function create(v, s, o) {
    const mounts = v.parts.mounts, H = D.FPDrive.handling(o.type);
    const k = v.obj && v.obj.scale && v.obj.scale.x > 0.5 ? v.obj.scale.x : 1.1, z = D.Crash.size(o.type);
    return { drive: s, mounts, S: D.FPSteady.sector(mounts), rate: H.turn, l: z[0] * k + SKIN, w: z[1] * k + SKIN, was: 0, wasT: 9, men: [], menAt: -1, relief: 0.2, eased: false, ask: 0, next: null, goal: null, dir: 0, last: 0, idle: 9, want: 0, wantDir: 0, blocked: 0, cool: v.u.weapon ? v.u.weapon.cooldownLeft || 0 : 0, fired: 9, lost: 0, scan: 0, scan2: 0, wait: 0, slack: 0, long: false, give: PRESS, to: null, live: false, spared: false, stall: 0, why: null, rush: false };
  }

  const cx = (e) => (e.tileW != null ? e.tileX + e.tileW / 2 : e.x);
  const cy = (e) => (e.tileW != null ? e.tileY + e.tileH / 2 : e.y);
  const alive = (e) => !!e && !(e.hp != null && e.hp <= 0);
  const gapTo = (u, e) => Math.hypot(cx(e) - u.x, cy(e) - u.y);

  function toward(e, s) {
    if (e.id != null) {
      const ev = e.tileW != null ? null : units && units.get(e.id);
      if (ev && ev.obj && ev.obj.visible) {
        const p = ev.drive || ev.obj.position;
        return Math.atan2(p.z - s.z, p.x - s.x);
      }
    }
    const F = D.FPFrame;
    return Math.atan2(F.toWorldZ(cy(e)) - s.z, F.toWorldX(cx(e)) - s.x);
  }

  /** Bearing of what the guns are laid on (js/fp/airride.js), or null. */
  function bearing(v, s, aim, w, cool, T) {
    const r = v.airRide, e = r && r.drive === s ? r.on : null, u = v.u;
    // The next shot goes where the simulation sends it, so look there in time to come round.
    if (!(r && r.sky) && D.Combat.resolveTarget) {
      if (T.ask <= 0 || (T.next && !alive(T.next))) { T.ask = cool < 0.4 ? 0.05 : 0.15; T.next = D.Combat.resolveTarget(game, u) || null; }
      const n = T.next;
      if (alive(n) && D.Combat.inWeaponRange(w, gapTo(u, n))) {
        const b = toward(n, s);
        if (cool < 1.5 || !alive(e) || e === n || outside(T.mounts, wrap(b - s.heading)) > 0.05) return b;
      }
    }
    if (alive(e)) {
      if (r.sky) return toward(e, s);
      const gap = gapTo(u, e);
      if (aim != null && v.aimAt && v.aimAt !== e && (cool < 1.5 || gap > w.range)) return aim;
      if (gap <= w.range + REACH) return toward(e, s);
      return aim;
    }
    if (aim == null && r && r.drive === s && r.fixed != null && r.hurry > 0) return r.fixed;
    return aim;
  }

  function walls(s, o, h) {
    const c = Math.cos(h), n = Math.sin(h), l = s.box.l * 0.8, w = s.box.w * 0.8;
    let k = 0;
    if (!o.free(s.x + c * l, s.z + n * l)) k += 2;
    if (!o.free(s.x - c * l, s.z - n * l)) k += 2;
    for (let i = 0; i < 4; i++) {
      const a = i & 1 ? l : -l, b = i & 2 ? w : -w;
      if (!o.free(s.x + c * a - n * b, s.z + n * a + c * b)) k++;
    }
    return k;
  }

  const covers = (T, s, c, n, i) => {
    const dx = T.men[i] - s.x, dz = T.men[i + 1] - s.z;
    return Math.abs(dx * c + dz * n) < T.l && Math.abs(dz * c - dx * n) < T.w;
  };

  function menIn(T, s, h) {
    const c = Math.cos(h), n = Math.sin(h);
    let k = 0;
    for (let i = 0; i < T.men.length; i += 2) if (covers(T, s, c, n, i)) k++;
    return k;
  }

  /** Soldiers drawn around hull s. P.dx and P.dz hold what airberth.js, airapart.js and the stones moved them by. */
  function menNear(T, s) {
    if (T.menAt === clock) return;
    T.menAt = clock;
    const out = T.men, r = Math.hypot(T.l, T.w) + 0.5, far = r + 18;
    out.length = 0;
    for (let i = 0; i < squads.length; i++) {
      const v = squads[i], p = v.obj.position;
      if (Math.abs(p.x - s.x) > far || Math.abs(p.z - s.z) > far) continue;
      const C = v.obj.crowd, Q = C.q, S = C.fight && (!C.fight.Q || C.fight.Q === Q) ? C.fight : null;
      const cnt = C.men ? Math.min(C.men.length, Q.men.length) : Q.men.length;
      for (let k = 0; k < cnt; k++) {
        const P = Q.men[k], M = S && S.men[k];
        const x = p.x + P.ox + P.dx + (M ? M.ex + M.sx : 0), z = p.z + P.oz + P.dz + (M ? M.ez + M.sz : 0);
        if (Math.abs(x - s.x) < r && Math.abs(z - s.z) < r) out.push(x, z);
      }
    }
  }

  /** Whether the turn would sweep over a soldier who is clear of the hull now. */
  function overMen(T, s, turn, n) {
    if (!T.men.length) return false;
    const c0 = Math.cos(s.heading), n0 = Math.sin(s.heading);
    for (let i = 0; i < T.men.length; i += 2) {
      if (covers(T, s, c0, n0, i)) continue;
      for (let k = 1; k <= n; k++) {
        const h = s.heading + (turn * k) / n;
        if (covers(T, s, Math.cos(h), Math.sin(h), i)) return true;
      }
    }
    return false;
  }

  /** Whether hull s can pivot through `turn` without pressing into a neighbor, a wreck, a wall or a soldier. */
  function sweep(s, o, turn, give = PRESS, last = false, T = cur) {
    if (!s.box || !D.Crash) return true;
    const C = D.Crash, A = s.box;
    const n = Math.max(1, Math.ceil(Math.abs(turn) / 0.12));
    menNear(T, s);
    if (overMen(T, s, turn, n)) { T.why = 'men'; return false; }
    if (o.free) {
      const was = walls(s, o, s.heading);
      if (last) { if (walls(s, o, s.heading + turn) > Math.max(was + 1, 3)) { T.why = 'wall'; return false; } }
      else for (let k = 1; k <= n; k++) if (walls(s, o, s.heading + (turn * k) / n) > was) { T.why = 'wall'; return false; }
    }
    if (!o.crowd || !o.crowd.hit || !s.near || !s.near.length) return true;
    probe.l = A.l; probe.w = A.w; probe.r = A.r;
    for (let i = 0; i < s.near.length; i++) {
      const b = s.near[i];
      if (!b.box) continue;
      const dx = b.x - s.x, dz = b.z - s.z, r = A.r + b.box.r;
      if (dx * dx + dz * dz > r * r) continue;
      const was = Math.max(give, C.sink(A, s.x, s.z, b.box, b.x, b.z));
      for (let k = 1; k <= n; k++) {
        const h = s.heading + (turn * k) / n;
        probe.c = Math.cos(h); probe.s = Math.sin(h);
        if (C.sink(probe, s.x, s.z, b.box, b.x, b.z) > was + 1e-4) { T.why = b.wreck ? 'wreck' : 'hull'; return false; }
      }
    }
    return true;
  }

  /** The way round that brings bearing `rel` into reach, or 0 when hemmed in. */
  function wayTo(T, s, o, rel, bare) {
    const S = T.S, g = Math.sign(rel), turn = turnFor(S, rel);
    T.give = PRESS; T.last2 = false; T.why = null;
    if (sweep(s, o, turn)) return turn;
    if (!bare) return 0;
    // Only as far as the guns need.
    const least = rel - g * Math.max(S.rest, S.cover - 0.08);
    if (Math.abs(least) > 0.08 && sweep(s, o, least)) return least;
    const other = rel - g * Math.PI * 2, back = other + g * Math.max(S.rest, S.cover - 0.15);
    // A target well astern can be met by coming round the other way.
    if (Math.abs(rel) > 1.9 && sweep(s, o, back)) return back;
    // Hemmed in: the edge of the traverse will do, and the corner may brush as close as the follower allows.
    T.give = BRUSH;
    const graze = rel - g * (S.cover + GRAZE), round = other + g * (S.cover + GRAZE);
    if (Math.abs(graze) > 0.05 && sweep(s, o, graze, BRUSH)) return graze;
    if (Math.abs(rel) > 1.2 && sweep(s, o, round, BRUSH)) return round;
    T.last2 = true;
    if (Math.abs(graze) > 0.05 && sweep(s, o, graze, BRUSH, true)) return graze;
    if (Math.abs(rel) > 1.2 && sweep(s, o, round, BRUSH, true)) return round;
    // As far round as there is room, on whichever side leaves less outside the guns.
    let best = 0, off = outside(T.mounts, rel) - 0.1;
    for (let i = -1; i <= 1; i += 2) {
      const most = Math.abs(i === g ? graze : round);
      for (let a = 0.1; a <= most + 0.05; a += 0.1) {
        if (!sweep(s, o, i * a, BRUSH, true)) break;
        const k = outside(T.mounts, wrap(rel - i * a));
        if (k < off) { off = k; best = i * a; }
      }
    }
    return best;
  }

  /** How badly hull s would stand at heading h. */
  function strain(T, s, o, h) {
    let k = menIn(T, s, h) * 1.2;
    if (o.free) k += walls(s, o, h) * 0.4;
    if (s.near) {
      probe.l = s.box.l * 1.05; probe.w = s.box.w * 1.05; probe.r = s.box.r * 1.05;
      probe.c = Math.cos(h); probe.s = Math.sin(h);
      for (let i = 0; i < s.near.length; i++) {
        const b = s.near[i];
        if (!b.box || Math.abs(b.x - s.x) > 12 || Math.abs(b.z - s.z) > 12) continue;
        const d = D.Crash.sink(probe, s.x, s.z, b.box, b.x, b.z);
        if (d > 0.1) k += (d + (d > 1 ? 1 : 0)) * (b.wreck ? 3 : 2);
      }
    }
    return k;
  }

  function sunk(s) {
    if (!s.near || !s.box) return false;
    for (let i = 0; i < s.near.length; i++) { const b = s.near[i]; if (b.box && Math.abs(b.x - s.x) < 12 && Math.abs(b.z - s.z) < 12 && D.Crash.sink(s.box, s.x, s.z, b.box, b.x, b.z) > 1) return true; }
    return false;
  }

  /** A short turn that eases a hull left standing over a neighbor, a wall or soldiers, keeping its target in reach. */
  function relieve(T, s, o, to) {
    if (!s.box || !D.Crash) return 0;
    menNear(T, s);
    if (!T.men.length && !(s.near && s.near.length) && !(o.free && walls(s, o, s.heading))) return 0;
    const was = strain(T, s, o, s.heading);
    if (was < 0.3) return 0;
    if (o.crowd && o.crowd.gather) o.crowd.gather(s);
    const out = to != null ? Math.max(0.05, outside(T.mounts, wrap(to - s.heading))) + (was > 2.5 ? 0.15 : 0) : 9;
    let best = 0, least = was - 0.25;
    for (let g = -1; g <= 1; g += 2) for (let i = 1; i <= (was > 2.5 ? 12 : 8); i++) {
      const turn = g * i * 0.12, h = s.heading + turn;
      if (!sweep(s, o, turn, BRUSH, true)) break;
      if (to != null && outside(T.mounts, wrap(to - h)) > out) continue;
      const k = strain(T, s, o, h) + Math.abs(turn) * 0.3;
      if (k < least) { least = k; best = turn; }
    }
    return best;
  }

  function halt(T) {
    if (T.goal != null) (T.last = T.dir), (T.idle = 0);
    T.goal = null; T.dir = 0; T.want = 0; T.eased = false; T.rush = false;
  }

  /** Decide where the hull should point and return the yaw rate for this frame. */
  function pivot(T, v, s, o, to, dt) {
    const u = v.u, S = T.S;
    const cool = u.weapon ? u.weapon.cooldownLeft || 0 : 0;
    T.fired = cool > T.cool + 0.3 ? 0 : T.fired + dt;
    T.cool = cool;
    T.idle += dt;
    T.wasT += dt;
    if (T.blocked > 0) T.blocked -= dt;
    cur = T;

    const most = Math.min(TOP, T.rate * PIVOT), push = Math.min(3.4, T.rate * 1.8);
    let rate = most;
    T.relief -= dt;
    if (T.relief <= 0 && T.goal == null && s.since > 0.2 && Math.abs(s.speed) < 0.3) {
      T.relief = RELIEF + ((u.id || 0) % 5) * 0.05;
      const turn = to != null && outside(T.mounts, wrap(to - s.heading)) > 0.05 && !(T.blocked > 0) && !sunk(s) ? 0 : relieve(T, s, o, to);
      if (turn) (T.goal = s.heading + turn), (T.dir = Math.sign(turn)), (T.wait = 0), (T.slack = 0), (T.scan = 0.15), (T.long = false), (T.scan2 = 1), (T.give = BRUSH), (T.last2 = true), (T.eased = true), (T.spared = true);
    }
    if (to != null) {
      T.lost = 0;
      const rel = wrap(to - s.heading), off = Math.abs(rel);
      const out = outside(T.mounts, rel), bare = out > 0.05;
      const soon = cool < 1.5 || T.fired < 0.6;
      const late = out / most + 0.4 > cool && out > 0.12;
      const urgent = bare && (soon || late);
      if (urgent) rate = out > 0.2 && cool < 1 ? Math.min(1.7, T.rate * 0.9) : Math.min(TOP, T.rate * BRISK);
      if (bare && late && out > 0.15) { rate = Math.min(RUSH, T.rate); T.rush = true; }
      else if (T.rush && out > 0.05) rate = Math.min(RUSH, T.rate);
      else T.rush = false;
      if (T.eased && T.goal != null) { if (bare && urgent && outside(T.mounts, wrap(to - T.goal)) > 0.05) halt(T); }
      else if (T.goal != null) {
        // Carry the turn on after a target that moves away; never swing straight back.
        const left = wrap(to - T.goal);
        if (Math.abs(left) > Math.max(S.keep, T.slack) || (urgent && outside(T.mounts, left) > 0.05 && bare && (T.scan2 <= 0))) {
          const next = wrap(turnFor(S, rel));
          if (next * T.dir > 0 && !T.long && Math.abs(next) > Math.abs(wrap(T.goal - s.heading)) + 0.05) {
            if ((T.scan2 -= dt) <= 0) {
              T.scan2 = 0.15;
              if (o.crowd && o.crowd.gather) o.crowd.gather(s);
              const turn = wayTo(T, s, o, rel, bare);
              if (turn * T.dir > 0 && Math.abs(turn) > Math.abs(wrap(T.goal - s.heading))) (T.goal = s.heading + turn), (T.slack = Math.abs(wrap(rel - turn)) + 0.1), (T.long = Math.abs(turn) > 3);
              else { T.give = BRUSH; T.last2 = true; }
            }
          } else if (next * T.dir <= 0 || T.long) {
            if ((T.wait += dt) > (outside(T.mounts, left) > 0.05 && bare ? (urgent ? 0 : 0.3) : 0.8)) halt(T);
          } else T.scan2 = 0.15;
        } else { T.wait = 0; if (T.scan2 > 0) T.scan2 -= dt; }
      }
      if (T.goal == null) {
        if (off > S.keep && s.since > (urgent ? 0 : 0.4) && !(T.blocked > 0) && Math.abs(s.speed) < 0.3) {
          const dir = Math.sign(rel);
          if (dir !== T.wantDir) (T.wantDir = dir), (T.want = 0);
          T.want += dt;
          let need = urgent ? 0 : bare ? PATIENCE : soon ? PATIENCE * 2 : PATIENCE * 4;
          if (dir === -T.last && T.idle < AGAIN) need = Math.max(need, urgent ? (late || (cool < 1 && out > 0.12) ? 0 : 0.25) : AGAIN - T.idle + T.want);
          else if (dir === -T.was && T.wasT < AGAIN && !urgent) need = Math.max(need, bare ? 0.6 : AGAIN - T.wasT);
          if (T.want >= need && (bare || !T.spared)) {
            if (o.crowd && o.crowd.gather) o.crowd.gather(s);
            const turn = wayTo(T, s, o, rel, bare);
            T.spared = false;
            if (turn) (T.goal = s.heading + turn), (T.dir = Math.sign(turn)), (T.wait = 0), (T.slack = Math.abs(wrap(rel - turn)) + 0.1), (T.scan = 0.15), (T.long = Math.abs(turn) > 3), (T.scan2 = 0.15);
            else T.blocked = 0.25;
            T.want = 0;
          }
        } else T.want = Math.max(0, T.want - dt * 2);
      }
    } else if (T.goal != null && !T.eased && (T.lost += dt) > 0.8) halt(T);
    else T.want = Math.max(0, T.want - dt * 2);

    let want = 0, left = 0;
    if (T.goal != null) {
      left = wrap(T.goal - s.heading) * T.dir;
      if (T.long) { if (left < 0) left += Math.PI * 2; else if (left < 2.5) T.long = false; }
      if (left < 0.01) halt(T);
      else {
        // Someone may have pulled in alongside or walked up.
        if ((T.scan -= dt) <= 0) {
          T.scan = 0.15;
          if (o.crowd && o.crowd.gather) o.crowd.gather(s);
          if (!sweep(s, o, T.dir * Math.min(left, 0.25), T.give, T.last2)) (halt(T), (T.blocked = 0.2));
        }
        if (T.goal != null) want = T.dir * Math.min(rate, Math.sqrt((T.rush ? 4 : 1.6) * push * left), left * (T.rush ? 6 : 4) + 0.05);
      }
    }
    const step = push * dt * (want !== 0 && rate > most && Math.abs(want) > Math.abs(s.yaw) ? (T.rush ? 3.5 : 2.5) : want === 0 || Math.abs(want) < Math.abs(s.yaw) || rate > most ? 2 : 1);
    // Yaw left over from driving is brought down at once.
    let yaw = clamp(s.yaw, -RUSH, RUSH);
    yaw += clamp(want - yaw, -step, step);
    if (T.goal != null && yaw * T.dir > 0 && Math.abs(yaw * dt) > left) yaw = (T.dir * left) / dt;
    if (T.goal == null && Math.abs(yaw) < 0.01) yaw = 0;
    if (yaw !== 0 && !sweep(s, o, yaw * dt * 2, BRUSH, true)) {
      halt(T); T.blocked = 0.2;
      yaw = T.why !== 'men' && sweep(s, o, yaw * 0.5 * dt, 0.3, true) ? yaw * 0.5 : 0;
    }
    cur = null;
    return yaw;
  }

  const rolling = (s) => !!(s.transit || s.airHide || s.airAside > 0 || s.airJoin > 0);

  function gone(v) {
    if (!v) return;
    delete v.airPivot;
    held.delete(v);
    if (v.driveOpts && 'pivot' in v.driveOpts) v.driveOpts.pivot = null;
  }

  function clear() {
    for (const v of held) gone(v);
    held.clear();
    squads.length = 0;
    cur = null; clock = 0;
    game = units = null;
  }

  function fail(err) {
    faults++;
    broken = true;
    clear();
    if (typeof console !== 'undefined' && console.warn) console.warn('AirPivot off:', err && err.message);
  }

  /** The yaw rate for this frame, or null to leave the hull to D.FPDrive. */
  function plan(u, s, dt, o) {
    const v = units.get(u.id);
    const parts = v && v.parts, def = v && D.config.units[u.type], w = def && def.weapon;
    if (!w || v.drive !== s || !parts || !parts.fixed || !parts.mounts || !parts.mounts.length || !D.FPSteady || rolling(s) || v.airRoll || D.Combat.isImmobile(u)) return null;
    let T = v.airPivot;
    if (!T || T.drive !== s || T.mounts !== parts.mounts) { T = v.airPivot = create(v, s, o); held.add(v); }
    const face = o.face, cool = u.weapon ? u.weapon.cooldownLeft || 0 : 0;
    if (s.mode) {
      // A settling hull that has stood still would otherwise wait up to 10 s without turning.
      if (s.mode === 1 && !o.travel && !(s.out > 0) && !(s.squeeze > 0) && Math.abs(s.speed) < 0.1 && Math.abs(s.yaw) < 0.1) T.stall += dt;
      else T.stall = 0;
      if (T.stall > STALL && face != null && outside(T.mounts, wrap(face - s.heading)) > 0.05) {
        s.mode = 0; s.bend = s.yielded = 0; s.since = 0.4; s.way = s.by = null; s.jam = 0; s.spot = false;
        T.stall = 0; T.blocked = 0;
      } else {
        if (T.goal != null) halt(T);
        T.want = 0; T.live = false; T.spared = false; T.ask = 0; T.to = null; T.blocked = 0;
        if (Math.abs(s.yaw) > 0.3) { T.was = Math.sign(s.yaw); T.wasT = 0; }
        else T.wasT += dt;
        T.cool = cool;
        return null;
      }
    }
    const follow = u.order && u.order.type === 'follow' && face === u.facing;
    T.ask -= dt;
    const to = (T.to = bearing(v, s, follow ? null : face, w, cool, T));
    // Falling in behind a leader, with nothing to shoot at, stays as it was.
    if (follow && to == null && T.goal == null) { T.live = false; return null; }
    let yaw = pivot(T, v, s, o, to, Math.min(dt, 0.25));
    if (dt > 0.25) yaw *= 0.25 / dt;
    if (!Number.isFinite(yaw)) throw new Error('bad yaw');
    T.live = face != null || yaw !== 0;
    return yaw;
  }

  const api = (D.AirPivot = {
    off: false,

    enter() { clear(); on = true; broken = false; faults = 0; },
    leave() { clear(); on = false; broken = false; faults = 0; },
    gone,
    stats: () => ({ on, broken, faults, held: held.size, squads: squads.length, refs: (game ? 1 : 0) + (units ? 1 : 0) + (cur ? 1 : 0) }),

    /** Before any hull moves. */
    frame(g, views) {
      if (!on || broken) return;
      try {
        if (api.off) { if (held.size || squads.length || units) clear(); return; }
        if (game && game !== g) clear();
        game = g; units = views;
        clock++;
        squads.length = 0;
        for (const v of views.values()) {
          const C = v.obj && v.obj.crowd;
          if (C && C.q && C.q.men && v.obj.visible && v.info && v.info.infantry) squads.push(v);
        }
        if (clock % 30 === 0) for (const v of held) if (views.get(v.u.id) !== v) gone(v);
      } catch (err) { fail(err); }
    },

    /** In place of D.FPDrive.step. */
    step(u, s, x, z, dt, o) {
      if (!on || broken || api.off || !units || !(dt > 0)) return D.FPDrive.step(s, x, z, dt, o);
      let yaw = null;
      try { yaw = plan(u, s, dt, o); } catch (err) { fail(err); yaw = null; o.pivot = null; }
      const v = units && units.get(u.id), T = v && v.airPivot;
      if (yaw == null) {
        const moved = s.mode, h0 = s.heading;
        D.FPDrive.step(s, x, z, dt, o);
        // The frame a hull pulls up, D.FPDrive still carries the yaw of its drive.
        if (T && moved && !s.mode && Math.abs(s.yaw) > RUSH) {
          try {
            if (rolling(s) || v.airRoll) return s;
            const y = Math.sign(s.yaw) * RUSH;
            s.heading = h0 + y * dt; s.yaw = y;
            if (s.box && D.Crash) D.Crash.face(s.box, s.heading);
          } catch (err) { fail(err); o.pivot = null; }
        }
        return s;
      }
      const h0 = s.heading;
      const face = o.face;
      // D.FPDrive looks for room to park along the heading the hull will hold.
      if (face != null) o.face = T.goal != null ? T.goal : h0;
      o.pivot = yaw;
      s.turning = false;
      try { D.FPDrive.step(s, x, z, dt, o); } finally { o.pivot = null; o.face = face; }
      if (s.mode) halt(T);
      else if (yaw !== 0 && s.yaw === 0 && s.heading === h0 && !(s.jolt > 0)) (halt(T), (T.blocked = 0.25));
      return s;
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
