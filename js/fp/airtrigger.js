/* global Dune2 */
/**
 * Who of a squad lets off its round, seen from the ornithopter.
 *
 * The game fires one round for the whole squad. Here it leaves from the barrel of a man
 * who can be firing it: on his feet or settled prone, facing the target, with no friend
 * in his line. While the first man is ducking, dodging a hull, halfway to the ground or
 * answering a blast, a mate keeps his rifle up and fires. When nobody can, the drawn
 * round waits a moment for one of them. Halted men turn to what they are shooting at.
 *
 * No man is moved by this. The squad's muzzle, the rounds kept for the inset and the
 * sound stay as they were. Presentation only. D.AirTrigger.off = true turns it off.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const HOLD = 0.85, HOLD_LINE = 0.6; // seconds a drawn round waits for a man, and for a clear line
  const FACE = 0.5, FACE_LOOSE = 0.66, BORE = 0.75, BORE_LOOSE = 1.0;
  const TURN = 5.5; // rad/s of a halted man turning to his target
  const TWIST = 0.75; // radians a runner may twist toward his target to let off a held round
  const TILE = 10;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  let seed = 218218;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const stats = { shots: 0, lead: 0, mate: 0, held: 0, late: 0, dropped: 0, forced: 0, forcedKill: 0, forcedRocket: 0, waited: 0, cleared: 0, retarget: 0, staggered: 0,
    judged: 0, lines: 0, lineTests: 0, looks: 0, why: {} };
  const squads = [];
  const cl = () => (D.AirClear && D.AirClear.live() ? D.AirClear : null);
  let waiting = [], nowAt = -1, beat = -9, clock = 0, frame = 0, now = 0, host = null, open = false, swept = 0;

  const live = () => !api.off && open && !!host && clock - beat < 0.5;
  const flat = (M) => (M.c ? D.AirFight.logic.flatOf(M.c, M.t) : 0);
  const xOf = (M, P, Q) => (M.drawn ? M.drawn[12] : Q.x + P.ox + P.dx + M.ex + M.sx);
  const zOf = (M, P, Q) => (M.drawn ? M.drawn[14] : Q.z + P.oz + P.dz + M.ez + M.sz);
  const yawOf = (M, P) => M.yaw + (P.w && P.w.turn ? P.w.turn : 0);
  const blast = (M) => !!((M.sh && M.sh.on && M.sh.t >= 0) || (M.c && M.c.sh));
  const dodging = (S, P) => !S.Q.run && !!P.b && !!P.b.go;
  const bore = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  const RESTING = /^(idle|habit|sit|rest)/;

  function of(S, u) {
    let R = S.trig;
    if (!R) {
      R = S.trig = { S, u, v: null, known: false, tx: 0, tz: 0, tgt: null, fired: -9, look: 0, owed: 0, ahead: -9, shot: null, shooter: 0, spare: -1, helper: -1,
        later: [0, 0, 0, 0], at: frame, listed: false, wait: [0, 0, 0, 0], ease: [0, 0, 0, 0], tw: [0, 0, 0, 0], rest: [false, false, false, false], dir: [0, 0, 0, 0], dirAt: [-9, -9, -9, -9], twOn: [false, false, false, false], shut: false, shutI: [false, false, false, false], shutAt: -9, ox: 0, oz: 0, head: 0 };
    }
    if (u) R.u = u;
    if (!R.listed) { R.listed = true; squads.push(R); }
    return R;
  }

  // ---------- readiness ----------
  /** Why man i cannot fire at (tx, tz) now, or ''. */
  function unable(S, i, tx, tz, loose) {
    stats.judged++;
    const M = S.men[i], P = S.Q.men[i], c = M && M.c;
    if (!c || !P) return 'gone';
    if (blast(M)) return 'blast';
    if (M.u > 0.04 && M.u < 0.96) return 'way';
    if (c.name === 'duck' || c.name.startsWith('hug') || (M.hug > 0 && M.u > 0.8) || (M.duck > 0 && M.duckIn <= 0.05)) return 'duck';
    if (RESTING.test(c.name) || M.seat > 0.05) return 'idle';
    const x = xOf(M, P, S.Q), z = zOf(M, P, S.Q), ex = tx - x, ez = tz - z, l = hyp(ex, ez) || 1;
    const a = yawOf(M, P), cos = -(Math.sin(a) * ex + Math.cos(a) * ez) / l;
    if (cos < Math.cos(loose ? FACE_LOOSE : FACE)) return 'facing';
    if (!loose) {
      if (M.acting) return 'busy';
      if (M.f && M.k < 0.5 && (M.f.sh || M.f.name === 'duck' || RESTING.test(M.f.name) || M.f.name.startsWith('hug'))) return 'raise';
    }
    const v = S.trig && S.trig.v;
    if (v && M.drawn && D.AirFight.bore && D.AirFight.bore(v, i, bore)) {
      const bx = tx - bore.x, bz = tz - bore.z, bl = hyp(bx, bz) || 1, bh = hyp(bore.dx, bore.dz);
      if (bh < 0.5 || (bore.dx * bx + bore.dz * bz) / (bl * bh) < Math.cos(loose ? BORE_LOOSE : BORE)) return 'rifle';
    }
    return '';
  }

  // ---------- friends in the line ----------
  const friends = [], hulls = [], spot = {};
  function gather(R, tx, tz) {
    friends.length = 0; hulls.length = 0;
    const ax = R.S.x, az = R.S.z, ex = tx - ax, ez = tz - az, l = hyp(ex, ez) || 1, ux = ex / l, uz = ez / l, own = R.u.owner;
    for (let i = 0; i < squads.length; i++) {
      const o = squads[i], T = o.S;
      if (T.dead || !o.u || o.u.owner !== own || frame - o.at > 3) continue;
      const x = T.x - ax, z = T.z - az, t = x * ux + z * uz;
      if (t > -14 && t < l + 14 && Math.abs(x * uz - z * ux) < 14) friends.push(T);
    }
    const B = D.AirBerth;
    if (B && B.live && B.live() && B.kit) {
      B.kit.about(ax + ex / 2, az + ez / 2, l / 2 + 8, hulls);
      let n = 0;
      for (let i = 0; i < hulls.length; i++) {
        const H = hulls[i], w = H.v;
        if (!w || w === R.tgt || hyp(H.x - tx, H.z - tz) < 6) continue;
        if (!H.wreck && (w.u ? w.u.owner : w.owner) !== own) continue;
        hulls[n++] = H;
      }
      hulls.length = n;
    }
  }
  function crosses(H, x, z, ux, uz, L) {
    const px = (x - H.x) * H.c + (z - H.z) * H.s, pz = (z - H.z) * H.c - (x - H.x) * H.s, dx = ux * H.c + uz * H.s, dz = uz * H.c - ux * H.s;
    let a = 0, b = L;
    for (let k = 0; k < 2; k++) {
      const p = k ? pz : px, q = k ? dz : dx, r = (k ? H.w : H.l) * 0.95;
      if (Math.abs(q) < 1e-6) { if (Math.abs(p) > r) return false; continue; }
      const t1 = (-r - p) / q, t2 = (r - p) / q;
      a = Math.max(a, Math.min(t1, t2)); b = Math.min(b, Math.max(t1, t2));
    }
    return a <= b;
  }
  /** 2 when a friend stands in man i's line, 1 when a wreck does, else 0. */
  function line(S, i, tx, tz) {
    stats.lines++;
    const M = S.men[i], x = xOf(M, S.Q.men[i], S.Q), z = zOf(M, S.Q.men[i], S.Q);
    const l = hyp(tx - x, tz - z) || 1, ux = (tx - x) / l, uz = (tz - z) / l, lying = flat(M) > 0.55;
    for (let k = 0; k < friends.length; k++) {
      const T = friends[k];
      for (let j = 0; j < T.men.length; j++) {
        const O = T.men[j];
        if (O === M || !O.c) continue;
        stats.lineTests++;
        const ox = xOf(O, T.Q.men[j], T.Q) - x, oz = zOf(O, T.Q.men[j], T.Q) - z, al = ox * ux + oz * uz;
        if (al < 0.5 || al > l - 2.4 || Math.abs(ox * uz - oz * ux) > 0.65) continue;
        if (lying || flat(O) < 0.65) return 2;
      }
    }
    let r = 0;
    for (let k = 0; k < hulls.length; k++) {
      stats.lineTests++;
      const H = hulls[k];
      if (!crosses(H, x, z, ux, uz, l - 2)) continue;
      if (!H.wreck) return 2;
      r = 1;
    }
    return r;
  }

  let picked = 0, leadShut = false;
  /** The man who should fire, or -1. `picked` is left at what stands in his line. */
  function choose(R, tx, tz, loose) {
    const S = R.S;
    let best = -1, bs = 1e9, looked = false;
    picked = 0; leadShut = false;
    for (let i = 0; i < S.men.length; i++) {
      if (unable(S, i, tx, tz, loose)) continue;
      const M = S.men[i], P = S.Q.men[i];
      let sc = i * 0.15;
      if (!M.c.once) sc += 0.6;
      if (dodging(S, P)) sc += 0.8;
      if (M.acting) sc += 0.3;
      if (sc >= bs) continue;
      if (!looked) { looked = true; gather(R, tx, tz); }
      const no = line(S, i, tx, tz);
      if (!i) leadShut = no === 2;
      sc += no === 2 ? 3 : no * 0.8;
      if (sc < bs) { bs = sc; best = i; picked = no; }
    }
    return best;
  }
  /** The least unlikely man, when the round cannot wait. */
  function least(R, tx, tz) {
    const S = R.S;
    let best = 0, bs = 1e9;
    gather(R, tx, tz);
    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i], P = S.Q.men[i];
      if (!M.c) continue;
      const err = Math.abs(wrap(yawOf(M, P) - Math.atan2(-(tx - xOf(M, P, S.Q)), -(tz - zOf(M, P, S.Q)))));
      let sc = err * 2 + i * 0.1;
      if (blast(M)) sc += 6 + (M.sh && M.sh.down ? 4 : 0);
      if (M.u > 0.04 && M.u < 0.96) sc += 1.5 + Math.min(M.u, 1 - M.u) * 3;
      if (M.c.name === 'duck' || M.hug > 0) sc += 1.5;
      if (RESTING.test(M.c.name)) sc += 1;
      if (line(S, i, tx, tz) === 2) sc += 1;
      if (sc < bs) { bs = sc; best = i; }
    }
    return best;
  }

  // ---------- in the squad's update ----------
  /** The squad has fired. True when the recoil is left to be given here. */
  function fired(S, u) {
    if (!live() || !u || u.pilot || !S.men[0].c) return false;
    const R = of(S, u);
    for (let i = 0; i < S.men.length; i++) { R.later[i] = S.men[i].shotIn; R.wait[i] = 0; S.men[i].shotIn = -1; }
    R.later[0] = 0.3 + 0.3 * rnd();
    if (clock - R.ahead < 0.4) { R.ahead = -9; if (!R.shot) kicks(R, R.shooter); }
    else { R.ahead = -9; R.owed = 1; }
    R.look = 0;
    return true;
  }
  function kicks(R, k) {
    const S = R.S;
    let j = 1;
    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i];
      if (i === k) { M.shotIn = 0; continue; }
      M.shotIn = Math.max(0.25, R.later[j++] || 0.5);
      R.wait[i] = 0;
    }
  }
  function restore(R) {
    const S = R.S;
    for (let i = 0; i < S.men.length; i++) S.men[i].shotIn = i ? R.later[i] : 0;
    if (S.shOn && D.AirShock) S.men[D.AirShock.shooter(S)].shotIn = 0;
    R.owed = 0;
  }

  function look(R, Q) {
    stats.looks++;
    const u = R.u, o = u.order, g = D.Loop && D.Loop.game;
    if (R.shot) { R.tx = R.shot.to.x; R.tz = R.shot.to.z; R.known = true; return; }
    const e = g && o && o.type === 'attack' && o.targetId != null && D.Entities && D.Entities.getById ? D.Entities.getById(g, o.targetId) : null;
    const t = R.tgt, recent = clock - R.fired < Math.max(3, (R.S.gap || 1) + 1.2);
    if (recent && !(t && t.u && t.u.hp <= 0)) {
      if (t && t.obj) { R.tx = t.obj.position.x + R.ox; R.tz = t.obj.position.z + R.oz; }
      // The squad has turned to somebody else.
      const turned = Math.abs(wrap((Q.head != null ? Q.head : Q.men[0].yaw) - R.head));
      const off = Math.abs(wrap(Math.atan2(-(R.tx - Q.x), -(R.tz - Q.z)) - (Q.head != null ? Q.head : Q.men[0].yaw)));
      if (clock - R.fired < 0.6 || off < 0.6) R.head = Q.head != null ? Q.head : Q.men[0].yaw;
      R.known = Q.run || clock - R.fired < 0.6 || off < 0.6 || turned < (R.known ? 0.7 : 0.5);
      if (R.known) return;
    }
    if (R.known && !Q.run && clock - R.fired < 1.2 && Math.abs(wrap((Q.head != null ? Q.head : Q.men[0].yaw) - R.head)) < 0.5) return;
    R.known = false;
    if (e && e.hp > 0) {
      const c = e.tileW != null && D.Entities.buildingCenter ? D.Entities.buildingCenter(e) : e;
      if (!Number.isFinite(c.x + c.y)) return;
      const off = Math.abs(wrap(Math.atan2(-(c.x * TILE - Q.x), -(c.y * TILE - Q.z)) - (Q.head != null ? Q.head : Q.men[0].yaw)));
      if (!Q.run && off > 0.6) return;
      R.tx = c.x * TILE; R.tz = c.y * TILE; R.known = true;
      return;
    }
    // The nearest enemy he is likely to fire at.
    if (!Q.run || !g || !g.units || R.S.cd > 0.8) return;
    let bd = 36 * 36;
    for (let i = 0; i < g.units.length; i++) {
      const o = g.units[i];
      if (o.owner === u.owner || o.hp <= 0 || o.owner == null) continue;
      const dx = o.x * TILE - Q.x, dz = o.y * TILE - Q.z, dd = dx * dx + dz * dz;
      if (dd < bd) { bd = dd; R.tx = o.x * TILE; R.tz = o.y * TILE; R.known = true; }
    }
  }

  /** Before the men are posed: who keeps ready. */
  function squad(S, Q, u, dt, fresh, cd) {
    if (!live()) { if (S.trig && S.trig.owed) restore(S.trig); return; }
    if (!u) return;
    const R = of(S, u);
    R.at = frame;
    if (fresh) { R.known = false; R.look = 0; R.fired = -9; R.spare = R.helper = -1; R.ease.fill(0); R.tw.fill(0); R.twOn.fill(false); R.dirAt.fill(-9); }
    if (R.owed && ++R.owed > 2) restore(R); // never drawn
    if (R.shot && R.shot.t === 0 && clock - R.fired > 0.5) end(R.shot);
    if (R.ahead >= 0 && clock - R.ahead > 0.4) R.ahead = -9;
    if (S.mode === 'idle' && !R.shot && !R.owed) { R.spare = R.helper = -1; if (S.mode === 'idle') R.known = false; return; }
    if ((R.look -= dt) <= 0 || R.shot) { R.look = 0.2; look(R, Q); }
    const soon = cd > 0 && cd < 0.7;
    if (!soon && !R.shot) { R.spare = R.helper = -1; R.shut = false; return; }
    const tx = R.known ? R.tx : Q.x - Math.sin(Q.men[0].yaw) * 20, tz = R.known ? R.tz : Q.z - Math.cos(Q.men[0].yaw) * 20;
    const L = S.men[0], P = Q.men[0];
    const away = blast(L) || (L.sh && L.sh.on) || (L.u > 0.04 && L.u < 0.96) || L.duck > 0 || L.hug > 0 || L.turnUp || dodging(S, P) || Q.run ||
      (L.lie && L.u <= 0.04) || Math.abs(wrap(yawOf(L, P) - Math.atan2(-(tx - xOf(L, P, Q)), -(tz - zOf(L, P, Q))))) > 0.6;
    const again = R.known && clock - R.shutAt > 0.25;
    if (again) { R.shutAt = clock; gather(R, tx, tz); R.shut = line(S, 0, tx, tz) === 2; }
    if (!R.shot && !away && !R.shut) { R.spare = R.helper = -1; return; }
    if (R.known && R.shut && again) for (let i = 0; i < S.men.length; i++) R.shutI[i] = i && S.men[i].c ? line(S, i, tx, tz) === 2 : R.shut;
    // One mate keeps ready, the one nearest to it.
    let best = -1, bs = 1e9;
    for (let i = 0; i < S.men.length; i++) {
      if (!i && !R.shot && !Q.run) continue;
      const M = S.men[i], O = Q.men[i];
      let sc = i * 0.1 + (i === R.spare ? -0.8 : 0);
      if (blast(M) || (M.sh && M.sh.on)) sc += 5;
      if (dodging(S, O)) sc += 3;
      if (M.u > 0.04 && M.u < 0.96) sc += 1 + Math.min(M.u, 1 - M.u) * 2;
      if (M.duck > 0 || M.hug > 0) sc += 1.5 + Math.max(M.duck, M.hug);
      sc += Math.abs(wrap(yawOf(M, O) - Math.atan2(-(tx - xOf(M, O, Q)), -(tz - zOf(M, O, Q)))));
      if (R.known && R.shut && R.shutI[i]) sc += 1.2;
      if (sc < bs) { bs = sc; best = i; }
    }
    R.spare = best;
    R.helper = R.shot || (Q.run && cd < (D.AirAbout && D.AirAbout.live() ? 0.7 : 0.5)) ? best : -1;
    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i];
      if ((i && i !== best) || (M.sh && M.sh.on)) continue;
      // Let the round go before lying down of his own accord.
      if (M.lie && M.u <= 0 && !M.dive && M.wait < 0.08 && (!R.shot || R.shot.t < 0.6)) M.wait = 0.08;
      if (!R.shot || i !== best) continue;
      if (M.u > 0 && M.u < 1 && !M.dive) {
        if (M.lie && !M.turnUp) M.u = Math.min(1, M.u + dt * 0.8);
        else M.u = Math.max(0, M.u - dt * 0.8);
      }
    }
  }

  /** Seconds until man M may have to fire. */
  function due(S, M, cd, was) {
    const R = S.trig;
    if (!R || !live()) return was;
    // A mate hugging the ground after a blast stays there, unless nobody else is left to fire.
    if (M.i && M.hug > 0 && M.u >= 0.8 && !(R.shot && M.i === R.spare && R.shot.t > 0.5)) return was;
    if (R.shot) return 0.05;
    if (M.i && M.i === R.spare && cd > 0) return Math.min(cd, M.shotIn >= 0 ? M.shotIn : 9);
    return was;
  }

  /** Whether a mate's later kick should wait a little for him to be ready. */
  function later(S, M, dt) {
    const R = S.trig;
    if (!R || !live() || M.shotIn <= 0 || M.shotIn > dt || !R.known || M.i === R.shooter) return false;
    if (R.wait[M.i] > 0.7) return false;
    if (!unable(S, M.i, R.tx, R.tz, true)) return false;
    R.wait[M.i] += dt;
    return true;
  }

  /** Facing of man M. Halted men look at what they shoot at. */
  function face(S, M, P, want, dt, aside) {
    const R = S.trig;
    if (!R) return want;
    R.ease[M.i] = 0;
    const k = M.i, run = !!S.Q.run;
    if (!live() || aside || (!run && P.b && P.b.face != null) || (M.sh && M.sh.on)) {
      R.twOn[k] = false;
      if (!live() || !R.tw[k] || (M.sh && M.sh.on)) { R.tw[k] = 0; return want; }
      R.tw[k] += clamp(-R.tw[k], -3 * dt, 3 * dt);
      return want + R.tw[k];
    }
    if (S.mode === 'fight' && !run) R.ease[k] = 1;
    const ex = R.tx - (S.x + P.ox + P.dx + M.ex + M.sx), ez = R.tz - (S.z + P.oz + P.dz + M.ez + M.sz);
    if (!R.known || ex * ex + ez * ez < 4) {
      if (!run) {
        R.tw[k] = 0; R.twOn[k] = false;
        if (!R.ease[k]) return want;
        const d = Math.abs(wrap(want - M.yaw));
        if (d < 0.06) R.rest[k] = true; else if (d > 0.18) R.rest[k] = false;
        return R.rest[k] ? M.yaw : steady(R, M, want, false);
      }
      R.twOn[k] = false;
      return twist(R, k, 0, want, dt);
    }
    const to = Math.atan2(-ex, -ez) - (P.w && P.w.turn ? P.w.turn : 0);
    if (run) {
      const d = wrap(to - want), ad = Math.abs(d), was = R.twOn[k];
      const on = (R.helper === k || (was && (R.shooter === k || R.tw[k] !== 0) && clock - R.fired < 0.8)) && ad < TWIST + (was ? 0.65 : 0.55) && (ad > 0.3 || was);
      R.twOn[k] = on;
      let goal = on ? clamp(d, -TWIST, TWIST) : 0;
      if (on && was && Math.abs(goal - R.tw[k]) < 0.12) goal = R.tw[k];
      R.ease[k] = 0;
      return twist(R, k, goal, want, dt);
    }
    R.tw[k] = 0; R.twOn[k] = false;
    if (S.mode !== 'fight') return want;
    // Room to lie down was found along his place's facing.
    const aim = M.lie || M.u > 0 ? P.yaw + clamp(wrap(to - P.yaw), -0.55, 0.55) : to;
    const d = Math.abs(wrap(aim - M.yaw));
    if (d < 0.04) R.rest[k] = true; else if (d > (R.shot ? 0.14 : 0.25)) R.rest[k] = false;
    return R.rest[k] ? M.yaw : steady(R, M, aim, !!R.shot);
  }
  function twist(R, k, goal, want, dt) {
    const d = goal - R.tw[k], sg = d < 0 ? -1 : 1;
    if (!d || (R.dir[k] === -sg && clock - R.dirAt[k] < 0.35 && Math.abs(d) < 0.4)) return want + R.tw[k];
    if (Math.abs(d) > 0.02) { R.dir[k] = sg; R.dirAt[k] = clock; }
    R.tw[k] += clamp(d, -3.5 * dt, 3.5 * dt);
    return want + R.tw[k];
  }
  /** He does not swing straight back from the way he has just turned. */
  function steady(R, M, aim, hurry) {
    const k = M.i, d = wrap(aim - M.yaw), sg = d < 0 ? -1 : 1;
    if (R.dir[k] === -sg && clock - R.dirAt[k] < 0.35 && Math.abs(d) < (hurry ? 0.4 : 0.8)) return M.yaw;
    if (Math.abs(d) > 0.05) { R.dir[k] = sg; R.dirAt[k] = clock; }
    return aim;
  }
  /** How far he may turn this frame. */
  function limit(S, M, lim, d, dt) {
    const R = S.trig;
    if (!R || !R.ease[M.i] || !live() || M.u > 0.3) return lim;
    return Math.min(lim, Math.min(TURN, Math.abs(d) * 7 + 0.8) * dt);
  }

  // ---------- the drawn round ----------
  function setMan(W, k) {
    const B = W.B, C = W.tgt.obj.crowd, T = D.FPAirRounds.squadOf(W.tgt) || (C && C.fight);
    if (!T || !T.men[k] || !T.men[k].c) return false;
    const c = D.FPAirRounds.chestOf(W.tgt, T, k, host.cam());
    if (!Number.isFinite(c.x + c.y + c.z)) return false;
    const dx = c.x - B.man.x, dz = c.z - B.man.z;
    B.man.x = c.x; B.man.y = c.y; B.man.z = c.z;
    B.trigMan = k;
    shift(W, dx, dz);
    return true;
  }
  function shift(W, dx, dz) {
    const B = W.B;
    if (B.kicks) for (const q of B.kicks) { q.x += dx; q.z += dz; }
    W.to.x += dx; W.to.z += dz;
    W.to.y = host.ground(W.to.x, W.to.z, W.to.y - 0.1) + 0.1;
  }
  function follow(W) {
    const B = W.B;
    if (B.man) return setMan(W, B.trigMan);
    if (B.spots) { D.FPAirRounds.place(B.spots[0], W.to); return true; }
    if (B.held) { D.FPAirRounds.place(B.held, W.to); return true; }
    return true;
  }
  /** Another man of the squad fired at, whom this one can reach past his friends. */
  function another(W, loose) {
    const B = W.B, T = D.FPAirRounds.squadOf(W.tgt);
    if (B.spots && B.spots.length > 1) {
      for (let k = 1; k < B.spots.length; k++) {
        const c = D.FPAirRounds.place(B.spots[k], spot), i = choose(W.R, c.x, c.z, loose);
        if (i < 0 || picked === 2) continue;
        const o = B.spots[0]; B.spots[0] = B.spots[k]; B.spots[k] = o;
        W.to.x = c.x; W.to.y = c.y; W.to.z = c.z;
        if (W.tr) W.tr.held = B.spots[0];
        stats.retarget++;
        return i;
      }
      return -1;
    }
    if (!B.man || !T || T.men.length < 2) return -1;
    const R = W.R, k0 = B.trigMan, ox = W.to.x - B.man.x, oz = W.to.z - B.man.z;
    for (let j = 1; j < T.men.length; j++) {
      const k = (k0 + j) % T.men.length, c = D.FPAirRounds.chestOf(W.tgt, T, k, host.cam());
      const i = choose(R, c.x + ox, c.z + oz, loose);
      if (i >= 0 && picked < 2 && setMan(W, k)) { stats.retarget++; return i; }
    }
    return -1;
  }

  /** For airrounds.js: the round is about to be drawn. Sets B.trig to the man, or -1 while it waits. */
  function take(B, S, tgt, to, dur, h, f, g) {
    const v = B.src;
    if (!live() || !S.trig || !S.trig.listed || !v.u || v.u.pilot || frame - S.trig.at > 3 || (B.kind !== 'bullet' && B.kind !== 'rocket')) return;
    host = h;
    const R = of(S, v.u);
    R.v = v;
    if (R.shot) { follow(R.shot); end(R.shot); }
    const kill = !!tgt && ((tgt.u && tgt.u.hp <= 0) || !!(tgt.obj && tgt.obj.crowd && tgt.obj.crowd.dead >= 0) || !!(tgt.obj && tgt.obj.crowd && tgt.obj.crowd.fight && tgt.obj.crowd.fight.dead));
    const W = { R, B, tgt, to, dur, t: 0, tr: null, flash: null, strikes: [], state: 'wait', min: 0, i: -1, loose: false,
      clOn: false, clKill: false, clWhy: '', clTgt: null, clGone: false, clX: 0, clZ: 0, clTo: null, clGhost: false, clBy: -1 };
    B.clMoved = false; B.clHit = '';
    if (cl()) D.AirClear.note(W, f, g, kill, h.world ? h.world() : null);
    R.tgt = tgt; R.fired = clock; R.look = 0; R.shutAt = -9;
    if (tgt && tgt.obj) { R.ox = to.x - tgt.obj.position.x; R.oz = to.z - tgt.obj.position.z; }
    R.tx = to.x; R.tz = to.z; R.known = true; R.head = S.Q.head != null ? S.Q.head : S.Q.men[0].yaw;
    stats.shots++;
    if (nowAt !== frame) { nowAt = frame; now = 0; }
    const must = kill || (!B.mine && !B.held && !(B.kind === 'rocket' && B.hit !== 'armor' && host.burst && host.burst()));
    let i = choose(R, to.x, to.z, false);
    if (i >= 0 && picked === 2) {
      let j = another(W, false), j2;
      if (j < 0) { j2 = choose(R, to.x, to.z, true); if (j2 >= 0 && picked < 2) j = j2; else if (j2 >= 0) j = another(W, true); }
      if (j >= 0) i = j; else { i = choose(R, to.x, to.z, false); }
    }
    if (i < 0 && must) { i = choose(R, to.x, to.z, true); if (i < 0) i = another(W, true); }
    if (i < 0) {
      const why = unable(S, 0, to.x, to.z, false);
      stats.why[why] = (stats.why[why] || 0) + 1;
    }
    if (i < 0 && must) { i = least(R, to.x, to.z); stats.forced++; if (kill) stats.forcedKill++; else stats.forcedRocket++; }
    if (i >= 0 && !must && picked === 2) i = -1;
    if (i >= 0 && !must && now >= 2) { i = -1; W.min = 0.04 + 0.1 * rnd(); stats.staggered++; }
    B.trigW = W;
    if (i >= 0) { release(W, i, true); return; }
    B.trig = -1;
    R.shot = W;
    if (!W.min) stats.held++;
    if (R.owed) R.owed = 0; else R.ahead = clock;
    waiting.push(W.clOn && cl() && (!W.min || W.clKill) ? early(W) : W);
  }
  /** The drawn round leaves now. What would have waited is kept, so that the men move as before. */
  function early(W) {
    const R = W.R, B = W.B;
    let i = choose(R, W.to.x, W.to.z, false), j = -1;
    if (W.clKill) { if (i < 0) i = choose(R, W.to.x, W.to.z, true); if (i < 0) i = least(R, W.to.x, W.to.z); }
    else if (i < 0 || now >= 2 || !D.AirClear.blocked(W, i)) return W;
    const G = ghostOf(W);
    j = D.AirClear.solve(W, i, W.clKill, W.clKill, host);
    if (j < 0) return W;
    W.state = 'go'; W.i = j; B.trig = j;
    G.clBy = j;
    R.shot = G;
    return G;
  }
  function ghostOf(W) {
    const B = Object.assign({}, W.B);
    if (B.spots) B.spots = B.spots.slice();
    if (B.kicks) B.kicks = B.kicks.map((q) => ({ x: q.x, z: q.z }));
    if (B.man) B.man = Object.assign({}, B.man);
    const G = Object.assign({}, W, { B, to: { x: W.to.x, y: W.to.y, z: W.to.z }, tr: null, flash: null, strikes: [], clGhost: true, clOn: false, clBy: -1 });
    return G;
  }
  function release(W, i, at) {
    const R = W.R;
    let j = i;
    if (W.clOn && cl()) { const c = D.AirClear.solve(W, i, !at, true, host); if (c >= 0) j = c; }
    if (W.clGhost) j = W.clBy >= 0 ? W.clBy : i;
    W.state = 'go'; W.i = j; W.B.trig = j;
    if (R.shot === W) R.shot = null;
    if (j) stats.mate++; else stats.lead++;
    if (j && leadShut && picked < 2) stats.cleared++;
    if (W.t > 0) { stats.late++; stats.waited += W.t; }
    now++;
    R.shooter = i;
    if (at) {
      if (R.owed) { R.owed = 0; kicks(R, i); } else R.ahead = clock;
      return;
    }
    if (R.ahead < 0) { R.owed = 0; kicks(R, i); }
    if (W.clGhost) return;
    host.loose(W);
    if (api.seen) api.seen(W.B.src, R.S, j, W.to.x, W.to.z, W.B, W.tr);
  }
  function end(W) {
    const R = W.R;
    if (W.state !== 'wait') return;
    if (R.S.dead || R.u.hp <= 0 || frame - R.at > 3 || D.FPAirRounds.squadOf(W.B.src) !== R.S) { drop(W); return; }
    if (W.clOn && cl() && D.AirClear.gone(W)) { drop(W); W.clGhost = true; W.clOn = false; W.state = 'wait'; R.shot = W; }
    let i = choose(R, W.to.x, W.to.z, true);
    if (i >= 0 && picked === 2) { const j = another(W, true); i = j >= 0 ? j : choose(R, W.to.x, W.to.z, true); }
    if (i < 0) { i = least(R, W.to.x, W.to.z); stats.forced++; }
    release(W, i, false);
    if (W.clGone) W.state = 'drop';
  }
  function drop(W) {
    W.state = 'drop';
    if (W.R.shot === W) W.R.shot = null;
    if (W.clGhost) return;
    stats.dropped++;
    host.drop(W);
    if (api.seen) api.seen(W.B.src, W.R.S, -1, W.to.x, W.to.z, W.B, null);
  }

  /** Every frame, before the rounds move on. */
  function update(dt) {
    if (nowAt !== frame) { nowAt = frame; now = 0; }
    beat = clock;
    if (!waiting.length) return;
    let n = 0;
    for (let k = 0; k < waiting.length; k++) {
      let W = waiting[k];
      const R = W.R;
      if (W.state !== 'wait') continue;
      W.t += dt;
      if (R.S.dead || R.u.hp <= 0 || frame - R.at > 3 || D.FPAirRounds.squadOf(W.B.src) !== R.S) { drop(W); continue; }
      if (W.clOn && cl() && D.AirClear.gone(W)) {
        drop(W);
        const G = ghostOf(W);
        G.state = 'wait'; G.clGone = false;
        R.shot = G;
        W = waiting[k] = G;
      }
      if (!follow(W) || (W.tgt && W.tgt.u && W.tgt.u.hp <= 0) || api.off) { end(W); continue; }
      if (W.t < W.min) { waiting[n++] = W; continue; }
      const loose = W.t > (W.B.mine ? HOLD * 0.4 : 0.15);
      let i = choose(R, W.to.x, W.to.z, loose);
      if (i < 0 && loose) i = another(W, true);
      if (i >= 0 && picked === 2) {
        const j = another(W, loose);
        if (j >= 0) i = j; else if (W.t < (W.B.mine || (D.AirAbout && D.AirAbout.live()) ? HOLD_LINE : 0.3)) i = -1; else i = choose(R, W.to.x, W.to.z, loose);
      }
      if (i >= 0 && now < 2) { release(W, i, false); continue; }
      if (i >= 0 && W.t >= HOLD && W.t < HOLD + 0.2) { waiting[n++] = W; continue; }
      if (W.t >= (W.B.mine ? HOLD : 0.5)) { end(W); continue; }
      waiting[n++] = W;
    }
    waiting.length = n;
  }

  function clear() {
    for (const W of waiting) if (W.R.shot === W) W.R.shot = null;
    waiting.length = 0;
    for (const R of squads) { if (R.owed) restore(R); R.ahead = -9; R.shot = null; R.spare = R.helper = -1; }
    if (D.AirClear) D.AirClear.clear();
  }

  const api = (D.AirTrigger = {
    off: false, stats, HOLD, unable, fired, squad, due, later, face, limit, take, update, clear, seen: null,
    bind(h) { host = h; },
    begin() { frame++; open = true; },
    end(dt) {
      clock += dt;
      if (clock - swept > 1) {
        swept = clock;
        let n = 0;
        for (const R of squads) {
          if (R.S.dead || frame - R.at > 60) { R.listed = false; continue; }
          squads[n++] = R;
        }
        squads.length = n;
      }
    },
    leave() { clear(); for (const R of squads) R.listed = false; squads.length = 0; open = false; },
    /** The squad view, so that the barrel can be judged. */
    drawn(S, v) { if (S.trig) S.trig.v = v; },
    held: () => { let n = 0; for (const W of waiting) if (!W.clGhost) n++; return n; },
    waiting: (S) => !!(S.trig && S.trig.shot),
    count: () => squads.length,
    reseed(s) {
      seed = 218218 + (s || 0);
      clear();
      for (const k in stats) if (typeof stats[k] === 'number') stats[k] = 0;
      stats.why = {};
      for (const R of squads) { R.known = false; R.fired = -9; R.tgt = null; }
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
