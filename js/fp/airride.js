/* global Dune2 */
/**
 * Weight and gunnery of the vehicles seen from the ornithopter.
 *
 * Hulls rest on the carriage of js/fp/ride.js, fitted to the run of their tracks, and
 * carry a sprung mass on top of it: the nose lifts pulling away and dips braking, and a
 * cannon shot shoves the hull back and rocks it. At a steady speed nothing moves.
 *
 * Guns are laid before an enemy comes into range, keep the enemy they have between
 * shots and swing round with some weight. Guns set into the hull, which the batched
 * models merge into it, traverse and recoil in the vertex shader. Each instance carries
 * their pose above the range of its weathering color, so damaged hulls and hulls in mid
 * hand-over between models (airhurt.js, airsteady.js) take the same pose along.
 *
 * Presentation only: hull paths and the simulation are untouched. Positions are world
 * meters, headings map facings. Pitch is positive nose up, roll positive right side up.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  const wrap = (a) => {
    if (a <= Math.PI && a >= -Math.PI) return a;
    if (a > Math.PI && a < 3 * Math.PI) return a - TAU;
    if (a < -Math.PI && a > -3 * Math.PI) return a + TAU;
    a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a;
  };

  const LEAD = 2.2; // tiles beyond range at which a gun is laid on an enemy
  const HOLD = 3; // seconds a gun stays laid after losing its target
  const DWELL = 0.35; // seconds a new enemy must stay the nearest before the gun leaves the old one
  const FAR = 200; // detail level beyond which hulls carry no weight and guns look about less often

  // ---------- sprung mass ----------
  const DAMP = 0.55;
  const RING = Math.sqrt(1 - DAMP * DAMP);
  const SWING = Math.exp((-DAMP * Math.acos(DAMP)) / RING);

  /** Exact step of an underdamped spring [x, v] pulled toward `rest`. */
  function swing(a, rest, w, dt) {
    if (a[0] === rest && a[1] === 0) return;
    const e = a[0] - rest, k = DAMP * w, wd = w * RING;
    const decay = Math.exp(-k * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt) / wd;
    a[0] = rest + decay * (e * c + (a[1] + k * e) * sn);
    a[1] = decay * (a[1] * c - (k * a[1] + w * w * e) * sn);
  }

  const weaponOf = (u) => { const def = u && D.config && D.config.units[u.type]; return (def && def.weapon) || null; };

  /** Where the tracks of a batched model meet the ground, in the model's own meters. */
  function gripOf(v) {
    const info = v.info || {}, C = v.obj && v.obj.crowd, K = C && C.K && (C.K.airTank || C.K);
    if (info.grip) return info.grip;
    if (!K) return null;
    if (K.airGrip !== undefined) return K.airGrip;
    K.airGrip = null;
    const g = K.parts && K.parts[0] && K.parts[0].geo, P = g && g.attributes && g.attributes.position && g.attributes.position.array;
    if (!P) return null;
    // Only what lies under the tracks counts: a steering tail trails behind them.
    const tx = K.info.tread || 1, tw = (K.info.treadW || 0.5) * 0.6 + 0.05;
    const under = (i) => Math.abs(Math.abs(P[i - 1]) - tx) < tw;
    let low = 1e9;
    for (let i = 1; i < P.length; i += 3) if (P[i] < low && under(i)) low = P[i];
    let a = 1e9, b = -1e9;
    for (let i = 1; i < P.length; i += 3) if (P[i] < low + 0.2 && under(i)) { const z = P[i + 1]; if (z < a) a = z; if (z > b) b = z; }
    if (b - a > 1) K.airGrip = [a, b];
    return K.airGrip;
  }

  function make(v) {
    const info = v.info || {}, C = v.obj.crowd, k = (C && C.s) || 1, len = info.len || 7;
    const g = gripOf(v);
    const seat = D.FPRide.seat({ len, tread: info.tread, grip: g ? [g[0] * k, g[1] * k] : null });
    const w = weaponOf(v.u), shell = !!w && w.kind === 'shell', type = v.u && v.u.type;
    const mounts = (v.parts && v.parts.mounts) || [];
    const u = v.u;
    return {
      drive: v.drive, seat, w, shell, k,
      // Weight.
      hz: TAU * 1.15 * clamp(Math.sqrt(7.7 / len), 0.85, 1.25),
      nod: Math.min(0.1, 0.26 / seat.reach),
      lean: Math.min(0.065, 0.09 / seat.wide),
      kick: shell ? (type === 'siegeTank' ? 1.2 : 1) : 0,
      shove: type === 'siegeTank' ? 0.34 : 0.28,
      speed: v.drive.speed || 0, shift: 0, side: 0, awake: false,
      p: [0, 0], r: [0, 0], bx: [0, 0], bz: [0, 0], tw: [0, 0],
      pitch: 0, roll: 0, y: 0, ox: 0, oz: 0, twist: 0, moved: false, base: null, baseK: 1, posed: false, soon: false, bore: null,
      // Guns.
      aim: v.aim, rate: 0, on: null, cand: null, candT: 0, spot: null, wait: 0, lost: 0, held: false,
      fixed: null, last: null, lastOn: null, hurry: 0, asked: null, fresh: true, fired: false,
      cool: u && u.weapon ? u.weapon.cooldownLeft || 0 : 0,
      yaw: mounts.map((m) => (m.arc ? m.arc[0] : 0)), spin: mounts.map(() => 0), pick: 0,
      stroke: mounts.map((m) => (shell ? Math.min(0.5, Math.abs(m.muzzle.position.z) * 0.26) : 0)),
      t: 9, shotBy: -1, back: 0, col: null, sky: false,
    };
  }

  function stateOf(v) {
    let s = v.airRide;
    if (!s || s.drive !== v.drive) s = v.airRide = make(v);
    return s;
  }

  // ---------- what is about ----------
  const CELL = 4; // tiles
  const field = { game: null, tick: -1, n: -1, cells: new Map(), used: [], shots: new Map(), blds: [] };
  const keyOf = (i, j) => (i + 256) * 1024 + (j + 256);

  /** Index units and this tick's shots once per simulation tick. */
  function look(game) {
    const tick = game.tick != null ? game.tick : -2;
    if (field.game === game && field.tick === tick && field.n === game.units.length && tick !== -2) return field;
    field.game = game; field.tick = tick; field.n = game.units.length;
    for (const a of field.used) a.length = 0;
    field.used.length = 0;
    const units = game.units;
    for (let i = 0; i < units.length; i++) {
      const q = units[i];
      if (q.hp <= 0) continue;
      const key = keyOf(Math.floor(q.x / CELL), Math.floor(q.y / CELL));
      let a = field.cells.get(key);
      if (!a) field.cells.set(key, (a = []));
      if (!a.length) field.used.push(a);
      a.push(q);
    }
    field.blds.length = 0;
    for (const b of game.buildings || []) if (b.hp > 0 && b.type !== 'concrete') field.blds.push(b);
    field.shots.clear();
    for (const p of game.projectiles || []) if (p.src != null) field.shots.set(p.src, p);
    for (const f of game.fx || []) if (f.type === 'tracer' && f.src != null) field.shots.set(f.src, f);
    return field;
  }

  const cx = (e) => (e.tileW != null ? e.tileX + e.tileW / 2 : e.x);
  const cy = (e) => (e.tileW != null ? e.tileY + e.tileH / 2 : e.y);
  const alive = (e) => !!e && !(e.hp != null && e.hp <= 0);
  const gapTo = (u, e) => { const dx = cx(e) - u.x, dy = cy(e) - u.y; return Math.sqrt(dx * dx + dy * dy); };
  const sees = (game, u, x, y) => !D.Combat || !D.Combat.canSee || D.Combat.canSee(game, u.owner, x, y);

  /** The nearest enemy within `r` tiles, as the simulation would choose it. */
  function nearest(game, u, r, minR) {
    const F = look(game);
    let best = null, near = r;
    const i0 = Math.floor((u.x - r) / CELL), i1 = Math.floor((u.x + r) / CELL), j0 = Math.floor((u.y - r) / CELL), j1 = Math.floor((u.y + r) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = F.cells.get(keyOf(i, j));
      if (!a) continue;
      for (let n = 0; n < a.length; n++) {
        const q = a[n];
        if (q.owner === u.owner || q.hp <= 0) continue;
        const dx = q.x - u.x, dy = q.y - u.y, d = Math.sqrt(dx * dx + dy * dy);
        if (d < near && d >= minR && sees(game, u, q.x, q.y)) (best = q), (near = d);
      }
    }
    for (let n = 0; n < F.blds.length; n++) {
      const b = F.blds[n];
      if (b.owner === u.owner || b.hp <= 0) continue;
      const x = cx(b), y = cy(b), dx = x - u.x, dy = y - u.y;
      if (dx > near || dx < -near || dy > near || dy < -near) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < near && d >= minR && sees(game, u, x, y)) (best = b), (near = d);
    }
    return best;
  }

  const spotAt = (s, x, y) => (s.spot && s.spot.x === x && s.spot.y === y ? s.spot : (s.spot = { x, y }));

  function seek(game, u, s) {
    const o = u.order, w = s.w, r = w.range + LEAD;
    if (o) {
      if (o.type === 'attack-ground') return o.x != null && Math.hypot(o.x - u.x, o.y - u.y) <= r + 1 ? spotAt(s, o.x, o.y) : null;
      if (o.type === 'harvest' || o.type === 'deploy') return null;
      if (o.type === 'attack' && D.Entities) {
        const e = D.Entities.getById(game, o.targetId);
        if (alive(e)) return gapTo(u, e) <= r ? e : null;
      }
    }
    return nearest(game, u, r, w.minRange || 0);
  }

  /** What the shot just fired went at. */
  function shotAt(game, u, s) {
    const f = look(game).shots.get(u.id);
    if (!f) return null;
    if (f.type === 'tracer') {
      const e = nearest(game, { x: f.x1, y: f.y1, owner: u.owner }, 0.8, 0);
      return e || spotAt(s, f.x1, f.y1);
    }
    const e = f.targetId != null && D.Entities ? D.Entities.getById(game, f.targetId) : null;
    return alive(e) ? e : spotAt(s, f.tx, f.ty);
  }

  function bearing(v, e, units, buildings) {
    const d = v.drive;
    if (e.id != null) {
      const ev = e.tileW != null ? buildings && buildings.get(e.id) : units && units.get(e.id);
      if (ev && ev.obj && ev.obj.visible) {
        const p = ev.drive || ev.obj.position;
        return Math.atan2(p.z - d.z, p.x - d.x);
      }
    }
    const F = D.FPFrame;
    return Math.atan2(F.toWorldZ(cy(e)) - d.z, F.toWorldX(cx(e)) - d.x);
  }

  const loaded = (u, w) => !w.recharge || !u.weapon || u.weapon.ammo == null || u.weapon.ammo >= ((u.weapon.volleyLeft | 0) > 0 || !w.volley ? 1 : w.volley);

  /** Swing `rate` toward closing `off` radians. Returns the turn taken. */
  const T = { turn: 0, rate: 0 };
  function traverse(rate, diff, most, push, gain, dt) {
    const off = Math.abs(diff);
    const goal = Math.sign(diff) * Math.min(most, Math.sqrt(1.5 * push * off), off * gain);
    rate += clamp(goal - rate, -push * dt * 1.4, push * dt * 1.4);
    let turn = rate * dt;
    if (Math.abs(turn) >= off && turn * diff > 0) (turn = diff), (rate = 0);
    T.turn = turn; T.rate = rate;
    return T;
  }

  // Fire at the craft (js/fp/flak.js) is kept apart from the battle; watch it go by.
  const sky = { game: null, S: null, f: null, at: { x: 0, y: 0 }, fired: new Set() };
  function listen() {
    const K = D.FPFlak;
    if (!K || !K.step || K.step.heard) return;
    const step0 = K.step;
    K.step = function (S, game, f) {
      const r = step0.apply(this, arguments);
      if (sky.S !== S || sky.fired.size > 32) sky.fired.clear();
      sky.game = game; sky.S = S; sky.f = f;
      sky.at.x = f.x / D.FPFrame.TILE; sky.at.y = f.z / D.FPFrame.TILE;
      if (r && r.fired) for (const q of r.fired) if (!q.tower) sky.fired.add(q.src);
      return r;
    };
    K.step.heard = true;
  }
  const aloft = (game, u) => (sky.game === game && D.FPFlak && sky.S.guns.size && !sky.f.lost && sky.S.guns.has(u.id) ? sky.at : null);

  function track(game, v, s, dt, units, buildings, far) {
    const u = v.u, w = s.w;
    const cool = u.weapon ? u.weapon.cooldownLeft || 0 : 0;
    const fired = (s.fired = cool > s.cool + 0.3);
    s.cool = cool;
    if (sky.fired.size && sky.game === game && sky.fired.delete(u.id)) s.fired = true;
    const up = aloft(game, u);
    if (!!up !== s.sky) (s.sky = !!up), (s.wait = 0);
    const armed = loaded(u, w);
    const ready = armed && cool < 0.9;
    const asked = u.order && u.order.type === 'attack' ? u.order.targetId : null;
    s.wait -= dt;
    if (s.cand) s.candT += dt;
    if (fired || s.wait <= 0 || asked !== s.asked || (s.on && !alive(s.on))) {
      const ordered = asked !== s.asked;
      s.asked = asked;
      const every = far ? 0.6 : ready ? (s.on ? 0.12 : 0.2) : 0.4;
      s.wait = every + ((u.id || 0) % 7) * 0.012;
      let e = fired ? shotAt(game, u, s) || seek(game, u, s) : seek(game, u, s);
      // A gun with nobody on the ground in reach turns on the craft it is firing at.
      if (up && !fired && (!e || gapTo(u, e) > w.range)) e = up;
      if (!fired && !ordered && e && e !== up && s.on && s.on !== e && s.on.id != null && alive(s.on)) {
        const held = gapTo(u, s.on);
        if (held <= w.range) {
          // Between shots, and while two enemies trade places, the gun keeps the one it has.
          if (!ready || (cool > 0.35 && (s.cand !== e || s.candT < DWELL))) {
            if (s.cand !== e) (s.cand = e), (s.candT = 0);
            e = s.on;
          }
        } else if (!ready && held <= w.range + LEAD && gapTo(u, e) > w.range) e = s.on;
        else if (held <= w.range + LEAD && gapTo(u, e) > w.range && gapTo(u, e) > held - 0.5) e = s.on;
      }
      if (e !== s.on || (s.cand && !alive(s.cand))) (s.cand = null), (s.candT = 0);
      if (e) (s.on = e), (s.lost = 0), (s.held = true), (s.fixed = null);
      else if (s.on && (!alive(s.on) || gapTo(u, s.on) > w.range + LEAD + 1)) s.on = null;
      if (fired) {
        s.hurry = 0.6; s.lost = 0; s.held = true;
        if (!e) (s.on = null), (s.fixed = u.facing), (s.wait = 0.5);
        else if (e.id == null) s.wait = 0.6;
      }
    }
    if (s.on && !alive(s.on)) s.on = null;
    let want = null;
    if (s.on) {
      want = bearing(v, s.on, units, buildings);
      if (gapTo(u, s.on) > w.range + LEAD) s.lost += dt; else s.lost = 0;
    } else if (s.held) {
      s.lost += dt;
      want = s.fixed != null ? s.fixed : s.aim;
    }
    if (s.lost > HOLD) (s.on = null), (s.held = false), (s.fixed = null), (want = null);
    s.hurry = Math.max(0, s.hurry - dt);
    const stow = !!v.airRoll && v.airRoll.stow;
    const laid = want != null && !stow;
    if (!laid) want = v.hull;
    if (s.fresh) {
      // Coming into view already laid.
      s.aim = want; s.rate = 0; s.last = want; s.lastOn = s.on;
      return;
    }
    let follow = 0;
    const on = s.on || (laid ? s : null);
    if (on !== s && s.last != null && s.lastOn === on) follow = clamp(wrap(want - s.last) / dt, -2.5, 2.5);
    s.last = want; s.lastOn = on;
    const soon = laid && (s.hurry > 0 || (s.on && (s.on === up || (ready && gapTo(u, s.on) <= w.range + 0.8))));
    const heavy = s.shell && !soon ? 0.85 : 1;
    const most = (s.hurry > 0 ? 6.2 : soon ? 5 : laid ? 2.6 : 1.3) * heavy;
    const push = (s.hurry > 0 ? 50 : soon ? 32 : laid ? 10 : 4) * heavy;
    const t = traverse(s.rate, wrap(want - s.aim) - follow * dt, most, push, soon ? 14 : 7, dt);
    s.rate = t.rate;
    s.aim = wrap(s.aim + follow * dt + t.turn);
    s.soon = soon;
  }

  // ---------- the hull ----------

  function still(s) {
    for (const a of [s.p, s.r, s.bx, s.bz, s.tw]) a[0] = a[1] = 0;
    s.awake = false;
  }

  function weigh(v, s, dt) {
    const d = v.drive;
    const top = Math.max(4, (v.driveOpts && v.driveOpts.top) || 10);
    const speed = d.speed || 0, dv = speed - s.speed;
    s.speed = speed;
    if (dv !== 0 || s.shift !== 0) {
      s.shift = s.shift * Math.exp(-dt / 0.35) + clamp(dv, -top, top);
      if (dv === 0 && Math.abs(s.shift) < 1e-4) s.shift = 0;
    }
    const across = clamp(((d.yaw || 0) * speed) / (top * 1.1), -1.5, 1.5);
    if (across !== 0 || s.side !== 0) {
      s.side += (across - s.side) * ease(5, dt);
      if (across === 0 && Math.abs(s.side) < 1e-4) s.side = 0;
    }
    const fired = s.kick > 0 && s.fired;
    // Jostling in traffic leaves the hull level; only a real pull or stop moves it.
    if (!s.awake && !fired && Math.abs(s.shift) < 0.14 * top && Math.abs(s.side) < 0.25) return;
    s.awake = true;
    const q = s.shift / top, mag = Math.max(0, Math.abs(q) - 0.14);
    const load = Math.sign(q) * Math.tanh(mag / 0.28);
    const side = Math.sign(s.side) * Math.tanh(Math.max(0, Math.abs(s.side) - 0.25) / 0.8);
    const wb = s.hz * 1.25;
    if (fired) {
      const dir = s.bore != null ? s.bore : s.aim, rel = wrap(dir - v.hull), j = (s.kick * s.hz) / SWING;
      s.p[1] += Math.cos(rel) * 1.05 * s.nod * j;
      s.r[1] += Math.sin(rel) * 0.9 * s.lean * j;
      // The whole hull gives a little along the line of fire.
      const b = (s.shove * wb) / SWING;
      s.bx[1] -= Math.cos(dir) * b;
      s.bz[1] -= Math.sin(dir) * b;
      // A gun off to one side twists the hull.
      const m = v.parts.mounts && v.parts.mounts[s.pick];
      if (m && m.arc) s.tw[1] += clamp(-m.t.position.x * 0.5, -1, 1) * Math.cos(rel) * 0.035 * j;
    }
    swing(s.p, 0.7 * s.nod * load, s.hz, dt);
    swing(s.r, 0.6 * s.lean * side, s.hz * 1.15, dt);
    swing(s.bx, 0, wb, dt);
    swing(s.bz, 0, wb, dt);
    swing(s.tw, 0, s.hz, dt);
    if (Math.abs(load) < 0.01 && Math.abs(side) < 0.01 &&
        Math.abs(s.p[0]) + Math.abs(s.r[0]) + Math.abs(s.tw[0]) + 0.1 * (Math.abs(s.p[1]) + Math.abs(s.r[1]) + Math.abs(s.tw[1])) + 0.2 * (Math.abs(s.bx[0]) + Math.abs(s.bz[0])) + 0.02 * (Math.abs(s.bx[1]) + Math.abs(s.bz[1])) < 5e-4) {
      still(s);
    }
    s.pitch = s.nod * Math.tanh(s.p[0] / s.nod);
    s.roll = s.lean * Math.tanh(s.r[0] / s.lean);
    const lim = s.shove * 1.5;
    s.ox = lim * Math.tanh(s.bx[0] / lim);
    s.oz = lim * Math.tanh(s.bz[0] / lim);
    s.twist = 0.05 * Math.tanh(s.tw[0] / 0.05);
  }

  // ---------- the guns ----------

  /** Pose the mounts. `rel` is the aim relative to the hull, left positive. */
  function lay(v, s, dt) {
    const mounts = v.parts.mounts, n = mounts.length;
    if (!n) return;
    const rel = wrap(v.hull - s.aim);
    const laid = s.held && !(v.airRoll && v.airRoll.stow);
    // The mount that will fire: the one that bears best, keeping the one in use on a near tie.
    let best = 0, least = 1e9;
    for (let i = 0; i < n; i++) {
      const m = mounts[i];
      let off = 0;
      if (m.arc) {
        const d = wrap(rel - m.arc[0]);
        off = Math.abs(d - clamp(d, -m.arc[1], m.arc[1])) + Math.abs(d) * 0.05 - (i === s.pick ? 0.04 : 0);
      }
      if (off < least) (least = off), (best = i);
    }
    s.pick = best;
    const M = mounts[best];
    let bears = true;
    if (M.arc) bears = Math.abs(wrap(rel - M.arc[0])) - M.arc[1] < 0.15;
    if (s.fired) (s.t = 0), (s.shotBy = bears ? best : -1);
    else s.t += dt;
    const t = s.t;
    s.back = t < 0.06 ? 0.35 + (0.65 * t) / 0.06 : t < 0.85 ? 0.5 + 0.5 * Math.cos((Math.PI * (t - 0.06)) / 0.79) : 0;
    for (let i = 0; i < n; i++) {
      const m = mounts[i];
      if (m.arc) {
        const c = m.arc[0], h = m.arc[1], d = wrap(rel - c);
        const out = Math.abs(d) - h;
        // The firing gun reaches as far as it can; the others join in where they bear.
        const to = laid && (i === best ? out < 1.2 : out < 0.3) ? c + clamp(d, -h, h) : c;
        if (s.fresh) (s.yaw[i] = to), (s.spin[i] = 0);
        else if (to !== s.yaw[i] || s.spin[i] !== 0) {
          const quick = i === best && s.soon;
          const r = traverse(s.spin[i], to - s.yaw[i], i === best ? (s.hurry > 0 ? 6 : quick ? 5 : 3) : 2, i === best ? (s.hurry > 0 ? 60 : quick ? 40 : 14) : 8, i === best ? 16 : 7, dt);
          s.yaw[i] += r.turn; s.spin[i] = r.rate;
        }
        m.t.rotation.y = s.yaw[i];
      } else {
        s.yaw[i] = rel;
        m.t.rotation.y = rel;
      }
      m.gun.position.z = m.z;
      m.gun.rotation.x = 0.02;
    }
    s.fresh = false;
    v.parts.muzzle = M.muzzle;
    v.onTarget = !v.parts.fixed || bears;
    s.bore = M.arc && bears ? wrap(v.hull - s.yaw[best]) : s.aim;
  }

  /**
   * Seat a driven hull seen from the air and lay its guns. False leaves it to the older path.
   * `dist` is the flight's detail level for it.
   */
  function pose(game, v, dt, x, z, heightAt, units, buildings, dist) {
    if (api.off || !v.drive || !v.u || !D.FPRide || !D.FPRide.carry) return false;
    const s = stateOf(v), S = s.seat, o = v.obj, u = v.u;
    dt = dt > 0 ? Math.min(dt, 0.25) : 0;
    const far = dist >= FAR;
    const guns = !!(s.w && game && v.parts && v.parts.mounts && v.parts.mounts.length);
    s.fired = false;
    if (guns && (dt > 0 || s.fresh)) {
      track(game, v, s, dt, units, buildings, far);
      lay(v, s, dt);
    }
    if (guns) v.aim = s.aim;
    const jumped = !S.fresh && (x - S.x) * (x - S.x) + (z - S.z) * (z - S.z) > 64;
    D.FPRide.carry(S, dt, x, z, v.hull, v.apron || heightAt);
    const sag = D.Combat && D.Combat.isImmobile && D.Combat.isImmobile(u) ? (u.id % 2 ? 0.06 : -0.06) : 0;
    v.tilt = S.pitch; v.roll = S.roll; v.still = false;
    if (jumped) {
      still(s); s.shift = s.side = s.pitch = s.roll = s.ox = s.oz = s.twist = 0; s.speed = v.drive.speed || 0;
    } else if (dt > 0) {
      if (!far || s.awake) {
        if (far) s.fired = false;
        weigh(v, s, dt);
      } else (s.speed = v.drive.speed || 0), (s.shift = s.side = 0);
    }
    let y = S.y, pitch = S.pitch, roll = S.roll + sag;
    s.moved = s.awake;
    if (s.awake) {
      if (o.matrixWorld && o.matrixWorld.clone) {
        if (!s.base) s.base = o.matrixWorld.clone();
        o.position.y = y; o.rotation.x = pitch; o.rotation.z = roll;
        o.updateMatrix();
        s.base.copy(o.matrix);
        s.baseK = o.scale.x;
      }
      s.y = -s.pitch * S.mid - 0.3 * (Math.abs(s.pitch) * S.reach + Math.abs(s.roll) * S.wide);
      y += s.y; pitch += s.pitch; roll += s.roll;
      o.position.x = x + s.ox; o.position.z = z + s.oz;
      o.rotation.y += s.twist;
    } else s.y = 0;
    o.position.y = y; o.rotation.x = pitch; o.rotation.z = roll;
    s.posed = true;
    return true;
  }

  /** Whether pose() has laid this hull's guns this frame. */
  function laid(v) {
    const s = v.airRide;
    if (!s || !s.posed) return false;
    s.posed = false;
    return !!(s.w && v.parts.mounts.length);
  }

  /** The hull's undisturbed footing, for the shade under it. */
  function ground(v, o) {
    const s = v.airRide;
    if (!s || !s.moved || !s.base || v.shift || api.off || v.drive !== s.drive || (o.crowd && o.crowd.wreck)) return null;
    const k = o.scale.x / s.baseK;
    if (k !== 1) { const e = s.base.elements; for (let i = 0; i < 11; i++) e[i] *= k; s.baseK = o.scale.x; }
    return s.base;
  }

  // ---------- guns merged into batched models ----------
  // Per vertex aGun: pivot x, pivot z, rest yaw, and 1 + mount (+ 8 for the barrel). 0 is hull.
  // Per instance each color channel holds 2 * (1 + code) + weathering in 1/1024 steps.
  const STEPS = 1024, MOST = 4095, SPAN = 1.6, STROKE = 0.6;
  const PARS = `
attribute vec4 aGun;
float gunCode(float c) { return c > 1.5 ? floor(c * 0.5) - 1.0 : -1.0; }
float gunWear(float c) { return c > 1.5 ? c - 2.0 * floor(c * 0.5) : c; }
vec2 gunTurn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }
`;
  const PREP = `
float gunA = 0.0; vec2 gunB = vec2(0.0);
#if defined( USE_INSTANCING ) && defined( USE_INSTANCING_COLOR )
if (aGun.w > 0.5 && instanceColor.r > 1.5) {
  float gi = mod(aGun.w, 8.0) - 1.0;
  float g0 = gunCode(instanceColor.r), g1 = gunCode(instanceColor.g), g2 = gunCode(instanceColor.b);
  if (aGun.w > 16.0) {
    gi = mod(aGun.w, 16.0) - 1.0;
    float gc = gi < 0.5 ? g0 : gi < 1.5 ? g1 : gi < 2.5 ? floor(g2 / 64.0) * 65.0 : mod(g2, 64.0) * 65.0;
    gunA = (gc / ${MOST}.0 * 2.0 - 1.0) * ${SPAN.toFixed(2)};
  } else {
    float gc = gi < 0.5 ? g0 : g1;
    gunA = (gc / ${MOST}.0 * 2.0 - 1.0) * ${SPAN.toFixed(2)};
    if (aGun.w > 8.0 && abs(floor(g2 / 1024.0) - gi) < 0.5) {
      float ra = aGun.z, rb = mod(g2, 1024.0) / 1023.0 * ${STROKE.toFixed(2)};
      gunB = vec2(sin(ra), cos(ra)) * rb;
    }
  }
  objectNormal.xz = gunTurn(objectNormal.xz, gunA);
}
#endif
`;
  const MOVE = `
if (aGun.w > 0.5) {
  transformed.xz = aGun.xy + gunTurn(transformed.xz + gunB - aGun.xy, gunA);
  vN = normal;
}
`;

  function splice(src) {
    if (!src.includes('vW = instanceColor;') || !src.includes('vN = objectNormal;') || !src.includes('#include <beginnormal_vertex>')) return null;
    return src
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + PREP)
      .replace('vN = objectNormal;', 'vN = objectNormal;' + MOVE)
      .replace('vW = instanceColor;', 'vW = vec3(gunWear(instanceColor.r), gunWear(instanceColor.g), gunWear(instanceColor.b));');
  }

  let patched = false;
  /** Every batched armor material, the one that warms the damaged shader among them, takes the same code. */
  function install() {
    const A = D.FPArmor;
    if (patched || !A || !A.material) return;
    const make0 = A.material;
    A.material = function (scheme) {
      const m = make0.apply(this, arguments);
      if (scheme && scheme.side && m && m.onBeforeCompile) {
        const prev = m.onBeforeCompile, key = m.customProgramCacheKey;
        m.onBeforeCompile = function (sh, r) {
          prev.call(this, sh, r);
          const out = splice(sh.vertexShader);
          if (out) sh.vertexShader = out; else api.rigid = true;
        };
        m.customProgramCacheKey = function () { return key.call(this) + '-guns'; };
      }
      return m;
    };
    patched = true;
  }

  const pack = (wear, code) => 2 * (1 + clamp(Math.round(code), 0, MOST)) + Math.min(STEPS - 1, Math.floor(wear * STEPS)) / STEPS;
  const unpack = (c) => (c > 1.5 ? Math.floor(c * 0.5) - 1 : -1);
  const yawCode = (a) => (clamp(a / SPAN, -1, 1) * 0.5 + 0.5) * MOST;

  /** Tag the vertices of `geo`, merged from `root` as cmdunits merges it. */
  function tags(root, skip, mounts, many, count) {
    const out = new Float32Array(count * 4);
    let at = 0;
    const walk = (o, tag) => {
      if (skip && skip.has(o)) return;
      const i = mounts.findIndex((m) => m.t === o);
      if (i >= 0) {
        const m = mounts[i];
        tag = i < (many ? 4 : 2) ? [m.t.position.x, m.t.position.z, m.arc ? m.arc[0] : 0, 1 + i + (many ? 16 : 0)] : null;
      } else if (tag && o.name === 'gun' && !many) tag = [tag[0], tag[1], tag[2], tag[3] + 8];
      if (o.isMesh) {
        const n = o.geometry.attributes.position.count;
        if (tag) for (let k = 0; k < n && at + k < count; k++) out.set(tag, (at + k) * 4);
        at += n;
      }
      for (const c of o.children) walk(c, tag);
    };
    walk(root, null);
    return at === count ? out : null;
  }

  function tag(geo, root, skip, mounts, many, tail) {
    if (!geo || geo.index) return false;
    const n = geo.attributes.position.count, cut = geo.userData && geo.userData.split;
    const head = cut ? cut[0] : n;
    const a = tags(root, skip, mounts, many, head);
    if (!a) return false;
    let all = a;
    if (cut) {
      const b = tail && tail.attributes.aGun;
      if (!b) return false;
      all = new Float32Array(n * 4);
      all.set(a); all.set(b.array, head * 4);
    }
    const Attr = geo.attributes.position.constructor;
    const attr = new Attr(all, 4);
    geo.setAttribute('aGun', attr);
    return true;
  }

  /** Called once a batched model's geometry is merged. `tail` is the light model's parts for a detailed one. */
  function rig(K, src, mounts, geos, tail) {
    try {
      if (!patched) return;
      const fixed = mounts.filter((m) => m.arc), free = mounts.filter((m) => !m.arc);
      const w = D.config && D.config.units[K.type] && D.config.units[K.type].weapon;
      if (!w) return;
      if (!tail) K.airGuns = null;
      else if (!K.airGuns) return;
      const many = fixed.length > 2;
      let ok = false;
      if (fixed.length) ok = tag(geos[0], src, new Set(free.map((m) => m.t)), fixed, many, tail && tail[0].geo);
      if (w.kind === 'shell') free.forEach((m, i) => { if (geos[i + 1] && tag(geos[i + 1], m.t, null, [m], false, tail && tail[i + 1].geo)) ok = true; });
      if (!tail && ok) K.airGuns = { many, fixed: fixed.map((m) => mounts.indexOf(m)), free: free.map((m) => mounts.indexOf(m)) };
    } catch (e) { console.warn('air guns skipped', e); }
  }

  const strokeCode = (s, k, slot) => slot * 1024 + Math.round(clamp((k === s.shotBy ? s.back * s.stroke[k] : 0) / STROKE, 0, 1) * 1023);
  const turnOf = (G, s, mounts, j) => { const k = G.fixed[j]; return k == null ? 0 : s.yaw[k] - mounts[k].arc[0]; };

  /** The weathering color of instance part `i`, carrying the pose of its guns. */
  function tint(v, C, i) {
    const G = C.K.airGuns, s = v.airRide, c = C.wear;
    if (!G || !s || api.off || api.rigid || C.wreck || !v.drive) return c;
    if (!s.col) s.col = { r: 0, g: 0, b: 0 };
    const o = s.col;
    if (i > 0) {
      const k = G.free[i - 1];
      o.r = pack(c.r, yawCode(0)); o.g = pack(c.g, yawCode(0)); o.b = pack(c.b, k != null ? strokeCode(s, k, 0) : 0);
      return o;
    }
    if (!G.fixed.length) return c;
    const mounts = v.parts.mounts;
    o.r = pack(c.r, yawCode(turnOf(G, s, mounts, 0)));
    o.g = pack(c.g, yawCode(turnOf(G, s, mounts, 1)));
    if (G.many) o.b = pack(c.b, Math.round(yawCode(turnOf(G, s, mounts, 2)) / 65) * 64 + Math.round(yawCode(turnOf(G, s, mounts, 3)) / 65));
    else {
      const j = G.fixed.indexOf(s.shotBy);
      o.b = pack(c.b, j >= 0 ? strokeCode(s, s.shotBy, j) : 0);
    }
    return o;
  }

  listen();
  install();
  const api = { off: false, rigid: false, pose, laid, ground, rig, tint, splice, install, pack, unpack, yawCode, SPAN, LEAD, HOLD };
  D.AirRide = api;
})(typeof window !== 'undefined' ? window : globalThis);
