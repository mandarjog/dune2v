/* global Dune2 */
/**
 * How a soldier in the tank view goes down, given what killed him. A man shot
 * falls away along the line of fire, a shell throws him off his feet, and a
 * runner pitches forwards with his momentum. Each fall is worked out once, when
 * he dies, into a table of poses that D.FPSoldiers plays back. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const UP = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
  const NB = UP.length, HZ = 30, TILE = 10;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const sm = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const coin = () => (Math.random() < 0.5 ? -1 : 1);

  // ---------- what killed him ----------

  const seen = { game: null, shells: [], tail: null, n: -1, tick: null, at: -1e9 };

  /** Called as squads animate. Remembers shells in flight, which are gone by the time they kill. */
  function watch(ss, u, game) {
    const lead = ss[0];
    if (!lead || !game) return;
    if (lead.unit !== u || lead.field !== game) { lead.unit = u; lead.field = game; }
    if (seen.game !== game) { seen.game = game; seen.shells.length = 0; seen.n = -1; seen.tick = null; }
    const P = game.projectiles;
    if (!P) return;
    const tail = P[P.length - 1];
    if (P.length === seen.n && tail === seen.tail && game.tick === seen.tick && game.tick !== undefined) return;
    if (game.tick === undefined) { const now = performance.now(); if (now - seen.at < 30 && tail === seen.tail) return; seen.at = now; }
    seen.n = P.length; seen.tail = tail; seen.tick = game.tick;
    const L = seen.shells;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      let e = null;
      for (let j = L.length - 1; j >= 0; j--) if (L[j].id === p.id) { e = L[j]; break; }
      const dx = p.tx - p.x, dy = p.ty - p.y, l = Math.hypot(dx, dy);
      if (!e) { if (l < 1e-3) continue; L.push((e = { id: p.id, p, target: p.targetId, ground: !!p.ground })); }
      if (l > 0.05) { e.dx = dx / l; e.dz = dy / l; }
      e.tx = p.tx; e.ty = p.ty;
    }
    if (L.length > 48) L.splice(0, L.length - 48);
  }

  function line(f, kind, power) {
    const dx = f.x1 - f.x0, dz = f.y1 - f.y0, l = Math.hypot(dx, dz);
    if (l < 1e-4) return null;
    return { kind, power, dx: dx / l, dz: dz / l, x: f.x1 * TILE, z: f.y1 * TILE };
  }
  const shot = (f) => (f.wk === 'rocket' ? line(f, 'rocket', 0.55) : f.wk === 'shell' ? line(f, 'blast', 1) : line(f, 'shot', 0.25));

  /** The way a shell that burst at (x, y) was flying. */
  function flight(game, u, x, y) {
    let best = null, bd = 0.6;
    if (seen.game === game) for (let i = seen.shells.length - 1; i >= 0; i--) {
      const e = seen.shells[i];
      if (game.projectiles && game.projectiles.includes(e.p)) continue;
      const d = e.target === u.id && !e.ground ? -1 : Math.hypot(e.tx - x, e.ty - y);
      if (d < bd) { bd = d; best = e; if (d < 0) break; }
    }
    if (best) return { dx: best.dx, dz: best.dz };
    // Fired and landed between two looks: from whoever nearby has just fired a shell.
    let who = null, wd = 1e9;
    const look = (o, ox, oy, def) => {
      if (!def || !def.weapon || !def.weapon.projectile || !o.weapon || o.owner === u.owner || o.hp <= 0) return;
      const d = Math.hypot(ox - x, oy - y);
      if (d > (def.weapon.range || 6) + 1.5 || d < 1e-3) return;
      const c = d + (o.order && o.order.targetId === u.id ? -10 : 0) + (o.weapon.cooldownLeft > 0 ? 0 : 5);
      if (c < wd) { wd = c; who = { dx: (x - ox) / d, dz: (y - oy) / d }; }
    };
    const C = D.config || {};
    for (const o of game.units || []) look(o, o.x, o.y, C.units && C.units[o.type]);
    for (const b of game.buildings || []) if (b.weapon) look(b, b.tileX + b.tileW / 2, b.tileY + b.tileH / 2, C.buildings && C.buildings[b.type]);
    return who;
  }

  /**
   * What killed unit u, read from the effects the simulation left beside the mark of
   * his death. Returns { kind, power, dx, dz, x, z } in world metres, or null.
   */
  function cause(game, u) {
    const F = game && game.fx;
    if (!F || !u) return null;
    let i = F.length - 1;
    while (i >= 0 && !(F[i].kill && F[i].x === u.x && F[i].y === u.y)) i--;
    if (i < 0) return null;
    const burst = (f, power) => {
      const w = flight(game, u, f.x, f.y) || { dx: 0, dz: 0 };
      return { kind: 'blast', power, dx: w.dx, dz: w.dz, x: f.x * TILE, z: f.y * TILE };
    };
    // A direct hit or a shell is marked just after the deaths it caused.
    for (let j = i + 1; j < F.length; j++) {
      const f = F[j];
      if (f.kill) continue;
      if (f.type === 'tracer') { if (Math.hypot(f.x1 - u.x, f.y1 - u.y) < 0.05) return shot(f); break; }
      if (f.type === 'explode' && f.impact && f.wk === 'shell') { if (Math.hypot(f.x - u.x, f.y - u.y) < 1.2) return burst(f, f.heavy ? 1.3 : 1); break; }
      if (f.type === 'explode' && !f.impact && f.color !== '#c2a05a') { if (Math.hypot(f.x - u.x, f.y - u.y) < 3) return { kind: 'blast', power: 1.2, dx: 0, dz: 0, x: f.x * TILE, z: f.y * TILE }; break; }
      break;
    }
    // Fire at the ground is marked just before.
    for (let j = i - 1; j >= 0; j--) {
      const f = F[j];
      if (f.kill) continue;
      if (f.type === 'explode' && f.impact && f.wk !== 'shell' && Math.hypot(f.x - u.x, f.y - u.y) < 0.95) {
        for (let k = j - 1; k >= Math.max(0, j - 3); k--) if (F[k].type === 'tracer' && F[k].x1 === f.x && F[k].y1 === f.y) return shot(F[k]);
      }
      break;
    }
    return null;
  }

  /** The blow that felled this squad, found once for all its men. */
  function blow(s) {
    const lead = (s.mates && s.mates[0]) || s;
    if (lead.blow === undefined) lead.blow = lead.field ? cause(lead.field, lead.unit) : null;
    return lead.blow;
  }

  // ---------- posing ----------

  let T = null, K = null;
  function kit(three) {
    if (K && T === three) return K;
    T = three;
    const V = () => new T.Vector3(), Q = () => new T.Quaternion();
    K = { V, Q, a: V(), b: V(), c: V(), d: V(), e: V(), f: V(), g: V(), h: V(), n: V(), x: V(), y: V(), z: V(), q1: Q(), q2: Q(), q3: Q(), m: new T.Matrix4(), m2: new T.Matrix4(), Y: new T.Vector3(0, 1, 0), X: new T.Vector3(1, 0, 0) };
    return K;
  }

  /** Rotation carrying rest direction r and rest hinge rh onto direction d and hinge h. */
  function frame(out, r, rh, d, h) {
    const { x, y, z, m, m2 } = K;
    y.copy(r).normalize(); x.copy(rh).addScaledVector(y, -rh.dot(y)).normalize(); z.crossVectors(x, y);
    m.makeBasis(x, y, z).transpose();
    y.copy(d).normalize(); x.copy(h).addScaledVector(y, -h.dot(y)).normalize(); z.crossVectors(x, y);
    m2.makeBasis(x, y, z).multiply(m);
    return out.setFromRotationMatrix(m2);
  }

  let lastStyle = -1;

  /**
   * Work out one fall. c: { three, off, from, fromP, speed, blow: {kind, power, dx, dz} in
   * asset space or null, room(x, z, passing) -> clearance in metres }. Returns a table of poses.
   */
  /**
   * A man killed lying down, or on his way there. The pose on screen already follows the
   * slope, so it is first stood back on level ground; the player tilts it again.
   */
  function slump(c) {
    const { V, Q, Y } = K, { off, from, fromP, g } = c, B = c.blow;
    const fk = (Qs, P, W, WQ) => {
      W[0].copy(P); WQ[0].copy(Qs[0]);
      for (let b = 1; b < NB; b++) { W[b].copy(off[b]).applyQuaternion(WQ[UP[b]]).add(W[UP[b]]); WQ[b].multiplyQuaternions(WQ[UP[b]], Qs[b]); }
    };
    const W0 = off.map(V), WQ0 = off.map(Q);
    fk(from, fromP, W0, WQ0);
    const along = V().set(W0[4].x - W0[0].x, 0, W0[4].z - W0[0].z);
    if (along.lengthSq() < 1e-4) along.set(0, 0, 1);
    along.normalize();
    const left = V().set(along.z, 0, -along.x);
    const G = (a, l) => (g ? g(fromP.x + along.x * a + left.x * l, fromP.z + along.z * a + left.z * l) : 0);
    const ga = clamp((G(0.6, 0) - G(-0.8, 0)) / 1.4, -0.35, 0.35), gl = clamp((G(0.1, 0.4) - G(0.1, -0.4)) / 0.8, -0.35, 0.35);
    const nrm = V().set(-(along.x * ga + left.x * gl), 1, -(along.z * ga + left.z * gl)).normalize();
    const level = Q().setFromUnitVectors(nrm, Y);
    const ground0 = G(0, 0);
    const blast = !!B && B.kind === 'blast', rocket = !!B && B.kind === 'rocket';
    let dx = B ? B.dx : 0, dz = B ? B.dz : 0;
    if (!dx && !dz) { dx = -along.x; dz = -along.z; }
    let go = blast ? rnd(0.5, 0.9) : rocket ? 0.15 : 0.05;
    if (c.room && go > 0.1) while (go > 0.1 && Math.min(c.room(fromP.x + dx * go, fromP.z + dz * go), c.room(fromP.x + dx * go + along.x * 0.6, fromP.z + dz * go + along.z * 0.6)) < 0.3) go *= 0.5;
    const lift = blast ? rnd(0.12, 0.22) : 0;

    const eul = new T.Euler();
    const bend = (out, x, y, z) => out.setFromEuler(eul.set(x, y, z, 'YXZ'));
    // Where he ends: chest flat, cheek to the ground, arms fallen loose.
    const yaw = Math.atan2(along.x, along.z), side = coin();
    const Q1 = off.map(Q);
    // Knocked onto his back already, he stays face up.
    const supine = !!c.supine;
    Q1[0].setFromAxisAngle(Y, yaw + (supine ? Math.PI : 0) + rnd(-0.1, 0.1)).multiply(Q().setFromAxisAngle(K.X, supine ? -Math.PI / 2 : Math.PI / 2)).multiply(Q().setFromAxisAngle(Y, side * rnd(0, 0.25)));
    bend(Q1[1], -0.02, 0, rnd(-0.1, 0.1)); bend(Q1[2], -0.04, rnd(-0.15, 0.15), rnd(-0.1, 0.1));
    const look = side * rnd(0.9, 1.25);
    bend(Q1[3], -0.05, look * 0.4, 0); bend(Q1[4], -0.1, look * 0.6, rnd(-0.15, 0.15));
    const P1 = V().set(fromP.x + dx * go, 0.15, fromP.z + dz * go);
    const W1 = off.map(V), WQ1 = off.map(Q);
    fk(Q1, P1, W1, WQ1);
    const dir = (a, o, sg) => V().addScaledVector(along, -Math.cos(a)).addScaledVector(left, Math.sin(a) * sg * o * (supine ? -1 : 1));
    for (const [b, sg, arm] of [[5, 1, true], [8, -1, true], [11, 1, false], [14, -1, false]]) {
      const l1 = off[b + 1].length(), l2 = off[b + 2].length(), r1 = off[b + 1].clone().normalize(), r2 = off[b + 2].clone().normalize();
      const hinge = V().set(arm ? 1 : -1, 0, 0);
      let a1, a2;
      if (arm) { a1 = rnd(1.5, 2.4); a2 = a1 + rnd(0.3, 1.1); }
      else if (sg === side && Math.random() < 0.6) { a1 = rnd(0.5, 0.8); a2 = a1 - rnd(0.8, 1.2); }
      else { a1 = rnd(0.15, 0.35); a2 = a1 + rnd(-0.1, 0.15); }
      const S = W1[b];
      const E = dir(a1, 1, sg).multiplyScalar(l1).add(S); E.y = arm ? 0.07 : 0.09; E.sub(S).setLength(l1).add(S);
      const H = dir(a2, 1, sg).multiplyScalar(l2).add(E); H.y = arm ? 0.06 : 0.13; H.sub(E).setLength(l2).add(E);
      const u1 = E.clone().sub(S).normalize(), u2 = H.clone().sub(E).normalize();
      // Hinge across the limb, on the side the joint bends.
      const d = H.clone().sub(S).normalize(), e = u1.clone().addScaledVector(d, -u1.dot(d));
      if (supine && !arm) e.set(0, 1, 0).addScaledVector(d, -d.y);
      if (e.lengthSq() < 1e-4) e.copy(left).multiplyScalar(sg);
      const n = V().crossVectors(d, e.normalize()).normalize();
      frame(WQ1[b], r1, hinge, u1, n); frame(WQ1[b + 1], r2, hinge, u2, n);
      Q1[b].copy(WQ1[UP[b]]).invert().multiply(WQ1[b]);
      Q1[b + 1].copy(WQ1[b]).invert().multiply(WQ1[b + 1]);
      if (arm) bend(Q1[b + 2], 0.2, 0, 0); else bend(Q1[b + 2], supine ? 0.2 : 0.9, 0, 0);
    }
    const fallT = blast ? 0.5 : rnd(0.32, 0.45), dur = fallT + 0.45;
    const n = Math.ceil(dur * HZ) + 2, tq = new Float32Array(n * NB * 4), tp = new Float32Array(n * 3);
    const q0 = from[0].clone().premultiply(level), y0 = Math.max(0.13, fromP.y - ground0);
    const q = Q(), j = Q(), P = V();
    // The first jolt, along the blow.
    const jz = dx * along.x + dz * along.z, jx = dx * left.x + dz * left.z;
    for (let i = 0; i < n; i++) {
      const t = i / HZ, u = clamp(t / fallT, 0, 1), k = blast ? sm(u) : u * u * (1.6 - 0.6 * u);
      const after = Math.max(0, t - fallT), kick = after > 0 ? Math.exp(-after * 10) * Math.sin(after * 24) : 0;
      const hit = Math.sin(Math.PI * Math.min(1, t / 0.25));
      const e = 1 - (1 - u) * (1 - u);
      P.set(fromP.x + dx * go * e, y0 + (P1.y - y0) * k + lift * Math.sin(Math.PI * u) + 0.012 * Math.max(0, kick), fromP.z + dz * go * e);
      for (let b = 0; b < NB; b++) {
        if (i === 0) { from[b].toArray(tq, b * 4); continue; }
        const kb = b === 0 ? sm(u * 1.2) : b > 10 ? sm((t - 0.08) / (fallT + 0.15)) : b > 4 ? sm((t - 0.04) / (fallT + 0.05)) : k;
        q.slerpQuaternions(b ? from[b] : q0, Q1[b], kb);
        if (b === 2) q.multiply(bend(j, jz * 0.12 * hit - kick * 0.04, jx * 0.1 * hit, 0));
        if (b === 4) q.multiply(bend(j, jz * 0.3 * hit + kick * 0.1, 0, 0));
        q.toArray(tq, (i * NB + b) * 4);
      }
      if (i === 0) P.copy(fromP); else P.y += ground0 * (1 - sm(t / 0.3));
      P.toArray(tp, i * 3);
    }
    const v = blast ? 1.4 : 0.5;
    return { q: tq, p: tp, n, dur, land: fallT, kind: blast ? 'blast' : 'slump', prone: !supine, go, dx, dz, vx: dx * v, vz: dz * v, vy: blast ? 1.2 : 0.2, F: { from: 0, rush: [0, 0, 1], to: (n - 1) / HZ, lift: 0, fwd: !supine } };
  }

  function plan(c) {
    kit(c.three);
    const { V, Q, Y } = K;
    if (c.belly > 0.4 || (c.belly > 0 && c.fromP.y < 0.4)) return slump(c);
    const { off, from, fromP, speed } = c, B = c.blow;
    const W0 = off.map(V), WQ0 = off.map(Q);
    const fk = (Qs, P, W, WQ) => {
      W[0].copy(P); WQ[0].copy(Qs[0]);
      for (let b = 1; b < NB; b++) { W[b].copy(off[b]).applyQuaternion(WQ[UP[b]]).add(W[UP[b]]); WQ[b].multiplyQuaternions(WQ[UP[b]], Qs[b]); }
    };
    fk(from, fromP, W0, WQ0);

    // Which way his body faces now.
    const lx = V().set(1, 0, 0).applyQuaternion(WQ0[0]), cx = V().set(1, 0, 0).applyQuaternion(WQ0[2]);
    const yaw0 = Math.atan2(-(lx.z + cx.z), lx.x + cx.x);
    const h0 = fromP.y, low = h0 < 0.75, seated = h0 < 0.4 && !c.belly;

    const blast = !!B && B.kind === 'blast', rocket = !!B && B.kind === 'rocket';
    const runs = speed > 2.5 && !seated;
    const kind = blast ? 'blast' : runs ? 'dive' : 'shot';
    const power = B ? B.power : 0.2;

    // Which way he goes.
    let dx = 0, dz = 0;
    if (B) { dx = B.dx; dz = B.dz; }
    if (kind === 'dive') { dx = dx * 0.3; dz = 1 + dz * 0.3; }
    else if (kind === 'blast') dz += Math.min(0.6, speed * 0.07);
    if (Math.hypot(dx, dz) < 0.05) { const a = seated ? Math.PI + rnd(-0.6, 0.6) : rnd(0, 6.283); dx = Math.sin(a); dz = Math.cos(a); }
    let ang = Math.atan2(dx, dz) + (B || runs ? rnd(-1, 1) * (kind === 'shot' ? 0.3 : kind === 'dive' ? 0.12 : 0.2) : 0);

    // How far the hips travel.
    let go;
    if (kind === 'blast') go = rnd(1.5, 2.3) * (0.75 + 0.3 * power);
    else if (kind === 'dive') go = clamp(Math.min(speed, 8) * rnd(0.36, 0.44) + Math.max(0, speed - 8) * 0.08, 1.3, 3.8);
    else go = (low ? rnd(0.3, 0.5) : rnd(0.55, 0.85)) + (rocket ? 0.45 : 0);

    // Keep clear of mates, hulls and stones.
    if (c.room) {
      let best = -1e9, ba = ang, bg = go;
      const offs = kind === 'dive' ? [0, 0.2, -0.2, 0.4, -0.4, 0.65, -0.65, 0.95, -0.95, 1.3, -1.3, 1.7, -1.7] : [0, 0.3, -0.3, 0.6, -0.6, 0.95, -0.95, 1.4, -1.4, 2, -2, 2.7];
      const scales = go > 1 ? [1, 0.65, 0.35, 0.12] : [1, 0.5];
      for (const o of offs) {
        for (const k of scales) {
          const a = ang + o, ux = Math.sin(a), uz = Math.cos(a), g = go * k;
          let r = 9;
          for (let s = -0.7; s <= 0.75; s += 0.35) r = Math.min(r, c.room(fromP.x + ux * (g + s), fromP.z + uz * (g + s)));
          for (let s = 0.4; s < g - 0.7; s += 0.5) r = Math.min(r, c.room(fromP.x + ux * s, fromP.z + uz * s, true) + 0.1);
          // Momentum is shed only when there is no way round.
          const sc = Math.min(r, 0.4) * 6 - Math.abs(o) * (go > 1 ? (B && B.out ? 2.4 : 0.7) : 0.9) - (1 - k) * (go > 1 ? 3.2 : 1.2);
          if (sc > best) { best = sc; ba = a; bg = g; }
          if (r >= 0.4) break;
        }
        if (best > 2.3) break;
      }
      ang = ba; go = bg;
    }
    dx = Math.sin(ang); dz = Math.cos(ang);

    // Face down going forwards, face up going back, turned part way onto a side from the flank.
    const rel = wrap(ang - yaw0);
    let style = (lastStyle + 1 + Math.floor(Math.random() * 3)) % 4;
    lastStyle = style;
    const prone = kind === 'dive' ? Math.abs(rel) < 2.2 : Math.abs(rel) + rnd(-0.25, 0.25) < Math.PI / 2;
    const flank = Math.sin(Math.abs(rel));
    let roll = (style === 3 || flank > 0.8) && kind !== 'dive' ? rnd(0.4, 0.65) : rnd(0, 0.25);
    // Turn the short way.
    const face = prone ? ang : ang + Math.PI;
    let turn = wrap(face - yaw0);
    roll *= Math.abs(turn) > 0.2 ? -Math.sign(turn) : coin();
    turn += roll;
    const yaw1 = yaw0 + turn;

    // ----- the path of the hips -----
    const restY = (prone ? 0.15 : 0.12) + Math.abs(Math.sin(roll)) * 0.06;
    const path = []; // [s, y, theta]
    const dt = 1 / 120;
    let land = 0, th = 0, w = 0, s = 0, y = h0, t = 0;
    const HALF = Math.PI / 2;
    const drop = Math.max(0.05, h0 - restY);
    let slide = 0, air = 0;
    if (kind === 'blast') {
      const vy0 = rnd(2.0, 2.7) * (0.8 + 0.25 * power) * (go < 0.6 ? 0.6 : 1);
      air = (vy0 + Math.sqrt(vy0 * vy0 + 19.6 * drop)) / 9.8;
      slide = go * 0.18;
      const v = (go - slide) / air, dec = slide > 0.01 ? (v * v * 0.5) / (2 * slide) : 1, bnc = rnd(0.7, 1.1);
      let vs = v * 0.7, vy = vy0;
      land = air;
      for (; t < air + 0.7; t += dt) {
        path.push([s, y, th]);
        if (t < air) {
          vy -= 9.8 * dt; y = Math.max(restY, y + vy * dt); s += v * dt;
          const u = t / air; th = HALF * (1 - Math.pow(1 - Math.min(1, u * 1.08), 1.7));
        } else {
          th = HALF;
          vy = t - air < dt * 1.01 ? bnc : vy - 9.8 * dt;
          y += vy * dt; if (y < restY) { y = restY; vy = 0; }
          s += vs * dt; vs = Math.max(0, vs - Math.max(dec * 2, 6) * dt);
        }
      }
    } else if (kind === 'dive') {
      air = rnd(0.46, 0.56);
      land = air;
      const v0 = Math.min(speed, 9);
      // Keeps his pace off the mark and sheds it on the ground.
      const total = air + 0.55;
      let acc = 0; const prof = [];
      for (; t < total; t += dt) {
        const u = Math.min(1, t / air);
        const sp = t < air ? v0 * (1 - 0.4 * u) : v0 * 0.6 * Math.pow(Math.max(0, 1 - (t - air) / 0.4), 2);
        const tt = t - air;
        const yy = t < air ? restY + drop * (1 - Math.pow(u, 2.3)) : restY + 0.035 * Math.max(0, Math.sin(Math.min(1, tt / 0.2) * Math.PI));
        prof.push([acc, yy, HALF * (1 - Math.pow(1 - u, 1.6)) * (0.35 + 0.65 * sm(u * 1.3))]);
        acc += sp * dt;
      }
      for (const p of prof) path.push([(p[0] / acc) * go, p[1], p[2]]);
    } else {
      // Knees give, then he topples like a felled weight.
      const crumple = style === 1 ? rnd(0.35, 0.5) : style === 2 ? rnd(0.2, 0.3) : rnd(0.12, 0.22);
      const sag = low ? crumple * 0.4 : crumple;
      th = 0.08 + (rocket ? 0.1 : 0); w = (rocket ? 2.4 : 1.3) * rnd(0.85, 1.2) * (style === 1 ? 0.6 : 1);
      const G = (low ? 13 : 10.5) * rnd(0.9, 1.15);
      const hold = style === 1 ? 0.12 : 0;
      while (th < HALF && t < 1.6) {
        const k = 1 - sag * sm(t / 0.3);
        path.push([Math.sin(th) - Math.sin(0.08), restY + drop * k * Math.cos(th), th]);
        w += G * Math.sin(th) * dt * (t < hold ? 0.4 : 1);
        th += w * dt; t += dt;
      }
      land = t;
      const s0 = path[0][0], s1 = path[path.length - 1][0] - s0;
      const extra = rocket ? 0.25 : 0.06;
      for (const p of path) p[0] = ((p[0] - s0) / s1) * go * (1 - extra);
      for (let tt = 0; tt < 0.6; tt += dt) {
        const e = 1 - Math.pow(1 - Math.min(1, tt / 0.3), 2);
        path.push([go * (1 - extra) + go * extra * e, restY + 0.025 * Math.max(0, Math.sin(Math.min(1, tt / 0.18) * Math.PI)), HALF]);
      }
    }
    const dur = path.length * dt;
    const at = (tt) => path[Math.max(0, Math.min(path.length - 1, Math.round(tt / dt)))];

    // ----- how he comes to lie -----
    const axis = V().set(dz, 0, -dx);
    const body = (out, yaw, theta) => out.setFromAxisAngle(axis, theta).multiply(K.q1.setFromAxisAngle(Y, yaw));
    const eul = new T.Euler();
    const bend = (out, x, yy, z) => out.setFromEuler(eul.set(x, yy, z, 'YXZ'));

    // Final torso: flatten the chest a little against a rolled pelvis.
    const Q1 = off.map(Q);
    const flat = -roll * 0.45;
    const curve = rnd(-0.12, 0.12) * (1 - Math.abs(roll));
    bend(Q1[1], prone ? -0.03 : 0.02, flat * 0.5, curve);
    bend(Q1[2], prone ? -0.05 : 0.02, flat * 0.5, curve);
    const look = coin() * (prone ? rnd(0.9, 1.25) : rnd(0.3, 1.1));
    bend(Q1[3], prone ? -0.08 : -0.08, look * 0.4, 0);
    bend(Q1[4], prone ? -0.12 : rnd(-0.15, 0.05), look * 0.6, rnd(-0.15, 0.15));
    body(Q1[0], yaw1, HALF);
    const end = path[path.length - 1];
    const P1 = V().set(fromP.x + dx * end[0], restY, fromP.z + dz * end[0]);
    const W1 = off.map(V), WQ1 = off.map(Q);
    fk(Q1, P1, W1, WQ1);

    // Limbs: [root, side].
    const limbs = [[5, 1, true], [8, -1, true], [11, 1, false], [14, -1, false]].map(([b, side, arm]) => {
      const r1 = off[b + 1].clone().normalize(), r2 = off[b + 2].clone().normalize();
      const L = { b, side, arm, r1, r2, l1: off[b + 1].length(), l2: off[b + 2].length(), hinge: V().set(arm ? 1 : -1, 0, 0) };
      L.len = L.l1 + L.l2;
      return L;
    });
    const along = V().set(dx, 0, dz);
    const left = V().set(1, 0, 0).applyQuaternion(WQ1[2]); left.y = 0; left.normalize();
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    // [upper angle from the feet toward the head, lower angle] in radians, swung outward.
    const ARMS = prone
      ? [[2.5, 3.3], [2.0, 2.9], [1.5, 2.4], [0.45, 0.3], [1.1, 1.9], [2.7, 2.6]]
      : [[1.5, 1.6], [1.3, 2.3], [2.3, 2.6], [0.5, 0.7], [1.7, 1.2], [0.7, -1.3]];
    const bent = Math.random() < 0.75 ? coin() : 0;
    const used = [];
    for (const L of limbs) {
      const S = W1[L.b], out = left.clone().multiplyScalar(L.side);
      const dir = (a) => V().addScaledVector(along, -Math.cos(a)).addScaledVector(out, Math.sin(a));
      let a1, a2, lift1 = 0, lift2 = 0;
      if (L.arm) {
        let p = pick(ARMS); if (used.includes(p)) p = ARMS[(ARMS.indexOf(p) + 2) % ARMS.length];
        used.push(p);
        a1 = p[0] + rnd(-0.2, 0.2); a2 = p[1] + rnd(-0.25, 0.25);
        if (p[1] < 0) lift2 = 0.16; // forearm across the belly
      } else if (bent === L.side) {
        a1 = rnd(0.45, 0.85); a2 = a1 - rnd(0.9, 1.5);
        if (!prone && Math.random() < 0.4) { a1 = 0.3; a2 = 0.15; lift1 = 0.2; }
      } else { a1 = rnd(0.05, 0.3); a2 = a1 + rnd(-0.15, 0.15); }
      const fl = L.arm ? 0.07 : 0.09;
      const E = dir(a1).multiplyScalar(L.l1).add(S); E.y = Math.max(fl, Math.min(S.y, fl + 0.04)) + lift1;
      E.sub(S).setLength(L.l1).add(S);
      const H = dir(a2).multiplyScalar(L.l2).add(E); H.y = (L.arm ? 0.06 : prone ? 0.15 : 0.09) + lift2;
      H.sub(E).setLength(L.l2).add(E);
      L.E1 = E; L.H1 = H;
      // In the air, in the frame of the body: [out, up, front].
      const loc = (o, u, f) => V().set(o * L.side, u, f).normalize();
      if (L.arm) {
        if (kind === 'blast') { L.A1 = loc(rnd(0.6, 1), rnd(-0.2, 0.6), prone ? -0.5 : 0.6); L.A2 = loc(rnd(0.3, 0.8), rnd(0, 0.8), prone ? 0.1 : 0.9); }
        else if (kind === 'dive') { L.A1 = loc(rnd(0.4, 0.7), rnd(-0.5, 0.2), 0.8); L.A2 = loc(rnd(0.2, 0.5), rnd(0, 0.6), 0.8); }
        else if (prone) { L.A1 = loc(rnd(0.3, 0.6), -0.5, 0.7); L.A2 = loc(0.2, 0.1, 1); }
        else { L.A1 = loc(rnd(0.7, 1), rnd(-0.7, -0.2), 0.35); L.A2 = loc(rnd(0.5, 0.9), rnd(-0.5, 0.1), 0.6); }
      } else {
        const lead = L.side === (style & 1 ? 1 : -1);
        const k = kind === 'blast' ? (lead ? 0.8 : 0.25) : kind === 'dive' ? (lead ? 0.35 : -0.25) : lead ? 0.6 : 0.3;
        L.A1 = loc(kind === 'blast' ? 0.25 : 0.12, -1, k);
        L.A2 = loc(0.1, -1, k - (kind === 'dive' ? (lead ? 0.9 : 0.4) : 0.7));
      }
      L.lag = L.arm ? rnd(0, 0.08) : rnd(0.02, 0.1);
      L.H0 = W0[L.b + 2].clone(); L.E0 = W0[L.b + 1].clone();
    }

    // Solve one limb toward target H with the joint bending toward pole point.
    const solve = (L, W, WQ, H, pole) => {
      const S = W[L.b], { a, b: bb, c: cc, d, e, n } = K;
      d.subVectors(H, S);
      const len = clamp(d.length(), 0.12, L.len * 0.998);
      d.normalize();
      const al = (L.l1 * L.l1 - L.l2 * L.l2 + len * len) / (2 * len), hh = Math.sqrt(Math.max(0, L.l1 * L.l1 - al * al));
      e.copy(pole).addScaledVector(d, -pole.dot(d));
      if (e.lengthSq() < 1e-8) e.set(0, 1, 0).addScaledVector(d, -d.y);
      e.normalize();
      cc.copy(S).addScaledVector(d, al).addScaledVector(e, hh);
      // Keep the elbow or knee out of the ground.
      if (cc.y < 0.06 && hh > 0.01) {
        const mid = al * d.y + S.y;
        const want = clamp((0.06 - mid) / hh, -1, 1);
        n.set(e.x, 0, e.z); if (n.lengthSq() < 1e-6) n.set(dx, 0, dz); n.normalize();
        e.copy(n).multiplyScalar(Math.sqrt(1 - want * want)); e.y = want;
        e.addScaledVector(d, -e.dot(d)).normalize();
        cc.copy(S).addScaledVector(d, al).addScaledVector(e, hh);
      }
      a.subVectors(cc, S).normalize();
      bb.copy(S).addScaledVector(d, len).sub(cc).normalize();
      // The hinge lies across the limb and the side its joint bends toward.
      n.crossVectors(d, e).normalize();
      frame(WQ[L.b], L.r1, L.hinge, a, n);
      frame(WQ[L.b + 1], L.r2, L.hinge, bb, n);
      W[L.b + 1].copy(cc);
      W[L.b + 2].copy(S).addScaledVector(d, len);
    };

    // ----- bake -----
    const n = Math.ceil(dur * HZ) + 2;
    const tq = new Float32Array(n * NB * 4), tp = new Float32Array(n * 3);
    const Qs = off.map(Q), W = off.map(V), WQ = off.map(Q), P = V();
    const res = from[0].clone().multiply(body(Q(), yaw0, 0).invert());
    const one = Q(), rq = Q(), lq = Q();
    const blendT = kind === 'blast' ? (low ? 0.3 : 0.24) : kind === 'dive' ? 0.3 : low ? 0.42 : 0.34;
    const H = V(), pole = V(), Ha = V(), Ea = V(), Hr = V(), Er = V(), tmp = V();
    const twist0 = kind === 'shot' ? (style === 2 ? 0.5 : 0.25) * coin() : kind === 'blast' ? 0.4 * coin() : 0.15 * coin();
    // Which way the blow runs in his own frame, for the first jolt.
    const jx = dx * Math.cos(yaw0) - dz * Math.sin(yaw0), jz = dx * Math.sin(yaw0) + dz * Math.cos(yaw0);
    const jolt = kind === 'dive' ? 0.25 : kind === 'blast' ? 0.4 : 0.3;
    const plant = kind === 'shot';
    const footQ = Q();

    for (let i = 0; i < n; i++) {
      const tt = i / HZ, [ps, py, pth] = at(tt);
      const u = clamp(tt / land, 0, 1), after = Math.max(0, tt - land);
      P.set(fromP.x + dx * ps, py, fromP.z + dz * ps);
      const theta = kind === 'shot' ? Math.max(0, (pth - path[0][2]) / (HALF - path[0][2])) * HALF : pth;
      body(Qs[0], yaw0 + turn * sm(u * 1.1), theta);
      Qs[0].premultiply(rq.slerpQuaternions(res, one, sm(tt / Math.min(0.45, land))));

      // Torso: thrown along the blow, then trailing, then settling.
      const hit = Math.sin(Math.PI * Math.min(1, tt / 0.32)) * (1 - u * 0.5);
      const trail = Math.sin(Math.PI * u);
      const settle = sm((tt - land + 0.12) / 0.35);
      const kick = after > 0 ? Math.exp(-after * 9) * Math.sin(after * 22) : 0;
      const flex = (prone ? -1 : 1) * (kind === 'blast' ? 0.3 : 0.12) * trail + (kind === 'dive' ? 0.1 * trail : 0);
      bend(Qs[1], jz * jolt * hit * 0.6 + flex * 0.6 + kick * 0.05, twist0 * trail * 0.5, -jx * jolt * hit * 0.5);
      bend(Qs[2], jz * jolt * hit * 0.5 + flex * 0.5, twist0 * trail * 0.6, -jx * jolt * hit * 0.4);
      const nod = (prone ? (kind === 'dive' ? -0.15 : -0.25) : 0.3) * trail - jz * jolt * hit * 0.8;
      bend(Qs[3], nod * 0.5 + kick * 0.12, 0, 0);
      bend(Qs[4], nod * 0.5 + kick * 0.15, twist0 * trail, 0);
      for (let b = 1; b <= 4; b++) Qs[b].slerp(Q1[b], settle * (1 - Math.abs(kick) * 0.5));
      const kb = sm(tt / blendT);
      for (let b = 1; b <= 4; b++) Qs[b].slerpQuaternions(from[b], lq.copy(Qs[b]), kb);
      for (let b = 5; b < NB; b++) Qs[b].identity();
      fk(Qs, P, W, WQ);

      for (const L of limbs) {
        const par = WQ[UP[L.b]], S = W[L.b];
        Ea.copy(L.A1).applyQuaternion(par).multiplyScalar(L.l1).add(S);
        Ha.copy(L.A2).applyQuaternion(par).multiplyScalar(L.l2).add(Ea);
        // The resting limbs ride along with the hips while he slides.
        tmp.set(P.x - P1.x, 0, P.z - P1.z);
        Hr.copy(L.H1).add(tmp); Er.copy(L.E1).add(tmp);
        const kr = sm((tt - (land - (L.arm ? 0.22 : 0.22) + L.lag)) / (L.arm ? 0.36 : 0.38));
        H.lerpVectors(Ha, Hr, kr);
        pole.lerpVectors(Ea, Er, kr).sub(S);
        // Limbs slap down a moment after the body.
        if (after > 0 && L.arm) H.y += 0.06 * Math.max(0, Math.sin(Math.min(1, Math.max(0, after - L.lag) / 0.22) * Math.PI));
        if (plant && !L.arm) {
          const free = sm((u - 0.35) / 0.6);
          Ha.copy(H); H.lerpVectors(L.H0, Ha, free);
          tmp.subVectors(L.E0, W0[L.b]);
          pole.lerp(tmp, 1 - free);
        }
        if (H.y < 0.06) H.y = 0.06;
        solve(L, W, WQ, H, pole);
        lq.copy(par).invert();
        Qs[L.b].multiplyQuaternions(lq, WQ[L.b]);
        Qs[L.b + 1].multiplyQuaternions(lq.copy(WQ[L.b]).invert(), WQ[L.b + 1]);
        // Hands hang loose; feet point when face down and splay when face up.
        if (L.arm) bend(Qs[L.b + 2], 0.2, 0, 0);
        else {
          bend(footQ, prone ? 0.9 : 0.35, prone ? 0 : L.side * 0.5, 0);
          Qs[L.b + 2].copy(footQ);
          if (plant) {
            // Sole stays flat while the foot is planted.
            lq.copy(WQ[L.b + 1]).invert().multiply(WQ0[L.b + 2]);
            Qs[L.b + 2].slerpQuaternions(lq, footQ, sm((u - 0.2) / 0.6));
          }
        }
        const kl = sm(tt / (blendT + (L.arm ? 0 : 0.04)));
        for (let b = L.b; b < L.b + 3; b++) Qs[b].slerpQuaternions(from[b], lq.copy(Qs[b]), kl);
      }
      if (i === 0) { for (let b = 0; b < NB; b++) Qs[b].copy(from[b]); P.copy(fromP); }
      for (let b = 0; b < NB; b++) Qs[b].toArray(tq, (i * NB + b) * 4);
      P.toArray(tp, i * 3);
    }
    // What the rifle carries off with it.
    const v = kind === 'blast' ? 1.8 : kind === 'dive' ? Math.min(4.5, (go / land) * 0.9) : rocket ? 1.2 : 0.9;
    return { q: tq, p: tp, n, dur, land, kind, prone, go, dx, dz, vx: dx * v, vz: dz * v, vy: kind === 'blast' ? 1.6 : -0.6, F: { from: 0, rush: [0, 0, 1], to: (n - 1) / HZ, lift: 0, fwd: prone } };
  }

  D.FPFall = { on: true, watch, cause, blow, plan };
})(typeof window !== 'undefined' ? window : globalThis);
