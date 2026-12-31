/* global Dune2 */
/**
 * How soldiers turn, seen from the tank.
 *
 * A man gathers speed into a turn and eases out of it. A change of direction that lasts
 * only a moment is let pass. Halted, he steps round one foot at a time. On the move he
 * faces the way he goes, and holds back while he is still turned away from it. In every
 * short move and halted turn one foot stays planted while the other steps.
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
  const stats = { ignored: 0, escapes: 0, steps: 0, shifts: 0, failed: 0 };
  let hulls = [], kit = null, V = null;

  function of(m, q) {
    let A = m.about;
    if (!A) A = m.about = { on: false, goal: 0, cand: 0, wait: 0, raw: 0, side: 0, flee: 0, x: 0, z: 0, vx: 0, vz: 0, sp: 0, held: 0, owed: 0, ran: false, last: 0, short: false, feet: [0, 0], swing: -1, t: 0, from: 0, to: 0, len: 0.2, w: 0, lost: false, near: false, carried: false, aside: false };
    if (!A.on) {
      A.on = true;
      A.goal = A.cand = A.last = q.yaw + m.yaw;
      A.raw = m.tyaw; A.wait = A.side = A.flee = A.vx = A.vz = A.sp = A.held = A.owed = A.w = 0;
      A.x = q.px + m.x * q.c + m.z * q.sn; A.z = q.pz - m.x * q.sn + m.z * q.c;
      A.ran = A.short = A.lost = A.near = A.carried = A.aside = A.sideOn = false; A.feet[0] = A.feet[1] = 0; A.swing = -1;
      if (A.lk) A.lk.on = A.lk.seen = A.lk.prev = false, A.lk.out = 0;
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

  let W = null;
  /** Stepping aside, the leading foot goes first and the other follows. The foot on the ground stays put. */
  function sidle(m, q, A, dt, go, L) {
    const B = m.bones, up = B[0].parent, g = m.dodge, UP = kit.PARENT;
    if (!up || (!g && !L)) { A.sideOn = false; return false; }
    const { K, f: P2, q: Q2, r, y } = tools(), { P, Q } = K;
    if (!W) { const T = kit.three(); W = { inv: new T.Matrix4(), h: [new T.Vector3(), new T.Vector3()], t: new T.Vector3(), flat: new T.Quaternion(), o: [new T.Vector3(), new T.Vector3()] }; }
    if (!L) kit.keepPose(m);
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 11; i < 17; i++) { kit.place(i); Q[i].multiplyQuaternions(Q[UP[i]], B[i].quaternion); }
    up.updateWorldMatrix(true, false);
    W.inv.copy(up.matrixWorld).invert();
    for (let i = 0; i < 2; i++) W.h[i].copy(P[13 + i * 3]).applyMatrix4(up.matrixWorld);
    if (L) return sidleOn(m, q, A, dt, L, B, up, UP, K, P2, Q2, r, y);
    const C = m.cover, tx = C && C.there && C.shift ? C.x : m.cl.x, tz = C && C.there && C.shift ? C.z : m.cl.z;
    const lx = go ? tx - g.x : 0, lz = go ? tz - g.z : 0, left = hyp(lx, lz), ux = left > 1e-4 ? lx / left : 0, uz = left > 1e-4 ? lz / left : 0;
    if (!A.sideOn) {
      A.sideOn = true; A.sideSwing = A.sideLead = A.sideLast = -1; A.sideT = 0; A.sideDip = 0;
      if (!A.sideAt) A.sideAt = [0, 0, 0, 0];
      for (let i = 0; i < 2; i++) { A.sideAt[i * 2] = W.h[i].x; A.sideAt[i * 2 + 1] = W.h[i].z; }
    }
    const at = A.sideAt, e0 = hyp(W.h[0].x - at[0], W.h[0].z - at[1]), e1 = hyp(W.h[1].x - at[2], W.h[1].z - at[3]);
    if (e0 > 0.8 || e1 > 0.8) { A.sideOn = false; return false; }
    if (A.sideSwing < 0) {
      let pick = -1;
      if (go && left > 0.03) {
        pick = leadFoot(A, at, ux, uz);
      } else if (Math.max(e0, e1) > 0.03) pick = e0 > e1 ? 0 : 1;
      else { A.sideOn = false; A.sideLast = -1; return false; }
      A.sideSwing = pick; A.sideLast = pick; A.sideT = 0; A.sideLen = 0.16;
      A.sideFx = at[pick * 2]; A.sideFz = at[pick * 2 + 1];
      const ahead = go ? Math.min(left, pick === A.sideLead ? 0.28 : 0.2) : 0;
      A.sideTx = W.h[pick].x + ux * ahead; A.sideTz = W.h[pick].z + uz * ahead;
      stats.steps++;
    }
    const k = A.sideSwing;
    A.sideT = Math.min(1, A.sideT + dt / A.sideLen);
    const e = ease(A.sideT), lift = Math.sin(Math.PI * A.sideT) * 0.09;
    at[k * 2] = A.sideFx + (A.sideTx - A.sideFx) * e; at[k * 2 + 1] = A.sideFz + (A.sideTz - A.sideFz) * e;
    if (A.sideT >= 1) A.sideSwing = -1;
    // Bend the knees a little, so that the foot left behind can keep its place.
    A.sideDip = clamp(A.sideDip + (go ? dt * 0.5 : -dt * 0.3), 0, 0.05);
    if (!go && A.sideDip > 0 && A.sideT >= 1) A.sideDip = 0;
    B[0].position.y -= A.sideDip; P[0].y -= A.sideDip;
    for (let i = 11; i < 17; i++) kit.place(i);
    for (let i = 0; i < 2; i++) {
      const j = 11 + i * 3;
      W.t.set(at[i * 2], W.h[i].y + (i === k ? lift : 0), at[i * 2 + 1]);
      P2[i].copy(W.t).applyMatrix4(W.inv);
      Q2[i].copy(Q[j + 2]);
      kit.stride(j, P2[i], Q2[i]);
      for (let b = j; b < j + 3; b++) B[b].quaternion.copy(Q[UP[b]]).invert().multiply(Q[b]);
    }
    return true;
  }


  /** The leading foot goes first and the other follows. */
  function leadFoot(A, at, ux, uz) {
    if (A.sideLead < 0) A.sideLead = (W.h[0].x - W.h[1].x) * ux + (W.h[0].z - W.h[1].z) * uz > 0 ? 0 : 1;
    const l = A.sideLead, f = 1 - l;
    const el = (W.h[l].x - at[l * 2]) * ux + (W.h[l].z - at[l * 2 + 1]) * uz, ef = (W.h[f].x - at[f * 2]) * ux + (W.h[f].z - at[f * 2 + 1]) * uz;
    if (A.sideLast === l) return f;
    if (A.sideLast === f) return l;
    return el >= ef - 0.02 || ef < -0.02 ? l : f;
  }

  // ---------- every short move ----------

  const WALK_IN = 2.3, WALK_OUT = 2.6; // m/s: slower than this, he steps
  const HOLD_TWIST = 1.05;
  const feetOn = () => api.feet && live();
  const footYaw = (q) => Math.atan2(-2 * (q.x * q.z - q.w * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));

  function lockOf(A) {
    return A.lk || (A.lk = { on: false, seen: false, out: 0, x: 0, z: 0, vx: 0, vz: 0, wk: 0, walk: false, clip: 0, yaw: [0, 0], hy: [0, 0], up: [0, 0], hx: [0, 0], hz: [0, 0],
      fy: 0, h: 0, ox: [0, 0], oy: [0, 0], oz: [0, 0], ow: [0, 0], od: 0, of: 0, lead: 0, dip: 0, fresh: false, spin: 0, g0: 0, fl: 0, fade: 0.15, px: [0, 0], pz: [0, 0], py: [0, 0], pw: [0, 0], prev: false, raised: false });
  }

  function groundAt(q, L, x, z) {
    return q.ter && q.ter.heightAt ? clamp(q.ter.heightAt(x, z) - L.g0, -0.25, 0.25) : 0;
  }

  /** Where the clip has the feet of a man running, so that he can plant one when he slows down. */
  function noteFeet(m, q, L) {
    const B = m.bones, up = B[0].parent, UP = kit.PARENT, { K } = tools(), { P, Q } = K;
    if (!up) return;
    if (!W) { const T = kit.three(); W = { inv: new T.Matrix4(), h: [new T.Vector3(), new T.Vector3()], t: new T.Vector3(), flat: new T.Quaternion(), o: [new T.Vector3(), new T.Vector3()] }; }
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 11; i < 17; i++) { kit.place(i); Q[i].multiplyQuaternions(Q[UP[i]], B[i].quaternion); }
    up.updateWorldMatrix(true, false);
    for (let i = 0; i < 2; i++) {
      const j = 13 + i * 3;
      W.t.copy(P[j]).applyMatrix4(up.matrixWorld);
      L.px[i] = W.t.x; L.py[i] = W.t.y; L.pz[i] = W.t.z; L.pw[i] = q.yaw + m.yaw + footYaw(Q[j]);
    }
    L.prev = true;
  }

  /** The sidestep of sidle() for every short move and halted turn. */
  function sidleOn(m, q, A, dt, L, B, up, UP, K, P2, Q2, r, y) {
    const { P, Q } = K, F = m.fight, sc = m.s.holder.scale.y || 1;
    const yaw = q.yaw + m.yaw, bx = L.x, bz = L.z, base = up.matrixWorld.elements[13];
    const knee = F && F.w > 0 ? F.knee * F.k : 0, fk = F && F.w > 0 ? F.k : 0;
    const v = hyp(L.vx, L.vz);
    if (!A.sideAt) A.sideAt = [0, 0, 0, 0];
    const at = A.sideAt;
    L.g0 = q.ter && q.ter.heightAt ? q.ter.heightAt(bx, bz) : 0;
    if (!L.on) {
      L.on = true; L.dip = 0; L.fl = 0;
      A.sideSwing = A.sideLead = A.sideLast = -1; A.sideT = 0;
      for (let i = 0; i < 2; i++) {
        const j = 13 + i * 3;
        at[i * 2] = W.h[i].x; at[i * 2 + 1] = W.h[i].z; L.yaw[i] = yaw + footYaw(Q[j]);
        L.up[i] = 0;
        W.o[i].copy(W.h[i]);
      }
      if (L.prev) {
        // Take over from where the feet were shown, whatever the clip did in this frame.
        for (let k = 0; k < 2; k++) {
          if (hyp(L.px[k] - W.h[k].x, L.pz[k] - W.h[k].z) > 0.8) continue;
          at[k * 2] = L.px[k]; at[k * 2 + 1] = L.pz[k]; L.yaw[k] = L.pw[k];
          W.o[k].set(L.px[k], L.py[k], L.pz[k]);
        }
      }
      L.prev = false;
      L.fresh = true;
      L.wk = L.walk || L.clip > 0 ? 1 : 0;
    }
    const w0 = ease(L.wk) * (1 - fk);
    L.fl = Math.min(1, L.fl + dt * 8);
    L.raised = false;
    // Where each foot would stand.
    for (let i = 0; i < 2; i++) {
      const j = 13 + i * 3, s = i ? -1 : 1, ox = P[j].x, oz = P[j].z;
      const was = groundAt(q, L, W.h[i].x, W.h[i].z);
      const hy = W.h[i].y - was - base;
      const low = (0.1 + (i ? 0.09 * knee : 0)) * sc;
      if (hy > low + 0.02) L.raised = true;
      L.hy[i] = hy + (low - hy) * Math.max(w0, hy > low ? 1 : 0);
      const ws = L.walk ? Math.max(w0, 0.6 * ease(L.wk)) : w0;
      W.t.set(ox + (s * 0.14 - ox) * ws, 0, oz + ((i ? 0.02 : 0.08) - oz) * ws).applyMatrix4(up.matrixWorld);
      const nx = W.t.x, nz = W.t.z;
      L.hx[i] = nx; L.hz[i] = nz;
      W.h[i].x = nx; W.h[i].z = nz;
      L.ow[i] = yaw + footYaw(Q[j]) * (1 - w0);
      if (L.fresh) L.up[i] = Math.max(0, W.o[i].y - groundAt(q, L, at[i * 2], at[i * 2 + 1]) - base - L.hy[i]);
    }
    const e0 = hyp(L.hx[0] - at[0], L.hz[0] - at[1]), e1 = hyp(L.hx[1] - at[2], L.hz[1] - at[3]);
    if (L.fresh) {
      L.fresh = false;
      const k = L.up[0] > L.up[1] ? 0 : 1;
      if (L.up[k] > 0.03) { beginStep(A, L, k, Math.max(0.15, (k ? e1 : e0) / 3.4, L.up[k] / 2)); L.lead = 1; }
    }
    if (e0 > 1.1 || e1 > 1.1) { letGo(m, A, L, dt, 0.2); return false; }
    const t0 = wrap(L.ow[0] - L.yaw[0]), t1 = wrap(L.ow[1] - L.yaw[1]);
    const s0 = e0 + Math.abs(t0) * 0.25, s1 = e1 + Math.abs(t1) * 0.25;
    const C = m.cover, g = m.dodge && m.dodge.on ? m.dodge : null;
    let left = 9;
    if (g) {
      if (C && C.there && C.shift) left = hyp(C.x - g.x, C.z - g.z);
      else if (m.cl && m.cl.go && m.plant) left = hyp(m.cl.x - g.x, m.cl.z - g.z);
      else if (g.go && !g.rock && !q.moving) left = hyp(g.tx - g.x, g.tz - g.z);
    } else if (!q.moving) left = hyp(m.tx - m.x, m.tz - m.z);
    const go = v > 0.12 && left > 0.03, ux = go ? L.vx / v : 0, uz = go ? L.vz / v : 0;
    const spin = L.spin, turning = Math.abs(spin) > 0.4;
    const len = clamp(0.18 - v * 0.025 - Math.abs(spin) * 0.01, 0.12, 0.18);
    if (!go) A.sideLead = -1;
    if (A.sideSwing < 0) {
      let pick = -1;
      const big = Math.max(s0, s1);
      if (go && (big > 0.04 || v * len > 0.03)) {
        pick = leadFoot(A, at, ux, uz);
        if (A.sideLast < 0 && Math.abs(ux * (L.hx[0] - L.hx[1]) + uz * (L.hz[0] - L.hz[1])) < 0.08) pick = s0 > s1 ? 0 : 1;
        const other = pick ? s0 : s1, mine = pick ? s1 : s0;
        if (other > 0.3 && other > mine + 0.12) pick = 1 - pick;
      } else if (big > (turning ? 0.05 : 0.035)) {
        pick = s0 > s1 ? 0 : 1;
        if (turning && Math.abs(s0 - s1) < 0.04) pick = spin > 0 ? 0 : 1;
        if (A.sideLast === pick && Math.min(s0, s1) > 0.05) pick = 1 - pick;
      }
      if (pick >= 0) {
        const far = pick ? e1 : e0;
        beginStep(A, L, pick, Math.max(len, (far + v * len) / 3.8));
        L.lead = pick === A.sideLead ? 1 : 0;
      }
    }
    const k = A.sideSwing;
    if (k < 0) {
      // Both feet are home.
      const still = Math.max(e0, e1) < 0.012 && Math.abs(t0) + Math.abs(t1) < 0.04 && L.dip < 0.002 && L.up[0] + L.up[1] < 0.005 && w0 < 0.01 && !L.raised;
      if (still) {
        for (let i = 0; i < 2; i++) { at[i * 2] = L.hx[i]; at[i * 2 + 1] = L.hz[i]; L.yaw[i] = L.ow[i]; }
        L.out = 0; L.dip = 0; A.sideLast = -1;
        return true;
      }
    }
    let lift = 0;
    if (k >= 0) {
      const prev = ease(A.sideT), behind = k ? s0 : s1;
      A.sideT = Math.min(1, A.sideT + (dt / A.sideLen) * (behind > 0.32 ? 1.15 : 1));
      const e = ease(A.sideT), rem = (1 - A.sideT) * A.sideLen;
      let ax = 0, az = 0, tw = 0;
      if (go) {
        const ahead = Math.min(left, v * (rem + A.sideLen * (L.lead ? 0.65 : 0.5)), 0.34);
        ax = ux * ahead; az = uz * ahead;
      }
      if (turning) {
        const rest = wrap(m.tyaw - m.yaw);
        tw = clamp(spin * (rem + A.sideLen * 0.5), -0.6, 0.6);
        if (tw * rest < 0) tw = 0; else if (Math.abs(tw) > Math.abs(rest)) tw = rest;
      }
      const c = Math.cos(tw), sn = Math.sin(tw), dx = L.hx[k] - bx, dz = L.hz[k] - bz;
      let tx = bx + dx * c + dz * sn + ax, tz = bz - dx * sn + dz * c + az;
      // Keep the feet from crossing.
      const lx = -Math.cos(yaw + tw), lz = Math.sin(yaw + tw), o = 1 - k, side = k ? -1 : 1;
      const gap = ((tx - at[o * 2]) * lx + (tz - at[o * 2 + 1]) * lz) * side;
      const want = Math.min(0.12, ((L.hx[k] - L.hx[o]) * -Math.cos(yaw) + (L.hz[k] - L.hz[o]) * Math.sin(yaw)) * side);
      if (gap < want) { tx += (want - gap) * lx * side; tz += (want - gap) * lz * side; }
      const wide = hyp(tx - at[o * 2], tz - at[o * 2 + 1]);
      if (wide > 1.1) { tx = at[o * 2] + ((tx - at[o * 2]) * 1.1) / wide; tz = at[o * 2 + 1] + ((tz - at[o * 2 + 1]) * 1.1) / wide; }
      const u = (e - prev) / Math.max(1e-6, 1 - prev);
      let mx = (tx - at[k * 2]) * u, mz = (tz - at[k * 2 + 1]) * u;
      const ml = hyp(mx, mz), most = Math.min(5 * dt, 0.2);
      if (ml > most) { mx *= most / ml; mz *= most / ml; }
      at[k * 2] += mx; at[k * 2 + 1] += mz;
      L.yaw[k] += wrap(L.ow[k] + tw - L.yaw[k]) * u;
      const span = hyp(tx - A.sideFx, tz - A.sideFz) + Math.abs(wrap(L.ow[k] + tw - L.fy)) * 0.25;
      L.h = Math.max(L.h, clamp(span * 0.45, 0.04, 0.1));
      lift = Math.sin(Math.PI * A.sideT) * L.h * (k ? 1 - 0.5 * knee : 1);
      const fall = Math.min(Math.sqrt(Math.max(0, 0.22 * 0.22 - Math.min(ml, most) ** 2)), 4.5 * dt), was = L.up[k];
      L.up[k] = Math.max(was - fall, Math.min(was * (1 - u), was > 0.1 ? Math.max(0.1, was - fall) : was));
      lift = Math.max(0, lift - L.up[k]);
      if (A.sideT >= 1) { A.sideSwing = -1; lift = 0; }
    }
    for (let i = 0; i < 2; i++) {
      if (i === k) continue;
      L.up[i] = Math.max(0, L.up[i] - dt * (L.up[i] > 0.12 ? 4.5 : 2));
      const t = wrap(L.yaw[i] - L.ow[i]);
      if (Math.abs(t) > HOLD_TWIST) L.yaw[i] = L.ow[i] + Math.sign(t) * HOLD_TWIST;
    }
    // Bend the knees as far as the foot left behind needs.
    let need = go ? 0.03 * (1 - knee) : 0;
    for (let i = 0; i < 2; i++) {
      const j = 11 + i * 3;
      W.t.set(at[i * 2], base + L.hy[i] + groundAt(q, L, at[i * 2], at[i * 2 + 1]) + L.up[i] + (i === k ? lift : 0), at[i * 2 + 1]);
      P2[i].copy(W.t).applyMatrix4(W.inv);
      const reach = Math.max(P[j].distanceTo(P[j + 2]), (K.limbs[j].l1 + K.limbs[j].l2) * 0.97);
      const h2 = (P2[i].x - P[j].x) ** 2 + (P2[i].z - P[j].z) ** 2;
      need = Math.max(need, P[j].y - P2[i].y - Math.sqrt(Math.max(0.01, reach * reach - h2)));
    }
    need = clamp(need, 0, 0.1);
    L.dip += clamp(need - L.dip, -dt * 0.4, dt * 0.8);
    kit.keepPose(m);
    B[0].position.y -= L.dip; P[0].y -= L.dip;
    for (let i = 11; i < 17; i++) kit.place(i);
    for (let i = 0; i < 2; i++) {
      const j = 11 + i * 3, fy = footYaw(Q[j + 2]);
      const fl = w0 * L.fl, tw = wrap(L.yaw[i] - yaw - fy * (1 - fl));
      L.ox[i] = P2[i].x - P[j + 2].x; L.oy[i] = P2[i].y - P[j + 2].y; L.oz[i] = P2[i].z - P[j + 2].z;
      L.ow[i] = tw;
      lay(j, i, tw, fl, fy, B, UP, K, P2, Q2, r, y);
    }
    L.od = L.dip; L.of = w0 * L.fl; L.out = 1;
    return true;
  }

  function beginStep(A, L, k, len) {
    A.sideSwing = A.sideLast = k; A.sideT = 0; A.sideLen = len;
    A.sideFx = A.sideAt[k * 2]; A.sideFz = A.sideAt[k * 2 + 1];
    L.fy = L.yaw[k]; L.h = 0.04;
    stats.steps++; stats.shifts++;
  }

  function lay(j, i, tw, w0, fy, B, UP, K, P2, Q2, r, y) {
    const { Q } = K;
    r.setFromAxisAngle(y, tw);
    Q2[i].copy(Q[j + 2]);
    if (w0 > 0.01) Q2[i].slerp(W.flat.identity(), w0);
    Q2[i].premultiply(r);
    r.setFromAxisAngle(y, tw * 0.7);
    for (let b = j; b < j + 3; b++) Q[b].premultiply(r);
    kit.place(j + 1); kit.place(j + 2);
    kit.stride(j, P2[i], Q2[i]);
    for (let b = j; b < j + 3; b++) B[b].quaternion.copy(Q[UP[b]]).invert().multiply(Q[b]);
  }

  /** Hand the feet back to the clip without a jump. */
  function letGo(m, A, L, dt, time) {
    if (L.on) {
      L.on = false; A.sideSwing = -1;
      const far = Math.max(hyp(L.ox[0], L.oz[0]) + Math.abs(L.oy[0]), hyp(L.ox[1], L.oz[1]) + Math.abs(L.oy[1]));
      L.fade = clamp(far / 2.5, time, time * 1.8);
    }
    if (L.out <= 0) return;
    L.out = Math.max(0, L.out - dt / L.fade);
    if (L.out <= 0) return;
    const { K, f: P2, q: Q2, r, y } = tools(), { P, Q } = K, B = m.bones, UP = kit.PARENT, w = ease(L.out);
    kit.keepPose(m);
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    P[0].y -= L.od * w; B[0].position.y = P[0].y;
    for (let i = 11; i < 17; i++) { kit.place(i); Q[i].multiplyQuaternions(Q[UP[i]], B[i].quaternion); }
    for (let i = 0; i < 2; i++) {
      const j = 11 + i * 3;
      P2[i].set(P[j + 2].x + L.ox[i] * w, P[j + 2].y + L.oy[i] * w, P[j + 2].z + L.oz[i] * w);
      lay(j, i, L.ow[i] * w, L.of * w, 0, B, UP, K, P2, Q2, r, y);
    }
  }

  function stepAll(m, q, A, dt, runs, dy) {
    const L = lockOf(A), F = m.fight, G = F && F.gnd, S = m.shock;
    const x = q.px + m.x * q.c + m.z * q.sn, z = q.pz - m.x * q.sn + m.z * q.c;
    if (!L.seen) { L.seen = true; L.x = x; L.z = z; L.vx = L.vz = 0; L.clip = runs ? 0.3 : 0; L.walk = false; L.spin = 0; }
    const dx = x - L.x, dz = z - L.z, d = hyp(dx, dz);
    if (!Number.isFinite(d + dy + dt)) throw new Error('feet');
    const now = d / dt;
    if (d > 0.5) { L.on = L.prev = false; L.out = 0; L.vx = L.vz = 0; A.sideSwing = -1; }
    else {
      const k = !L.on && now < WALK_IN ? 1 : 1 - Math.exp(-dt * 25);
      L.vx += (dx / dt - L.vx) * k; L.vz += (dz / dt - L.vz) * k;
    }
    L.x = x; L.z = z; L.spin = dy / dt;
    const v = hyp(L.vx, L.vz);
    L.walk = runs;
    L.clip = clamp(L.clip + (runs ? dt : -dt), 0, 0.3);
    L.wk = clamp(L.wk + (runs ? dt / 0.2 : -dt / 0.3), 0, 1);
    const blast = !!(S && S.held), down = !!(G && G.u > 0.02);
    const more = runs ? 0 : 1.2;
    const fast = L.on ? v > WALK_OUT + more || now > WALK_OUT + more + 2 : now > WALK_IN + more;
    const idle = m.w >= 0.5 && !!m.planted;
    const free = A.near && m.low <= 0 && !down && !blast && !idle;
    if (!free || fast || !api.feet) {
      letGo(m, A, L, dt, blast || down ? 0.1 : 0.15);
      if (api.feet && A.near && d <= 0.5 && !(G && G.u > 0.3)) noteFeet(m, q, L); else L.prev = false;
      return;
    }
    if (!L.on && L.out > 0) {
      // Take up from where the feet are.
      letGo(m, A, L, 0, 0.15);
      L.out = 0;
    }
    sidle(m, q, A, dt, false, L);
    if (!Number.isFinite(A.sideAt[0] + A.sideAt[1] + A.sideAt[2] + A.sideAt[3] + m.bones[11].quaternion.x + m.bones[14].quaternion.x + m.bones[0].position.y)) throw new Error('feet');
  }

  let saved = null;
  /** False when the old stepping has to do. */
  function stepSafe(m, q, A, dt, runs, dy) {
    const B = m.bones;
    let kept = false;
    try {
      if (!saved) { const T = kit.three(); saved = { q: [0, 1, 2, 3, 4, 5].map(() => new T.Quaternion()), h: new T.Vector3() }; }
      for (let i = 0; i < 6; i++) saved.q[i].copy(B[11 + i].quaternion);
      saved.h.copy(B[0].position);
      kept = true;
      stepAll(m, q, A, dt, runs, dy);
      return true;
    } catch (err) {
      if (kept) {
        for (let i = 0; i < 6; i++) B[11 + i].quaternion.copy(saved.q[i]);
        B[0].position.copy(saved.h);
      }
      A.lk = null;
      A.sideOn = false; A.sideSwing = -1; A.feet[0] = A.feet[1] = 0; A.swing = -1; A.w = 0;
      api.feet = false; stats.failed++;
      return false;
    }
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
    // The stand-in that airabout.js records keeps the old stepping.
    const mine = !!m.s && !!m.s.holder && !!m.ss;
    if (api.feet && mine) {
      if (!A.near && (!A.lk || (!A.lk.on && A.lk.out <= 0))) { if (A.lk) A.lk.seen = A.lk.prev = false; }
      else {
        if (A.sideOn) { A.sideOn = false; A.sideSwing = -1; }
        if (stepSafe(m, q, A, dt, runs, dy)) { A.feet[0] = A.feet[1] = 0; A.swing = -1; A.w = 1; return; }
      }
    } else if (A.lk && mine) {
      if (A.lk.out > 0 && stepSafe(m, q, A, dt, runs, dy)) return;
      A.lk = null; A.sideSwing = -1; A.w = 0;
    }
    const L = D.FPClearLine;
    if (L && (A.sideOn || (m.cl && m.cl.go) || (m.cover && m.cover.out > 0))) {
      const go = L.on && L.sidling(m);
      if ((go || A.sideOn) && !runs && A.near && m.low <= 0 && !(G && G.u > 0.05) && !(S && S.on && S.held) && (go || !(m.cover && m.cover.shift))) {
        if (sidle(m, q, A, dt, go)) { A.feet[0] = A.feet[1] = 0; A.swing = -1; A.w = 1; return; }
      } else A.sideOn = false;
    }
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
    /** False: the feet step as they did before, in halted turns and clear-line sidesteps only. */
    feet: true,
    /** Whether the feet step in every short move. */
    steps: (m) => feetOn() && stepping(m) && !!m.s && !!m.s.holder && !!m.ss,
    /** Whether the feet are stepped round here. */
    stepping,
    /** Whether this module is in charge. */
    live,
  });
})(typeof window !== 'undefined' ? window : globalThis);
