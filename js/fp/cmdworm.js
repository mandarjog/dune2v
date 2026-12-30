/* global Dune2 */
/**
 * Sandworms seen from the command camera and in flight: a whirlpool of quicksand
 * sunk into the terrain itself (see D.FPQuicksand). Caught units slide down its
 * walls and swallowed ones are drawn under. The hollow fills in well after the
 * simulation has let the worm go.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const LOOK = { r: 21, depth: 13, rim: 1.5, wake: 2.2, bank: 0.5 };

  let THREE = null, parent = null, ground = null, TQ = null, TQ2 = null, TV = null, standIn = null;
  const worms = new Map();
  const falls = [], spare = [];
  const Q = () => D.FPQuicksand;

  function roomAt(env, v, x, z) {
    let d = env.ground.roomAt(x, z);
    for (const b of v.blocks) {
      const dx = Math.max(b[0] - x, 0, x - b[2]), dz = Math.max(b[1] - z, 0, z - b[3]);
      d = Math.min(d, Math.hypot(dx, dz));
    }
    return d;
  }
  function findBlocks(game, v) {
    const T = D.FPFrame.TILE;
    v.blocks.length = 0;
    for (const b of game.buildings || []) {
      const x0 = b.tileX * T, z0 = b.tileY * T, x1 = x0 + b.tileW * T, z1 = z0 + b.tileH * T;
      if (Math.abs((x0 + x1) / 2 - v.x) < 90 && Math.abs((z0 + z1) / 2 - v.z) < 90) v.blocks.push([x0, z0, x1, z1]);
    }
  }
  /** Stay on the true spot; only where rock crowds it, edge a few meters off and narrow a little. */
  function berth(env, v) {
    findBlocks(env.game, v);
    const room = roomAt(env, v, v.x, v.z), want = 14;
    v.gx = v.gz = 0;
    if (room < want) {
      const e = 4, gx = roomAt(env, v, v.x + e, v.z) - roomAt(env, v, v.x - e, v.z), gz = roomAt(env, v, v.x, v.z + e) - roomAt(env, v, v.x, v.z - e);
      const l = Math.hypot(gx, gz), off = Math.min(7, (want - room) * 0.7);
      if (l > 0.5) (v.gx = (gx / l) * off), (v.gz = (gz / l) * off);
    }
    v.gk = Math.max(0.8, Math.min(1, 0.8 + (room - 4) / 60));
  }

  function create(env, w) {
    const v = Q().create(w, LOOK);
    Object.assign(v, { blocks: [], seek: 0, ox: 0, oz: 0, gx: 0, gz: 0, gk: 1, dust: 0, shown: false, b: null, y: 0 });
    berth(env, v);
    v.ox = v.gx; v.oz = v.gz; v.k = v.gk;
    v.y = env.ground.heightAt(v.x, v.z);
    return v;
  }

  /** A point on open sand around the funnel, or null. */
  function sandy(env, v, a, r) {
    const x = v.pit.x + Math.cos(a) * r, z = v.pit.z + Math.sin(a) * r;
    return roomAt(env, v, x, z) > 3 && env.seen(x, z) ? { x, z, y: env.ground.heightAt(x, z) + env.ground.churnAt(x, z) } : null;
  }

  function takeVeil(g) {
    let b = spare.pop();
    if (!b) {
      const o = Q().veil(THREE, true);
      b = { o };
    }
    const U = b.o.material.uniforms;
    if (g && g.U) (U.tMap = g.U.tMap), (U.uMap = g.U.uMap), (U.uFogOn = g.U.uFogOn);
    U.uGain.value.set(0.25, 0.3);
    b.o.visible = false;
    parent.add(b.o);
    return b;
  }
  function freeVeil(v) {
    const b = v.b;
    v.b = null;
    b.o.removeFromParent();
    if (spare.length < 2) spare.push(b);
    else b.o.material.dispose();
  }

  function update(env, v, w, dt) {
    const S = Q(), was = v.mode;
    if (w && w.phase !== 'dive' && (v.seek -= dt) <= 0) (v.seek = 0.2), berth(env, v);
    v.ox += (v.gx - v.ox) * S.ease(3, dt); v.oz += (v.gz - v.oz) * S.ease(3, dt);
    v.k += (v.gk - v.k) * S.ease(2, dt);
    if (!S.step(v, w, dt)) return false;
    const P = v.pit;
    P.x += v.ox; P.z += v.oz;
    // Sand banks up a little ahead of a moving funnel.
    P.bx = -P.tx * v.drive; P.bz = -P.tz * v.drive;
    v.y += (env.ground.heightAt(P.x, P.z) - v.y) * S.ease(6, dt);
    v.shown = env.inView(P.x, P.z, P.r * 3) && env.seen(v.x, v.z);
    v.burst = was === 'rumble' && v.mode === 'up' && v.age < 0.5;
    return true;
  }

  function present(env, v, dt) {
    const S = Q(), P = v.pit, fx = env.fx;
    const strength = v.shown ? P.veil * S.sstep(2, 10, roomAt(env, v, P.x, P.z)) : 0;
    if (strength > 0.01 && !v.b) v.b = takeVeil(env.ground);
    if (v.b) {
      v.b.o.visible = strength > 0.01;
      if (v.b.o.visible) {
        if (v.air === undefined || (!v.air && fx.group)) v.air = S.airOf(fx);
        const air = v.air || S.airOf(D.FP && D.FP.command && D.FP.command.handles && (D.FP.command.handles() || {}).fx);
        S.placeVeil(v.b.o, v, v.y, 3.2 * v.k, strength, fx, air);
      } else if (v.mode === 'down') freeVeil(v);
    }
    if (!v.shown || dt <= 0 || !fx.heave) return;
    const R = P.r;
    if (v.burst) {
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + Math.random() * 0.3, p = sandy(env, v, a, R * (0.95 + Math.random() * 0.2));
        if (p) swirl(fx, p, a, 0.55, 0.2);
      }
    }
    let rate = 0, power = 0.4, lo = 0.8, hi = 1.15, out = 0;
    if (v.mode === 'rumble') (rate = 8 + v.ph * 12), (power = 0.3 + v.ph * 0.25), (lo = 0.3), (hi = 1.3), (out = 0.5 - v.ph);
    else if (v.mode === 'up') {
      const fresh = 1 - S.sstep(0.2, 1.4, v.age);
      rate = 4 + fresh * 4 + v.drive * 7 + v.gulp * 2;
      power = 0.25 + fresh * 0.15 + v.drive * 0.12;
      lo = 0.95; hi = 1.25; out = 0.1;
    } else if (v.rose && v.down < S.FILL) {
      rate = 8 * (1 - v.down / S.FILL); power = 0.4; lo = 0.3; hi = 1.0; out = -0.5;
    }
    v.dust += rate * dt;
    while (v.dust >= 1) {
      v.dust -= 1;
      let a = Math.random() * TAU;
      // A moving funnel leaves its dust behind it.
      if (v.mode === 'up' && v.drive > 0.3 && Math.random() < 0.6) a = Math.atan2(P.tz, P.tx) + (Math.random() - 0.5) * 2.4;
      const p = sandy(env, v, a, R * S.mix(lo, hi, Math.random()));
      if (p) swirl(fx, p, a, power, out);
    }
  }
  /** Dust carried round with the sand. */
  function swirl(fx, p, a, s, out) {
    const c = Math.cos(a), n = Math.sin(a);
    if (fx.swirl) fx.swirl(p.x, p.y, p.z, (-n + c * out) * 9, (c + n * out) * 9, s, 1.6);
    else fx.heave(p.x, p.y, p.z, -n * 0.7 + c * out, c * 0.7 + n * out, s, false);
  }

  function host(x, z) {
    let best = null, bd = LOOK.r * 2;
    for (const v of worms.values()) {
      const d = Math.hypot(x - v.pit.x, z - v.pit.z);
      if (v.shown && v.rose && d < bd) (bd = d), (best = v);
    }
    return best;
  }
  const floorAt = (x, z) => ground.heightAt(x, z) + ground.churnAt(x, z);
  const tall = (v) => (v.info && v.info.infantry ? 3 : (v.info && v.info.height) || 4);
  const G3 = {};

  /** Tip a hull down toward (dx, dz) by `ang`, turned by `turn` about the vertical. */
  function tipTo(out, q0, dx, dz, ang, turn, roll) {
    out.copy(q0);
    if (roll) out.multiply(TQ2.setFromAxisAngle(TV.set(0, 0, 1), roll));
    if (turn) out.premultiply(TQ2.setFromAxisAngle(TV.set(0, 1, 0), -turn));
    if (ang) out.premultiply(TQ.setFromAxisAngle(TV.set(dz, 0, -dx), ang));
    return out;
  }
  /** Downhill direction and slope at a point. */
  const SL = { x: 1, z: 0, g: 0 };
  function downhill(x, z) {
    const gx = (ground.churnAt(x + 3, z) - ground.churnAt(x - 3, z)) / 6, gz = (ground.churnAt(x, z + 3) - ground.churnAt(x, z - 3)) / 6;
    const g = Math.hypot(gx, gz);
    SL.g = g;
    if (g > 1e-3) (SL.x = -gx / g), (SL.z = -gz / g);
    return SL;
  }

  D.CmdWorms = {
    init(three, layer) {
      THREE = three;
      parent = layer;
      if (!TQ) (TQ = new THREE.Quaternion()), (TV = new THREE.Vector3()), (TQ2 = new THREE.Quaternion());
    },

    sync(env, dt) {
      ground = env.ground;
      if (!worms.size && !(env.game.worms && env.game.worms.length) && !falls.length) return;
      const S = Q(), live = new Map();
      for (const w of env.game.worms || []) {
        live.set(w.id, w);
        const v = worms.get(w.id);
        if (!v) worms.set(w.id, create(env, w));
        // Reused ids after a load belong to another worm.
        else if ((v.mode === 'down' && w.phase !== 'dive') || Math.hypot(D.FPFrame.toWorldX(w.x) - v.x, D.FPFrame.toWorldZ(w.y) - v.z) > 80) {
          if (v.b) freeVeil(v);
          v.done = true;
          worms.set(w.id, create(env, w));
        }
      }
      const list = [], stirred = [];
      for (const [id, v] of worms) {
        if (!update(env, v, live.get(id), dt)) {
          if (v.b) freeVeil(v);
          worms.delete(id);
          continue;
        }
        if (v.shown) list.push(v);
        if (v.pit.erase > 0) stirred.push(v.pit);
      }
      // Living worms first, then the freshest hollows.
      list.sort((a, b) => a.down - b.down);
      for (const v of list.splice(D.CmdTerrain.PITS)) v.shown = false;
      env.ground.setPits(list.map((v) => v.pit));
      for (const v of worms.values()) present(env, v, dt);
      if (env.fx.churn) env.fx.churn(stirred);
      // Swallowed units are carried round, inward and under.
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i], v = f.w, o = f.v.obj;
        f.t += dt;
        if (f.t >= S.DROP || v.done || !v.shown) {
          falls.splice(i, 1);
          continue;
        }
        const g = S.drag(f, f.t, G3), q = f.t / S.DROP;
        // Carried part of the way along with a funnel that moves on.
        f.cx += (v.pit.x - f.cx) * S.ease(2.5, dt); f.cz += (v.pit.z - f.cz) * S.ease(2.5, dt);
        const x = f.cx + g.x, z = f.cz + g.z;
        const y = floorAt(x, z) + f.dy * (1 - S.sstep(0, 0.3, f.t)) - g.under * f.H;
        o.position.set(x, y, z);
        if (f.solid) tipTo(o.quaternion, f.q0, g.dx, g.dz, g.tilt, f.turn + g.turn, f.roll * q);
        f.v.flag = null;
        f.v.aloft = f.v.fallen = true;
        D.CmdUnits.draw(f.v, dt);
        if (f.solid && env.fx.swirl && Math.random() < dt * 5 && q > 0.4 && q < 0.9) env.fx.swirl(x + (Math.random() - 0.5) * 5, y + g.under * f.H, z + (Math.random() - 0.5) * 5, -g.dz * 6 + g.dx * 3, g.dx * 6 + g.dz * 3, 0.25, 0.9);
      }
    },

    /** Lay the drawn hull of a unit on the moving sand, and sink it in when caught. */
    carry(v, dt) {
      v.tip = null;
      if (!worms.size && !v.held) {
        v.shift = null;
        return;
      }
      const S = Q(), o = v.obj, p = o.position, u = v.u;
      const h = ground ? ground.churnAt(p.x, p.z) : 0;
      let w = null;
      if (u && u.hp > 0) for (const c of worms.values()) if (c.shown && S.holds(c, u)) w = c;
      const solid = o.crowd && o.crowd.K;
      if (w || v.held) {
        const H = v.held || (v.held = { k: 0, t: 0, w, under: 0, tilt: 0, turn: 0, q: new THREE.Quaternion() });
        if (w) (H.w = w), (H.t += dt);
        H.k = S.sat(H.k + (w ? dt * 3 : -dt * 1.5));
        const e = S.sstep(0, 1, H.k), sink = S.sstep(0, 1, H.t);
        let dx = H.w.pit.x - p.x, dz = H.w.pit.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.5) (dx /= d), (dz /= d); else (dx = Math.cos(v.hull || 0)), (dz = Math.sin(v.hull || 0));
        const pull = Math.min(d * 0.3, 4) * e * (0.5 + 0.5 * sink);
        const x = p.x + dx * pull, z = p.z + dz * pull;
        const hh = ground ? ground.churnAt(x, z) : 0;
        H.under = e * (0.1 + 0.15 * sink);
        H.tilt = e * (0.3 + 0.15 * sink);
        H.turn = e * 0.25 * (0.4 + sink);
        const lift = ground && pull > 0 ? ground.heightAt(x, z) - ground.heightAt(p.x, p.z) : 0;
        v.shift = [x - p.x, hh + lift - H.under * tall(v), z - p.z];
        v.aloft = e > 0.3;
        if (solid) {
          const sl = ground ? downhill(x, z) : SL;
          v.tip = tipTo(H.q, o.quaternion, dx, dz, Math.max(H.tilt, Math.min(0.5, Math.atan(sl.g))), H.turn, ((u && u.id) % 2 ? 0.12 : -0.12) * e);
        }
        if (!w && H.k <= 0) (v.held = null), (v.aloft = false), (v.tip = null);
      } else if (h !== 0) {
        v.shift = [0, h, 0];
        if (solid && Math.abs(h) > 0.05) {
          const sl = downhill(p.x, p.z);
          if (sl.g > 0.01) v.tip = tipTo(v.lie || (v.lie = new THREE.Quaternion()), o.quaternion, sl.x, sl.z, Math.min(0.5, Math.atan(sl.g)) * S.sstep(0.05, 0.5, Math.abs(h)), 0, 0);
        }
      } else v.shift = null;
      if (D.CmdWorms.air) D.CmdWorms.air.carry(v, dt);
    },

    /** Take over a unit the worm has swallowed. */
    swallow(game, v) {
      const u = v.u, S = Q();
      if (!ground || !v.obj.visible || !S.swallowed(game, u)) return;
      const o = v.obj, s = v.shift || [0, 0, 0], H = v.held;
      const w = (H && H.w && !H.w.done && H.w) || host(o.position.x, o.position.z);
      if (!w || !w.shown) return;
      const x = o.position.x + s[0], y = o.position.y + s[1], z = o.position.z + s[2];
      const ht = tall(v), under = H ? H.under : 0;
      v.shift = null; v.tip = null;
      w.gulpT = 0;
      falls.push({ v, w, t: 0, cx: w.pit.x, cz: w.pit.z, ox: x - w.pit.x, oz: z - w.pit.z, H: ht, under, dy: y + under * ht - floorAt(x, z),
        tilt: H ? H.tilt : 0.1, turn: H ? H.turn : 0, q0: o.quaternion.clone(), solid: !!(o.crowd && o.crowd.K), roll: ((u.id | 0) % 2 ? 1 : -1) * 0.3 });
    },

    clear(g) {
      for (const v of worms.values()) {
        if (v.b) freeVeil(v);
        v.done = true;
      }
      worms.clear();
      falls.length = 0;
      ground = null;
      if (g) g.setPits([]);
      const fx = D.FP && D.FP.debug && D.FP.debug().fx;
      if (fx && fx.churn) fx.churn([]);
    },

    /** Get ready ahead of the first worm. Returns a hidden stand-in once built. */
    prepare(g, budget) {
      if (!g || !g.U || !THREE || !Q().texture(THREE, budget)) return null;
      if (!standIn) {
        const b = takeVeil(g);
        freeVeil({ b });
        standIn = b.o;
      }
      return standIn;
    },

    debug: () => [...worms.values()],
    falling: () => falls.length,
  };
})(typeof window !== 'undefined' ? window : globalThis);
