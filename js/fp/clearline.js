/* global Dune2 */
/**
 * Soldiers firing along a clear line, seen from the tank.
 *
 * The whole line from barrel to target is looked over for friendly men, friendly hulls, the
 * player's own tank and wrecks. The drawn heights count, so a standing man may fire over a
 * prone one. The round goes to a ready mate with a clear line, or to the other man of the
 * enemy squad. A blocked man in the open takes a short sidestep, and cover with a clear line
 * is preferred. A blocked round waits a moment at most and is then drawn.
 *
 * Presentation only, and only where hulls are known. D.FPClearLine.on = false turns it off.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const MAN = 0.45; // metres from the middle of a friend that the line keeps
  const MAN_WIDE = 0.58; // the same for a spot he moves to
  const HULL = 0.84, HULL_WIDE = 0.9; // share of a hull's box the line keeps out of
  const WAIT = 0.6; // seconds a blocked round waits at most
  const SHIFT = 1.5; // metres a man in the open steps aside at most
  const LEASH = 1.9; // metres from his place in the squad he may end up
  const PACE = 0.95; // m/s of that sidestep
  const NEAR = 50; // metres from the tank within which men are moved
  const FAR = 80; // metres from the tank beyond which rounds are left alone
  const CELL = 6; // metres of a cell whose hull list is kept for the frame
  const SOLID = 0.35;
  const HEIGHT = { combatTank: 2.8, siegeTank: 3.2, quad: 1.8, trike: 1.6, harvester: 3.5 };

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wx = (q, x, z) => q.px + x * q.c + z * q.sn;
  const wz = (q, x, z) => q.pz - x * q.sn + z * q.c;
  const live = () => api.on && !!D.FPIdle && !!D.FPIdle.hulls && !D.FPIdle.held;
  const stats = { surveys: 0, gathers: 0, reused: 0, skipped: 0, lines: 0, mate: 0, other: 0, waited: 0, opened: 0, forced: 0, steps: 0, cover: 0, coverSteps: 0 };

  let folk = null, game = null, hulls = [], stones = [], squadQ = null, tick = 0, kit = null, stamp = 0;
  const out = { x: 0, z: 0 };

  // ---------- what may stand in the way ----------

  const hPool = [], mPool = [], probe = { x: 0, z: 0, near: [] };
  let nh = 0, nm = 0, owner = null, target = null, tx0 = 0, tz0 = 0, ty0 = 0, ter = null, aimY = 0, aimX = 0, aimZ = 0;
  let frameN = 0, wreckN = 0, looked = null, lookedAt = -1, lookedW = 0, aimHull = null, wreckAt = -1, wreckGame = null, nw = 0, narrow = false;
  const wPool = [], alts = new Float64Array(24);
  let na = 0, listAt = -1, listGame = null;
  const list = [];

  const ground = (x, z) => (ter && ter.heightAt ? ter.heightAt(x, z) : 0);
  const there = (s) => !!s && !!s.idle && !s.idle.gone && s.holder.visible;
  const unitOf = (q) => q.clU || (q.trig && q.trig.u) || q.u || (q.cover && q.cover.u) || null;

  function addHull(id, x, z, c, n, l, w, h, v, kind, u) {
    const H = hPool[nh] || (hPool[nh] = {});
    nh++;
    H.id = id; H.x = x; H.z = z; H.c = c; H.n = n; H.l = l; H.w = w; H.v = v; H.kind = kind; H.u = u;
    H.top = ground(x, z) + h; H.r = l + w; H.moving = Math.abs(v) > 1;
    return H;
  }

  function addLive(s, ax, az, ex, ez, l2, l, wide) {
    const u = s.unit;
    if (!u || u.hp <= 0 || !s.hl || s.clSeen === stamp) return;
    s.clSeen = stamp;
    const friend = u.owner === owner, own = !!u.pilot;
    if ((!friend && !own) || u === target) return;
    const x = s.x - ax, z = s.z - az, t = clamp((x * ex + z * ez) / l2, 0, 1), hx = x - ex * t, hz = z - ez * t, r = wide + s.hl + s.hw;
    if (hx * hx + hz * hz > r * r) return;
    const c = Math.cos(s.heading), n = Math.sin(s.heading);
    if (own && !friend) {
      // The player's tank is the enemy of this man: not when he aims at it or beside it.
      const dx = tx0 - s.x, dz = tz0 - s.z;
      if (hyp(dx, dz) < 7 || (Math.abs(dx * c + dz * n) < s.hl * 1.6 && Math.abs(dz * c - dx * n) < s.hw * 1.6)) return;
    }
    addHull(s, s.x, s.z, c, n, s.hl, s.hw, HEIGHT[u.type] || 2.6, s.speed || 0, own ? 3 : 2, u);
  }

  /** Top of man o as he is drawn. */
  function topOf(o) {
    const s = o.s, h = s.holder;
    if (o.clTopAt === tick && o.clTop !== undefined) return o.clTop;
    if (o.clHead === undefined) o.clHead = (s.model && s.model.getObjectByName && s.model.getObjectByName('Head')) || null;
    const b = o.clHead;
    if (b && b.matrixWorld) { b.updateWorldMatrix(true, false); o.clTop = b.matrixWorld.elements[13] + 0.22; }
    else {
      h.updateWorldMatrix(true, false);
      const G = o.fight && o.fight.gnd;
      o.clTop = h.matrixWorld.elements[13] + (G && G.u > 0.6 ? 0.6 : 1.8);
    }
    o.clTopAt = tick;
    return o.clTop;
  }

  function addMan(o, x, z, ax, az, ex, ez, l2, wide) {
    const dx = x - ax, dz = z - az, t = clamp((dx * ex + dz * ez) / l2, 0, 1);
    if (Math.abs(dx - ex * t) > wide + 1 || Math.abs(dz - ez * t) > wide + 1) return;
    const M = mPool[nm] || (mPool[nm] = {});
    nm++;
    const C = o.cover, g = o.dodge && o.dodge.on ? o.dodge : null, G = o.fight && o.fight.gnd;
    M.m = o; M.x = x; M.z = z; M.top = NaN; M.gx = x; M.gz = z;
    M.moving = g ? !!g.go : !!(o.ss[0].squadIdle.moving);
    M.vx = g ? g.vx || 0 : M.moving ? o.trigVx || 0 : 0; M.vz = g ? g.vz || 0 : M.moving ? o.trigVz || 0 : 0;
    if (C && C.on) { M.gx = C.x; M.gz = C.z; M.moving = false; }
    else if (o.cl && o.cl.go) { M.gx = o.cl.x; M.gz = o.cl.z; M.moving = false; }
    else if (g && !g.rock && !M.moving) { M.gx = g.tx; M.gz = g.tz; }
    else if (g && !g.rock && !o.ss[0].squadIdle.moving) { M.gx = g.tx; M.gz = g.tz; M.moving = false; }
    M.lying = !!G && G.u > 0.6;
    if (M.lying) {
      const q = o.ss[0].squadIdle, a = q.yaw + o.yaw;
      M.fx = -Math.sin(a); M.fz = -Math.cos(a);
    }
  }

  // Hulls about a cell, gathered once a frame and shared by all squads.
  const cells = new Map();
  let cellsOf = null;
  const byUnit = new Map();
  function cell(x, z) {
    const crowd = D.FPIdle.hulls;
    if (cellsOf !== crowd) { cells.clear(); byUnit.clear(); cellsOf = crowd; }
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), key = (i + 1024) * 4096 + j;
    let C = cells.get(key);
    if (!C) { C = { at: -1, near: [] }; cells.set(key, C); }
    if (C.at === frameN) { stats.reused++; return C.near; }
    C.at = frameN;
    probe.x = (i + 0.5) * CELL; probe.z = (j + 0.5) * CELL;
    const near = crowd.gather(probe);
    stats.gathers++;
    C.near.length = 0;
    for (let k = 0; k < near.length; k++) {
      const h = near[k];
      if (!h.unit || !h.hl) continue;
      C.near.push(h);
      byUnit.set(h.unit, h);
    }
    return C.near;
  }

  /** Gather what lies about the line from (ax, az) to (tx, tz). */
  function survey(q, u, g, ax, az, tx, tz, wide) {
    nh = nm = 0; stamp++; stats.surveys++;
    owner = u.owner; ter = q.ter; tx0 = tx; tz0 = tz;
    const ex = tx - ax, ez = tz - az, l2 = ex * ex + ez * ez || 1, l = Math.sqrt(l2);
    const crowd = D.FPIdle.hulls;
    if (crowd && crowd.gather) {
      const n = Math.max(1, Math.ceil(l / (wide > 9 ? 8 : 12)));
      let last = null;
      for (let i = 0; i <= n; i++) {
        const near = cell(ax + (ex * i) / n, az + (ez * i) / n);
        if (near === last) continue;
        last = near;
        for (let k = 0; k < near.length; k++) addLive(near[k], ax, az, ex, ez, l2, l, wide);
      }
      if (wide > 9) for (let j = -1; j <= 1; j += 2) {
        const near = cell(ax - (ez / l) * j * 8, az + (ex / l) * j * 8);
        for (let k = 0; k < near.length; k++) addLive(near[k], ax, az, ex, ez, l2, l, wide);
      }
    }
    const W = g && g.wrecks && g.wrecks.list;
    if (wreckAt !== frameN || wreckGame !== g || wreckN !== (W ? W.length : 0)) {
      wreckAt = frameN; wreckGame = g; wreckN = W ? W.length : 0; nw = 0;
      for (let i = 0; i < wreckN; i++) {
        const r = W[i].key, v = r && r.v;
        if (!v || !v.obj || !v.u || r.sink >= SOLID || r.man) continue;
        if (D.Crash && D.Crash.isVehicle && !D.Crash.isVehicle(v.u)) continue;
        const d = v.drive, size = D.Crash && D.Crash.size ? D.Crash.size(v.u.type) : d && d.hl ? [d.hl, d.hw] : null;
        if (!size) continue;
        const p = v.obj.position, hd = v.hull || 0, K = wPool[nw] || (wPool[nw] = {});
        nw++;
        K.id = d || r; K.x = p.x; K.z = p.z; K.c = Math.cos(hd); K.n = Math.sin(hd); K.l = size[0]; K.w = size[1];
        K.h = ((v.info && v.info.height) || 2.6) * (1 - (r.sink || 0)); K.u = v.u; K.r = size[0] + size[1];
      }
    }
    for (let i = 0; i < nw; i++) {
      const K = wPool[i], x = K.x - ax, z = K.z - az, t = clamp((x * ex + z * ez) / l2, 0, 1);
      const dx = x - ex * t, dz = z - ez * t, r = wide + K.r;
      if (dx * dx + dz * dz > r * r) continue;
      addHull(K.id, K.x, K.z, K.c, K.n, K.l, K.w, K.h, 0, 1, K.u);
    }
    const now = q.seen;
    if (listAt !== frameN || listGame !== g) {
      listAt = frameN; listGame = g; list.length = 0;
      for (const oq of squads.values()) if (oq.on && oq.clGame === g && oq.clU && oq.clU.hp > 0) list.push(oq);
    }
    for (let k = 0; k < list.length; k++) {
      const oq = list[k], ou = oq.clU;
      if (ou.owner !== owner || oq === q || now - oq.seen > 600) continue;
      const x = oq.px - ax, z = oq.pz - az, t = clamp((x * ex + z * ez) / l2, 0, 1);
      if (Math.abs(x - ex * t) > wide + 14 || Math.abs(z - ez * t) > wide + 14) continue;
      for (let i = 0; i < oq.clS.length; i++) {
        const s = oq.clS[i];
        if (!there(s) || !s.holder.parent || s.holder.parent.parent === null) continue;
        addMan(s.idle, wx(oq, s.idle.x, s.idle.z), wz(oq, s.idle.x, s.idle.z), ax, az, ex, ez, l2, wide);
      }
    }
    const ss = q.clS || (q.trig && q.trig.ss);
    if (ss) for (let i = 0; i < ss.length; i++) if (there(ss[i])) addMan(ss[i].idle, wx(q, ss[i].idle.x, ss[i].idle.z), wz(q, ss[i].idle.x, ss[i].idle.z), ax, az, ex, ez, l2, wide);
  }

  let t1 = 1;
  function box(H, ax, az, ex, ez, k) {
    const dx = ax - H.x, dz = az - H.z, a = dx * H.c + dz * H.n, b = dz * H.c - dx * H.n;
    const da = ex * H.c + ez * H.n, db = ez * H.c - ex * H.n, A = H.l * k, B = H.w * k;
    let t0 = 0;
    t1 = 1;
    if (da > -1e-9 && da < 1e-9) { if (a >= A || a <= -A) return -1; }
    else {
      let p = (-A - a) / da, q = (A - a) / da;
      if (p > q) { const t = p; p = q; q = t; }
      if (p > t0) t0 = p;
      if (q < t1) t1 = q;
      if (t0 >= t1) return -1;
    }
    if (db > -1e-9 && db < 1e-9) { if (b >= B || b <= -B) return -1; }
    else {
      let p = (-B - b) / db, q = (B - b) / db;
      if (p > q) { const t = p; p = q; q = t; }
      if (p > t0) t0 = p;
      if (q < t1) t1 = q;
      if (t0 >= t1) return -1;
    }
    return t0;
  }

  let moving = false;
  /**
   * How badly the line from a to e is blocked: 0 clear, 1 a wreck, 2 a friend, 3 the player's tank.
   * `plan` looks ahead to where men are going and keeps more room.
   */
  function line(m, ax, ay, az, ex, ey, ez, plan, skip, all) {
    const dx = ex - ax, dz = ez - az, l2 = dx * dx + dz * dz || 1, l = Math.sqrt(l2);
    let worst = 0;
    moving = false;
    stats.lines++;
    for (let i = 0; i < nh; i++) {
      const H = hPool[i];
      if (H.id === skip && H.kind !== 1 && H.kind !== 2) continue;
      const x = H.x - ax, z = H.z - az, t = clamp((x * dx + z * dz) / l2, 0, 1), hx = x - dx * t, hz = z - dz * t;
      if (hx * hx + hz * hz > H.r * H.r) continue;
      if (H.kind === 1 && hyp(H.x - ex, H.z - ez) < 3) continue;
      const C = m.cover, own = H.id === skip || (C && C.there && C.o && C.o.id === H.id);
      const s = box(H, ax, az, dx, dz, own ? 0.81 : plan && !narrow ? HULL_WIDE : HULL);
      if (s < 0 || (1 - s) * l < 1) continue;
      if (Math.min(ay + (ey - ay) * s, ay + (ey - ay) * t1) > H.top + 0.2) continue;
      const k = plan && H.moving ? 1 : H.kind;
      if (H.moving) moving = true;
      worst = all ? worst + k : Math.max(worst, k);
      if (!all && worst >= 2) return worst;
    }
    const r = plan && !narrow ? MAN_WIDE : MAN;
    for (let i = 0; i < nm; i++) {
      const M = mPool[i];
      if (M.m === m) continue;
      if (plan && M.moving) continue;
      const x = (plan ? M.gx : M.x) - ax, z = (plan ? M.gz : M.z) - az;
      const t = clamp((x * dx + z * dz) / l2, 0, 1), px = x - dx * t, pz = z - dz * t;
      let hit = t * l < l - 1.4 && px * px + pz * pz < r * r, at = t;
      if (!hit && M.lying && px * px + pz * pz < 2.5) {
        for (let j = -1; j <= 1 && !hit; j += 2) {
          const X = x + M.fx * 0.7 * j, Z = z + M.fz * 0.7 * j, s = clamp((X * dx + Z * dz) / l2, 0, 1);
          const qx = X - dx * s, qz = Z - dz * s;
          if (s > 0 && s * l < l - 1.4 && qx * qx + qz * qz < 0.12) { hit = true; at = s; }
        }
      }
      if (!hit && !plan && M.moving && px * px + pz * pz < 2) {
        const X = x + M.vx * 0.08, Z = z + M.vz * 0.08, s = clamp((X * dx + Z * dz) / l2, 0, 1), qx = X - dx * s, qz = Z - dz * s;
        if (s * l < l - 1.4 && qx * qx + qz * qz < r * r) { hit = true; at = s; }
      }
      if (!hit) continue;
      if (M.top !== M.top) M.top = topOf(M.m);
      if (ay + (ey - ay) * at > M.top + (plan ? 0.05 : 0)) continue;
      if (M.moving) moving = true;
      if (!all) return 2;
      worst += 2;
    }
    return worst;
  }

  // ---------- where he aims ----------

  function chest(s) {
    if (s.lineChest === undefined) s.lineChest = (s.model && s.model.getObjectByName && s.model.getObjectByName('Chest')) || null;
    const b = s.lineChest || s.holder;
    b.updateWorldMatrix(true, false);
    const e = b.matrixWorld.elements;
    aimX = e[12]; aimY = e[13] + (s.lineChest ? 0.05 : 1.1); aimZ = e[14];
  }
  const squads = new Map();
  function drawnOf(e) {
    const q = e && squads.get(e.id);
    return q && q.on && q.clU === e && q.clGame === game ? q : null;
  }
  function enemyOf(u, g) {
    const o = u.order;
    if (!o || o.type !== 'attack' || o.targetId == null || !D.Entities || !D.Entities.getById || !g || !g.units) return null;
    const e = g.buildings ? D.Entities.getById(g, o.targetId) : g.units.find((v) => v.id === o.targetId);
    return e && e.hp > 0 ? e : null;
  }

  /** The target of squad q, in aimX, aimY, aimZ. False when unknown. */
  function aimOf(q, u, g) {
    const R = q.trig, C = q.cover;
    ter = q.ter;
    target = enemyOf(u, g);
    const last = q.clLast, recent = !!last && !!R && q.clock - R.fired < 3.5 && !!last.t && last.t.hp > 0;
    if (!target && recent) target = last.t;
    aimHull = null; na = 0;
    if (R && R.shot) { aimX = R.shot.e.x; aimY = R.shot.e.y; aimZ = R.shot.e.z; if (R.shot.target) target = R.shot.target; }
    else if (R && R.known) { aimX = R.tx; aimZ = R.tz; aimY = ground(aimX, aimZ) + 1.1; }
    else if (C && C.T && C.T.known) { aimX = C.T.x; aimZ = C.T.z; aimY = ground(aimX, aimZ) + 1.1; }
    else return false;
    const o = drawnOf(target);
    if (o) {
      let n = 0, x = 0, y = 0, z = 0;
      for (let i = 0; i < o.clS.length; i++) {
        const s = o.clS[i];
        if (!there(s)) continue;
        const e = s.lineChest && s.lineChest.matrixWorld.elements;
        if (e && s.clChestAt === frameN) { aimX = e[12]; aimY = e[13] + 0.05; aimZ = e[14]; } else { chest(s); s.clChestAt = frameN; }
        x += aimX; y += aimY; z += aimZ; n++;
        if (na < 8) { alts[na * 3] = aimX; alts[na * 3 + 1] = aimY; alts[na * 3 + 2] = aimZ; na++; }
      }
      if (n && !(R && R.shot)) {
        if (recent && last.t === target && last.man && there(last.man)) chest(last.man);
        else { aimX = x / n; aimY = y / n; aimZ = z / n; }
      } else if (R && R.shot) { aimX = R.shot.e.x; aimY = R.shot.e.y; aimZ = R.shot.e.z; }
    } else if (target && target.tileW === undefined) {
      const def = D.config && D.config.units && D.config.units[target.type];
      if (def && def.kind !== 'infantry') {
        aimHull = hullOf(target, target.x * 10, target.y * 10, u.owner);
        if (aimHull) {
          if (!(R && R.shot)) {
            if (recent && last.t === target) { aimX = aimHull.x + last.dx; aimY = ground(aimHull.x, aimHull.z) + last.dy; aimZ = aimHull.z + last.dz; }
            else { aimX = aimHull.x; aimZ = aimHull.z; aimY = ground(aimX, aimZ) + 1.3; }
          }
          hullAlts(aimHull, q.px, q.pz, aimY);
        }
      }
    }
    return true;
  }

  /** The drawn hull of enemy e, or the enemy hull nearest (x, z) when e is unknown. */
  function hullOf(e, x, z, side) {
    if (e && cellsOf === D.FPIdle.hulls) {
      const h = byUnit.get(e);
      if (h && h.unit === e && h.hl && hyp(h.x - x, h.z - z) < 8) return h;
    }
    const near = cell(x, z);
    let best = null, bd = 6;
    for (let i = 0; i < near.length; i++) {
      const h = near[i], u = h.unit;
      if (!u || u.hp <= 0 || !h.hl) continue;
      if (e) { if (u === e) return h; continue; }
      if (u.owner === side) continue;
      const d = hyp(h.x - x, h.z - z);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  /** Other places on hull h that face (x, z). */
  const ALONG = [0.3, -0.3, 0.6, -0.6, 0.85, -0.85];
  function hullAlts(h, x, z, y) {
    const c = Math.cos(h.heading), n = Math.sin(h.heading), dx = x - h.x, dz = z - h.z;
    const a = dx * c + dz * n, b = dz * c - dx * n, l = hyp(a, b) || 1, ux = a / l, uz = b / l;
    const L = h.hl * 0.85, W = h.hw * 0.8, ext = Math.abs(uz) * L + Math.abs(ux) * W;
    const top = ground(h.x, h.z) + (HEIGHT[h.unit.type] || 2.6) * 0.7, hy = Math.min(y, top);
    na = 0;
    for (let i = 0; i < ALONG.length; i++) {
      const k = ALONG[i] * ext, ox = -uz * k, oz = ux * k;
      let s = 1e9;
      if (Math.abs(ux) > 1e-6) s = ((ux > 0 ? L : -L) - ox) / ux;
      if (Math.abs(uz) > 1e-6) s = Math.min(s, ((uz > 0 ? W : -W) - oz) / uz);
      const pa = ox + ux * s, pb = oz + uz * s;
      alts[na * 3] = h.x + pa * c - pb * n; alts[na * 3 + 1] = hy; alts[na * 3 + 2] = h.z + pa * n + pb * c;
      na++;
    }
  }
  function altClear(m, ax, ay, az, plan, skip) {
    for (let i = 0; i < na; i++) if (!line(m, ax, ay, az, alts[i * 3], alts[i * 3 + 1], alts[i * 3 + 2], plan, skip, false)) return true;
    return false;
  }

  /** Where the barrel of m would be, were he standing at (x, z). */
  const tip = { x: 0, y: 0, z: 0 };
  function tipAt(m, q, x, z, tx, tz, h) {
    const dx = tx - x, dz = tz - z, l = hyp(dx, dz) || 1, fx = dx / l, fz = dz / l;
    const C = m.cover, side = C && C.there && C.side ? (C.side > 0 ? 0.12 : -0.28) : -0.12;
    tip.x = x + fx * 0.8 + fz * side; tip.z = z + fz * 0.8 - fx * side;
    if (h === undefined) {
      const F = m.fight, G = F && F.gnd;
      h = G && G.u > 0.5 ? 0.35 : F && F.on ? 1.4 - 0.45 * (F.down || 0) : 1.4;
      if (m.cl && m.cl.h > 0 && !!m.cl.lay === !!(G && G.u > 0.5)) h = m.cl.h;
    }
    tip.y = ground(x, z) + h;
    return tip;
  }

  function of(m) {
    return m.cl || (m.cl = { shut: 0, go: false, on: false, x: 0, z: 0, v: 0, bad: 0, cool: 0, h: 0, wait: 0, t: 0, cov: 0, side: 0, wx: 0, wz: 0, went: 0, none: false, hope: false, lay: false, here: 0, home: false, free: 0, tried: false });
  }
  function reset(m) {
    const A = m && m.cl;
    if (!A) return;
    A.go = A.on = A.none = A.hope = A.lay = A.home = A.tried = false;
    A.shut = A.v = A.bad = A.cool = A.h = A.wait = A.t = A.cov = A.side = A.wx = A.wz = A.went = A.here = A.free = 0;
  }

  function surveySquad(q, u, g, wide) {
    if (looked === q && lookedAt === tick && lookedW >= wide) return true;
    if (!aimOf(q, u, g)) return false;
    tx0 = aimX; ty0 = aimY; tz0 = aimZ;
    survey(q, u, g, q.px, q.pz, tx0, tz0, wide);
    looked = q; lookedAt = tick; lookedW = wide;
    return true;
  }

  // ---------- who fires ----------

  let leadShut = 0, bestShut = 0, shutOf = 0, bestMoving = false;
  function shut(m, q, R, e) {
    const b = kit.barrel(m, q);
    return line(m, b.x, b.y, b.z, e.x, e.y, e.z, false, null, false);
  }
  function surveyShot(R, S) {
    const q = R.q;
    if (looked === S && lookedAt === tick) return;
    if (S.target === null && S.hit === 'armor' && !(S.on && S.on.wall) && !S.clHull) {
      const h = hullOf(null, S.e.x, S.e.z, R.u.owner);
      if (h) S.clHull = h;
    }
    target = S.target || (S.clHull && S.clHull.unit) || enemyOf(R.u, R.game);
    let x = q.px, z = q.pz;
    const ss = R.ss;
    let n = 0, sx = 0, sz = 0;
    for (let i = 0; i < ss.length; i++) if (there(ss[i])) { sx += wx(q, ss[i].idle.x, ss[i].idle.z); sz += wz(q, ss[i].idle.x, ss[i].idle.z); n++; }
    if (n) { x = sx / n; z = sz / n; }
    let w = 5;
    for (let i = 0; i < ss.length; i++) if (there(ss[i])) w = Math.max(w, hyp(wx(q, ss[i].idle.x, ss[i].idle.z) - x, wz(q, ss[i].idle.z) - z) + 2);
    survey(q, R.u, R.game, x, z, S.e.x, S.e.z, w);
    looked = S; lookedAt = tick;
  }

  function remember(R, S) {
    const q = R.q, L = q.clLast || (q.clLast = { t: null, man: null, dx: 0, dy: 0, dz: 0 });
    const t = S.target || (S.clHull && S.clHull.unit) || null;
    if (L.t !== t) q.clLook = Math.min(q.clLook || 0, 0.1);
    L.t = t; L.man = S.man; L.dx = L.dz = 0; L.dy = 1.3;
    if (t && S.hit === 'armor') {
      const h = S.clHull || hullOf(t, S.e.x, S.e.z, R.u.owner);
      if (h) { L.dx = S.e.x - h.x; L.dz = S.e.z - h.z; L.dy = S.e.y - ground(h.x, h.z); }
    }
  }

  function pick(R, S, loose) {
    const q = R.q, ss = R.ss;
    let best = null, bs = 1e9;
    leadShut = bestShut = 0;
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle;
      if (!m || kit.unable(m, q, S.e.x, S.e.z, loose)) continue;
      let sc = i * 0.2;
      const g = m.dodge && m.dodge.on ? m.dodge : null;
      if ((m.trigSp || 0) > 1.8 || (g ? g.go : q.moving)) sc += 1;
      if (m.fight && m.fight.act) sc += 0.1;
      if (sc >= bs && i) continue;
      const no = shut(m, q, R, S.e);
      if (no) sc += 3 + no;
      else if (m.cl && m.cl.go) sc += 0.1;
      if (!i) leadShut = no;
      if (sc < bs) { bs = sc; best = m; bestShut = no; bestMoving = moving; }
    }
    return best;
  }

  function moveEnd(S, x, y, z) {
    const dx = x - S.e.x, dy = y - S.e.y, dz = z - S.e.z;
    S.e.x = x; S.e.y = y; S.e.z = z;
    S.e0.x += dx; S.e0.y += dy; S.e0.z += dz;
    if (S.on && S.on.man) { S.on.man.x = x; S.on.man.y = y; S.on.man.z = z; }
    if (S.B) { S.B.x += dx; S.B.y += dy; S.B.z += dz; }
  }

  /** Another drawn man of the same squad, or another spot on the same hull, that a ready man can reach. */
  function elsewhere(R, S, loose) {
    const q = R.q, on = S.on;
    if (!on || !S.split) return null;
    const x0 = S.e.x, y0 = S.e.y, z0 = S.e.z;
    if (on.man) {
      if (S.kill) return null;
      const o = drawnOf(S.target);
      if (!o) return null;
      for (let j = 0; j < o.clS.length; j++) {
        const s = o.clS[j];
        if (s === S.man || !there(s)) continue;
        chest(s);
        const x = aimX, y = aimY, z = aimZ;
        if (hyp(x - x0, z - z0) < 0.3) continue;
        S.e.x = x; S.e.y = y; S.e.z = z;
        const m = pick(R, S, loose);
        S.e.x = x0; S.e.y = y0; S.e.z = z0;
        if (m && !bestShut) { moveEnd(S, x, y, z); S.man = s; return m; }
      }
      return null;
    }
    const P = on.spots;
    if (P && P.length > 1) {
      for (let j = 1; j < P.length; j++) {
        const p = P[j];
        S.e.x = p.x; S.e.y = p.y; S.e.z = p.z;
        const m = pick(R, S, loose);
        S.e.x = x0; S.e.y = y0; S.e.z = z0;
        if (m && !bestShut) {
          const a = P[0];
          P[0] = p; P[j] = a;
          moveEnd(S, p.x, p.y, p.z);
          return m;
        }
      }
    }
    if (S.hit !== 'armor' || on.wall || on.own) return null;
    const h = S.clHull || hullOf(S.target, x0, z0, R.u.owner);
    if (!h) return null;
    hullAlts(h, q.px, q.pz, y0);
    for (let j = 0; j < na; j++) {
      const x = alts[j * 3], y = alts[j * 3 + 1], z = alts[j * 3 + 2];
      if (hyp(x - x0, z - z0) < 0.3) continue;
      S.e.x = x; S.e.y = y; S.e.z = z;
      const m = pick(R, S, loose);
      S.e.x = x0; S.e.y = y0; S.e.z = z0;
      if (!m || bestShut) continue;
      const b = kit.barrel(m, q), l = hyp(b.x - x, b.z - z) || 1, nx = (b.x - x) / l, nz = (b.z - z) / l;
      moveEnd(S, x, y, z);
      if (P && P.length) {
        const px = P[0].x, py = P[0].y, pz = P[0].z;
        for (let k = 0; k < P.length; k++) {
          const p = P[k];
          p.x = x + (p.x - px) * 0.3; p.y = y + (p.y - py) * 0.3; p.z = z + (p.z - pz) * 0.3;
          p.nx = nx; p.nz = nz;
        }
      } else {
        if (S.heavy && on.x !== undefined) { on.x = x; on.y = y; on.z = z; on.nx = nx; on.nz = nz; }
        for (let k = 0; k < S.ends.length; k++) { S.ends[k].x += x - x0; S.ends[k].y += y - y0; S.ends[k].z += z - z0; }
      }
      return m;
    }
    return null;
  }

  /** Whether a clear line may open within a moment. */
  function hope(R, S) {
    const q = R.q;
    for (let i = 0; i < R.ss.length; i++) {
      const m = R.ss[i].idle;
      if (!m || !there(R.ss[i])) continue;
      const A = m.cl;
      if (A && A.go) return true;
      if (m.cover && m.cover.there && m.cover.shift) return true;
      const why = kit.unable(m, q, S.e.x, S.e.z, false);
      if (why && why !== 'shock' && why !== 'flee' && why !== 'rest' && why !== 'dive' && !shut(m, q, R, S.e)) return true;
      if ((m.trigSp || 0) > 1.2 && why !== 'shock' && why !== 'flee') return true;
      if (!why && A && A.shut && A.hope) return true;
    }
    return false;
  }

  /** The man who fires round S. `shutOf` tells whether his line is blocked. */
  function choose(R, S, loose, early) {
    if (!kit) kit = D.FPTrigger;
    if (game !== R.game) { game = R.game; squads.clear(); listAt = -1; }
    if (!early && !loose) {
      let any = false;
      for (let i = 0; i < R.ss.length && !any; i++) any = !!R.ss[i].idle && !kit.unable(R.ss[i].idle, R.q, S.e.x, S.e.z, true);
      if (!any) { shutOf = bestShut = 0; return null; }
    }
    surveyShot(R, S);
    if (S.on && S.on.man && !S.man && !early) {
      const o = drawnOf(S.target);
      if (o) for (let j = 0; j < o.clS.length; j++) {
        if (!there(o.clS[j])) continue;
        chest(o.clS[j]);
        if (Math.abs(aimX - S.e.x) + Math.abs(aimZ - S.e.z) < 0.5) { S.man = o.clS[j]; break; }
      }
    }
    let m = pick(R, S, loose);
    const now = S.kill || !S.split;
    if (!m && now && !loose) { loose = true; m = pick(R, S, true); }
    shutOf = bestShut;
    if (m && !bestShut) { if (m.i && leadShut && !early) stats.mate++; if (!early) remember(R, S); return m; }
    const was = m, wasShut = bestShut, wasMoving = bestMoving;
    if (!early && was) {
      const o = elsewhere(R, S, loose);
      if (o) { shutOf = 0; stats.other++; remember(R, S); return o; }
    }
    if (was && !loose) {
      const k = pick(R, S, true);
      if (k && !bestShut) { shutOf = 0; if (!early) { stats.mate++; remember(R, S); } return k; }
      if (!early && !now) {
        const o = elsewhere(R, S, true);
        if (o) { shutOf = 0; stats.other++; remember(R, S); return o; }
      }
    }
    if (!early) remember(R, S);
    shutOf = wasShut;
    bestMoving = wasMoving;
    return was;
  }

  /** Called once the inset has drawn its round. True when the round should wait. */
  function holds(R, S) {
    if (!shutOf || S.kill || !S.split || R.u.hp <= 0) return false;
    if (S.on && S.on.man && !S.man && drawnOf(S.target)) { stats.forced++; return false; }
    for (let i = 0; i < R.ss.length; i++) {
      const m = R.ss[i].idle;
      if (!m || !m.cl) continue;
      m.cl.shut = m.cl.here = shut(m, R.q, R, S.e);
      m.cl.bad = Math.max(m.cl.bad, 0.5);
      if (!m.cl.none && !m.cl.on) m.cl.cool = 0;
    }
    R.q.clLook = 0;
    if (failing(R, S, S.shooter) || (!bestMoving && !hope(R, S))) { stats.forced++; return false; }
    S.cl = true; S.clBy = S.shooter; S.clT = S.t;
    stats.waited++;
    return true;
  }

  /** Whether the man ready now is about to be unable, so that waiting would lose the round. */
  function failing(R, S, m) {
    const G = m.fight && m.fight.gnd, C = m.cover;
    if (G && ((G.want && G.u <= 0) || (!G.want && G.u > 0))) return true;
    if (C && (C.duckFor > 0 || (C.on && !C.there && C.wait < 0.1))) return true;
    return !!kit.unable(m, R.q, S.e.x, S.e.z, false) || (S.target && S.target.hp < S.target.maxHp * 0.15);
  }

  /** For a waiting round: the man to fire it now, or null. */
  function waiting(R, S, loose, hold) {
    if (S.cl && S.t - S.clT < WAIT && S.t < hold - 0.2 && S.clN > 0) {
      S.clN--;
      if (!failing(R, S, S.clBy)) return null;
    }
    S.clN = 4;
    let m = choose(R, S, loose);
    if (!m && S.cl && !loose) m = choose(R, S, true);
    if (!m) return null;
    if (!shutOf) { if (S.cl) stats.opened++; return m; }
    const passing = bestMoving;
    if (!S.cl) {
      if (S.t < hold * 0.6 && hold - S.t > 0.25 && !(S.on && S.on.man && !S.man && drawnOf(S.target)) && (passing || hope(R, S))) { S.cl = true; S.clBy = m; S.clT = S.t; stats.waited++; return null; }
      stats.forced++;
      return m;
    }
    S.clBy = m;
    if (S.t - S.clT < WAIT && S.t < hold - 0.2 && !failing(R, S, m) && (passing || hope(R, S) || S.t - S.clT < 0.1)) return null;
    stats.forced++;
    return m;
  }

  // ---------- stepping aside ----------

  function gap(h, x, z) {
    const dx = x - h.x, dz = z - h.z, a = Math.abs(dx * h.c + dz * h.n) - h.l, b = Math.abs(dz * h.c - dx * h.n) - h.w;
    return a > 0 || b > 0 ? hyp(a > 0 ? a : 0, b > 0 ? b : 0) : a > b ? a : b;
  }
  function hullAt(x, z, r) {
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i], v = Math.abs(h.v);
      if (gap(h, x, z) < (v > 1.5 ? 2 : r)) return true;
      if (v > 1.5) {
        const dx = x - h.x, dz = z - h.z, a = (dx * h.c + dz * h.n) * (h.v < 0 ? -1 : 1), b = Math.abs(dz * h.c - dx * h.n);
        if (a > -h.l && a < h.l + 2 + Math.min(v, 10) * 0.8 && b < h.w + 1.4) return true;
      }
    }
    return false;
  }
  const onDead = (x, z, r) => !!D.FPApart && D.FPApart.on && D.FPApart.dead > 0 && D.FPApart.onDead(x, z, r);

  const nPool = [];
  let nn = 0;
  function neighbours(x, z, r) {
    nn = 0;
    if (!folk) return;
    for (const f of folk) {
      if (f.baked || Math.abs(f.x - x) > r || Math.abs(f.z - z) > r) continue;
      const o = f.m, h = o.s.holder;
      if (o.gone || !h.visible || squadQ.seen - f.at > 400) continue;
      const q = o.ss[0].squadIdle;
      if (!q || !q.on || !h.parent || h.parent.parent === null || (q.clGame && q.clGame !== game)) continue;
      const u = unitOf(q);
      if (u && u.hp <= 0) continue;
      const N = nPool[nn] || (nPool[nn] = {});
      nn++;
      const C = o.cover, g = o.dodge && o.dodge.on ? o.dodge : null, G = o.fight && o.fight.gnd;
      N.m = o; N.x = f.x; N.z = f.z; N.gx = f.x; N.gz = f.z;
      if (C && C.on) { N.gx = C.x; N.gz = C.z; }
      else if (o.cl && o.cl.go) { N.gx = o.cl.x; N.gz = o.cl.z; }
      else if (g && !g.rock && !q.moving && !o.plant) { N.gx = g.tx; N.gz = g.tz; }
      N.lying = !!G && G.u > 0.3;
      const a = q.yaw + o.yaw;
      N.fx = -Math.sin(a); N.fz = -Math.cos(a);
      N.q = q; N.u = u;
    }
  }

  const apartOk = (m, px, pz, x, z) => !D.FPApart || !D.FPApart.on || !D.FPApart.roomFor || D.FPApart.roomFor(m, px, pz, x, z);

  /** Whether a man may stand at (x, z), and get there straight from (px, pz). */
  function room(m, px, pz, x, z) {
    if (hullAt(x, z, 1.2) || onDead(x, z, 0.75) || !apartOk(m, px, pz, x, z)) return false;
    const map = game && game.map;
    if (map && map.blocked && D.Map && D.Map.isWalkable && !D.Map.isWalkable(map, Math.floor(x / 10), Math.floor(z / 10))) return false;
    if (stones.length && D.FPDetour && D.FPDetour.blocked(stones, x, z, 0.45)) return false;
    const ex = x - px, ez = z - pz, l2 = ex * ex + ez * ez || 1, l = Math.sqrt(l2), n = Math.ceil(l / 0.5);
    for (let i = 1; i < n; i++) {
      const X = px + (ex * i) / n, Z = pz + (ez * i) / n;
      for (let k = 0; k < hulls.length; k++) {
        const h = hulls[k], d = gap(h, X, Z);
        if (d < 0.6 && d < gap(h, px, pz) - 0.01) return false;
        if (d < 0.4 && d < gap(h, px, pz) + 0.01) return false;
      }
      if (stones.length && D.FPDetour && D.FPDetour.blocked(stones, X, Z, 0.3)) return false;
      if (onDead(X, Z, 0.5)) return false;
    }
    for (let i = 0; i < nn; i++) {
      const N = nPool[i];
      if (N.m === m) continue;
      const r = N.lying ? 1.5 : 1.0;
      if (hyp(N.x - x, N.z - z) < r || hyp(N.gx - x, N.gz - z) < r) return false;
      const t = clamp(((N.x - px) * ex + (N.z - pz) * ez) / l2, 0, 1), d = hyp(N.x - px - ex * t, N.z - pz - ez * t);
      if (d < (N.lying ? 1.1 : 0.85) && d < hyp(N.x - px, N.z - pz) - 0.05) return false;
    }
    if (ter && ter.heightAt && Math.abs(ter.heightAt(x, z) - ter.heightAt(px, pz)) > 0.4 * l + 0.2) return false;
    return true;
  }

  /** Whether standing at (x, z) would shut the line of a friend behind. */
  function masks(m, x, z) {
    for (let i = 0; i < nn; i++) {
      const N = nPool[i], R = N.q.trig;
      if (N.m === m || !R || !R.known || !N.q.fight || !N.u || N.u.owner !== owner) continue;
      if (N.m.cl && N.m.cl.shut) continue;
      const ex = R.tx - N.gx, ez = R.tz - N.gz, l2 = ex * ex + ez * ez || 1, l = Math.sqrt(l2);
      const t = ((x - N.gx) * ex + (z - N.gz) * ez) / l2;
      if (t <= 0 || t * l > l - 1.4) continue;
      if (hyp(N.gx + ex * t - x, N.gz + ez * t - z) < 0.6) return true;
    }
    return false;
  }

  const STEPS = [0.4, 0.7, 1.0, 1.25, SHIFT], WAYS = [0, 0.45, -0.45];
  const WC = WAYS.map(Math.cos), WS = WAYS.map(Math.sin);
  /** A spot a short way off with a clear line. */
  function find(m, q, px, pz, most) {
    const dx = tx0 - px, dz = tz0 - pz, l = hyp(dx, dz) || 1, fx = dx / l, fz = dz / l;
    const hx = wx(q, m.homeX, m.homeZ), hz = wz(q, m.homeX, m.homeZ);
    const leash = Math.max(LEASH, hyp(px - hx, pz - hz));
    const A = of(m), first = A.side || (m.i ? 1 : -1);
    neighbours(px, pz, 8);
    let ok = false;
    for (let pass = 0; pass < 2 && !ok; pass++) {
      narrow = pass === 1;
      for (let i = 0; i < STEPS.length; i++) {
        const r = STEPS[i];
        if (r > most) break;
        let best = 1e9;
        for (let w = 0; w < 3; w++) for (let k = 0; k < 2; k++) {
          const s = k ? -first : first, c = WC[w], n = WS[w];
          const ux = -fz * s * c + fx * n, uz = fx * s * c + fz * n;
          if (A.went > 0 && ux * A.wx + uz * A.wz < 0.3) continue;
          const x = px + ux * r, z = pz + uz * r;
          const off = hyp(x - hx, z - hz);
          if (off > leash) continue;
          let cost = off * 0.4 + (w ? 0.3 : 0) + k * 0.1;
          if (cost >= best) continue;
          tipAt(m, q, x, z, tx0, tz0);
          if (line(m, tip.x, tip.y, tip.z, tx0, ty0, tz0, true, null, false)) {
            if (!pass || !altClear(m, tip.x, tip.y, tip.z, true, null)) continue;
            cost += 0.4;
            if (cost >= best) continue;
          }
          if (!room(m, px, pz, x, z) || masks(m, x, z)) continue;
          best = cost; out.x = x; out.z = z; out.s = s;
        }
        if (best < 1e9) { ok = true; break; }
      }
    }
    narrow = false;
    return ok;
  }

  // ---------- per squad ----------

  function squad(ss, q, u, g, root, H, L, F, dt, fresh, far) {
    if (!kit) kit = D.FPTrigger;
    folk = F; hulls = H; stones = L; squadQ = q;
    if (game !== g) { game = g; squads.clear(); listAt = -1; }
    if (q.clU !== u || q.clGame !== g || squads.get(u.id) !== q) { q.clU = u; q.clGame = g; squads.set(u.id, q); listAt = -1; }
    q.clS = ss;
    looked = null;
    tick++;
    if (q.clFrame === frameN) frameN++;
    q.clFrame = frameN; q.clFar = far === undefined ? q.dist : far;
    if (fresh) { listAt = -1; q.clLook = 0; q.clShut = false; q.clLast = null; for (let i = 0; i < ss.length; i++) reset(ss[i].idle); }
    if (u.pilot || q.clFar > NEAR || (!q.fight && !(q.trig && q.trig.shot))) {
      q.clShut = false;
      if (q.clFar > NEAR) stats.skipped++;
      for (let i = 0; i < ss.length; i++) {
        const A = ss[i].idle && ss[i].idle.cl;
        if (!A) continue;
        A.shut = A.here = 0; A.hope = false;
        if (A.go) stop(ss[i].idle, A);
        if (A.on && !ss[i].idle.plant) { A.on = false; A.went = 0; A.side = 0; A.cool = Math.max(A.cool, 5); A.tried = false; }
      }
      return;
    }
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle, A = of(m);
      if (A.cool > 0) A.cool -= dt;
      if (A.shut) A.bad += dt; else A.bad = Math.max(0, A.bad - dt * 2);
      if (A.go && !m.plant) stop(m, A);
      if (A.on && !m.plant) { A.on = false; A.went = 0; A.side = 0; A.cool = Math.max(A.cool, 5); A.tried = false; }
      if (m.cover && m.cover.on) A.cov = A.shut ? A.cov + dt : 0; else A.cov = 0;
      if (A.go) {
        const G = m.fight && m.fight.gnd;
        if ((m.shock && (m.shock.on || m.shock.held)) || (G && G.u > 0.05)) stop(m, A);
      }
    }
    if (q.clLook > 0) { q.clLook -= dt; return; }
    q.clLook = 0.4 + (u.id % 5) * 0.02;
    if (!surveySquad(q, u, g, 7)) { q.clShut = false; return; }
    let any = false;
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle, A = m.cl;
      if (!there(ss[i])) { A.shut = A.here = 0; continue; }
      const x = wx(q, m.x, m.z), z = wz(q, m.x, m.z);
      const F2 = m.fight, G = F2 && F2.gnd;
      if (kit) {
        const b = kit.barrel(m, q), h = b.y - ground(x, z);
        if (F2 && F2.w > 0.6 && !F2.act && h > 0.2 && h < 1.8 && !(m.cover && m.cover.duck > 0.2)) A.h = h;
        A.lay = !!(G && G.u > 0.5);
        const C = m.cover;
        if (C && C.on && (!C.there || C.duck > 0.2)) {
          const side = C.side ? (C.side > 0 ? 0.12 : -0.28) : -0.12, dx = tx0 - C.x, dz = tz0 - C.z, l = hyp(dx, dz) || 1;
          const bx = C.x + (dx * 0.8 + dz * side) / l, by = ground(C.x, C.z) + 1.15, bz = C.z + (dz * 0.8 - dx * side) / l;
          A.shut = line(m, bx, by, bz, tx0, ty0, tz0, false, C.o.id, false);
          if (A.shut && altClear(m, bx, by, bz, false, C.o.id)) A.shut = 0;
          A.here = C.there ? A.shut : line(m, b.x, b.y, b.z, tx0, ty0, tz0, false, null, false);
          if (A.here && !C.there && altClear(m, b.x, b.y, b.z, false, null)) A.here = 0;
        } else {
          A.shut = line(m, b.x, b.y, b.z, tx0, ty0, tz0, false, null, false);
          if (A.shut && altClear(m, b.x, b.y, b.z, false, null)) A.shut = 0;
          A.here = A.shut;
        }
      } else {
        tipAt(m, q, x, z, tx0, tz0);
        A.shut = A.here = line(m, tip.x, tip.y, tip.z, tx0, ty0, tz0, false, null, false);
      }
      A.hope = !!(m.plant && !(G && G.u > 0.05) && A.cool <= 0 && !A.none && !A.on) || !!(m.cover && m.cover.there && !A.none && !(m.cover.out > 0));
      if (A.shut) any = true; else A.none = false;
    }
    const lead = ss[0].idle;
    q.clShut = !!(lead.cl && lead.cl.here) || !!(lead.cl && lead.cl.go);
    // He keeps the spot he stepped to while he holds his ground, so that he never goes back and forth.
    if (!any) { q.clLook += 0.4; return; }
    let stuck = true, movable = false;
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle, A = m.cl;
      if (!A.shut || !there(ss[i])) continue;
      if (!A.none) stuck = false;
      if (A.hope || A.go) movable = true;
      if (!m.plant || A.go || A.cool > 0 || A.tried) continue;
      if (m.hold || m.low > 0.05 || (m.shock && (m.shock.on || m.shock.held)) || (m.apart && m.apart.jam)) continue;
      const F2 = m.fight, G = F2 && F2.gnd;
      if (G && (G.u > 0 || G.want)) continue;
      if (D.FPCover && D.FPCover.seeking && D.FPCover.seeking(m, q) && A.bad < 0.8) continue;
            if (A.bad < 0.3) continue;
      const px = m.dodge.x, pz = m.dodge.z, most = SHIFT - A.went;
      if (most >= 0.4 && find(m, q, px, pz, most)) {
        const l = hyp(out.x - px, out.z - pz) || 1;
        A.go = A.on = A.tried = true; A.x = out.x; A.z = out.z; A.v = 0; A.t = 0; A.side = out.s; A.none = false; A.free = 0;
        A.wx = (out.x - px) / l; A.wz = (out.z - pz) / l; A.went += l;
        A.wait = F2 && F2.down > 0.3 ? 0.15 : 0;
        stats.steps++;
        for (let k = 0; k < nm; k++) if (mPool[k].m === m) { mPool[k].gx = A.x; mPool[k].gz = A.z; }
      } else { A.cool = 2; A.none = true; A.hope = false; }
    }
    if (stuck) q.clLook += 0.4;
    else if (!movable) q.clLook += 0.3;
  }

  function stop(m, A) {
    A.go = false; A.v = 0; A.cool = Math.max(A.cool, 3);
    const g = m.dodge;
    if (m.plant && g && g.on) { m.plant.x = g.x; m.plant.z = g.z; g.vx = g.vz = 0; g.tx = g.x; g.tz = g.z; }
  }

  /** Sidestep, still facing the enemy. True while he is on his way. */
  function step(m, q, g, dt) {
    const A = m.cl;
    if (!A || !A.go) return false;
    const dx = A.x - g.x, dz = A.z - g.z, d = hyp(dx, dz);
    A.t += dt;
    if (A.wait > 0) { A.wait -= dt; g.vx = g.vz = 0; return true; }
    if (A.t > 3 || d > SHIFT + 0.3 || (hullAt(g.x + (dx / (d || 1)) * 0.4, g.z + (dz / (d || 1)) * 0.4, 0.6) && !hullAt(g.x, g.z, 0.6))) { stop(m, A); return false; }
    if (!apartOk(m, g.x, g.z, A.x, A.z)) { stop(m, A); return false; }
    if (folk) for (const f of folk) {
      if (f.m === m || f.baked || Math.abs(f.x - g.x) > 1.2 || Math.abs(f.z - g.z) > 1.2 || f.m.gone || !f.m.s.holder.visible || q.seen - f.at > 400) continue;
      const x = f.x - g.x, z = f.z - g.z;
      if (hyp(x, z) < 0.85 && x * dx + z * dz > 0) { stop(m, A); return false; }
    }
    const want = Math.min(PACE, 0.3 + d * 3);
    A.v = A.v < want ? Math.min(want, A.v + dt * 5) : Math.max(want, A.v - dt * 5);
    const st = A.v * dt;
    if (st >= d || d < 0.01) { g.x = A.x; g.z = A.z; stop(m, A); q.clLook = 0; return false; }
    g.x += (dx / d) * st; g.z += (dz / d) * st;
    const v = Math.min(A.v, (d - st) / 0.25);
    g.vx = (dx / d) * v; g.vz = (dz / d) * v;
    g.tx = g.x; g.tz = g.z; g.sp = 0; g.go = false;
    m.plant.x = g.x; m.plant.z = g.z;
    return true;
  }
  const stepping = (m) => (m.cl && m.cl.go && m.plant ? clamp(m.cl.v / 0.7, 0.4, 1) : 0);
  /** Whether man m is stepping aside for a clear line, in the open or in cover. */
  const sidling = (m) => (!!m.cl && m.cl.go && !!m.plant) || (!!m.cover && m.cover.there && m.cover.shift && m.cover.out > 0);

  // ---------- cover ----------

  let coverOk = false;
  /** Before cover is chosen for squad q. */
  function coverBegin(q, T) {
    coverOk = false;
    if (!q.clU || q.clU.pilot || q !== squadQ || q.clFar > NEAR) return false;
    if (!surveySquad(q, q.clU, q.clGame, 10)) {
      target = enemyOf(q.clU, game); ter = q.ter; na = 0;
      tx0 = T.x; tz0 = T.z; ty0 = ground(T.x, T.z) + 1.1;
      survey(q, q.clU, game, q.px, q.pz, tx0, tz0, 10);
      looked = null;
    }
    neighbours(q.px, q.pz, 12);
    coverOk = true;
    return true;
  }
  /** What a blocked line costs a cover spot. */
  function coverCost(m, o, x, z, side) {
    if (!coverOk) return 0;
    const dx = tx0 - x, dz = tz0 - z, l = hyp(dx, dz) || 1, b = side ? (side > 0 ? 0.12 : -0.28) : -0.12;
    const bx = x + (dx * 0.8 + dz * b) / l, by = ground(x, z) + 1.15, bz = z + (dz * 0.8 - dx * b) / l;
    const k = line(m, bx, by, bz, tx0, ty0, tz0, true, o.id, false);
    const shut = k && !altClear(m, bx, by, bz, true, o.id);
    return (shut ? 6 : k ? 1 : 0) + (masks(m, x, z) ? 1 : 0);
  }
  /** Whether the line from (x, z) past cover o is clear. */
  function coverClear(m, o, x, z, side, wide) {
    if (!coverOk) return true;
    const dx = tx0 - x, dz = tz0 - z, l = hyp(dx, dz) || 1, b = side ? (side > 0 ? 0.12 : -0.28) : -0.12;
    const bx = x + (dx * 0.8 + dz * b) / l, by = ground(x, z) + 1.15, bz = z + (dz * 0.8 - dx * b) / l;
    return !line(m, bx, by, bz, tx0, ty0, tz0, !!wide, o.id, false) || altClear(m, bx, by, bz, !!wide, o.id);
  }

  function mateClear(m, q) {
    const ss = q.clS;
    for (let i = 0; i < ss.length; i++) {
      const o = ss[i].idle;
      if (o && o !== m && o.cl && there(ss[i]) && ((!o.cl.shut && !o.cl.here) || o.cl.go) && !(o.shock && o.shock.on)) return true;
    }
    return false;
  }
  /** Whether it is time to look for a clear line from cover. */
  function coverLook(m, q) {
    const A = m.cl;
    if (A.cov < 0.4 || A.cool > 0 || q.clFar > NEAR) return false;
    A.cool = 2;
    A.none = true; A.hope = false;
    return true;
  }
  /** Whether a step out of cover keeps clear of other men. */
  function coverRoom(m, px, pz, x, z) {
    for (let i = 0; i < nn; i++) {
      const N = nPool[i];
      if (N.m === m) continue;
      const r = N.lying ? 1.5 : 1.0;
      if (hyp(N.x - x, N.z - z) < r || hyp(N.gx - x, N.gz - z) < r) return false;
    }
    return !D.FPApart || !D.FPApart.on || !D.FPApart.roomFor || D.FPApart.roomFor(m, px, pz, x, z, true);
  }

  function bind(k) { kit = k; }
  function clear() { squads.clear(); cells.clear(); byUnit.clear(); list.length = 0; listAt = -1; nh = nm = nn = 0; looked = null; game = null; folk = null; squadQ = null; wreckAt = -1; wreckGame = null; }
  function frame() { tick++; frameN++; }
  const spare = (q) => !!q.clShut;
  const shutFor = (m) => !!m.cl && !!m.cl.here;
  const reaches = (q) => !(q.clFar > FAR);

  const api = (D.FPClearLine = {
    on: true, stats, live, bind, frame, clear, squad, choose, holds, waiting, step, stepping, sidling, reset, spare, reaches,
    coverBegin, coverCost, coverClear, coverLook, coverRoom, shutFor,
    get shut() { return shutOf; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
