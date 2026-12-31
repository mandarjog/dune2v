/* global Dune2 */
/**
 * How soldiers turn, seen from the ornithopter.
 *
 * A man gathers speed into a turn and eases out of it. A change of direction that lasts
 * only a moment is let pass, and he does not swing straight back. Halted, he steps round
 * one foot at a time. On the move he faces the way he really goes.
 *
 * Mostly his facing changes. js/fp/airberth.js paces him by the facing he had before, so
 * that he gets out of the way of a hull as quickly as ever. Only a calm dodge waits a moment
 * for him to come round. Escaping an oncoming hull he
 * turns quickly. Men thrown by a blast are left to js/fp/airshock.js.
 * Presentation only. D.AirAbout.off = true turns it off.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TOP_RUN = 6.4, TOP_HALT = 5.5, TOP_AIM = 6.2, TOP_FLEE = 13; // rad/s
  const ACC_RUN = 90, ACC_HALT = 50, ACC_AIM = 90, ACC_FLEE = 300; // rad/s2
  const JUMP = 0.6; // radians: a wider change of direction has to last
  const BACK = 0.3; // seconds before he swings back
  const STEP_RATE = 4, STEP_LEN = 0.3; // rad/s of the recorded stepping, and its length

  const TAU = Math.PI * 2;
  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const wrap = (a) => (a > Math.PI ? (a <= 3 * Math.PI ? a - TAU : a - TAU * Math.round(a / TAU)) : a < -Math.PI ? (a >= -3 * Math.PI ? a + TAU : a - TAU * Math.round(a / TAU)) : a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const yawOf = (x, z) => Math.atan2(-x, -z);
  const stats = { turns: 0, ignored: 0, kept: 0, escapes: 0, steps: 0 };
  const near = [];
  let kdt = 0, k40 = 0, k25 = 0;
  let open = false, epoch = 1;

  const live = () => !api.off && open;
  const stone = (P) => (P.w && P.w.turn ? P.w.turn : 0);

  // ---------- stepping round, recorded ----------
  const STEPPERS = ['stand', 'crouch', 'kneel', 'heel', 'idle:low', 'idle:port', 'idle:cradle', 'idle:ground', 'idle:trail'];
  const stepName = (s, sg) => s + (sg > 0 ? ':step+' : ':step-');

  const NAMES = {};
  for (const s of STEPPERS) NAMES[s] = [stepName(s, 1), stepName(s, -1)];

  function nominal(clips) {
    for (const s of STEPPERS) {
      const c = clips[s];
      if (!c) continue;
      for (const sg of [1, -1]) {
        const name = stepName(s, sg);
        clips[name] = Object.assign({}, c, { name, at: 0, n: 2, dur: STEP_LEN, once: true, step: sg, base: s, kick: false });
      }
    }
    return clips;
  }

  /** Note a stance js/fp/airfight.js has baked anyway. Nothing of the tank view is stepped for it. */
  const noted = {};
  function note(s, A, base) {
    const m = A.s.idle;
    if (!m || !NAMES[s]) return;
    const nodes = [];
    A.root.traverse((o) => nodes.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
    const F = m.fight;
    noted[s] = { A, base, nodes, knee: F && F.w > 0 ? F.knee * F.k : 0 };
  }

  /** Record the feet of js/fp/about.js stepping round, under the stance he holds. */
  function* bake(K) {
    const A0 = D.FPAbout, I = D.FPIdle;
    if (!A0 || !A0.pose || !I) { api.broken = true; return; }
    const counted = Object.assign({}, A0.stats);
    try {
      for (const s of STEPPERS) {
        const N0 = noted[s];
        if (!N0) continue;
        const { A, base, nodes } = N0, bones = A.s.idle.bones;
        for (const [o, p, q, c] of nodes) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(c); }
        const rest = bones.map((b) => b.quaternion.clone());
        const m = { about: null, bones, saved: rest.map((q) => q.clone()), savedHip: bones[0].position.clone(), posed: true, low: 0, w: 0, x: 0, z: 0, yaw: 0, tyaw: 0,
          fight: { w: 1, k: 1, knee: N0.knee }, shock: null, cover: null };
        const q = { yaw: 0, px: 0, pz: 0, c: 1, s: 0 };
        const held = I.held, on = A0.on;
        const frame = (yaw, spin, dt) => {
          m.yaw = yaw; m.tyaw = yaw + spin * 0.5;
          for (let b = 11; b < 17; b++) bones[b].quaternion.copy(rest[b]);
          I.held = 0; A0.on = true;
          try { A0.pose(m, q, dt, false, 10); } finally { I.held = held; A0.on = on; }
        };
        for (const sg of [1, -1]) {
          const N = 8, list = [];
          m.about = { on: true, last: 0, w: 0, sp: 0, feet: [0, 0], swing: -1, t: 0, from: 0, to: 0, len: 0.2, near: true };
          const B = m.about;
          let yaw = 0;
          frame(yaw, sg * STEP_RATE, 0.02);
          for (let i = 0; i < 40; i++) {
            yaw += sg * STEP_RATE * 0.02;
            frame(yaw, sg * STEP_RATE, 0.02);
            if (i > 10 && B.swing === (sg > 0 ? 0 : 1) && B.t < 0.3) break;
          }
          // Two steps, one of each foot.
          const dt = 0.02;
          let t = 0;
          for (let i = 0; i < N; i++) {
            const at = (i / N) * STEP_LEN;
            while (t < at - 1e-6) { const h = Math.min(dt, at - t); yaw += sg * STEP_RATE * h; frame(yaw, sg * STEP_RATE, h); t += h; }
            const g = K.grab(A);
            // The upper body and the rifle stay as they were.
            for (let b = 0; b < 19; b++) if (b < 11 || b > 16) g.row.set(base.row.subarray(b * 12, b * 12 + 12), b * 12);
            g.tip = base.tip; g.head = base.head; g.hip = base.hip; g.b = base.b;
            for (let j = 11 * 12; j < 17 * 12; j++) api.lift = Math.max(api.lift, Math.abs(g.row[j] - base.row[j]));
            list.push(g);
          }
          list.push(list[0]);
          K.keep(stepName(s, sg), list, { dur: STEP_LEN, once: true, step: sg, base: s, kick: false }, base);
          yield;
        }
        delete noted[s];
      }
      api.baked = true;
    } catch (e) {
      api.broken = true;
      console.warn('air soldiers turn without stepping', e);
    } finally { Object.assign(A0.stats, counted); for (const s of STEPPERS) delete noted[s]; }
  }

  // ---------- each man ----------
  function of(M, P) {
    let A = M.ab;
    if (!A) A = M.ab = { epoch: 0, on: false, yaw: 0, old: 0, spin: 0, goal: 0, cand: 0, wait: 0, side: 0, dir: 0, since: 9, flee: 0, x: 0, z: 0, vx: 0, vz: 0, sp: 0,
      way: 0, ran: false, drift: 0, driftT: 0, short: false, dodging: false, phase: 0, stepping: 0, still: 0, rest: false, last: 0, twist: 0, own: 0.95 + 0.05 * (M.lag || 0), stride: 0, strideOn: false, fleeAt: 0, owed: 0, danger: false, stepT: 0, stepOff: 9, left: 0, nx: 0, nz: 0, jog: 0, jogOff: 9, stepClip: null, raw: 0, now: 0, dodgeT: 0, back: false, look: 0, ri: 0, rs: new Float32Array(8), rt: new Float32Array(8) };
    if (A.epoch !== epoch || !A.on) {
      A.epoch = epoch; A.on = true;
      A.yaw = A.goal = A.cand = wrap(M.yaw + stone(P));
      A.old = M.yaw; A.last = M.yaw;
      A.spin = A.wait = A.side = A.dir = A.flee = A.drift = A.driftT = A.stepping = A.still = A.twist = 0;
      A.since = 9; A.ran = A.short = A.dodging = A.rest = A.strideOn = false;
      A.x = M.S.x + P.ox + P.dx + M.ex + M.sx; A.z = M.S.z + P.oz + P.dz + M.ez + M.sz;
      A.stepClip = null; A.jogOff = 9; A.look = 0; A.vx = A.vz = A.sp = A.owed = A.stepT = A.left = 0; A.stepOff = 9; A.danger = false; A.jog = 0; A.rs.fill(0); A.rt.fill(0.1);
      A.way = A.yaw;
    }
    return A;
  }

  /** Whether a hull is coming at him or has him under it. */
  function pressed(x, z) {
    const B = D.AirBerth;
    if (!B || !B.live || !B.live() || !B.kit) return false;
    B.kit.about(x, z, 8, near);
    for (let i = 0; i < near.length; i++) {
      const H = near[i], dx = x - H.x, dz = z - H.z;
      const a = dx * H.c + dz * H.s, b = Math.abs(dz * H.c - dx * H.s), v = Math.abs(H.sp);
      if (Math.abs(a) < H.l + 0.1 && b < H.w + 0.1) return true;
      if (H.wreck || v < 1.5) continue;
      const ahead = a * (H.sp < 0 ? -1 : 1) - H.l;
      if (b < H.w + 0.6 && ahead > -H.l && ahead < 1 + Math.min(v, 10) * 0.6) return true;
    }
    return false;
  }

  /** The facing js/fp/airberth.js paces him by. */
  function paced(M) {
    const A = M.ab;
    return A && A.on && A.epoch === epoch && live() && !M.fall ? A.old : M.yaw;
  }

  /** The share of his pace a man dodging from a halt may take while he turns to `way`. */
  function pace(M, way, here, danger, v, dt) {
    const was = clamp(0.2 + Math.cos(wrap(way - paced(M))), 0.25, 1), A = M.ab;
    if (!A || !A.on || A.epoch !== epoch || M.fall) return was;
    A.danger = danger || here < 1.2;
    if (A.danger || A.flee > 0) return Math.max(was, clamp(0.2 + Math.cos(wrap(way - A.yaw)), 0.25, 1));
    const miss = Math.abs(wrap(way - A.yaw));
    if (A.short) return Math.min(was, miss > 0.8 ? 1.4 / Math.max(1.4, v) : 1);
    if (miss < 0.5 || A.owed > 0.55) return Math.max(was, 0.8);
    // He comes round before he sets off.
    const k = clamp((miss - 0.5) / 0.5, 0, 1);
    return Math.min(was, 1 - k * (1 - Math.min(1, 0.6 / Math.max(0.6, v))));
  }

  /** Something else turns him. */
  function lost(M) { if (M.ab) { M.ab.on = false; M.ab.stepping = 0; } }

  /** Before js/fp/airtrigger.js: the way he goes. Returns `want` in the frame of M.yaw. */
  function stride(S, M, P, want, dt, run, aside, fresh) {
    if (!live()) { lost(M); return want; }
    if (fresh) lost(M);
    const A = of(M, P), Q = S.Q, tw = stone(P), B = P.b;
    A.raw = want;
    if (fresh) { A.yaw = wrap(want + tw); A.goal = A.way = A.yaw; A.old = want; }
    const x = S.x + P.ox + P.dx + M.ex + M.sx, z = S.z + P.oz + P.dz + M.ez + M.sz;
    if (dt > 0 && !fresh) {
      let vx = (x - A.x) / dt, vz = (z - A.z) / dt;
      const v = hyp(vx, vz);
      if (v > 15) { vx = A.vx; vz = A.vz; }
      if (dt !== kdt) { kdt = dt; k40 = 1 - Math.exp(-dt * 40); k25 = 1 - Math.exp(-dt * 25); }
      const k = A.flee > 0 || run ? k40 : k25;
      A.vx += (vx - A.vx) * k; A.vz += (vz - A.vz) * k;
      A.sp = hyp(A.vx, A.vz);
      A.now = hyp(vx, vz); A.nx = vx; A.nz = vz;
    } else if (fresh) {
      A.vx = A.nx = run ? Q.vx || 0 : 0; A.vz = A.nz = run ? Q.vz || 0 : 0; A.sp = A.now = hyp(A.vx, A.vz);
    }
    A.x = x; A.z = z;

    A.look -= dt;
    let pushed = false;
    if (A.look <= 0 && B && B.on && (B.go || run || B.hurry) && (!B.home || B.face != null || B.go || B.hurry)) {
      pushed = pressed(x, z);
      A.look = pushed ? 0.06 : 0.04 + 0.01 * (M.lag || 0);
    }
    if (pushed) { if (A.flee <= 0) stats.escapes++; A.flee = 0.3; }
    else if (A.flee > 0) A.flee -= dt;

    A.strideOn = false;
    if (aside) {
      const lx = B.wx || 0, lz = B.wz || 0, l = hyp(lx, lz);
      const left = B.home ? hyp(B.ox, B.oz) : hyp(B.tx - B.x, B.tz - B.z);
      A.left = left; A.drift = A.driftT = 0;
      const calm = A.flee <= 0 && !B.hurry;
      if (!A.dodging) {
        A.short = calm && left < 1.1 && l > 0.1 && Math.abs(wrap(yawOf(lx, lz) - A.yaw)) > 0.9;
        A.dodgeT = 0; A.owed = 0;
      }
      A.dodging = true; A.dodgeT += dt;
      if (!calm || left > 1.4 || A.dodgeT > 1.5) A.short = false;
      if (A.short) { A.strideOn = false; return want; }
      let way = want + tw;
      if (A.sp > 1.2 && A.now > 1) {
        let ax = A.vx / A.sp, az = A.vz / A.sp;
        if (l > 0.3) { ax += (0.9 * lx) / l; az += (0.9 * lz) / l; }
        if (ax * ax + az * az > 0.2) way = yawOf(ax, az);
        else if (l > 0.3) way = yawOf(lx, lz);
      } else if (l > 0.1) way = yawOf(lx, lz);
      A.way = way; A.strideOn = true;
      return wrap(way - tw);
    }
    A.dodging = false; A.short = false; A.owed = 0; A.danger = false;
    if (run) {
      if (A.sp > 1.2 || A.now > 2) {
        const s0 = A.sp > 1.2 ? A.sp : A.now;
        let ax = (A.sp > 1.2 ? A.vx : A.nx) / s0, az = (A.sp > 1.2 ? A.vz : A.nz) / s0;
        if (B && B.on && B.face != null) {
          const l = hyp(B.wx || 0, B.wz || 0);
          if (l > 1) { ax += (0.5 * B.wx) / l; az += (0.5 * B.wz) / l; }
        } else if (Q.held > 0 && Q.want != null && A.now > 2) { ax += (0.5 * A.nx) / A.now; az += (0.5 * A.nz) / A.now; }
        if (ax * ax + az * az > 0.2) A.way = yawOf(ax, az);
      } else if (!A.ran) A.way = Q.vx * Q.vx + Q.vz * Q.vz > 1 ? yawOf(Q.vx, Q.vz) : want + tw;
      A.drift = A.driftT = 0;
      A.strideOn = true;
      return wrap(A.way - tw);
    }
    // Halted, and carried along.
    if (A.now > 1.6 && (A.sp > 1.2 || A.now > 2.5)) { A.driftT += dt; A.drift = 0.15; }
    else { A.drift -= dt; if (A.drift <= 0) A.driftT = 0; }
    if (A.drift > 0 && A.driftT > 0.02) { A.way = A.now > 1.5 ? yawOf(A.vx + A.nx, A.vz + A.nz) : yawOf(A.vx, A.vz); A.strideOn = true; }
    else if (Q.go > 0 && Q.vx * Q.vx + Q.vz * Q.vz > 6) { A.way = yawOf(Q.vx, Q.vz); A.strideOn = true; }
    return want;
  }

  /** Turn him toward `want` (in the frame of M.yaw). False leaves it to the old way. */
  function turn(S, M, P, want, dt, run, aside, fresh, due, trig) {
    if (!live()) return false;
    const A = of(M, P), tw = stone(P), R = S.trig, k = M.i;
    const twist = R && R.tw ? R.tw[k] : 0;
    // The facing he had before, for js/fp/airberth.js.
    const oldWant = run || aside ? A.raw + twist : want;
    if (fresh) {
      A.old = run || aside ? oldWant : want; A.yaw = A.goal = A.cand = wrap(want + tw);
      M.yaw = A.last = wrap(want);
      return true;
    }
    if (dt <= 0) return true;
    {
      const d = wrap(oldWant - A.old);
      if (d !== 0) { const l0 = (M.u > 0.3 && !aside ? 0.9 : 14) * dt, lim = trig ? trig.limit(S, M, l0, d, dt) : l0; A.old = wrap(A.old + clamp(d, -lim, lim)); }
    }
    if (Math.abs(wrap(M.yaw - A.last)) > 1e-3) { A.yaw = A.goal = wrap(M.yaw + tw); A.spin = 0; A.wait = 0; }

    const flee = A.flee > 0, held = !!(R && R.shot), helper = held && R.helper === k;
    const aim = !run && !aside && (held || due < 0.8 || (!!R && R.spare === k));
    let goal = want + tw, hold = 0.15, moving = false;
    const down = M.u > 0.3 && !aside;

    if (run) {
      moving = true; hold = A.now > 2.5 ? 0 : 0.05;
      if (!flee && R && R.known && (helper || (k === R.helper && R.spare === k)) && trig && !trig.off) {
        const d = wrap(aimAt(S, M, P, goal) - A.way), ad = Math.abs(d);
        if (ad < 1.35) goal = A.way + clamp(d, -0.8, 0.8);
      }
    } else if (aside) {
      moving = !A.short;
      if (A.short) { goal = wrap(aimAt(S, M, P, P.yaw + M.turn + tw)); hold = 0.1; }
      else {
        hold = 0.03;
        const left = A.left, to = aimAt(S, M, P, P.yaw + M.turn + tw);
        let room = left < 0.7 && A.sp < 2.4 ? 0.6 * (1 - left / 0.7) : 0;
        if (helper) room = Math.max(room, 0.8);
        if (!flee && room > 0) goal = A.way + clamp(wrap(to - A.way), -room, room);
        if (helper) hold = 0;
      }
    } else if (A.strideOn && !down) {
      const off = wrap(A.way - goal);
      if (Math.abs(off) > 0.5) {
        if (held && (!k || helper)) goal += clamp(off, -0.3, 0.3);
        else { goal = A.way + (S.mode === 'fight' && R && R.known && (aim || !k) ? clamp(-off, -0.5, 0.5) : 0); moving = true; hold = 0.02; }
      }
    }

    if (flee || aim) hold = 0;
    if (down) { A.goal = goal; A.wait = 0; }
    else {
      const d = Math.abs(wrap(goal - A.goal));
      if (d < JUMP || hold <= 0) {
        if (A.wait > 0 && d < JUMP) stats.ignored++;
        A.goal = wrap(goal); A.wait = 0;
      } else {
        if (A.wait > 0 && Math.abs(wrap(goal - A.cand)) > 0.7) A.wait = Math.max(0, A.wait - dt * 0.5);
        A.cand = goal; A.wait += dt;
        if (A.wait >= hold) { A.goal = wrap(goal); A.wait = 0; }
      }
    }

    let dy = wrap(A.goal - A.yaw);
    if (aside && moving) A.owed = Math.abs(dy) > 0.5 ? A.owed + dt : Math.max(0, A.owed - dt);
    if (Math.abs(dy) > 2.6 && A.side && dy * A.side < 0) dy += A.side * TAU;
    const hurry = flee || aim || helper;
    A.since += dt;
    if (!down && (!flee || Math.abs(dy) < 0.5)) {
      // Small errors are let be.
      if (moving) {
        if (Math.abs(dy) < 0.05) A.rest = true; else if (Math.abs(dy) > 0.16) A.rest = false;
        if (A.rest && !helper) dy = 0;
      } else if (!aim) {
        if (Math.abs(dy) < 0.04) A.rest = true; else if (Math.abs(dy) > 0.16) A.rest = false;
        if (A.rest) dy = 0;
      }
      // Not straight back again.
      if (A.dir && dy * A.dir < 0 && A.since < (moving ? BACK : 0.45)) {
        const e = Math.abs(dy);
        if (e < (hurry ? 0.25 : moving ? (A.now > 2.5 ? 0.5 : 0.8) : S.mode === 'fight' ? 1.0 : 1.6)) { if (!A.back) stats.kept++; A.back = true; dy = 0; }
      } else A.back = false;
    } else A.back = false;
    if (Math.abs(dy) > 0.3) A.side = dy > 0 ? 1 : -1;
    else if (Math.abs(dy) < 0.1) A.side = 0;

    let top = flee ? TOP_FLEE : Math.min(TOP_RUN, (moving ? TOP_RUN : hurry ? TOP_AIM : TOP_HALT) * A.own);
    let acc = flee ? ACC_FLEE : moving ? ACC_RUN : hurry ? ACC_AIM : ACC_HALT;
    if (!flee && !moving && helper && Math.abs(dy) > 0.6 && R.shot.t > 0.15) { top = 9; acc = 120; }
    if (moving && !flee && A.now > 2) {
      acc = 120;
      // Carried off sideways: he catches up.
      if (Math.abs(dy) > 0.6 && (!aside || A.danger || A.owed > 0.5)) { top = 6.4 + 8 * clamp((Math.abs(dy) - 0.6) / 0.5, 0, 1); acc = 200; }
      else if (Math.abs(A.spin) > TOP_RUN) acc = 170;
    }
    if (down) { top = run && M.u < 0.45 ? 6.4 : 0.9; acc = run && M.u < 0.45 ? 90 : 20; }
    if (M.lie && M.u <= 0 && !run && !aside && Math.abs(dy) > 0.6) { top = 6.4; acc = 100; }
    if (Math.abs(dy) < 0.004 && Math.abs(A.spin) < 0.3) { A.yaw += dy; A.spin = 0; A.rs[A.ri] = dy; A.rt[A.ri] = dt; A.ri = (A.ri + 1) & 7; }
    else {
      const n = dt > 0.05 ? Math.ceil(dt / 0.034) : 1, h = dt / n;
      let spin = A.spin, yaw = A.yaw;
      if (down && top < 1) spin = clamp(spin, -1.2, 1.2);
      const cap = Math.max(top, Math.abs(spin) - ACC_FLEE * dt);
      if (cap > top && !flee) top = cap;
      if (Math.abs(spin) > cap) spin = spin > 0 ? cap : -cap;
      for (let i = 0; i < n; i++) {
        const e = Math.abs(dy);
        if (e < 0.004 && Math.abs(spin) < 0.3) { yaw += dy; dy = 0; spin = 0; break; }
        const w = (dy > 0 ? 1 : -1) * Math.min(top, Math.sqrt(1.6 * acc * e), e * (moving ? 20 : 14));
        const lim = (w * spin < 0 || Math.abs(w) < Math.abs(spin) ? Math.max(acc * 1.3, 150) : acc) * h;
        spin += clamp(w - spin, -lim, lim);
        if (Math.abs(spin) > cap) spin = spin > 0 ? cap : -cap;
        let st = spin * h;
        if (st * dy > 0 && Math.abs(st) > e) { st = dy; spin = 0; }
        yaw += st; dy -= st;
      }
      let st = yaw - A.yaw;
      // No more than a man can turn in a fifth of a second, unless he is running backwards.
      if (!flee && moving && Math.abs(st) > TOP_RUN * dt) {
        const sg = st > 0 ? 1 : -1;
        let done = 0;
        for (let i = 0, t = dt; i < 8 && t < 0.2; i++) { const j = (A.ri - 1 - i) & 7; done += sg * A.rs[j]; t += A.rt[j]; }
        const most = Math.max(0, (Math.abs(dy) > 1 ? 2.6 : 1.28) - done);
        if (Math.abs(st) > most) { st = sg * most; spin = st / dt; }
      }
      yaw = A.yaw + st;
      A.rs[A.ri] = st; A.rt[A.ri] = dt; A.ri = (A.ri + 1) & 7;
      if (Math.abs(st) > 0.8 * dt) {
        const sg = st > 0 ? 1 : -1;
        if (sg !== A.dir) stats.turns++;
        A.dir = sg; A.since = 0;
      }
      A.yaw = yaw; A.spin = spin;
    }
    A.yaw = wrap(A.yaw);
    A.ran = moving;
    M.yaw = A.last = wrap(A.yaw - tw);
    return true;
  }

  function aimAt(S, M, P, was) {
    const R = S.trig;
    if (!R || !R.known || S.mode !== 'fight') return was;
    const ex = R.tx - (S.x + P.ox + P.dx + M.ex + M.sx), ez = R.tz - (S.z + P.oz + P.dz + M.ez + M.sz);
    return ex * ex + ez * ez < 4 ? was : yawOf(ex, ez);
  }

  /** The stepping clip of a halted man turning, or null. Leaves its time in A.phase. */
  function steps(M, c, T, dt) {
    const A = M.ab;
    if (!A || !A.on || !live()) return null;
    const free = !!c && !M.acting && M.u <= 0 && M.seat <= 0 && (!c.once || !!NAMES[c.name]) && c.name !== 'duck';
    const held = A.stepping && A.stepT < 0.45 && free && A.flee <= 0 && A.now < 1.9 && !M.S.Q.run;
    if (A.dodging && free && (held || (!A.danger && A.flee <= 0 && (A.stepping || A.stepOff >= 0.45) && A.now < 1.9 && (A.short || (A.now < 1 && (A.stepping || (Math.abs(wrap(A.goal - A.yaw)) > 1.5 && A.left > 1.2))))))) {
      const st = M.S.mode === 'fight' ? 'stand' : 'idle:' + M.idle;
      if (A.short) {
        const n2 = NAMES[st], sg = A.stepping || (A.dir < 0 ? -1 : 1), cl = n2 && T[n2[sg < 0 ? 1 : 0]];
        if (cl && (cl.at || !D.AirFight.table())) {
          if (!A.stepping) { A.stepping = sg; A.stepT = 0; A.phase = 0; A.still = 0; }
          A.stepT += dt; A.stepClip = cl;
          A.phase = (A.phase + dt * clamp(A.now, 0.6, 1.4)) % STEP_LEN;
          return cl;
        }
      }
      const out = stepping(M, A, T[st], T, dt, false);
      if (out) { A.stepClip = out; return out; }
      if (held) return holdStep(A, dt);
      return null;
    }
    if (held) return holdStep(A, dt);
    if (!A.dodging && free && !M.S.Q.run && NAMES[c.name] && ((A.jog > 0 && A.jog < 0.45) || (M.kick <= 0 && A.ran && A.driftT > 0.15 && A.now > 1.8 && (A.jog > 0 || (A.jogOff > 0.45 && A.stepOff > 0.45))))) {
      if (A.stepping) { A.stepping = 0; A.stepOff = 0; }
      A.jog += dt; A.phase = (A.phase + dt) % 0.79; return T[(M.S.hot > 0 ? 'rush' : 'run') + M.gait];
    }
    if (A.jog > 0) A.jogOff = 0; else A.jogOff += dt;
    A.jog = 0;
    const out = stepping(M, A, c, T, dt, A.ran);
    if (out) A.stepClip = out;
    return out;
  }
  function holdStep(A, dt) {
    A.stepT += dt;
    A.phase = (A.phase + dt * clamp(Math.max(Math.abs(A.spin) / STEP_RATE, A.now), 0.6, 1.4)) % STEP_LEN;
    return A.stepClip;
  }
  function stepping(M, A, c, T, dt, ran) {
    const sp = Math.abs(A.spin);
    const ok = c && !M.acting && M.u <= 0 && M.seat <= 0 && (M.kick <= 0 || (A.stepping && A.stepT < 0.45)) && !ran;
    const names = ok && NAMES[c.name], sg = A.spin > 0 ? 1 : -1, clip = names ? T[names[sg > 0 ? 0 : 1]] : null;
    if (!clip || (!clip.at && D.AirFight.table && D.AirFight.table())) { if (A.stepping) A.stepOff = 0; else A.stepOff += dt; A.stepping = 0; return null; }
    if (!A.stepping) {
      A.stepOff += dt;
      if (sp < 0.8 || Math.abs(wrap(A.goal - A.yaw)) < 0.2 || A.stepOff < 0.45) return null;
      A.stepping = sg; A.phase = 0; A.still = 0; A.stepT = 0;
    }
    A.stepT += dt;
    if (sp < 0.6 || sg !== A.stepping) {
      A.still += dt;
      if (A.still > 0.1 && A.stepT > 0.45) { A.stepping = 0; A.stepOff = 0; return null; }
      A.phase = (A.phase + dt * 0.5) % STEP_LEN;
      return T[names[A.stepping > 0 ? 0 : 1]];
    }
    A.still = 0;
    const was = Math.floor(A.phase / (STEP_LEN / 2));
    A.phase += dt * clamp(sp / STEP_RATE, 0.6, 1.4);
    if (Math.floor(A.phase / (STEP_LEN / 2)) !== was) stats.steps++;
    A.phase %= STEP_LEN;
    return clip;
  }

  /** A runner shielding himself from a blast turns as he would otherwise. */
  function shield(M, P, dt, run, was) {
    const S = M.S, aside = !run && !!P.b && !!P.b.go;
    if (!live() || !S || !S.Q || (!run && !aside)) { lost(M); return false; }
    M.yaw = was;
    const want = stride(S, M, P, P.b && P.b.face != null ? P.b.face : P.yaw, dt, run, aside, false);
    return turn(S, M, P, want, dt, run, aside, false, 9, null);
  }

  const api = (D.AirAbout = {
    off: false, baked: false, broken: false, lift: 0, stats, nominal, note, bake, stride, turn, steps, paced, pace, shield, lost, live,
    /** Have these poses ready before takeoff. They are baked with the others of js/fp/airfight.js. */
    prepare: (three, owner, ms) => !D.AirFight || !D.AirFight.prepare || D.AirFight.prepare(three, owner, ms),
    begin() { open = true; },
    leave() { open = false; epoch++; },
    reset() { epoch++; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
