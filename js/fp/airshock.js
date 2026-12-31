/* global Dune2 */
/**
 * Soldiers caught by a big blast, seen from the ornithopter.
 *
 * Close to an exploding tank or a heavy shell a man is knocked off his feet, onto his
 * back or his face. A little further off he dives away or staggers, and further still he
 * throws an arm across his face. Mates answer differently and in their own time. They get
 * up and go back to the fight, and those beside a fresh wreck run clear of it for a while.
 *
 * The poses are taken from js/fp/shock.js and kept in the table of js/fp/airfight.js.
 * A thrown man moves in the shift of js/fp/airberth.js, so hulls, stones and shots keep
 * track of him. Each reaction earns him a rest, longer the more often he has been hit,
 * so that a barrage does not pin him. Presentation only. World meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const KINDS = {
    tank: { core: 3, R: 17, big: 2, p: 1 },
    boom: { core: 1, R: 15, big: 2, p: 1 },
    building: { core: 12, R: 20, big: 1.5, p: 1 },
    heavy: { core: 0, R: 13, big: 1, p: 1 },
    shell: { core: 0, R: 10, big: 0.6, p: 0.85 },
  };
  const BURN = 8, CLEAR = 4.4;
  const MOST = 44, MOST_DOWN = 22, PLANS = 16;
  const TILE = 10;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
  const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
  let seed = 213213;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + (b - a) * rnd();

  const stats = { knock: 0, dive: 0, stagger: 0, shield: 0, hug: 0, fled: 0, rested: 0, capped: 0, cramped: 0, stuck: 0, cut: 0, up: 0 };

  // ---------- poses ----------
  // name, kind, back, way thrown in his frame (x, z; he faces -z), stance, variant
  const POSES = [
    ['sh:kb0', 'knock', true, 0, 1, 'stand', 0], ['sh:kb1', 'knock', true, 0, 1, 'stand', 1],
    ['sh:kf0', 'knock', false, 0, -1, 'stand', 0], ['sh:kf1', 'knock', false, 0, -1, 'stand', 1],
    ['sh:d0', 'dive', false, 0, -1, 'stand', 0], ['sh:d1', 'dive', false, 0, -1, 'stand', 1],
    ['sh:gb', 'stagger', true, 0, 1, 'stand', 0], ['sh:gf', 'stagger', false, 0, -1, 'stand', 1],
    ['sh:gl', 'stagger', false, -1, 0, 'stand', 0], ['sh:gr', 'stagger', false, 1, 0, 'stand', 1],
  ];
  for (const s of ['stand', 'crouch', 'kneel', 'heel']) for (let i = 0; i < 2; i++) POSES.push(['sh:s:' + s + i, 'shield', false, i ? -0.8 : 0.8, 0.6, s, i]);
  POSES.push(['sh:r0', 'shield', false, 0.8, 0.6, 'run', 0], ['sh:r1', 'shield', false, -0.8, 0.6, 'run', 1]);
  const SPAN = { knock: [0.5, 0.8, 1.2], dive: [0.55, 0.8, 1.1], stagger: [0.55, 0.1, 0.45], shield: [0.18, 0.55, 0.5] };
  const STAG = 0.85; // how far a stagger carries him, in his own meters

  const flatAt = (c, t) => {
    if (c.sh !== 'knock' && c.sh !== 'dive') return c.lie;
    const a = c.fall, b = c.fall + c.lieFor;
    return t < a ? ease(t / a) : t < b ? 1 : 1 - ease((t - b) / (c.rise * 0.7));
  };

  /** The layout of these poses in the table of js/fp/airfight.js. */
  function nominal(clips) {
    for (const [name, sh, back, x, z, st] of POSES) {
      const [fall, lieFor, rise] = SPAN[sh], down = sh === 'knock' || sh === 'dive', run = st === 'run';
      clips[name] = { name, at: 0, n: 2, dur: run ? 0.79 : fall + lieFor + rise, once: !run, sh, back, fall, lieFor, rise, dx: x, dz: z,
        hip: down ? 0.15 : 0.7, head: down ? 0.2 : 1.1, lie: down ? 1 : 0.25, cx: 0, cz: 0, tip: [0, 1, -0.8], axis: 0 };
    }
    clips['sh:slumpB'] = { name: 'sh:slumpB', at: 0, n: 2, dur: 0.6, once: true, kind: 'slump', dx: 0, dz: 1, go: 0.05, land: 0.4, hip: 0.15, head: 0.15, lie: 1, cx: 0, cz: 0, tip: [0, 0.2, -0.8], hip0: 0.16, axis: 0 };
    return clips;
  }

  /** Record the poses from private tank-view soldiers, a little at a time. */
  function* bake(K) {
    const S = D.FPShock, job = record(K);
    if (!S || !S.swap) { yield* job; return; }
    // The tank view's blasts and men are left as they were.
    let own = {};
    for (;;) {
      const was = S.swap(own);
      let r;
      try { r = job.next(); } finally { own = S.swap(was); }
      if (r.done) return;
      yield;
    }
  }
  function* record(K) {
    const S = D.FPShock, I = D.FPIdle;
    if (!S || !S.blast) { api.broken = true; return; }
    const was = Object.assign({}, S.stats);
    const force = (A, kind, x, z, dist, blast) => {
      const F = A.s.idle.fight, pin = F.pin, gp = F.gnd && F.gnd.pin, f0 = S.force, on0 = S.on;
      S.force = kind; S.on = true; F.pin = null;
      if (F.gnd) F.gnd.pin = false;
      try {
        const e = S.blast(A.game, blast, A.root.position.x - x * dist, A.root.position.z - z * dist);
        A.step(0.001, true, A.speed || 0);
        A.game.fx.splice(A.game.fx.indexOf(e), 1);
      } finally { S.force = f0; S.on = on0; F.pin = pin; if (F.gnd) F.gnd.pin = gp; }
      return A.s.idle.shock;
    };
    let supine = null;
    try {
      for (const [name, sh, back, x, z, st, v] of POSES) {
        const run = st === 'run', A = yield* K.actor({ type: 'attack', targetId: -999 });
        const m = A.s.idle, F = m.fight;
        if (run) { A.speed = 6; yield* A.run(1.6, true, 6); }
        else { I.drill(A.s, st); yield* A.run(1.2, true, 0); }
        K.calm(F); F.act = F.next = null;
        m.yaw = m.tyaw = 0;
        const base = K.grab(A);
        const k = force(A, sh, x, z, 3, 'heavy');
        if (!k || !k.on) throw new Error('no blast reaction for ' + name);
        const [fall, lieFor, rise] = SPAN[sh];
        Object.assign(k, { fall, lie: lieFor, rise, dur: fall + lieFor + rise, wait: 0.0005, t: -1, back, ux: x, uz: z, ax: x, az: z, k: 0.9,
          face: back ? yawOf(-x, -z) : yawOf(x, z), side: v ? -1 : 1, v1: v ? 0.85 : 0.15, v2: v ? 0.7 : 0.3, go: sh === 'stagger' ? STAG : 0, flee: false, watch: 0, pace: 1, cut: false });
        if (run) {
          const a = A.s.actions['rifle-run'], dur = a.getClip().duration, N = 16, list = [];
          A.step(0.001, true, 6);
          k.t = fall + 0.05;
          for (let i = 0; i < N; i++) {
            const want = (i / N) * dur;
            let d = (want - a.time + dur) % dur;
            if (i === 0 && d < 0.01) d += dur;
            const ts = a.timeScale || 1, dt = Math.max(1e-4, d / ts);
            k.t = fall + 0.1; k.lie = 5; k.dur = 6;
            m.readyUp = false; k.cut = false;
            A.step(dt, true, 6);
            list.push(K.grab(A));
            if (i % 5 === 4) yield;
          }
          K.keep(name, list, { dur, once: false });
        } else {
          const N = sh === 'knock' || sh === 'dive' ? 36 : sh === 'stagger' ? 18 : 12, list = [base];
          let mid = base;
          for (let i = 1; i < N; i++) {
            const dt = (fall + lieFor + rise) / (N - 1);
            m.readyUp = false; F.act = F.next = null; K.calm(F);
            m.yaw = m.tyaw = 0; k.cut = false;
            A.step(i === N - 1 ? dt * 0.9 : dt);
            m.yaw = m.tyaw = 0; A.s.holder.rotation.y = 0;
            const g = K.grab(A);
            list.push(i === N - 2 ? K.mix(base, g, 0.5) : g);
            if (i === Math.round(((fall + lieFor * 0.4) / (fall + lieFor + rise)) * (N - 1))) {
              mid = g;
              if (name === 'sh:kb0') supine = K.joints(A);
            }
            if (i % 5 === 0) yield;
          }
          list[N - 1] = base;
          K.keep(name, list, { dur: fall + lieFor + rise }, mid);
        }
        S.reset(m);
        A.done();
        yield;
      }
      if (supine) yield* K.slump('sh:slumpB', supine);
      api.baked = true;
    } catch (e) {
      api.broken = true;
      console.warn('air blast reactions kept plain', e);
      K.drop();
    } finally {
      Object.assign(S.stats, was);
    }
  }

  // ---------- hearing ----------
  let clock = 0, frame = 0, plans = 0, down = 0;
  const live = new Set(), fires = [];
  const berth = () => (D.AirBerth && D.AirBerth.live() && D.AirBerth.kit ? D.AirBerth.kit : null);

  /** A blast heard by js/fp/airfight.js. */
  function note(f, e) {
    e.shock = f.kill === 'vehicle' ? 'tank' : f.kill === 'building' ? 'building' : !f.impact ? 'boom' : f.heavy ? 'heavy' : 'shell';
    e.seq0 = e.seq;
    if (e.shock === 'tank') {
      e.sx = e.x; e.sz = e.z;
      fires.push({ e, x: e.x, z: e.z, at: clock, v: null, c: 1, s: 0, l: 4.2, w: 2.2, found: false });
      if (fires.length > 24) fires.shift();
    }
  }
  /** Where the tank that blew up is drawn. */
  function locate(F) {
    const B = berth();
    if (!B || F.found) return;
    const L = B.about(F.e.sx, F.e.sz, 12, tmp);
    let best = 10, hit = null;
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (!H.wreck) continue;
      const u = H.v && H.v.u, d = u ? hyp(u.x * TILE - F.e.x, u.y * TILE - F.e.z) : hyp(H.x - F.e.x, H.z - F.e.z);
      if (d < best) { best = d; hit = H; }
    }
    if (hit) { F.x = hit.x; F.z = hit.z; F.c = hit.c; F.s = hit.s; F.l = hit.l; F.w = hit.w; F.v = hit.v; F.found = true; F.e.sx = hit.x; F.e.sz = hit.z; }
  }
  const tmp = [], hulls = [], stones = [];
  function begin() {
    frame++; plans = 0; down = 0;
    for (let i = fires.length - 1; i >= 0; i--) {
      const F = fires[i];
      if (clock - F.at > BURN + 1) { fires.splice(i, 1); continue; }
      locate(F);
    }
    for (const R of live) {
      if (frame - R.seen > 8 || R.M.S.dead) { drop(R); continue; }
      if (R.down) down++;
    }
  }
  const end = (dt) => { clock += dt; };
  function leave() { for (const R of live) drop(R); fires.length = 0; }

  function of(M) {
    return M.sh || (M.sh = { M, on: false, held: false, down: false, kind: null, n: 0, t: 0, wait: 0, k: 0, big: 0, cool: 0, downCool: 0, worn: 0, seen: 0,
      x0: 0, z0: 0, ux: 0, uz: 0, go: 0, face: 0, yaw0: 0, c: null, fall: 0, lie: 0, rise: 0, dur: 0, cut: false, fire: null, flee: false, look: 0,
      stay: 0, tx: 0, tz: 0, back: false, was: null, keep: false, again: false, ex: 0, ez: 0, rel: false, runner: false, v: 0, hx: 0, hz: 0 });
  }
  function drop(R) {
    if (R.held) R.rel = true;
    R.on = R.held = R.down = R.flee = false; R.fire = null; R.stay = 0; R.t = 0;
    live.delete(R);
  }

  // ---------- room ----------
  let B0 = null, F0 = null, rockN = 0, got = false;
  function gather(S, Q) {
    got = true; B0 = berth(); F0 = S.F;
    if (B0) {
      B0.about(Q.x, Q.z, 14, hulls);
      // A wreck not yet set down still stands there.
      for (let i = 0; i < fires.length; i++) {
        const F = fires[i];
        if (F.found || clock - F.at > 0.5 || hyp(F.x - Q.x, F.z - Q.z) > 14) continue;
        hulls.push(F.h || (F.h = { x: F.x, z: F.z, c: 1, s: 0, l: 2.4, w: 2.4, r: 3.4, fore: 0, aft: 0, x0: F.x - 2.4, x1: F.x + 2.4, z0: F.z - 2.4, z1: F.z + 2.4 }));
      }
    } else hulls.length = 0;
    if (F0 && D.FPDetour) rockN = F0.near(Q.x, Q.z, 12, stones).length; else rockN = 0;
  }
  const stoneRoom = (x, z) => (rockN ? D.FPDetour.room(stones, x, z, 1) : 1);
  function menaced(x, z, r) {
    for (let i = 0; i < hulls.length; i++) { const H = hulls[i]; if ((H.fore || H.aft) && B0.gap(H, x, z, true) < r) return true; }
    return false;
  }
  function crowded(S, Q, M, x, z, r) {
    for (let i = 0; i < S.men.length; i++) {
      const O = S.men[i];
      if (O === M) continue;
      const P = Q.men[i], o = O.sh;
      const ox = o && o.on && o.down ? o.ex : Q.x + P.ox + P.dx + O.ex, oz = o && o.on && o.down ? o.ez : Q.z + P.oz + P.dz + O.ez;
      if (hyp(ox - x, oz - z) < r) return true;
    }
    if (B0) {
      const L = B0.folk(Q.men[M.i].b, x, z, r + 0.5);
      for (let i = 0; i < L.length; i++) if (L[i].q !== Q && hyp(L[i].nx - x, L[i].nz - z) < r) return true;
      if (D.AirApart && D.AirApart.near(Q.men[M.i], x, z, r)) return true;
    }
    return false;
  }
  function roomFor(S, Q, M, x, z, ux, uz, go, lie) {
    const g0 = B0.room(hulls, x, z, false, 2), s0 = stoneRoom(x, z);
    if (g0 < 0.2) return false;
    const k = S.k, end = go + (lie ? 0.85 * k : 0.1);
    for (let s = 0.35; s < end + 0.34; s += 0.35) {
      const t = Math.min(s, end), px = x + ux * t, pz = z + uz * t;
      if (B0.room(hulls, px, pz, false, 1) < Math.min(0.5, Math.max(0.2, g0 - 0.05 + t * 0.3))) return false;
      if (stoneRoom(px, pz) < Math.min(0.4, Math.max(0.15, s0 - 0.05 + t * 0.3))) return false;
    }
    const ex = x + ux * go, ez = z + uz * go, P = Q.men[M.i];
    if (lie) {
      // Where his legs will lie.
      const bx = ex - ux * 0.8 * k, bz = ez - uz * 0.8 * k;
      if (B0.room(hulls, bx, bz, false, 1) < 0.3 || stoneRoom(bx, bz) < 0.3) return false;
      if (B0.room(hulls, ex, ez, false, 1) < 0.6 || stoneRoom(ex, ez) < 0.4) return false;
      if (B0.room(hulls, ex + ux * 1.05 * k, ez + uz * 1.05 * k, false, 1) < 0.45) return false;
      if (B0.room(hulls, ex - uz * 0.5, ez + ux * 0.5, false, 1) < 0.3 || B0.room(hulls, ex + uz * 0.5, ez - ux * 0.5, false, 1) < 0.3) return false;
    } else if (B0.room(hulls, ex, ez, false, 1) < 0.4 || stoneRoom(ex, ez) < 0.35) return false;
    if (lie && Q.run && hyp(ex - Q.x - P.ox - Q.vx * 1.3, ez - Q.z - P.oz - Q.vz * 1.3) > 11.2) return false;
    if (hyp(ex - Q.x - P.ox, ez - Q.z - P.oz) > Math.max(6, hyp(x - Q.x - P.ox, z - Q.z - P.oz))) return false;
    if (menaced(ex, ez, lie ? 1.2 : 0.8)) return false;
    if (crowded(S, Q, M, ex, ez, lie ? 1.1 : 0.8)) return false;
    return true;
  }
  const TRIES = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.35, -1.35];
  const LONG = [1, 0.65, 0.4], SHORT = [1, 0.6];
  function findWay(S, Q, M, R, x, z, ux, uz, go, lie) {
    const a0 = Math.atan2(uz, ux), flip = M.i & 1 ? -1 : 1, L = lie ? LONG : SHORT;
    for (let j = 0; j < L.length; j++) for (let i = 0; i < TRIES.length; i++) {
      const o = TRIES[i];
      if (!lie && Math.abs(o) > 0.8) break;
      const a = a0 + o * flip, vx = Math.cos(a), vz = Math.sin(a);
      if (roomFor(S, Q, M, x, z, vx, vz, go * L[j], lie)) { R.ux = vx; R.uz = vz; R.go = go * L[j]; return true; }
    }
    return false;
  }
  const fireGap = (F, x, z) => {
    const dx = x - F.x, dz = z - F.z, a = Math.abs(dx * F.c + dz * F.s) - F.l, b = Math.abs(dz * F.c - dx * F.s) - F.w;
    return a > 0 && b > 0 ? hyp(a, b) : Math.max(a, b);
  };

  // ---------- answering ----------
  const ORDER = [];
  /** Blast e of js/fp/airfight.js reaches squad S. True when it has been answered here. */
  function hear(S, Q, e, running, far, T) {
    if (api.off || api.broken || !e.shock || !T['sh:kb0'] || (!T['sh:kb0'].at && D.AirFight && D.AirFight.table && D.AirFight.table())) return false;
    const K = KINDS[e.shock];
    let bx = e.x, bz = e.z, fire = null;
    if (e.shock === 'tank') for (let i = fires.length - 1; i >= 0; i--) if (fires[i].e === e) { fire = fires[i]; locate(fire); bx = fire.x; bz = fire.z; break; }
    const reach = K.core + K.R + 8;
    if (Math.abs(S.x - bx) > reach || Math.abs(S.z - bz) > reach) return true;
    if (far) return true;
    if (K.big <= 1) for (let i = fires.length - 1; i >= 0; i--) if (clock - fires[i].at < 0.15 && hyp(fires[i].e.x - bx, fires[i].e.z - bz) < 4) return true;
    ORDER.length = 0;
    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i], P = Q.men[i], hx = Q.x + P.ox + P.dx + M.ex, hz = Q.z + P.oz + P.dz + M.ez, d = hyp(hx - bx, hz - bz);
      if (d >= K.core + K.R) continue;
      const R = of(M);
      R.hx = hx; R.hz = hz; R.d = d;
      ORDER.push(M);
    }
    if (!ORDER.length) return true;
    if (!S.shOn) { rest(S, clock - (S.shT || 0)); S.shOn = true; S.shT = clock; }
    if (ORDER.length > 1) ORDER.sort((a, b) => a.sh.d - b.sh.d);
    got = false; B0 = berth();
    for (let i = 0; i < ORDER.length; i++) feel(S, Q, ORDER[i], ORDER[i].sh, K, bx, bz, fire, running, T, i);
    return true;
  }

  const taken = (S, M, kind) => {
    for (let i = 0; i < S.men.length; i++) { const O = S.men[i]; if (O !== M && O.sh && O.sh.on && O.sh.kind === kind) return true; }
    return false;
  };
  const ALT = {
    knock: ['knock', 'dive', 'stagger', 'shield'], dive: ['dive', 'stagger', 'shield', 'knock'],
    stagger: ['stagger', 'dive', 'shield', 'knock'], shield: ['shield', 'stagger', 'dive', 'knock'],
  };

  function feel(S, Q, M, R, K, bx, bz, fire, running, T, rank) {
    const off = Math.max(0, R.d - K.core), k = clamp(1 - off / K.R, 0, 1);
    if (fire && off < 9 && B0) { R.fire = fire; R.flee = true; R.stay = 0; R.look = 0.2 + M.lag * 0.3; Q.sh = true; }
    if (R.on) {
      // The tank that the shell set off takes over from that shell.
      if (!(K.big > R.big + 0.35 && (R.wait > 0 || R.kind === 'shield')) && !(K.big >= 1 && R.kind === 'shield' && k > 0.6 && k > R.k + 0.15 && R.worn < 1.5)) return;
      if (R.held) return;
      R.on = R.down = false; live.delete(R);
    }
    const over = R.worn < 2.4 && ((K.big >= 1.5 && (K.big > R.big + 0.4 || (k > 0.5 && R.worn < 1.5))) || (K.big >= 1 && k > 0.5 && (k > R.k + 0.15 || (R.worn < 1.8 && R.cool < 3) || (k > 0.6 && R.worn < 2))));
    if (R.cool > 0 && !over) { stats.rested++; return; }
    if (M.u > 0.15 || (M.lie && M.u > 0)) {
      M.hug = Math.max(M.hug, 0.7 + k);
      R.cool = 1.5; R.k = k; R.big = K.big; stats.hug++;
      return;
    }
    if (!api.force && rnd() > K.p * (0.8 + k * 0.8) * (1 - 0.2 * clamp(R.worn - 0.5, 0, 1.5))) { R.cool = 0.6; return; }
    if (live.size >= MOST && !(K.big >= 1.5 && k > 0.4 && live.size < MOST + 14)) { stats.capped++; return; }
    if (plans >= PLANS && k < 0.6) { stats.capped++; return; }
    plans++;
    if (!got) gather(S, Q);

    const P = Q.men[M.i], B = P.b, aside = !running && !!B && B.go;
    const sp = running ? hyp(Q.vx, Q.vz) : aside ? B.sp : 0, runs = sp > 2.2;
    let dx = R.hx - bx, dz = R.hz - bz;
    if (R.d < 0.3) { dx = Math.sin(M.yaw); dz = Math.cos(M.yaw); } else { dx /= R.d; dz /= R.d; }
    const want = k + (M.nerve - 0.5) * 0.14 + (K.big >= 1.5 ? 0.12 : K.big < 1 ? -0.15 : 0.04) - Math.min(0.2, R.worn * 0.08);
    let kind = want > 0.66 ? 'knock' : want > 0.36 ? (rnd() < (runs ? 0.7 : 0.65) ? 'dive' : 'stagger') : 'shield';
    const kneel = !runs && (M.stance === 'kneel' || M.stance === 'heel');
    // A runner already left behind keeps on his feet.
    const behind = running && sp > 1 ? -(B ? B.ox * Q.vx + B.oz * Q.vz : 0) / sp : 0;
    const canDown = !!B0 && (R.downCool <= 0 || over) && down < MOST_DOWN && M.seat < 0.3 && behind < 3 && (K.big >= 1 || !menaced(R.hx, R.hz, 1.2));
    const ok = (c) => c === 'shield' || (c === 'stagger' ? !!B0 && !runs && !kneel && M.seat < 0.3 && !menaced(R.hx, R.hz, 1.2) : canDown);
    if (!ok(kind)) kind = kind === 'stagger' && canDown && want > 0.4 ? 'dive' : ok('stagger') ? 'stagger' : 'shield';
    if (taken(S, M, kind)) {
      const alt = ALT[kind];
      for (let i = 1; i < alt.length; i++) {
        const c = alt[i];
        if (taken(S, M, c) || !ok(c) || (c === 'knock' && want < 0.55) || (c === 'dive' && want < 0.22) || (c === 'shield' && want > 0.75)) continue;
        kind = c; break;
      }
    }
    if (api.force) kind = B0 ? api.force : 'shield';

    const x = R.hx, z = R.hz;
    R.ux = dx; R.uz = dz; R.go = 0;
    if (kind === 'knock' || kind === 'dive') {
      let ux = dx, uz = dz, go = kind === 'knock' ? rr(1.8, 2.4) * (0.85 + 0.3 * k) : rr(1.3, 1.9);
      if (runs) {
        const vx = aside ? B.vx : Q.vx, vz = aside ? B.vz : Q.vz, b = kind === 'dive' ? 1.1 : 0.7;
        ux += (vx / sp) * b; uz += (vz / sp) * b;
        const l = hyp(ux, uz) || 1; ux /= l; uz /= l;
        go = Math.min(2.8, go + Math.min(0.8, sp * 0.12));
      } else if (kind === 'dive' && Math.abs(wrap(yawOf(ux, uz) - M.yaw)) > 2) {
        // Facing the blast he throws himself aside rather than spin right round.
        const sg = wrap(yawOf(ux, uz) - M.yaw) < 0 ? -1 : 1, a = M.yaw + sg * 1.5;
        if (roomFor(S, Q, M, x, z, -Math.sin(a), -Math.cos(a), go, true)) { ux = -Math.sin(a); uz = -Math.cos(a); }
      }
      if (!findWay(S, Q, M, R, x, z, ux, uz, go, true)) {
        stats.cramped++;
        kind = ok('stagger') ? 'stagger' : 'shield';
        R.ux = dx; R.uz = dz; R.go = 0;
      }
    }
    if (kind === 'stagger' && !findWay(S, Q, M, R, x, z, dx, dz, STAG * S.k, false)) { kind = 'shield'; R.ux = dx; R.uz = dz; R.go = 0; }

    const v = (M.i + R.n + (M.lag > 0.5 ? 1 : 0)) & 1;
    R.v = v;
    const rel = wrap(yawOf(R.ux, R.uz) - M.yaw);
    R.back = kind === 'knock' && Math.abs(rel) > 1.5;
    if (kind === 'dive' && Math.abs(rel) > 2.1) { kind = 'knock'; R.back = true; }
    const hurry = runs ? 0.65 : M.i === 0 && S.fight > 0 ? 0.85 : 1;
    if (kind === 'knock' || kind === 'dive') {
      R.c = T[(kind === 'dive' ? 'sh:d' : R.back ? 'sh:kb' : 'sh:kf') + v];
      R.face = R.back ? yawOf(-R.ux, -R.uz) : yawOf(R.ux, R.uz);
      R.fall = SPAN[kind][0] / M.pace; R.lie = rr(0.6, 1.2) * hurry * (R.flee ? 0.6 : 1); R.rise = (SPAN[kind][2] / M.pace) * (runs ? 0.72 : 0.9);
    } else if (kind === 'stagger') {
      const c = Math.abs(rel) > 2.35 ? T['sh:gb'] : Math.abs(rel) < 0.78 ? T['sh:gf'] : rel > 0 ? T['sh:gl'] : T['sh:gr'];
      R.c = c;
      R.face = wrap(yawOf(R.ux, R.uz) - yawOf(c.dx, c.dz));
      R.fall = SPAN.stagger[0]; R.lie = SPAN.stagger[1]; R.rise = SPAN.stagger[2];
    } else {
      const c = Math.cos(M.yaw), s = Math.sin(M.yaw), lx = dx * c - dz * s;
      let side = Math.abs(lx) > 0.25 ? (lx > 0 ? 0 : 1) : v;
      for (let i = 0; i < S.men.length; i++) { const O = S.men[i]; if (O !== M && O.sh && O.sh.on && O.sh.kind === 'shield' && O.sh.v === side) side = 1 - side; }
      R.v = side;
      R.c = T[runs ? 'sh:r' + side : 'sh:s:' + (M.stance || 'stand') + side];
      R.face = runs ? M.yaw : M.yaw + clamp(rel, -0.6, 0.6) * 0.6 + (side ? -0.15 : 0.15);
      R.fall = SPAN.shield[0] + M.lag * 0.06; R.lie = (0.4 + 0.6 * k) * rr(0.85, 1.2) * hurry; R.rise = SPAN.shield[2] / M.pace;
    }
    R.on = true; R.kind = kind; R.n++; R.k = k; R.big = K.big; R.t = -1; R.cut = false; R.runner = runs; R.held = false; R.l0 = R.lt0 = 0; R.short = false;
    R.down = kind === 'knock' || kind === 'dive';
    R.dur = R.fall + R.lie + R.rise; R.seen = frame;
    R.wait = kind === 'knock' ? 0.02 + off / 150 + M.lag * 0.05 + rank * 0.03 : 0.04 + off / 70 + M.lag * 0.14 + rr(0, 0.08) + rank * 0.05;
    R.ex = x + R.ux * R.go; R.ez = z + R.uz * R.go;
    if (R.down) down++;
    if (kind !== 'shield') Q.sh = true;
    stats[kind]++;
    live.add(R);
  }

  // ---------- moving, in js/fp/airberth.js ----------
  function refuge(S, Q, M, R, x, z, hx, hz, L) {
    const F = R.fire, dx = x - F.x, dz = z - F.z;
    const a = dx * F.c + dz * F.s, b = dz * F.c - dx * F.s;
    let na = a - clamp(a, -F.l * 0.8, F.l * 0.8), nb = b - clamp(b, -F.w * 0.8, F.w * 0.8);
    const l = hyp(na, nb) || 1; na /= l; nb /= l;
    const a0 = Math.atan2(na * F.s + nb * F.c, na * F.c - nb * F.s), flip = M.i & 1 ? -1 : 1, want = CLEAR + 0.5 + M.nerve * 1.2;
    for (let loose = 0; loose < 2; loose++) for (let i = 0; i < TRIES.length; i++) {
      const need = loose ? 3.2 : want, an = a0 + TRIES[i] * flip, ux = Math.cos(an), uz = Math.sin(an);
      let t = 0.6;
      while (t < 7.5 && fireGap(F, x + ux * t, z + uz * t) < need) t += 0.4;
      if (t >= 7.5) continue;
      const tx = x + ux * t, tz = z + uz * t;
      if (hyp(tx - hx, tz - hz) > 6.8) continue;
      if (B0.room(L, tx, tz, true, 2) < (loose ? 0.8 : 1.1) || stoneRoom(tx, tz) < 0.6 || crowded(S, Q, M, tx, tz, 1.1)) continue;
      if (!B0.open(L, x, z, tx, tz, 0.3)) continue;
      if (rockN && !D.FPDetour.clear(stones, x, z, tx, tz, 0.3)) continue;
      R.tx = tx; R.tz = tz;
      return true;
    }
    return false;
  }
  const hot = (F, M) => !!F && clock - F.at < BURN - 1.5 + M.lag * 1.5;

  /** True while this module holds where man M is. */
  function hold(B, L, hx, hz, vx, vz, sp, running, dt, M, Q) {
    const R = M.sh;
    if (!R) return false;
    if (R.rel) {
      R.rel = false;
      B.vx = B.vz = B.sp = 0; B.coast = B.rest = false; B.wait = 0; B.stuck = 0; B.calm = 0;
      B.held = false; B.home = true; B.running = running; B.keep = 0; B.lane = 0; B.face = null;
      if (running) { B.fx = vx / sp; B.fz = vz / sp; B.lane = clamp((-B.ox * vz + B.oz * vx) / sp, -7, 7); B.keep = 0; B.vx = vx * 0.3; B.vz = vz * 0.3; B.sp = sp * 0.3; }
      else if (M.S.mode === 'fight' && !R.fire && hyp(B.x - hx, B.z - hz) < 1.6 && berth().room(L, B.x, B.z, true, 2) > 1) { B.tx = B.x; B.tz = B.z; B.held = true; B.home = false; }
      else if (hyp(B.x - hx, B.z - hz) > 0.4) { B.go = true; B.hurry = false; }
      R.again = true;
      if (R.fire && R.stay > 0 && !running) { B.tx = R.tx; B.tz = R.tz; B.held = true; B.home = false; B.calm = 0; B.go = true; }
    }
    if (R.held) {
      if (frame - R.seen > 4) { drop(R); return false; }
      const B1 = berth(), p = clamp(R.t / (R.fall * (R.down ? 1.15 : 1)), 0, 1);
      const e = R.kind === 'knock' ? 1 - (1 - p) * (1 - p) : R.kind === 'dive' ? 1 - Math.pow(1 - p, 2) : ease(p);
      const x = R.x0 + R.ux * R.go * e, z = R.z0 + R.uz * R.go * e;
      if (B1 && L.length) {
        const here = B1.room(L, x, z, false, 2), tip = R.down ? 0.8 * M.S.k * p : 0;
        if (here < 0.15 || (tip > 0 && B1.room(L, x + R.ux * tip, z + R.uz * tip, false, 1) < 0.05)) {
          // A hull has come onto him: the usual avoidance takes him out.
          R.cut = true; stats.cut++;
          finish(R.M, R);
          R.rel = false; R.again = true;
          B.vx = B.vz = B.sp = 0; B.coast = B.rest = false; B.wait = 0; B.held = false; B.home = true; B.running = running; B.go = !running; B.hurry = true;
          if (running) { B.fx = vx / sp; B.fz = vz / sp; }
          return false;
        }
        if (!R.cut && (B1.room(L, x, z, true, 2) < 0.9 || B1.room(L, R.ex, R.ez, true, 2) < 0.9)) R.cut = true;
      }
      if (hyp(B.x - hx, B.z - hz) > (running ? 4.5 : 5.5)) R.cut = true;
      if (dt > 0) { B.vx = (x - B.x) / dt; B.vz = (z - B.z) / dt; B.sp = hyp(B.vx, B.vz); }
      B.x = x; B.z = z; B.ox = x - hx; B.oz = z - hz;
      B.go = false; B.coast = B.rest = false; B.home = false; B.held = true; B.tx = R.ex; B.tz = R.ez; B.face = null; B.turn = 0;
      return true;
    }
    if (R.fire && !R.on) {
      if (!hot(R.fire, M) || running) {
        if (running && hot(R.fire, M)) { R.stay = 0; R.flee = true; return false; }
        if (R.stay > 0) { B.calm = 8; B.wait = 0; B.held = false; B.home = true; B.rest = false; R.again = true; if (hyp(B.x - hx, B.z - hz) > 0.4) B.go = true; }
        R.fire = null; R.flee = false; R.stay = 0;
        return false;
      }
      if (R.flee && (R.look -= dt) <= 0) {
        if (M.u > 0.05) { R.look = 0.1; return false; }
        if (fireGap(R.fire, B.x, B.z) > CLEAR - 0.5) { R.look = 0.5; return false; }
        R.flee = false;
        gather(M.S, Q);
        if (!refuge(M.S, Q, M, R, B.x, B.z, hx, hz, L)) { stats.stuck++; R.fire = null; return false; }
        R.stay = 1; R.fx = hx; R.fz = hz;
        B.tx = R.tx; B.tz = R.tz; B.held = true; B.home = false; B.go = true; B.hurry = true; B.rest = false; B.stuck = 0; B.calm = 0; B.wait = 0.25;
        stats.fled++;
      }
      if (R.stay > 0 && hyp(hx - R.fx, hz - R.fz) > 5) { R.stay = 0; R.fire = null; B.held = false; B.wait = 0; }
    }
    return false;
  }
  /** Whether he keeps the spot he ran to, clear of a burning wreck. */
  function fire(B, L, M, hx, hz) {
    const R = M.sh;
    if (!R || !(R.stay > 0) || !hot(R.fire, M)) return false;
    const B1 = berth();
    if (hyp(R.tx - hx, R.tz - hz) > 7.5 || B1.room(L, R.tx, R.tz, true, 1) < 0.4) { R.stay = 0; R.fire = null; return false; }
    B.tx = R.tx; B.tz = R.tz; B.held = true; B.home = false; B.calm = 0; B.running = false;
    return true;
  }

  // ---------- posing ----------
  function finish(M, R) {
    const dn = R.down;
    R.worn = Math.min(3, R.worn + (dn ? 1 : 0.6));
    R.cool = (dn ? rr(2, 3.2) : rr(1, 1.6)) * (0.6 + 0.45 * R.worn + 0.7 * R.worn * R.worn);
    if (dn) { R.downCool = rr(3.5, 5) * (0.7 + 0.6 * R.worn); stats.up++; }
    if (R.held) R.rel = true;
    R.on = R.held = R.down = false;
    M.cool = Math.max(M.cool, 1.5);
    M.kick = 0; M.actIn = -1; M.acting = false; M.duck = 0;
    if (M.S.mode === 'fight') {
      if (M.lie) { M.lieAgain = M.keepLie; M.lie = M.keepLie = false; M.u = 0; }
      if (R.was) M.stance = R.was;
      if (!M.stance) M.stance = 'stand';
      if (dn && M.stance === 'stand') M.stance = 'crouch';
      M.want = null;
      M.stay = Math.min(Math.max(M.stay, 2), 3);
      if (M.lieAgain) { M.aside = true; M.cool = 0.5; }
    } else if (M.S.mode === 'run') M.runIn = 0;
    else M.wait = 0;
    live.delete(R);
  }

  /** Once for a squad, before its men are thought for. */
  function rest(S, dt) {
    for (let i = 0; i < S.men.length; i++) {
      const R = S.men[i].sh;
      if (!R) continue;
      if (R.cool > 0) R.cool -= dt;
      if (R.downCool > 0) R.downCool -= dt;
      if (R.worn > 0) R.worn = Math.max(0, R.worn - dt / 14);
    }
  }
  function squad(S, Q, dt, fresh) {
    S.shT = clock;
    if (fresh) {
      for (let i = 0; i < S.men.length; i++) {
        const R = S.men[i].sh, B = Q.men[i].b;
        if (R) { drop(R); R.rel = R.again = false; }
        if (B) B.sh = false;
      }
      Q.sh = false; S.shOn = false;
      return;
    }
    let any = false, busy = false;
    const B0 = berth();
    rest(S, dt);
    for (let i = 0; i < S.men.length; i++) {
      const R = S.men[i].sh;
      if (!R) continue;
      if (!B0 || api.off) {
        if (R.held) finish(S.men[i], R);
        R.fire = null; R.flee = false; R.stay = 0;
        if (!B0) R.rel = R.again = false;
      }
      if ((R.on && R.kind !== 'shield') || R.rel || R.fire || R.again) any = true;
      if (R.on) busy = true;
      R.seen = frame;
    }
    Q.sh = any; S.shOn = any || busy;
  }

  /** Advance man M. True while his reaction poses him. */
  function man(S, Q, M, P, dt, run, T, L, pace) {
    const R = M.sh;
    if (!R) return false;
    if (!R.on) {
      if (R.flee && R.fire && M.lie && fireGap(R.fire, Q.x + P.ox + P.dx + M.ex, Q.z + P.oz + P.dz + M.ez) < CLEAR - 0.5) { M.lieAgain = M.keepLie; L.getUp(M); }
      if (R.again && !R.rel && !(P.b && P.b.on && (P.b.go || (run && hyp(P.b.ox, P.b.oz) > 1 && (P.b.home || !Q.berthNear))))) R.again = false;
      return false;
    }
    const aside = !run && !!P.b && P.b.go;
    if (R.wait > 0) {
      R.wait -= dt;
      if (R.wait > 0) return false;
      if (M.u > 0.15) { R.on = R.down = false; live.delete(R); M.hug = Math.max(M.hug, 1); return false; }
      R.t = 0; R.yaw0 = M.yaw; R.was = M.want || M.stance; R.tw = P.w && P.w.turn ? P.w.turn : 0;
      if (M.lie) { M.lieAgain = M.keepLie; M.lie = M.keepLie = false; M.u = 0; }
      M.acting = false; M.duck = 0; M.rest = null; M.habit = 0; M.turnTo = 0; M.want = null; M.aside = false; M.turn = 0;
      if (R.kind === 'shield' && R.runner !== (run || aside)) {
        R.runner = run || aside;
        R.c = T[R.runner ? 'sh:r' + R.v : 'sh:s:' + (M.stance || 'stand') + R.v];
        if (R.runner) R.face = M.yaw;
      }
      if (R.kind !== 'shield') {
        const B = P.b;
        R.x0 = Q.x + P.ox + P.dx + M.ex; R.z0 = Q.z + P.oz + P.dz + M.ez;
        // He may have moved since: keep the way he was given only as far as it is clear.
        gather(S, Q);
        if (!B0 || !roomFor(S, Q, M, R.x0, R.z0, R.ux, R.uz, R.go, R.down)) {
          if (!B0 || !findWay(S, Q, M, R, R.x0, R.z0, R.ux, R.uz, R.go, R.down)) {
            const side = R.v;
            R.kind = 'shield'; R.down = false; R.go = 0; R.back = false;
            R.c = T[run ? 'sh:r' + side : 'sh:s:' + (M.stance || 'stand') + side];
            R.fall = 0.2; R.lie = 0.6; R.rise = 0.5; R.dur = 1.3; R.face = M.yaw;
          } else if (R.down) {
            R.back = R.kind === 'knock' && Math.abs(wrap(yawOf(R.ux, R.uz) - M.yaw)) > 1.5;
            if (R.kind === 'knock') R.c = T[(R.back ? 'sh:kb' : 'sh:kf') + R.v];
            R.face = R.back ? yawOf(-R.ux, -R.uz) : yawOf(R.ux, R.uz);
          } else {
            const rel = wrap(yawOf(R.ux, R.uz) - M.yaw), c = Math.abs(rel) > 2.35 ? T['sh:gb'] : Math.abs(rel) < 0.78 ? T['sh:gf'] : rel > 0 ? T['sh:gl'] : T['sh:gr'];
            R.c = c; R.face = wrap(yawOf(R.ux, R.uz) - yawOf(c.dx, c.dz));
          }
        }
        if (R.kind !== 'shield') {
          R.held = true; R.rel = false; R.ex = R.x0 + R.ux * R.go; R.ez = R.z0 + R.uz * R.go; Q.sh = true;
          if (B) { B.x = R.x0; B.z = R.z0; B.go = false; }
        } else if (R.runner !== (run || aside)) {
          R.runner = run || aside;
          R.c = T[R.runner ? 'sh:r' + R.v : 'sh:s:' + (M.stance || 'stand') + R.v];
        }
      }
      L.go(M, R.c, R.c.once ? 0 : M.phase, 0.14);
    }
    if (R.kind === 'shield' && R.runner !== (aside || run)) { finish(M, R); return false; }
    let rate = 1;
    const lead = !M.i && S.fight > 0 && S.cd > 0 && S.cd < 0.6;
    if (R.kind !== 'stagger' && (R.cut || (run && !R.runner) || lead)) {
      const left = R.fall + R.lie - R.t;
      if (R.t < R.fall) { R.lie = Math.min(R.lie, R.cut ? 0.15 : 0.3); R.dur = R.fall + R.lie + R.rise; }
      else if (left > 0.15 && !R.short) {
        // On through the rest of the lie, without a jump.
        R.lt0 = R.t - R.fall; R.l0 = R.lt0 / R.lie; R.short = true;
        R.lie = R.lt0 + 0.15; R.dur = R.fall + R.lie + R.rise;
      }
      if ((R.cut || (lead && R.down) || (run && !R.runner)) && R.t >= R.fall) rate = 1.4;
    }
    R.t += dt * rate;
    if (R.t >= R.dur) { finish(M, R); return false; }
    if (M.seat > 0) M.seat = Math.max(0, M.seat - dt * 3);
    M.kick = 0; M.shotIn = -1;
    const c = R.c;
    if (!c.once) {
      M.phase += dt * M.rate * (aside ? clamp(P.b.sp * 0.22, 0.5, 1.7) : pace || 1.2);
      M.t = M.phase;
      const want = P.b && P.b.face != null ? P.b.face : P.yaw;
      M.yaw = wrap(M.yaw + clamp(wrap(want - M.yaw), -8 * dt, 8 * dt));
    } else {
      M.t = R.t < R.fall ? (R.t / R.fall) * c.fall : R.t < R.fall + R.lie ? c.fall + (R.l0 + ((1 - R.l0) * (R.t - R.fall - R.lt0)) / (R.lie - R.lt0)) * c.lieFor : c.fall + c.lieFor + ((R.t - R.fall - R.lie) / R.rise) * c.rise;
      const end = R.fall + R.lie;
      let want = R.face, lim = R.down ? 8 : 5;
      if (R.t > end + (R.down ? R.rise * 0.5 : 0)) { want = P.yaw; lim = R.down ? 5 : 4; }
      M.yaw = wrap(M.yaw + clamp(wrap(want - M.yaw), -lim * dt, lim * dt));
    }
    // The turn about a stone (js/fp/cmdunits.js) is eased into his own.
    const tw = P.w && P.w.turn ? P.w.turn : 0, dt0 = wrap(tw - R.tw);
    if (Math.abs(dt0) > 3 * dt) M.yaw = wrap(M.yaw - dt0 + clamp(dt0, -3 * dt, 3 * dt));
    R.tw = tw;
    L.blend(M, dt);
    return true;
  }

  /** What killed him, when a tank went up beside him. */
  function cause(S, Q, B) {
    if (B || api.off) return B;
    for (let i = fires.length - 1; i >= 0; i--) {
      const F = fires[i];
      if (clock - F.at < 0.4 && hyp(F.x - Q.x, F.z - Q.z) < 10) return { kind: 'blast', x: F.x, z: F.z, dx: 0, dz: 0 };
    }
    return B;
  }
  /** Killed while down: 'back', 'belly' or null. */
  function fell(M) {
    const R = M.sh;
    if (!R) return null;
    const lying = R.on && R.down && R.t >= 0 && flatAt(R.c, M.t) > 0.45 ? (R.back ? 'back' : 'belly') : null;
    drop(R); R.rel = R.again = false;
    return lying;
  }
  /** Who of the squad shows its shot: the first man, or a mate while he is off his feet. */
  function shooter(S) {
    const R = S.men[0].sh;
    if (!R || !R.on || R.t < 0) return 0;
    let other = 0;
    for (let i = 1; i < S.men.length; i++) {
      const O = S.men[i];
      if ((O.sh && O.sh.on && O.sh.t >= 0) || (O.u > 0 && O.u < 1) || (S.Q.men[i].b && S.Q.men[i].b.go)) continue;
      if (!O.acting && !(O.hug > 0)) return i;
      if (!other) other = i;
    }
    if (!other && R.down) for (let i = 1; i < S.men.length; i++) {
      const o = S.men[i].sh;
      if (!o || !o.on || o.t < 0 || !o.down) return i;
    }
    return other;
  }

  const api = (D.AirShock = {
    off: false, force: null, broken: false, baked: false, stats, KINDS, POSES, BURN, CLEAR, MOST,
    nominal, bake, flatAt, note, hear, squad, man, hold, fire, begin, end, leave, cause, fell, shooter,
    /** Have these poses ready before takeoff. They are baked with the others of js/fp/airfight.js. */
    prepare: (three, owner, ms) => !D.AirFight || !D.AirFight.prepare || D.AirFight.prepare(three, owner, ms),
    /** Whether man M is held where he was thrown. */
    held: (M) => !!(M && M.sh && M.sh.held),
    count: () => live.size,
    reseed(s) { seed = s; leave(); clock = 0; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
