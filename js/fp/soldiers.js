/* global Dune2 */
/**
 * Rigged, animated First World War infantry. One soldier model is redressed
 * for each nation with its own uniform colors, steel helmet and rifle.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let THREE = null;
  let base = null;
  let geo = null;
  let srcMat = null;
  let clips = null;
  const rest = {};
  const templates = new Map();
  const shared = {};

  const LOOP = ['rifle-idle', 'rifle-fire', 'rifle-reload', 'rifle-walk', 'rifle-run'];
  const DEATHS = ['death-a', 'death-d'];

  // ---------- falling ----------

  const BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
  const UP = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
  const MIRROR = [0, 1, 2, 3, 4, 8, 9, 10, 5, 6, 7, 14, 15, 16, 11, 12, 13];
  const NB = BONES.length, HZ = 30;
  // Where each fall is joined, a stretch to hurry through, and how far the body is raised at rest.
  const FALLS = {
    'death-a': { from: 1.5, rush: [2.45, 3.25, 2.4], to: 4.3, lift: 0.03, fwd: true },
    'death-d': { from: 0.3, rush: [0.45, 0.8, 1.5], to: 2.0, lift: 0.06, fwd: false },
  };
  const tables = new Map();
  let ground = null, lastFall = -1, fallSet = null;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const sm = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };

  /** Resample a fall, or its mirror image, into flat tables. */
  function fallTable(clip, name, mirror) {
    const key = clip.uuid + (mirror ? 'm' : '');
    if (tables.has(key)) return tables.get(key);
    const n = Math.max(2, Math.ceil(clip.duration * HZ) + 1);
    const q = new Float32Array(n * NB * 4), p = new Float32Array(n * 3);
    for (let i = 3; i < q.length; i += 4) q[i] = 1;
    for (let i = 0; i < n; i++) p[i * 3 + 1] = 0.9;
    for (const t of clip.tracks) {
      const [bone, prop] = t.name.split('.');
      let b = BONES.indexOf(bone);
      if (b < 0) continue;
      if (mirror) b = MIRROR[b];
      const it = t.createInterpolant();
      for (let i = 0; i < n; i++) {
        const v = it.evaluate(Math.min(clip.duration, i / HZ));
        if (prop === 'quaternion') {
          const o = (i * NB + b) * 4;
          q[o] = v[0]; q[o + 1] = mirror ? -v[1] : v[1]; q[o + 2] = mirror ? -v[2] : v[2]; q[o + 3] = v[3];
        } else if (prop === 'position' && b === 0) {
          p[i * 3] = mirror ? -v[0] : v[0]; p[i * 3 + 1] = v[1]; p[i * 3 + 2] = v[2];
        }
      }
    }
    const F = FALLS[name] || { from: 0, rush: [0, 0, 1], to: clip.duration, lift: 0, fwd: p[(n - 1) * 3 + 2] > p[2] };
    const tab = { q, p, n, F: Object.assign({}, F, { to: Math.min(F.to, clip.duration) }) };
    tables.set(key, tab);
    return tab;
  }

  function sample(tab, t, Q, P, tmp) {
    const f = Math.max(0, Math.min(tab.n - 1.001, t * HZ)), i = Math.floor(f), k = f - i;
    P.set(tab.p[i * 3], tab.p[i * 3 + 1], tab.p[i * 3 + 2]).lerp(tmp.v.fromArray(tab.p, i * 3 + 3), k);
    if (Q) for (let b = 0; b < NB; b++) Q[b].fromArray(tab.q, (i * NB + b) * 4).slerp(tmp.q.fromArray(tab.q, ((i + 1) * NB + b) * 4), k);
  }

  /** Joint positions and turns in asset space. */
  function fk(off, Q, P, W, WQ) {
    W[0].copy(P); WQ[0].copy(Q[0]);
    for (let b = 1; b < NB; b++) {
      const u = UP[b];
      W[b].copy(off[b]).applyQuaternion(WQ[u]).add(W[u]);
      WQ[b].multiplyQuaternions(WQ[u], Q[b]);
    }
  }

  /**
   * Stand a man upright again where he was, after the squad root has been
   * tilted and raised to lie on the ground.
   */
  function upright(s) {
    const h = s.holder, root = h.parent;
    if (s.upright || !root || !s.stood) return;
    const st = s.stood;
    s.upright = true;
    if (Math.abs(st.x - root.position.x) > 0.5 || Math.abs(st.z - root.position.z) > 0.5) return;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), root.rotation.y);
    const was = new THREE.Matrix4().compose(new THREE.Vector3(root.position.x, st.y, root.position.z), yaw, root.scale);
    h.updateMatrix();
    root.updateMatrix();
    const m = root.matrix.clone().invert().multiply(was).multiply(h.matrix);
    const sc = new THREE.Vector3();
    m.decompose(h.position, h.quaternion, sc);
  }

  /** Least-squares plane through ground heights under some points: y = a + x*gx + z*gz. */
  function plane(pts, g) {
    let mx = 0, mz = 0, my = 0;
    const ys = pts.map((p) => { const y = g(p.x, p.z); mx += p.x; mz += p.z; my += y; return y; });
    mx /= pts.length; mz /= pts.length; my /= pts.length;
    let xx = 0.02, xz = 0, zz = 0.02, xy = 0, zy = 0;
    pts.forEach((p, i) => { const x = p.x - mx, z = p.z - mz, y = ys[i] - my; xx += x * x; xz += x * z; zz += z * z; xy += x * y; zy += z * y; });
    const det = xx * zz - xz * xz;
    let gx = (xy * zz - zy * xz) / det, gz = (zy * xx - xy * xz) / det;
    const k = Math.hypot(gx, gz);
    if (k > 0.7) { gx *= 0.7 / k; gz *= 0.7 / k; }
    return { x: mx, y: my, z: mz, gx, gz };
  }

  function segDist(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
    const t = l > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l)) : 0;
    return Math.hypot(px - ax - dx * t, pz - az - dz * t);
  }

  const GUN_DT = 1 / 60, GUN_R = 0.04;
  /** Drop a rod held at points a and b. Returns its path as [ax, ay, az, bx, by, bz] per step. */
  function dropRod(a, b, va, vb, g, secs) {
    const L = a.distanceTo(b), steps = Math.ceil(secs / GUN_DT), out = new Float32Array((steps + 1) * 6);
    const P = [a.x, a.y, a.z, b.x, b.y, b.z], V = [va.x, va.y, va.z, vb.x, vb.y, vb.z];
    out.set(P, 0);
    const sub = 2, h = GUN_DT / sub;
    let hit = -1, still = 0, end = steps;
    const floor = [g(P[0], P[2]), g(P[3], P[5])];
    for (let i = 1; i <= steps; i++) {
      let touch = 0;
      for (let e = 0; e < 2; e++) floor[e] = g(P[e * 3], P[e * 3 + 2]) + GUN_R;
      for (let k = 0; k < sub; k++) {
        for (let e = 0; e < 6; e += 3) {
          V[e + 1] -= 9.8 * h;
          P[e] += V[e] * h; P[e + 1] += V[e + 1] * h; P[e + 2] += V[e + 2] * h;
        }
        for (let it = 0; it < 3; it++) {
          for (let e = 0; e < 2; e++) {
            const o = e * 3;
            if (P[o + 1] > floor[e]) continue;
            P[o + 1] = floor[e];
            if (it === 0) {
              touch |= 1 << e;
              if (hit < 0) hit = i;
              if (V[o + 1] < 0) V[o + 1] = V[o + 1] < -1.2 ? -V[o + 1] * 0.22 : 0;
              const f = Math.exp(-9 * h);
              V[o] *= f; V[o + 2] *= f;
            } else if (V[o + 1] < 0) V[o + 1] = 0;
          }
          const dx = P[3] - P[0], dy = P[4] - P[1], dz = P[5] - P[2], d = Math.hypot(dx, dy, dz) || 1;
          const nx = dx / d, ny = dy / d, nz = dz / d, c = (d - L) / 2;
          P[0] += nx * c; P[1] += ny * c; P[2] += nz * c; P[3] -= nx * c; P[4] -= ny * c; P[5] -= nz * c;
          const r = ((V[3] - V[0]) * nx + (V[4] - V[1]) * ny + (V[5] - V[2]) * nz) / 2;
          V[0] += nx * r; V[1] += ny * r; V[2] += nz * r; V[3] -= nx * r; V[4] -= ny * r; V[5] -= nz * r;
        }
      }
      out.set(P, i * 6);
      const sp = Math.hypot(V[0], V[1], V[2]) + Math.hypot(V[3], V[4], V[5]);
      still = touch === 3 && sp < 0.15 ? still + 1 : 0;
      if (still > 6) { end = i; break; }
    }
    // Whatever is left unsettled is laid down over the last moments.
    const o = end * 6, ga = g(out[o], out[o + 2]) + GUN_R, gb = g(out[o + 3], out[o + 5]) + GUN_R;
    const da = ga - out[o + 1], db = gb - out[o + 4], span = Math.min(end, 15);
    for (let i = 0; i < span; i++) { const w = sm(1 - i / span), j = (end - i) * 6; out[j + 1] += da * w; out[j + 4] += db * w; }
    return { path: out, end, hit: hit < 0 ? end : hit };
  }

  /**
   * Take over a man's bones and rifle for his fall. `set` maps clip names to
   * clips; `terrain` gives ground heights. Returns how long it lasts.
   */
  /** Clearance about a falling man, in his own frame: mates, hulls and stones. */
  function roomAbout(s, toWorld, inv, terrain) {
    const others = [], near = [], w = new THREE.Vector3(), e = toWorld.elements;
    for (const m of s.mates || []) {
      if (m === s || !m.holder.visible) continue;
      if (m.lain) others.push(m.lain.map((p) => p.clone().applyMatrix4(inv)));
      else { const p = m.holder.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv); others.push([p, p]); }
    }
    const crowd = D.FPIdle && D.FPIdle.hulls;
    if (crowd && crowd.gather) for (const q of crowd.gather({ x: e[12], z: e[14], near: [] })) {
      if (q.hl && Math.hypot(q.x - e[12], q.z - e[14]) < q.hl + 6) near.push(q);
    }
    const lead = (s.mates && s.mates[0]) || s;
    if (crowd && D.FPShock && D.FPShock.on) D.FPShock.wrecksAbout(lead.field, e[12], e[14], near);
    const F = D.FPDetour && terrain ? D.FPDetour.read(terrain, 'ground', lead.field) : null;
    const stones = F ? F.near(e[12], e[14], 5, []) : [];
    if (!others.length && !near.length && !stones.length) return null;
    return (x, z, passing) => {
      let m = 9;
      // On the way down he may pass close by a mate who is falling too.
      for (const o of others) m = Math.min(m, segDist(x, z, o[0].x, o[0].z, o[1].x, o[1].z) + (passing ? 0.2 : -0.1));
      if (!near.length && !stones.length) return m;
      w.set(x, 0, z).applyMatrix4(toWorld);
      for (const q of near) {
        const c = Math.cos(q.heading), n = Math.sin(q.heading), dx = w.x - q.x, dz = w.z - q.z;
        m = Math.min(m, Math.max(Math.abs(dx * c + dz * n) - q.hl, Math.abs(dz * c - dx * n) - q.hw));
      }
      if (stones.length) m = Math.min(m, D.FPDetour.room(stones, w.x, w.z, 2) + 0.1);
      return m;
    };
  }

  /** The killing blow as this man feels it, in his own frame. */
  function blowOn(s, toWorld, inv) {
    const B = D.FPFall.blow(s);
    if (!B) return null;
    let dx = B.dx, dz = B.dz;
    if (B.kind === 'blast') {
      // Thrown along the shell's flight and outward from where it burst.
      const e = toWorld.elements, ox = e[12] - B.x, oz = e[14] - B.z, l = Math.hypot(ox, oz);
      if (l > 0.3) {
        const k = dx || dz ? (D.FPShock && D.FPShock.on && D.FPIdle && D.FPIdle.hulls ? Math.min(3, 0.45 + l * 0.4) : Math.min(1.6, 0.45 + l * 0.25)) : 1;
        dx += (ox / l) * k; dz += (oz / l) * k;
      }
    }
    const l = Math.hypot(dx, dz);
    if (l < 1e-3) return { kind: B.kind, power: B.power, dx: 0, dz: 0 };
    const v = new THREE.Vector3(dx / l, 0, dz / l).transformDirection(inv);
    const m = Math.hypot(v.x, v.z) || 1;
    return { out: B.kind === 'blast' && !!D.FPShock && D.FPShock.on && !!D.FPIdle && !!D.FPIdle.hulls, kind: B.kind, power: B.power * (B.kind === 'blast' ? Math.max(0.6, 1 - Math.hypot(toWorld.elements[12] - B.x, toWorld.elements[14] - B.z) / 25) : 1), dx: v.x / m, dz: v.z / m };
  }

  function beginFall(s, set, terrain, live) {
    const V = () => new THREE.Vector3(), Qn = () => new THREE.Quaternion();
    const tmp = { v: V(), q: Qn() }, Y = new THREE.Vector3(0, 1, 0);
    const h = s.holder, model = s.model, gun = s.rifle;
    const bones = BONES.map((n) => model.getObjectByName(n));
    const off = bones.map((b) => b.position.clone());
    const from = bones.map((b) => b.quaternion.clone()), fromP = bones[0].position.clone();
    const helm = model.getObjectByName('helmet'), helmQ = helm ? helm.quaternion.clone() : null;

    // Rifle as it is held, in asset space.
    model.updateMatrixWorld(true);
    const gunP = V(), gunQ = Qn();
    new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(gun.matrixWorld).decompose(gunP, gunQ, V());

    const speed = s.cur === 'rifle-run' || s.cur === 'rifle-walk' ? s.mps || 0 : 0;
    // How far down on his belly he was.
    const gnd = s.idle && s.idle.fight && s.idle.fight.w > 0.5 && s.idle.fight.gnd, belly = Math.max(gnd ? gnd.u : 0, s.idle && s.idle.shock && D.FPShock ? D.FPShock.belly(s) : 0);
    const supine = !!(s.idle && s.idle.shock && D.FPShock && D.FPShock.supine(s));
    if (s.idle && D.FPIdle) D.FPIdle.release(s);
    if (live && D.FPGrip) D.FPGrip.fall(s);
    if (s.mixer) { delete s.mixer.update; s.mixer.stopAllAction(); }
    if (helm) helm.quaternion.copy(helmQ);
    for (const m of s.mates || [s]) upright(m);
    (h.parent || h).updateMatrixWorld(true);

    // Asset-oriented upright frame <-> holder and world.
    const flip = Qn().setFromAxisAngle(Y, Math.PI);
    const toWorld = model.matrixWorld.clone();
    const g = (x, z) => {
      if (!terrain) return 0;
      const e = toWorld.elements;
      const wx = e[0] * x + e[8] * z + e[12], wz = e[2] * x + e[10] * z + e[14];
      return (terrain.heightAt(wx, wz) - e[13]) / e[5];
    };

    // Worked out from what killed him, where that is known.
    let own = null;
    if (live && D.FPFall && D.FPFall.on && (fromP.y >= 0.4 || belly > 0)) {
      const inv0 = toWorld.clone().invert();
      own = D.FPFall.plan({ three: THREE, off, from, fromP, speed: belly > 0.3 ? 0 : speed, belly, supine, g, blow: blowOn(s, toWorld, inv0), room: roomAbout(s, toWorld, inv0, terrain) });
      s.fell = own.kind;
    }

    // Choose a fall unlike the last one. Runners go down forwards.
    const names = Object.keys(set);
    const low = fromP.y < 0.72;
    const n = names.length * 2;
    let pick = own ? 0 : (lastFall + 1 + Math.floor(Math.random() * 3)) % n;
    if (!own && lastFall >= 0 && n > 2 && pick >> 1 === lastFall >> 1 && Math.random() < 0.7) pick = (pick + 2) % n;
    // Runners pitch forwards; seated men slump back.
    const seated = fromP.y < 0.4;
    if (own) for (let i = 0; i < names.length; i++) if (fallTable(set[names[i]], names[i], 0).F.fwd === own.prone) { pick = i * 2; break; }
    if (!own && (speed > 2.5 || seated)) for (let i = 0; i < n; i++, pick = (pick + 1) % n) {
      if (pick !== lastFall && fallTable(set[names[pick >> 1]], names[pick >> 1], pick & 1).F.fwd === !seated) break;
    }
    if (!own) lastFall = pick;
    const name = names[pick >> 1], tab = own || fallTable(set[name], name, pick & 1), F = tab.F;
    s.cur = name;

    // Join the fall no higher than the hips already are.
    const P = V(), Q = BONES.map(Qn), W = BONES.map(V), WQ = BONES.map(Qn);
    const runs = speed > 2.5;
    let t0 = own ? 0 : F.from + (runs && F.fwd ? Math.min(0.35, F.to / 4) : 0);
    if (low && !own) {
      while (t0 < F.to - 0.5) { sample(tab, t0, null, P, tmp); if (P.y <= fromP.y + 0.02) break; t0 += 1 / HZ; }
      // Past the kick of the legs.
      if (seated) t0 = Math.min(F.to - 0.3, t0 + 0.25);
    }
    sample(tab, t0, Q, P, tmp);
    const P0 = P.clone();
    const delta = from.map((q, b) => q.clone().multiply(Q[b].clone().invert()));
    const shiftX = fromP.x - P0.x, shiftZ = fromP.z - P0.z, dy = fromP.y - P0.y;

    // Timing.
    const rate = own ? 1 : runs ? rnd(1.6, 1.85) : low ? rnd(1.05, 1.25) : rnd(1.25, 1.55);
    const clock = [t0];
    for (let t = t0; !own && t < F.to;) {
      const r = F.rush, mid = 1 + (r[2] - 1) * sm((t - r[0] + 0.15) / 0.3) * sm((r[1] + 0.15 - t) / 0.3);
      const ease = 0.35 + 0.65 * sm(clock.length / 15);
      t = Math.min(F.to, t + (rate * mid * ease) / 60);
      clock.push(t);
    }
    const blend = own ? 0.3 : seated ? 0.75 : low ? 0.55 : rnd(0.32, 0.42);
    const dur = own ? own.dur : Math.max(clock.length / 60, blend + 0.4);
    let twist = own ? 0 : runs ? rnd(-0.35, 0.35) : rnd(-0.8, 0.8);
    let carry = !own && speed > 0.5 ? Math.min(1.5, speed * rnd(0.16, 0.22)) : 0;
    const carryT = Math.min(dur, 0.8);
    // Keep off a mate who is already down, or still standing.
    const others = [];
    const inv = toWorld.clone().invert();
    for (const m of s.mates || []) {
      if (m === s || !m.holder.visible) continue;
      if (m.lain) others.push(m.lain.map((w) => w.clone().applyMatrix4(inv)));
      else { const w = m.holder.getWorldPosition(V()).applyMatrix4(inv); others.push([w, w]); }
    }
    // Nor into a hull standing by.
    const crowd = D.FPIdle && D.FPIdle.hulls, near = [];
    if (!own && crowd && crowd.gather) for (const q of crowd.gather({ x: toWorld.elements[12], z: toWorld.elements[14], near: [] })) {
      if (q.hl && Math.hypot(q.x - toWorld.elements[12], q.z - toWorld.elements[14]) < q.hl + 4) near.push(q);
    }
    const skin = (x, z) => {
      let m = 9;
      const w = tmp.v.set(x, 0, z).applyMatrix4(toWorld);
      for (const q of near) {
        const c = Math.cos(q.heading), n = Math.sin(q.heading), dx = w.x - q.x, dz = w.z - q.z;
        m = Math.min(m, Math.max(Math.abs(dx * c + dz * n) - q.hl, Math.abs(dz * c - dx * n) - q.hw));
      }
      return m;
    };
    if (near.length) while (carry > 0 && skin(fromP.x, fromP.z + carry + 1.2) < 0.4) carry = Math.max(0, carry - 0.3);
    if (!own && (others.length || near.length)) {
      sample(tab, F.to, Q, P, tmp);
      fk(off, Q, P, W, WQ);
      let room = -1;
      for (let i = 0; i < 9; i++) {
        const a = i ? (i % 2 ? 1 : -1) * (0.3 * Math.ceil(i / 2)) : twist, ca = Math.cos(a), sa = Math.sin(a);
        let c = 9;
        for (const b of [0, 4, 13]) {
          const x = W[b].x - P0.x, z = W[b].z - P0.z, X = fromP.x + x * ca + z * sa, Z = fromP.z - x * sa + z * ca + carry;
          for (const o of others) c = Math.min(c, segDist(X, Z, o[0].x, o[0].z, o[1].x, o[1].z));
          if (near.length) c = Math.min(c, skin(X, Z) + 0.4);
        }
        if (c > room) { room = c; twist = a; }
        if (c > 0.9) break;
      }
    }

    // How this man comes to lie: limbs swung about the vertical, head turned.
    sample(tab, F.to, Q, P, tmp);
    fk(off, Q, P, W, WQ);
    const vary = BONES.map(() => null);
    const swing = (b, axis, ang) => {
      const w = Qn().setFromAxisAngle(axis, ang);
      const par = WQ[UP[b]];
      vary[b] = par.clone().invert().multiply(w).multiply(par);
    };
    const axis = W[4].clone().sub(W[0]).setY(0).normalize();
    // Which way is outward for the left side.
    const side = Math.sign(axis.z * (W[5].x - W[2].x) - axis.x * (W[5].z - W[2].z)) || 1;
    const out = (b, tip, ang) => {
      // Positive ang swings the limb away from the body's midline.
      const d = W[tip].clone().sub(W[b]).setY(0);
      const sgn = b === 5 || b === 6 || b === 11 || b === 12 ? side : -side;
      const lat = new THREE.Vector3(axis.z * sgn, 0, -axis.x * sgn);
      // Rotating d about +Y by a positive angle moves it toward (d.z, -d.x).
      const dir = d.z * lat.x - d.x * lat.z >= 0 ? 1 : -1;
      swing(b, Y, dir * ang);
    };
    out(5, 7, rnd(-0.2, 0.5)); out(8, 10, rnd(-0.2, 0.5));
    out(6, 7, rnd(-0.5, 0.5)); out(9, 10, rnd(-0.5, 0.5));
    const leg = Math.random() < 0.5 ? 11 : 14, other = leg === 11 ? 14 : 11;
    const bend = rnd(0.1, 0.55);
    out(leg, 13, bend); out(leg + 1, leg + 2, -bend * rnd(0.8, 1.8));
    out(other, other + 2, rnd(-0.05, 0.2));
    swing(4, axis, rnd(-0.7, 0.7));
    swing(2, Y, rnd(-0.15, 0.15));

    const tq = Qn(), one = Qn(), X1 = new THREE.Vector3(1, 0, 0), lean = runs ? 0.4 : 0, lq = Qn();
    const poseAt = own ? (t) => sample(own, t, Q, P, tmp) : (t) => {
      const f = Math.min(clock.length - 1, t * 60), i = Math.floor(f), c = clock[i] + (clock[Math.min(clock.length - 1, i + 1)] - clock[i]) * (f - i);
      sample(tab, c, Q, P, tmp);
      const k = 1 - sm(t / blend), v = sm((t - 0.1) / (dur - 0.1));
      for (let b = 0; b < NB; b++) {
        if (vary[b] && v > 0) Q[b].premultiply(tq.identity().slerp(vary[b], v));
        if (k > 0) Q[b].premultiply(tq.identity().slerp(delta[b], k));
      }
      const u = Math.min(1, t / carryT), go = carry * (1 - (1 - u) * (1 - u));
      const a = twist * sm(t / (dur * 0.85)), ca = Math.cos(a), sa = Math.sin(a);
      const x = P.x - P0.x, z = P.z - P0.z;
      P.set(P0.x + shiftX + x * ca + z * sa, P.y + dy * k, P0.z + shiftZ - x * sa + z * ca + go);
      if (low && P.y > fromP.y) P.y = fromP.y;
      Q[0].premultiply(tq.setFromAxisAngle(Y, a));
      // A runner is pitched forwards over his feet.
      if (lean) {
        tq.setFromAxisAngle(X1, lean * Math.sin(Math.PI * Math.min(1, t / (dur * 0.8))));
        lq.copy(Q[0]).invert();
        Q[1].premultiply(lq.multiply(tq).multiply(Q[0]));
      }
    };

    // Fit the resting body to the ground beneath it.
    poseAt(dur + 1);
    fk(off, Q, P, W, WQ);
    const rest0 = W.map((w) => w.clone());
    const pts = [0, 2, 4, 7, 10, 12, 13, 15, 16].map((b) => rest0[b]);
    const pl = plane(pts, g);
    const tilt = Qn().setFromUnitVectors(Y, new THREE.Vector3(-pl.gx, 1, -pl.gz).normalize());
    const piv = new THREE.Vector3(pl.x, 0, pl.z);
    const place = V();
    // model origin o such that tilt*(piv) + o = (piv.x, pl.y, piv.z)
    place.copy(piv).applyQuaternion(tilt).negate().add(new THREE.Vector3(pl.x, pl.y + F.lift, pl.z));
    let worst = 0;
    for (const b of [0, 2, 4, 12, 15]) {
      const w = rest0[b].clone().applyQuaternion(tilt).add(place);
      worst = Math.min(worst, w.y - g(w.x, w.z) - rest0[b].y - F.lift);
    }
    place.y -= Math.max(-0.08, worst * 0.7);
    const lain = rest0.map((w) => w.clone().applyQuaternion(tilt).add(place));
    s.lain = [lain[4].clone().applyMatrix4(toWorld), lain[13].clone().applyMatrix4(toWorld)];

    // The rifle leaves the hands.
    let gunPath = null;
    if (gun) {
      let far = 0.8;
      if (gun.geometry) { if (!gun.geometry.boundingBox) gun.geometry.computeBoundingBox(); far = Math.min(1.2, gun.geometry.boundingBox.max.z - (s.heavy ? 0.05 : 0.25)); }
      const la = new THREE.Vector3(0, 0.02, -0.28), lb = new THREE.Vector3(0, 0.06, far);
      const A = la.clone().applyQuaternion(gunQ).add(gunP), Bp = lb.clone().applyQuaternion(gunQ).add(gunP);
      const mid = A.clone().add(Bp).multiplyScalar(0.5);
      const body = [[0, 4], [0, 13], [0, 16], [5, 7], [8, 10]];
      const clear = (x, z) => { let m = 9; for (const [i, j] of body) m = Math.min(m, segDist(x, z, lain[i].x, lain[i].z, lain[j].x, lain[j].z)); return m; };
      const grid = new Map();
      const at = (i, j) => {
        const key = (i + 2000) * 4000 + j + 2000;
        let v = grid.get(key);
        if (v === undefined) grid.set(key, (v = g(i / 4, j / 4)));
        return v;
      };
      const gc = (x, z) => {
        const i = Math.floor(x * 4), j = Math.floor(z * 4), u = x * 4 - i, w = z * 4 - j;
        const a = at(i, j), b = at(i, j + 1);
        return (a + (at(i + 1, j) - a) * u) * (1 - w) + (b + (at(i + 1, j + 1) - b) * u) * w;
      };
      const away = Math.atan2(mid.x - fromP.x, mid.z - fromP.z);
      const drift = carry / carryT * 1.1;
      let best = null, score = -1e9;
      for (let i = 0; i < 7; i++) {
        const ang = away + (i - 3) * 0.45 + rnd(-0.15, 0.15), push = rnd(0.35, 1.0) * (s.heavy ? 0.7 : 1);
        const ox = own ? own.vx : 0, oz = own ? own.vz : 0, oy = own ? own.vy : 0;
        const vx = Math.sin(ang) * push + ox, vz = Math.cos(ang) * push + drift + oz, spin = rnd(-0.5, 0.5) * (oy > 0 ? 3 : 1);
        const va = new THREE.Vector3(vx - Math.cos(ang) * spin, rnd(-0.4, 0.1) + oy, vz + Math.sin(ang) * spin);
        const vb = new THREE.Vector3(vx + Math.cos(ang) * spin, rnd(-0.7, 0.1) + oy * 1.4, vz - Math.sin(ang) * spin);
        // A rifle stood on its butt topples over.
        if (Math.abs(Bp.y - A.y) > 0.6) {
          // Pushed over at once, so that it does not balance on one end.
          const top = Bp.y > A.y ? vb : va, bot = top === vb ? va : vb, k = 1.3 / push;
          top.set(vx * k, -0.2, Math.cos(ang) * 1.3 + drift); bot.set(0, 0, drift * 0.5);
        }
        const r = dropRod(A, Bp, va, vb, gc, 1.5), o = r.end * 6, p = r.path;
        let c = 9;
        for (let k = 0; k <= 4; k++) c = Math.min(c, clear(p[o] + ((p[o + 3] - p[o]) * k) / 4, p[o + 2] + ((p[o + 5] - p[o + 2]) * k) / 4));
        const went = Math.hypot((p[o] + p[o + 3]) / 2 - mid.x - ox * 0.5, (p[o + 2] + p[o + 5]) / 2 - mid.z - drift * 0.4 - oz * 0.5);
        const flat = Math.hypot(p[o + 3] - p[o], p[o + 5] - p[o + 2]) / A.distanceTo(Bp);
        const sc = Math.min(c, 0.4) * 4 - went * 0.8 - (flat < 0.8 ? 5 : 0) - r.end * 0.01;
        if (sc > score) { score = sc; best = r; }
      }
      // Roll onto whichever side is nearer.
      const p = best.path, o = best.end * 6;
      const ax0 = Bp.clone().sub(A).normalize(), ax1 = new THREE.Vector3(p[o + 3] - p[o], p[o + 4] - p[o + 1], p[o + 5] - p[o + 2]).normalize();
      const up0 = new THREE.Vector3(0, 1, 0).applyQuaternion(gunQ);
      const carried = up0.clone().applyQuaternion(Qn().setFromUnitVectors(ax0, ax1));
      const flatUp = new THREE.Vector3().crossVectors(Y, ax1);
      if (flatUp.lengthSq() < 1e-4) flatUp.set(1, 0, 0);
      flatUp.normalize();
      if (flatUp.dot(carried) < 0) flatUp.negate();
      gunPath = Object.assign(best, { ax0, flatUp, mid: la.clone().add(lb).multiplyScalar(0.5) });
      h.add(gun);
      gun.scale.set(1, 1, 1);
    }

    const total = Math.max(dur, gunPath ? gunPath.end * GUN_DT + 0.1 : 0);
    const m4 = new THREE.Matrix4(), ax = V(), upv = V(), rt = V(), gq = Qn(), fq = Qn(), ctr = V();
    if (s.shade) s.shade.visible = false;
    const mq = Qn();
    const show = (t) => {
      poseAt(t);
      for (let b = 0; b < NB; b++) bones[b].quaternion.copy(Q[b]);
      bones[0].position.copy(P);
      const e = sm(t / (dur * 0.9));
      mq.slerpQuaternions(one, tilt, e);
      model.quaternion.multiplyQuaternions(flip, mq);
      // Swing about the pivot so the body does not slide while it tilts.
      tmp.v.copy(piv).applyQuaternion(mq).negate().add(piv);
      const fx = place.x + (ctr.copy(piv).applyQuaternion(tilt).x - piv.x), fy = place.y + ctr.y, fz = place.z + ctr.z - piv.z;
      tmp.v.x += fx * e; tmp.v.y += fy * e; tmp.v.z += fz * e;
      model.position.set(-tmp.v.x, tmp.v.y, -tmp.v.z);
      if (helm) helm.quaternion.slerpQuaternions(helmQ, one, e);
      if (gunPath) {
        const G = gunPath, f = Math.min(G.end, t / GUN_DT), i = Math.min(G.end - 1, Math.floor(f)), k = f - i, p = G.path, a = i * 6, b = a + 6;
        const L = (j) => p[a + j] + (p[b + j] - p[a + j]) * k;
        ax.set(L(3) - L(0), L(4) - L(1), L(5) - L(2)).normalize();
        ctr.set((L(0) + L(3)) / 2, (L(1) + L(4)) / 2, (L(2) + L(5)) / 2);
        gq.setFromUnitVectors(G.ax0, ax).multiply(gunQ);
        rt.crossVectors(G.flatUp, ax);
        if (rt.lengthSq() > 1e-3) {
          rt.normalize(); upv.crossVectors(ax, rt);
          fq.setFromRotationMatrix(m4.makeBasis(rt, upv, ax));
          gq.slerp(fq, sm(f / Math.max(12, Math.min(G.end, G.hit + 14))));
        }
        ctr.sub(tmp.v.copy(G.mid).applyQuaternion(gq));
        gun.position.set(-ctr.x, ctr.y, -ctr.z);
        gun.quaternion.multiplyQuaternions(flip, gq);
      }
    };
    let t = 0, done = false;
    show(0);
    if (s.mixer) s.mixer.update = function (dt) {
      if (!done) {
        t += dt;
        if (t >= total) { t = total + 1; done = true; }
        show(t);
      }
      return this;
    };
    return total + 0.3;
  }

  const UNIFORM = {
    // Doughboy olive drab, M1917 helmet, Springfield.
    usa: { cloth: '#6a6046', helmet: '#4e4a38', pack: '#645e48', web: '#7d7458', legs: [0.95, 0.88, 0.82], boots: 0, kind: 'brodie', rifle: 1.1 },
    // Feldgrau, Stahlhelm, tall boots, Gewehr 98.
    ger: { cloth: '#5c6058', helmet: '#4b4e48', pack: '#5a4632', web: '#3e2e22', legs: [0.86, 0.85, 0.9], boots: 1, kind: 'stahl', rifle: 1.25 },
    // Khaki serge, Brodie helmet, Lee-Enfield.
    uk: { cloth: '#72624a', helmet: '#55524a', pack: '#726850', web: '#8c8468', legs: [0.92, 0.88, 0.86], boots: 0, kind: 'brodie', rifle: 1.13 },
  };

  // ---------- body ----------

  /** Strip the source helmet and tag each vertex with the region it belongs to. */
  function prepareBody(src) {
    const g = new THREE.BufferGeometry();
    const n = src.attributes.position.count;
    for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
      const a = src.attributes[k];
      const arr = k === 'skinIndex' ? new Uint16Array(n * 4) : new Float32Array(n * a.itemSize);
      for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
      g.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
    }
    const p = g.attributes.position.array;
    const head = rest.Head;
    const isHelmet = (i) => {
      const x = Math.abs(p[i * 3]), y = p[i * 3 + 1], z = p[i * 3 + 2] - head.z;
      return y > 1.65 || (y > 1.555 && (x > 0.1 || z > 0.14)) || (y > 1.565 && z < -0.1) || (y > 1.61 && x > 0.097);
    };
    const idx = [];
    const I = src.index.array;
    for (let i = 0; i < I.length; i += 3) if (!isHelmet(I[i]) && !isHelmet(I[i + 1]) && !isHelmet(I[i + 2])) idx.push(I[i], I[i + 1], I[i + 2]);
    g.setIndex(idx);
    // region: x = may be skin (face or hands), y = openness to light, z = backpack, w = upper arm.
    const reg = new Float32Array(n * 4);
    const v = new THREE.Vector3();
    const si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
    const arm = shared.armBones;
    for (let i = 0; i < n; i++) {
      v.fromArray(p, i * 3);
      let hand = 0, upper = 0;
      for (let c = 0; c < 4; c++) {
        if (arm.hands.has(si[i * 4 + c])) hand += sw[i * 4 + c];
        if (arm.upper === si[i * 4 + c]) upper += sw[i * 4 + c];
      }
      const face = v.y > 1.47;
      reg[i * 4] = face || hand > 0.3 ? 1 : 0;
      reg[i * 4 + 1] = 0;
      reg[i * 4 + 2] = v.z < -0.12 ? 1 : 0;
      reg[i * 4 + 3] = upper > 0.6 ? 1 : 0;
    }
    g.setAttribute('region', new THREE.BufferAttribute(reg, 4));
    g.computeBoundingSphere();
    g.boundingSphere.radius = 2;
    return g;
  }

  // Each man in a squad wears one of these: [brightness, warmth, fade, dirt, skin tone, build].
  const LOOKS = [
    [0.86, -0.4, 0.1, 0.95, 0.72, 1.03],
    [1.12, 0.5, 0.7, 0.45, 1.0, 0.97],
    [0.97, 0.8, 0.3, 0.75, 0.86, 1.0],
    [1.04, -0.8, 0.5, 0.6, 0.62, 1.04],
    [0.92, 0.2, 0.85, 1.0, 0.92, 0.96],
  ];
  let made = 0;

  /** Tileable wear: r broad mottling, g blotches, b wool grain, a creases. */
  function wearTexture() {
    const N = 256;
    let seed = 1917;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const lattice = (fx, fy) => {
      const L = new Float32Array(fx * fy).map(rnd);
      return (x, y) => {
        const u = (x / N) * fx, v = (y / N) * fy;
        const i = Math.floor(u), j = Math.floor(v);
        let a = u - i, b = v - j;
        a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const i0 = i % fx, i1 = (i + 1) % fx, j0 = (j % fy) * fx, j1 = ((j + 1) % fy) * fx;
        return (L[j0 + i0] * (1 - a) + L[j0 + i1] * a) * (1 - b) + (L[j1 + i0] * (1 - a) + L[j1 + i1] * a) * b;
      };
    };
    const fbm = (f, oct, sy) => {
      const ls = [];
      for (let o = 0; o < oct; o++) ls.push(lattice(f << o, (sy || f) << o));
      const out = new Float32Array(N * N);
      let lo = 9, hi = -9;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let s = 0, w = 1;
        for (const l of ls) (s += l(x, y) * w), (w *= 0.55);
        out[y * N + x] = s; lo = Math.min(lo, s); hi = Math.max(hi, s);
      }
      return out.map((s) => Math.max(0, Math.min(1, ((s - lo) / (hi - lo) - 0.5) * 1.3 + 0.5)));
    };
    const ch = [fbm(4, 4), fbm(8, 4), fbm(64, 2), fbm(3, 3, 10)];
    const d = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      const x = i % N, y = (i / N) | 0;
      const twill = ((x + y) & 3) < 2 ? 0.08 : -0.08;
      d[i * 4] = ch[0][i] * 255;
      d[i * 4 + 1] = ch[1][i] * 255;
      d[i * 4 + 2] = Math.max(0, Math.min(1, ch[2][i] * 0.7 + rnd() * 0.3 + twill)) * 255;
      d[i * 4 + 3] = ch[3][i] * 255;
    }
    const t = new THREE.DataTexture(d, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  /** Rough self-occlusion of the body at rest, stored in region.y. */
  function bakeOcclusion(g) {
    const p = g.attributes.position.array, nr = g.attributes.normal.array, reg = g.attributes.region.array;
    const I = g.index.array;
    const C = 0.03, W = 40, H = 64;
    const grid = new Uint8Array(W * H * W);
    const cell = (x, y, z) => {
      const i = Math.floor(x / C) + 20, j = Math.floor(y / C) + 2, k = Math.floor(z / C) + 20;
      return i < 0 || j < 0 || k < 0 || i >= W || j >= H || k >= W ? -1 : (j * W + k) * W + i;
    };
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      for (const [u, v] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5], [0.33, 0.33]]) {
        const w = 1 - u - v;
        const q = cell(p[a] * w + p[b] * u + p[c] * v, p[a + 1] * w + p[b + 1] * u + p[c + 1] * v, p[a + 2] * w + p[b + 2] * u + p[c + 2] * v);
        if (q >= 0) grid[q] = 1;
      }
    }
    const dirs = [];
    for (let i = 0; i < 14; i++) {
      const y = 1 - (2 * (i + 0.5)) / 14, r = Math.sqrt(1 - y * y), a = i * 2.4;
      dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    const n = p.length / 3;
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const nx = nr[i * 3], ny = nr[i * 3 + 1], nz = nr[i * 3 + 2];
      let occ = 0, tot = 0;
      for (const d of dirs) {
        const w = d[0] * nx + d[1] * ny + d[2] * nz;
        if (w < 0.25) continue;
        tot += w;
        for (let s = 0.06; s < 0.2; s += 0.03) {
          const q = cell(x + nx * 0.02 + d[0] * s, y + ny * 0.02 + d[1] * s, z + nz * 0.02 + d[2] * s);
          if (q >= 0 && grid[q]) { occ += w * (1.2 - s * 3); break; }
        }
      }
      reg[i * 4 + 1] = tot ? Math.max(0.35, 1 - (occ / tot) * 1.1) : 1;
    }
    // Smooth across neighbours.
    const sum = new Float32Array(n), cnt = new Float32Array(n);
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + ((e + 1) % 3)];
      sum[a] += reg[b * 4 + 1]; cnt[a]++;
      sum[b] += reg[a * 4 + 1]; cnt[b]++;
    }
    for (let i = 0; i < n; i++) if (cnt[i]) reg[i * 4 + 1] = (reg[i * 4 + 1] + sum[i] / cnt[i]) / 2;
  }

  function bodyMaterial(U, house, look) {
    const L = LOOKS[look || 0];
    const m = new THREE.MeshStandardMaterial({ map: srcMat.map, normalMap: srcMat.normalMap, roughness: 1, metalness: 0, side: THREE.DoubleSide });
    m.normalScale.set(1.5, 1.5);
    const cloth = new THREE.Color(U.cloth);
    cloth.r *= 1 + L[1] * 0.07; cloth.b *= 1 - L[1] * 0.1;
    const grey = cloth.r * 0.3 + cloth.g * 0.59 + cloth.b * 0.11;
    cloth.lerp(new THREE.Color(grey * 1.12, grey * 1.04, grey * 0.92), L[2] * 0.4).multiplyScalar(L[0]);
    const uni = {
      uCloth: { value: cloth },
      uLegs: { value: cloth.clone().multiply(new THREE.Color(...U.legs)) },
      uWeb: { value: new THREE.Color(U.web).multiplyScalar(0.9 + (L[0] - 0.9) * 0.6) },
      uPack: { value: new THREE.Color(U.pack).multiplyScalar(1.04 - (L[0] - 1) * 0.5) },
      uBand: { value: house.clone().lerp(new THREE.Color('#6a5e4c'), 0.45).multiplyScalar(0.72) },
      uBoots: { value: U.boots },
      uWear: { value: shared.wear },
      uLook: { value: new THREE.Vector4(L[3], L[4], (look || 0) * 0.37, (look || 0) * 0.61) },
    };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 region; varying vec4 vR; varying vec3 vRest; varying vec3 vRN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = region; vRest = position; vRN = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vR; varying vec3 vRest; varying vec3 vRN; uniform vec3 uCloth; uniform vec3 uLegs; uniform vec3 uWeb; uniform vec3 uPack; uniform vec3 uBand; uniform float uBoots; uniform sampler2D uWear; uniform vec4 uLook;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 c = diffuseColor.rgb;
          float lum = dot(c, vec3(0.3, 0.59, 0.11));
          float avg = dot(texture2D(map, vMapUv, 4.0).rgb, vec3(0.3, 0.59, 0.11));
          float cav = clamp(lum / max(avg, 0.01), 0.6, 1.4);
          float rg = c.r / max(c.g, 0.002);
          float skin = step(0.5, vR.x) * smoothstep(1.25, 1.6, rg);
          skin = max(skin, step(0.5, vR.x) * step(vRest.y, 1.4));
          float y = vRest.y, ax = abs(vRest.x);
          vec3 rn = normalize(vRN);
          // Wear lies in the body's own frame so it moves with the limbs.
          vec2 wq = vec2(vRest.x + vRest.z * 0.8, vRest.y + vRest.z * 0.45) + uLook.zw;
          vec4 w1 = texture2D(uWear, wq * 1.3);
          vec4 w2 = texture2D(uWear, wq * 4.1 + 0.5);
          float grain = texture2D(uWear, vMapUv * 9.0).b - 0.5;
          float crease = w2.a - 0.5;

          float shade = 0.9 * pow(clamp(lum / 0.13, 0.2, 2.4), 1.25) * mix(1.0, cav, 0.55);
          float legs = smoothstep(2.85, 3.15, c.g / max(c.b, 0.002)) * (1.0 - step(0.84, y)) * step(0.4, y);
          vec3 tint = mix(mix(uCloth, uLegs, legs), uPack, vR.z);
          // Sun-faded and sweat-darkened patches.
          tint *= 0.88 + 0.24 * w1.r;
          tint = mix(tint, vec3(dot(tint, vec3(0.33))) * 1.08, smoothstep(0.45, 0.9, w1.g) * 0.25);
          vec3 o = tint * shade;
          o = mix(o, c * 0.65, 0.08);
          // Straps and belt stand out pale in the source paint.
          float web = smoothstep(0.185, 0.225, lum) * step(0.85, y) * step(y, 1.46) * (1.0 - smoothstep(0.17, 0.21, ax)) * (1.0 - vR.z);
          o = mix(o, uWeb * clamp(lum / 0.22, 0.7, 1.3) * cav, web * 0.75);
          // Puttees.
          float puttee = (1.0 - smoothstep(0.42, 0.46, y)) * (1.0 - uBoots);
          o = mix(o, o * vec3(0.86, 0.84, 0.8), puttee);
          o *= 1.0 + grain * 0.32 + crease * 0.22;
          float boot = max(1.0 - step(0.12, y) * (1.0 - step(lum, 0.08) * step(y, 0.16)), uBoots * (1.0 - step(0.44, y)));
          vec3 leather = vec3(0.05, 0.035, 0.025) * clamp(lum / 0.12, 0.9, 1.6) * mix(1.2, 0.62, uBoots);
          leather *= (0.9 + 0.5 * w2.g) * mix(1.0, cav, 0.6);
          o = mix(o, leather, boot);
          float band = step(0.5, vR.w) * step(0.22, vRest.x) * (1.0 - smoothstep(0.024, 0.03, abs(y - 1.27) + (w2.g - 0.5) * 0.012));
          o = mix(o, uBand * clamp(lum / 0.13, 0.5, 1.4) * (0.75 + 0.4 * w1.g + grain * 0.5), band);
          // Weathered skin.
          float face = step(1.4, y);
          vec3 sk = mix(vec3(lum), c, 0.62) * vec3(0.64, 0.53, 0.45) * (0.6 + 0.45 * uLook.y);
          sk *= (0.9 + 0.2 * w2.r) * mix(1.0, cav, 0.8);
          sk = mix(sk, sk * vec3(0.7, 0.62, 0.55), smoothstep(0.55, 0.8, w1.g) * uLook.x * 0.6);
          o = mix(o, sk, skin);
          // Earth caked on the legs and knees, dust settled on the shoulders.
          float dk = uLook.x;
          float blot = (w1.g - 0.5) * 0.3 + (w2.r - 0.5) * 0.2 + (lum - 0.15) * 1.0;
          float dirt = (1.0 - smoothstep(-0.15, 0.4 + 0.4 * dk, y + blot)) * (0.45 + 0.3 * dk) * (1.0 - 0.25 * uBoots);
          float knee = (1.0 - smoothstep(0.04, 0.14, abs(y - 0.5) + blot * 0.2)) * smoothstep(0.1, 0.7, rn.z) * dk * 0.45;
          float settle = smoothstep(0.35, 0.9, rn.y) * smoothstep(0.2, 0.8, w2.r) * (0.12 + 0.22 * dk);
          float film = smoothstep(0.45, 0.95, w1.r * 0.6 + w2.r * 0.45) * 0.2 * dk;
          dirt = clamp(max(max(dirt, knee), max(settle, film)), 0.0, 0.8) * (1.0 - skin * 0.85) * (1.0 - band * 0.5);
          vec3 earth = vec3(0.27, 0.2, 0.13) * (0.85 + 0.3 * w2.b) * mix(1.0, cav, 0.8) * mix(0.8, 1.1, clamp(lum / 0.16, 0.0, 1.0));
          // Grime gathers in the folds.
          o *= mix(0.82, 1.0, smoothstep(0.6, 0.95, cav));
          diffuseColor.rgb = mix(o, earth, dirt);
          float sAO = vR.y * mix(0.75, 1.0, smoothstep(0.0, 0.35, y));
          sAO *= 1.0 - 0.3 * face * smoothstep(1.52, 1.6, y);
          float wool = (1.0 - skin) * (1.0 - boot);`
        )
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.97, mix(0.55, 0.8, w2.g), boot);
          roughnessFactor = mix(roughnessFactor, 0.72 + w2.g * 0.15, skin);
          roughnessFactor = mix(roughnessFactor, 1.0, dirt);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize(normal + vec3(grain, crease * 0.6 + (w2.b - 0.5) * 0.5, 0.0) * 0.35 * wool);`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          float spec = mix(0.8, 0.3, max(wool, dirt));
          reflectedLight.indirectDiffuse *= mix(1.0, sAO, 0.8);
          reflectedLight.directDiffuse *= mix(1.0, sAO, 0.45);
          reflectedLight.indirectSpecular *= sAO * spec;
          reflectedLight.directSpecular *= spec;
          // Soft nap of wool at grazing angles.
          float nap = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          reflectedLight.directDiffuse *= 1.0 + nap * nap * 0.35 * wool;`);
    };
    m.customProgramCacheKey = () => 'ww1-soldier';
    return D.FPSoldierKit ? D.FPSoldierKit.body(m, Object.keys(UNIFORM).find((k) => UNIFORM[k] === U), look || 0, L) : m;
  }

  /** Painted steel and wood: mottled, scuffed and dusty. */
  function kitMaterial(helm) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: helm ? 0.8 : 0.6, metalness: 0, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uWear = { value: shared.wear };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vK;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vK; uniform sampler2D uWear;')
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + (helm ? `
          vec2 kq = vec2(vK.x + vK.y * 0.6, vK.z - vK.y * 0.7);
          vec4 k1 = texture2D(uWear, kq * 3.0);
          vec4 k2 = texture2D(uWear, kq * 11.0);
          float shell = step(0.035, diffuseColor.g);
          float kDust = smoothstep(0.08, 0.19, vK.y + (k1.g - 0.5) * 0.12) * (0.15 + 0.25 * k2.r) * shell;
          float kChip = smoothstep(0.72, 0.8, k2.g * 0.6 + k2.b * 0.45) * shell;
          diffuseColor.rgb *= 0.85 + 0.35 * k1.r + (k2.b - 0.5) * 0.4;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.06, 0.04), kChip * 0.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.18, 0.12), kDust);
          float kR = mix(0.85, 0.62 + 0.3 * k1.g, shell);
          kR = mix(kR, 1.0, kDust);
          float kS = mix(0.3, 0.75, shell) * (1.0 - kDust);` : `
          float steel = step(diffuseColor.r, diffuseColor.g * 1.3);
          vec4 k1 = texture2D(uWear, vec2(vK.z * 0.8, (vK.x + vK.y) * 9.0));
          vec4 k2 = texture2D(uWear, vec2(vK.z * 5.0, (vK.x - vK.y) * 5.0));
          diffuseColor.rgb *= mix(0.6 + 0.9 * k1.g, 0.8 + 0.6 * k2.g, steel);
          float kDust = smoothstep(0.5, 0.8, k2.r) * 0.25;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.15, 0.1), kDust);
          float kR = mix(0.6, 0.45 + 0.2 * k2.g, steel);
          float kS = 0.8;`))
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kR;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectSpecular *= kS; reflectedLight.directSpecular *= kS;');
    };
    m.customProgramCacheKey = () => (helm ? 'ww1-helmet' : 'ww1-rifle');
    return m;
  }

  /** Soft shade on the ground under a man's feet. */
  function contactBlob() {
    if (!shared.blob) {
      const N = 64, d = new Uint8Array(N * N * 4);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const r = Math.hypot(x - 31.5, y - 31.5) / 31.5;
        const a = Math.max(0, 1 - r);
        const q = Math.min(1, a * 1.2);
        d[(y * N + x) * 4 + 3] = 165 * q * q * (3 - 2 * q);
      }
      const t = new THREE.DataTexture(d, N, N);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      shared.blob = {
        mat: new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
        geo: new THREE.PlaneGeometry(1.2, 1.45).rotateX(-Math.PI / 2),
      };
    }
    const m = new THREE.Mesh(shared.blob.geo, shared.blob.mat);
    m.name = 'soldierShade';
    m.position.set(0, 0.04, -0.06);
    m.renderOrder = 1;
    m.rotation.order = 'YXZ';
    m.raycast = () => {};
    return m;
  }

  // ---------- rigid kit ----------

  function painted(parts) {
    const geos = parts.map(([g, hex, x, y, z, rx, ry, rz]) => {
      const q = g.index ? g.toNonIndexed() : g;
      q.deleteAttribute('uv');
      q.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x || 0, y || 0, z || 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(1, 1, 1)));
      const c = new THREE.Color(hex);
      const n = q.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      q.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return q;
    });
    return D.FPAssets.mergeGeometries(geos);
  }
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const Z = (r, r2, l, s) => new THREE.CylinderGeometry(r, r2, l, s || 8).rotateX(-Math.PI / 2); // r at -z

  /** Helmet in head-local space: origin at the head joint, +z forward in the asset. */
  function helmet(U) {
    const c = U.helmet;
    let g;
    if (U.kind === 'brodie') {
      g = new THREE.LatheGeometry([[0.165, 0.075], [0.163, 0.082], [0.108, 0.1], [0.104, 0.125], [0.086, 0.155], [0.05, 0.177], [0.001, 0.185]].map((p) => new THREE.Vector2(p[0], p[1])), 22);
      g.scale(1, 1, 1.08);
    } else {
      g = new THREE.LatheGeometry([[0.142, 0.02], [0.134, 0.05], [0.116, 0.09], [0.114, 0.125], [0.098, 0.16], [0.06, 0.185], [0.001, 0.193]].map((p) => new THREE.Vector2(p[0], p[1])), 24);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const f = z / (Math.hypot(x, z) || 1);
        // The skirt rises to a short visor over the brow.
        const k = THREE.MathUtils.smoothstep(f, 0.25, 0.8);
        const lowY = y < 0.1 ? 0.1 - (0.1 - y) * (1 - k * 0.85) : y;
        const s = y < 0.1 ? 1 - k * 0.12 : 1;
        p.setXYZ(i, x * s * 0.95, lowY + 0.01, z * s * 1.1 - 0.005);
      }
      g.computeVertexNormals();
    }
    const inner = new THREE.SphereGeometry(0.1, 12, 8).scale(0.86, 1, 1.0);
    // Tuck the lower front in so the face shows under the brim.
    const ip = inner.attributes.position;
    for (let i = 0; i < ip.count; i++) {
      const y = ip.getY(i);
      if (y < 0) ip.setXYZ(i, ip.getX(i), y * 0.75, ip.getZ(i) > 0 ? ip.getZ(i) * (1 + y * 6) : ip.getZ(i));
    }
    inner.computeVertexNormals();
    return painted([[g, c, 0, 0, 0.01], [inner, '#3a2c22', 0, 0.07, 0.005], [new THREE.TorusGeometry(0.078, 0.005, 4, 10, Math.PI), '#2e2218', 0, 0.08, 0.02, 0, 0, Math.PI]]);
  }

  /** Rifle in asset space pointing +z, origin at the trigger hand. */
  function rifle(U, kind) {
    const wood = '#4a3222', steel = '#2c2b2a';
    const L = U.rifle - 0.32;
    const parts = [
      [new THREE.CylinderGeometry(0.035, 0.065, 0.26, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2).scale(0.5, 1.2, 1), wood, 0, 0.0, -0.2, 0.1],
      [B(0.036, 0.05, 0.14), wood, 0, 0.02, -0.04, 0.2],
      [new THREE.CylinderGeometry(0.02, 0.03, L * 0.8, 8).rotateX(Math.PI / 2).scale(0.8, 1.1, 1), wood, 0, 0.045, L * 0.4],
      [Z(0.013, 0.016, L, 8).rotateY(Math.PI), steel, 0, 0.07, L / 2],
      [Z(0.02, 0.02, 0.18).rotateY(Math.PI), steel, 0, 0.07, 0.06],
      [B(0.05, 0.012, 0.012), steel, -0.04, 0.075, 0.02],
      [B(0.05, 0.06, 0.02), steel, 0, 0.055, L * 0.72],
      [B(0.005, 0.022, 0.28), '#55544f', 0, 0.05, L + 0.12],
    ];
    if (kind === 'trooper') {
      // Oversized anti-tank rifle on a folded bipod, after the Tankgewehr of 1918.
      parts.length = 2;
      parts.push(
        [new THREE.CylinderGeometry(0.022, 0.03, 0.5, 8).rotateX(Math.PI / 2), wood, 0, 0.045, 0.25],
        [Z(0.017, 0.026, 1.15, 8).rotateY(Math.PI), steel, 0, 0.075, 0.6],
        [Z(0.028, 0.028, 0.28).rotateY(Math.PI), steel, 0, 0.075, 0.08],
        [B(0.03, 0.1, 0.045), steel, 0, -0.04, -0.02, -0.3],
        [B(0.07, 0.014, 0.014), steel, -0.05, 0.08, 0.02],
        [B(0.05, 0.06, 0.03), steel, 0, 0.065, 0.9], [B(0.012, 0.012, 0.3), steel, 0.028, 0.055, 0.76], [B(0.012, 0.012, 0.3), steel, -0.028, 0.055, 0.76]
      );
    }
    return painted(parts);
  }

  // ---------- posing ----------

  /** Turn a bone so that the direction from it to `child` points at `target` (world space). */
  function aimBone(bone, child, target) {
    const a = bone.getWorldPosition(new THREE.Vector3());
    const from = child.getWorldPosition(new THREE.Vector3()).sub(a).normalize();
    const to = target.clone().sub(a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(from, to);
    const wq = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
    const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.copy(pq.multiply(wq));
    bone.updateMatrixWorld(true);
  }

  /** Two-bone IK keeping the elbow on its current side. */
  function reach(up, lo, hand, target, pole) {
    const S = up.getWorldPosition(new THREE.Vector3());
    const E = lo.getWorldPosition(new THREE.Vector3());
    const H = hand.getWorldPosition(new THREE.Vector3());
    const l1 = S.distanceTo(E), l2 = E.distanceTo(H);
    const d = target.clone().sub(S);
    const len = Math.min(d.length(), (l1 + l2) * 0.995);
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = (pole || E.clone().sub(S)).clone();
    side.addScaledVector(d, -side.dot(d)).normalize();
    aimBone(up, lo, S.clone().addScaledVector(d, along).addScaledVector(side, h));
    aimBone(lo, hand, S.clone().addScaledVector(d, len));
  }

  const GRIP = 0.3; // distance between the hands along the rifle

  /**
   * Resample a clip with both hands fixed to the rifle.
   */
  function bake(src, mode) {
    const mixer = new THREE.AnimationMixer(base);
    mixer.clipAction(src).play();
    const b = (n) => base.getObjectByName(n);
    const RU = b('RightUpperArm'), RL = b('RightLowerArm'), RH = b('RightHand');
    const LU = b('LeftUpperArm'), LL = b('LeftLowerArm'), LH = b('LeftHand');
    const chest = b('Chest');
    const n = Math.max(2, Math.round(src.duration * 20));
    const times = [];
    const vals = [RU, RL, RH, LU, LL].map(() => []);
    for (let i = 0; i <= n; i++) {
      const t = (Math.min(i, n - 0.001) / n) * src.duration;
      mixer.setTime(t);
      base.updateMatrixWorld(true);
      const grip = RH.getWorldPosition(new THREE.Vector3());
      let dir;
      if (mode === 'aim') {
        // Shouldered and level.
        const sh = RU.getWorldPosition(new THREE.Vector3());
        const want = new THREE.Vector3(sh.x + 0.1, sh.y + 0.04 + (grip.y - 1.36) * 0.5, sh.z + 0.3);
        reach(RU, RL, RH, want, new THREE.Vector3(-1, -0.6, 0));
        grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        dir = new THREE.Vector3(0.06, 0, 1).normalize();
      } else {
        dir = LH.getWorldPosition(new THREE.Vector3()).sub(grip).normalize();
        const c = chest.getWorldPosition(new THREE.Vector3());
        if (mode === 'port') {
          // Carried across the chest.
          dir.set(0.55, 0.35, 0.76).normalize();
          reach(RU, RL, RH, c.clone().add(new THREE.Vector3(-0.08, -0.08, 0.3)), new THREE.Vector3(-0.6, -1, -0.2));
          grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        } else {
          reach(RU, RL, RH, grip.add(new THREE.Vector3(0.02, 0.02, 0.06)));
          grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        }
      }
      // Square the right hand to the barrel so one mount fits every clip.
      const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
      RH.quaternion.copy(RL.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq.clone().multiply(shared.handPose)));
      RH.updateMatrixWorld(true);
      reach(LU, LL, LH, grip.clone().addScaledVector(dir, GRIP).add(new THREE.Vector3(0.03, -0.04, -0.02)), new THREE.Vector3(0.7, -1, 0));
      times.push((i / n) * src.duration);
      [RU, RL, RH, LU, LL].forEach((o, k) => vals[k].push(...o.quaternion.toArray()));
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(base);
    const names = new Set([RU, RL, RH, LU, LL].map((o) => o.name + '.quaternion'));
    const tracks = src.tracks.filter((t) => !names.has(t.name));
    [RU, RL, RH, LU, LL].forEach((o, k) => tracks.push(new THREE.QuaternionKeyframeTrack(o.name + '.quaternion', times, vals[k])));
    return new THREE.AnimationClip(src.name, src.duration, tracks);
  }

  // ---------- a run that keeps up with the ground ----------

  // The stock run covers about 3 m/s. Infantry cover 7, so live men get a longer
  // stride with a shorter stance, in which the planted foot travels at one steady speed.
  const GAIT = { stride: 3.6, duty: 0.2, front: 0.3, ankle: 0.1, heel: 0.06 };
  const WALK_PACE = 1.0; // m/s of the stock walk at normal playback

  /** Playback rate that keeps planted feet still at `speed` m/s. */
  function pace(name, speed, scale, period) {
    const k = scale || 1;
    if (name === 'rifle-run') return Math.min(2.0, Math.max(0.7, (speed * period) / (GAIT.stride * k)));
    if (name === 'rifle-walk') return Math.min(2.2, Math.max(0.6, speed / (WALK_PACE * k)));
    return 1;
  }

  /** Where a foot is at phase p (0 = touchdown): z ahead of the hip, lift above the planted ankle. */
  function footAt(p, out) {
    const { stride, duty, front, heel } = GAIT;
    const back = front - stride * duty;
    p -= Math.floor(p);
    out = out || {};
    if (p < duty) {
      const u = p / duty, r = Math.max(0, (u - 0.5) / 0.5);
      out.z = front - stride * p; out.lift = heel * r * r; out.down = true; out.u = u;
      return out;
    }
    const u = (p - duty) / (1 - duty), v = stride * (1 - duty);
    // The foot keeps pace with the ground just after push-off and just before landing.
    const carry = (t, tau) => { const r = t / tau; return v * t * Math.exp(-r * r); };
    // Drive through early so the knee comes forward, then reach out.
    const g = Math.min(1, Math.max(0, (u - 0.06) / 0.86)), e = g * g * (3 - 2 * g);
    const reach = Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.5) / 0.45)));
    out.z = back + (front - back) * e - carry(u, 0.16) + carry(1 - u, 0.12) + 0.1 * reach * reach;
    // Heel kicks up behind, then the foot swings through and comes down.
    const arc = Math.sin(Math.PI * Math.pow(u, 0.8));
    out.lift = heel * (1 - e) + 0.34 * arc * arc + 0.1 * arc * Math.min(1, u * 4);
    out.down = false; out.u = u;
    return out;
  }

  /** Rebake the run with planted feet, a deeper lean and some swing in the shoulders. */
  function longStride(src) {
    const rig = D.FPAssets.SkeletonUtils.clone(base);
    const b = (n) => rig.getObjectByName(n);
    const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
    const tracks = src.tracks.map((t) => { const [n, prop] = t.name.split('.'); return { t, o: b(n)[prop], f: t.createInterpolant() }; });
    const dur = src.duration;
    const sample = (p) => {
      const t = Math.min(dur, (p - Math.floor(p)) * dur);
      for (const k of tracks) k.o.fromArray(k.f.evaluate(t));
      rig.updateMatrixWorld(true);
    };
    const hips = b('Hips'), spine = b('Spine'), chest = b('Chest'), neck = b('Neck');
    const N = 80;
    const legs = ['Left', 'Right'].map((side, i) => {
      const up = b(side + 'UpperLeg'), lo = b(side + 'LowerLeg'), ft = b(side + 'Foot');
      const L = { up, lo, ft, side: i ? -1 : 1, pos: [], rot: [], l1: lo.position.length(), l2: ft.position.length() };
      return L;
    });
    for (let i = 0; i < N; i++) {
      sample(i / N);
      for (const L of legs) { L.pos.push(L.ft.getWorldPosition(V())); L.rot.push(L.ft.getWorldQuaternion(Q())); }
    }
    for (const L of legs) {
      // Find the stock stance: the stretch where the foot is low and going back.
      const low = Math.min(...L.pos.map((p) => p.y));
      const on = L.pos.map((p, i) => p.y < low + 0.035 && L.pos[(i + 1) % N].z < p.z);
      let s0 = on.findIndex((o, i) => o && !on[(i + N - 1) % N]);
      if (s0 < 0) s0 = 0;
      let n = 0; while (n < N && on[(s0 + n) % N]) n++;
      L.s0 = s0 / N; L.d0 = Math.max(0.1, n / N);
      L.x = L.pos[(s0 + (n >> 1)) % N].x;
      L.flat = L.rot[(s0 + (n >> 1)) % N].clone();
      // Hinge frames of the rest leg, as the idle poser builds them.
      const basis = (dir, hinge) => {
        const y = dir.clone().normalize(), x = V().crossVectors(hinge, y).normalize(), z = V().crossVectors(x, y);
        return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      };
      const h = V().crossVectors(L.lo.position, new THREE.Vector3(0, 0, 1)).normalize();
      L.basis = basis; L.i1 = basis(L.lo.position, h).invert(); L.i2 = basis(L.ft.position, h).invert();
    }
    // Keep the stock timing, with the legs exactly half a cycle apart.
    const mid = legs[0].s0 + legs[0].d0 / 2;
    legs[0].start = mid - GAIT.duty / 2; legs[1].start = legs[0].start + 0.5;

    const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
    const turn = (o, axis, a) => {
      const pq = o.parent.getWorldQuaternion(Q());
      const wq = pq.clone().multiply(o.quaternion).premultiply(Q().setFromAxisAngle(axis, a));
      o.quaternion.copy(pq.invert().multiply(wq));
      o.updateMatrixWorld(true);
    };
    const changed = [spine, chest, neck, ...legs.flatMap((L) => [L.up, L.lo, L.ft])];
    const vals = changed.map(() => []), hipVals = [], times = [];
    const F = 60;
    for (let i = 0; i <= F; i++) {
      const p = (i % F) / F;
      sample(p);
      const ph = (p - legs[0].start) * Math.PI * 2;
      hips.position.y -= 0.03;
      hips.updateMatrixWorld(true);
      // Lean into the run; shoulders swing against the legs and the head stays on course.
      const swing = Math.cos(ph + 0.3) * 0.09;
      turn(spine, X, 0.1);
      turn(chest, Y, swing);
      turn(neck, X, -0.08);
      turn(neck, Y, -swing * 0.8);
      const hq = hips.getWorldQuaternion(Q()), hinv = hq.clone().invert();
      for (const L of legs) {
        const f = footAt(p - L.start);
        const S = L.up.getWorldPosition(V());
        const T = new THREE.Vector3(L.x, GAIT.ankle + f.lift, f.z + hips.position.z);
        const d = T.sub(S);
        const len = Math.min(d.length(), (L.l1 + L.l2) * 0.99);
        d.normalize();
        const along = (L.l1 * L.l1 - L.l2 * L.l2 + len * len) / (2 * len);
        const h = Math.sqrt(Math.max(0, L.l1 * L.l1 - along * along));
        const pole = new THREE.Vector3(0.12 * L.side, 0.1, 1);
        pole.addScaledVector(d, -pole.dot(d)).normalize();
        const hinge = V().crossVectors(d, pole).normalize();
        const E = d.clone().multiplyScalar(along).addScaledVector(pole, h), H = d.clone().multiplyScalar(len);
        const q1 = L.basis(E, hinge).multiply(L.i1), q2 = L.basis(H.sub(E), hinge).multiply(L.i2);
        // Ankle angle borrowed from the matching moment of the stock run.
        const old = f.down ? L.s0 + f.u * L.d0 : L.s0 + L.d0 + f.u * (1 - L.d0);
        const j = ((old - Math.floor(old)) * N), j0 = Math.floor(j) % N;
        const q3 = L.rot[j0].clone().slerp(L.rot[(j0 + 1) % N], j - Math.floor(j));
        if (f.down) {
          const flat = Math.sin(Math.PI * Math.min(1, f.u / 0.9));
          q3.slerp(L.flat, flat * 0.8);
        }
        L.up.quaternion.copy(hinv).multiply(q1);
        L.lo.quaternion.copy(q1).invert().multiply(q2);
        L.ft.quaternion.copy(q2).invert().multiply(q3);
      }
      times.push((i / F) * dur);
      hipVals.push(...hips.position.toArray());
      changed.forEach((o, k) => vals[k].push(...o.quaternion.toArray()));
    }
    const names = new Set(['Hips.position', ...changed.map((o) => o.name + '.quaternion')]);
    const out = src.tracks.filter((t) => !names.has(t.name));
    out.push(new THREE.VectorKeyframeTrack('Hips.position', times, hipVals));
    changed.forEach((o, k) => out.push(new THREE.QuaternionKeyframeTrack(o.name + '.quaternion', times, vals[k])));
    return new THREE.AnimationClip('rifle-run', dur, out);
  }

  function prepare() {
    const g = D.FPAssets.soldier;
    base = g.scene;
    base.updateMatrixWorld(true);
    let mesh;
    base.traverse((o) => {
      if (o.isSkinnedMesh) mesh = o;
      if (o.isBone) rest[o.name] = o.getWorldPosition(new THREE.Vector3());
    });
    const bones = mesh.skeleton.bones.map((b) => b.name);
    shared.armBones = { hands: new Set([bones.indexOf('LeftHand'), bones.indexOf('RightHand')]), upper: bones.indexOf('LeftUpperArm') };
    srcMat = mesh.material;
    geo = prepareBody(mesh.geometry);
    bakeOcclusion(geo);
    if (D.FPSoldierKit) D.FPSoldierKit.init(THREE, geo, bones);
    shared.wear = wearTexture();
    mesh.geometry = geo;
    mesh.name = 'soldierBody';
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const src = {};
    for (const c of g.animations) src[c.name] = c;
    // Learn how the right hand lies against the barrel in the firing pose.
    const mixer = new THREE.AnimationMixer(base);
    mixer.clipAction(src['rifle-fire']).play();
    mixer.setTime(0.3);
    base.updateMatrixWorld(true);
    const RH = base.getObjectByName('RightHand');
    const dir = base.getObjectByName('LeftHand').getWorldPosition(new THREE.Vector3()).sub(RH.getWorldPosition(new THREE.Vector3())).normalize();
    const fq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
    shared.handPose = fq.clone().invert().multiply(RH.getWorldQuaternion(new THREE.Quaternion()));
    mixer.stopAllAction();
    mixer.uncacheRoot(base);

    clips = {};
    const mode = { 'rifle-idle': 'aim', 'rifle-fire': 'aim', 'rifle-reload': 'hold', 'rifle-walk': 'aim', 'rifle-run': 'port' };
    for (const k of LOOP) clips[k] = bake(src[k], mode[k]);
    // Also a low-ready carry for standing about.
    const carry = bake(src['rifle-run'], 'port');
    clips.carry = carryStand(src['rifle-idle'], carry);
    for (const k of DEATHS) clips[k] = src[k];
    // Kept apart from `clips`, which the crowd views bake from.
    shared.stride = longStride(clips['rifle-run']);

    shared.kit = kitMaterial(false);
    shared.helm = kitMaterial(true);
    if (D.FPSoldierKit) (shared.kit = D.FPSoldierKit.kit(shared.kit, false)), (shared.helm = D.FPSoldierKit.kit(shared.helm, true));
  }

  /** Standing lower body with the arms carrying the rifle across the chest. */
  function carryStand(idle, carry) {
    const arms = /Arm|Hand/;
    const tracks = idle.tracks.filter((t) => !arms.test(t.name));
    for (const t of carry.tracks) if (arms.test(t.name)) tracks.push(new t.constructor(t.name, [0], Array.from(t.values.slice(0, t.getValueSize()))));
    return new THREE.AnimationClip('carry', idle.duration, tracks);
  }

  function attach(model, bone, geometry, name) {
    if (D.FPSoldierKit) D.FPSoldierKit.tag(geometry);
    const m = new THREE.Mesh(geometry, name === 'helmet' ? shared.helm : shared.kit);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    model.getObjectByName(bone).add(m);
    return m;
  }

  function lookMaterial(owner, look) {
    const key = 'm:' + owner + ':' + look;
    if (!shared[key]) shared[key] = bodyMaterial(UNIFORM[D.FPWW1.nationOf(owner)], new THREE.Color(D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9'), look);
    return shared[key];
  }

  function template(owner, kind) {
    const key = owner + ':' + kind;
    if (templates.has(key)) return templates.get(key);
    const id = D.FPWW1.nationOf(owner);
    const U = UNIFORM[id];
    const t = D.FPAssets.SkeletonUtils.clone(base);
    t.getObjectByName('soldierBody').material = lookMaterial(owner, 0);
    attach(t, 'Head', (shared['h:' + id] = shared['h:' + id] || helmet(U)), 'helmet');
    const rkey = 'r:' + id + kind;
    const r = attach(t, 'RightHand', (shared[rkey] = shared[rkey] || rifle(U, kind)), 'rifle');
    r.quaternion.copy(shared.handPose).invert();
    r.position.set(0.0, -0.04, -0.03).applyQuaternion(r.quaternion);
    t.rotation.y = Math.PI; // the asset faces +z
    templates.set(key, t);
    return t;
  }

  let skinM = null, skinTmp = null;
  /**
   * three.js bounds a skinned mesh by posing every vertex through its generic helpers, which
   * costs milliseconds per man each time the ground view opens. This does the same sums in
   * the same order, so the sphere is identical, but works out each bone's matrix once.
   */
  function boundBody() {
    const g = this.geometry, sk = this.skeleton;
    if (g !== geo || !sk) return THREE.SkinnedMesh.prototype.computeBoundingSphere.call(this);
    const P = g.attributes.position.array, I = g.attributes.skinIndex.array, Wt = g.attributes.skinWeight.array;
    const nb = sk.bones.length;
    if (!skinM || skinM.length < nb * 16) (skinM = new Float64Array(nb * 16)), (skinTmp = new THREE.Matrix4());
    const M = skinM;
    for (let b = 0; b < nb; b++) M.set(skinTmp.multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]).elements, b * 16);
    const A = this.bindMatrix.elements, B = this.bindMatrixInverse.elements;
    const s = this.boundingSphere || (this.boundingSphere = new THREE.Sphere());
    s.makeEmpty();
    let cx = 0, cy = 0, cz = 0, r = -1;
    for (let i = 0, n = P.length / 3; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const w = 1 / (A[3] * x + A[7] * y + A[11] * z + A[15]);
      const ax = (A[0] * x + A[4] * y + A[8] * z + A[12]) * w;
      const ay = (A[1] * x + A[5] * y + A[9] * z + A[13]) * w;
      const az = (A[2] * x + A[6] * y + A[10] * z + A[14]) * w;
      let px = 0, py = 0, pz = 0;
      for (let c = i * 4, e = c + 4; c < e; c++) {
        const k = Wt[c];
        if (k === 0) continue;
        const o = I[c] * 16;
        const q = 1 / (M[o + 3] * ax + M[o + 7] * ay + M[o + 11] * az + M[o + 15]);
        px += ((M[o] * ax + M[o + 4] * ay + M[o + 8] * az + M[o + 12]) * q) * k;
        py += ((M[o + 1] * ax + M[o + 5] * ay + M[o + 9] * az + M[o + 13]) * q) * k;
        pz += ((M[o + 2] * ax + M[o + 6] * ay + M[o + 10] * az + M[o + 14]) * q) * k;
      }
      const v = 1 / (B[3] * px + B[7] * py + B[11] * pz + B[15]);
      const X = (B[0] * px + B[4] * py + B[8] * pz + B[12]) * v;
      const Y = (B[1] * px + B[5] * py + B[9] * pz + B[13]) * v;
      const Z = (B[2] * px + B[6] * py + B[10] * pz + B[14]) * v;
      if (r < 0) { cx = X; cy = Y; cz = Z; r = 0; continue; }
      const dx = X - cx, dy = Y - cy, dz = Z - cz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r * r) {
        const d = Math.sqrt(d2), grow = (d - r) * 0.5, t = grow / d;
        cx += dx * t; cy += dy * t; cz += dz * t;
        r += grow;
      }
    }
    s.center.set(cx, cy, cz);
    s.radius = r;
  }

  D.FPSoldiers = {
    gait: { GAIT, pace, footAt },
    /** The fall on its own, for rigs built elsewhere. */
    fall: { begin: (s, three, set, terrain, live) => ((THREE = THREE || three), beginFall(s, set, terrain, live)), dropRod, plane },

    init(three) {
      THREE = three;
      prepare();
      if (D.FPIdle) D.FPIdle.init(three);
      if (D.FPGrip) D.FPGrip.init(three);
    },

    /** Read-only access for baking crowd poses. */
    rig(owner, kind) {
      const id = D.FPWW1.nationOf(owner);
      return { model: D.FPAssets.SkeletonUtils.clone(template(owner, kind)), clips, geo, map: srcMat.map, uniform: UNIFORM[id], hand: shared.handPose };
    },

    create(owner, kind) {
      const holder = new THREE.Group();
      holder.name = 'soldier';
      const model = D.FPAssets.SkeletonUtils.clone(template(owner, kind || 'infantry'));
      holder.add(model);
      const mixer = new THREE.AnimationMixer(model);
      const actions = {};
      for (const k in clips) actions[k] = mixer.clipAction(k === 'rifle-run' ? shared.stride : clips[k]);
      const s = { holder, model, mixer, actions, cur: null, rifle: model.getObjectByName('rifle'), still: Math.random() * 6, heavy: kind === 'trooper' };
      // No two men stand quite alike.
      const look = made++ % LOOKS.length;
      const body = model.getObjectByName('soldierBody');
      body.material = lookMaterial(owner, look);
      body.computeBoundingSphere = boundBody;
      if (D.FPSoldierKit) { const id = D.FPWW1.nationOf(owner); D.FPSoldierKit.dress(model, id, UNIFORM[id], kind || 'infantry', look); }
      const tall = 0.96 + Math.random() * 0.08, wide = tall * LOOKS[look][5];
      holder.scale.set(wide, tall, wide);
      holder.rotation.y = (Math.random() - 0.5) * 0.16;
      holder.add((s.shade = contactBlob()));
      if (D.FPGrip) D.FPGrip.add(s, UNIFORM[D.FPWW1.nationOf(owner)].rifle);
      D.FPSoldiers.play(s, 'carry');
      mixer.update(Math.random() * 2);
      return s;
    },

    play(s, name) {
      if (s.cur === name) return;
      const next = s.actions[name];
      next.reset().play();
      if (s.cur) s.actions[s.cur].crossFadeTo(next, 0.3, false);
      else next.time = Math.random() * next.getClip().duration;
      s.cur = name;
    },

    update(s, dt, speed, aiming) {
      let name;
      s.still += dt;
      s.mps = speed;
      if (speed > 2.6) name = 'rifle-run';
      else if (speed > 0.2) name = 'rifle-walk';
      else if (aiming) name = s.still % 9 > 6.3 ? (s.heavy ? 'rifle-idle' : 'rifle-reload') : 'rifle-fire';
      else name = 'carry';
      D.FPSoldiers.play(s, name);
      // Match stride to ground speed (m/s). Each clip keeps its own rate, so a
      // run fading out does not lurch when the next clip starts.
      const a = s.actions[name];
      a.timeScale = pace(name, speed, s.holder.scale.z, a.getClip().duration);
      s.mixer.timeScale = 1;
      s.mixer.update(dt);
    },

    blob: () => contactBlob(),
    /** Show or hide the shade under every man's feet. */
    shade(on) {
      if (shared.blob) shared.blob.mat.visible = on;
    },

    /** Stand each man of a squad on the ground beneath him. */
    plant(ss, root, terrain, dist) {
      const yaw = root.rotation.y, c = Math.cos(yaw), sn = Math.sin(yaw);
      const near = dist < 70;
      const at = ss[0].at || (ss[0].at = {});
      ground = terrain;
      for (const s of ss) {
        const st = s.stood || (s.stood = {});
        st.x = root.position.x; st.y = root.position.y; st.z = root.position.z; s.mates = ss;
      }
      const kept = !!ss[0].farLife;
      if (dist > 110 && !kept) { for (const s of ss) s.shade.visible = false; at.x = null; return; }
      if (at.x === root.position.x && at.z === root.position.z && at.yaw === yaw && at.near === near) return;
      at.x = root.position.x; at.z = root.position.z; at.yaw = yaw; at.near = near;
      for (const s of ss) {
        s.shade.visible = near;
        const h = s.holder.position;
        const x = root.position.x + h.x * c + h.z * sn, z = root.position.z - h.x * sn + h.z * c;
        const g = terrain.heightAt(x, z);
        h.y = g - root.position.y - 0.02;
        if (!s.shade.visible && !kept) continue;
        const a = yaw + s.holder.rotation.y, ca = Math.cos(a), sa = Math.sin(a);
        s.shade.rotation.z = Math.atan2(terrain.heightAt(x + ca * 0.5, z - sa * 0.5) - g, 0.5);
        s.shade.rotation.x = -Math.atan2(terrain.heightAt(x + sa * 0.5, z + ca * 0.5) - g, 0.5);
      }
    },

    /** Begin falling, letting the rifle drop to the ground. Returns how long the fall takes. */
    die(s) {
      if (D.FPFarFolk) D.FPFarFolk.fallen(s);
      if (!fallSet) { fallSet = {}; for (const k of DEATHS) fallSet[k] = clips[k]; }
      // A mate already thrown down with the first man has only the rest of his fall to go.
      if (s.thrown) { const r = s.thrown; s.thrown = null; return Math.max(0.05, r.left()); }
      const len = beginFall(s, fallSet, ground, true);
      const B = s.fell && s.mates && D.FPFall.blow(s);
      if (!B || !s.mixer) return len;
      // One blast throws the whole squad at once, a running mate keeps his stride, and
      // one burst of fire drops the rest close together.
      const mates = [];
      let most = len;
      for (const m of s.mates) {
        if (m === s || m.lain || !m.holder.visible || !m.mixer) continue;
        const l = beginFall(m, fallSet, ground, true), wait = m.fell === 'dive' ? 0 : B.kind === 'blast' ? rnd(0.02, 0.06) : rnd(0.04, 0.12);
        const r = (m.thrown = { t: -wait, step: m.mixer.update, left: () => l + 0.1 - r.t });
        r.run = (dt) => { const was = r.t; r.t += dt; if (r.t > 0) r.step.call(m.mixer, r.t - Math.max(0, was)); };
        m.mixer.update = function (dt) { if (!m.thrown) r.run(dt); return this; };
        mates.push(r);
        most = Math.max(most, l + wait);
      }
      if (mates.length) {
        const step = s.mixer.update;
        s.mixer.update = function (dt) { for (const r of mates) if (r.held()) r.run(dt); return step.call(this, dt); };
        for (const m of s.mates) if (m.thrown) m.thrown.held = () => !!m.thrown;
      }
      return most;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
