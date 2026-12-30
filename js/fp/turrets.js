/* global Dune2 */
/**
 * Presentation of defensive turrets: traverse, elevation and recoil.
 * The simulation fires the moment it picks a target. Here the head watches
 * enemies coming in, and a shot fired while it is still coming round is held
 * back for a moment. Its shell then makes up the time and lands when the
 * simulation lands it. Nothing here writes to the game.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const GUN = { rate: 3.2, rush: 9, accel: 14, lo: -0.3, hi: 0.3, kick: 0.75, back: 0.7, nod: 0.035 };
  const HEAVY = { rate: 2.4, rush: 7, accel: 9, lo: -0.12, hi: 0.5, kick: 1.25, back: 1.4, nod: 0.05 };
  const LAID = 0.05; // radians off the mark at which the gun may fire
  const WATCH = 2.5; // tiles beyond range at which an enemy is followed
  const due = [];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /** Elevation that sends the shell off along the arc view.js draws. */
  function elevation(K, heavy, reach, dist, rise, overhead) {
    const arc = heavy ? (overhead ? 14 : 8) : overhead ? 1.5 : 0.6;
    const run = Math.max(6, dist - reach);
    return clamp(Math.atan2(rise + Math.PI * arc, run), K.lo, K.hi);
  }

  /** How far back the barrel is, 0..1, `t` seconds after firing. */
  function recoil(K, t) {
    const out = 0.06;
    if (t < 0) return 0;
    if (t < out) return 1 - (1 - t / out) * (1 - t / out);
    const k = (t - out) / K.back;
    if (k >= 1) return 0;
    return 1 - k * k * (3 - 2 * k);
  }

  /** How long a shot `off` radians wide, with `flight` seconds left, waits for the head. */
  function patience(K, off, flight, pace) {
    if (off <= LAID) return 0;
    return Math.min(Math.max(0.08, off / (K.rush * (pace || 1))), clamp(flight * 0.5, 0, 0.45));
  }

  /** Turn toward `want`, gathering and shedding speed. Returns the new facing. */
  function traverse(s, aim, want, dt, rate, accel) {
    const d = D.FPFrame.angleDiff(aim, want);
    const a = Math.abs(d);
    if (dt <= 0) return aim;
    const goal = Math.sign(d) * Math.min(rate, Math.sqrt(2 * accel * 0.8 * a), a * 14);
    s.spin += clamp(goal - s.spin, -accel * dt, accel * dt);
    const step = s.spin * dt;
    if ((d >= 0 && step >= d) || (d <= 0 && step <= d)) {
      s.spin = d / dt;
      return want;
    }
    return aim + step;
  }

  function create(v, b) {
    const gun = v.parts.gun, L = gun.userData.lay;
    const tubes = gun.children.filter((c) => c.name === 'barrel');
    const s = {
      L, K: L.heavy ? HEAVY : GUN, tubes, fired: tubes.map(() => 9), next: 0,
      spin: 0, pitch: 0, want: 0, lift: 0, scan: 0, mark: null, engaged: false,
      seen: -1, shot: null, aimWas: b._aimFacing, stir: 0, cx: b.tileX + b.tileW / 2, cy: b.tileY + b.tileH / 2,
    };
    v.aim = b._aimFacing != null ? b._aimFacing : D.FPFrame.facingFromYaw(v.parts.turret.rotation.y);
    s.want = v.aim;
    return s;
  }

  /** The enemy the simulation is aiming at, or else the nearest one on its way in. */
  function look(game, b, s, w) {
    const range = w.range + 0.01, minR = w.minRange || 0, far = range + WATCH;
    let best = null, bd = Infinity, near = null, nd = far;
    const U = game.units;
    for (let i = 0; i < U.length; i++) {
      const o = U[i];
      const dx = o.x - s.cx, dy = o.y - s.cy;
      if (dx > far || dx < -far || dy > far || dy < -far || o.owner === b.owner || o.hp <= 0) continue;
      const d = Math.hypot(dx, dy);
      if (d < minR || d > far) continue;
      if (d < range) {
        if (b._aimFacing != null && d < bd && Math.abs(D.FPFrame.angleDiff(b._aimFacing, Math.atan2(dy, dx))) < 0.12) (best = o), (bd = d);
      } else if (d < nd && (!game.map || !D.Combat || D.Combat.canSee(game, b.owner, o.x, o.y))) (near = o), (nd = d);
    }
    s.engaged = !!best;
    s.mark = best || near;
  }

  function layOn(v, s, mx, my, heightAt, overhead) {
    const T = D.FPFrame.TILE, p = v.obj.position;
    const x = mx * T, z = my * T;
    const y = p.y + v.parts.turret.position.y + v.parts.gun.position.y;
    s.lift = elevation(s.K, s.L.heavy, s.L.reach + s.L.len, Math.hypot(x - p.x, z - p.z), heightAt(x, z) + (overhead ? 2 : 1) - y, overhead);
  }

  function loose(v, s) {
    const q = s.shot;
    if (s.tubes.length) s.fired[s.next] = 0;
    v.parts.muzzle.position.x = s.L.xs[s.next] || 0;
    s.next = (s.next + 1) % Math.max(1, s.tubes.length);
    if (q.fx) due.push(q.fx);
    s.shot = null;
  }

  /**
   * Advance one turret. `heightAt` is the ground's, `overhead` whether the
   * command camera looks on, `pace` the simulation's speed against real time.
   */
  function sync(game, b, v, dt, heightAt, overhead, pace) {
    const gun = v.parts.gun;
    if (!gun || !gun.userData.lay || b.buildProgress < 1) return;
    const def = D.config.buildings[b.type], w = def && def.weapon;
    if (!w) return;
    const fresh = !v.lay;
    const s = v.lay || (v.lay = create(v, b));
    const K = s.K, F = D.FPFrame;
    pace = pace || 1;

    const P = game.projectiles;
    // Back in view after the round it was holding has landed.
    if (s.shot && P && !P.includes(s.shot.p)) s.shot = null;
    if (P) for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i];
      if (p.src !== b.id || !p.fromTurret) continue;
      if (p.id === s.seen) break;
      s.seen = p.id;
      // Only a round just out of the gun.
      if (Math.hypot(p.x - s.cx, p.y - s.cy) > (p.speed || 5) * 0.6) break;
      if (s.shot) loose(v, s);
      const flight = Math.hypot(p.tx - p.x, p.ty - p.y) / ((p.speed || 5) * pace);
      const off = Math.abs(F.angleDiff(v.aim, Math.atan2(p.ty - s.cy, p.tx - s.cx)));
      const wait = fresh ? 0 : patience(K, off, flight, pace);
      s.shot = { id: p.id, p, wait, t: 0, from: v.aim, low: s.pitch, fx: null };
      break;
    }

    s.scan -= dt;
    const power = game.power && game.power[b.owner];
    const live = !power || power.ratio >= 0.5;
    const turned = b._aimFacing != null && s.aimWas !== b._aimFacing;
    if (turned) s.stir = 0.5; else s.stir -= dt;
    if (s.scan <= 0 || (turned && !s.engaged)) {
      s.scan = 0.2 + (b.id % 7) * 0.02;
      if (live) look(game, b, s, w); else (s.mark = null), (s.engaged = false);
      if (s.mark && !s.shot) layOn(v, s, s.mark.x, s.mark.y, heightAt, overhead);
    }

    s.aimWas = b._aimFacing;
    const q = s.shot;
    if (q) {
      s.want = Math.atan2(q.p.ty - s.cy, q.p.tx - s.cx);
      layOn(v, s, q.p.tx, q.p.ty, heightAt, overhead);
    } else if (b._aimFacing != null && (s.engaged || s.stir > 0)) s.want = b._aimFacing;
    else if (s.mark && s.mark.hp > 0) s.want = Math.atan2(s.mark.y - s.cy, s.mark.x - s.cx);

    for (let i = 0; i < s.tubes.length; i++) s.fired[i] += dt;
    if (q) {
      // Swing onto the mark over the time allowed, easing in and out.
      q.t += dt;
      const k = q.wait > 0 ? Math.min(1, q.t / q.wait) : 1, e = k * k * (3 - 2 * k);
      v.aim = k < 1 ? q.from + F.angleDiff(q.from, s.want) * e : s.want;
      s.pitch = q.low + (s.lift - q.low) * e;
      s.spin = 0;
      if (k >= 1) loose(v, s);
    } else if (fresh) {
      v.aim = s.want;
      s.pitch = s.lift;
    } else {
      v.aim = traverse(s, v.aim, s.want, dt, K.rate * pace, K.accel * pace * pace);
      s.pitch += clamp((s.lift - s.pitch) * Math.min(1, dt * 5 * pace), -0.9 * dt * pace, 0.9 * dt * pace);
    }

    let nod = 0;
    for (let i = 0; i < s.tubes.length; i++) {
      const k = recoil(K, s.fired[i]);
      s.tubes[i].position.z = k * K.kick;
      if (k > nod) nod = k;
    }
    v.parts.turret.rotation.y = F.yaw(v.aim);
    gun.rotation.x = s.pitch + nod * K.nod;
  }

  /** Whether this muzzle flash waits for the head. It comes back through `due`. */
  function hold(v, f) {
    const s = v && v.lay;
    if (!s || !s.shot || f.late || !v.obj.visible) return false;
    s.shot.fx = Object.assign({}, f, { late: true });
    return true;
  }

  /** Whether this shell is still waiting in the barrel. */
  function waits(v, p) {
    return !!(v && v.lay && v.lay.shot && v.lay.shot.id === p.id && v.obj.visible);
  }

  /** Direction the bore points. */
  function bore(v) {
    const e = v.parts.gun.rotation.x, c = Math.cos(e);
    return { x: Math.cos(v.aim) * c, y: Math.sin(e), z: Math.sin(v.aim) * c };
  }

  /** A turret just built starts from where its head was set down, and turns from there. */
  function settle(v, b) { const gun = v.parts.gun; if (!v.lay && gun && gun.userData.lay) { v.lay = create(v, b); v.aim = D.FPFrame.facingFromYaw(v.parts.turret.rotation.y); } }

  D.FPTurrets = { sync, settle, hold, waits, bore, due, elevation, recoil, patience, traverse, GUN, HEAVY };
})(typeof window !== 'undefined' ? window : globalThis);
