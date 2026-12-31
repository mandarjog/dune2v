/* global Dune2 */
/**
 * How a halted, computer-driven tank with hull-mounted guns turns to face its
 * target in the tank view. The guns take up what their own traverse covers; the
 * hull comes round only when they cannot, only as far as it must, and with the
 * unhurried pivot of a heavy tracked vehicle. Presentation only: it stands in
 * for D.FPDrive.step and leaves moving hulls to it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = (a) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };

  const WIDEST = 1.2; // farthest off the nose a hull lets its target lie
  const MARGIN = 0.14; // kept in hand inside the end of a gun's traverse
  const PIVOT = 0.55; // share of the driving turn rate used to pivot on the spot
  const BRISK = 0.8; // and when a shot is due outside every gun's arc
  const PATIENCE = 0.45; // seconds a target must stay out of reach before the hull moves
  const AGAIN = 2.5; // seconds before a turn is undone without good cause
  const REACH = 0.6; // tiles beyond range at which the hull begins to come round
  const PRESS = 0.2; // meters a pivoting corner may press into a neighbor
  const BRUSH = 0.28; // and when hemmed in with nothing bearing (D.FPDrive stops at 0.3)
  const GRAZE = 0.03; // and this far past the end of the traverse a gun still bears (D.FPWW1.aim allows 0.15)

  const probe = { c: 1, s: 0, l: 1, w: 1, r: 1 };

  /** How far outside the arcs of `mounts` a bearing `rel` off the nose lies. Mount yaw runs against map facing. */
  function outside(mounts, rel) {
    let least = Infinity;
    for (let i = 0; i < mounts.length; i++) {
      const arc = mounts[i].arc;
      if (!arc) return 0;
      const off = Math.abs(wrap(rel + arc[0])) - arc[1];
      if (off < least) least = off;
    }
    return Math.max(0, least);
  }

  /** The sector ahead of the nose that the guns cover without a break. */
  function sector(mounts) {
    const edge = (side) => {
      let a = 0;
      while (a < 3 && outside(mounts, side * (a + 0.02)) <= 0) a += 0.02;
      return a;
    };
    const cover = Math.min(edge(1), edge(-1));
    const keep = Math.max(0.2, Math.min(WIDEST, cover - MARGIN));
    // A bow gun is brought nearly square on; sponsons are content with the target off the bow.
    const rest = keep * (cover > 1.2 ? 0.55 : 0.4);
    return { cover, keep, rest, bow: cover <= 1.2 };
  }

  /** The turn that brings a bearing `rel` off the nose comfortably into the guns' reach. */
  const turnFor = (S, rel) => rel - Math.sign(rel) * S.rest;

  function create(v, s, o) {
    const mounts = v.parts.mounts, H = D.FPDrive.handling(o.type);
    return { drive: s, mounts, S: sector(mounts), rate: H.turn, goal: null, dir: 0, last: 0, idle: 9, want: 0, wantDir: 0, blocked: 0, cool: v.u.weapon ? v.u.weapon.cooldownLeft || 0 : 0, fired: 9, lost: 0, scan: 0, scan2: 0, wait: 0, slack: 0, long: false, give: PRESS };
  }

  const centerOf = (e) => (e.tileW != null ? D.Entities.buildingCenter(e) : e);

  /** Bearing of what the guns are laid on, or null. */
  function bearing(v, s, aim, viewOf, w) {
    const g = v.track, e = g && g.drive === s ? g.on : null, u = v.u;
    if (e && !(e.hp != null && e.hp <= 0)) {
      const c = centerOf(e);
      if (Math.hypot(c.x - u.x, c.y - u.y) <= w.range + REACH) {
        const ev = e.id != null && viewOf ? viewOf(e.id) : null;
        if (ev && ev.obj && ev.obj.visible) return Math.atan2(ev.obj.position.z - s.z, ev.obj.position.x - s.x);
        const F = D.FPFrame;
        return Math.atan2(F.toWorldZ(c.y) - s.z, F.toWorldX(c.x) - s.x);
      }
    }
    return aim;
  }

  /** Whether hull s can pivot through `turn` without pressing into a neighbor. */
  function sweep(s, o, turn, give = PRESS) {
    if (!o.crowd || !o.crowd.hit || !s.box || !s.near || !s.near.length || !D.Crash) return true;
    const C = D.Crash, A = s.box;
    probe.l = A.l; probe.w = A.w; probe.r = A.r;
    const n = Math.max(1, Math.ceil(Math.abs(turn) / 0.15));
    for (let i = 0; i < s.near.length; i++) {
      const b = s.near[i];
      if (!b.box) continue;
      const dx = b.x - s.x, dz = b.z - s.z, r = A.r + b.box.r;
      if (dx * dx + dz * dz > r * r) continue;
      const was = Math.max(give, C.sink(A, s.x, s.z, b.box, b.x, b.z));
      for (let k = 1; k <= n; k++) {
        const h = s.heading + (turn * k) / n;
        probe.c = Math.cos(h); probe.s = Math.sin(h);
        if (C.sink(probe, s.x, s.z, b.box, b.x, b.z) > was + 1e-4) return false;
      }
    }
    return true;
  }

  /** The way round that brings bearing `rel` into reach, or 0 when hemmed in. */
  function wayTo(T, s, o, rel, bare) {
    const S = T.S, turn = turnFor(S, rel);
    if (sweep(s, o, turn)) return turn;
    if (!bare) return 0;
    // Only as far as the guns need.
    const least = rel - Math.sign(rel) * Math.max(S.rest, S.cover - 0.08);
    if (Math.abs(least) > 0.15 && sweep(s, o, least)) return least;
    // A target well astern can be met by coming round the other way.
    if (Math.abs(rel) > 1.9) {
      const other = (rel > 0 ? rel - Math.PI * 2 : rel + Math.PI * 2);
      const back = other - Math.sign(other) * Math.max(S.rest, S.cover - 0.15);
      if (sweep(s, o, back)) return back;
    }
    // Hemmed in: the edge of the traverse will do, and the corner may brush as close as the follower allows.
    const graze = rel - Math.sign(rel) * (S.cover + GRAZE);
    if (Math.abs(graze) > 0.08 && sweep(s, o, graze, BRUSH)) return graze;
    return 0;
  }

  function halt(T) {
    if (T.goal != null) (T.last = T.dir), (T.idle = 0);
    T.goal = null; T.dir = 0; T.want = 0;
  }

  /** Decide where the hull should point and return the yaw rate for this frame. */
  function pivot(T, v, s, o, aim, dt, viewOf, w) {
    const u = v.u, S = T.S;
    const cool = u.weapon ? u.weapon.cooldownLeft || 0 : 0;
    T.fired = cool > T.cool + 0.3 ? 0 : T.fired + dt;
    T.cool = cool;
    T.idle += dt;
    if (T.blocked > 0) T.blocked -= dt;

    const to = bearing(v, s, aim, viewOf, w);
    const most = T.rate * PIVOT, push = T.rate * 1.6;
    let rate = most;
    if (to != null) {
      T.lost = 0;
      const rel = wrap(to - s.heading), off = Math.abs(rel);
      const bare = outside(T.mounts, rel) > 0.05;
      const soon = cool < 1.5 || T.fired < 0.6;
      const urgent = bare && soon;
      if (urgent) rate = T.rate * BRISK;
      if (T.goal != null) {
        // Carry the turn on after a target that moves away; never swing straight back.
        const left = wrap(to - T.goal);
        if (Math.abs(left) > Math.max(S.keep, T.slack)) {
          const next = wrap(turnFor(S, rel));
          if (next * T.dir > 0 && !T.long) {
            if ((T.scan2 -= dt) <= 0) { T.scan2 = 0.2; if (sweep(s, o, next)) (T.goal = s.heading + next), (T.slack = 0); }
          } else if ((T.wait += dt) > (outside(T.mounts, left) > 0.05 && bare ? (urgent ? 0.2 : 0.3) : 0.8)) halt(T);
        } else T.wait = 0;
      } else if (off > S.keep && s.since > (urgent ? 0.05 : 0.4) && !(T.blocked > 0)) {
        const dir = Math.sign(rel);
        if (dir !== T.wantDir) (T.wantDir = dir), (T.want = 0);
        T.want += dt;
        let need = urgent ? 0.08 : bare ? PATIENCE : soon ? PATIENCE * 1.5 : PATIENCE * 3;
        if (dir === -T.last && T.idle < AGAIN) need = Math.max(need, urgent ? 0.4 : AGAIN - T.idle + T.want);
        if (T.want >= need) {
          const turn = wayTo(T, s, o, rel, bare);
          if (turn) (T.goal = s.heading + turn), (T.dir = Math.sign(turn)), (T.wait = 0), (T.slack = Math.abs(wrap(rel - turn)) + 0.1), (T.scan = 0.2), (T.long = Math.abs(turn) > 3), (T.scan2 = 0), (T.give = sweep(s, o, turn) ? PRESS : BRUSH);
          else T.blocked = S.bow ? 0.6 : 1;
          T.want = 0;
        }
      } else T.want = Math.max(0, T.want - dt * 2);
    } else if (T.goal != null && (T.lost += dt) > 0.8) halt(T);
    else T.want = Math.max(0, T.want - dt * 2);

    let want = 0, left = 0;
    if (T.goal != null) {
      left = wrap(T.goal - s.heading) * T.dir;
      if (T.long) { if (left < 0) left += Math.PI * 2; else if (left < 2.5) T.long = false; }
      if (left < 0.01) halt(T);
      else {
        // Someone may have pulled in alongside.
        if ((T.scan -= dt) <= 0) {
          T.scan = 0.2;
          if (!sweep(s, o, T.dir * Math.min(left, 0.25), T.give)) (halt(T), (T.blocked = 1.5));
        }
        if (T.goal != null) want = T.dir * Math.min(rate, Math.sqrt(1.6 * push * left), left * 4 + 0.05);
      }
    }
    const step = push * dt * (want !== 0 && rate > most && Math.abs(want) > Math.abs(s.yaw) ? 1.8 : want === 0 || Math.abs(want) < Math.abs(s.yaw) || rate > most ? 1.6 : 1);
    let yaw = s.yaw + clamp(want - s.yaw, -step, step);
    if (T.goal != null && yaw * T.dir > 0 && Math.abs(yaw * dt) > left) yaw = (T.dir * left) / dt;
    return yaw;
  }

  D.FPSteady = {
    sector,
    outside,

    /**
     * Advance hull s in place of D.FPDrive.step. `aim` is the bearing of the
     * target in range or null; o.face holds what the follower would turn to.
     */
    step(game, v, s, x, z, dt, o, aim, viewOf) {
      const parts = v.parts, def = v.u && D.config.units[v.u.type], w = def && def.weapon;
      if (!w || !parts || !parts.fixed || !parts.mounts || !parts.mounts.length || !(dt > 0) || s.transit || (game && (game.multiplayer || game.replay || game.spectator || game._serverSim)) || (D.Combat && D.Combat.isImmobile(v.u))) {
        o.pivot = null;
        return D.FPDrive.step(s, x, z, dt, o);
      }
      let T = v.steady;
      if (!T || T.drive !== s || T.mounts !== parts.mounts) T = v.steady = create(v, s, o);
      const face = o.face;
      if (s.mode) {
        if (T.goal != null) halt(T);
        T.want = 0;
        T.cool = v.u.weapon ? v.u.weapon.cooldownLeft || 0 : 0;
        o.pivot = null;
        return D.FPDrive.step(s, x, z, dt, o);
      }
      // Falling in behind a leader, with nothing to shoot at, stays as it was.
      if (aim == null && face != null && T.goal == null && bearing(v, s, aim, viewOf, w) == null) {
        o.pivot = null;
        return D.FPDrive.step(s, x, z, dt, o);
      }
      const h0 = s.heading;
      // A route that has not yet set the hull moving must not hand it back to the follower's quick turn.
      if (o.travel && !o.loose && o.ahead && T.goal == null) T.want = Math.max(0, T.want - dt);
      let yaw = pivot(T, v, s, o, aim, Math.min(dt, 0.25), viewOf, w);
      if (dt > 0.25) yaw *= 0.25 / dt;
      o.pivot = yaw;
      o.face = T.goal;
      s.turning = false;
      D.FPDrive.step(s, x, z, dt, o);
      o.pivot = null;
      o.face = face;
      if (s.mode) halt(T);
      else if (yaw !== 0 && s.yaw === 0 && s.heading === h0 && !(s.jolt > 0)) (halt(T), (T.blocked = 1));
      return s;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
