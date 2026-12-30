/* global Dune2 */
/**
 * How the vehicle the player drives answers its own gun, hits, nearby blasts and
 * collisions. Presentation only: the barrel runs back, the hull rocks on its
 * springs and the eye takes one shove that settles. Every shove is a closed-form
 * pulse, so it looks the same at any frame rate and ends exactly at rest. The aim
 * is taken from where the eye would be without it.
 * Directions are world x/z. Pitch is positive nose up, roll positive right side up.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  /** Unchanged up to 60% of `lim`, then easing toward it. */
  function limit(v, lim) {
    const a = Math.abs(v), k = lim * 0.6;
    if (a <= k) return v;
    return Math.sign(v) * (k + (lim - k) * (1 - Math.exp(-(a - k) / (lim - k))));
  }

  // ---------- the shape of one shove ----------

  const END = 5; // in units of the time to peak
  const lobe = (u) => (u <= 0 ? 0 : u * u * u * Math.exp(3 * (1 - u)));
  const tail = (u) => 1 - smooth(3, END, u);
  /** One push that peaks at u = 1 and dies away, with `back` of a slower rebound. */
  function shape(back, lag) {
    const raw = (u) => (lobe(u) - back * lobe(u / lag)) * tail(u);
    let top = 0;
    for (let i = 1; i < 400; i++) top = Math.max(top, raw(i / 200));
    return (u) => (u <= 0 || u >= END ? 0 : raw(u) / top);
  }
  const SHAPES = {
    kick: { T: 0.085, f: shape(0.16, 2.4) }, // the eye after a shot
    jolt: { T: 0.095, f: shape(0.2, 2.4) }, // the eye after a hit
    push: { T: 0.13, f: shape(0.15, 2.2) }, // the eye in a blast wave
    tap: { T: 0.06, f: shape(0, 2) }, // a bullet on the plate
    rock: { T: 0.2, f: shape(0.3, 2.3) }, // the hull on its springs
  };

  // ---------- weights ----------

  const weaponOf = (e) => {
    if (!e || !D.config) return null;
    const def = e.tileW != null ? D.config.buildings[e.type] : D.config.units[e.type];
    return (def && def.weapon) || null;
  };

  /** How hard a vehicle's own gun kicks; a combat tank's cannon is 1. */
  function kickOf(type) {
    const w = weaponOf({ type });
    if (!w) return 0;
    if (w.kind === 'shell') return clamp(Math.sqrt((w.damage || 18) / 18), 0.7, 1.3);
    if (w.kind === 'rocket') return 0.4;
    return 0.12 + 0.08 * clamp((w.damage || 6) / 9, 0, 1.3);
  }

  /** Meters a barrel runs back. */
  function strokeOf(type, m) {
    const w = weaponOf({ type });
    if (!w || !m) return 0;
    const len = Math.max(0, -m.muzzle.position.z - 0.1);
    if (w.kind === 'shell') return Math.min(0.34, len * 0.125);
    return Math.min(0.07, len * 0.045);
  }

  // Share of the stroke left at full elevation, where the breech nears the deck.
  const HIGH = { 'usa:combatTank:p': 0.28, 'usa:quad:p': 0 };
  /** Share of the stroke a gun raised by `pitch` has room for. */
  const room = (pitch, key) => 1 - (1 - (HIGH[key] != null ? HIGH[key] : 0.65)) * smooth(0.12, 0.3, pitch);

  /** How hard a hit of `dmg` tells; a combat tank's shell is 1. */
  function blowOf(dmg, kind) {
    if (!(dmg > 0)) return 0;
    const k = Math.min(1.5, dmg <= 18 ? Math.pow(dmg / 18, 0.85) : 1 + 0.6 * Math.log(dmg / 18));
    return kind === 'bullet' ? Math.min(0.12, 0.05 + k * 0.13) : kind === 'rocket' ? k * 0.8 : k;
  }

  /** Strength of the red flash for a hit of `dmg`. */
  function flashOf(dmg, kind) {
    if (!(dmg > 0)) return 0;
    if (kind === 'bullet') return clamp(0.12 + dmg / 60, 0.12, 0.28);
    return clamp(0.35 + (dmg / 18) * 0.5, 0.35, 1);
  }

  const harm = (w, u) => {
    if (!w) return 0;
    const def = D.config.units[u.type] || {};
    return Math.max(1, Math.floor(w.damage * (w.vsV != null ? w.vsV : 1)) - (def.armor || 0));
  };

  // ---------- state ----------

  function create(type, info) {
    info = info || {};
    const len = info.len || 7, g = info.grip || [-len * 0.35, len * 0.35];
    const reach = Math.max(1.7, (g[1] - g[0]) / 2 - 0.1), wide = Math.max(0.8, info.tread || len / 6);
    const def = (D.config && D.config.units[type]) || {};
    const w = def.weapon;
    return {
      type, kick: kickOf(type), shell: !!w && w.kind === 'shell',
      mid: -(g[0] + g[1]) / 2, reach, wide,
      nod: Math.min(0.075, 0.2 / reach), lean: Math.min(0.06, 0.075 / wide),
      pace: clamp(Math.sqrt(len / 7), 0.85, 1.15),
      // Light hulls are thrown further by the same blow.
      give: clamp(Math.sqrt(220 / (def.hp || 220)), 0.9, 1.25),
      pulses: [],
      gun: { t: 9, from: 0, at: 0, on: null, y: null, stroke: 0 },
      numb: 0, // how used to bullets the crew has grown
      tired: 0, // recent weight of blasts and blows
      bumpAt: 9, pace0: 0,
      hull: { y: 0, pitch: 0, roll: 0 },
      cam: { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, kick: 0 },
      eye: { x: 0, y: 0, z: 0, tx: 0, tz: 0, wx: 0, wz: 0, kick: 0 },
      seen: new WeakSet(), shells: [], fresh: true, hp: null, crash: null, flash: 0, bitten: false,
      base: null, held: false, rest: null, live: null,
    };
  }

  /**
   * Add a shove. (dx, dz): the way the eye is thrown. `tilt` turns the hull: +1 lifts
   * the side the shove comes from. Amounts are shares of a full shove.
   */
  function shove(s, kind, dx, dz, o) {
    const l = Math.hypot(dx, dz);
    if (l > 1e-6) (dx /= l), (dz /= l);
    else {
      // From nowhere in particular: a dip and a nod.
      const a = s.hullAt || 0;
      (dx = -Math.cos(a)), (dz = -Math.sin(a));
      o = Object.assign({}, o, { move: (o.move || 0) * 0.3, turn: (o.turn || 0) * 0.6, up: -0.6 * (o.move || 0), rock: (o.rock || 0) * 0.5 });
    }
    // What is already moving leaves less room for more.
    const share = kind === 'tap' ? 1 : 1 / (1 + 0.6 * s.tired);
    if (kind !== 'tap') s.tired = Math.min(2, s.tired + Math.max(o.move || 0, o.rock || 0) * share);
    if (s.pulses.length >= 16) return;
    s.pulses.push({ t: 0, kind, dx, dz, move: (o.move || 0) * share, tilt: (o.tilt == null ? 1 : o.tilt) * (o.turn || 0) * share,
      up: (o.up || 0) * share, twist: (o.twist || 0) * share, rock: (o.rock || 0) * share * (o.tilt == null ? 1 : o.tilt), sink: (o.sink || 0) * share, kick: (o.kick || 0) * share });
  }

  /** The player's gun fired along map facing `aim`. */
  function fire(s, aim, m) {
    const k = s.kick;
    if (!(k > 0)) return;
    const dx = -Math.cos(aim), dz = -Math.sin(aim);
    if (s.shell) shove(s, 'kick', dx, dz, { move: k, turn: k, up: 0.35 * k, rock: k, sink: 0.5 * k, kick: k });
    else shove(s, 'tap', dx, dz, { move: k, turn: k, rock: k * 0.5, kick: k });
    const g = s.gun;
    g.from = g.on === m || !m ? g.at : 0;
    g.t = 0;
    g.on = m || null;
  }

  /** A round struck, travelling along (dx, dz). Returns the flash it deserves. */
  function hit(s, dmg, kind, dx, dz) {
    let k = blowOf(dmg, kind) * s.give;
    if (!(k > 0)) return 0;
    if (kind === 'bullet') {
      // The first rounds are felt; a steady stream fades to nothing.
      const left = Math.max(0, 1 - s.numb);
      s.numb = Math.min(1.6, s.numb + 0.45);
      k *= left * left;
      if (k > 0.01) shove(s, 'tap', dx, dz, { move: k, turn: k, twist: k, rock: k * 0.6, kick: k });
      return flashOf(dmg, kind);
    }
    shove(s, 'jolt', dx, dz, { move: k, turn: k, twist: k, up: 0.3 * k, rock: k, sink: 0.6 * k, kick: k });
    return flashOf(dmg, kind);
  }

  /** A blast of size `size` (a shell 0.9, a tank 1.8, a building 3) `dist` meters off, pushing along (dx, dz). */
  function blast(s, size, dist, dx, dz) {
    const reach = 14 + 14 * size;
    if (!(dist < reach)) return;
    const near = 1 - dist / reach;
    const k = Math.min(1.1, near * near * 0.75 * size) * s.give;
    if (k < 0.04) return;
    shove(s, 'push', dx, dz, { move: k, turn: k * 0.8, twist: k * 0.6, up: 0.5 * k, rock: k * 0.8, sink: -0.4 * k, kick: k * 0.6 });
  }

  /**
   * Struck something lying along (dx, dz) from the hull, with the simulation's
   * `impact` (about 1 for a full-speed ram). Driving into it throws the weight on
   * toward it; being rammed throws it away.
   */
  function bump(s, impact, dx, dz, into) {
    const k = Math.min(1.2, impact * 1.1);
    if (k < 0.06 || s.bumpAt < 0.35) return;
    s.bumpAt = 0;
    if (into) shove(s, 'jolt', dx, dz, { move: k, turn: k, twist: k * 0.5, up: -0.3 * k, rock: k, sink: 0.5 * k, kick: k });
    else shove(s, 'jolt', -dx, -dz, { move: k, turn: k, twist: k * 0.5, up: 0.2 * k, rock: k, sink: 0.4 * k, kick: k });
  }

  // Full-strength travel of the eye.
  const MOVE = 0.08, TURN = 0.022, TWIST = 0.008, LIFT = 0.05;

  /** Advance every shove by dt. `hull` and `look` are map facings. */
  function step(s, dt, hull, look) {
    dt = dt > 0 ? Math.min(dt, 0.25) : 0;
    s.hullAt = hull;
    s.numb = Math.max(0, s.numb - dt * 0.5);
    s.tired *= Math.exp(-dt / 0.35);
    if (s.tired < 1e-3) s.tired = 0;
    s.bumpAt += dt;
    const g = s.gun;
    if (g.t < 9) {
      g.t += dt;
      const out = s.shell ? 0.06 : 0.035, home = s.shell ? 0.42 * s.pace : 0.2;
      if (g.t < out) { const q = g.t / out; g.at = g.from + (1 - g.from) * (1 - (1 - q) * (1 - q) * (1 - q)); }
      else if (g.t < out + home) { const q = (g.t - out) / home; g.at = 1 - q * q * q * (q * (q * 6 - 15) + 10); }
      else (g.at = 0), (g.t = 9);
    }
    const E = s.eye, H = s.hull;
    if (!s.pulses.length) return s;
    let mx = 0, mz = 0, tx = 0, tz = 0, wx = 0, wz = 0, up = 0, rx = 0, rz = 0, sink = 0, kick = 0, n = 0;
    for (const p of s.pulses) {
      p.t += dt;
      const S = SHAPES[p.kind], R = p.kind === 'tap' ? SHAPES.tap : SHAPES.rock;
      const u = p.t / S.T, r = p.t / (R.T * s.pace);
      if (u >= END && (r >= END || !(p.rock || p.sink))) continue;
      s.pulses[n++] = p;
      const a = S.f(u), b = R.f(r);
      mx += p.dx * p.move * a; mz += p.dz * p.move * a;
      tx += p.dx * p.tilt * a; tz += p.dz * p.tilt * a;
      wx += p.dx * p.twist * a; wz += p.dz * p.twist * a;
      up += p.up * a; kick += p.kick * Math.max(0, a);
      rx += p.dx * p.rock * b; rz += p.dz * p.rock * b;
      sink += p.sink * b;
    }
    s.pulses.length = n;
    E.x = limit(mx * MOVE, 0.14); E.z = limit(mz * MOVE, 0.14); E.y = limit(up * LIFT, 0.06);
    E.tx = tx; E.tz = tz; E.wx = wx; E.wz = wz;
    E.kick = Math.min(1.2, kick);
    // Thrown along a direction, the side behind lifts.
    const c = Math.cos(hull), sn = Math.sin(hull);
    H.pitch = limit(-(rx * c + rz * sn) * 0.75 * s.nod, s.nod);
    H.roll = limit(-(-rx * sn + rz * c) * 0.75 * s.lean, s.lean);
    H.y = n ? -H.pitch * s.mid - 0.45 * (Math.abs(H.pitch) * s.reach + Math.abs(H.roll) * s.wide) - limit(sink * 0.03, 0.05) : 0;
    if (!n) E.x = E.y = E.z = E.tx = E.tz = E.wx = E.wz = E.kick = H.pitch = H.roll = 0;
    return aimEye(s, look == null ? hull : look);
  }

  /** Carry the eye's shove round into the frame of the view. */
  function aimEye(s, look) {
    const E = s.eye, C = s.cam, c = Math.cos(look), sn = Math.sin(look);
    C.x = E.x; C.y = E.y; C.z = E.z; C.kick = E.kick;
    C.pitch = limit(-(E.tx * c + E.tz * sn) * TURN, 0.036);
    C.roll = limit(-(-E.tx * sn + E.tz * c) * TURN, 0.036);
    C.yaw = limit((-E.wx * sn + E.wz * c) * TWIST, 0.012); // positive to the right
    return s;
  }

  /** Share of the eye's motion kept in each view. */
  function gain(mode, zoom) {
    if (mode === 'chase') return { move: 1.3, turn: 0.4 };
    const z = Math.pow(Math.max(1, zoom || 1), 1.6);
    return mode === 'cabin' ? { move: 0.6 / z, turn: 0.8 / z } : { move: 1 / z, turn: 1 / z };
  }

  // ---------- reading the battle ----------

  const centerOf = (e) => (e.tileW != null ? { x: e.tileX + e.tileW / 2, y: e.tileY + e.tileH / 2 } : e);
  const find = (game, id) => (id != null && D.Entities && D.Entities.getById ? D.Entities.getById(game, id) : null);
  const SAND = '#c2a05a';

  /** A crash between two hulls, from D.Crash.take(). */
  function crashed(s, e, me) {
    if (e.a !== me && e.b !== me) return;
    const o = e.a === me ? e.b : e.a;
    s.crash = { x: e.x, y: e.y, ox: o.x, oy: o.y, v: e.v };
  }

  function blastSize(f) {
    if (f.kill === 'building') return 3;
    if (f.kill === 'vehicle') return 1.8;
    if (!f.impact) return Math.min(2.5, (f.r || 0.5) * 2);
    return f.heavy ? 1.4 : 0.9;
  }

  /** Take in what happened to `u` since the last frame. */
  function watch(s, game, u, m, dt) {
    const fx = game.fx || [], live = game.projectiles || [];
    if (s.fresh) {
      s.fresh = false; s.hp = u.hp;
      for (const f of fx) s.seen.add(f);
      s.shells = live.slice();
      return;
    }
    const lost = Math.max(0, s.hp - u.hp);
    s.hp = u.hp;
    s.flash = 0; s.bitten = false;
    const blows = [], blasts = [];
    // Shells that came down since last frame.
    const landed = [];
    for (const p of s.shells) if (live.indexOf(p) < 0) landed.push(p);
    s.shells = live.slice();
    for (const p of landed) {
      if (p.owner === u.owner) continue;
      const d = Math.hypot(p.tx - u.x, p.ty - u.y);
      if (p.ground ? d <= (p.heavy ? 1.1 : 0.8) + 0.1 : p.targetId === u.id) blows.push({ kind: 'shell', dmg: harm(p.weapon, u), dx: p.tx - p.x, dz: p.ty - p.y, p });
    }
    for (let i = 0; i < fx.length; i++) {
      const f = fx[i];
      if (s.seen.has(f)) continue;
      s.seen.add(f);
      if (f.type === 'muzzle') {
        if (f.src === u.id) fire(s, s.aim != null ? s.aim : u.facing, m);
      } else if (f.type === 'tracer') {
        if (!lost || f.src === u.id || f.owner === u.owner || f.wk === 'shell') continue;
        const d = Math.hypot(f.x1 - u.x, f.y1 - u.y);
        if (d > (f.src == null ? 0.95 : 0.3)) continue;
        const src = find(game, f.src);
        blows.push({ kind: f.wk || 'bullet', dmg: harm(weaponOf(src), u) || (f.wk === 'rocket' ? 10 : 4), dx: f.x1 - f.x0, dz: f.y1 - f.y0 });
      } else if (f.type === 'explode' && f.x != null) {
        const d = Math.hypot(f.x - u.x, f.y - u.y);
        if (d > 8) continue;
        if (f.color === SAND) { if (d < 0.4) s.bitten = true; continue; }
        if (f.kill === 'infantry' || (f.impact && f.wk !== 'shell')) continue;
        if (f.impact) {
          const b = blows.find((q) => q.p && !q.f && Math.abs(q.p.tx - f.x) < 0.05 && Math.abs(q.p.ty - f.y) < 0.05);
          if (b) { b.f = f; continue; }
          if (landed.some((p) => Math.abs(p.tx - f.x) < 0.05 && Math.abs(p.ty - f.y) < 0.05)) { blasts.push({ f, d }); continue; }
          // Fired and landed between two frames.
          if (lost && d <= (f.heavy ? 1.1 : 0.8)) { blows.push({ kind: 'shell', dmg: f.heavy ? 29 : 18, dx: 0, dz: 0, f }); continue; }
        } else if (!f.kill && lost && d < (f.r || 0.5) / 0.55 + 0.2) {
          if (!blows.some((q) => q.kind === 'charge')) blows.push({ kind: 'charge', dmg: lost, dx: u.x - f.x, dz: u.y - f.y });
          continue;
        }
        blasts.push({ f, d });
      }
    }

    const impact = (u.pilot && u.pilot.impact) || 0, crash = s.crash;
    s.crash = null;
    if (crash || impact > 0.05) collide(s, game, u, crash, impact);

    if (lost > 0 && !s.bitten) {
      if (blows.length) {
        let sum = 0;
        for (const b of blows) sum += b.dmg;
        // The heaviest blow leads; share out what was really lost.
        blows.sort((a, b) => b.dmg - a.dmg);
        const k = crash ? Math.min(1, lost / sum) : lost / sum;
        for (const b of blows.slice(0, 3)) {
          let dx = b.dx, dz = b.dz;
          if (Math.hypot(dx, dz) < 1e-3) { const a = nearestFoe(game, u); if (a != null) (dx = -Math.cos(a)), (dz = -Math.sin(a)); }
          s.flash = Math.max(s.flash, hit(s, b.dmg * k, b.kind, dx, dz));
        }
      } else if (crash) s.flash = flashOf(lost, 'shell') * 0.7;
      else s.flash = hit(s, lost, lost < 10 ? 'bullet' : 'shell', 0, 0);
    }
    if (blasts.length) {
      // One push for the strongest of them.
      let best = null, top = 0;
      for (const b of blasts) {
        const size = blastSize(b.f), w = size / (1 + b.d);
        if (w > top) (top = w), (best = b), (best.size = size);
      }
      blast(s, best.size, best.d * 10, u.x - best.f.x, u.y - best.f.y);
    }
    const sp = (u.pilot && u.pilot.speed) || 0;
    if (Math.abs(sp) > 0.15) s.pace0 = sp;
    else s.pace0 *= Math.exp(-(dt || 0) / 0.15);
  }

  function nearestFoe(game, u) {
    let best = null, near = 10;
    for (const list of [game.units || [], game.buildings || []]) for (const e of list) {
      if (e.owner === u.owner || e.hp <= 0 || !weaponOf(e)) continue;
      const c = centerOf(e), d = Math.hypot(c.x - u.x, c.y - u.y);
      if (d < near) (near = d), (best = Math.atan2(c.y - u.y, c.x - u.x));
    }
    return best;
  }

  function collide(s, game, u, crash, impact) {
    const p = u.pilot || {}, speed = Math.abs(p.speed || 0) > Math.abs(s.pace0) ? p.speed : s.pace0;
    const way = (u.facing || 0) + ((speed || p.throttle || 1) < 0 ? Math.PI : 0), fx = Math.cos(way), fz = Math.sin(way);
    let dx = fx, dz = fz;
    if (crash) (dx = crash.ox - u.x), (dz = crash.oy - u.y);
    else {
      let near = 1.6;
      for (const e of game.units || []) {
        if (e === u || e.hp <= 0) continue;
        const ex = e.x - u.x, ez = e.y - u.y, d = Math.hypot(ex, ez);
        if (d < near && d > 1e-4 && (ex * fx + ez * fz) / d > 0.3) (near = d), (dx = ex), (dz = ez);
      }
    }
    const l = Math.hypot(dx, dz) || 1, ahead = (dx * fx + dz * fz) / l;
    const into = !crash || (ahead > 0.5 && (Math.abs(speed) > 0.2 || Math.abs(p.throttle || 0) > 0.1));
    bump(s, Math.max(impact, crash ? crash.v * 0.09 : 0), dx, dz, into);
  }

  // ---------- on the view's own objects ----------

  function of(v) {
    return v.jolt || (v.jolt = create(v.u.type, v.info));
  }

  const mountOf = (v) => {
    const ms = v.parts && v.parts.mounts;
    return ms && ms.length ? ms.find((q) => q.muzzle === v.parts.muzzle) || ms[0] : null;
  };

  /** Once a frame, after the hull has been seated on its suspension. */
  function frame(game, v, u, dt, look) {
    const s = of(v), o = v.obj;
    s.aim = v.aim;
    s.live = null;
    watch(s, game, u, mountOf(v), dt);
    step(s, dt, v.hull, look);
    const H = s.hull, on = H.pitch !== 0 || H.roll !== 0 || H.y !== 0;
    if (!on && !s.base) return s;
    const b = s.base || (s.base = { y: 0, x: 0, z: 0 });
    b.y = o.position.y; b.x = o.rotation.x; b.z = o.rotation.z;
    o.position.y = b.y + H.y; o.rotation.x = b.x + H.pitch; o.rotation.z = b.z + H.roll;
    const c = v.parts && v.parts.contact;
    if (c) (c.position.y = 0.12 - H.y), (c.rotation.x = -H.pitch), (c.rotation.z = -H.roll);
    if (!on) s.base = null;
    return s;
  }

  /** After the mounts are posed: run the barrel that fired back along its bore. */
  function barrel(v, m) {
    const s = v.jolt;
    if (!s) return;
    const g = s.gun, q = g.on || m;
    if (!q || (g.at === 0 && g.y == null)) return;
    if (g.y == null || g.held !== q) {
      if (g.held && g.y != null) g.held.gun.position.y = g.y;
      g.y = q.gun.position.y; g.held = q; g.stroke = strokeOf(s.type, q);
    }
    const a = q.gun.rotation.x, back = g.at * g.stroke * room(a, v.info && v.info.key);
    q.gun.position.z = q.z + back * Math.cos(a);
    q.gun.position.y = g.y - back * Math.sin(a);
    if (g.at === 0 && g.t >= 9) (q.gun.position.y = g.y), (q.gun.position.z = q.z), (g.y = null);
  }

  /** Hold the hull where it would sit undisturbed while the eye is placed from it. */
  function hold(v, on) {
    const s = v.jolt;
    if (!s || !s.base || s.held === on) return;
    s.held = on;
    const o = v.obj, b = s.base, H = s.hull, k = on ? 0 : 1;
    o.position.y = b.y + H.y * k; o.rotation.x = b.x + H.pitch * k; o.rotation.z = b.z + H.roll * k;
    o.updateMatrixWorld(true);
  }

  const STILL = { pitch: 0, roll: 0, kick: 0, nod: 0, lean: 0 };

  /** Lay this frame's shove over a camera already placed. Returns what the cockpit should show. */
  function camera(v, cam, mode, zoom, look) {
    const s = v.jolt;
    if (!s) return STILL;
    hold(v, false);
    s.live = null;
    if (!s.pulses.length) return STILL;
    aimEye(s, look);
    const C = s.cam, G = gain(mode, zoom), P = cam.position, R = cam.rotation;
    const rest = s.rest || (s.rest = { x: 0, y: 0, z: 0, rx: 0, ry: 0, at: [0, 0, 0, 0, 0], cab: { pitch: 0, roll: 0, kick: 0, nod: 0, lean: 0 } });
    rest.x = P.x; rest.y = P.y; rest.z = P.z; rest.rx = R.x; rest.ry = R.y;
    const pitch = C.pitch * G.turn, roll = C.roll * G.turn;
    P.x += C.x * G.move; P.y += C.y * G.move; P.z += C.z * G.move;
    R.x += pitch; R.y -= C.yaw * G.turn; R.z += roll;
    cam.updateMatrixWorld();
    const A = rest.at;
    A[0] = P.x; A[1] = P.y; A[2] = P.z; A[3] = R.x; A[4] = R.y;
    s.live = rest;
    const c = rest.cab;
    c.pitch = pitch; c.roll = roll; c.kick = C.kick * 0.8;
    c.nod = -C.pitch * 0.2; c.lean = C.roll * 1.1;
    return c;
  }

  /** Put the undisturbed eye into `o` and `d`, if `cam` still carries this frame's shove. */
  function sight(v, cam, o, d) {
    const r = v && v.jolt && v.jolt.live;
    if (!r) return false;
    const A = r.at, P = cam.position, R = cam.rotation;
    if (A[0] !== P.x || A[1] !== P.y || A[2] !== P.z || A[3] !== R.x || A[4] !== R.y) return false;
    o.set(r.x, r.y, r.z);
    // Forward of a camera turned in YXZ order; roll leaves it alone.
    const cp = Math.cos(r.rx);
    d.set(-Math.sin(r.ry) * cp, Math.sin(r.rx), -Math.cos(r.ry) * cp);
    return true;
  }

  D.FPJolt = { create, fire, hit, blast, bump, step, gain, watch, crashed, kickOf, strokeOf, room, blowOf, flashOf, of, frame, barrel, hold, camera, sight, SHAPES };
})(typeof window !== 'undefined' ? window : globalThis);
