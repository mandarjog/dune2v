/* global Dune2 */
/**
 * Ornithopter flight model. Pure math in world meters; heading is a map facing.
 * The craft always glides forward, banks into turns, and trades altitude for speed.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CRUISE = 38;
  const SLOW = 16;
  const FAST = 62;
  const BOOST = 95;
  const MIN_ALT = 8;
  const MAX_ALT = 260;
  const RECON_RADIUS = 14; // tiles

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  D.FPFlight = {
    CRUISE,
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
        wantHeading: heading,
        wantPitch: 0.1,
        climb: 0,
        takeoff: 2.5,
        spotted: new Set(),
        owner: me,
      };
    },

    steer(f, dHeading, dPitch) {
      f.wantHeading += dHeading;
      f.wantPitch = clamp(f.wantPitch + dPitch, -0.7, 0.6);
    },

    /**
     * input: { throttle -1..1, turn -1..1 (right +), lift -1..1, boost }
     * bounds: { w, h } in meters.
     */
    step(f, input, dt, groundAt, bounds) {
      const F = D.FPFrame;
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

      const dh = F.angleDiff(f.heading, f.wantHeading);
      const rate = clamp(dh * 2.6, -1.6, 1.6);
      f.heading += rate * dt;
      // Bank into the turn: turning right drops the right wing (negative roll).
      const wantRoll = clamp(-rate * 0.55, -0.9, 0.9);
      f.roll += (wantRoll - f.roll) * Math.min(1, dt * 4);
      f.pitch += (f.wantPitch - f.pitch) * Math.min(1, dt * 2.5);

      let target = CRUISE;
      if (input.boost) target = BOOST;
      else if (input.throttle > 0) target = FAST;
      else if (input.throttle < 0) target = SLOW;
      target -= f.pitch * 30;
      f.speed += (target - f.speed) * Math.min(1, dt * (input.boost ? 1.6 : 0.9));

      const d = F.dir(f.heading);
      const cp = Math.cos(f.pitch);
      f.x += d.x * cp * f.speed * dt;
      f.z += d.z * cp * f.speed * dt;
      f.y += Math.sin(f.pitch) * f.speed * dt;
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
