/* global Dune2 */
/**
 * Squads firing in their own rhythm, seen from the tank.
 *
 * The game lets squads that opened fire together keep firing in the same instant. Here a
 * drawn round that would leave with others waits a moment for a beat of its own. Each squad
 * keeps its own place in that beat and shifts it a little from round to round. A round fired
 * alone leaves at once. Killing rounds, and rounds whose strike cannot wait, leave at once.
 *
 * The flash, tracer, strike, recoil, sound and the flinch of the man hit go together.
 * js/fp/trigger.js keeps the waiting round on a man who can fire it. No man is moved.
 * Presentation only, with dice of its own. D.FPRhythm.on = false turns it off.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const MAX = 0.5; // seconds, the longest any round waits for its beat
  const MAN = 0.4; // at a man
  const OWN = 0.25; // at the tank being driven
  const SLOT = 1 / 30;
  const GAP = 0.11; // seconds apart when there is room

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const stats = { rounds: 0, alone: 0, held: 0, waited: 0, longest: 0, kills: 0, urgent: 0, early: 0, handed: 0, dead: 0, gone: 0, flinch: 0, failed: 0 };
  const live = () => !!api.on && !!D.FPIdle && !!D.FPIdle.hulls && !D.FPIdle.held && !!D.FPTrigger && !!D.FPTrigger.on;

  let clock = 0, frameN = 0, now = 0, game = null, heardAt = -1, led = false, dt0 = SLOT;
  const booked = []; // { t, x, z, S }
  const seen = new WeakSet();
  const plan = new Map(); // squad id -> { rank, n }
  const flinches = []; // { u, fn, t, held }
  let fixed = 0, heardT = -9, heardId = -1, heardRocket = 0;

  function fail(e) {
    stats.failed++;
    api.on = false;
    api.error = String((e && e.message) || e);
    clear();
  }
  const safe = (fn, or) => function (a, b, c, d) {
    try { return fn(a, b, c, d); } catch (e) { fail(e); return or; }
  };

  function clear() {
    booked.length = 0; plan.clear();
    for (const f of flinches) f.t = -1;
    flushFlinch(true);
    now = 0; fixed = 0; led = false; heardAt = -1; heardT = -9; heardId = -1; heardRocket = 0;
    game = null;
  }

  function of(R) {
    let B = R.rhythm;
    if (!B || B.id !== R.u.id) {
      const id = num(+R.u.id, 0);
      B = R.rhythm = { id, beat: (((id * 0.618034) % 1) + 1) % 1, n: 0, last: -9, late: 0, dice: 1 + (Math.abs(id * 7919) % 2147483) };
    }
    return B;
  }
  const dice = (B) => ((B.dice = (B.dice * 16807) % 2147483647) / 2147483647);

  // ---------- what the round is ----------
  const near = (g, f) => g.type === 'explode' && !!g.kill && hyp(g.x - f.x1, g.y - f.y1) < 0.3;
  /** Whether this round killed: the game marks the kill just before the tracer. */
  function kills(fx, at) {
    const f = fx[at];
    for (let i = at - 1; i >= 0 && i > at - 12; i--) {
      const g = fx[i];
      if (g.type === 'tracer' || g.type === 'muzzle') break;
      if (near(g, f)) return true;
    }
    return false;
  }
  function killedLater(fx, at) {
    const f = fx[at];
    for (let i = at + 1; i < fx.length; i++) if (near(fx[i], f)) return true;
    return false;
  }

  /** Called by trigger.js when it has found the tracer. */
  function note(R, S, fx, at) {
    S.rh = 0; S.rhAt = 0; S.rhMax = 0; S.rhKill = false; S.rhBld = null; S.rhFx = at; S.rhShut = false; S.rhLook = 0; S.rhFrame = 0; S.rhWait = 0;
    S.rhPart = !!fx[at].partHit;
    if (!live()) return;
    if (game !== R.game) { clear(); game = R.game; }
    S.rhKill = !!S.kill || kills(fx, at) || killedLater(fx, at);
    if (!S.target && !S.rhKill && R.game.buildings && D.Entities && D.Entities.buildingCenter) {
      const f = fx[at], L = R.game.buildings;
      for (let i = 0; i < L.length; i++) {
        const b = L[i];
        if (b.hp <= 0 || b.owner === R.u.owner) continue;
        const c = D.Entities.buildingCenter(b);
        if (Math.abs(c.x - f.x1) < 0.3 && Math.abs(c.y - f.y1) < 0.3) { S.rhBld = b; break; }
      }
    }
  }

  /** Whether what the round was fired at is still there. */
  function alive(S) {
    if (S.target && !(S.target.hp > 0)) return false;
    if (S.rhBld && !(S.rhBld.hp > 0)) return false;
    return true;
  }

  // ---------- the beat ----------
  function volley(R, S, squads) {
    const fx = R.game.fx || [];
    if (!fx[S.rhFx] || seen.has(fx[S.rhFx])) return;
    plan.clear();
    const list = [];
    fixed = 0; led = false;
    for (let i = S.rhFx; i < fx.length; i++) {
      const f = fx[i];
      if (f.type !== 'tracer' || seen.has(f)) continue;
      seen.add(f);
      const o = squads.get(f.src);
      if (!o || o.u.pilot || (f.wk !== 'bullet' && f.wk !== 'rocket') || plan.has(f.src)) continue;
      if (kills(fx, i) || killedLater(fx, i) || (f.wk === 'rocket' && i !== S.rhFx && !squadTarget(o, f))) { fixed++; plan.set(f.src, { rank: 0, n: 1 }); continue; }
      const B = of(o);
      list.push({ id: f.src, k: B.beat + (dice(B) - 0.5) * 0.5 });
    }
    list.sort((a, b) => a.k - b.k);
    for (let i = 0; i < list.length; i++) plan.set(list[i].id, { rank: i, n: list.length });
  }
  function squadTarget(o, f) {
    const L = o.game.units;
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.hp > 0 && e.owner !== o.u.owner && Math.abs(e.x - f.x1) < 0.25 && Math.abs(e.y - f.y1) < 0.25) {
        const def = D.config && D.config.units && D.config.units[e.type];
        return !!def && def.kind !== 'infantry';
      }
    }
    return false;
  }

  function book(t, x, z, S) { booked.push({ t, x, z, S }); }

  function cost(t, x, z) {
    let c = 0;
    for (let i = 0; i < booked.length; i++) {
      const b = booked[i], d = Math.abs(b.t - t);
      if (d > 0.15) continue;
      const w = hyp(b.x - x, b.z - z) < 80 ? 1 : 0.5;
      c += w * (d < SLOT * 0.75 ? 10 : d < 0.15 ? 2.2 * (1 - d / 0.15) : 0);
    }
    return c;
  }

  /** Whether the man ready now is likely to stop being ready. */
  function failing(m, q) {
    const G = m.fight && m.fight.gnd, C = m.cover, g = m.dodge;
    if (G && (G.dive || G.turn || (!G.want && G.u > 0.05) || (G.want && G.u < 0.85 && (G.u > 0 || G.wait < 0.6)))) return true;
    if (C && C.on && !C.there) return true;
    if (C && C.there && C.duck > 0.15) return true;
    if (g && g.on && g.go) return true;
    if (m.cl && m.cl.go) return true;
    return !!q.moving && (m.trigSp || 0) > 3;
  }

  /** Seconds the drawn round is to wait. 0 lets it go now. */
  function hold(R, S, squads) {
    if (!live() || !(S.rhFx >= 0)) return 0;
    if (game !== R.game) { clear(); game = R.game; }
    volley(R, S, squads);
    stats.rounds++;
    const B = of(R);
    B.n++;
    B.beat = (B.beat + 0.381966 + dice(B) * 0.1) % 1;
    if (S.rhKill || S.kill) { stats.kills++; return 0; }
    if (!S.split || S.rhPart || !alive(S) || R.u.hp <= 0) { stats.urgent++; return 0; }
    if (!S.target && !S.rhBld && S.hit !== 'ground') { stats.urgent++; return 0; }
    const m = S.shooter;
    if (!m || failing(m, R.q) || D.FPTrigger.unable(m, R.q, S.e.x, S.e.z, false)) { stats.urgent++; return 0; }
    let max = MAX;
    if (S.man || S.hit === 'soft') max = MAN;
    if ((S.on && S.on.own) || (S.target && S.target.pilot)) max = Math.min(max, OWN);
    if (R.q.moving) max = Math.min(max, 0.3);
    const t = S.target || S.rhBld;
    if (t) {
      const top = num(t.hpMax, num(t.maxHp, 0));
      if (top > 0 && t.hp < top * 0.12) max = Math.min(max, 0.15);
    }
    const due = num(R.q.due, 0);
    if (due > 0.05) max = Math.min(max, due * 0.45);
    if (S.t > 0) max = Math.min(max, 0.15);
    if (!(max >= SLOT)) return 0;

    const p = plan.get(R.u.id), n = p ? p.n : 1, rank = p ? p.rank : 0;
    const x = num(R.q.px, 0), z = num(R.q.pz, 0);
    let pref = 0;
    if (n > 1 && (led || rank === 0 || now > 0 || fixed)) {
      const span = Math.min(max, (n - 1) * GAP);
      pref = ((rank + (fixed ? 1 : 0)) / (n - 1 + (fixed ? 1 : 0))) * span;
      if (pref > 0) pref = Math.max(SLOT, pref + (dice(B) - 0.5) * 0.05);
    } else if (n > 1) pref = rank > 1 ? SLOT * 2 : 0;
    else if (fixed) pref = GAP * 0.7;
    led = true;
    if (pref === 0 && cost(clock, x, z) === 0) { stats.alone++; return 0; }

    let best = 0, bc = 1e9;
    const slots = Math.floor(max / SLOT + 1e-6);
    for (let k = 0; k <= slots; k++) {
      const d = k * SLOT;
      const c = cost(clock + d, x, z) + Math.abs(d - pref) * 3 + d * 0.8 + (k === 0 && fixed ? 10 : 0);
      if (c < bc) { bc = c; best = d; }
    }
    if (!(best >= SLOT * 0.5)) return 0;
    best = Math.min(max, best);
    S.rhAt = clock + dt0 + best; S.rhMax = max; S.rhFrame = frameN;
    book(S.rhAt - dt0, x, z, S);
    stats.held++;
    if (S.target) for (const f of flinches) if (f.u === S.target && f.t > 0) f.held = true;
    return best;
  }

  function unbook(S) {
    for (let i = booked.length - 1; i >= 0; i--) if (booked[i].S === S) booked.splice(i, 1);
  }

  /** A drawn round has left. */
  function went(R, S) {
    if (!live()) return;
    unbook(S);
    now++;
    book(clock, num(R.q.px, 0), num(R.q.pz, 0), null);
    const B = of(R);
    B.last = clock; B.late = num(S.rh, 0);
    if (B.late > 0) { stats.waited += B.late; if (B.late > stats.longest) stats.longest = B.late; }
    if (S.target) for (const f of flinches) if (f.u === S.target) f.t = -1;
    if (flinches.length) flushFlinch(false);
  }

  /** Whether a waiting round is to leave in this frame. */
  function due(S) {
    if (S.rhFrame === frameN - 1) return false;
    if (S.rh + dt0 > S.rhMax + 1e-6) return true;
    if (!(clock >= S.rhAt - 0.012)) return false;
    return now === 0;
  }

  function frame(dt) {
    frameN++;
    dt0 = Math.max(0, num(dt, 0));
    clock += dt0;
    fixed = 0; plan.clear();
    let n = 0;
    for (let i = 0; i < booked.length; i++) if (booked[i].t > clock - 0.2) booked[n++] = booked[i];
    booked.length = n;
    if (flinches.length && !live()) flushFlinch(true);
    if (flinches.length) {
      for (const f of flinches) { if (!f.held) f.t = -1; else f.t -= dt0; }
      flushFlinch(false);
    }
  }

  // ---------- sound ----------
  /** trigger.js: the round that follows, or has just been drawn, waits `t` seconds. */
  function hear(id, t, rocket) { heardId = id; heardT = t; heardAt = frameN; heardRocket = rocket ? t : 0; }
  function sound(id) {
    if (!live() || heardAt !== frameN || id !== heardId) return 0;
    const t = heardT;
    heardId = -1; heardT = 0;
    return t > 0 ? Math.min(MAX, t) : 0;
  }
  function boom() {
    if (!live() || heardAt !== frameN) return 0;
    const t = heardRocket;
    heardRocket = 0;
    return t > 0 ? Math.min(MAX, t) : 0;
  }

  // ---------- the man hit ----------
  /** idle.js: true when the flinch of squad u is to wait for the drawn round. */
  function flinch(u, g, fn) {
    if (!live() || !g.fx) return false;
    if (game !== g) { clear(); game = g; }
    let foot = false;
    for (let i = g.fx.length - 1; i >= 0; i--) {
      const f = g.fx[i];
      if (f.type === 'explode' && f.wk === 'shell' && hyp(f.x - u.x, f.y - u.y) < 1.5) return false;
      if (f.type !== 'tracer' || seen.has(f) || hyp(f.x1 - u.x, f.y1 - u.y) > 0.3) continue;
      const e = D.Entities && D.Entities.getById ? D.Entities.getById(g, f.src) : null;
      const def = e && e.tileW == null && D.config && D.config.units ? D.config.units[e.type] : null;
      if (!def || def.kind !== 'infantry' || e.pilot || f.wk !== 'bullet') return false;
      foot = true;
    }
    if (!foot) return false;
    for (const f of flinches) if (f.u === u) f.t = -1;
    flushFlinch(false);
    flinches.push({ u, fn, t: MAN + 0.05, held: false });
    stats.flinch++;
    return true;
  }
  function flushFlinch(all) {
    let n = 0;
    for (let i = 0; i < flinches.length; i++) {
      const f = flinches[i];
      if (all || f.t <= 0) { if (f.u.hp > 0) { try { f.fn(); } catch (e) { stats.failed++; } } } else flinches[n++] = f;
    }
    flinches.length = n;
  }
  function lost(S) {
    unbook(S);
    if (S.target) { for (const f of flinches) if (f.u === S.target) f.t = -1; flushFlinch(false); }
  }

  const api = (D.FPRhythm = {
    on: true, error: '', stats, MAX, MAN, OWN, live, fail,
    note: safe(note, undefined), hold: safe(hold, 0), went: safe(went, undefined), due: safe(due, true),
    frame: safe(frame, undefined), end() { now = 0; }, alive: safe(alive, true), failing: safe(failing, true), lost: safe(lost, undefined),
    hear: safe(hear, undefined), sound: safe(sound, 0), boom: safe(boom, 0), flinch: safe(flinch, false), clear,
    pending: () => flinches.length > 0,
  });
})(typeof window !== 'undefined' ? window : globalThis);
