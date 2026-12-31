/* global Dune2 */
/**
 * One line from barrel to impact, seen from the tank.
 * A shell is given the spot on the plate it will burst on when it leaves the
 * gun, flies to that spot, bursts there and leaves its scar there. Tracers and
 * anti-tank rounds end where their sparks or dust appear, or on the man they
 * were fired at. The player's own small-arms rounds land under the sight.
 * Only what is drawn moves; timing and the older paths kept for the tactical
 * inset stay as they were. Nothing here writes to the game.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let dice = 9151;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + rand() * (b - a);
  const fin = (p) => !!p && Number.isFinite(p.x + p.y + p.z);
  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]];
  const LOW = 0.25; // height at which a shell or anti-tank round meets the ground

  const api = { off: false };
  const live = () => !api.off;
  /** Whether the newer bursts are being drawn. */
  const drawn = () => live() && !!D.FPGunfire && !!D.FPGunfire.tex && !!D.FPBlastFire && !!D.FPBlastFire.tex;

  // The frame js/fp/gunfire.js and js/fp/smallarms.js place their strikes in.
  function toLocal(obj, p) {
    const o = obj.position, c = Math.cos(obj.rotation.y), s = Math.sin(obj.rotation.y), x = p.x - o.x, z = p.z - o.z;
    return { x: x * c - z * s, y: p.y - o.y, z: x * s + z * c };
  }
  function toWorld(obj, l, out) {
    const o = obj.position, c = Math.cos(obj.rotation.y), s = Math.sin(obj.rotation.y);
    out.x = o.x + l.x * c + l.z * s; out.y = o.y + l.y; out.z = o.z - l.x * s + l.z * c;
    return out;
  }

  // ---------- shells ----------
  let held = []; // scars foreseen for shells in flight: { s, id, spot, key }

  function damageOf(s, u) {
    const w = s.weapon, def = D.config && D.config.units[u.type];
    if (!w || !(w.damage > 0)) return 0;
    return Math.max(1, Math.floor(w.damage * (w.vsV != null ? w.vsV : 1)) - ((def && def.armor) || 0));
  }

  /** Choose where shell `s` will burst on hull view `v`. */
  function plan(game, s, from, v, spot) {
    if (!v || !v.drive || !v.obj || !v.obj.visible || !v.u) return null;
    let at = null, scar = null;
    if (spot && fin(spot)) at = { x: spot.x, y: spot.y, z: spot.z };
    else {
      const l = toLocal(v.obj, from), fl = Math.hypot(l.x, l.z);
      if (!(fl > 0.5)) return null;
      const fx = l.x / fl, fz = l.z / fl;
      const W = D.FPWounds;
      if (W && W.foresee && v.parts && v.parts.mounts) {
        held = held.filter((h) => (game.projectiles || []).includes(h.s));
        const others = held.filter((h) => h.id === v.u.id).map((h) => h.spot);
        const c = W.foresee(v, fx, fz, damageOf(s, v.u), others, rand);
        if (c) {
          held.push((scar = { s, id: v.u.id, spot: c, key: v.obj.userData.key }));
          at = { x: c.p[0], y: c.p[1], z: c.p[2] };
        }
      }
      if (!at) {
        // Not on a scar some other round has just left.
        const w = v.obj.wounds, fresh = w && w.fresh;
        if (w) w.fresh = null;
        const h = D.FPGunfire.strike(v, from, null, !!s.heavy);
        if (w) w.fresh = fresh;
        if (!h) return null;
        at = toLocal(v.obj, h);
      }
    }
    at.y = Math.max(0.6, at.y); // as js/fp/gunfire.js holds it
    return fin(at) ? { v, at, scar } : null;
  }

  /**
   * For flyShell in js/fp/view.js. `end` is where the flight used to end; it is
   * moved onto the spot the shell will burst on. Returns the older end, or null.
   */
  function shellEnd(game, s, start, v, spot, end, heightAt) {
    if (start.line === undefined) {
      start.line = null;
      if (drawn() && v && !s.ground) start.line = v.info && v.info.infantry ? { low: true } : plan(game, s, start.m, v, spot);
    }
    const L = start.line;
    if (!L || !live()) return null;
    const was = start.was || (start.was = { x: 0, y: 0, z: 0 });
    was.x = end.x; was.y = end.y; was.z = end.z;
    if (L.low) end.y = heightAt(end.x, end.z) + LOW;
    else toWorld(L.v.obj, L.at, end);
    return was;
  }

  /** Keep the older flight beside the drawn one, for the inset. */
  function shadow(start, was, heavy, heightAt, dt, left) {
    const R = D.FPRounds, f = start.flight;
    if (!f.was) f.was = R.begin(start.m, was, heavy, heightAt);
    const o = f.was;
    o.end.x = was.x; o.end.y = was.y; o.end.z = was.z;
    R.advance(o, dt, left);
  }

  /** For js/fp/wounds.js: the scar foreseen for a shell that has just struck unit `u`. */
  function claim(game, u, key) {
    if (!held.length || !live()) return null;
    const i = held.findIndex((h) => h.id === u.id && !(game.projectiles || []).includes(h.s));
    if (i < 0) return null;
    const h = held.splice(i, 1)[0];
    return h.key === key && Math.hypot(h.s.tx - u.x, h.s.ty - u.y) < 0.6 ? h : null;
  }

  /** For js/fp/gunfire.js: the burst of the shell whose flight began as `start`. */
  function shellBurst(start, v, heavy) {
    const L = start.line;
    if (!L || !L.at || L.v !== v || !live()) return null;
    if (L.scar) {
      const i = held.indexOf(L.scar);
      if (i >= 0) held.splice(i, 1);
      const W = v.obj.wounds;
      if (W && W.fresh) W.fresh = null;
    }
    // The hull has moved on since the last frame; the wake closes where it bursts.
    const h = D.FPGunfire.strike(v, start.m, L.at, heavy), e = start.flight && start.flight.end;
    if (h && e) { e.x = h.x; e.y = h.y; e.z = h.z; }
    return h;
  }

  // ---------- the player's own rounds ----------
  let own = null;

  /** The player has fired a round without a shell in flight. `ray` is the sight's { o, d }. */
  function fired(u, aim, ray, strayed) {
    own = null;
    if (!live() || !aim || !ray || strayed) return;
    own = { src: u.id, id: aim.targetId, at: aim.at && fin(aim.at) ? aim.at : null, ray };
  }
  function done() { own = null; }

  const CELL = 0.25; // of the skin in js/fp/smallarms.js
  function depth(K, s, along, y) {
    const u = Math.floor((along + K.ext) / CELL), w = Math.floor(y / CELL);
    if (u < 0 || w < 0 || u >= K.nu || w >= K.nv) return null;
    const d = K.G[s][w * K.nu + u];
    return d > -1e8 ? d : null;
  }
  /** Whether a point in the model's frame lies within the hull as seen from its four sides. */
  function inside(K, x, y, z) {
    for (let s = 0; s < 4; s++) {
      const d = depth(K, s, s < 2 ? z : x, y);
      if (d == null || x * SIDES[s][0] + z * SIDES[s][1] > d) return false;
    }
    return true;
  }
  /** The side of the hull a point on it faces, among those turned to the eye. */
  function sideAt(K, p, dx, dz) {
    let best = -1, bs = 1e9;
    for (let s = 0; s < 4; s++) {
      const [sx, sz] = SIDES[s], face = -(sx * dx + sz * dz);
      if (face < 0.05) continue;
      const d = K ? depth(K, s, s < 2 ? p.z : p.x, p.y) : null;
      const gap = d == null ? 1 : Math.abs(d - (p.x * sx + p.z * sz));
      const score = gap - face * 0.5;
      if (score < bs) (bs = score), (best = s);
    }
    if (best < 0) best = Math.abs(dx) > Math.abs(dz) ? (dx < 0 ? 0 : 1) : dz > 0 ? 2 : 3;
    return best;
  }

  /** Where the sight's ray (model frame) meets the plate, near `t` along it. */
  function onPlate(K, o, d, t) {
    if (!K) return null;
    const step = 0.08;
    for (let k = Math.max(0, t - 1.5); k < t + 2.5; k += step) {
      const x = o.x + d.x * k, y = o.y + d.y * k, z = o.z + d.z * k;
      if (inside(K, x, y, z)) return { x: x - d.x * step, y: y - d.y * step, z: z - d.z * step };
    }
    return null;
  }

  /** The plate nearest the sight's ray, for a round the aim assist brought onto the hull. */
  function nearest(K, o, d) {
    if (!K) return null;
    let best = null, bd = 1e9;
    for (let s = 0; s < 4; s++) {
      const [sx, sz] = SIDES[s], face = -(sx * d.x + sz * d.z);
      if (face < 0.25) continue;
      for (const j of K.good[s]) {
        const al = ((j % K.nu) + 0.5) * CELL - K.ext, y = (Math.floor(j / K.nu) + 0.5) * CELL, q = K.G[s][j] * (sx + sz);
        const x = s < 2 ? q : al, z = s < 2 ? al : q;
        const rx = x - o.x, ry = y - o.y, rz = z - o.z, t = rx * d.x + ry * d.y + rz * d.z;
        const miss = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - t * t)) - face * 0.3;
        if (miss < bd) (bd = miss), (best = { x, y, z });
      }
    }
    return best;
  }

  /** Spots for a burst of the player's rounds on hull view `v`, the first under the sight. */
  function sighted(v, ray, at, n) {
    const obj = v.obj;
    obj.updateMatrixWorld && obj.updateMatrixWorld();
    const inv = (p) => {
      if (!obj.worldToLocal || !p.clone) return toLocal(obj, p);
      const q = obj.worldToLocal(p.clone());
      return { x: q.x, y: q.y, z: q.z };
    };
    const o = inv(ray.o);
    const far = ray.o.clone ? ray.o.clone().addScaledVector(ray.d, 10) : { x: ray.o.x + ray.d.x * 10, y: ray.o.y + ray.d.y * 10, z: ray.o.z + ray.d.z * 10 };
    const e = inv(far), dl = Math.hypot(e.x - o.x, e.y - o.y, e.z - o.z) || 1;
    const d = { x: (e.x - o.x) / dl, y: (e.y - o.y) / dl, z: (e.z - o.z) / dl };
    const K = D.FPSmallArms && D.FPSmallArms.skinOf ? D.FPSmallArms.skinOf(obj) : null;
    let p = null;
    if (at) {
      const t = (at.x - o.x) * d.x + (at.y - o.y) * d.y + (at.z - o.z) * d.z;
      p = onPlate(K, o, d, t) || { x: at.x, y: at.y, z: at.z };
    } else p = nearest(K, o, d);
    if (!fin(p)) return null;
    const hl = Math.hypot(d.x, d.z) || 1, dx = d.x / hl, dz = d.z / hl;
    const s = sideAt(K, p, dx, dz), [sx, sz] = SIDES[s];
    let nx = sx * 0.8 - dx * 0.2, nz = sz * 0.8 - dz * 0.2;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const c = Math.cos(obj.rotation.y), sn = Math.sin(obj.rotation.y);
    const out = [];
    const put = (l) => {
      let w;
      if (obj.localToWorld && ray.o.clone) { const q = obj.localToWorld(ray.o.clone().set(l.x + sx * 0.06, l.y, l.z + sz * 0.06)); w = { x: q.x, y: q.y, z: q.z }; }
      else w = toWorld(obj, { x: l.x + sx * 0.06, y: l.y, z: l.z + sz * 0.06 }, {});
      out.push({ x: w.x, y: w.y, z: w.z, nx: nx * c + nz * sn, ny: 0.12, nz: -nx * sn + nz * c });
    };
    put(p);
    // The rest of the burst stays close about the sight.
    const walk = (rand() < 0.5 ? -1 : 1) * rr(0.2, 0.4), climb = rr(-0.15, 0.2);
    for (let i = 1; i < n; i++) {
      const al = (s < 2 ? p.z : p.x) + walk * i, y = p.y + climb * i + rr(-0.08, 0.08);
      let q = s < 2 ? { x: p.x, y, z: al } : { x: al, y, z: p.z };
      if (K) {
        const dep = depth(K, s, al, y), here = p.x * sx + p.z * sz;
        if (dep == null || Math.abs(dep - here) > 0.6) q = { x: p.x + (s < 2 ? 0 : walk * 0.3 * i), y: p.y + 0.1 * i, z: p.z + (s < 2 ? walk * 0.3 * i : 0) };
        else if (s < 2) q.x = dep * sx; else q.z = dep * sz;
      }
      put(q);
    }
    return out;
  }

  // ---------- men ----------
  function chestOf(s) {
    if (s.lineChest === undefined) s.lineChest = (s.model && s.model.getObjectByName && s.model.getObjectByName('Chest')) || null;
    const b = s.lineChest || s.holder;
    if (!b || !b.matrixWorld) return null;
    b.updateWorldMatrix(true, false);
    const m = b.matrixWorld.elements;
    return { x: m[12], y: m[13] + (s.lineChest ? 0.05 : 1.1), z: m[14] };
  }

  /** The chest of one drawn man of squad view `v`. */
  function manOf(v, b, ray) {
    const ss = v.parts && v.parts.soldiers;
    if (!ss || !ss.length || !v.obj.visible) return null;
    const L = [];
    for (const s of ss) {
      if (!s.holder || !s.holder.visible || (s.idle && s.idle.gone)) continue;
      const c = chestOf(s);
      if (fin(c)) L.push(c);
    }
    if (!L.length) return null;
    if (ray) {
      const miss = (c) => {
        const x = c.x - ray.o.x, y = c.y - ray.o.y, z = c.z - ray.o.z, t = x * ray.d.x + y * ray.d.y + z * ray.d.z;
        return x * x + y * y + z * z - t * t;
      };
      return L.reduce((p, q) => (miss(q) < miss(p) ? q : p));
    }
    // A man who has stepped aside and was singled out already.
    const o = v.obj.position;
    if (Math.hypot(b.x - o.x, b.z - o.z) > 0.6) {
      const gap = (c) => Math.hypot(c.x - b.x, c.z - b.z);
      return L.reduce((p, q) => (gap(q) < gap(p) ? q : p));
    }
    v.lineTurn = ((v.lineTurn || 0) + 1) % 997;
    return L[v.lineTurn % L.length];
  }

  function unitAt(units, x, y) {
    for (const w of units.values()) if (Math.abs(w.u.x - x) < 0.25 && Math.abs(w.u.y - y) < 0.25) return w;
    return null;
  }

  /** For js/fp/smallarms.js: add to what a burst `f` strikes. */
  function aim(on, f, a, b, hit, v, units) {
    if (!on || !live()) return on;
    const mine = own && own.src === f.src ? own : null;
    if (hit === 'armor') {
      if (v && on.light) on.hull = v;
      if (mine && v && v.u.id === mine.id && on.spots && !on.wall) {
        const spots = sighted(v, mine.ray, mine.at, 3);
        if (spots) on.spots = spots;
      }
    } else if (hit === 'soft') {
      const w = (mine && mine.id != null && units.get(mine.id)) || unitAt(units, f.x1, f.y1);
      if (w && w.info && w.info.infantry) on.man = manOf(w, b, mine && mine.ray);
    } else if (mine && mine.id == null) on.true = true;
    return on;
  }

  /** For js/fp/smallarms.js: settle where round `i` of burst B kicks up the ground. */
  function kick(B, i, what) {
    const on = B.on;
    if (!on || !live()) return null;
    let fx = B.dx, fz = B.dz; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    let cx = B.x, cz = B.z, along, side;
    if (what === 'soft') {
      if (!on.man) return null;
      if (!B.kicks) {
        const sg = B.side < 0 ? -1 : 1;
        B.kicks = [[rr(-0.5, 0.7), sg * rr(0.75, 1.15)], [0, 0], [rr(0.3, 1.6), -sg * rr(1.0, 1.7)]];
      }
      cx = on.man.x; cz = on.man.z;
      [along, side] = B.kicks[i] || B.kicks[0];
    } else {
      along = (on.true ? 0 : B.off) + B.steps[i];
      side = (on.true ? 0 : B.side) + i * B.swerve + (on.true && !i ? 0 : B.sides[i]);
    }
    return { x: cx + fx * along - fz * side, z: cz + fz * along + fx * side };
  }

  /**
   * For js/fp/effects.js: where the drawn tracer of the first round ends.
   * `end` is the older end, carrying what the round will strike.
   */
  function tracerEnd(end, kind, hit, groundAt) {
    if (!live()) return null;
    let p = null;
    if (kind === 'rocket') {
      if (hit === 'armor') p = end.on && fin(end.on) ? end.on : null;
      else p = { x: end.x, y: groundAt(end.x, end.z, end.y - LOW) + LOW, z: end.z };
    } else if (end.arms) {
      const B = end.arms.B, on = B.on;
      if (hit === 'armor') p = on && on.spots ? on.spots[0] : null;
      else if (hit === 'soft') p = on && on.man;
      else {
        const k = kick(B, 0, hit);
        if (k) p = { x: k.x, y: groundAt(k.x, k.z, B.y - 0.2) + 0.08, z: k.z };
      }
    }
    return fin(p) ? { x: p.x, y: p.y, z: p.z } : null;
  }

  D.FPShotLine = Object.assign(api, {
    plan, shellEnd, shadow, claim, shellBurst, fired, done, sighted, manOf, aim, kick, tracerEnd, toLocal, toWorld,
    reseed: (n) => { dice = n || 9151; held = []; own = null; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
