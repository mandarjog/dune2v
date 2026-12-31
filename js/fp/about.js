/* global Dune2 */
/**
 * How soldiers turn, seen from the tank.
 *
 * A man gathers speed into a turn and eases out of it. A change of direction that lasts
 * only a moment is let pass. Halted, he steps round one foot at a time. On the move he
 * faces the way he goes, and holds back while he is still turned away from it.
 *
 * Only his facing and his pace along the way already chosen change here. Men escaping an
 * oncoming hull still turn quickly, and men thrown by a blast are left to D.FPShock.
 * Presentation only, and only where hulls are known.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TOP_RUN = 6.3, TOP_HALT = 5.8, TOP_AIM = 6.4, TOP_FLEE = 12; // rad/s
  const ACC = 55, ACC_HALT = 45, ACC_RUN = 90, ACC_FLEE = 250; // rad/s2
  const JUMP = 0.6; // radians: a wider change of direction has to last
  const FLICK = 0.14, FLICK_HALT = 0.18, FLICK_COVER = 0.05; // seconds it has to last
  const TWIST = 0.6; // radians a planted foot is left behind at most

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const TAU = Math.PI * 2;
  const wrap = (a) => (a > Math.PI || a < -Math.PI ? a - TAU * Math.round(a / TAU) : a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const yawOf = (x, z) => Math.atan2(-x, -z);
  const live = () => api.on && !!D.FPIdle && !!D.FPIdle.hulls && !D.FPIdle.held;
  const stats = { ignored: 0, escapes: 0, steps: 0 };
  let hulls = [], kit = null, V = null;

  function of(m, q) {
    let A = m.about;
    if (!A) A = m.about = { on: false, goal: 0, cand: 0, wait: 0, raw: 0, side: 0, flee: 0, x: 0, z: 0, vx: 0, vz: 0, sp: 0, held: 0, owed: 0, ran: false, last: 0, short: false, feet: [0, 0], swing: -1, t: 0, from: 0, to: 0, len: 0.2, w: 0, lost: false, near: false, carried: false, aside: false };
    if (!A.on) {
      A.on = true;
      A.goal = A.cand = A.last = q.yaw + m.yaw;
      A.raw = m.tyaw; A.wait = A.side = A.flee = A.vx = A.vz = A.sp = A.held = A.owed = A.w = 0;
      A.x = q.px + m.x * q.c + m.z * q.sn; A.z = q.pz - m.x * q.sn + m.z * q.c;
      A.ran = A.short = A.lost = A.near = A.carried = A.aside = false; A.feet[0] = A.feet[1] = 0; A.swing = -1;
    }
    return A;
  }

  /** Something else has turned him. */
  function lost(m) { if (m.about) { m.about.lost = true; m.about.raw = undefined; } }

  function reset(m) { if (m && m.about) { m.about.on = false; m.about.raw = undefined; } }

  /** Whether a hull is coming at him or has him under it. */
  let close = false; // a hull on the move is near
  function pressed(g) {
    close = false;
    if (g.lane) return true;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i], dx = g.x - h.x, dz = g.z - h.z;
      if (dx > 14 || dx < -14 || dz > 14 || dz < -14) continue;
      const a = dx * h.c + dz * h.n, b = Math.abs(dz * h.c - dx * h.n), v = Math.abs(h.v);
      if (Math.abs(a) < h.l && b < h.w) return true;
      if (v < 1) continue;
      const ahead = a * (h.v < 0 ? -1 : 1) - h.l;
      if (b < h.w + 2.5 && ahead > -h.l * 2 && ahead < 3 + v) close = true;
      if (v > 2 && b < h.w + 0.6 && ahead > -h.l && ahead < 1 + Math.min(v, 10) * 0.6) return true;
    }
    return false;
  }

  function squad(H, k) { hulls = H; kit = k; }

  function escaping(m, g, dt) {
    const q = m.ss[0].squadIdle, A = of(m, q);
    if (pressed(g)) { if (A.flee <= 0) stats.escapes++; A.flee = 0.3; }
    else if (A.flee > 0) A.flee -= dt;
    A.aside = close;
    return A.flee > 0;
  }

  // ---------- pace along the way ----------

  /** Top speed of a man dodging from a halt. `was` is what he had before. */
  function dodgePace(m, g, v, top, was, miss, left) {
    if (!live()) return was;
    if (escaping(m, g, 0)) return was;
    const A = m.about;
    if (A.aside || g.cut) return was;
    if (left < 0.9 && g.sp < 1.6 && (A.ran ? A.short : miss > 0.7)) return Math.min(v, 1.0);
    if (miss < 0.5 || left > 5 || A.held > 0.45) return miss > 0.5 ? was : Math.max(was, Math.min(top, v));
    const cap = Math.max(0.7, Math.min(v, top) * (1 - 0.9 * ease((miss - 0.5) / 0.6)));
    return Math.min(was, cap);
  }

  /** Speed on the way to or from cover, and the way he faces. */
  function coverPace(m, q, g, C, v, left, ux, uz, dt) {
    const A = of(m, q), yaw = q.yaw + m.yaw;
    const sp = hyp(g.vx, g.vz), way = yawOf(ux, uz);
    const miss = Math.abs(wrap(way - yaw));
    if (!A.ran || !g.go) A.short = C.on && !C.via && left < 1.3;
    if (!g.go) A.owed = 0;
    if (A.short) return Math.min(v, 1.05);
    let out = v;
    if (left > 0.3 && miss > 0.45 && A.held < 0.55 && C.stuck < 3) {
      const cap = Math.max(0.6, v * (1 - 0.88 * ease((miss - 0.45) / 0.6)));
      A.owed = Math.min(1.2, A.owed + (v - cap) * dt);
      out = cap;
    } else if (A.owed > 0 && left > 1 && miss < 0.35 && sp > 1) {
      // Make up what the turn cost.
      const more = Math.min(1.2, A.owed * 2.5);
      A.owed = Math.max(0, A.owed - more * dt);
      out += more;
    }
    return out;
  }

  /** Facing on the way to or from cover, in the squad's frame. */
  function coverFace(m, q, g, C, ux, uz, left) {
    const A = of(m, q), sp = hyp(g.vx, g.vz), way = yawOf(ux, uz);
    let a = sp > 1 && left > 0.25 ? yawOf(g.vx / sp + ux * 0.5, g.vz / sp + uz * 0.5) : way;
    if (C.on && !C.via) {
      const enemy = q.yaw + yawOf(C.ax - m.x, C.az - m.z);
      if (A.short) a = enemy;
      else if (left < 1.1 && C.o && C.o.fit) {
        // Come round to the enemy over the last strides, as far as the stride allows.
        const room = 0.8 * ease((1.1 - left) / 0.5) + 0.2 * ease((0.5 - left) / 0.3);
        a += clamp(wrap(enemy - a), -room, room);
      }
    }
    return wrap(a - q.yaw);
  }

  // ---------- which way to face ----------

  const due = (m, q) => !!m.readyUp || (!m.i && q.due > 0 && q.due < 0.6) || !!(q.trig && q.trig.shot);

  /** The way man m is to face, in the squad's frame. */
  function face(m, q, g, moving, raw, dt) {
    if (!live()) { reset(m); return raw; }
    const A = of(m, q), C = m.cover;
    const x = q.px + m.x * q.c + m.z * q.sn, z = q.pz - m.x * q.sn + m.z * q.c;
    if (dt > 0) {
      let vx = (x - A.x) / dt, vz = (z - A.z) / dt;
      const v = hyp(vx, vz);
      if (v > 14) { vx *= 14 / v; vz *= 14 / v; }
      const k = 1 - Math.exp(-dt * 12);
      A.vx += (vx - A.vx) * k; A.vz += (vz - A.vz) * k; A.sp = hyp(A.vx, A.vz);
    }
    A.x = x; A.z = z;
    if (A.lost) { A.lost = false; A.goal = A.cand = q.yaw + m.yaw; A.wait = 0; A.side = 0; }
    A.raw = raw;
    const G = m.fight && m.fight.gnd;
    const shelter = !!C && (C.on || C.back), fleeing = !!m.shock && !!m.shock.held;
    const dodging = !!g && !shelter && !fleeing && !m.plant;
    if (dodging && !g.rock) escaping(m, g, dt);
    else if (A.flee > 0) A.flee = 0;
    const aim = due(m, q);
    let want = q.yaw + raw, hold = moving ? FLICK : FLICK_HALT;

    if (G && G.u > 0.12 && !(g && g.go)) {
      // Lying down, the rules of that pose stand.
      A.goal = A.cand = want; A.wait = 0; A.side = 0; A.ran = false;
      return raw;
    }
    // Carried along: he cannot hold back, so he has to keep up with the way.
    A.carried = moving && !shelter && !fleeing && (!g || !!g.rock || !!q.moving || A.aside || !!g.cut);
    if (moving) {
      if (shelter) hold = FLICK_COVER;
      else if (fleeing) hold = 0;
      else if (dodging) {
        if (!g.rock && !q.moving && !A.flee && !A.aside && !g.cut && hyp(g.tx - g.x, g.tz - g.z) < 0.9 && g.sp < 1.6) {
          // A step aside: keep looking where he looked.
          if (!A.ran) A.short = Math.abs(wrap(want - q.yaw - m.yaw)) > 0.7;
          if (A.short) {
            want = q.fight ? q.yaw + (q.trig && D.FPTrigger ? D.FPTrigger.face(m, q, m.homeYaw) : m.homeYaw) : A.goal;
            hold = FLICK_HALT;
          }
        } else {
          A.short = false;
          const left = hyp(g.tx - g.x, g.tz - g.z);
          if (g.sp < 1.2 && left < 0.6 && !A.flee) { want = A.goal; hold = 0; }
          else if (g.sp > 1) {
            // Look a little ahead of the stride.
            const lx = g.rock ? g.vx : g.wx, lz = g.rock ? g.vz : g.wz, l = hyp(lx, lz);
            if (l > 0.5) {
              const ax = g.fx / g.sp + (0.6 * lx) / l, az = g.fz / g.sp + (0.6 * lz) / l;
              if (ax * ax + az * az > 0.2) want = yawOf(ax, az);
            }
          }
        }
      } else if (!g && A.sp > 1.2) {
        // In his place in the squad: the way he really goes.
        const off = wrap(yawOf(A.vx, A.vz) - want);
        if (Math.abs(off) > 0.3) want += off;
      }
    } else {
      A.short = false;
      if (shelter && !C.there) {
        if (C.on && q.trig && D.FPTrigger) want = q.yaw + D.FPTrigger.face(m, q, m.homeYaw);
        if (g && !aim && C.wait < 0.4 && A.sp < 1.2) {
          // About to set off: get round in time.
          const tx = C.via ? C.vx : C.on ? C.x : g.x, tz = C.via ? C.vz : C.on ? C.z : g.z;
          const dx = tx - g.x, dz = tz - g.z;
          if (hyp(dx, dz) > 1.3) { want = yawOf(dx, dz); hold = 0; }
        }
      }
    }
    if (A.flee > 0 || (!moving && aim)) hold = 0;
    if (moving && !shelter && !A.short) hold = Math.min(hold, A.carried ? 0.07 : 0.1);
    if (moving && !A.ran && shelter) hold = 0;
    if (!moving && A.ran) hold = aim ? 0 : 0.1;
    if (!moving && shelter && C.there) hold = 0.04;

    const d = Math.abs(wrap(want - A.goal));
    if (d < JUMP || hold <= 0) {
      if (A.wait > 0 && d < JUMP) stats.ignored++;
      A.goal = want; A.wait = 0;
    } else {
      // A wide change must last a moment before he follows it.
      if (A.wait > 0 && Math.abs(wrap(want - A.cand)) > 0.7) A.wait = Math.max(0, A.wait - dt * 0.5);
      A.cand = want; A.wait += dt;
      if (A.wait >= hold) { A.goal = want; A.wait = 0; }
    }
    if (moving && Math.abs(wrap(A.goal - q.yaw - m.yaw)) > 0.5) A.held += dt;
    else A.held = Math.max(0, A.held - dt);
    if (!moving) A.held = 0;
    A.ran = moving;
    return wrap(A.goal - q.yaw);
  }

  /** Turn man m toward `goal` (squad frame). False leaves it to the old way. */
  function turn(m, goal, g, moving, dt) {
    if (!live()) return false;
    const q = m.ss[0].squadIdle, A = of(m, q);
    if (dt <= 0) return true;
    const flee = A.flee > 0, aim = !moving && due(m, q);
    const own = 0.94 + 0.06 * m.quick;
    let dy = wrap(goal - m.yaw);
    if (Math.abs(dy) < 0.004 && Math.abs(m.spin) < 0.3) { m.yaw = wrap(m.yaw + dy); m.spin = 0; A.side = 0; return true; }
    const carried = moving && A.carried;
    const top = flee ? TOP_FLEE : Math.min(6.4, (moving ? TOP_RUN : aim ? TOP_AIM : TOP_HALT) * own);
    const acc = flee ? ACC_FLEE : carried ? ACC_RUN : moving || aim ? ACC : ACC_HALT;
    // Straight behind: keep to the side chosen.
    if (Math.abs(dy) > 2.6 && A.side && dy * A.side < 0) dy += A.side * TAU;
    if (Math.abs(dy) > 0.3) A.side = dy > 0 ? 1 : -1;
    else if (Math.abs(dy) < 0.1) A.side = 0;
    const n = dt > 0.04 ? Math.ceil(dt / 0.034) : 1, h = dt / n;
    let yaw = m.yaw, spin = m.spin;
    const cap = Math.max(top, Math.abs(spin) - ACC_FLEE * dt);
    if (Math.abs(spin) > cap) spin = spin > 0 ? cap : -cap;
    for (let i = 0; i < n; i++) {
      const e = Math.abs(dy);
      if (e < 0.004 && Math.abs(spin) < 0.3) { yaw += dy; dy = 0; spin = 0; break; }
      const want = Math.sign(dy) * Math.min(top, Math.sqrt(1.6 * acc * e), e * 14);
      const lim = (want * spin < 0 || Math.abs(want) < Math.abs(spin) ? acc * 1.5 : acc) * h;
      spin += clamp(want - spin, -lim, lim);
      if (Math.abs(spin) > cap) spin = Math.sign(spin) * cap;
      let st = spin * h;
      if (st * dy > 0 && Math.abs(st) > e) { st = dy; spin = 0; }
      yaw += st; dy -= st;
    }
    m.yaw = wrap(yaw); m.spin = spin;
    return true;
  }

  /** Where the head and shoulders lead. */
  function lead(m, want) {
    const A = m.about;
    if (!A || !A.on || !A.side || !live()) return want;
    const dy = wrap(m.tyaw - m.yaw);
    return Math.abs(dy) > 2.6 && dy * A.side < 0 ? A.side * 0.8 : want;
  }

  // ---------- stepping round ----------

  const stepping = (m) => !!m.about && m.about.on && !!m.about.near && live();

  function tools() {
    const K = kit.K();
    if (V && V.K === K) return V;
    const T = kit.three();
    V = { K, f: [new T.Vector3(), new T.Vector3()], q: [new T.Quaternion(), new T.Quaternion()], r: new T.Quaternion(), y: new T.Vector3(0, 1, 0) };
    return V;
  }

  /** Halted, each foot stays where it was put until the other bears his weight. */
  function pose(m, q, dt, runs, dist) {
    const A = m.about;
    if (!A || !A.on) return;
    if (!live()) { reset(m); return; }
    if (!kit || dt <= 0) return;
    const yaw = q.yaw + m.yaw, dy = wrap(yaw - A.last);
    A.last = yaw;
    const F = m.fight, G = F && F.gnd, S = m.shock;
    A.near = dist < 45;
    const up = !runs && A.near && m.low <= 0 && m.w < 0.5 && !(G && G.u > 0.05) && !(S && S.on && S.held) && !(m.cover && m.cover.shift) && A.sp < 1.2;
    const knee = F && F.w > 0 ? F.knee * F.k : 0;
    if (!up && A.w <= 0) { A.feet[0] = A.feet[1] = 0; A.swing = -1; return; }
    A.w = clamp(A.w + (up ? dt / 0.12 : -dt / 0.12), 0, 1);
    if (up && A.w <= dt / 0.12 + 1e-6) { A.feet[0] = A.feet[1] = 0; A.swing = -1; }
    const f = A.feet;
    for (let i = 0; i < 2; i++) if (i !== A.swing) f[i] = clamp(f[i] - dy, -TWIST, TWIST);
    const spin = dy / dt;
    if (A.swing < 0 && up) {
      const e0 = Math.abs(f[0]), e1 = Math.abs(f[1]), big = Math.max(e0, e1);
      const turning = Math.abs(spin) > 0.4;
      if (big > (turning ? 0.12 : 0.06)) {
        // The foot on the side he turns to goes first.
        const pick = big > 0.3 || !turning ? (e0 > e1 ? 0 : 1) : Math.abs(e0 - e1) > 0.08 ? (e0 > e1 ? 0 : 1) : spin > 0 ? 0 : 1;
        A.swing = pick; A.t = 0; A.from = f[pick];
        A.len = clamp(0.2 - Math.abs(spin) * 0.015, 0.1, 0.2);
        const left = wrap(m.tyaw - m.yaw);
        A.to = clamp(spin * A.len * 0.6, -0.4, 0.4);
        if (Math.abs(A.to) > Math.abs(left) * 0.5) A.to = left * 0.5;
        if (A.to * left < 0) A.to = 0;
        stats.steps++;
      }
    }
    let lift = 0;
    if (A.swing >= 0) {
      A.t = Math.min(1, A.t + dt / A.len);
      f[A.swing] = A.from + (A.to - A.from) * ease(A.t);
      lift = Math.sin(Math.PI * A.t) * clamp(Math.abs(A.to - A.from) * 3, 0.4, 1);
      if (A.t >= 1) { A.swing = -1; lift = 0; }
    }
    if (A.w <= 0 || (A.swing < 0 && Math.abs(f[0]) + Math.abs(f[1]) < 0.01)) return;
    const { K, f: P2, q: Q2, r, y } = tools(), B = m.bones, UP = kit.PARENT;
    const w = ease(A.w) * (1 - 0.7 * knee);
    kit.keepPose(m);
    const { P, Q } = K;
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 11; i < 17; i++) { kit.place(i); Q[i].multiplyQuaternions(Q[UP[i]], B[i].quaternion); }
    for (let i = 0; i < 2; i++) {
      const j = 11 + i * 3;
      r.setFromAxisAngle(y, f[i] * w);
      P2[i].copy(P[j + 2]).applyAxisAngle(y, f[i] * w);
      if (i === A.swing) P2[i].y += lift * 0.1 * w;
      Q2[i].copy(Q[j + 2]).premultiply(r);
      // The knee goes most of the way with the foot.
      r.setFromAxisAngle(y, f[i] * w * 0.7);
      for (let b = j; b < j + 3; b++) Q[b].premultiply(r);
      kit.place(j + 1); kit.place(j + 2);
      kit.stride(j, P2[i], Q2[i]);
      for (let b = j; b < j + 3; b++) B[b].quaternion.copy(Q[UP[b]]).invert().multiply(Q[b]);
    }
  }

  const api = (D.FPAbout = {
    on: true, stats, squad, face, turn, lead, dodgePace, coverPace, coverFace, pose, reset, lost,
    /** Whether the feet are stepped round here. */
    stepping,
    /** Whether this module is in charge. */
    live,
  });
})(typeof window !== 'undefined' ? window : globalThis);
