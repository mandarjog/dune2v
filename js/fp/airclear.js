/* global Dune2 */
/**
 * Clear lines for squads seen from the ornithopter.
 *
 * When a friend or a wreck stands in the line of a drawn squad round, another ready man fires
 * it, or it goes to another spot of the same target, or to another enemy the man already faces.
 * When none of these is clear and a friend is in the way, it waits as airtrigger.js would have.
 * Killing rounds stay on their target and leave at once. A held round whose target has been
 * destroyed is dropped.
 *
 * No man is moved or turned by this. js/fp/airtrigger.js keeps the squad facing its own target.
 * Presentation only. D.AirClear.off = true turns it off, and an error falls back to airtrigger.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CONE = 0.8; // cosine of the widest turn from the target to another enemy
  const TILE = 10, CELL = 0.25;
  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]];
  const AIR = /thopter|carryall|frigate|aircraft/;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const fin = Number.isFinite;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  let seed = 256256;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const stats = { rounds: 0, blocked: 0, mate: 0, same: 0, wide: 0, other: 0, held: 0, wreck: 0, stuck: 0, kills: 0, missedKills: 0, gone: 0, lines: 0, failed: 0 };
  const live = () => !api.off && !api.failed && !!D.AirTrigger && !D.AirTrigger.off && !!D.FPAirRounds;
  let game = null, world = null;

  function clear() { game = null; world = null; nm = nh = 0; foes.length = 0; aims.length = 0; best = null; }

  function fail(e) {
    stats.failed++;
    api.failed = true;
    api.error = String((e && e.message) || e);
    clear();
  }
  const safe = (fn, or) => function (a, b, c, d, e) {
    try { return fn(a, b, c, d, e); } catch (err) { fail(err); return or; }
  };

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
  function killedIn(fx, at) {
    const f = fx[at];
    for (let i = 0; i < fx.length; i++) if (near(fx[i], f)) return true;
    return false;
  }
  function targetOf(g, f, own) {
    const L = g.units || [];
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.hp > 0 && e.owner !== own && Math.abs(e.x - f.x1) < 0.25 && Math.abs(e.y - f.y1) < 0.25) return e;
    }
    const K = g.buildings;
    if (K && D.Entities && D.Entities.buildingCenter) for (let i = 0; i < K.length; i++) {
      const b = K[i];
      if (b.hp <= 0 || b.owner === own) continue;
      const c = D.Entities.buildingCenter(b);
      if (Math.abs(c.x - f.x1) < 0.3 && Math.abs(c.y - f.y1) < 0.3) return b;
    }
    return null;
  }
  const aloft = (e) => !!e && e.tileW == null && AIR.test(String(e.type || ''));
  const viewDead = (t) => {
    if (!t) return false;
    if (t.u && !(t.u.hp > 0)) return true;
    const C = t.obj && t.obj.crowd;
    return !!C && (C.dead >= 0 || !!(C.fight && C.fight.dead));
  };

  /** airtrigger.js: the round is about to be drawn. True when it is a kill that must leave at once. */
  function note(W, f, g, kill, w) {
    W.clOn = false; W.clKill = false; W.clWhy = ''; W.clTgt = null; W.clGone = false;
    W.clX = num(W.to.x, 0); W.clZ = num(W.to.z, 0); W.clTo = W.tgt || null;
    if (!live() || !fin(W.to.x + W.to.y + W.to.z)) return false;
    if (g && game !== g) { if (game) clear(); game = g; }
    world = w || null;
    const t = W.tgt;
    if (aloft(t && t.u) || (t && t.aloft)) return false;
    W.clOn = true;
    stats.rounds++;
    let k = !!kill;
    if (f && g && g.fx) {
      const at = g.fx.lastIndexOf(f);
      if (at >= 0) k = k || kills(g.fx, at) || killedIn(g.fx, at);
      W.clTgt = t && t.u ? t.u : targetOf(g, f, W.R.u.owner);
    } else if (t && t.u) W.clTgt = t.u;
    if (W.clTgt && !(W.clTgt.hp > 0)) k = true;
    if (W.B.held && W.B.held.v && viewDead(W.B.held.v)) k = true;
    if (aloft(W.clTgt)) { W.clOn = false; return false; }
    W.clKill = k;
    if (k) { stats.kills++; if (!kill) stats.missedKills++; }
    return k;
  }

  /** Whether a held round has lost its target. */
  function gone(W) {
    if (!live() || !W.clOn || W.clKill) return false;
    let dead = (!!W.clTgt && !(W.clTgt.hp > 0)) || viewDead(W.clTo) || viewDead(W.tgt);
    if (!dead && W.B.man && W.tgt && W.tgt.obj && W.tgt.obj.crowd && W.tgt.obj.crowd.fight) {
      const M = W.tgt.obj.crowd.fight.men[W.B.trigMan];
      dead = !M || !!M.fall;
    }
    if (dead) { stats.gone++; W.clGone = true; }
    return dead;
  }

  // ---------- what is in the way ----------
  const men = [], hulls = [], foes = [], near0 = [];
  let nm = 0, nh = 0, own = null;
  const flat = (M) => (M.c ? D.AirFight.logic.flatOf(M.c, M.t) : 0);
  const xOf = (M, P, Q) => (M.drawn ? M.drawn[12] : Q.x + P.ox + num(P.dx, 0) + num(M.ex, 0) + num(M.sx, 0));
  const zOf = (M, P, Q) => (M.drawn ? M.drawn[14] : Q.z + P.oz + num(P.dz, 0) + num(M.ez, 0) + num(M.sz, 0));
  const isHull = (v) => !!v && !!v.obj && !!v.drive && v.obj.visible !== false && !(v.info && v.info.infantry);
  const enemy = (o) => o != null && o !== own && o !== 'neutral';

  function addMan(M, P, Q) {
    if (!M.c || !P) return;
    const x = xOf(M, P, Q), z = zOf(M, P, Q);
    if (!fin(x + z)) return;
    const o = men[nm] || (men[nm] = { x: 0, z: 0, flat: 0, M: null });
    nm++;
    o.x = x; o.z = z; o.M = M; o.flat = num(flat(M), 0);
  }
  function addSquad(S) {
    for (let i = 0; i < S.men.length; i++) addMan(S.men[i], S.Q.men[i], S.Q);
  }
  function addHull(x, z, c, s, l, w, v, kind) {
    if (!fin(x + z + c + s + l + w)) return;
    const o = hulls[nh] || (hulls[nh] = { x: 0, z: 0, c: 1, s: 0, c2: 1, s2: 0, l: 1, w: 1, r: 1, kind: 0, two: false, v: null });
    nh++;
    o.x = x; o.z = z; o.c = o.c2 = c; o.s = o.s2 = s; o.l = l; o.w = w; o.r = hyp(l, w); o.v = v; o.kind = kind; o.two = false;
    if (kind === 1 && v && fin(v.hull)) {
      o.c2 = Math.cos(v.hull); o.s2 = Math.sin(v.hull);
      o.two = Math.abs(o.c2 * s - o.s2 * c) > 0.03;
    }
  }

  /** Friends, wrecks and enemies about the squad. */
  function gather(W, reach) {
    nm = nh = 0; foes.length = 0;
    const R = W.R, S = R.S, ax = num(S.x, 0), az = num(S.z, 0);
    own = R.u.owner;
    addSquad(S);
    const U = world && world.units;
    if (U) for (const v of U.values()) {
      if (!v || !v.u || !v.obj || v.obj.visible === false || v === W.B.src) continue;
      const dx = v.obj.position.x - ax, dz = v.obj.position.z - az;
      if (dx * dx + dz * dz > (reach + 10) * (reach + 10)) continue;
      if (v.info && v.info.infantry) {
        const T = D.FPAirRounds.squadOf(v);
        if (!T || T === S) continue;
        if (v.u.owner === own) addSquad(T);
        else if (enemy(v.u.owner) && v.u.hp > 0 && !viewDead(v)) foes.push(v);
      } else if (isHull(v) && !v.aloft && !v.drive.airHide && enemy(v.u.owner) && v.u.hp > 0) foes.push(v);
    }
    const B = D.AirBerth;
    if (B && B.live && B.live() && B.kit) {
      B.kit.about(ax, az, reach + 6, near0);
      for (let i = 0; i < near0.length; i++) {
        const H = near0[i], v = H.v;
        if (!v) continue;
        const o = v.u ? v.u.owner : v.owner;
        const kind = H.wreck ? 1 : o === own ? 2 : 3;
        let x = H.x, z = H.z, c = H.c, s = H.s, l = H.l, w = H.w;
        if (v.obj && v.obj.position) { x = v.obj.position.x; z = v.obj.position.z; }
        if (!H.wreck && fin(v.hull)) { c = Math.cos(v.hull); s = Math.sin(v.hull); }
        if (v.u && v.obj && v.obj.scale && D.Crash && D.Crash.size) {
          const z0 = D.Crash.size(v.u.type), k = num(v.obj.scale.x, 1);
          if (z0) { l = Math.max(l, num(z0[0], 0) * k); w = Math.max(w, num(z0[1], 0) * k); }
        }
        addHull(x, z, c, s, l, w, v, kind);
      }
      near0.length = 0;
    }
    const berth = !!B && !!B.live && B.live() && !!B.kit;
    if (!berth && U && D.Crash && D.Crash.size) for (const v of U.values()) {
      if (!isHull(v) || !v.u || v.aloft || v.drive.airHide) continue;
      const x = v.obj.position.x, z = v.obj.position.z;
      if (hyp(x - ax, z - az) > reach + 6) continue;
      const z0 = D.Crash.size(v.u.type), k = v.obj.scale ? num(v.obj.scale.x, 1) : 1, h = num(v.hull, 0);
      if (z0) addHull(x, z, Math.cos(h), Math.sin(h), z0[0] * k, z0[1] * k, v, v.u.owner === own ? 2 : 3);
    }
    const L = world && world.remains;
    if (L && D.Crash && D.Crash.size) for (let i = 0; i < L.length; i++) {
      const r = L[i], v = r.v;
      if (r.man || (berth && !r.airClear) || r.sink > 0.35 || !v || !v.u || !v.obj) continue;
      const x = v.obj.position.x, z = v.obj.position.z;
      if (hyp(x - ax, z - az) > reach + 6) continue;
      const z0 = D.Crash.size(v.u.type), k = v.obj.scale ? num(v.obj.scale.x, 1) : 1, h = num(v.hull, 0);
      if (z0) addHull(x, z, Math.cos(h), Math.sin(h), z0[0] * k, z0[1] * k, v, 1);
    }
  }

  function crosses(H, hx, hz, c, s, x, z, ux, uz, L) {
    const px = (x - hx) * c + (z - hz) * s, pz = (z - hz) * c - (x - hx) * s, dx = ux * c + uz * s, dz = uz * c - ux * s;
    let a = 0, b = L;
    for (let k = 0; k < 2; k++) {
      const p = k ? pz : px, q = k ? dz : dx, r = (k ? H.w : H.l) * 0.93;
      if (Math.abs(q) < 1e-6) { if (Math.abs(p) > r) return false; continue; }
      const t1 = (-r - p) / q, t2 = (r - p) / q;
      a = Math.max(a, Math.min(t1, t2)); b = Math.min(b, Math.max(t1, t2));
    }
    return a <= b;
  }
  const inside = (H, x, z) => {
    const dx = x - H.x, dz = z - H.z;
    const a = Math.abs(dx * H.c + dz * H.s) < H.l && Math.abs(dz * H.c - dx * H.s) < H.w;
    return H.two ? a && Math.abs(dx * H.c2 + dz * H.s2) < H.l && Math.abs(dz * H.c2 - dx * H.s2) < H.w : a;
  };

  /** 2 when a friend is in man i's line, 1 when a wreck is, 0 when clear. 3 for an enemy hull when `all`. */
  function line(S, i, tx, tz, tgt, all) {
    stats.lines++;
    const M = S.men[i], P = S.Q.men[i], Q = S.Q;
    const x = xOf(M, P, Q), z = zOf(M, P, Q);
    const l = hyp(tx - x, tz - z) || 1, ux = (tx - x) / l, uz = (tz - z) / l, lying = flat(M) > 0.55;
    for (let k = 0; k < nm; k++) {
      const O = men[k];
      if (O.M === M) continue;
      const ox = O.x - x, oz = O.z - z, al = ox * ux + oz * uz;
      if (al < 0.5 || al > l - 2.4 || Math.abs(ox * uz - oz * ux) > 0.62) continue;
      if (lying || O.flat < 0.65) return 2;
    }
    let r = 0;
    for (let k = 0; k < nh; k++) {
      const H = hulls[k];
      if ((H.kind === 3 && (H.v === tgt || !all))) continue;
      const hx = H.x, hz = H.z;
      const ox = hx - x, oz = hz - z, al = ox * ux + oz * uz;
      if (al < -H.r || al > l + H.r || Math.abs(ox * uz - oz * ux) > H.r) continue;
      if (hyp(hx - tx, hz - tz) < 5.8 || inside(H, tx, tz)) continue;
      if (!crosses(H, hx, hz, H.c, H.s, x, z, ux, uz, l - 2) && !(H.two && crosses(H, hx, hz, H.c2, H.s2, x, z, ux, uz, l - 2))) continue;
      if (H.kind === 2) return 2;
      if (H.kind === 1) r = 1; else if (!r) r = 3;
    }
    return r;
  }

  // ---------- where it may go ----------
  const spot = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, size: 1 };
  const bore = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  const aims = [];
  const aim = (x, y, z, how, o) => {
    if (!fin(x + y + z)) return;
    aims.push(Object.assign({ x, y, z, how, k: 0, sp: null, wide: false, tgt: null, cx: 0, cy: 0, cz: 0, ox: 0, oz: 0, flip: 1, cost: 0 }, o));
  };

  /** Spots across the sides of hull v that face (x, z), held in its frame. */
  function wideSpots(v, x, z) {
    const o = v.obj, U = o.userData || {}, I = U.len ? U : v.info || U, out = [];
    const len = num(I.len, 0) || (num(I.radius, 0) || 2.5) * 1.8, half = num(I.half, 0) || num(I.tread, 0) || (num(I.radius, 0) || 2.5) * 0.6, top = num(I.height, 0) || 2.6;
    const c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    let fx = (x - o.position.x) * c - (z - o.position.z) * s, fz = (x - o.position.x) * s + (z - o.position.z) * c;
    const fl = hyp(fx, fz);
    if (!(fl > 0.5)) return out;
    fx /= fl; fz /= fl;
    const K = D.FPAirRounds.skinOf(o), y0 = Math.max(0.6, top * 0.55);
    for (let side = 0; side < 4; side++) {
      const sx = SIDES[side][0], sz = SIDES[side][1], face = sx * fx + sz * fz;
      if (face < 0.05) continue;
      let nx = sx * 0.75 + fx * 0.25, nz = sz * 0.75 + fz * 0.25;
      const nl = hyp(nx, nz) || 1; nx /= nl; nz /= nl;
      const reach = sx ? len * 0.42 : half * 0.8, sg = sx + sz;
      for (const q of [-0.95, 0.95, -0.55, 0.55, 0]) {
        let al = q * reach, y = y0, d = sg * (sx ? half * 0.9 : len * 0.45);
        if (K && K.good[side].length > 6) {
          const G = K.good[side], g = K.G[side], nu = K.nu, step = Math.max(1, Math.floor(G.length / 40));
          let j = -1, bs = -1e9;
          for (let k = 0; k < G.length; k += step) {
            const e = G[k], sc = g[e] * 0.5 - Math.abs(((e % nu) + 0.5) * CELL - K.ext - al) * 1.2 - Math.abs((Math.floor(e / nu) + 0.5) * CELL - y0) * 1.2;
            if (sc > bs) { bs = sc; j = e; }
          }
          if (j < 0) continue;
          al = ((j % nu) + 0.5) * CELL - K.ext; y = (Math.floor(j / nu) + 0.5) * CELL; d = g[j] * sg;
        }
        out.push({ v, x: (sx ? d : al) + sx * 0.08, y, z: (sx ? al : d) + sz * 0.08, nx, ny: 0.3, nz, size: 1, cost: 1 - face });
      }
    }
    return out;
  }

  function hullAims(v, x, z, how, cost) {
    const L = wideSpots(v, x, z);
    for (let k = 0; k < L.length; k++) {
      D.FPAirRounds.place(L[k], spot);
      aim(spot.x, spot.y, spot.z, how, { sp: L[k], wide: true, tgt: v, cost: cost + L[k].cost + k * 0.02 });
    }
  }
  const groundAt = (host, x, z, y) => num(host.ground(x, z, y), y);

  function manAims(v, T, x, z, host, how, cost, k0) {
    for (let j = 0; j < T.men.length; j++) {
      const k = (k0 + j) % T.men.length, O = T.men[k];
      if (!O.c || O.fall) continue;
      const c = D.FPAirRounds.chestOf(v, T, k, host.cam());
      if (!fin(c.x + c.y + c.z)) continue;
      const l = hyp(c.x - x, c.z - z) || 1, ux = (c.x - x) / l, uz = (c.z - z) / l;
      const sides = how === 'rocket' ? [0, 1.2, -1.2, 2, -2, 2.8, -2.8] : [0.8, -0.8, 1.4, -1.4, 1.9, -1.9];
      for (let q = 0; q < sides.length; q++) {
        const sd = sides[q], al = how === 'rocket' ? 0 : -0.2, ex = c.x + ux * al - uz * sd, ez = c.z + uz * al + ux * sd;
        aim(ex, groundAt(host, ex, ez, c.y - 1) + (how === 'rocket' ? 0.3 : 0.1), ez, how, { k, tgt: v, cx: c.x, cy: c.y, cz: c.z, ox: ex - c.x, oz: ez - c.z, flip: sd < 0 ? -1 : 1, cost: cost + q * 0.1 + j * 0.05 });
      }
    }
  }

  /** Whether the end of this round can be moved in flight alone. */
  const movable = (B, host) => !!B.mine || !!B.held || (B.kind === 'rocket' && B.hit !== 'armor' && !!B.to && !!host.burst && host.burst());

  function sameAims(W, host) {
    aims.length = 0;
    const B = W.B, S = W.R.S, tgt = W.tgt, A = D.FPAirRounds;
    if (!movable(B, host)) return;
    if (B.spots) {
      const v = B.spots[0].v;
      for (let k = 1; k < B.spots.length; k++) { A.place(B.spots[k], spot); aim(spot.x, spot.y, spot.z, 'spot', { k, sp: B.spots[k], tgt: v, cost: 0.1 * k }); }
      hullAims(v, S.x, S.z, 'hull', 1);
    } else if (B.held) {
      hullAims(B.held.v, S.x, S.z, 'held', 1);
    } else if (B.man) {
      const T = A.squadOf(tgt);
      if (!T) {
        if (W.clKill) {
          const l = hyp(W.to.x - S.x, W.to.z - S.z) || 1, ux = (W.to.x - S.x) / l, uz = (W.to.z - S.z) / l;
          for (const sd of [0.8, -0.8, 1.4, -1.4]) {
            const ex = W.to.x - uz * sd, ez = W.to.z + ux * sd;
            aim(ex, groundAt(host, ex, ez, W.to.y - 0.1) + 0.1, ez, 'ground', { tgt, cost: 1 + Math.abs(sd) * 0.2 });
          }
        }
        return;
      }
      const ox = W.to.x - B.man.x, oz = W.to.z - B.man.z, k0 = B.trigMan || 0;
      for (let j = 1; j < T.men.length; j++) {
        const k = (k0 + j) % T.men.length, O = T.men[k];
        if (!O.c || O.fall) continue;
        const c = A.chestOf(tgt, T, k, host.cam()), ex = c.x + ox, ez = c.z + oz;
        aim(ex, groundAt(host, ex, ez, W.to.y - 0.1) + 0.1, ez, 'man', { k, tgt, cx: c.x, cy: c.y, cz: c.z, ox, oz, cost: 0.1 * j });
      }
      manAims(tgt, T, S.x, S.z, host, 'man2', 1, k0);
    } else {
      const l = hyp(W.to.x - S.x, W.to.z - S.z) || 1, ux = (W.to.x - S.x) / l, uz = (W.to.z - S.z) / l;
      const T = A.squadOf(tgt), how = B.kind === 'rocket' ? 'rocket' : 'ground';
      const F = !T && W.clKill && tgt && tgt.obj && tgt.obj.crowd ? tgt.obj.crowd.fight : null;
      if (T) manAims(tgt, T, S.x, S.z, host, how, 0, 0);
      else if (F && F.Q && F.men) for (let k = 0; k < F.men.length; k++) {
        const O = F.men[k];
        if (!O.c || !O.drawn) continue;
        const c = A.chestOf(tgt, F, k, host.cam());
        if (hyp(c.x - W.to.x, c.z - W.to.z) > 6) continue;
        for (const sd of [0.8, -0.8, 1.4, -1.4]) {
          const ex = c.x - uz * sd, ez = c.z + ux * sd;
          aim(ex, groundAt(host, ex, ez, W.to.y - 0.1) + (how === 'rocket' ? 0.3 : 0.1), ez, how, { tgt, cost: 0.2 + k * 0.05 + Math.abs(sd) * 0.1 });
        }
      }
      if (!T) for (const sd of [1.2, -1.2, 2.2, -2.2, 3, -3]) {
        const ex = W.to.x - uz * sd, ez = W.to.z + ux * sd;
        aim(ex, groundAt(host, ex, ez, W.to.y - 0.1) + (how === 'rocket' ? 0.3 : 0.1), ez, how, { tgt, cost: 1 + Math.abs(sd) * 0.2 });
      }
    }
  }

  function otherAims(W, host, reach) {
    aims.length = 0;
    const B = W.B, S = W.R.S, A = D.FPAirRounds;
    if (!movable(B, host) || W.clKill) return;
    const l0 = hyp(W.clX - S.x, W.clZ - S.z) || 1, ux = (W.clX - S.x) / l0, uz = (W.clZ - S.z) / l0;
    const list = [];
    for (let k = 0; k < foes.length; k++) {
      const v = foes[k], hull = isHull(v);
      if (v === W.tgt || v === W.clTo || viewDead(v)) continue;
      if (B.kind === 'rocket' && B.held && !hull) continue;
      if (B.kind === 'bullet' && !B.spots && !B.man && hull) continue;
      const ex = v.obj.position.x - S.x, ez = v.obj.position.z - S.z, el = hyp(ex, ez);
      if (el > reach || el < 5) continue;
      const cos = (ex * ux + ez * uz) / el;
      if (cos < CONE) continue;
      list.push({ v, hull, cost: (1 - cos) * 10 + Math.abs(el - l0) * 0.03 + (hull === !!B.spots ? 0 : 0.2) });
    }
    list.sort((a, b) => a.cost - b.cost);
    for (let k = 0; k < list.length && k < 8; k++) {
      const { v, hull, cost } = list[k];
      if (hull) hullAims(v, S.x, S.z, B.kind === 'rocket' ? 'held' : 'hull', cost);
      else {
        const T = A.squadOf(v);
        if (T) manAims(v, T, S.x, S.z, host, B.kind === 'rocket' ? 'rocket' : 'man2', cost, Math.floor(rnd() * T.men.length));
      }
    }
  }

  // ---------- who fires ----------
  function ready(W, i, tx, tz, loose) {
    const S = W.R.S, M = S.men[i];
    if (!M || !M.c || M.fall || D.AirTrigger.unable(S, i, tx, tz, loose)) return false;
    if (D.AirFight.bore && D.AirFight.bore(W.B.src, i, bore)) {
      const bx = tx - bore.x, bz = tz - bore.z, bl = hyp(bx, bz) || 1, bh = hyp(bore.dx, bore.dz);
      if (bh < 0.5 || (bore.dx * bx + bore.dz * bz) / (bl * bh) < 0.75) return false;
    }
    return true;
  }
  function costOf(S, i, i0, tx, tz) {
    const M = S.men[i], P = S.Q.men[i];
    let sc = i === i0 ? 0 : 1 + i * 0.1;
    if (i !== i0 && (S.Q.run || M.u > 0.5)) sc += 0.8;
    if (!M.c.once) sc += 0.4;
    if (!S.Q.run && P.b && P.b.go) sc += 0.8;
    if (M.acting) sc += 0.3;
    const a = M.yaw + (P.w && P.w.turn ? P.w.turn : 0);
    return sc + Math.abs(wrap(a - Math.atan2(-(tx - xOf(M, P, S.Q)), -(tz - zOf(M, P, S.Q))))) * 0.8;
  }
  /** Whether a moved burst would land on a friend or inside a hull. */
  function fits(W, a, g0) {
    if (a.how === 'rocket' && Math.abs(a.y - 0.3 - g0) > 0.7) return false;
    if (a.how === 'hull' || a.how === 'held' || a.how === 'spot') return true;
    for (let k = 0; k < nh; k++) if (hulls[k].v !== a.tgt && inside(hulls[k], a.x, a.z)) return false;
    if (a.how !== 'rocket') for (let k = 0; k < nm; k++) if (hyp(men[k].x - a.x, men[k].z - a.z) < 1) return false;
    if (a.how === 'rocket') for (let k = 0; k < nm; k++) if (hyp(men[k].x - a.x, men[k].z - a.z) < 2.5) return false;
    return true;
  }

  let best = null, bestMan = -1;
  function search(W, i0, loose, all, want, host, only) {
    const S = W.R.S, g0 = groundAt(host, W.to.x, W.to.z, W.to.y - 0.3);
    let bs = 1e9;
    best = null; bestMan = -1;
    for (let k = 0; k < aims.length; k++) {
      const a = aims[k];
      if (a.cost >= bs || !fits(W, a, g0)) continue;
      for (let i = 0; i < S.men.length; i++) {
        if (!S.men[i].c || (only && i !== i0)) continue;
        const sc = a.cost + costOf(S, i, i0, a.x, a.z);
        if (sc >= bs) continue;
        const no = line(S, i, a.x, a.z, a.tgt, all);
        if (no > want || no === 3 || !ready(W, i, a.x, a.z, loose)) continue;
        bs = sc; best = a; bestMan = i;
      }
    }
    return bestMan >= 0;
  }

  function apply(W, a) {
    const B = W.B, A = D.FPAirRounds, S = W.R.S;
    const keep = { spots: B.spots, kicks: B.kicks, sizes: B.sizes, man: B.man, held: B.held, trigMan: B.trigMan, trigTo: B.trigTo, moved: B.clMoved, hit: B.clHit, x: W.to.x, y: W.to.y, z: W.to.z, tgt: W.tgt, tr: W.tr ? W.tr.held : null };
    try {
      if (a.how === 'spot') {
        const L = B.spots.slice(); L[a.k] = L[0]; L[0] = a.sp; B.spots = L;
      } else if (a.how === 'hull' || a.how === 'held') {
        const s0 = { v: a.sp.v, x: a.sp.x, y: a.sp.y, z: a.sp.z, nx: a.sp.nx, ny: a.sp.ny, nz: a.sp.nz, size: 1 };
        if (a.how === 'held') { B.held = s0; B.clMoved = true; W.tgt = a.tgt; }
        else {
          B.spots = [s0, Object.assign({}, s0, { y: Math.max(0.5, s0.y - 0.2) }), Object.assign({}, s0, { y: s0.y + 0.15 })];
          B.kicks = B.sizes = B.man = null;
          B.trigTo = null; B.trigMan = 0;
          B.clHit = 'armor';
          W.tgt = a.tgt;
        }
      } else if (a.how === 'man') {
        const dx = a.cx - B.man.x, dz = a.cz - B.man.z;
        B.kicks = B.kicks.map((q) => ({ x: q.x + dx, z: q.z + dz }));
        B.man = { x: a.cx, y: a.cy, z: a.cz };
        B.trigMan = a.k;
      } else if (a.how === 'man2') {
        const l = hyp(a.cx - S.x, a.cz - S.z) || 1, ux = (a.cx - S.x) / l, uz = (a.cz - S.z) / l, sg = a.flip;
        const kick = (al, sd) => ({ x: a.cx + ux * al - uz * sd * sg, z: a.cz + uz * al + ux * sd * sg });
        B.kicks = [{ x: a.x, z: a.z }, kick(0.7, 1.2), kick(1.1, -1.1)];
        B.sizes = B.sizes || [1.2, 0.85, 0.85];
        B.spots = null;
        B.man = { x: a.cx, y: a.cy, z: a.cz };
        B.trigMan = a.k; B.trigTo = a.tgt;
        B.clHit = 'soft';
        W.tgt = a.tgt;
      } else if (a.how === 'ground') {
        const dx = a.x - W.to.x, dz = a.z - W.to.z;
        B.kicks = B.kicks.map((q) => ({ x: q.x + dx, z: q.z + dz }));
        if (a.tgt) W.tgt = a.tgt;
      } else if (a.how === 'rocket') {
        B.clMoved = true;
        W.tgt = a.tgt;
      }
      W.to.x = a.x; W.to.y = a.y; W.to.z = a.z;
      if (W.tr) W.tr.held = B.held || (B.spots && B.spots[0]);
      if (B.spots) A.place(B.spots[0], W.to);
      if (!B.spots && !B.held && !B.kicks && B.kind === 'bullet') throw new Error('no strikes');
      if (!fin(W.to.x + W.to.y + W.to.z)) throw new Error('aim is not finite');
    } catch (e) {
      B.spots = keep.spots; B.kicks = keep.kicks; B.sizes = keep.sizes; B.man = keep.man; B.held = keep.held; B.trigMan = keep.trigMan; B.trigTo = keep.trigTo;
      B.clMoved = keep.moved; B.clHit = keep.hit;
      W.to.x = keep.x; W.to.y = keep.y; W.to.z = keep.z; W.tgt = keep.tgt;
      if (W.tr) W.tr.held = keep.tr;
      throw e;
    }
  }

  const aimAt = (W) => (W.B.held ? W.B.held.v : W.B.spots ? W.B.spots[0].v : W.tgt);
  function mate(W, i0, loose, want) {
    const S = W.R.S, tgt = aimAt(W);
    let j = -1, bs = 1e9;
    for (let i = 0; i < S.men.length; i++) {
      if (!S.men[i].c) continue;
      const sc = costOf(S, i, i0, W.to.x, W.to.z);
      if (sc >= bs || !ready(W, i, W.to.x, W.to.z, loose) || line(S, i, W.to.x, W.to.z, tgt, false) > want) continue;
      bs = sc; j = i;
    }
    return j;
  }

  const reachOf = (W) => {
    const S = W.R.S, l0 = hyp(W.to.x - S.x, W.to.z - S.z);
    return Math.max(l0 + 6, num(W.R.u.weapon && W.R.u.weapon.range, 3) * TILE + 4);
  };
  function blocked(W, i) {
    if (!live() || !W.clOn || !(i >= 0)) return false;
    gather(W, reachOf(W));
    return line(W.R.S, i, W.to.x, W.to.z, aimAt(W), false) > 0;
  }

  /** Man i was chosen by airtrigger.js. Returns the man who fires, -1 when nothing is clear and it may wait, -2 on an error. */
  function solve(W, i, loose, must, host) {
    if (!live() || !W.clOn || !(i >= 0)) return -2;
    const R = W.R, S = R.S, reach = reachOf(W);
    gather(W, reach);
    const was = line(S, i, W.to.x, W.to.z, aimAt(W), false);
    if (!was && !(W.clKill && D.AirTrigger.unable(S, i, W.to.x, W.to.z, true))) return i;
    let j = -1;
    sameAims(W, host);
    if (!was) {
      j = mate(W, i, true, 0);
      if (j >= 0) return j;
      if (search(W, i, true, false, 0, host, false)) { apply(W, best); return bestMan; }
      return i;
    }
    if (search(W, i, loose, false, 0, host, true)) j = bestMan;
    if (j >= 0) { apply(W, best); return done(W, j, best.cost >= 1 ? 'wide' : 'same'); }
    j = mate(W, i, loose, 0);
    if (j >= 0) return done(W, j, 'mate');
    if (search(W, i, loose, false, 0, host, false)) { apply(W, best); return done(W, bestMan, best.cost >= 1 ? 'wide' : 'same'); }
    if (!loose) {
      j = mate(W, i, true, 0);
      if (j >= 0) return done(W, j, 'mate');
      if (search(W, i, true, false, 0, host, false)) { apply(W, best); return done(W, bestMan, best.cost >= 1 ? 'wide' : 'same'); }
    }
    if (W.clKill && D.AirTrigger.unable(S, i, W.to.x, W.to.z, true)) {
      j = mate(W, i, true, was);
      if (j >= 0) return done(W, j, 'stuck');
      if (search(W, i, true, false, was, host, false)) { apply(W, best); return done(W, bestMan, was === 2 && line(S, bestMan, W.to.x, W.to.z, aimAt(W), false) === 1 ? 'wreck' : 'stuck'); }
    }
    if (!W.clKill) {
      otherAims(W, host, reach);
      if (search(W, i, false, true, 0, host, false) || search(W, i, true, true, 0, host, false) || search(W, i, true, false, 0, host, false)) { apply(W, best); return done(W, bestMan, 'other'); }
    }
    if (!must && !W.clKill) { stats.held++; return -1; }
    if (was === 2) {
      j = mate(W, i, true, 1);
      if (j >= 0) return done(W, j, 'wreck');
      sameAims(W, host);
      if (search(W, i, true, true, 1, host, false)) { apply(W, best); return done(W, bestMan, 'wreck'); }
      if (!W.clKill) {
        otherAims(W, host, reach);
        if (search(W, i, true, false, 1, host, false)) { apply(W, best); return done(W, bestMan, 'wreck'); }
      }
    }
    return done(W, i, 'stuck');
  }
  function done(W, j, why) {
    stats.blocked++;
    stats[why]++;
    W.clWhy = why;
    return j;
  }

  const api = (D.AirClear = {
    off: false, failed: false, error: '', stats, live, fail, clear, kept: () => nm + nh + foes.length + (world ? 1 : 0),
    note: safe(note, false), gone: safe(gone, false), solve: safe(solve, -2), blocked: safe(blocked, false),
    reseed(s) { clear(); seed = 256256 + num(s, 0); for (const k in stats) stats[k] = 0; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
