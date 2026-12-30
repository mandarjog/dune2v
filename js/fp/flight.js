/* global Dune2 */
/**
 * Ornithopter flight model. Pure math in world meters; heading is a map facing.
 * The craft always glides forward, banks into turns, and trades altitude for speed.
 * Below cruise it holds the pace it was slowed to until sped up again.
 * In a hover it hangs in place and drifts whichever way it is pushed.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CRUISE = 38;
  const SLOW = 16; // launch speed
  const CRAWL = 3;
  const LIFT = 16; // slow flight climbs and sinks at least as briskly as this pace allows
  const FAST = 62;
  const BOOST = 95;
  const MIN_ALT = 8;
  const MAX_ALT = 260;
  const RECON_RADIUS = 14; // tiles
  const DRIFT = 14; // m/s in a hover
  const RISE = 12;
  const left = new WeakMap(); // map -> the flight as it was left

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  /** How fast the craft rises in flight, in m/s. */
  function climbOf(f) {
    const slow = f.pace != null && f.pace < CRUISE;
    return Math.sin(f.pitch) * (slow ? Math.max(f.speed, LIFT) : f.speed) + (f.takeoff > 0 ? (14 * f.takeoff) / 2.5 : 0);
  }

  function hoverStep(f, input, dt, groundAt, bounds) {
    const F = D.FPFrame;
    if (input.turn) f.wantHeading += input.turn * 1.5 * dt;
    const rate = clamp(F.angleDiff(f.heading, f.wantHeading) * 4, -2, 2);
    f.heading += rate * dt;
    const ease = (v, to, k) => v + (to - v) * (1 - Math.exp(-k * dt));
    f.drift = ease(f.drift || 0, (input.throttle || 0) * DRIFT, 2.5);
    f.slide = ease(f.slide || 0, (input.strafe || 0) * DRIFT, 2.5);
    f.rise = ease(f.rise || 0, (input.lift || 0) * RISE, 3);
    f.speed = Math.hypot(f.drift, f.slide);
    // Lean into the drift.
    f.wantPitch = 0;
    f.pitch = ease(f.pitch, clamp(-f.drift * 0.012, -0.25, 0.2), 3);
    f.roll = ease(f.roll, clamp(-f.slide * 0.018 - rate * 0.12, -0.4, 0.4), 3);
    const d = F.dir(f.heading);
    // Right of heading is (-d.z, d.x).
    f.x = clamp(f.x + (d.x * f.drift - d.z * f.slide) * dt, 10, bounds.w - 10);
    f.z = clamp(f.z + (d.z * f.drift + d.x * f.slide) * dt, 10, bounds.h - 10);
    const y0 = f.y;
    f.y += f.rise * dt;
    const g = groundAt(f.x, f.z);
    if (f.y < g + MIN_ALT) f.y = Math.max(g + MIN_ALT * 0.6, ease(f.y, g + MIN_ALT, 6));
    if (f.y > g + MAX_ALT) f.y = g + MAX_ALT;
    f.climb = dt > 0 ? (f.y - y0) / dt : f.rise;
    f.alt = f.y - g;
    return f;
  }

  D.FPFlight = {
    CRUISE,
    CRAWL,
    BOOST,
    MIN_ALT,
    MAX_ALT,
    RECON_RADIUS,

    /** Launch from the commander's base, facing the nearest enemy base. */
    launch(game, groundAt) {
      const F = D.FPFrame;
      const me = D.Game.me(game);
      const home = game.buildings.find((b) => b.owner === me && b.type === 'constructionYard' && b.hp > 0);
      const sp = (game.map.spawns && game.map.spawns[me]) || { x: game.map.width / 2, y: game.map.height / 2 };
      const from = home ? D.Entities.buildingCenter(home) : sp;
      const foe = game.buildings.find((b) => b.owner !== me && b.type === 'constructionYard' && b.hp > 0);
      const to = foe ? D.Entities.buildingCenter(foe) : { x: game.map.width / 2, y: game.map.height / 2 };
      const heading = Math.atan2(to.y - from.y, to.x - from.x);
      const x = F.toWorldX(from.x);
      const z = F.toWorldZ(from.y);
      return {
        x,
        y: groundAt(x, z) + 30,
        z,
        heading,
        pitch: 0.1,
        roll: 0,
        speed: SLOW,
        pace: CRUISE,
        wantHeading: heading,
        wantPitch: 0.1,
        climb: 0,
        takeoff: 2.5,
        spotted: new Set(),
        owner: me,
      };
    },

    /** Keep the flight as it stands, to be taken up again later in the same game. */
    park(game, f) {
      if (game && game.map && f) left.set(game.map, f);
    },

    /** The craft is lost: the next flight starts from base. */
    forget(game) {
      if (game && game.map) left.delete(game.map);
    },

    /** Take up the flight where it was left, at the same heading and speed, or launch the first one. */
    resume(game, groundAt) {
      const f = left.get(game.map);
      if (!f || f.owner !== D.Game.me(game)) return D.FPFlight.launch(game, groundAt);
      f.wantHeading = f.heading;
      f.y = Math.max(f.y, groundAt(f.x, f.z) + MIN_ALT * 0.6);
      f.resumed = true;
      return f;
    },

    steer(f, dHeading, dPitch) {
      f.wantHeading += dHeading;
      f.wantPitch = clamp(f.wantPitch + dPitch, -0.7, 0.6);
    },

    /** Hang in place, or take up the pace held before. Either way the craft's way carries over and bleeds off. */
    hover(f, on) {
      on = on == null ? !f.hover : !!on;
      const d = D.FPFrame.dir(f.heading);
      const c = f.coast || { x: 0, y: 0, z: 0 };
      if (on && !f.hover) {
        f.drift = f.speed * Math.cos(f.pitch) + c.x * d.x + c.z * d.z;
        f.slide = c.z * d.x - c.x * d.z;
        f.rise = f.climb != null ? f.climb : climbOf(f) + c.y;
        f.coast = null;
        f.takeoff = 0;
      } else if (!on && f.hover) {
        const drift = f.drift || 0, slide = f.slide || 0;
        f.speed = Math.max(CRAWL, drift);
        f.wantPitch = 0;
        const ahead = drift - f.speed * Math.cos(f.pitch);
        f.coast = { x: d.x * ahead - d.z * slide, y: (f.climb != null ? f.climb : f.rise || 0) - climbOf(f), z: d.z * ahead + d.x * slide };
      }
      f.hover = on;
      return on;
    },

    /**
     * input: { throttle -1..1, turn -1..1 (right +), lift -1..1, boost, strafe -1..1 (right +, in a hover) }
     * bounds: { w, h } in meters.
     */
    step(f, input, dt, groundAt, bounds) {
      const F = D.FPFrame;
      if (f.hover && input.boost) D.FPFlight.hover(f, false);
      if (f.hover) return hoverStep(f, input, dt, groundAt, bounds);
      const y0 = f.y;
      if (input.turn) f.wantHeading += input.turn * 1.3 * dt;
      if (input.lift) f.wantPitch = clamp(f.wantPitch + input.lift * 1.2 * dt, -0.7, 0.6);
      else f.wantPitch *= Math.exp(-0.35 * dt);

      if (f.takeoff > 0) {
        f.takeoff -= dt;
        f.y += 14 * dt * Math.max(0, f.takeoff / 2.5);
      }

      // Keep the craft over the map by turning it back toward the center.
      const m = 40;
      if (f.x < m || f.z < m || f.x > bounds.w - m || f.z > bounds.h - m) {
        const home = F.facingFromDir(bounds.w / 2 - f.x, bounds.h / 2 - f.z);
        f.wantHeading = F.turnToward(f.wantHeading, home, 2.5 * dt);
      }

      // Throttle down below cruise in proportion, so the slow end stays easy to set.
      let pace = f.pace == null ? CRUISE : f.pace;
      if (input.boost) pace = CRUISE;
      else if (input.throttle < 0) pace = Math.max(CRAWL, pace * Math.exp(-1.3 * dt));
      else if (input.throttle > 0) pace = Math.min(CRUISE, pace * Math.exp(1.6 * dt));
      f.pace = pace;
      const setting = pace < CRUISE;
      // 0 at a crawl, 1 from the launch speed up.
      const way = clamp((f.speed - CRAWL) / (SLOW - CRAWL), 0, 1);

      const dh = F.angleDiff(f.heading, f.wantHeading);
      const rate = clamp(dh * 2.6, -1.6, 1.6);
      f.heading += rate * dt;
      // Bank into the turn: turning right drops the right wing (negative roll).
      const wantRoll = clamp(-rate * 0.55, -0.9, 0.9) * (0.35 + 0.65 * way);
      f.roll += (wantRoll - f.roll) * Math.min(1, dt * 4);
      f.pitch += (f.wantPitch - f.pitch) * Math.min(1, dt * 2.5);

      let target = pace, trade = 30, ease = 0.9;
      if (input.boost) (target = BOOST), (ease = 1.6);
      else if (input.throttle > 0 && !setting) target = FAST;
      else if (setting) (trade = (30 * pace) / CRUISE / 2), (ease = 2.2);
      else if (f.speed < SLOW) ease = 1.6;
      target -= f.pitch * trade;
      f.speed += (target - f.speed) * Math.min(1, dt * ease);

      const d = F.dir(f.heading);
      const cp = Math.cos(f.pitch);
      f.x += d.x * cp * f.speed * dt;
      f.z += d.z * cp * f.speed * dt;
      const rise = setting ? Math.max(f.speed, LIFT) : f.speed;
      f.y += Math.sin(f.pitch) * rise * dt;
      if (f.coast) {
        // What is left of a hover's drift dies away as it would have in the hover.
        const c = f.coast, k = Math.exp(-2.5 * dt);
        c.x *= k; c.z *= k; c.y *= Math.exp(-3 * dt);
        f.x += c.x * dt; f.y += c.y * dt; f.z += c.z * dt;
        if (Math.abs(c.x) + Math.abs(c.y) + Math.abs(c.z) < 0.01) f.coast = null;
      }
      f.x = clamp(f.x, 5, bounds.w - 5);
      f.z = clamp(f.z, 5, bounds.h - 5);

      const g = groundAt(f.x, f.z);
      const ahead = groundAt(f.x + d.x * 25, f.z + d.z * 25);
      const floor = Math.max(g, ahead) + MIN_ALT;
      if (f.y < floor) {
        f.y += (floor - f.y) * Math.min(1, dt * 6);
        if (f.y < g + MIN_ALT * 0.6) f.y = g + MIN_ALT * 0.6;
        if (f.wantPitch < 0) f.wantPitch *= Math.exp(-4 * dt);
      }
      if (f.y > g + MAX_ALT) {
        f.y = g + MAX_ALT;
        if (f.wantPitch > 0) f.wantPitch = 0;
      }
      if (dt > 0) f.climb = (f.y - y0) / dt;
      f.alt = f.y - g;
      return f;
    },

    /** Enemy units and buildings within recon range. */
    scan(game, f) {
      const F = D.FPFrame;
      const mx = F.toMapX(f.x);
      const my = F.toMapY(f.z);
      const found = [];
      for (const u of game.units) {
        if (u.owner === f.owner || u.hp <= 0) continue;
        if (Math.hypot(u.x - mx, u.y - my) <= RECON_RADIUS) found.push(u);
      }
      for (const b of game.buildings) {
        if (b.owner === f.owner || b.hp <= 0 || b.type === 'concrete') continue;
        const c = D.Entities.buildingCenter(b);
        if (Math.hypot(c.x - mx, c.y - my) <= RECON_RADIUS) found.push(b);
      }
      let fresh = 0;
      for (const e of found) {
        if (!f.spotted.has(e.id)) {
          f.spotted.add(e.id);
          fresh++;
        }
      }
      return { found, fresh };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
