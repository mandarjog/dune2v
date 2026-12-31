/* global Dune2 */
/**
 * Soldiers taking cover in the tank view.
 *
 * A man who halts to fight near a burnt-out hull, a halted tank of his own side or a sizeable boulder moves a few
 * metres to its sheltered side. Behind low cover he kneels, crouches or stands so as to
 * fire over it; at tall cover he leans out past its edge. He ducks back behind it to
 * reload, now and then between shots, and when a burst lands nearby. He leaves when
 * his squad is ordered on, when the threat swings round, or when a hull bears down.
 * In the open he likewise keeps his ground while his squad is only jostled.
 *
 * He walks there in the same state js/fp/idle.js uses for going round hulls, so his
 * gait, the muzzle flash, incoming shots and the player's aim all follow him. Hull
 * avoidance keeps priority. Stones are only read from D.FPDetour. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const REACH = 8; // metres a man will go from his place for cover
  const APART = 1.3; // metres between men in cover
  const LOWEST = 0.42; // least height of a stone worth sheltering behind
  const TALL = 1.3; // above this he fires round the edge instead of over the top
  const SKIN = 0.5; // room js/fp/idle.js keeps from a hull
  const SOLID = 0.35; // share of the sinking after which a wreck no longer shelters
  const TILE = 10;
  const LEASH = 2.2; // metres his squad may be jostled before a man in the open follows
  const PARKED = 0.4; // seconds a live hull must have stood before it serves as cover
  const SHELTER = { combatTank: 2.8, siegeTank: 3.2, quad: 1.8, harvester: 3.5 };
  const HUG = 0.45; // metres a man keeps from the plates of a hull whose outline is known
  // How far outside his place the rifle rides when he leans out to his right (-1) or left (1),
  // and how far inside the edge he stands so that only head, shoulder and rifle show.
  const bore = (s) => (s > 0 ? 0.12 : 0.28);
  const inset = (s) => (s > 0 ? 0.0 : -0.16);
  const CLEAR = 0.1; // metres the bore keeps outside the edge

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const toward = (x, to, d) => (x < to ? Math.min(to, x + d) : Math.max(to, x - d));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  let seed = 173;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + (b - a) * rnd();

  const taken = new Set(); // men holding or making for a spot
  const byUnit = new WeakMap();
  const stats = { picks: 0, changes: 0, left: 0, ducks: 0, yielded: 0, shifts: 0 };

  // ---------- shapes ----------
  // A piece of cover: centre, axis (c, n), half length l, half width w, height h.
  // `round` for boulders, which are ellipses; hulls are boxes.

  const along = (o, x, z) => (x - o.x) * o.c + (z - o.z) * o.n;
  const across = (o, x, z) => (z - o.z) * o.c - (x - o.x) * o.n;
  const wx = (o, a, b) => o.x + a * o.c - b * o.n;
  const wz = (o, a, b) => o.z + a * o.n + b * o.c;

  /** Convex hull of points [x, z, ...], counter-clockwise. */
  function convex(P) {
    const L = [];
    for (let i = 0; i < P.length; i += 2) L.push([P[i], P[i + 1]]);
    L.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (A) => { const H = []; for (const p of A) { while (H.length > 1 && turn(H[H.length - 2], H[H.length - 1], p) <= 1e-6) H.pop(); H.push(p); } H.pop(); return H; };
    return half(L).concat(half(L.slice().reverse())).flat();
  }
  function polyGap(P, x, z) {
    let inside = true, best = 1e9;
    const n = P.length;
    for (let i = 0; i < n; i += 2) {
      const ax = P[i], az = P[i + 1], j = (i + 2) % n, ex = P[j] - ax, ez = P[j + 1] - az;
      const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      if (ex * (z - az) - ez * (x - ax) < 0) inside = false;
      const d = hyp(x - ax - ex * t, z - az - ez * t);
      if (d < best) best = d;
    }
    return inside ? -best : best;
  }
  function polyCross(P, x0, z0, x1, z1, r) {
    const dx = x1 - x0, dz = z1 - z0, n = P.length;
    let t0 = 0, t1 = 1;
    for (let i = 0; i < n; i += 2) {
      const ax = P[i], az = P[i + 1], j = (i + 2) % n, ex = P[j] - ax, ez = P[j + 1] - az, l = hyp(ex, ez) || 1;
      const nx = ez / l, nz = -ex / l; // outward
      const f = (x0 - ax) * nx + (z0 - az) * nz - r, v = dx * nx + dz * nz;
      if (Math.abs(v) < 1e-9) { if (f >= 0) return false; continue; }
      const t = -f / v;
      if (v < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
      if (t0 >= t1) return false;
    }
    return true;
  }

  function gap(o, x, z) {
    if (o.P) return polyGap(o.P, x, z);
    const a = along(o, x, z), b = across(o, x, z);
    if (o.round) {
      const q = hyp(a / o.l, b / o.w);
      return q < 1e-4 ? -Math.min(o.l, o.w) : ((q - 1) * hyp(a, b)) / q;
    }
    const ea = Math.abs(a) - o.l, eb = Math.abs(b) - o.w;
    return ea > 0 || eb > 0 ? hyp(Math.max(ea, 0), Math.max(eb, 0)) : Math.max(ea, eb);
  }
  /** Half the breadth measured along unit (ux, uz). */
  function span(o, ux, uz) {
    const u = (ux * o.c + uz * o.n) * o.l, v = (uz * o.c - ux * o.n) * o.w;
    return o.round ? hyp(u, v) : Math.abs(u) + Math.abs(v);
  }
  const BACKS = [0.7, 1.3, 2.2], rim = new Float64Array(192);
  /** Whether the segment from (x0, z0) to (x1, z1) passes within r of o. */
  function crosses(o, x0, z0, x1, z1, r) {
    const dx = x1 - x0, dz = z1 - z0, d = hyp(dx, dz), R = o.l + o.w + r;
    const t = d > 1e-6 ? clamp(((o.x - x0) * dx + (o.z - z0) * dz) / (d * d), 0, 1) : 0;
    if (hyp(x0 + dx * t - o.x, z0 + dz * t - o.z) > R) return false;
    if (o.P) return polyCross(o.P, x0, z0, x1, z1, r);
    if (!o.round) {
      const a = along(o, x0, z0), b = across(o, x0, z0), da = dx * o.c + dz * o.n, db = dz * o.c - dx * o.n;
      let t0 = 0, t1 = 1;
      for (let k = 0; k < 2; k++) {
        const p = k ? b : a, v = k ? db : da, E = (k ? o.w : o.l) + r;
        if (Math.abs(v) < 1e-9) { if (Math.abs(p) >= E) return false; continue; }
        let s0 = (-E - p) / v, s1 = (E - p) / v;
        if (s0 > s1) { const s = s0; s0 = s1; s1 = s; }
        if (s0 > t0) t0 = s0; if (s1 < t1) t1 = s1;
        if (t0 >= t1) return false;
      }
      return true;
    }
    const n = Math.max(1, Math.ceil(d / 0.3));
    for (let i = 0; i <= n; i++) if (gap(o, x0 + (dx * i) / n, z0 + (dz * i) / n) < r) return true;
    return false;
  }

  // ---------- what stands about a squad ----------

  const shapes = new WeakMap(); // wreck or stone -> its shape
  const near = []; // cover about the squad being looked at
  let hulls = [], stones = [], folk = null, game = null, squadQ = null;

  const outlines = new Map();
  /**
   * The outline of a hull at the height of a man's body, in its own frame, found by
   * casting level rays at the plates the model was built with. Null when unknown.
   */
  function outline(v, sunk = true) {
    const W = D.FPWW1, U = v.obj.userData;
    if (!W || !W.partAt || !U || !U.nation) return null;
    const key = U.nation + v.u.type + (sunk ? '' : ':live');
    if (outlines.has(key)) return outlines.get(key);
    const sink = sunk ? (U.height || 2.6) * 0.12 : 0, len = (U.len || 8) / 2 + 0.5, P = [];
    const cast = (o, d) => { const h = W.partAt(v.obj, v.u.type, o, d); if (h) P.push(o[0] + d[0] * h.t, o[2] + d[2] * h.t); };
    let low = null;
    for (const y of sunk ? [0.8 + sink, 1.3 + sink] : [0.7, 1.05, 1.4, 1.75]) {
      // The plates low enough to hide a man who has ducked, without the horns overhanging them.
      if (!sunk && y > 1 && !low && P.length >= 16) low = convex(P);
      for (let i = 0; i <= 16; i++) { const z = -len + (2 * len * i) / 16; cast([-6, y, z], [1, 0, 0]); cast([6, y, z], [-1, 0, 0]); }
      for (let i = -8; i <= 8; i++) { const x = i * 0.3; cast([x, y, -8], [0, 0, 1]); cast([x, y, 8], [0, 0, -1]); }
    }
    const H = P.length >= 16 ? convex(P) : null;
    if (H && low) H.low = low;
    if (H || sunk) outlines.set(key, H); // a live hull's plates may not be laid yet
    return H;
  }

  function wreckShape(r) {
    let o = shapes.get(r);
    if (o) return o;
    const v = r.v, type = v.u.type, d = v.drive;
    const size = D.Crash ? D.Crash.size(type) : d && d.hl ? [d.hl, d.hw] : null;
    if (!size) return null;
    const hd = v.hull || 0, h = (v.info && v.info.height) || 2.6;
    o = { kind: 'wreck', id: d || r, src: r, x: v.obj.position.x, z: v.obj.position.z, c: Math.cos(hd), n: Math.sin(hd), l: size[0], w: size[1] + (type === 'combatTank' || type === 'siegeTank' ? 0.3 : 0), h: h * 0.85, round: false, pad: SKIN + 0.12, P: null };
    o.box = Object.assign({}, o);
    const H = outline(v);
    if (H) {
      // Model -z lies along the heading.
      const k = v.obj.scale ? v.obj.scale.x : 1;
      o.P = [];
      const rot = v.obj.rotation, la = rot ? clamp(rot.x, -0.25, 0.25) * -1.2 : 0, lb = rot ? clamp(rot.z, -0.25, 0.25) * -1.2 : 0;
      for (let i = 0; i < H.length; i += 2) o.P.push(wx(o, -H[i + 1] * k + la, H[i] * k + lb), wz(o, -H[i + 1] * k + la, H[i] * k + lb));
      o.P = convex(o.P);
      fit(o);
    } else o.P = convex([wx(o, o.l, o.w), wz(o, o.l, o.w), wx(o, o.l, -o.w), wz(o, o.l, -o.w), wx(o, -o.l, o.w), wz(o, -o.l, o.w), wx(o, -o.l, -o.w), wz(o, -o.l, -o.w)]);
    shapes.set(r, o);
    return o;
  }
  /** A hull whose true outline is known: men keep close to its plates rather than to its box. */
  function fit(o) { o.fit = true; o.pad = HUG + 0.12; }
  /** The outline of live hull s, from the plates of the model drawn for it. */
  function liveOutline(s) {
    const W = D.FPWW1, u = s.unit;
    if (!W || !W.nationOf || !u) return null;
    return outline({ obj: { userData: { nation: W.nationOf(u.owner), len: 9 } }, u }, false);
  }
  function stoneShape(S) {
    let o = shapes.get(S);
    if (!o) shapes.set(S, (o = { kind: 'rock', id: S, src: S, x: S.x, z: S.z, c: S.c, n: S.s, l: S.a, w: S.b, h: S.h, round: true, pad: 0.6 }));
    return o;
  }
  const parked = new WeakMap(); // live hull -> where and since when it has stood
  /** Whether live hull h has stood still long enough to shelter a man of side `owner`. */
  function halted(h, owner) {
    const now = game && game.tick != null ? game.tick * 0.05 : squadQ.clock || 0;
    const s = h.id, u = s && s.unit;
    if (!u || u.owner !== owner || u.pilot || !SHELTER[u.type]) return false;
    let p = parked.get(s);
    if (!p || now < p.since || hyp(h.x - p.x, h.z - p.z) > 0.8 || Math.abs(h.v) > 1.8) parked.set(s, (p = { x: h.x, z: h.z, since: now }));
    return now - p.since >= PARKED;
  }
  function hullShape(h) {
    const s = h.id;
    let o = shapes.get(s);
    if (o && hyp(o.x - h.x, o.z - h.z) < 0.12 && o.c * h.c + o.n * h.n > 0.9995) return o;
    o = { kind: 'hull', id: s, src: s, x: h.x, z: h.z, c: h.c, n: h.n, l: h.l, w: h.w, h: SHELTER[s.unit.type], round: false, pad: SKIN + 0.12, P: null };
    o.box = Object.assign({}, o);
    const H = liveOutline(s);
    if (H) {
      // On a slope the hull leans downhill, and its sides with it.
      let la = 0, lb = 0;
      const ter = squadQ && squadQ.ter;
      if (ter && ter.heightAt) {
        const A = o.l * 0.7, B = o.w * 0.6, y = (a, b) => ter.heightAt(wx(o, a, b), wz(o, a, b));
        la = clamp((y(-A, 0) - y(A, 0)) / (2 * A), -0.25, 0.25) * 1.3;
        lb = clamp((y(0, -B) - y(0, B)) / (2 * B), -0.25, 0.25) * 1.3;
      }
      if (D.Combat && D.Combat.isImmobile && D.Combat.isImmobile(s.unit)) lb -= (s.unit.id % 2 ? 0.06 : -0.06) * 1.3;
      const lay = (Q) => { const P = []; for (let i = 0; i < Q.length; i += 2) P.push(wx(o, -Q[i + 1] + la, Q[i] + lb), wz(o, -Q[i + 1] + la, Q[i] + lb)); return convex(P); };
      o.P = lay(H);
      if (H.low) o.low = { x: o.x, z: o.z, l: o.l, w: o.w, P: lay(H.low) };
      fit(o);
      shapes.set(s, o);
      return o;
    }
    // The corners are drawn in a little, as hulls taper.
    const a = o.l * 0.8, b = o.w * 0.8, P = [];
    for (const [i, j] of [[o.l, b], [a, o.w], [-a, o.w], [-o.l, b], [-o.l, -b], [-a, -o.w], [a, -o.w], [o.l, -b]]) P.push(wx(o, i, j), wz(o, i, j));
    o.P = convex(P);
    shapes.set(s, o);
    return o;
  }
  // A hull that lurches where it stands still shelters; one that drives off does not.
  const stays = (o) => {
    if (!o.src.unit || !(o.src.unit.hp > 0)) return false;
    const v = Math.abs(o.src.speed || 0), d = hyp(o.src.x - o.x, o.src.z - o.z);
    return d < 1.5 && (v < 2.2 || (o.fit && v < 4 && d < 0.6));
  };

  const stands = (o) => o.kind === 'hull' ? stays(o) : (o.kind === 'wreck' ? !(o.src.sink >= SOLID) && o.src.v.obj.parent !== null : !o.src.off && !(o.src.src && o.src.src.gone));

  function gather(q) {
    near.length = 0;
    const W = game && game.wrecks && game.wrecks.list;
    if (W) for (let i = 0; i < W.length; i++) {
      const r = W[i].key, v = r && r.v;
      if (!v || !v.obj || !v.u || r.sink >= SOLID || r.out || r.age < 1.5 || r.left < 6 || (D.FPShock && D.FPShock.hot(r))) continue;
      const p = v.obj.position;
      if (Math.abs(p.x - q.px) > 12 || Math.abs(p.z - q.pz) > 12) continue;
      const o = wreckShape(r);
      if (o && gap(o.box, q.px, q.pz) < REACH + 0.5) near.push(o);
    }
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (halted(h, q.cover.u.owner) && gap(h, q.px, q.pz) < REACH + 0.5) near.push(hullShape(h));
    }
    for (let i = 0; i < stones.length; i++) {
      const S = stones[i];
      if (S.h < LOWEST || Math.min(S.a, S.b) < 0.3 || S.r < 0.45) continue;
      if (hyp(S.x - q.px, S.z - q.pz) - S.r < REACH) near.push(stoneShape(S));
    }
    return near;
  }

  /** Whether anything worth sheltering behind lies near, cheaply. */
  function any(q) {
    const W = game && game.wrecks && game.wrecks.list;
    if (W) for (let i = 0; i < W.length; i++) {
      const r = W[i].key, p = r && r.v && r.v.obj && r.v.obj.position;
      if (p && Math.abs(p.x - q.px) < 12 && Math.abs(p.z - q.pz) < 12) return true;
    }
    let some = false;
    q.cover.soon = false;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (halted(h, q.cover.u.owner, q.seen)) { if (gap(h, q.px, q.pz) < REACH + 0.5) some = true; }
      else if (h.id && parked.has(h.id) && h.id.unit && h.id.unit.owner === q.cover.u.owner && Math.abs(h.v) < 1 && gap(h, q.px, q.pz) < REACH) q.cover.soon = true;
    }
    if (some) return true;
    for (let i = 0; i < stones.length; i++) if (stones[i].h >= LOWEST) return true;
    return false;
  }

  // ---------- the threat ----------

  const drawn = new Float64Array(8);
  /** Whether the bore clears o toward every man of the enemy squad who may be struck. */
  function boreHitsAny(o, x, z, T, side, r) {
    if (boreHits(o, x, z, T.x, T.z, side, r)) return true;
    for (let i = 0; i < (T.n || 0) && T.n > 1; i++) if (boreHits(o, x, z, T.at[i * 2], T.at[i * 2 + 1], side, r - 0.1)) return true;
    return false;
  }
  /** Where squad q is shooting, in world metres. */
  function threat(q, u, T) {
    const o = u.order;
    let x = NaN, z = NaN;
    T.n = 0;
    if (o && o.type === 'attack' && o.targetId != null && D.Entities && D.Entities.getById) {
      const e = D.Entities.getById(game, o.targetId);
      if (e && e.hp > 0) {
        if (e.tileX !== undefined && e.tileW) (x = (e.tileX + e.tileW / 2) * TILE), (z = (e.tileY + e.tileH / 2) * TILE);
        else if (e.x !== undefined) {
          x = e.x * TILE; z = e.y * TILE;
          // An enemy who has himself stepped aside or into cover is shot at where he is drawn.
          // Rounds go to each of his men in turn, so aim between them and keep the others in mind.
          const I = D.FPIdle, n = I.drawnAt && D.FPWW1 && D.FPWW1.nationOf ? I.drawnAt(e, drawn) : 0;
          T.ex = x; T.ez = z; T.e = e;
          if (n) {
            let ax = 0, az = 0;
            for (let i = 0; i < n; i++) { ax += drawn[i * 2]; az += drawn[i * 2 + 1]; }
            T.n = n; T.at = T.at || [];
            for (let i = 0; i < n; i++) { T.at[i * 2] = x + drawn[i * 2]; T.at[i * 2 + 1] = z + drawn[i * 2 + 1]; }
            x += ax / n; z += az / n;
          } else {
            const c = byUnit.get(e);
            if (c && c.on && c.there) (x = c.x), (z = c.z);
          }
        }
      }
    } else if (o && o.type === 'attack-ground' && o.x !== undefined) (x = o.x * TILE), (z = o.y * TILE);
    // The way the squad faces. Its drawn root may still be swinging round.
    const fx = u.facing !== undefined ? Math.cos(u.facing) : -q.sn, fz = u.facing !== undefined ? Math.sin(u.facing) : -q.c;
    if (x !== x && q.shotAt !== T.shot && game.fx) {
      // Firing without an order: where his last round went.
      T.shot = q.shotAt;
      for (let i = game.fx.length - 1; i >= 0; i--) {
        const f = game.fx[i];
        if (f.type === 'tracer' && f.src === u.id) { x = f.x1 * TILE; z = f.y1 * TILE; break; }
      }
    }
    if (x === x) {
      const dx = x - q.px, dz = z - q.pz, d = hyp(dx, dz);
      if (d > 4 && (dx * fx + dz * fz) / d > 0.7) { T.x = x; T.z = z; T.known = true; return T; }
    }
    // Without a target in hand, keep the one last seen while the squad still faces it.
    if (T.known) {
      const dx = T.x - q.px, dz = T.z - q.pz, d = hyp(dx, dz);
      if (d > 4 && (dx * fx + dz * fz) / d > 0.9) return T;
    }
    T.x = q.px + fx * 25; T.z = q.pz + fz * 25; T.known = true;
    return T;
  }

  // ---------- choosing a spot ----------

  function open(x, z) {
    const map = game && game.map;
    if (map && map.blocked && D.Map && D.Map.isWalkable && !D.Map.isWalkable(map, Math.floor(x / TILE), Math.floor(z / TILE))) return false;
    return true;
  }
  /** Whether a man may stand at (x, z). */
  function free(o, x, z, own) {
    if (o.box && gap(o, x, z) < own) return false;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      // His feet keep the room the hull avoidance asks for; his shoulders may lean in past it.
      if (h.id === o.id) { if (!o.fit && own > 0.4 && gap(h, x, z) < SKIN + 0.05) return false; continue; }
      if (gap(h, x, z) < (Math.abs(h.v) > 0.8 ? 2.2 : o.fit ? 0.8 : 1.0)) return false;
    }
    for (let i = 0; i < stones.length; i++) {
      const S = stones[i];
      if (Math.abs(S.x - x) > S.r + 1 || Math.abs(S.z - z) > S.r + 1) continue;
      if (D.FPDetour.gap(S, x, z) < (S === o.id ? own : 0.5)) return false;
    }
    return open(x, z);
  }
  function walkable(x0, z0, x1, z1, o) {
    for (let i = 0; i < hulls.length; i++) {
      if (o && o.fit && hulls[i].id === o.id) {
        if (crosses(o, x0, z0, x1, z1, Math.min(HUG - 0.1, Math.max(0.15, gap(o, x0, z0) - 0.05)))) return false;
        continue;
      }
      const h = hulls[i], r = Math.min(SKIN, Math.max(0.2, gap(h, x0, z0) - 0.05));
      if (crosses(h, x0, z0, x1, z1, r)) return false;
    }
    for (let i = 0; i < stones.length; i++) {
      const S = stones[i], s = stoneShape(S), r = Math.min(0.3, Math.max(0.05, gap(s, x0, z0) - 0.05));
      if (crosses(s, x0, z0, x1, z1, r)) return false;
    }
    return true;
  }
  const way = { x: 0, z: 0, via: false, len: 0 };
  /** A way from (x0, z0) to (x1, z1), straight or by one bend round o. */
  function path(o, x0, z0, x1, z1) {
    way.via = false; way.len = hyp(x1 - x0, z1 - z0);
    if (walkable(x0, z0, x1, z1, o)) return true;
    let best = 1e9, bx = 0, bz = 0;
    const A = o.l + o.pad + 0.3, B = o.w + o.pad + 0.3;
    for (let i = 0; i < (o.round ? 8 : 4); i++) {
      let a, b;
      if (o.round) { const t = (i / 8) * 6.2832; a = Math.cos(t) * A; b = Math.sin(t) * B; }
      else { a = i & 1 ? A : -A; b = i & 2 ? B : -B; }
      const x = wx(o, a, b), z = wz(o, a, b), len = hyp(x - x0, z - z0) + hyp(x1 - x, z1 - z);
      if (len >= best || len > REACH * (o.fit ? 1.7 : 1.5)) continue;
      if (!free(o, x, z, o.pad - 0.1) || !walkable(x0, z0, x, z, o) || !walkable(x, z, x1, z1, o)) continue;
      best = len; bx = x; bz = z;
    }
    if (best === 1e9) return false;
    way.via = true; way.x = bx; way.z = bz; way.len = best;
    return true;
  }
  const lost = (m) => m.gone || !m.s.holder.visible || !m.s.holder.parent || m.s.holder.parent.parent === null;
  const settled = (f) => (f.cover && f.cover.missed) || (f.fight && f.fight.gnd && f.fight.gnd.u > 0.3);
  const apartOn = () => !!D.FPApart && !!D.FPIdle.hulls && !D.FPIdle.held && D.FPApart.on;
  const lines = () => !!D.FPClearLine && !!D.FPIdle.hulls && !D.FPIdle.held && D.FPClearLine.on;
  let lineOn = false, plain = null;
  const onDead = (x, z, r) => apartOn() && (D.FPApart.dead > 0 && D.FPApart.onDead(x, z, r));
  function crowded(m, x, z, apart = APART) {
    if (onDead(x, z, 0.65)) return true;
    for (const c of taken) {
      if (c.m === m) continue;
      if (Math.abs(c.x - x) < apart && Math.abs(c.z - z) < apart && hyp(c.x - x, c.z - z) < apart) {
        if (squadQ.seen - c.seen > 3000 || lost(c.m) || c.u.hp <= 0) { taken.delete(c); continue; }
        return true;
      }
    }
    if (folk) for (const f of folk) {
      if (f.m === m || Math.abs(f.x - x) > 1.1 || Math.abs(f.z - z) > 1.1) continue;
      if (lost(f.m) || squadQ.seen - f.at > 1500) continue;
      if (f.m.cover && f.m.cover.on) continue; // counted at his spot
      // A man running past will be gone; his own mate, still looking, will find another place.
      if (f.m.s.mps > 1.5) continue;
      if (f.m.ss === m.ss && f.m.i > m.i && !settled(f.m)) continue;
      if (hyp(f.x - x, f.z - z) < Math.min(1.0, apart)) return true;
    }
    return false;
  }
  function pressed(m, x, z) {
    if (onDead(x, z, 0.5)) return true;
    if (folk) for (const f of folk) {
      if (f.m === m || Math.abs(f.x - x) > 0.7 || Math.abs(f.z - z) > 0.7 || lost(f.m) || squadQ.seen - f.at > 1000) continue;
      if (hyp(f.x - x, f.z - z) < 0.7 && !(f.m.s.mps > 0.5)) return true;
    }
    return false;
  }
    /** Whether the rifle of a man at (x, z), leaning out to `side`, fires clear of o. */
  function boreHits(o, x, z, tx, tz, side, r) {
    const dx = tx - x, dz = tz - z, d = hyp(dx, dz) || 1, b = bore(side) * side;
    return crosses(o, x + (dz / d) * b, z - (dx / d) * b, tx, tz, r);
  }
  /** Whether fire from (x, z) toward (tx, tz) is clear of o and of other tall cover. */
  function lineClear(o, x, z, tx, tz, r) {
    const dx = tx - x, dz = tz - z, d = hyp(dx, dz) || 1, L = Math.min(d, 2 * (o.l + o.w) + 3);
    const ex = x + (dx / d) * L, ez = z + (dz / d) * L;
    if (crosses(o, x, z, ex, ez, r)) return false;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (h.id === o.id || !crosses(h, x, z, ex, ez, 0)) continue;
      if (o.fit && h.id && h.id.unit && SHELTER[h.id.unit.type] && Math.abs(h.v) < 1.8) { const f = hullShape(h); if (f.fit && !crosses(f, x, z, ex, ez, 0)) continue; }
      return false;
    }
    for (let i = 0; i < stones.length; i++) if (stones[i] !== o.id && stones[i].h > 0.9 && crosses(stoneShape(stones[i]), x, z, ex, ez, 0)) return false;
    return true;
  }
  /** Whether o lies between a man at (x, z) and the threat, close in front of him. */
  function shields(o, x, z, tx, tz, r) {
    const dx = tx - x, dz = tz - z, d = hyp(dx, dz) || 1;
    return crosses(o, x, z, x + (dx / d) * 4, z + (dz / d) * 4, r);
  }

  /** The stance that puts the rifle over cover of height h. */
  function over(h, k) {
    if (h < 0.62) return k < 0.5 ? 'heel' : 'kneel';
    if (h < 0.82) return 'kneel';
    if (h < 1.05) return 'crouch';
    return 'stand';
  }

  let best = null;
  function offer(m, C, o, x, z, side, T, hx, hz, px, pz, extra = 0) {
    const off = hyp(x - hx, z - hz);
    if (off > (o.fit ? REACH + 1.5 : REACH)) return;
    let cost = extra + off * 0.5 + hyp(x - px, z - pz) * 1.0 + (o.fit ? Math.max(0, gap(o, x, z) - 0.8) * 2 : Math.max(0, gap(o, x, z) - 1) * 1.2) + (o.kind === 'wreck' ? 0 : o.kind === 'hull' ? 0.6 : 0.8 - Math.min(o.h, 1.5) * 0.5);
    // A right-handed man leans out more readily to his right.
    if (side > 0) cost += o.fit ? 1 : 0.5;
    // Squadmates spread over both ends when they can.
    for (const s of m.ss) { const c = s !== m.s && s.idle && s.idle.cover; if (c && c.on && c.side === side && side && (c.o === o || (o.fit && c.o.id === o.id))) cost += o.fit ? 6 : 3.5; }
    if (lineOn ? plain && cost >= plain.cost && (cost >= plain.cost + 4 || (best && cost >= best.cost)) : best && cost >= best.cost) return;
    if (!free(o, x, z, o.pad - 0.12) || crowded(m, x, z)) return;
    const dx = T.x - x, dz = T.z - z, d = hyp(dx, dz) || 1, fx = dx / d, fz = dz / d;
    let tuck = 0;
    if (side && o.fit) {
      const lx = fz * side, lz = -fx * side, b = bore(side);
      if (!lineClear(o, x + lx * b, z + lz * b, T.x, T.z, CLEAR - 0.03) || boreHitsAny(o, x, z, T, side, CLEAR - 0.03)) return;
      if (!shields(o, x, z, T.x, T.z, 0.6)) return;
      // Far enough back that head and shoulders are wholly behind the edge.
      const want = side > 0 ? 0.5 : 0.42;
      const hides = (Q, k) => free(o, x - lx * k, z - lz * k, 0.3) && crosses(Q, x - lx * (k - 0.1), z - lz * (k - 0.1), T.x, T.z, 0.03);
      if (o.low) for (const k of [want, want - 0.1, want + 0.15]) if (hides(o.low, k)) { tuck = k; break; }
      if (!tuck) {
        for (const k of [want, want - 0.1]) if (hides(o, k)) { tuck = k; break; }
        if (o.low) cost += 4; // under an overhanging end, where ducking hides little
      }
      if (!tuck) return;
    } else if (side) {
      // The rifle rides on his right, so leaning out to the left needs a little more room.
      if (!lineClear(o, x, z, T.x, T.z, side > 0 ? 0.14 : 0)) return;
      if (!shields(o, x, z, T.x, T.z, 1.0)) return;
      // How far he can draw back behind the edge. `side` > 0: he leans out to his left.
      const lx = fz * side, lz = -fx * side; // outward
      for (const k of [0.5, 0.4, 0.3]) if (free(o, x - lx * k, z - lz * k, 0.3)) { tuck = k; break; }
      if (!tuck) return;
    } else {
      if (!shields(o, x, z, T.x, T.z, 0)) return;
      const ex = x + fx * 8, ez = z + fz * 8;
      for (let i = 0; i < hulls.length; i++) if (crosses(hulls[i], x, z, ex, ez, 0)) return;
      for (let i = 0; i < stones.length; i++) if (stones[i] !== o.id && stones[i].h > o.h + 0.3 && crosses(stoneShape(stones[i]), x, z, ex, ez, 0)) return;
    }
    const ter = squadQ.ter;
    if (ter && ter.heightAt) {
      const y = ter.heightAt(x, z);
      if (Math.abs(ter.heightAt(x + 0.6, z) - y) > 0.3 || Math.abs(ter.heightAt(x, z + 0.6) - y) > 0.3) return;
    }
    if (menaced(x, z, 1.5, o) || !path(o, px, pz, x, z)) return;
    cost += (way.len - hyp(x - px, z - pz)) * 0.8 + (way.via ? 0.5 : 0);
    let crossed = false;
    if (folk) for (const f of folk) {
      // Rather not barge through another man on the way.
      if (f.m === m || Math.abs(f.x - px) > 7 || Math.abs(f.z - pz) > 7 || lost(f.m) || squadQ.seen - f.at > 1500) continue;
      const ex = x - px, ez = z - pz, t = clamp(((f.x - px) * ex + (f.z - pz) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      if (hyp(px + ex * t - f.x, pz + ez * t - f.z) < 0.6) { cost += 2.5; crossed = true; }
    }
    if (lineOn) {
      if (extra !== 1.5 && (!plain || cost < plain.cost)) plain = { o, x, z, side, tuck, cost, via: way.via, vx: way.x, vz: way.z, fx, fz };
      if (best && cost >= best.cost) return;
      const k = D.FPClearLine.coverCost(m, o, x, z, side);
      const shut = k >= 6;
      if (extra === 1.5 && shut) return;
      if (best && cost + k >= best.cost) return;
      if (plain && plain.x === x && plain.z === z) plain.shut = shut;
      if (crossed || (apartOn() && !D.FPApart.roomFor(m, x, z, x, z, true))) return;
      best = { o, x, z, side, tuck, cost: cost + k, via: way.via, vx: way.x, vz: way.z, fx, fz, shut, base: cost };
      return;
    }
    if (best && cost >= best.cost) return;
    best = { o, x, z, side, tuck, cost, via: way.via, vx: way.x, vz: way.z, fx, fz };
  }

  /** The best spot for man m, or null. */
  function choose(m, C, T, hx, hz, px, pz, again) {
    best = null;
    // Weighed once, on the way in. Later choices keep to the usual rules.
    lineOn = !again && lines() && D.FPClearLine.coverBegin(squadQ, T);
    plain = null;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      let fx = T.x - o.x, fz = T.z - o.z;
      const d = hyp(fx, fz);
      if (d < 8) continue;
      fx /= d; fz /= d;
      // Left of the line of fire, seen from above with +z south.
      const lx = fz, lz = -fx;
      const E = span(o, fx, fz), W = span(o, lx, lz);
      if (o.h >= TALL) {
        for (let s = -1; s <= 1; s += 2) {
          const nx = lx * s, nz = lz * s;
          // The corner that bounds the silhouette as the enemy sees it, and how far back that flank runs.
          let cx = 0, cz = 0, most = -1e9;
          const N = o.P ? Math.min(64, o.P.length / 2) : 16;
          for (let c = 0; c < N; c++) {
            let x, z;
            if (o.P) (x = o.P[c * 2]), (z = o.P[c * 2 + 1]);
            else { const a = Math.cos((c / N) * 6.2832) * o.l, b = Math.sin((c / N) * 6.2832) * o.w; x = wx(o, a, b); z = wz(o, a, b); }
            const ex = x - T.x, ez = z - T.z, deep = -(ex * fx + ez * fz);
            const ang = (ex * nx + ez * nz) / Math.max(1, deep);
            rim[c * 3] = x; rim[c * 3 + 1] = z; rim[c * 3 + 2] = ang;
            if (ang > most) (most = ang), (cx = x), (cz = z);
          }
          let ux = T.x - cx, uz = T.z - cz; const ul = hyp(ux, uz) || 1; ux /= ul; uz /= ul;
          const ox = uz * s, oz = -ux * s;
          let tail = 0;
          for (let c = 0; c < N; c++) {
            const ex = rim[c * 3] - cx, ez = rim[c * 3 + 1] - cz;
            if (-(ex * ox + ez * oz) < 0.9) tail = Math.max(tail, -(ex * ux + ez * uz));
          }
          if (o.fit) {
            // Back along the edge of the silhouette to the first place clear of the plates.
            const lat = inset(s), room = HUG + 0.03;
            let back = 0.3, found = false;
            for (let j = 0; j < 48 && back < 2 * E + 2.5; j++) {
              const x = cx - ux * back + ox * lat, z = cz - uz * back + oz * lat;
              const g = Math.min(gap(o, x, z), gap(o, x - ox * 0.45, z - oz * 0.45) + 0.14);
              if (g >= room) { found = true; break; }
              back += Math.max(0.1, (room + 0.02 - g) * 0.9);
            }
            if (!found) continue;
            for (let k = 0; k < 3; k++) {
              const b = back + [0, 0.6, 1.4][k];
              let l = lat;
              const x = cx - ux * b, z = cz - uz * b;
              for (let j = 0; j < 10 && boreHitsAny(o, x + ox * l, z + oz * l, T, s, CLEAR); j++) l += 0.04;
              offer(m, C, o, x + ox * l, z + oz * l, s, T, hx, hz, px, pz, [0, 1, 3][k]);
              if (lineOn && k === 0 && !D.FPClearLine.coverClear(m, o, x + ox * l, z + oz * l, s, true)) offer(m, C, o, x + ox * (l + 0.35), z + oz * (l + 0.35), s, T, hx, hz, px, pz, 1.5);
            }
            continue;
          }
          // The rifle rides on his right, so leaning out to the left takes a little more room.
          const out = s > 0 ? 0.22 : 0.08;
          // Just behind the rear of that flank, or alongside it.
          for (let k = 0; k < 6; k++) {
            const back = k < 3 ? tail + BACKS[k] : k === 3 ? tail * 0.5 : k === 4 ? tail - 1.6 : 0.6;
            if (k >= 3 && (back < 0.4 || tail < 1.5)) continue;
            let lat = out;
            const x = cx - ux * back, z = cz - uz * back;
            for (let j = 0; j < 10; j++) { const X = x + ox * lat, Z = z + oz * lat, g = o.box ? Math.min(gap(o, X, Z), gap(o.box, X, Z)) : gap(o, X, Z); if (g >= o.pad - 0.04) break; lat += Math.max(0.06, o.pad - g); }
            for (let j = 0; j < 6 && crosses(o, x + ox * lat, z + oz * lat, T.x, T.z, s > 0 ? 0.16 : 0.02); j++) lat += 0.06;
            if (lat > out + 0.9) continue;
            offer(m, C, o, x + ox * lat, z + oz * lat, s, T, hx, hz, px, pz, k === 5 ? 1.2 : k >= 3 ? 0.2 : k * 0.6);
            if (lineOn && k === 0 && !D.FPClearLine.coverClear(m, o, x + ox * lat, z + oz * lat, s, true)) offer(m, C, o, x + ox * (lat + 0.6), z + oz * (lat + 0.6), s, T, hx, hz, px, pz, 1.5);
          }
        }
      } else {
        const n = W > 1.6 ? 2 : W > 0.9 ? 1 : 0;
        for (let k = -n; k <= n; k++) {
          const lat = n ? (k / n) * (W - 0.6) : 0;
          // Walk in from behind until just off the stone.
          let t = -E - o.pad - 0.4;
          for (let j = 0; j < 12; j++) {
            const g = gap(o, o.x + fx * t + lx * lat, o.z + fz * t + lz * lat);
            if (g < o.pad + 0.03) break;
            t += Math.max(0.05, (g - o.pad) * 0.8);
          }
          offer(m, C, o, o.x + fx * t + lx * lat, o.z + fz * t + lz * lat, 0, T, hx, hz, px, pz);
        }
      }
    }
    if (lineOn) {
      // No clear cover close by: he takes the cover he would have taken anyway.
      if (plain && plain.shut === undefined) plain.shut = D.FPClearLine.coverCost(m, plain.o, plain.x, plain.z, plain.side) >= 6;
      if (!best || !plain || !plain.shut || best.shut || best.base - plain.cost > 4) best = plain;
      else D.FPClearLine.stats.cover++;
    }
    lineOn = false; plain = null;
    return best;
  }

  /** Blocked in cover: one short step out, or stay where he is. */
  function openLine(m, C, q, T, g, hx, hz) {
    const L = D.FPClearLine, s = C.side, o = C.o;
    if (!L.coverBegin(q, T) || L.coverClear(m, o, C.x, C.z, s, false)) return;
    const dx = T.x - g.x, dz = T.z - g.z, d = hyp(dx, dz) || 1, fx = dx / d, fz = dz / d, lx = fz, lz = -fx;
    for (const k of [0.35, 0.6, 0.9, 1.1]) for (let j = 0; j < (s ? 1 : 2); j++) {
      const a = k * (s || (j ? -1 : 1));
      const x = g.x + lx * a, z = g.z + lz * a;
      if (hyp(x - hx, z - hz) > REACH + 1.5 || !L.coverClear(m, o, x, z, s, false) || !free(o, x, z, o.pad - 0.12) || crowded(m, x, z, 1.0) || menaced(x, z, 1.5, o)) continue;
      if (s ? boreHitsAny(o, x, z, T, s, CLEAR) || !shields(o, x, z, T.x, T.z, 1.6) : !shields(o, x, z, T.x, T.z, 0.15)) continue;
      if (s && o.fit && !shields(o, x, z, T.x, T.z, 1.0)) continue;
      if (!walkable(g.x, g.z, x, z, o) || onDead((x + g.x) / 2, (z + g.z) / 2, 0.5) || !L.coverRoom(m, g.x, g.z, x, z)) continue;
      if (s && !free(o, x - lx * s * C.tuck, z - lz * s * C.tuck, 0.26)) continue;
      C.x = x; C.z = z; C.fx = fx; C.fz = fz; C.shift = true; C.drift = 0; C.bad = 0; C.shut = false; C.out = k;
      L.stats.coverSteps++;
      return;
    }
  }

  // ---------- one man ----------

  function of(m) {
    if (m.cover) return m.cover;
    const h = (k) => { const v = Math.sin(m.ph * 5.31 + k * 19.19) * 43758.5453; return v - Math.floor(v); };
    return (m.cover = {
      m, on: false, there: false, back: false, o: null, x: 0, z: 0, side: 0, tuck: 0, via: false, vx: 0, vz: 0, fx: 0, fz: 0,
      top: 0, wait: 0, look: 0, held: 0, bad: 0, cool: 0, seen: 0, stance: null, ax: 0, az: -20,
      // Pose: how far he leans out, how far he has ducked, and the feet following.
      k: 0, ps: 0, pt: 0, shift: false, sv: 0, drift: 0, duck: 0, duckFor: 0, duckIn: 0, calm: 0, shot: 9, rounds: 1 + Math.floor(h(2) * 2),
      lag: 0.1 + h(3) * 0.5 + m.i * 0.4, pace: 4.6 + h(4) * 0.9, taste: h(5), nerve: h(6), picks: 0, stuck: 0,
    });
  }

  function take(m, C, B, fresh) {
    const again = C.on;
    if (!again) C.k = 0;
    C.shift = false; C.drift = 0; C.sv = 0; C.oid = null; C.out = 0;
    C.ps = B.side; C.pt = B.tuck;
    Object.assign(C, { on: true, there: false, back: false, o: B.o, x: B.x, z: B.z, side: B.side, tuck: B.tuck, via: B.via, vx: B.vx, vz: B.vz, fx: B.fx, fz: B.fz, held: 0, bad: 0, stuck: 0, balk: 0, duckFor: 0, duckIn: 0, calm: 0 });
    C.wait = fresh ? 0 : again ? 0.1 + C.lag * 0.4 : (B.o.fit ? 0.1 + C.lag * 0.6 : 0.15 + C.lag) + rr(0, B.o.fit ? 0.15 : 0.3);
    C.top = 0;
    C.picks++;
    if (again) stats.changes++; else stats.picks++;
    // Stance to suit the cover, unlike his mate's where the cover allows.
    let theirs = null;
    for (const s of m.ss) { const c = s !== m.s && s.idle && s.idle.cover; if (c && c.on) theirs = c.stance; }
    if (B.side) {
      // Kneeling, a right-handed man can hardly bring the rifle out to his left.
      const L = B.o.fit && B.side > 0 ? (m.s.heavy ? ['crouch'] : ['crouch', 'crouch', 'stand']) : m.s.heavy ? ['kneel', 'crouch', 'kneel'] : ['crouch', 'kneel', 'crouch', 'stand', 'kneel'];
      let i = Math.floor(C.taste * L.length);
      if (L[i] === theirs) i = (i + 1) % L.length;
      if (L[i] === theirs) i = (i + 1) % L.length;
      C.stance = L[i];
    } else C.stance = over(B.o.h, theirs === 'kneel' ? 0 : theirs === 'heel' ? 1 : C.taste);
    taken.add(C);
  }

  function drop(C, cool) {
    if (!C.on) return;
    C.on = C.there = false; C.via = false; C.shift = false; C.sv = 0; C.cool = cool; C.duckFor = C.duckIn = 0;
    taken.delete(C);
    stats.left++;
  }

  /** A live hull too near, or bearing down on (x, z). `o` is the cover he holds or makes for. */
  function menaced(x, z, r, o) {
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i], v = Math.abs(h.v);
      if (o && h.id === o.id) {
        // The hull that shelters him may rock or creep a little where it stands.
        if (o.kind !== 'hull') continue;
        const moved = hyp(h.x - o.x, h.z - o.z);
        if (v < 1.8 || (o.fit && v < 4 && moved < 0.6)) {
          if (o.fit ? moved > 0.05 && gap(o, x - (h.x - o.x), z - (h.z - o.z)) < 0.25 : v < 1.8 && gap(h, x, z) < SKIN * 0.7) return true;
          continue;
        }
      }
      const g = gap(h, x, z);
      if (v < 1.8) { if (g < SKIN * (o ? 0.7 : 0.9)) return true; continue; }
      if (g < r) return true;
      const dir = h.v < 0 ? -1 : 1, a = along(h, x, z) * dir, b = Math.abs(across(h, x, z));
      if (a > -h.l && a < h.l + 1.5 + Math.min(v, 10) * 0.6 && b < h.w + 1.1) return true;
    }
    return false;
  }

  function place(m, q, g) {
    const X = g.x - q.px, Z = g.z - q.pz;
    m.x = m.tx = X * q.c - Z * q.sn; m.z = m.tz = X * q.sn + Z * q.c;
    m.sp = 0;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
    if (m.ss[0].at) m.ss[0].at.x = null;
  }

  /** Walk man m toward (tx, tz). True once there. */
  function walk(m, q, g, C, tx, tz, dt, top) {
    const gx = C.via ? C.vx : tx, gz = C.via ? C.vz : tz;
    const dx = gx - g.x, dz = gz - g.z, d = hyp(dx, dz);
    if (C.via && d < 0.35) { C.via = false; return walk(m, q, g, C, tx, tz, dt, top); }
    if (dt <= 0) return d < 0.06;
    const left = C.via ? d + hyp(tx - gx, tz - gz) : d;
    const yaw = Math.atan2(-(dx * q.c - dz * q.sn), -(dx * q.sn + dz * q.c));
    const miss = Math.abs(wrap(yaw - m.yaw));
    let v = Math.min(top, left * 3.2 + 0.7);
    // Turn toward the way before setting off.
    const about = !!D.FPAbout && D.FPAbout.live();
    if (!about && g.sp < 1.5 && left > 0.3) v *= 1 - 0.85 * ease((miss - 0.5) / 1.0);
    let ux = d > 1e-6 ? dx / d : 0, uz = d > 1e-6 ? dz / d : 0;
    const apart = apartOn() && dt > 0;
    if (apart) {
      const P = D.FPApart.steer(m, g.x, g.z, ux * v, uz * v, left, dt, walkable, C.o), l = hyp(P.x, P.z);
      if (l > 0.5) { ux = P.x / l; uz = P.z / l; v = Math.min(v, l); }
    } else if (folk && left > 1) {
      // Bear aside from a man standing in the way.
      let push = 0;
      for (const f of folk) {
        const ox = f.x - g.x, oz = f.z - g.z;
        if (ox > 1.6 || ox < -1.6 || oz > 1.6 || oz < -1.6 || f.m === m || lost(f.m) || q.seen - f.at > 1000) continue;
        const ahead = ox * ux + oz * uz, lat = oz * ux - ox * uz;
        if (ahead < 0 || ahead > 1.6 || Math.abs(lat) > 0.8) continue;
        push -= (lat < 0 ? -1 : 1) * (0.8 - Math.abs(lat)) * (1.6 - ahead);
      }
      if (push) {
        push = clamp(push, -0.7, 0.7);
        const nx = ux - uz * push, nz = uz + ux * push, l = hyp(nx, nz);
        let ok = true;
        for (let i = 0; i < hulls.length; i++) {
          const o = C.o, X = g.x + (nx / l) * 0.6, Z = g.z + (nz / l) * 0.6;
          if (o && o.fit && hulls[i].id === o.id ? gap(o, X, Z) < HUG : gap(hulls[i], X, Z) < SKIN + 0.05) { ok = false; break; }
        }
        if (ok && stones.length && D.FPDetour.blocked(stones, g.x + (nx / l) * 0.6, g.z + (nz / l) * 0.6, 0.3)) ok = false;
        if (ok) (ux = nx / l), (uz = nz / l);
      }
    }
    if (about) v = D.FPAbout.coverPace(m, q, g, C, v, left, ux, uz, dt);
    let ax = ux * v - g.vx, az = uz * v - g.vz;
    const a = hyp(ax, az), lim = (left < 1 || (about && ax * g.vx + az * g.vz < 0) || (apart && Math.abs(m.apart.lat) > 0.8) ? 22 : 14) * dt;
    if (a > lim) (ax *= lim / a), (az *= lim / a);
    g.vx += ax; g.vz += az;
    let sx = g.vx * dt, sz = g.vz * dt;
    const done = !C.via && (hyp(sx, sz) >= d || d < 0.03);
    if (done) { sx = dx; sz = dz; }
    g.x += sx; g.z += sz;
    if (apart && !done && left > 0.6) { const P = D.FPApart.part(m, g.x, g.z, dt, walkable, C.o, g); g.x += P.x; g.z += P.z; }
    g.tx = tx; g.tz = tz;
    if (about) g.yaw = d > 0.05 ? D.FPAbout.coverFace(m, q, g, C, ux, uz, left) : g.yaw;
    else if (d > 0.25 || !g.go) g.yaw = d > 0.05 ? yaw : g.yaw;
    // Over the last strides to cover he comes round to face the enemy.
    if (!about && C.on && !C.via && C.o.fit && d < 1.1) g.yaw = Math.atan2(-(C.ax - m.x), -(C.az - m.z));
    const kf = 1 - Math.exp(-dt * 16);
    g.fx += (g.vx - g.fx) * kf; g.fz += (g.vz - g.fz) * kf;
    g.sp = Math.max(hyp(g.fx, g.fz), 0.7);
    g.go = true; g.pivot = false;
    if (done) { g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.go = false; }
    place(m, q, g);
    return done;
  }

  function hold(m, q, g) {
    g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.go = false; g.pivot = false;
    g.tx = g.x; g.tz = g.z;
    const X = g.x - q.px, Z = g.z - q.pz, x = X * q.c - Z * q.sn, z = X * q.sn + Z * q.c;
    if (Math.abs(x - m.x) + Math.abs(z - m.z) > 1e-5) place(m, q, g);
    else { m.tx = m.x; m.tz = m.z; m.sp = 0; }
  }

  function begin(m, q, g, x, z) {
    if (!g.on) { g.on = true; g.far = 0; g.cut = false; g.hull = g.turnHull = g.faceHull = null; g.side = 0; g.x = x; g.z = z; g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.go = false; g.yaw = m.yaw; g.tx = x; g.tz = z; }
    g.rock = false; g.pivot = false; g.cut = false; g.far = 0;
  }

  /** Hand the man back to the avoidance in idle.js. */
  function release(C, g, cool) {
    // Close in against the plates, inside the room hull avoidance keeps: ease out of it.
    if (g && C.o && C.o.fit && (C.on || C.back)) g.snug = 1.2;
    if (g && C.shift) g.vx = g.vz = 0;
    drop(C, cool);
    C.back = false; C.via = false;
    if (g) { g.rock = false; g.turnHull = null; }
  }

  /** Whether the spot still serves against the threat where it is now. */
  function serves(C, T) {
    const dx = T.x - C.x, dz = T.z - C.z, d = hyp(dx, dz) || 1, fx = dx / d, fz = dz / d;
    const turn = fx * C.fx + fz * C.fz;
    if (C.side && C.o.fit) {
      C.shut = boreHits(C.o, C.x, C.z, T.x, T.z, C.side, -0.15);
      if (turn < 0.6) return false;
      return !boreHits(C.o, C.x, C.z, T.x, T.z, C.side, -0.08) && shields(C.o, C.x, C.z, T.x, T.z, 1.0);
    }
    C.shut = !!C.side && crosses(C.o, C.x, C.z, T.x, T.z, -0.25);
    if (turn < 0.6) return false;
    // He keeps a spot while he can still fire from it and it still shelters him somewhat.
    if (C.side) return !crosses(C.o, C.x, C.z, T.x, T.z, C.side > 0 ? 0 : -0.14) && (turn > 0.9 || shields(C.o, C.x, C.z, T.x, T.z, 1.6));
    return shields(C.o, C.x, C.z, T.x, T.z, 0.15);
  }

  const turnOf = (C, T) => { const dx = T.x - C.x, dz = T.z - C.z, d = hyp(dx, dz) || 1; return (dx * C.fx + dz * C.fz) / d; };

  /**
   * The target or the hull has shifted a little. Find, across the line of fire, where the
   * edge now lies, and have him sidestep to it. True when he is on his way.
   */
  function follow(m, C, T, g) {
    let o = C.o;
    if (o.kind === 'hull') for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (h.id === o.id) { if (hyp(h.x - o.x, h.z - o.z) > 0.13 || o.c * h.c + o.n * h.n < 0.9993) o = hullShape(h); break; }
    }
    // Judge the spot against the hull as it stands now, but reckon how far it has gone from where it stood.
    if (o !== C.o) { if (C.ox === undefined || C.oid !== o.id) { C.ox = C.o.x; C.oz = C.o.z; C.oid = o.id; } C.o = o; }
    const dx = T.x - g.x, dz = T.z - g.z, d = hyp(dx, dz) || 1, fx = dx / d, fz = dz / d, s = C.side;
    if (fx * C.fx + fz * C.fz < 0.7) return false;
    const lx = fz * s, lz = -fx * s;
    // How far out (+) or in (-) he must go for the rifle just to clear.
    let a = 0;
    const shut = boreHitsAny(o, g.x, g.z, T, s, 0.03);
    if (shut) { while (a < 1.5 && boreHitsAny(o, g.x + lx * a, g.z + lz * a, T, s, CLEAR + 0.02)) a += 0.1; }
    else { while (a > -1.5 && !boreHitsAny(o, g.x + lx * (a - 0.1), g.z + lz * (a - 0.1), T, s, CLEAR + 0.02)) a -= 0.1; }
    const near = gap(o, g.x, g.z);
    if (!shut && near > 0.34 && (a > -0.25 || (C.out > 0 && lines()))) { C.o = o; C.drift = 0; return false; }
    C.drift += 0.3;
    if (C.drift < (shut || near <= 0.34 ? 0.3 : 0.6 + C.lag * 0.5) || Math.abs(a) >= 1.45) return false;
    // Drawing in can wait until the round about to leave has gone.
    if (!shut && !m.i && squadQ.due > 0 && squadQ.due < 0.7) return false;
    // Keep clear of the plates, stepping back from them if need be.
    for (const back of [0, 0.25, 0.5]) {
      const x = g.x + lx * a - fx * back, z = g.z + lz * a - fz * back;
      if (boreHitsAny(o, x, z, T, s, 0.03) || !free(o, x, z, HUG - 0.05) || !free(o, x - lx * C.tuck, z - lz * C.tuck, 0.26)) continue;
      if (!shields(o, x, z, T.x, T.z, 0.65) || crowded(m, x, z, 1.0) || menaced(x, z, 1.5, o)) return false;
      if (crosses(o, g.x, g.z, x, z, Math.min(0.3, near - 0.05))) continue;
      C.o = o; C.x = x; C.z = z; C.fx = fx; C.fz = fz; C.shift = true; C.drift = 0; C.bad = 0; C.shut = false;
      stats.shifts++;
      return true;
    }
    return false;
  }
  /** Sidestep to the spot, still facing the enemy. */
  function sidestep(m, q, g, C, dt) {
    const dx = C.x - g.x, dz = C.z - g.z, d = hyp(dx, dz);
    C.sv = toward(C.sv, Math.min(C.out > 0 ? 0.95 : 1.4, 0.3 + d * 3), dt * 5);
    const st = C.sv * dt;
    if (st >= d || d < 0.01) { g.x = C.x; g.z = C.z; C.shift = false; C.sv = 0; g.vx = g.vz = 0; }
    else {
      g.x += (dx / d) * st; g.z += (dz / d) * st;
      // Carried on between the sparser updates of a squad seen from afar.
      const v = Math.min(C.sv, (d - st) / 0.25);
      g.vx = (dx / d) * v; g.vz = (dz / d) * v;
    }
    g.tx = g.x; g.tz = g.z;
    place(m, q, g);
  }

  // ---------- per squad and per man, from js/fp/idle.js ----------

  /** Once per squad update, after hulls and stones have been gathered. */
  function squad(ss, q, u, g, H, L, F, dt, fresh, dodger, dist) {
    hulls = H; stones = L; folk = F; game = g; squadQ = q;
    api.dodger = dodger;
    let S = q.cover;
    if (!api.on || !D.FPIdle.hulls) { if (S) S.live = false; return; }
    const want = !!q.fight && q.dist < 60;
    if (!S) {
      if (!want) return;
      S = q.cover = { live: false, still: 0, gone: 0, scan: 0, some: false, T: { x: 0, z: 0, known: false }, gathered: false, watched: false, u };
    }
    S.gathered = false; S.u = u;
    // Jostling in a crowd does not count as moving off; only ground actually covered does.
    if (S.sx === undefined || hyp(q.px - S.sx, q.pz - S.sz) > 2) { S.ran = S.sx !== undefined; S.sx = q.px; S.sz = q.pz; S.still = 0; }
    else S.still += dt;
    S.gone = q.fight ? 0 : S.gone + dt;
    // Only a squad first seen from afar appears already in cover.
    S.snap = fresh && dist > 60;
    if (fresh) { S.scan = 0; S.T.known = false; if (S.snap) S.still = 1; }
    S.calm = want && S.still > 0.6 && !(u.order && u.order.type === 'move');
    if (want && (S.scan -= dt) <= 0) { S.scan = 0.4 + rnd() * 0.3; S.some = any(q); }
    S.live = want && S.some;
    if (S.live || S.busy) threat(q, u, S.T);
    S.busy = false;
  }

  /**
   * Move man m to or from cover. True while this module holds him; false leaves him to
   * the usual avoidance.
   */
  function move(m, q, dt) {
    const S = q.cover;
    if (!S) return false;
    if (shelter(m, q, S, dt)) { m.plant = null; return true; }
    return plant(m, q, S, dt);
  }

  /**
   * A man fighting in the open keeps his ground while his squad is jostled about him.
   * A real move, a hull or the end of the fight hands him back.
   */
  function plant(m, q, S, dt) {
    if (!api.on || !api.steady || !D.FPIdle.hulls) { m.plant = null; return false; }
    const g0 = m.dodge && m.dodge.on ? m.dodge : null;
    const hx = q.px + m.homeX * q.c + m.homeZ * q.sn, hz = q.pz - m.homeX * q.sn + m.homeZ * q.c;
    let P = m.plant;
    if (P) {
      const ordered = q.order && q.order.type === 'move';
      if (!g0 || g0.rock || ordered || S.gone > 1.5 || hyp(hx - P.x, hz - P.z) > LEASH || (hulls.length && menaced(g0.x, g0.z, 1.5)) || (apartOn() && D.FPApart.crowded(m, g0.x, g0.z))) { m.plant = null; return false; }
      if (m.cl && m.cl.go && lines() && D.FPClearLine.step(m, q, g0, dt)) { g0.fx = g0.fz = g0.sp = 0; g0.go = g0.pivot = false; place(m, q, g0); return true; }
      if (m.cl && m.cl.go && !lines()) { m.cl.go = false; P.x = g0.x; P.z = g0.z; }
      hold(m, q, g0);
      return true;
    }
    if (!S.calm || m.hold || m.low > 0.05) return false;
    const F = m.fight;
    if (!F || !F.on || F.w < 0.5 || (g0 && g0.go)) return false;
    const x = q.px + m.x * q.c + m.z * q.sn - q.dx, z = q.pz - m.x * q.sn + m.z * q.c - q.dz;
    if (hulls.length && menaced(x, z, 2)) return false;
    if (apartOn() && D.FPApart.crowded(m, x, z)) return false;
    m.plant = { x, z };
    const g = api.dodger(m);
    begin(m, q, g, x, z);
    hold(m, q, g);
    return true;
  }

  function shelter(m, q, S, dt) {
    const fresh = S.snap;
    let C = m.cover;
    if (!C || (!C.on && !C.back)) {
      if (C && C.cool > 0) C.cool -= dt;
      if (C && C.k > 0) C.k = toward(C.k, 0, dt / 0.3);
      if (!S.live || (C && C.cool > 0)) return false;
      C = of(m);
      if (!fresh && (C.look -= dt) > 0) return false;
      if (S.still < (S.ran ? 0.4 : q.moving ? 0.5 : 0.2) || (q.order && q.order.type === 'move' && q.moving)) { C.look = 0; return false; }
      C.look = rr(0.8, 1.4);
      const F = m.fight, G = F && F.gnd;
      // A man already flat on the ground stays there; one pinned for inspection too.
      if (m.hold || m.low > 0.05 || (F && F.pin) || (G && G.pin)) return false;
      let rise = false;
      if (G && (G.u > 0.3 || (G.dive && G.u > 0))) {
        if (!G.want) { C.look = 0.3; return false; }
        // Lying in the open by choice, he gets up for hard cover close by once the worst has passed.
        if (!G.keep || G.u < 1 || G.hug > 0 || (q.heat || 0) > 4 || C.rose) return false;
        rise = true;
      }
      if (m.dodge && m.dodge.on && m.dodge.go && m.dodge.sp > 2.5) { C.look = 0.2; return false; }
      const hx = q.px + m.homeX * q.c + m.homeZ * q.sn, hz = q.pz - m.homeX * q.sn + m.homeZ * q.c;
      const px = q.px + m.x * q.c + m.z * q.sn, pz = q.pz - m.x * q.sn + m.z * q.c;
      if (menaced(px, pz, 1.8)) { C.missed = true; return false; }
      if (!S.gathered) { gather(q); S.gathered = true; }
      if (!near.length) { C.missed = true; return false; }
      const B = choose(m, C, S.T, hx, hz, px, pz, rise);
      C.missed = !B;
      if (!B) { if (rise) C.look = 3; return false; }
      if (rise) {
        if (!B.o.fit || hyp(B.x - px, B.z - pz) > 8) { C.look = 3; return false; }
        C.rose = true; G.want = G.keep = false; G.cool = 8; C.look = 0.3;
        return false;
      }
      take(m, C, B, fresh);
      C.seen = q.seen; C.hx = hx; C.hz = hz; C.u = S.u; C.pressed = 0;
      if (!byUnit.has(S.u) || !byUnit.get(S.u).on) byUnit.set(S.u, C);
      // The man whose muzzle flashes sets off just after a shot, so as to be there for the next.
      if (!fresh && !m.i && B.o.fit) { if (q.due > 0.2 && q.due < 1.1 && q.due < C.wait + 1.0 + hyp(B.x - px, B.z - pz) / C.pace) C.wait = Math.max(C.wait, q.due + 0.15); }
      else if (!fresh && !m.i && q.due > 0.3 && q.due < 0.8 && q.due < C.wait + 0.5 + hyp(B.x - px, B.z - pz) / C.pace) C.wait = Math.max(C.wait, q.due + 0.2);
      if (!S.watched && m.s.holder.parent) { S.watched = true; m.s.holder.parent.addEventListener('removed', () => forget(q, m.ss)); }
      const g = api.dodger(m);
      begin(m, q, g, px, pz);
      if (G) { G.want = G.keep = G.turn = false; }
      if (fresh) { g.x = C.x; g.z = C.z; C.via = false; C.there = true; place(m, q, g); C.k = 1; }
    }
    const g = api.dodger(m);
    if (!g.on) { release(C, g, 1); return false; }
    S.busy = true;
    C.seen = q.seen;
    const hx = q.px + m.homeX * q.c + m.homeZ * q.sn, hz = q.pz - m.homeX * q.sn + m.homeZ * q.c;

    // Hulls come first.
    if (!api.on || !D.FPIdle.hulls) { release(C, g, 0); return false; }
    if (hulls.length && menaced(g.x, g.z, 1.5, C.o)) { stats.yielded++; release(C, g, 1.5); return false; }
    if (hulls.length && C.on && !C.there && menaced(C.x, C.z, 1.5, C.o)) {
      // Traffic past the spot he makes for: wait a moment for it to clear, then look elsewhere.
      C.balk = (C.balk || 0) + dt;
      if (!g.go && C.balk < 1.2) { C.k = toward(C.k, 0, dt / 0.3); hold(m, q, g); return true; }
      C.balk = 0;
      if (!S.gathered) { gather(q); S.gathered = true; }
      const B = choose(m, C, S.T, hx, hz, g.x, g.z, true);
      if (!B || menaced(B.x, B.z, 1.5, B.o)) { stats.yielded++; release(C, g, 1.5); return false; }
      const ps = C.ps, pt = C.pt; take(m, C, B, false); C.ps = ps; C.pt = pt; C.hx = hx; C.hz = hz;
    } else if (C.balk) C.balk = Math.max(0, C.balk - dt);
    // Ordered on: fall back in by the usual way round whatever stands between.
    const drift = hyp(hx - C.hx, hz - C.hz);
    // Shuffling about in a fight leaves him where he is; a real move takes him along.
    const ordered = q.order && q.order.type === 'move';
    if (drift > 5.5 || (q.moving && (((C.back || ordered) && drift > 0.5) || (!q.fight && drift > 1.5)))) {
      release(C, g, 0.8 + C.lag);
      return false;
    }

    if (C.on) {
      C.held += dt;
      const T = S.T;
      if (!stands(C.o) || (C.oid && C.oid === C.o.id && hyp(C.o.src.x - C.ox, C.o.src.z - C.oz) > 1.5)) leave(m, C, g, hx, hz, 1);
      else if (S.gone > 2.5 + C.lag * 2) leave(m, C, g, hx, hz, 0.5);
      else if (hyp(C.x - hx, C.z - hz) > REACH + (C.o.fit ? 4 : 2.5)) { release(C, g, 1.5); return false; }
      else if ((C.look -= dt) <= 0) {
        C.look = 0.3;
        // Someone else has come to stand on his spot.
        C.pressed = C.there && pressed(m, g.x, g.z) ? C.pressed + 0.3 : 0;
        const laidOn = onDead(C.x, C.z, 0.5) || (C.there && onDead(g.x, g.z, 0.45));
        if (laidOn) C.pressed = Math.max(C.pressed, 1.3 + C.lag);
        // The threat must have swung, and stayed swung, before he gives the spot up.
        const fitted = C.o.fit && C.side && C.there;
        if (q.fight && C.there && !C.shift && !laidOn && !(C.out > 0) && m.cl && m.cl.shut && lines() && D.FPClearLine.coverLook(m, q)) openLine(m, C, q, T, g, hx, hz);
        if (fitted && C.there && q.fight && !C.shift && !laidOn) follow(m, C, T, g);
        C.bad = C.shift || serves(C, T) ? Math.max(0, C.bad - 0.6) : C.bad + (C.shut ? (fitted ? 1.0 : 0.9) : fitted ? 0.4 : 0.3);
        if ((laidOn && !C.shift) || q.fight && !C.shift && ((C.bad > 1.2 + C.lag * 0.6 && C.held > (C.shut ? (fitted ? 0.8 : 1.5) : fitted ? 2 : 3)) || C.pressed > 1.2 + C.lag)) {
          const shoved = C.pressed > 1.2 + C.lag;
          C.pressed = 0;
          if (!S.gathered) { gather(q); S.gathered = true; }
          const B = choose(m, C, T, hx, hz, g.x, g.z, true);
          if (B && hyp(B.x - C.x, B.z - C.z) > 0.4) { const ps = C.ps, pt = C.pt; take(m, C, B, false); C.ps = ps; C.pt = pt; C.hx = hx; C.hz = hz; }
          else if (laidOn) leave(m, C, g, hx, hz, 1.5);
          else if (B && B.side === C.side) { C.fx = B.fx; C.fz = B.fz; C.bad = 0; }
          // With nowhere better and the bore still clear, he holds on a while longer.
          else if (fitted && !C.shut && !shoved && C.bad < 6 && turnOf(C, T) > 0.75) C.look = 0.6;
          else leave(m, C, g, hx, hz, (fitted ? 1.5 : 3) + C.lag * 2);
        }
      }
      // Where he aims, in the squad's frame.
      const X = T.x - q.px, Z = T.z - q.pz;
      C.ax = X * q.c - Z * q.sn; C.az = X * q.sn + Z * q.c;
    }

    if (C.on) {
      if (C.there) {
        if (C.shift) sidestep(m, q, g, C, dt); else hold(m, q, g);
        if (C.ps !== C.side || C.pt !== C.tuck) { C.k = toward(C.k, 0, dt / 0.3); if (C.k <= 0) (C.ps = C.side), (C.pt = C.tuck); }
        else C.k = toward(C.k, 1, dt / (C.o.fit ? 0.3 : 0.5));
        return true;
      }
      C.k = toward(C.k, 0, dt / 0.3);
      const d = hyp(C.x - g.x, C.z - g.z);
      if (d < (C.o.fit ? 0.08 : 0.3) && !C.via && !g.go) { C.there = true; hold(m, q, g); return true; }
      if (C.wait > 0) {
        C.wait -= dt;
        // Get up off the knee first.
        if (C.wait <= 0 && m.fight && m.fight.w > 0 && m.fight.down > 0.3 && C.held < C.lag + 1.2 && m.fight.rise < 0.6) C.wait = 0.01;
        hold(m, q, g);
        return true;
      }
      C.stuck += dt;
      if (C.stuck > 5) { release(C, g, 4); return false; }
      if (!C.top) C.top = d < 1.4 && !C.via ? 1.9 : C.pace;
      if (walk(m, q, g, C, C.x, C.z, dt, C.top)) { C.there = true; C.top = 0; }
      return true;
    }
    if (C.back) {
      C.k = toward(C.k, 0, dt / 0.3);
      if (C.wait > 0) { C.wait -= dt; hold(m, q, g); return true; }
      C.stuck += dt;
      if (C.stuck > 5) { release(C, g, C.cool); return false; }
      if (apartOn() && hyp(hx - g.x, hz - g.z) < 1.2 && D.FPApart.crowded(m, hx, hz)) { release(C, g, C.cool); return false; }
      if (walk(m, q, g, C, hx, hz, dt, C.pace * 0.85)) {
        C.back = false;
        g.on = g.rock = g.go = false; g.snug = 0;
        m.x = m.tx = m.homeX; m.z = m.tz = m.homeZ; m.sp = 0;
        m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
        if (m.ss[0].at) m.ss[0].at.x = null;
        return false;
      }
      return true;
    }
    return false;
  }

  /** Give the spot up while the squad stays put: walk back to his place. */
  function leave(m, C, g, hx, hz, cool) {
    const o = C.o;
    if (o.fit) g.snug = 1.2;
    if (C.shift) g.vx = g.vz = 0;
    drop(C, cool);
    let shut = stones.length > 0 && D.FPDetour.blocked(stones, hx, hz, 0.45);
    for (let i = 0; i < hulls.length; i++) if (gap(hulls[i], hx, hz) < SKIN + 0.15) shut = true;
    if (shut || onDead(hx, hz, 0.65) || !path(o, g.x, g.z, hx, hz)) { release(C, g, cool); return; }
    C.back = true; C.via = way.via; C.vx = way.x; C.vz = way.z; C.stuck = 0; C.wait = 0.15 + C.lag * 0.4;
  }

  // ---------- how he holds himself there ----------

  /** The stance cover calls for, or null. */
  function stance(m) {
    const C = m.cover;
    if (!C || !C.on) return null;
    return C.there ? C.stance : 'stand';
  }
  const holds = (m) => !!m.cover && m.cover.on;
  /** How briskly a man in cover is sidestepping, 0..1. */
  const stepping = (m) => (m.cover && m.cover.on && m.cover.shift ? clamp(m.cover.sv / 0.7, 0.4, 1) : 0);
  /** Whether cover lies near and he has yet to look for it. */
  const seeking = (m, q) => !!q.cover && ((q.cover.live && !(m.cover && m.cover.missed)) || (!!q.cover.soon && !!q.fight && api.on));

  /** Facing in the squad's frame for a man in cover, or `yaw`. */
  function face(m, yaw) {
    const C = m.cover;
    if (!C || !C.on || !C.there) return yaw;
    return Math.atan2(-(C.ax - m.x), -(C.az - m.z));
  }

  /** A burst or heavy fire nearby. True when he answers it by ducking behind his cover. */
  function flinch(m, k, delay) {
    const C = m.cover;
    if (!C || !C.on) return false;
    if (!C.there || C.calm > 0 || C.duckFor > 0) return true;
    if (rnd() > 0.35 + k * (0.9 - C.nerve * 0.4)) { C.calm = 0.8; return true; }
    if (mateDown(m)) { C.calm = 0.8; return true; }
    duck(C, rr(0.8, 1.4), delay + rr(0, 0.15) + m.i * 0.12);
    return true;
  }
  /** A big blast: everyone behind cover gets down, whatever his mate does. */
  function brace(m, t, delay) {
    const C = m.cover;
    if (!C || !C.on || !C.there) return;
    if (C.duckFor > 0) C.duckFor = Math.max(C.duckFor, t); else duck(C, t, delay);
  }
  /** One man of a squad keeps watch while the other is down behind cover. */
  function mateDown(m) {
    for (const s of m.ss) { const c = s !== m.s && s.idle && s.idle.cover; if (c && c.on && (c.duckFor > 0 || c.loading || c.duck > 0.3)) return true; }
    return false;
  }
  function duck(C, t, delay) {
    C.duckIn = Math.max(0.001, delay); C.duckFor = t;
    stats.ducks++;
  }

  /** He has fired. Now and then he draws back to work the bolt. */
  function fired(m, F, q) {
    const C = m.cover;
    if (!C || !C.on || !C.there) return;
    C.shot = 0;
    const room = (m.i ? q.gap || 2.4 : q.due) - 1.0;
    if (--C.rounds > 0 || room < 0.6 || F.next === 'reload' || mateDown(m)) return;
    C.rounds = 2 + Math.floor(rnd() * 2.5);
    duck(C, Math.min(room, rr(0.9, 1.4)), 0.3);
  }

  /** Advance the pose of a man in cover. F is his fighting state. */
  function step(m, F, q, dt) {
    const C = m.cover;
    if (!C) return;
    C.shot += dt;
    if (C.calm > 0) C.calm -= dt;
    let want = 0;
    if (C.on && C.there && F.on) {
      if (C.duckIn > 0) C.duckIn -= dt;
      else if (C.duckFor > 0) { C.duckFor -= dt; want = 1; if (C.duckFor <= 0) C.calm = rr(2, 3.5); }
      if (F.act === 'reload' && F.cut >= 1 && F.dur - F.t > 0.4 && (C.loading || !mateDown(m))) { if (!C.loading) stats.ducks++; C.loading = true; want = 1; }
      else C.loading = false;
      // Back on the sights before the next round leaves.
      if (m.readyUp || (!m.i && q.due > 0 && q.due < 0.55)) { want = 0; if (C.duckIn <= 0 && C.duckFor > 0) { C.duckFor = 0; C.calm = 1; } }
      if (C.shot < 0.25) want = 0;
    } else C.duckFor = C.duckIn = 0;
    if (C.pin !== undefined) want = C.pin;
    C.duck = toward(C.duck, want, dt / ((want ? 0.4 : 0.45) * (C.pt > 0.55 ? 1.2 : 1)));
  }

  /**
   * Lay the lean and the duck over fighting pose P. `ch` maps channel names to offsets.
   * Asset space: +x to his left, +z ahead; roll leans right.
   */
  function body(m, F, P, ch) {
    const C = m.cover;
    if (!C || C.k <= 0) return;
    const k = ease(C.k) * (1 - ease(F.rise) * (C.on && C.there && C.o.fit ? 0.25 : 1)), dk = ease(C.duck) * k, out = k - dk;
    const hip = ch.hip, hr = ch.hipR, cr = ch.chestR, f0 = ch.foot0, f1 = ch.foot1;
    const kn = F.knee;
    if (C.ps) {
      const s = C.ps;
      // Lean out past the edge, the outer foot planted wide.
      const lean = out * (s > 0 ? (C.o && C.o.fit ? 1.5 : 1.15) : 1);
      P[hip] += s * 0.12 * lean;
      P[hr + 2] -= s * 0.08 * lean;
      P[cr + 2] -= s * 0.28 * lean;
      // At the very edge of a hull the hips stay in behind it and the shoulders go out.
      if (C.o && C.o.fit) { P[hip] -= s * 0.1 * out; P[cr + 2] -= s * 0.2 * out; }
      P[cr] += 0.15 * lean * (s > 0 ? 1 : 0.3);
      // Draw back in behind it: hips first, then one foot and the other.
      const sh = -s * C.pt * k;
      const lead = ease(C.duck / 0.6), trail = ease((C.duck - 0.35) / 0.65);
      P[hip] += sh * ease(C.duck);
      P[hip + 1] -= 0.05 * Math.sin(Math.PI * C.duck) * k;
      const a = s > 0 ? f1 : f0, b = s > 0 ? f0 : f1;
      P[a] += sh * lead; P[b] += sh * trail;
      P[a + 1] += 0.07 * Math.sin(Math.PI * lead) * k; P[b + 1] += 0.07 * Math.sin(Math.PI * trail) * k;
      P[b] += s * 0.08 * out * (1 - kn);
      P[cr + 2] += s * 0.12 * dk;
    }
    // Down behind it.
    P[hip + 1] -= (0.2 - 0.1 * kn) * dk;
    P[hip + 2] -= 0.04 * dk;
    P[hr + 1] += 0.15 * dk;
    P[cr + 1] += (0.38 - 0.1 * kn) * dk;
    P[cr] += 0.25 * dk;
  }
  /** How far the head is tucked, 0..1. */
  const tucked = (m, F) => (m.cover && m.cover.k > 0 ? ease(m.cover.duck) * ease(m.cover.k) * (1 - ease(F.rise)) : 0);
  /** Head roll that goes with the lean. */
  const tilt = (m, F) => { const C = m.cover; return C && C.k > 0 && C.ps ? -C.ps * 0.2 * ease(C.k) * (1 - ease(C.duck)) * (1 - ease(F.rise)) : 0; };

  const eased = { x: 0, z: 0 };
  /**
   * Where a round leaves from for a man at the edge of a hull, in the squad's frame. A barrel
   * that just grazes the plates, on a slope or mid-step, lets the round pass outside them.
   */
  function muzzle(m, q, x, z) {
    const C = m.cover;
    if (!C || !C.on || !C.there || !C.side || !C.o.fit || !q.cover) return null;
    const T = q.cover.T, X = q.px + x * q.c + z * q.sn, Z = q.pz - x * q.sn + z * q.c;
    // The round goes to whichever man of that squad it will strike.
    const to = T.n > 1 ? D.FPIdle.nextAt(T.e) : null;
    const tx = to ? T.ex + to.x : T.x, tz = to ? T.ez + to.z : T.z;
    if (!crosses(C.o, X, Z, tx, tz, 0.12)) return null;
    const dx = tx - X, dz = tz - Z, d = hyp(dx, dz) || 1, lx = (dz / d) * C.side, lz = (-dx / d) * C.side;
    let a = 0.05;
    while (a < 0.4 && crosses(C.o, X + lx * a, Z + lz * a, tx, tz, 0.12)) a += 0.05;
    if (a >= 0.4) return null;
    const ex = x + (lx * q.c - lz * q.sn) * a, ez = z + (lx * q.sn + lz * q.c) * a;
    eased.x = ex; eased.z = ez;
    return eased;
  }

  // ---------- cleanup ----------

  function reset(m) {
    m.plant = null;
    const C = m.cover;
    if (!C) return;
    taken.delete(C);
    C.on = C.there = C.back = C.via = false; C.o = null; C.shift = false; C.sv = 0;
    C.k = C.duck = C.duckFor = C.duckIn = C.cool = C.bad = 0; C.look = 0.1;
  }
  function forget(q, ss) {
    for (const s of ss || []) if (s.idle) reset(s.idle);
    if (q && q.cover) { q.cover.live = q.cover.busy = false; }
  }

  const api = (D.FPCover = {
    on: true, steady: true, REACH, stats, squad, move, stance, holds, stepping, muzzle, seeking, face, flinch, brace, fired, step, body, tucked, tilt, reset, forget,
    count: () => taken.size,
    /** For inspection: hold a man ducked (1), out (0), or let him be (undefined). */
    pin(s, v) { if (s.idle && s.idle.cover) s.idle.cover.pin = v; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
