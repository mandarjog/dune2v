/* global Dune2 */
/**
 * Who of a squad lets off its round, seen from the tank.
 *
 * The game fires one round for the whole squad. Here it leaves from the barrel of a man
 * who can be firing it: on his feet or settled prone, facing the target, rifle up. When
 * the first man is knocked down, shielding himself, running across, ducking or halfway
 * to the ground, his mate fires. When neither can, the drawn round waits a moment for
 * one of them, and is left out if that moment passes. The strike is still shown.
 *
 * No man is moved by this. The squad's muzzle, the rounds and flashes kept for the
 * inset, and the sound stay as they were. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const HOLD = 0.9; // seconds a drawn round waits for a man to be ready
  const FACE = 0.5, FACE_RUN = 0.4; // radians off the target he may face
  const BORE = 0.7; // radians off the target his rifle may point
  const RUN = 1.8; // m/s

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  let seed = 209209;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const stats = { shots: 0, lead: 0, mate: 0, held: 0, late: 0, dropped: 0, waited: 0, clear: 0, why: {} };
  const squads = new Map();
  const waiting = [];
  let host = null, kit = null, last = null, clock = 0, swept = 0;
  const live = () => api.on && !!D.FPIdle && !!D.FPIdle.hulls && !D.FPIdle.held;

  const wx = (q, x, z) => q.px + x * q.c + z * q.sn;
  const wz = (q, x, z) => q.pz - x * q.sn + z * q.c;
  const there = (s) => !!s && !!s.idle && !s.idle.gone && s.holder.visible;
  const lines = () => !!D.FPClearLine && !!D.FPIdle.hulls && !D.FPIdle.held && D.FPClearLine.on;
  const beats = [], beat = () => !!D.FPRhythm && D.FPRhythm.on;
  const runs = (m, q) => (m.dodge && m.dodge.on ? !!m.dodge.go : !!q.moving);

  function of(ss, q, u, game, root) {
    let R = q.trig;
    if (!R) R = q.trig = { q, ss, u, game, root, owed: 0, ahead: -9, shot: null, tx: 0, tz: 0, known: false, look: 0, at: 0, lastX: 0, lastZ: 0, fired: -9, shooter: 0, beat: null, rhythm: null };
    R.u = u; R.game = game; R.root = root; R.ss = ss;
    if (squads.get(u.id) !== R) squads.set(u.id, R);
    return R;
  }

  // ---------- the barrel ----------
  const bore = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  /** The end of man m's barrel in the world, and the way it points. */
  function barrel(m, q) {
    const g = m.s.rifle, F = m.fight, len = F ? F.len : m.s.heavy ? 1.17 : 0.8;
    g.updateWorldMatrix(true, false);
    const e = g.matrixWorld.elements;
    bore.x = e[12] + e[4] * 0.07 + e[8] * len;
    bore.y = e[13] + e[5] * 0.07 + e[9] * len;
    bore.z = e[14] + e[6] * 0.07 + e[10] * len;
    const l = hyp(e[8], e[10]);
    bore.dx = l > 1e-6 ? e[8] / l : 0; bore.dz = l > 1e-6 ? e[10] / l : 0;
    bore.flat = l / (Math.sqrt(l * l + e[9] * e[9]) || 1);
    if (m.cover && m.cover.there && D.FPCover && D.FPCover.muzzle) {
      const X = bore.x - q.px, Z = bore.z - q.pz, x = X * q.c - Z * q.sn, z = X * q.sn + Z * q.c;
      const clear = D.FPCover.muzzle(m, q, x, z);
      if (clear) { bore.x += wx(q, clear.x, clear.z) - wx(q, x, z); bore.z += wz(q, clear.x, clear.z) - wz(q, x, z); }
    }
    return bore;
  }

  function chest(s) {
    if (s.lineChest === undefined) s.lineChest = (s.model && s.model.getObjectByName && s.model.getObjectByName('Chest')) || null;
    const b = s.lineChest || s.holder;
    b.updateWorldMatrix(true, false);
    const e = b.matrixWorld.elements;
    return { x: e[12], y: e[13] + (s.lineChest ? 0.05 : 1.1), z: e[14] };
  }

  // ---------- readiness ----------
  /** Why man m cannot fire at (tx, tz) now, or ''. */
  function unable(m, q, tx, tz, loose) {
    if (!there(m.s)) return 'gone';
    const S = m.shock;
    if (S && S.on) return 'shock';
    if (S && S.held && S.phase === 'flee') return 'flee';
    if (m.low > 0.1) return 'rest';
    const F = m.fight, G = F && F.gnd, C = m.cover;
    if (G && G.u > 0.08 && G.u < 0.85) return 'dive';
    if (G && G.hugK > 0.4) return 'hug';
    if (C && C.there && C.duck > 0.35) return 'duck';
    const x = wx(q, m.x, m.z), z = wz(q, m.x, m.z), ex = tx - x, ez = tz - z, l = hyp(ex, ez) || 1;
    const a = q.yaw + m.yaw, cos = -(Math.sin(a) * ex + Math.cos(a) * ez) / l;
    const sp = m.trigSp || 0, moving = sp > RUN || (runs(m, q) && sp > 1.2);
    const lim = moving ? FACE_RUN : loose ? 0.6 : FACE;
    if (cos < Math.cos(lim)) return 'facing';
    if (moving && sp > 0.5 && (m.trigVx * ex + m.trigVz * ez) / (sp * l) < 0.8) return 'across';
    if (m.s.cur === 'rifle-reload' && !(F && F.k > 0.5)) return 'busy';
    if (F && (F.act === 'bolt' || F.act === 'reload') && F.cut > 0.15 && F.dur - F.t > 0.08 && F.t > 0.03) return 'busy';
    if (!loose && !runs(m, q) && (!F || F.w < 0.6)) return 'raise';
    const b = barrel(m, q);
    const bx = tx - b.x, bz = tz - b.z, bl = hyp(bx, bz) || 1;
    if ((b.dx * bx + b.dz * bz) / bl < Math.cos(BORE) || b.flat < 0.75) return 'rifle';
    // The drawn round starts at the barrel; from there his facing must hold as well.
    if (-(Math.sin(a) * bx + Math.cos(a) * bz) / bl < Math.cos(lim + 0.05)) return 'facing';
    return '';
  }

  const probe = { x: 0, z: 0, near: [] };
  function crosses(h, ax, az, bx, bz) {
    const c = Math.cos(h.heading), n = Math.sin(h.heading), dx = ax - h.x, dz = az - h.z, ex = bx - ax, ez = bz - az;
    const p = dx * c + dz * n, r = dz * c - dx * n, dp = ex * c + ez * n, dr = ez * c - ex * n;
    let t0 = 0, t1 = 1;
    for (let k = 0; k < 2; k++) {
      const o = k ? r : p, v = k ? dr : dp, w = (k ? h.hw : h.hl) * 0.85;
      if (Math.abs(v) < 1e-9) { if (Math.abs(o) >= w) return false; continue; }
      let a = (-w - o) / v, b = (w - o) / v;
      if (a > b) { const t = a; a = b; b = t; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 >= t1) return false;
    }
    return true;
  }
  const friends = [];
  /** The friendly squads about the line of this squad's round. */
  function friendsAbout(R, tx, tz) {
    friends.length = 0;
    const ax = R.q.px, az = R.q.pz, ex = tx - ax, ez = tz - az, l2 = ex * ex + ez * ez || 1, l = Math.sqrt(l2);
    for (const o of squads.values()) {
      if (o === R || o.u.owner !== R.u.owner || o.u.hp <= 0 || !o.q.on || o.game !== R.game) continue;
      const x = o.q.px - ax, z = o.q.pz - az, t = (x * ex + z * ez) / l2;
      if (t * l > -12 && t * l < l + 12 && Math.abs(x * ez - z * ex) / l < 12) friends.push(o);
    }
  }
  function inLine(m, R, ax, az, ex, ez, l2, l) {
    const lying = m.fight && m.fight.gnd && m.fight.gnd.u > 0.6;
    for (let i = 0; i < R.ss.length; i++) {
      const s = R.ss[i];
      if (s === m.s || !there(s)) continue;
      const p = s.idle, G = p.fight && p.fight.gnd;
      if (G && G.u > 0.6 && !lying) continue;
      const x = wx(R.q, p.x, p.z) - ax, z = wz(R.q, p.x, p.z) - az, t = (x * ex + z * ez) / l2;
      if (t > 0 && t * l < l - 1.5 && Math.abs(x * ez - z * ex) / l < 0.45) return true;
    }
    return false;
  }
  /** Whether a friend stands in the line of man m. */
  function blocked(m, q, R, tx, tz) {
    const b = barrel(m, q), ax = b.x, az = b.z, ex = tx - ax, ez = tz - az, l2 = ex * ex + ez * ez || 1, l = Math.sqrt(l2);
    if (inLine(m, R, ax, az, ex, ez, l2, l)) return true;
    for (let i = 0; i < friends.length; i++) if (inLine(m, friends[i], ax, az, ex, ez, l2, l)) return true;
    const crowd = D.FPIdle.hulls;
    if (!crowd || !crowd.gather) return false;
    probe.x = ax; probe.z = az;
    const near = crowd.gather(probe);
    for (let i = 0; i < near.length; i++) {
      const h = near[i], u = h.unit;
      if (!u || u.hp <= 0 || u.owner !== R.u.owner || hyp(h.x - tx, h.z - tz) < 5) continue;
      if (crosses(h, ax, az, tx, tz)) return true;
    }
    return false;
  }

  /** The man who should fire, or null. */
  function choose(R, tx, tz, loose) {
    const q = R.q, ss = R.ss;
    let best = null, bs = 1e9, shut = false, looked = false;
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i], m = s.idle;
      if (!m || unable(m, q, tx, tz, loose)) continue;
      let sc = i * 0.2;
      if ((m.trigSp || 0) > RUN || runs(m, q)) sc += 1;
      if (m.fight && m.fight.act) sc += 0.1;
      if (sc >= bs) continue;
      if (!looked) { looked = true; friendsAbout(R, tx, tz); }
      const no = blocked(m, q, R, tx, tz);
      if (no) sc += 1.2;
      if (!i) shut = no;
      if (sc < bs) { bs = sc; best = m; }
    }
    if (best && best.i && shut) stats.clear++;
    friends.length = 0;
    return best;
  }

  // ---------- where the squad is shooting ----------
  function look(R) {
    const u = R.u, game = R.game, o = u.order, q = R.q;
    if (R.shot) { R.tx = R.shot.e.x; R.tz = R.shot.e.z; R.known = true; return; }
    if (R.beat) { R.tx = R.beat.e.x; R.tz = R.beat.e.z; R.known = true; return; }
    if (q.cover && q.cover.T && q.cover.T.known) { R.tx = q.cover.T.x; R.tz = q.cover.T.z; R.known = true; return; }
    const e = o && o.type === 'attack' && o.targetId != null && D.Entities && D.Entities.getById ? D.Entities.getById(game, o.targetId) : null;
    if (e && e.hp > 0) {
      const c = e.tileW != null && D.Entities.buildingCenter ? D.Entities.buildingCenter(e) : e;
      if (Number.isFinite(c.x + c.y)) { R.tx = c.x * 10; R.tz = c.y * 10; R.known = true; return; }
    }
    if (R.fired > -9 && q.clock - R.fired < 4) { R.tx = R.lastX; R.tz = R.lastZ; R.known = true; return; }
    R.known = false;
  }

  /** Facing for a man halted in the open. He looks at what he shoots at. */
  function face(m, q, yaw) {
    const R = q.trig;
    if (!R || !R.known || !q.fight || !live()) return yaw;
    const X = R.tx - q.px, Z = R.tz - q.pz, x = X * q.c - Z * q.sn - m.x, z = X * q.sn + Z * q.c - m.z;
    if (!(x * x + z * z >= 9)) return yaw;
    const to = Math.atan2(-x, -z), d = wrap(to - yaw);
    if (Math.abs(d) > 1.3 && !R.shot) return yaw;
    const G = m.fight && m.fight.gnd;
    // A man lying down does not get up for a small correction.
    if (G && G.u > 0.12 && Math.abs(wrap(yaw - m.yaw)) < 0.5 && Math.abs(wrap(to - m.yaw)) < 0.65) return m.yaw + Math.max(-0.45, Math.min(0.45, wrap(to - m.yaw)));
    return to;
  }

  // ---------- in the squad's update ----------
  /** The squad has fired. True when the recoil is left to be given here. */
  function fired(ss, q, u, game, root, k) {
    kit = k;
    if (!live() || u.pilot || !host) return false;
    const R = of(ss, q, u, game, root);
    for (let i = 1; i < ss.length; i++) k.rr(0.3, 0.7); // the dice fall as before
    if (clock - R.ahead < 0.5) { R.ahead = -9; return true; }
    R.owed = 1;
    return true;
  }

  /** Before the men are posed: who gets ready. */
  function squad(ss, q, u, game, root, dt, fresh, k) {
    kit = k;
    if (!live() || u.pilot || !host) {
      if (q.trig) { for (const s of ss) if (s.idle) s.idle.readyUp = false; q.trig.known = false; }
      return;
    }
    const R = of(ss, q, u, game, root);
    if (fresh) { R.known = false; R.look = 0; R.fired = -9; for (const s of ss) if (s.idle) s.idle.trigX = undefined; }
    R.at = clock;
    if (R.owed > 1) { R.owed = 0; kick(R, ss[0].idle, R.tx, R.tz); } // never drawn: out of sight
    if (R.owed) R.owed++;
    if (R.beat) {
      look(R);
      for (let i = 0; i < ss.length; i++) {
        const m = ss[i].idle;
        if (!m) continue;
        m.readyUp = m === R.beat.shooter;
      }
      return;
    }
    if (!q.fight && !R.shot) { for (const s of ss) if (s.idle) s.idle.readyUp = false; return; }
    if ((R.look -= dt) <= 0 || R.shot) { R.look = 0.15; look(R); }
    const soon = q.due > 0 && q.due < 0.6;
    if (!soon && !R.shot && !R.owed) { for (const s of ss) if (s.idle) s.idle.readyUp = false; return; }
    const lead = ss[0].idle;
    const spare = !!R.shot || !!R.owed || !lead || !!unable(lead, q, R.tx, R.tz, true) || runs(lead, q) || (lines() && D.FPClearLine.spare(q));
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle;
      if (!m) continue;
      m.readyUp = i ? spare : !!R.shot || !!R.owed;
      const G = m.fight && m.fight.gnd;
      // Let the round go before lying down.
      if (R.shot && G && G.want && G.u <= 0 && !G.dive && G.wait < 0.08) G.wait = 0.08;
    }
  }

  /** After the men are posed. */
  function posed(ss, q, dt) {
    const R = q.trig;
    if (!R || !live() || dt <= 0) return;
    const k = 1 - Math.exp(-dt * 10);
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle;
      if (!m) continue;
      const x = wx(q, m.x, m.z), z = wz(q, m.x, m.z);
      if (m.trigX === undefined) { m.trigVx = m.trigVz = m.trigSp = 0; }
      else {
        let vx = (x - m.trigX) / dt, vz = (z - m.trigZ) / dt;
        const v = hyp(vx, vz);
        if (v > 14) { vx *= 14 / v; vz *= 14 / v; }
        m.trigVx += (vx - m.trigVx) * k; m.trigVz += (vz - m.trigVz) * k;
        m.trigSp = hyp(m.trigVx, m.trigVz);
      }
      m.trigX = x; m.trigZ = z;
    }
  }

  function kick(R, m, tx, tz) {
    if (!kit || !m) return;
    const q = R.q, ss = R.ss;
    R.shooter = m.i;
    m.readyUp = false;
    kit.recoil(m, 1);
    for (let i = 0; i < ss.length; i++) {
      const o = ss[i].idle;
      if (!o || o === m || !there(ss[i])) continue;
      o.readyUp = false;
      kit.later(o, 0.3 + 0.4 * rnd(), () => {
        if (R.shot || R.beat) return;
        if (!unable(o, q, tx, tz, true) && !(lines() && D.FPClearLine.shutFor(o))) kit.recoil(o, 0.8);
        else if (o.fight && o.fight.on) kit.loosed(o);
      });
    }
  }

  // ---------- the drawn round ----------
  function squadAt(a) {
    let best = null, bd = 0.08;
    for (const R of squads.values()) {
      const q = R.q, p = R.root.position;
      if (!q.on || !q.muzzle || Math.abs(p.x - a.x) > 25 || Math.abs(p.z - a.z) > 25) continue;
      const l = q.muzzle.position, c = Math.cos(R.root.rotation.y), n = Math.sin(R.root.rotation.y);
      if (Math.abs(p.x + l.x * c + l.z * n - a.x) + Math.abs(p.z - l.x * n + l.z * c - a.z) > 1) continue;
      q.muzzle.updateWorldMatrix(true, false);
      const e = q.muzzle.matrixWorld.elements, d = Math.abs(e[12] - a.x) + Math.abs(e[13] - a.y) + Math.abs(e[14] - a.z);
      if (d < bd) { bd = d; best = R; }
    }
    return best;
  }

  function findTarget(R, S) {
    const fx = R.game.fx || [], u = R.u;
    let f = null, at = -1;
    for (let i = 0; i < fx.length; i++) {
      const g = fx[i];
      if (g.type !== 'tracer' || g.src !== u.id || taken.has(g)) continue;
      f = g; at = i; break;
    }
    // The latest round of this squad is the one being drawn.
    for (let i = fx.length - 1; i > at && f; i--) if (fx[i].type === 'tracer' && fx[i].src === u.id && !taken.has(fx[i])) { f = fx[i]; at = i; break; }
    if (!f) return;
    taken.add(f);
    S.rhFx = at;
    for (let i = at + 1; i < fx.length; i++) {
      const g = fx[i];
      if (g.type === 'explode' && g.kill && hyp(g.x - f.x1, g.y - f.y1) < 0.3) { S.kill = true; break; }
    }
    const units = R.game.units;
    for (let i = 0; i < units.length; i++) {
      const e = units[i];
      if (e.hp > 0 && e.owner !== u.owner && Math.abs(e.x - f.x1) < 0.25 && Math.abs(e.y - f.y1) < 0.25) { S.target = e; break; }
    }
    if (!S.target) return;
    S.ux = S.target.x * 10; S.uz = S.target.y * 10;
    const T = squads.get(S.target.id);
    if (T && T.q.on && S.on && S.on.man) {
      let bd = 0.5;
      for (const s of T.ss) {
        if (!there(s)) continue;
        const c = chest(s), d = Math.abs(c.x - S.on.man.x) + Math.abs(c.y - S.on.man.y) + Math.abs(c.z - S.on.man.z);
        if (d < bd) { bd = d; S.man = s; }
      }
    }
  }
  const taken = new WeakSet();

  /** Keep a waiting round on the man or hull it was fired at. */
  function follow(S) {
    let x, y, z;
    if (S.man) {
      if (!there(S.man)) return false;
      const c = chest(S.man);
      x = c.x; y = c.y; z = c.z;
    } else if (S.target) {
      if (S.target.hp <= 0) return false;
      const h = S.hull;
      if (h) { x = S.e0.x + h.position.x - S.hx; y = S.e0.y + h.position.y - S.hy; z = S.e0.z + h.position.z - S.hz; }
      else { x = S.e0.x + S.target.x * 10 - S.ux; y = S.e0.y; z = S.e0.z + S.target.y * 10 - S.uz; }
    } else return true;
    if (!Number.isFinite(x + y + z)) return false;
    const dx = x - S.e.x, dy = y - S.e.y, dz = z - S.e.z;
    S.e.x = x; S.e.y = y; S.e.z = z;
    if (S.on) {
      if (S.on.man) { S.on.man.x += dx; S.on.man.y += dy; S.on.man.z += dz; }
      else if (S.on.spots) for (const p of S.on.spots) { p.x += dx; p.y += dy; p.z += dz; }
      else if (S.heavy && S.on.x !== undefined) { S.on.x += dx; S.on.y += dy; S.on.z += dz; }
    }
    if (S.B) { S.B.x += dx; S.B.y += dy; S.B.z += dz; }
    return true;
  }

  /** For effects.js: a round is about to be drawn. Null leaves it as it is. */
  function take(a, b, kind, hit, on) {
    last = null;
    if (!live() || !host || !squads.size || (kind !== 'bullet' && kind !== 'rocket')) return null;
    if (on && on.light === false) return null;
    const R = squadAt(a);
    if (!R || R.u.pilot) return null;
    if (beat()) D.FPRhythm.hear(-1, 0, false);
    if (R.beat) endBeat(R.beat, true);
    if (R.shot && R.shot.cl && lines()) flush(R.shot);
    if (R.shot) drop(R.shot);
    const e = on && on.man ? on.man : on && on.spots && on.spots[0] ? on.spots[0] : on && kind === 'rocket' && on.x !== undefined ? on : b;
    if (!Number.isFinite(e.x + e.y + e.z)) return null;
    const S = {
      R, kind, hit, on: on ? Object.assign({}, on) : null, a: { x: a.x, y: a.y, z: a.z }, e: { x: e.x, y: e.y, z: e.z },
      state: 'wait', t: 0, ends: [], lit: false, to: null, dur: 0.05, heavy: kind === 'rocket', flash: false, from: null, dir: null,
      man: null, target: null, hull: null, kill: false, B: null, split: kind === 'bullet' || (hit === 'armor' && !!on),
      shooter: null, rh: 0, rhAt: 0, rhMax: 0, rhFx: -1, rhFrame: 0, rhLook: 0, rhWait: 0, rhKill: false, rhShut: false, rhBld: null, rhPart: false,
    };
    if (S.on && S.on.spots) S.on.spots = S.on.spots.map((p) => Object.assign({}, p));
    if (S.on && S.on.man) S.on.man = Object.assign({}, S.on.man);
    if (on && on.hull && on.hull.obj) { S.hull = on.hull.obj; S.hx = S.hull.position.x; S.hy = S.hull.position.y; S.hz = S.hull.position.z; }
    findTarget(R, S);
    if (beat() && S.rhFx >= 0) D.FPRhythm.note(R, S, R.game.fx, S.rhFx);
    if (R.owed) R.owed = 0;
    else if (R.u.weapon && R.u.weapon.cooldownLeft > (R.q.cd || 0) + 0.05) R.ahead = clock;
    R.lastX = e.x; R.lastZ = e.z; R.fired = R.q.clock; R.look = 0;
    stats.shots++;
    const dead = R.u.hp <= 0;
    const line = lines() && D.FPClearLine.reaches(R.q);
    let m;
    if (line) m = dead ? null : D.FPClearLine.choose(R, S, false, true);
    else {
      m = dead ? null : choose(R, e.x, e.z, false);
      if (!m && !dead && (S.kill || !S.split)) m = choose(R, e.x, e.z, true);
    }
    if (!m) {
      const lead = R.ss[0].idle, why = dead ? 'gone' : lead ? unable(lead, R.q, e.x, e.z, false) : 'gone';
      stats.why[why] = (stats.why[why] || 0) + 1;
    }
    S.shooter = m;
    if (m) aim(S, m);
    last = S;
    return S;
  }

  function aim(S, m) {
    const b = barrel(m, S.R.q);
    S.from = { x: b.x, y: b.y, z: b.z };
    const dx = S.e.x - b.x, dy = S.e.y - b.y, dz = S.e.z - b.z, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    S.dir = { x: dx / l, y: dy / l, z: dz / l };
  }

  /** For effects.js: what it drew for the inset, and what is left to draw from the tank. */
  function drew(S, ends, lit, to, dur) {
    S.ends = ends; S.lit = lit; S.dur = dur;
    S.B = ends[0].arms ? ends[0].arms.B : null;
    if (to && !(S.on && S.on.man) && !(S.on && S.on.spots) && !(S.on && S.on.x !== undefined)) S.e = { x: to.x, y: to.y, z: to.z };
    S.e0 = { x: S.e.x, y: S.e.y, z: S.e.z };
    if (S.shooter && lines() && D.FPClearLine.reaches(S.R.q)) {
      const m = D.FPClearLine.choose(S.R, S, false, false);
      if (m) S.shooter = m;
      if (waiting.length <= 40 && D.FPClearLine.holds(S.R, S)) {
        S.shooter = null;
        stats.held++;
        S.R.shot = S;
        waiting.push(S);
        return;
      }
    }
    if (S.shooter && beat()) {
      const t = D.FPRhythm.hold(S.R, S, squads);
      if (t > 0) {
        S.rhShut = lines() && D.FPClearLine.reaches(S.R.q) && !!D.FPClearLine.shut;
        S.R.beat = S; beats.push(S);
        D.FPRhythm.hear(S.R.u.id, t, S.heavy);
        return;
      }
    }
    if (S.shooter) { aim(S, S.shooter); loose(S); return; }
    if (S.kill || !S.split || S.R.u.hp <= 0 || waiting.length > 40) { drop(S); return; }
    stats.held++;
    S.R.shot = S;
    waiting.push(S);
  }

  function loose(S) {
    const m = S.shooter, R = S.R;
    S.state = 'go';
    if (R.shot === S) R.shot = null;
    if (R.beat === S) R.beat = null;
    if (m.i) stats.mate++; else stats.lead++;
    if (S.t > 0) { stats.late++; stats.waited += S.t; }
    if (S.B) { S.B.dx = S.dir.x; S.B.dy = S.dir.y; S.B.dz = S.dir.z; }
    if (S.lit) host.tracer(S.from, S.e, Math.max(0.05, hyp(S.e.x - S.from.x, S.e.z - S.from.z) / (S.heavy ? 220 : 320)), S.heavy);
    if (S.flash) host.flash(S.from, S.dir, S.kind);
    strikes(S, S.dur);
    kick(R, m, S.e.x, S.e.z);
    if (beat()) D.FPRhythm.went(R, S);
    if (api.seen) api.seen(R.u.id, m.i, S.from, S.e, S);
  }

  function strikes(S, t) {
    if (!S.split) return;
    for (let i = 0; i < S.ends.length; i++) host.strike(S.ends[i], S.kind, S.hit, t + i * 0.08);
  }

  /** Another round is coming: let off the one waiting for a clear line. */
  function flush(S) {
    if (S.state !== 'wait' || S.R.u.hp <= 0 || !follow(S)) return;
    const m = D.FPClearLine.waiting(S.R, S, true, 0);
    if (m) { S.shooter = m; aim(S, m); loose(S); }
  }

  function drop(S) {
    if (S.state !== 'wait') return;
    S.state = 'drop';
    stats.dropped++;
    if (S.R.shot === S) S.R.shot = null;
    if (S.R.beat === S) { S.R.beat = null; if (D.FPRhythm) D.FPRhythm.lost(S); }
    for (const s of S.R.ss) if (s.idle) s.idle.readyUp = false;
    strikes(S, 0);
    if (api.seen) api.seen(S.R.u.id, -1, null, S.e, S);
  }

  /** For effects.js: the flash that follows. True when it is dealt with here. */
  function flash(p, dir, kind) {
    const S = last;
    last = null;
    if (!S || S.kind !== kind || Math.abs(S.a.x - p.x) + Math.abs(S.a.y - p.y) + Math.abs(S.a.z - p.z) > 0.05) return false;
    if (S.state === 'go') host.flash(S.from, S.dir, kind);
    else S.flash = true;
    return true;
  }

  /** Whether man m can fire the waiting round now, along a line no worse than before. */
  function beatMan(S) {
    const R = S.R, m0 = S.shooter;
    if (lines() && D.FPClearLine.reaches(R.q)) {
      const m = D.FPClearLine.choose(R, S, false, false);
      if (m && D.FPClearLine.shut && !S.rhShut) return null;
      return m;
    }
    if (S.rhWait === 0 && !unable(m0, R.q, S.e.x, S.e.z, false)) return m0;
    return choose(R, S.e.x, S.e.z, false);
  }
  /** The round waiting for its beat leaves, or goes back to waiting for a man or a clear line. */
  function endBeat(S, must) {
    const R = S.R, B = D.FPRhythm;
    if (S.state !== 'wait') return true;
    if (R.u.hp <= 0 || R.u.pilot || !R.q.on || (B && !B.alive(S)) || !follow(S)) {
      if (B) B.stats[R.u.hp <= 0 ? 'dead' : 'gone']++;
      drop(S);
      return true;
    }
    let m = beatMan(S);
    if (!m && S.rh > 0 && lines() && D.FPClearLine.reaches(R.q)) {
      m = D.FPClearLine.choose(R, S, false, false);
      if (m) { S.shooter = m; if (D.FPClearLine.holds(R, S)) { R.beat = null; if (B) { B.lost(S); B.stats.handed++; } S.shooter = null; stats.held++; R.shot = S; waiting.push(S); return true; } }
    }
    if (m) { S.shooter = m; aim(S, m); loose(S); return true; }
    R.beat = null;
    if (B) { B.lost(S); B.stats.handed++; }
    if (must) { drop(S); return true; }
    S.shooter = null; S.rhWait = 0;
    stats.held++;
    R.shot = S;
    waiting.push(S);
    return true;
  }
  function runBeats(dt, on) {
    const B = D.FPRhythm;
    let n = 0;
    if (beats.length > 1) beats.sort((a, b) => a.rhAt - b.rhAt);
    for (let i = 0; i < beats.length; i++) {
      const S = beats[i], R = S.R;
      if (S.state !== 'wait' || R.beat !== S) continue;
      if (S.rhWait > 0) S.rh += dt;
      S.rhWait++;
      if (!on || !live()) { drop(S); continue; }
      try {
        if (!beat() || R.u.hp <= 0 || R.u.pilot || !B.alive(S) || !follow(S) || B.due(S)) { endBeat(S, false); continue; }
        const m = S.shooter;
        if (S.rhWait > 1) {
          if (unable(m, R.q, S.e.x, S.e.z, false) || B.failing(m, R.q)) { B.stats.early++; endBeat(S, false); continue; }
          if (++S.rhLook % 3 === 0 && !S.rhShut && lines() && D.FPClearLine.reaches(R.q)) {
            const o = D.FPClearLine.choose(R, S, false, true);
            if (!o || D.FPClearLine.shut) { B.stats.early++; endBeat(S, false); continue; }
          }
        }
      } catch (e) {
        if (B) B.fail(e);
        if (S.state === 'wait' && R.beat === S) { try { endBeat(S, false); } catch (e2) { if (S.state === 'wait' && R.beat === S) drop(S); } }
        continue;
      }
      beats[n++] = S;
    }
    beats.length = n;
  }

  /** Every frame, before the effects move on. */
  function update(dt, on) {
    clock += dt;
    last = null;
    if (lines()) D.FPClearLine.frame(dt);
    if (clock - swept > 1) {
      swept = clock;
      for (const [id, R] of squads) if (R.u.hp <= 0 || !R.q.on || clock - R.at > 3) {
        if (R.shot) drop(R.shot);
        if (R.beat) drop(R.beat);
        squads.delete(id);
      }
    }
    if (beat()) D.FPRhythm.frame(dt);
    else if (D.FPRhythm && D.FPRhythm.pending()) D.FPRhythm.clear();
    if (beats.length) runBeats(dt, on);
    if (!waiting.length) { if (D.FPRhythm) D.FPRhythm.end(); return; }
    let n = 0;
    for (let i = 0; i < waiting.length; i++) {
      const S = waiting[i], R = S.R;
      if (S.state !== 'wait') continue;
      S.t += dt;
      if (!on || !live() || R.u.hp <= 0 || !R.q.on || S.t + S.rh > HOLD || !follow(S) || (S.rhBld && !(S.rhBld.hp > 0))) { drop(S); continue; }
      const m = lines() && (S.cl || D.FPClearLine.reaches(R.q)) ? D.FPClearLine.waiting(R, S, S.t > HOLD * 0.6, HOLD) : choose(R, S.e.x, S.e.z, S.t > HOLD * 0.6);
      if (m) { S.shooter = m; aim(S, m); loose(S); continue; }
      waiting[n++] = S;
    }
    waiting.length = n;
    if (D.FPRhythm) D.FPRhythm.end();
  }

  function clear() {
    for (const S of waiting) if (S.R.shot === S) S.R.shot = null;
    waiting.length = 0;
    for (const S of beats) if (S.R.beat === S) S.R.beat = null;
    beats.length = 0;
    if (D.FPRhythm) D.FPRhythm.clear();
    last = null;
    for (const R of squads.values()) { R.owed = 0; R.ahead = -9; R.shot = null; R.beat = null; }
    squads.clear();
    if (lines()) D.FPClearLine.clear();
  }

  const api = (D.FPTrigger = {
    on: true, stats, HOLD, unable, barrel, face, fired, squad, posed, take, drew, flash, update, clear, seen: null,
    /** effects.js: { tracer, flash, strike } for the tank view alone. */
    bind(h) { host = h; },
    held: () => waiting.length,
    beats: () => beats.length,
  });
})(typeof window !== 'undefined' ? window : globalThis);
