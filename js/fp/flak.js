/* global Dune2 */
/**
 * Fire from the ground at the commander's ornithopter, and the craft's health.
 * Every armed enemy unit and building reaches the craft within its normal range,
 * measured through the air, so flying high is safe. Guns open up a little before
 * the craft is in reach; those rounds fall short. This fire is kept apart from
 * the ground battle. Positions are world meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const HP = 120;
  const WARN = 10; // meters beyond reach at which guns open fire
  const RESPAWN = 180; // seconds of play before a lost craft is replaced
  const REPAIR = 90; // seconds to mend a parked craft from nothing
  const GUNNERS = 5; // units firing at the craft at once
  const TOWERS = 3; // buildings firing at it at once
  const SPEED = { bullet: 170, rocket: 75, shell: 110 };
  const AIM = { bullet: 0.8, rocket: 0.8, shell: 0.8 };
  const CADENCE = { unit: 1, tower: 0.6 }; // share of the usual reload time between shots at the craft
  const BITE = { unit: 0.55, tower: 1 };
  const MUZZLE = { infantry: 1.5, vehicle: 2.5, building: 5 };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let seq = 0;

  /** Whether a lost craft takes time to replace. The Mass armies sandbox hands out another at once. */
  const costly = (game) => game.scenario !== 'mass';

  function hangar(game) {
    if (!game.ornithopter) game.ornithopter = { hp: HP, wait: 0 };
    return game.ornithopter;
  }

  /** Each gun's own state for one flight. */
  function create(rand) {
    return { rand: rand || Math.random, guns: new Map(), rounds: [], scan: 0, threat: 0, vel: { x: 0, y: 0, z: 0 }, last: null, clock: 0 };
  }

  function reachOf(w) {
    return w.range * D.FPFrame.TILE;
  }

  function armed(game, b) {
    if (b.buildProgress < 1 || !b.weapon || b.hp <= 0) return null;
    const def = D.config.buildings[b.type];
    if (!def || !def.weapon) return null;
    const power = game.power && game.power[b.owner];
    return power && power.ratio < 0.5 ? null : def.weapon;
  }

  /** Choose the nearest guns that can reach the craft, or nearly. */
  function choose(S, game, f, groundAt) {
    const T = D.FPFrame.TILE, units = [], towers = [];
    const consider = (list, e, w, x, z, lift, tower) => {
      const reach = reachOf(w), far = reach + WARN;
      const dx = x - f.x, dz = z - f.z;
      if (dx > far || dx < -far || dz > far || dz < -far) return;
      const y = groundAt(x, z) + lift;
      const d = Math.hypot(dx, y - f.y, dz);
      if (d > far) return;
      // A gun already firing keeps its turn over a slightly nearer one.
      list.push({ e, w, x, y, z, d, reach, tower, rank: d - (S.guns.has(e.id) ? 8 : 0) });
    };
    for (const u of game.units) {
      if (u.owner === f.owner || u.hp <= 0 || !u.weapon) continue;
      const def = D.config.units[u.type];
      if (def && def.weapon) consider(units, u, def.weapon, u.x * T, u.y * T, MUZZLE[def.kind] || 2, false);
    }
    for (const b of game.buildings) {
      if (b.owner === f.owner) continue;
      const w = armed(game, b);
      if (w) consider(towers, b, w, (b.tileX + b.tileW / 2) * T, (b.tileY + b.tileH / 2) * T, MUZZLE.building, true);
    }
    const next = new Map();
    const take = (list, n) => {
      list.sort((a, b) => a.rank - b.rank);
      for (const g of list.slice(0, n)) {
        const was = S.guns.get(g.e.id);
        g.cool = was ? was.cool : 0.15 + S.rand() * 0.9;
        next.set(g.e.id, g);
      }
    };
    take(units, GUNNERS);
    take(towers, TOWERS);
    S.guns = next;
  }

  /** Chance that a round fired from `d` meters finds a craft moving at `speed`. */
  function chance(kind, d, reach, speed) {
    const edge = 1 - 0.3 * clamp(d / reach, 0, 1);
    const pace = 1 - 0.45 * clamp(speed / 60, 0, 1);
    return (AIM[kind] || 0.6) * edge * pace;
  }

  function fire(S, g, f, d) {
    const kind = SPEED[g.w.kind] ? g.w.kind : 'bullet';
    const warn = d > g.reach;
    const speed = Math.hypot(S.vel.x, S.vel.y, S.vel.z);
    const hit = !warn && S.rand() < chance(kind, d, g.reach, speed);
    const r = { id: 'flak' + ++seq, src: g.e.id, kind, heavy: g.e.type === 'siegeTank' || g.e.type === 'longRangeTower', warn, hit, tower: g.tower,
      from: { x: g.x, y: g.y, z: g.z }, to: { x: 0, y: 0, z: 0 }, t: 0, dur: 0, damage: hit ? Math.max(1.5, g.w.damage * (g.w.vsV != null ? g.w.vsV : 1) * BITE[g.tower ? 'tower' : 'unit']) : 0 };
    r.dur = clamp(d / SPEED[kind], 0.15, 1.2);
    const R = () => S.rand() * 2 - 1;
    if (hit) {
      r.off = { x: R() * 1.5, y: R() * 0.4, z: R() * 1.5 };
      r.to.x = f.x + r.off.x; r.to.y = f.y + r.off.y; r.to.z = f.z + r.off.z;
    } else {
      // Aim where the craft will be. A warning round stops at the limit of the gun's reach.
      let tx = f.x + S.vel.x * r.dur - g.x, ty = f.y + S.vel.y * r.dur - g.y, tz = f.z + S.vel.z * r.dur - g.z;
      const l = Math.hypot(tx, ty, tz) || 1;
      tx /= l; ty /= l; tz /= l;
      let len = warn ? Math.min(l - 3, g.reach) : l + (kind === 'bullet' ? 25 : 0);
      const miss = warn ? 3 + S.rand() * 5 : 6 + S.rand() * 6;
      let ox = R(), oy = R(), oz = R();
      const along = ox * tx + oy * ty + oz * tz;
      ox -= tx * along; oy -= ty * along; oz -= tz * along;
      const ol = Math.hypot(ox, oy, oz) || 1;
      len = Math.max(4, len);
      // Most near misses burst ahead of the craft, where the pilot sees them.
      const ahead = D.FPFrame.dir(f.heading || 0), lead = kind === 'bullet' ? 0 : 4 + S.rand() * 8;
      r.to.x = g.x + tx * len + (ox / ol) * miss + ahead.x * lead;
      r.to.y = g.y + ty * len + (oy / ol) * miss * 0.6 - (warn ? 2 : 0);
      r.to.z = g.z + tz * len + (oz / ol) * miss + ahead.z * lead;
      r.dur = clamp(len / SPEED[kind], 0.15, 1.4);
    }
    S.rounds.push(r);
    return r;
  }

  D.FPFlak = {
    HP,
    WARN,
    RESPAWN,
    hangar,
    create,
    chance,

    /** Seconds until a replacement craft is ready. */
    wait(game) {
      return game.ornithopter ? Math.max(0, game.ornithopter.wait) : 0;
    },

    clock(sec) {
      const s = Math.ceil(sec);
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    },

    /** The craft was shot down. Returns the seconds until the next one. */
    lose(game) {
      const h = hangar(game);
      h.hp = HP;
      h.wait = costly(game) ? RESPAWN : 0;
      if (D.FPFlight && D.FPFlight.forget) D.FPFlight.forget(game);
      return h.wait;
    },

    /** Time passing on the ground, in seconds of play. True when a replacement has just arrived. */
    rest(game, dt) {
      const h = game.ornithopter;
      if (!h || !(dt > 0)) return false;
      if (h.wait > 0) {
        h.wait = Math.max(0, h.wait - dt);
        return h.wait === 0;
      }
      h.hp = Math.min(HP, h.hp + (HP / REPAIR) * dt);
      return false;
    },

    /**
     * Advance the fire at craft f. Returns { fired, landed, damage, down }.
     * S.threat is 0 when safe, 1 under warning fire, 2 in reach.
     */
    step(S, game, f, dt, groundAt) {
      const out = { fired: [], landed: [], damage: 0, down: false };
      if (!(dt > 0)) return out;
      const h = hangar(game), T = D.FPFrame.TILE;
      if (S.last) {
        const k = 1 - Math.exp(-dt * 8);
        S.vel.x += ((f.x - S.last.x) / dt - S.vel.x) * k;
        S.vel.y += ((f.y - S.last.y) / dt - S.vel.y) * k;
        S.vel.z += ((f.z - S.last.z) / dt - S.vel.z) * k;
      }
      S.last = { x: f.x, y: f.y, z: f.z };
      S.clock += dt;
      if ((S.scan -= dt) <= 0) { S.scan = 0.25; choose(S, game, f, groundAt); }
      S.threat = 0;
      for (const g of S.guns.values()) {
        const e = g.e;
        if (e.hp <= 0) continue;
        if (!g.tower) {
          g.x = e.x * T; g.z = e.y * T;
          g.y = groundAt(g.x, g.z) + (MUZZLE[D.config.units[e.type].kind] || 2);
        }
        const d = Math.hypot(g.x - f.x, g.y - f.y, g.z - f.z);
        g.cool -= dt;
        if (d > g.reach + WARN) continue;
        S.threat = Math.max(S.threat, d > g.reach ? 1 : 2);
        if (g.cool > 0) continue;
        g.cool = Math.min(4, g.w.cooldown * CADENCE[g.tower ? 'tower' : 'unit']) * (0.85 + S.rand() * 0.3);
        out.fired.push(fire(S, g, f, d));
      }
      for (let i = S.rounds.length - 1; i >= 0; i--) {
        const r = S.rounds[i];
        r.t += dt;
        if (r.hit) { r.to.x = f.x + r.off.x; r.to.y = f.y + r.off.y; r.to.z = f.z + r.off.z; }
        if (r.t < r.dur) continue;
        S.rounds.splice(i, 1);
        out.landed.push(r);
        if (r.hit) out.damage += r.damage;
      }
      if (out.damage > 0) {
        h.hp = Math.max(0, h.hp - out.damage);
        out.down = h.hp <= 0;
      }
      return out;
    },

    /** Where round r is now. */
    at(r, o) {
      const k = clamp(r.t / r.dur, 0, 1);
      o.x = r.from.x + (r.to.x - r.from.x) * k;
      o.y = r.from.y + (r.to.y - r.from.y) * k;
      o.z = r.from.z + (r.to.z - r.from.z) * k;
      return o;
    },

    /** A shot-down craft noses over and spins toward the ground. True once it strikes. */
    fall(f, dt, groundAt, bounds) {
      if (!f.down) f.down = { t: 0, vy: Math.min(0, f.climb || 0), side: f.roll > 0 ? 1 : -1, v: Math.max(8, f.speed) };
      const s = f.down;
      s.t += dt;
      f.hover = false; f.coast = null; f.takeoff = 0;
      s.vy = Math.max(-40, s.vy - 14 * dt);
      f.heading = f.wantHeading = f.heading - s.side * 0.7 * dt;
      f.roll += (s.side * 1.1 - f.roll) * Math.min(1, dt * 2);
      f.pitch = f.wantPitch = f.pitch + (-0.8 - f.pitch) * Math.min(1, dt * 1.8);
      f.speed = s.v;
      const d = D.FPFrame.dir(f.heading);
      f.x = clamp(f.x + d.x * s.v * dt, 5, bounds.w - 5);
      f.z = clamp(f.z + d.z * s.v * dt, 5, bounds.h - 5);
      f.y += s.vy * dt;
      f.climb = s.vy;
      f.alt = f.y - groundAt(f.x, f.z);
      return f.alt <= 1;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
