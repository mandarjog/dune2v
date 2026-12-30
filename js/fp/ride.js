/* global Dune2 */
/**
 * Presentation-only suspension for the vehicle the player drives. The hull is a
 * sprung mass in heave, pitch and roll, resting on the ground under its tracks.
 * Pulling away, braking, sharp turns and bends in the ground set it moving; at a
 * steady speed on even ground it settles. Positions are world meters, headings
 * are map facings. Pitch is positive nose up, roll positive right side up.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  /** Acceleration (m/s²) and turn rate (rad/s) each vehicle pulls away and steers with. */
  const HANDLING = {
    trike: { accel: 32, turn: 3.0 },
    quad: { accel: 26, turn: 2.6 },
    combatTank: { accel: 16, turn: 1.7 },
    siegeTank: { accel: 7, turn: 1.1 },
    harvester: { accel: 12, turn: 1.4 },
    mcv: { accel: 10, turn: 1.3 },
  };
  const DEFAULT = { accel: 16, turn: 1.8 };

  /** How much each surface stirs the hull: gain on the ground's own shape, and loose grit. */
  const SURFACE = {
    sand: { gain: 1, grit: 0.06 },
    paved: { gain: 1, grit: 0 },
    soil: { gain: 1.15, grit: 0.5 },
    pebbles: { gain: 1.3, grit: 1 },
    bedrock: { gain: 1.3, grit: 0.8 },
    rock: { gain: 1.3, grit: 1 },
  };

  const STEP = 1 / 240;
  const TELEPORT = 8;
  const TAU = Math.PI * 2;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ease = (rate, dt) => 1 - Math.exp(-dt * rate);
  const soft = (v, lim) => lim * Math.tanh(v / lim);
  /** Gentle ground is mostly soaked up; the response opens out as the ground gets rougher. */
  const soak = (a, knee) => a * (0.35 + (0.65 * a * a) / (a * a + knee * knee));

  /** One sprung axis: natural frequency (Hz), damping ratio and travel. */
  function axis(hz, damp, travel) {
    return { w: hz * TAU, damp, travel, x: 0, v: 0 };
  }

  /** Advance an axis whose load would hold it `rest` away from center. */
  function spring(a, rest, dt) {
    a.v += (a.w * a.w * (rest - a.x) - 2 * a.damp * a.w * a.v) * dt;
    a.x += a.v * dt;
  }

  const out = (a) => soft(a.x, a.travel);

  /** The pose the ground gives a hull of length `len`. */
  function pose(heightAt, x, z, c, s, len, o) {
    const h = len / 2, w = len / 4;
    const front = heightAt(x + c * h, z + s * h), back = heightAt(x - c * h, z - s * h);
    // right = (-s, c)
    const right = heightAt(x - s * w, z + c * w), left = heightAt(x + s * w, z - c * w);
    o.y = (2 * heightAt(x, z) + front + back + right + left) / 6;
    o.pitch = Math.atan2(front - back, len);
    o.roll = Math.atan2(right - left, len / 2);
    return o;
  }

  const A = {}, B = {}, C = {};

  function create(o) {
    o = o || {};
    const H = HANDLING[o.type] || DEFAULT;
    const len = o.len || 7;
    // Long hulls rock more slowly.
    const pace = clamp(Math.sqrt(7 / len), 0.85, 1.2);
    return {
      len, accel: H.accel, turn: H.turn, top: o.top || 10,
      // Faster classes are sprung for their pace, so each feels the ground much alike at cruise.
      gearing: Math.pow(12 / clamp(o.top || 12, 6, 24), 0.75),
      heave: axis(1.7 * pace, 0.45, 0.09),
      pitch: axis(1.35 * pace, 0.4, 0.05),
      roll: axis(1.5 * pace, 0.45, 0.04),
      fresh: true, x: 0, z: 0, heading: 0, speed: 0,
      load: 0, drive: 0, brake: 0, slew: 0, lean: 0, effort: 0, strain: 0,
      bend: { y: 0, pitch: 0, roll: 0 },
      seen: { y: 0, pitch: 0, roll: 0 },
      gain: 1, grit: 0, clock: 0, shake: 0,
      /** Smoothed attitude of the ground. */
      ground: { pitch: 0, roll: 0 },
      /** Offsets of the hull from the ground. */
      hull: { y: 0, pitch: 0, roll: 0 },
      /** Offsets of the driver's eye, in the frame of the view. */
      cam: { y: 0, pitch: 0, roll: 0 },
      /** Offsets of the crew compartment as seen by the driver. */
      cab: { pitch: 0, roll: 0 },
    };
  }

  function settle(s, o, g) {
    for (const a of [s.heave, s.pitch, s.roll]) a.x = a.v = 0;
    s.load = s.drive = s.brake = s.slew = s.lean = s.effort = s.strain = s.shake = 0;
    s.bend.y = s.bend.pitch = s.bend.roll = 0;
    s.seen.y = s.seen.pitch = s.seen.roll = 0;
    s.ground.pitch = g.pitch;
    s.ground.roll = g.roll;
    const surf = SURFACE[o.ground] || SURFACE.sand;
    s.gain = surf.gain;
    s.grit = surf.grit;
    s.fresh = false;
  }

  /**
   * o: { x, z, heading, speed (m/s, signed), heightAt(x, z), ground, look }.
   * accel and yaw (per second) may be given; otherwise they come from the change
   * in speed and heading.
   */
  function step(s, dt, o) {
    const c = Math.cos(o.heading), sn = Math.sin(o.heading);
    const g = pose(o.heightAt, o.x, o.z, c, sn, s.len, A);
    const speed = o.speed || 0;
    if (s.fresh || Math.hypot(o.x - s.x, o.z - s.z) > TELEPORT) {
      settle(s, o, g);
      s.speed = speed;
      s.heading = o.heading;
    }
    const turned = D.FPFrame.angleDiff(s.heading, o.heading);
    const dv = speed - s.speed;
    s.x = o.x; s.z = o.z; s.heading = o.heading;
    if (!(dt > 0)) return publish(s, o);
    s.speed = speed;
    dt = Math.min(dt, 0.25);

    // What the driver asks of the hull, as a share of what it can do.
    const accel = o.accel != null ? o.accel : dv / dt;
    const yaw = o.yaw != null ? o.yaw : turned / dt;
    const pull = clamp(accel / s.accel, -2, 2);
    const pace = clamp(Math.abs(speed) / s.top, 0, 1.2);
    const braking = speed === 0 || pull * speed < 0;
    const load = braking ? pull * 0.38 : pull;
    const drive = braking ? 0 : Math.min(1, Math.abs(pull) * 1.3) * (1 - 0.35 * Math.min(1, pace));
    const brake = braking ? Math.min(1, Math.abs(pull) / 1.8) : 0;
    const slew = clamp(yaw / s.turn, -1.2, 1.2);

    // How the ground bends under the tracks: curvature times speed squared.
    let by = 0, bp = 0, br = 0;
    if (Math.abs(speed) > 0.05) {
      const d = 1.75, sp2 = (speed * s.gearing) ** 2, v2 = sp2 / (1 + sp2 / 400) / (d * d);
      pose(o.heightAt, o.x + c * d, o.z + sn * d, c, sn, s.len, B);
      pose(o.heightAt, o.x - c * d, o.z - sn * d, c, sn, s.len, C);
      by = soak((B.y - 2 * g.y + C.y) * v2, 1.6);
      bp = soak((B.pitch - 2 * g.pitch + C.pitch) * v2, 0.45);
      br = soak((B.roll - 2 * g.roll + C.roll) * v2, 0.6);
      by = soft(by, 8); bp = soft(bp, 2); br = soft(br, 2.5);
    }

    const surf = SURFACE[o.ground] || SURFACE.sand;
    const n = Math.ceil(dt / STEP - 1e-9), h = dt / n;
    const kIn = ease(14, h), kBend = ease(18, h), kGround = ease(8, h), kSurf = ease(3, h), kSlow = ease(1.2, h);
    const kUp = ease(9, h), kDown = ease(1.25, h);
    const dir = speed < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      s.clock += h;
      const t = s.clock;
      s.ground.pitch += (g.pitch - s.ground.pitch) * kGround;
      s.ground.roll += (g.roll - s.ground.roll) * kGround;
      s.gain += (surf.gain - s.gain) * kSurf;
      s.grit += (surf.grit - s.grit) * kSurf;
      s.load += (load - s.load) * kIn;
      s.drive += (drive - s.drive) * kIn;
      s.brake += (brake - s.brake) * kIn;
      s.slew += (slew - s.slew) * kIn;
      s.lean += (s.slew - s.lean) * kSlow;
      const f = (i + 0.5) / n, w0 = s.seen;
      s.bend.y += (w0.y + (by - w0.y) * f - s.bend.y) * kBend;
      s.bend.pitch += (w0.pitch + (bp - w0.pitch) * f - s.bend.pitch) * kBend;
      s.bend.roll += (w0.roll + (br - w0.roll) * f - s.bend.roll) * kBend;

      // The engine labors hardest getting under way, and eases off once rolling.
      s.effort += (s.drive - s.effort) * (s.drive > s.effort ? kUp : kDown);
      // A change of course throws weight across; holding it throws less.
      const swing = s.slew - 0.65 * s.lean;
      const strain = Math.max(s.brake * 0.5, Math.min(1, Math.abs(swing)) * (0.25 + 0.5 * Math.min(1, pace)));
      s.strain += (strain - s.strain) * (strain > s.strain ? kUp : kDown * 2);

      const grit = s.grit * Math.min(1, Math.abs(speed) / 10);
      const lump = Math.sin(t * 8.3) * 0.5 + Math.sin(t * 12.7 + 1.3) * 0.3 + Math.sin(t * 5.9 + 4) * 0.2;
      const lump2 = Math.sin(t * 9.7 + 2) * 0.5 + Math.sin(t * 6.7 + 0.4) * 0.3 + Math.sin(t * 14.1) * 0.2;
      const e = s.effort;

      // The hull lags the ground: rising ground presses it down into its springs.
      const ky = s.gain / (s.heave.w * s.heave.w), kp = s.gain / (s.pitch.w * s.pitch.w), kr = s.gain / (s.roll.w * s.roll.w);
      spring(s.heave, -1.8 * s.bend.y * ky - 0.012 * Math.abs(s.load) + e * 0.022 * Math.sin(t * 10.5) + grit * 0.012 * lump, h);
      spring(s.pitch, -2.6 * s.bend.pitch * kp + 0.03 * s.load + e * dir * 0.016 * Math.sin(t * 8.6 + 0.6) + grit * 0.005 * lump2, h);
      spring(s.roll, -1.6 * s.bend.roll * kr + swing * dir * (0.006 + 0.02 * Math.min(1, pace)) + e * 0.016 * Math.sin(t * 9.4 + 2) + grit * 0.006 * lump, h);
    }
    s.seen.y = by; s.seen.pitch = bp; s.seen.roll = br;
    s.shake = Math.min(1.2, s.effort + 0.6 * s.strain + 0.03 * Math.min(1, pace) + 0.22 * s.grit * Math.min(1, Math.abs(speed) / 10));
    return publish(s, o);
  }

  function publish(s, o) {
    const y = out(s.heave), p = out(s.pitch), r = out(s.roll);
    s.hull.y = y; s.hull.pitch = p; s.hull.roll = r;
    // Carry the hull's motion round into the frame of the view.
    const rel = o.look != null ? D.FPFrame.angleDiff(o.heading, o.look) : 0;
    const c = Math.cos(rel), sn = Math.sin(rel);
    const vp = p * c + r * sn, vr = r * c - p * sn;
    // Engine and driveline shudder, kept slow enough to stay smooth at low frame rates.
    const t = s.clock, k = s.shake;
    const buzz = (Math.sin(t * 29) * 0.65 + Math.sin(t * 41 + 1) * 0.35) * k;
    const buzz2 = (Math.sin(t * 23 + 2) * 0.6 + Math.sin(t * 37) * 0.4) * k;
    s.cam.y = y * 0.8 + buzz * 0.024;
    s.cam.pitch = vp * 0.5 + buzz2 * 0.004;
    s.cam.roll = vr * 0.45 + buzz * 0.002;
    // As with the lie of the ground, the compartment holds back in pitch while the eye
    // rides, and leans further than the eye in roll.
    s.cab.pitch = -vp * 0.15 - y * 0.05 + buzz2 * 0.003;
    s.cab.roll = vr * 0.6 + buzz * 0.003;
    return s;
  }

  // ---------- every other vehicle ----------

  /**
   * A cheap carriage for the vehicles the player only watches. `info` is a model's
   * { len, grip: [frontZ, rearZ], tread }. The hull rests on a plane fitted under the
   * run of its tracks and follows it on critically damped springs, so it never rocks.
   */
  function seat(info) {
    const len = info.len || 7;
    const g = info.grip || [-len * 0.35, len * 0.35];
    return {
      // Forward is -z on the model.
      mid: -(g[0] + g[1]) / 2,
      reach: Math.max(1.7, (g[1] - g[0]) / 2 - 0.1),
      wide: Math.max(0.8, info.tread || len / 6),
      fresh: true, rest: false, x: 0, z: 0, heading: 0, vx: 0, vz: 0, spin: 0,
      at: [0, 0, 0], rate: [0, 0, 0], want: [0, 0, 0],
      y: 0, pitch: 0, roll: 0,
    };
  }

  /** Least-squares plane through four pairs of points under the tracks. */
  function fit(s, heightAt, x, z, heading, o) {
    const c = Math.cos(heading), sn = Math.sin(heading);
    const rx = -sn * s.wide, rz = c * s.wide;
    const d = (s.reach * 2) / 3;
    let sum = 0, along = 0, across = 0;
    for (let i = 0; i < 4; i++) {
      const k = i - 1.5, a = s.mid + k * d, px = x + c * a, pz = z + sn * a;
      const r = heightAt(px + rx, pz + rz), l = heightAt(px - rx, pz - rz);
      sum += r + l;
      along += k * (r + l);
      across += r - l;
    }
    // Sum of squares of k over both tracks is 10.
    const kp = along / (10 * d), kr = across / (8 * s.wide);
    o[0] = sum / 8 - kp * s.mid;
    o[1] = Math.atan(kp);
    o[2] = Math.atan(kr * Math.cos(o[1]));
  }

  const goal = [0, 0, 0];

  /** Advance a carriage to where its hull now stands. Returns s with y, pitch and roll. */
  function carry(s, dt, x, z, heading, heightAt) {
    const dx = x - s.x, dz = z - s.z;
    if (s.fresh || dx * dx + dz * dz > TELEPORT * TELEPORT) {
      fit(s, heightAt, x, z, heading, s.at);
      for (let i = 0; i < 3; i++) (s.want[i] = s.at[i]), (s.rate[i] = 0);
      s.fresh = s.rest = false;
      s.vx = s.vz = s.spin = 0;
    } else if (!(dt > 0)) return s;
    else {
      const turn = D.FPFrame.angleDiff(s.heading, heading);
      const still = dx === 0 && dz === 0 && turn === 0;
      if (still && s.rest) return s;
      s.rest = false;
      dt = Math.min(dt, 0.25);
      // A sudden stop eases the look-ahead back instead of dropping it.
      const kv = ease(12, dt);
      s.vx += (dx / dt - s.vx) * kv;
      s.vz += (dz / dt - s.vz) * kv;
      s.spin += (turn / dt - s.spin) * kv;
      const pace = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
      // Fast hulls are held closer, so the smoothing spans a bounded stretch of ground.
      const w = Math.max(11, pace * 0.85);
      // Look ahead by the springs' own lag.
      const lead = 2 / w;
      fit(s, heightAt, x + s.vx * lead, z + s.vz * lead, heading + s.spin * lead, goal);
      const decay = Math.exp(-w * dt);
      let left = 0;
      for (let i = 0; i < 3; i++) {
        // Exact step of a critically damped spring chasing a target that moved evenly over the frame.
        const r = (goal[i] - s.want[i]) / dt;
        const e = s.at[i] - s.want[i] + r * lead, ev = s.rate[i] - r, j = (ev + w * e) * dt;
        s.at[i] = goal[i] - r * lead + (e + j) * decay;
        s.rate[i] = r + (ev - w * j) * decay;
        s.want[i] = goal[i];
        left += Math.abs(goal[i] - s.at[i]) + Math.abs(s.rate[i]);
      }
      if (still && left < 2e-4 && pace < 0.01) {
        for (let i = 0; i < 3; i++) (s.at[i] = goal[i]), (s.rate[i] = 0);
        s.vx = s.vz = s.spin = 0;
        s.rest = true;
      }
    }
    s.x = x; s.z = z; s.heading = heading;
    s.y = s.at[0]; s.pitch = s.at[1]; s.roll = s.at[2];
    return s;
  }

  // ---------- the weight those vehicles carry ----------

  const DAMP = 0.5; // one soft rebound, then still
  const RING = Math.sqrt(1 - DAMP * DAMP);
  // Share of an impulse (v0 / w) that shows as the peak of the swing.
  const SWING = Math.exp((-DAMP * Math.acos(DAMP)) / RING);

  /** Exact step of an underdamped spring [x, v] pulled toward `rest`. */
  function swing(a, rest, w, dt) {
    const e = a[0] - rest, k = DAMP * w, wd = w * RING;
    const decay = Math.exp(-k * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt) / wd;
    a[0] = rest + decay * (e * c + (a[1] + k * e) * sn);
    a[1] = decay * (a[1] * c - (k * a[1] + w * w * e) * sn);
  }

  const weaponOf = (v) => {
    const def = v.u && D.config && D.config.units[v.u.type];
    return (def && def.weapon) || null;
  };

  /**
   * Sprung weight riding on a carriage. The whole model tips, tracks and all, so
   * travel is held to what the run of the tracks can take up in soft ground.
   */
  function heft(s, v) {
    const len = (v.info && v.info.len) || 7, w = weaponOf(v);
    const type = v.u && v.u.type;
    return {
      w: TAU * 1.25 * clamp(Math.sqrt(7 / len), 0.85, 1.25),
      nod: Math.min(0.09, 0.22 / s.reach),
      lean: Math.min(0.05, 0.065 / s.wide),
      kick: w && w.kind === 'shell' ? (type === 'siegeTank' ? 1.15 : 1) : 0,
      drive: null, speed: 0, shift: 0, side: 0, awake: false,
      p: [0, 0], r: [0, 0],
      pitch: 0, roll: 0, y: 0,
    };
  }

  function calm(h, drive) {
    h.drive = drive; h.speed = drive.speed || 0; h.shift = h.side = 0;
    h.p[0] = h.p[1] = h.r[0] = h.r[1] = 0;
    h.pitch = h.roll = h.y = 0; h.awake = false;
  }

  /** Advance the weight of a driven hull by dt. */
  function weigh(h, v, dt, jumped) {
    const d = v.drive;
    if (h.drive !== d || jumped) return calm(h, d);
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.25);
    const top = Math.max(4, (v.driveOpts && v.driveOpts.top) || 10);
    const speed = d.speed || 0, dv = speed - h.speed;
    h.speed = speed;
    // Speed gained or lost lately: a hard stop and a long pull both tell, small corrections do not.
    h.shift = h.shift * Math.exp(-dt / 0.32) + clamp(dv, -top, top);
    const across = clamp(((d.yaw || 0) * speed) / (top * 1.1), -1.5, 1.5);
    h.side += (across - h.side) * ease(6, dt);
    const fired = h.kick > 0 && v.kick === 1;
    if (!h.awake && !fired && Math.abs(h.shift) < 0.06 * top && Math.abs(h.side) < 0.08) return;
    h.awake = true;
    const q = h.shift / top, mag = Math.max(0, Math.abs(q) - 0.06);
    const load = Math.sign(q) * Math.tanh(mag / 0.3);
    const side = Math.sign(h.side) * Math.tanh(Math.max(0, Math.abs(h.side) - 0.08) / 0.8);
    if (fired) {
      // The end the gun points over lifts as the shot goes.
      const rel = D.FPFrame.angleDiff(v.hull, v.aim), j = (h.kick * h.w) / SWING;
      h.p[1] += Math.cos(rel) * 0.85 * h.nod * j;
      h.r[1] += Math.sin(rel) * 0.8 * h.lean * j;
    }
    swing(h.p, 0.8 * h.nod * load, h.w, dt);
    swing(h.r, 0.7 * h.lean * side, h.w * 1.15, dt);
    if (Math.abs(load) < 0.01 && Math.abs(side) < 0.01 && Math.abs(h.p[0]) + Math.abs(h.r[0]) + 0.1 * (Math.abs(h.p[1]) + Math.abs(h.r[1])) < 4e-4) {
      h.p[0] = h.p[1] = h.r[0] = h.r[1] = 0;
      h.awake = false;
    }
    h.pitch = h.nod * Math.tanh(h.p[0] / h.nod);
    h.roll = h.lean * Math.tanh(h.r[0] / h.lean);
  }

  /** Seat a unit view's hull. `sag` is extra roll from a thrown track. */
  function seatHull(v, dt, x, z, heightAt, sag) {
    const s = v.seat || (v.seat = seat(v.info));
    const dx = x - s.x, dz = z - s.z, jumped = s.fresh || dx * dx + dz * dz > TELEPORT * TELEPORT;
    carry(s, dt, x, z, v.hull, heightAt);
    v.tilt = s.pitch;
    v.roll = s.roll;
    let y = s.y, pitch = s.pitch, roll = s.roll + sag;
    if (v.drive) {
      const h = s.heft || (s.heft = heft(s, v));
      const was = h.awake || h.y !== 0 || h.pitch !== 0 || h.roll !== 0;
      weigh(h, v, dt, jumped);
      if (was || h.awake) {
        // Tip about the middle of the tracks, pressing the loaded end in more than the other lifts.
        h.y = -h.pitch * s.mid - 0.45 * (Math.abs(h.pitch) * s.reach + Math.abs(h.roll) * s.wide);
        y += h.y; pitch += h.pitch; roll += h.roll;
        const c = v.parts && v.parts.contact;
        if (c) {
          // The shadow stays on the ground.
          c.position.y = 0.12 - h.y;
          c.rotation.x = -h.pitch;
          c.rotation.z = -h.roll;
        }
      }
    }
    v.obj.position.y = y;
    v.obj.rotation.x = pitch;
    v.obj.rotation.z = roll;
  }

  // ---------- their guns ----------

  const LEAD = 1.6; // tiles beyond range at which a gun is laid on an enemy
  const HOLD = 2.5; // seconds a gun stays laid after losing its target

  const centerOf = (e) => (e.tileW != null ? D.Entities.buildingCenter(e) : e);
  const alive = (e) => !!e && !(e.hp != null && e.hp <= 0);

  function bearing(v, e, viewOf) {
    const F = D.FPFrame, ev = e.id != null && viewOf ? viewOf(e.id) : null;
    if (ev && ev.obj.visible) return Math.atan2(ev.obj.position.z - v.drive.z, ev.obj.position.x - v.drive.x);
    const c = centerOf(e);
    return Math.atan2(F.toWorldZ(c.y) - v.drive.z, F.toWorldX(c.x) - v.drive.x);
  }

  const gapTo = (u, e) => { const c = centerOf(e); return Math.hypot(c.x - u.x, c.y - u.y); };

  /** What the gun will fire at next, or failing that an enemy it is closing on. */
  function seek(game, u, w, g) {
    const C = D.Combat, o = u.order;
    if (o && o.type === 'attack-ground') return o.x != null ? (g.spot && g.spot.x === o.x && g.spot.y === o.y ? g.spot : (g.spot = { x: o.x, y: o.y })) : null;
    if (o && (o.type === 'harvest' || o.type === 'deploy')) return null;
    const e = C.resolveTarget(game, u);
    if (e) return gapTo(u, e) <= w.range + LEAD ? e : null;
    if ((g.scan -= 1) > 0) return alive(g.next) && gapTo(u, g.next) <= w.range + LEAD ? g.next : null;
    g.scan = 3;
    let best = null, near = w.range + LEAD;
    const units = game.units;
    for (let i = 0; i < units.length; i++) {
      const q = units[i], dx = q.x - u.x, dy = q.y - u.y;
      if (dx > near || dx < -near || dy > near || dy < -near || q.owner === u.owner || q.hp <= 0) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < near && C.canSee(game, u.owner, q.x, q.y)) (best = q), (near = d);
    }
    return (g.next = best);
  }

  /**
   * Where a watched vehicle's gun points next. It is laid before the enemy comes
   * into range, stays laid through a lull, and swings round with some weight.
   * `aim` is the bearing of the target in range, or null.
   */
  function track(game, v, aim, dt, viewOf) {
    const F = D.FPFrame, u = v.u, w = weaponOf(v);
    if (!w || !game || !D.Combat) return F.turnToward(v.aim, aim != null ? aim : v.hull, 4 * dt);
    let g = v.track;
    if (!g || g.drive !== v.drive) g = v.track = { drive: v.drive, on: null, next: null, spot: null, wait: 0, scan: 0, lost: 0, held: false, rate: 0, last: null, lastOn: null, cool: u.weapon ? u.weapon.cooldownLeft : 0, hurry: 0, fixed: null, asked: null };
    if (!(dt > 0)) return v.aim;
    dt = Math.min(dt, 0.25);
    const cool = u.weapon ? u.weapon.cooldownLeft || 0 : 0;
    const fired = cool > g.cool + 0.3;
    g.cool = cool;
    const ready = cool < 0.8 && (cool > 0 || !u.weapon || !D.Combat.weaponReady || D.Combat.weaponReady(u));
    const asked = u.order && u.order.type === 'attack' ? u.order.targetId : null;
    g.wait -= dt;
    if (fired || g.wait <= 0 || asked !== g.asked || (g.on && !alive(g.on))) {
      g.asked = asked;
      g.wait = (ready ? (g.on ? 0.1 : 0.25) : 0.4) + ((u.id || 0) % 7) * 0.01;
      let e = seek(game, u, w, g);
      // Between shots the gun stays on the enemy it has, unless that one is out of reach.
      if (!fired && !ready && e && alive(g.on) && g.on !== e && g.on.id != null && gapTo(u, g.on) <= w.range) e = g.on;
      if (e) (g.on = e), (g.lost = 0), (g.held = true), (g.fixed = null);
      else if (g.on && (!alive(g.on) || gapTo(u, g.on) > w.range + LEAD + 1)) g.on = null;
      if (fired) {
        g.hurry = 0.5; g.lost = 0; g.held = true;
        // A target that fell to this very shot: lay where the shot went.
        const c = e && centerOf(e);
        if (!c || gapTo(u, e) > w.range + 0.5 || Math.abs(F.angleDiff(u.facing, Math.atan2(c.y - u.y, c.x - u.x))) > 0.2) (g.on = null), (g.fixed = u.facing), (g.wait = 0.5);
      }
    }
    if (g.on && !alive(g.on)) g.on = null;
    let want = null;
    if (g.on) {
      want = bearing(v, g.on, viewOf);
      if (gapTo(u, g.on) > w.range + LEAD) g.lost += dt; else g.lost = 0;
    } else if (g.held) {
      g.lost += dt;
      want = g.fixed != null ? g.fixed : v.aim;
    }
    if (g.lost > HOLD) (g.on = null), (g.held = false), (g.fixed = null), (want = null);
    g.hurry = Math.max(0, g.hurry - dt);

    const laid = want != null;
    if (!laid) want = v.hull;
    // Follow a moving target without trailing it.
    let follow = 0;
    const on = g.on || (laid ? g : null);
    if (on !== g && g.last != null && g.lastOn === on) follow = clamp(F.angleDiff(g.last, want) / dt, -3, 3);
    g.last = want; g.lastOn = on;

    const soon = laid && (g.hurry > 0 || (ready && g.on && gapTo(u, g.on) <= w.range + 0.6));
    const most = g.hurry > 0 ? 9 : soon ? 6 : laid ? 3.2 : 1.6;
    const push = g.hurry > 0 ? 90 : soon ? 40 : laid ? 16 : 5;
    const diff = F.angleDiff(v.aim, want) - follow * dt, off = Math.abs(diff);
    const goal = Math.sign(diff) * Math.min(most, Math.sqrt(1.6 * push * off), off * (soon ? 18 : 9));
    g.rate += clamp(goal - g.rate, -push * dt * 1.5, push * dt * 1.5);
    let turn = g.rate * dt;
    if (Math.abs(turn) >= off && turn * diff > 0) (turn = diff), (g.rate = 0);
    let out = v.aim + follow * dt + turn;
    if (out > Math.PI * 2 || out < -Math.PI * 2) out -= Math.round(out / TAU) * TAU;
    return out;
  }

  /**
   * After D.FPWW1.aim has posed the mounts: swing each limited mount round inside
   * its own arc instead of jumping, and run the barrel that fired back in recoil.
   */
  function layGuns(v, dt, m) {
    const mounts = v.parts.mounts;
    if (!mounts || !mounts.length) return;
    let L = v.guns;
    if (!L || L.drive !== v.drive) {
      const w = weaponOf(v), shell = !!w && w.kind === 'shell';
      L = v.guns = { drive: v.drive, yaw: mounts.map((q) => q.t.rotation.y), kick: v.kick, t: 9, on: null, shell,
        stroke: mounts.map((q) => (shell ? Math.min(0.4, Math.abs(q.muzzle.position.z) * 0.24) : 0)) };
    }
    const step = dt > 0 ? Math.min(dt, 0.25) : 0;
    if (v.kick > L.kick + 1e-6) {
      L.t = 0;
      L.on = m;
    } else L.t += step;
    L.kick = v.kick;
    // Out in a twentieth of a second, home again over half a second.
    const t = L.t, back = t < 0.05 ? t / 0.05 + 0.4 : t < 0.7 ? 0.5 + 0.5 * Math.cos((Math.PI * (t - 0.05)) / 0.65) : 0;
    for (let i = 0; i < mounts.length; i++) {
      const q = mounts[i];
      if (q.arc) {
        const to = q.t.rotation.y, d = to - L.yaw[i], most = (q === m ? 8 : 3.5) * step;
        L.yaw[i] = Math.abs(d) <= most ? to : L.yaw[i] + Math.sign(d) * most;
        q.t.rotation.y = L.yaw[i];
      }
      if (L.shell) q.gun.position.z = q.z + (q === L.on ? Math.min(1, back) * L.stroke[i] : 0);
    }
  }

  D.FPRide = { create, step, SURFACE, seat, carry, seatHull, track, layGuns };
})(typeof window !== 'undefined' ? window : globalThis);
