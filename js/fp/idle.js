/* global Dune2 */
/**
 * Idle life for infantry in the first-person view. Each man of a waiting squad
 * keeps his own time: he looks about, shifts his weight, talks to a mate, takes
 * a few steps, fusses with his rifle or helmet, and after a quiet spell may sit
 * or kneel to rest. Orders, movement and nearby fighting bring him back up.
 * Poses are solved on the bones after the mixer; the simulation is untouched.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const NEAR = 34; // full behavior inside this many metres
  const FAR = 62; // beyond this men just stand
  const ENEMY_R = 9; // tiles
  const FIGHT_R = 12;
  const ANKLE = 0.1;

  let T = null, K = null;
  let seed = 20261229;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + (b - a) * rnd();
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const toward = (x, to, d) => (x < to ? Math.min(to, x + d) : Math.max(to, x - d));

  const NAMES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head',
    'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand',
    'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
  const PARENT = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
  const HIPS = 0, SPINE = 1, CHEST = 2, NECK = 3, HEAD = 4, ARM = [5, 8], LEG = [11, 14];
  const NB = NAMES.length;

  // Pose channels. Asset space: +z ahead, +x to the man's left, metres and radians.
  // Angles are (yaw, pitch, roll): yaw turns left, pitch leans forward, roll leans right.
  const C = {};
  let NC = 0;
  for (const [n, k] of [['hip', 3], ['hipR', 3], ['chestR', 3], ['headR', 3],
    ['foot0', 3], ['foot1', 3], ['footR0', 3], ['footR1', 3], ['knee0', 3], ['knee1', 3],
    ['grip', 3], ['dir', 3], ['up', 3], ['hold', 2], ['hand', 3], ['onGun', 3], ['elb0', 3], ['elb1', 3], ['palm', 2]]) {
    C[n] = NC; NC += k;
  }
  // hold: [where along the rifle the right hand is, 0 trigger grip .. 1 loose hold]
  // onGun: [weight of the left hand on the rifle, where along it, unused]
  // palm: [left hand twist, right hand twist]
  const put = (P, n, x, y, z) => { const i = C[n]; P[i] = x; P[i + 1] = y; if (z !== undefined) P[i + 2] = z; };
  const add = (P, n, k, v) => { P[C[n] + k] += v; };

  // ---------- rig ----------

  function basis(out, dir, hinge) {
    const y = K.b1.copy(dir).normalize();
    const x = K.b2.crossVectors(hinge, y).normalize();
    const z = K.b3.crossVectors(x, y);
    return out.setFromRotationMatrix(K.m4.makeBasis(x, y, z));
  }

  function setup(s) {
    T = D.FPIdle.three;
    const V = () => new T.Vector3(), Q = () => new T.Quaternion();
    K = { b1: V(), b2: V(), b3: V(), m4: new T.Matrix4(), e: new T.Euler(0, 0, 0, 'YXZ') };
    for (const n of ['a', 'b', 'c', 'd', 'f', 'g', 'h', 'k', 'n', 'o', 'p', 'r', 'u', 'w']) K[n] = V();
    for (const n of ['q', 'q2', 'q3', 'q4']) K[n] = Q();
    K.P = NAMES.map(V); K.Q = NAMES.map(Q);
    K.off = NAMES.map((n) => s.model.getObjectByName(n).position.clone());
    K.off[0].set(0, 0.92, 0.04);
    K.gunQ = s.rifle.quaternion.clone();
    K.gunP = s.rifle.position.clone();
    K.handQ = K.gunQ.clone().invert();
    K.limbs = {};
    const limb = (i, bend) => {
      const a = K.off[i + 1].clone(), b = K.off[i + 2].clone();
      const h = new T.Vector3().crossVectors(a, bend).normalize();
      K.limbs[i] = {
        l1: a.length(), l2: b.length(),
        i1: basis(Q(), a, h).invert(), i2: basis(Q(), b, h).invert(),
        axis: b.clone().normalize(),
      };
    };
    limb(LEG[0], new T.Vector3(0, 0, 1)); limb(LEG[1], new T.Vector3(0, 0, 1));
    limb(ARM[0], new T.Vector3(0, 0, -1)); limb(ARM[1], new T.Vector3(0, 0, -1));
    K.want = new Float32Array(NC); K.low = new Float32Array(NC);
  }

  const rot = (q, yaw, pitch, roll) => q.setFromEuler(K.e.set(pitch, yaw, roll, 'YXZ'));
  const rotAt = (q, P, n) => { const i = C[n]; return rot(q, P[i], P[i + 1], P[i + 2]); };
  const vecAt = (v, P, n) => v.fromArray(P, C[n]);
  const place = (i) => K.P[i].copy(K.off[i]).applyQuaternion(K.Q[PARENT[i]]).add(K.P[PARENT[i]]);

  /** Two-bone IK that keeps the joint bending about its own hinge. */
  function solve(i, target, pole) {
    const L = K.limbs[i], S = K.P[i];
    const d = K.d.subVectors(target, S);
    const len = clamp(d.length(), 0.08, (L.l1 + L.l2) * 0.998);
    d.normalize();
    const along = (L.l1 * L.l1 - L.l2 * L.l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, L.l1 * L.l1 - along * along));
    const side = K.k.copy(pole).addScaledVector(d, -pole.dot(d));
    if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(d, -d.z);
    side.normalize();
    const hinge = K.n.crossVectors(d, side).normalize();
    const E = K.P[i + 1].copy(S).addScaledVector(d, along).addScaledVector(side, h);
    const H = K.P[i + 2].copy(S).addScaledVector(d, len);
    basis(K.Q[i], K.a.subVectors(E, S), hinge).multiply(L.i1);
    basis(K.Q[i + 1], K.a.subVectors(H, E), hinge).multiply(L.i2);
    K.Q[i + 2].copy(K.Q[i + 1]);
  }

  /** Rifle frame: +z down the barrel, +y up. */
  function gunFrame(q, dir, up) {
    const z = K.b1.copy(dir).normalize();
    const x = K.b2.crossVectors(up, z);
    if (x.lengthSq() < 1e-5) x.set(1, 0, 0).cross(z);
    x.normalize();
    const y = K.b3.crossVectors(z, x);
    return q.setFromRotationMatrix(K.m4.makeBasis(x, y, z));
  }

  /** Solve the whole body for pose P into K.P / K.Q; the rifle goes to K.o / K.q4. */
  function pose(P, gx, gz) {
    const { Q, P: W } = K;
    vecAt(W[HIPS], P, 'hip');
    W[HIPS].y += gx * W[HIPS].x + gz * W[HIPS].z;
    rotAt(Q[HIPS], P, 'hipR');
    rotAt(Q[CHEST], P, 'chestR');
    Q[SPINE].slerpQuaternions(Q[HIPS], Q[CHEST], 0.5);
    rotAt(Q[HEAD], P, 'headR');
    Q[NECK].slerpQuaternions(Q[CHEST], Q[HEAD], 0.4);
    for (let i = 1; i <= 4; i++) place(i);

    // Keep both feet within reach by letting the hips sink.
    let sink = 0;
    for (let f = 0; f < 2; f++) {
      const i = LEG[f], L = K.limbs[i], t = vecAt(K.f, P, 'foot' + f);
      t.y += gx * t.x + gz * t.z;
      place(i);
      const dx = t.x - W[i].x, dz = t.z - W[i].z, r = (L.l1 + L.l2) * 0.985;
      const top = t.y + Math.sqrt(Math.max(0.01, r * r - dx * dx - dz * dz));
      sink = Math.max(sink, W[i].y - top);
    }
    if (sink > 0) for (let i = 0; i <= 4; i++) W[i].y -= Math.min(sink, 0.2);
    for (let f = 0; f < 2; f++) {
      const i = LEG[f], t = vecAt(K.f, P, 'foot' + f);
      t.y += gx * t.x + gz * t.z;
      place(i);
      solve(i, t, vecAt(K.g, P, 'knee' + f));
      const j = C['footR' + f];
      rotAt(Q[i + 2], P, 'footR' + f);
      // Lay planted soles along the slope.
      if (P[C['foot' + f] + 1] < ANKLE + 0.03 && Math.abs(P[j + 1]) < 0.5) {
        K.q.setFromUnitVectors(K.a.set(0, 1, 0), K.b.set(-gx, 1, -gz).normalize());
        Q[i + 2].premultiply(K.q);
      }
    }

    // Rifle and right arm.
    const drop = Math.min(sink, 0.2) - (gx * P[C.hip] + gz * P[C.hip + 2]);
    const dir = vecAt(K.r, P, 'dir').normalize();
    gunFrame(K.q4, dir, vecAt(K.u, P, 'up'));
    const along = P[C.hold], loose = P[C.hold + 1];
    const g = vecAt(K.w, P, 'grip');
    g.y -= drop;
    const ri = ARM[1];
    place(ri);
    // Trigger grip: the wrist sits where the baked clips put it.
    K.q2.copy(K.q4).multiply(K.handQ);
    const wrist = K.f.copy(K.gunP).applyQuaternion(K.q2).negate().add(g);
    const pole = vecAt(K.g, P, 'elb1');
    if (loose > 0.001) {
      K.p.subVectors(g, W[ri]).normalize().multiplyScalar(-0.075).add(g);
      wrist.lerp(K.p, loose);
    }
    solve(ri, wrist, pole);
    K.q3.setFromAxisAngle(K.limbs[ri].axis, P[C.palm + 1]).premultiply(Q[ri + 1]);
    Q[ri + 2].slerpQuaternions(K.q2, K.q3, loose);
    // Seat the rifle in the hand that was reached.
    K.o.copy(K.gunP).applyQuaternion(K.q2).add(W[ri + 2]);
    if (loose > 0.001) {
      K.p.copy(K.limbs[ri].axis).multiplyScalar(0.075).applyQuaternion(Q[ri + 2]).add(W[ri + 2]);
      K.o.lerp(K.p, loose);
    }
    K.o.addScaledVector(dir, -along).addScaledVector(K.b.set(0, 1, 0).applyQuaternion(K.q4), -0.05 * loose);

    // Left arm.
    const li = ARM[0];
    place(li);
    const t = vecAt(K.f, P, 'hand');
    t.y -= drop;
    // Lock onto the fore-end where the right hand actually put it.
    const cup = P[C.onGun];
    if (cup > 0.001) t.lerp(K.p.copy(K.o).addScaledVector(dir, P[C.onGun + 1]).addScaledVector(K.b.set(0, 1, 0).applyQuaternion(K.q4), P[C.onGun + 2]), cup);
    t.addScaledVector(K.c.subVectors(t, W[li]).normalize(), -0.06);
    solve(li, t, vecAt(K.g, P, 'elb0'));
    Q[li + 2].multiply(K.q.setFromAxisAngle(K.limbs[li].axis, P[C.palm]));
  }

  // ---------- postures ----------

  function common(P) {
    P.fill(0);
    put(P, 'knee0', 0.15, 0, 1); put(P, 'knee1', -0.15, 0, 1);
    put(P, 'elb0', 0.6, -1, -0.2); put(P, 'elb1', -0.6, -1, -0.3);
    put(P, 'up', 0, 1, 0);
    put(P, 'onGun', 1, 0.3, 0);
  }

  /** Point given in the chest's frame (origin at the chest joint) into asset space. */
  function chestPt(P, n, x, y, z) {
    // Chest joint from the hip, near enough for authoring.
    rotAt(K.q, P, 'hipR'); rotAt(K.q2, P, 'chestR');
    K.q3.slerpQuaternions(K.q, K.q2, 0.5);
    K.c.copy(K.off[SPINE]).applyQuaternion(K.q).add(K.a.copy(K.off[CHEST]).applyQuaternion(K.q3)).add(vecAt(K.b, P, 'hip'));
    K.a.set(x, y, z).applyQuaternion(K.q2).add(K.c).toArray(P, C[n]);
  }
  function chestDir(P, n, x, y, z) {
    rotAt(K.q2, P, 'chestR');
    K.a.set(x, y, z).applyQuaternion(K.q2).toArray(P, C[n]);
  }
  function headPt(P, n, x, y, z) {
    rotAt(K.q, P, 'hipR'); rotAt(K.q2, P, 'chestR');
    K.q3.slerpQuaternions(K.q, K.q2, 0.5);
    K.c.copy(K.off[SPINE]).applyQuaternion(K.q).add(K.a.copy(K.off[CHEST]).applyQuaternion(K.q3)).add(vecAt(K.b, P, 'hip'));
    K.c.add(K.a.copy(K.off[NECK]).applyQuaternion(K.q2));
    rotAt(K.q, P, 'headR');
    K.q3.slerpQuaternions(K.q2, K.q, 0.4);
    K.c.add(K.a.copy(K.off[HEAD]).applyQuaternion(K.q3));
    K.a.set(x, y, z).applyQuaternion(K.q).add(K.c).toArray(P, C[n]);
  }

  function standBase(P, m) {
    common(P);
    const w = m.wide, sh = m.shift;
    put(P, 'hip', sh * 0.05, 0.915 - Math.abs(sh) * 0.01, 0.02);
    put(P, 'hipR', -0.12 + sh * 0.08, 0.02, sh * 0.09);
    put(P, 'chestR', -0.18 + sh * 0.06, 0.05 + m.slouch, -sh * 0.06);
    put(P, 'headR', 0, 0.08, 0);
    put(P, 'foot0', 0.13 + w, ANKLE, 0.08 + m.stag);
    put(P, 'foot1', -0.13 - w, ANKLE, -0.04 - m.stag * 0.5);
    put(P, 'footR0', 0.22, 0, 0); put(P, 'footR1', -0.3, 0, 0);
    put(P, 'knee0', 0.25, 0, 1); put(P, 'knee1', -0.3, 0, 1);
  }

  function carry(P, how) {
    if (how === 'ground') {
      // Butt grounded beside the right boot, hand around the barrel.
      put(P, 'dir', 0.04, 1, 0.1);
      put(P, 'up', 0.3, 0, 1);
      const y = 0.98;
      put(P, 'grip', -0.3 + 0.04 * y, y, 0.1 + 0.1 * y);
      put(P, 'hold', y - 0.31, 1);
      put(P, 'elb1', -0.7, -0.6, -0.6);
      put(P, 'onGun', 0, 0.3, 0);
      chestPt(P, 'hand', 0.27, -0.36, 0.06);
      put(P, 'elb0', 0.3, -0.2, -1);
      put(P, 'palm', 0, 0);
    } else if (how === 'port') {
      chestPt(P, 'grip', -0.1, -0.12, 0.28);
      chestDir(P, 'dir', 0.7, 0.5, 0.5);
      chestDir(P, 'up', -0.4, 0.8, -0.3);
      put(P, 'onGun', 1, 0.32, 0);
    } else if (how === 'ready') {
      put(P, 'grip', -0.07, 1.2, 0.2);
      put(P, 'dir', 0.15, -0.1, 1);
      put(P, 'elb1', -1, -0.7, -0.1);
      put(P, 'onGun', 1, 0.26, 0);
    } else {
      // Low and easy across the body.
      chestPt(P, 'grip', -0.1, -0.2, 0.25);
      chestDir(P, 'dir', 0.6, -0.12, 0.8);
      put(P, 'onGun', 1, 0.32, 0);
    }
  }

  function restPose(P, kind, m) {
    common(P);
    if (kind === 'sit' || kind === 'lounge') {
      const lounge = kind === 'lounge';
      put(P, 'hip', 0, 0.15, -0.22);
      put(P, 'hipR', 0, lounge ? -0.45 : -0.25, 0);
      put(P, 'chestR', 0, lounge ? -0.22 : 0.36, 0);
      put(P, 'headR', 0, lounge ? 0.05 : 0.12, 0);
      put(P, 'foot0', 0.2, ANKLE, 0.32);
      put(P, 'foot1', -0.2, ANKLE, 0.28);
      put(P, 'footR0', 0.25, 0, 0); put(P, 'footR1', -0.25, 0, 0);
      put(P, 'knee0', 0.4, 1, 0.3); put(P, 'knee1', -0.4, 1, 0.3);
      if (lounge) {
        // Leaning back on the left hand, one leg out, rifle across the lap.
        put(P, 'chestR', 0.12, -0.25, 0.1);
        put(P, 'foot0', 0.2, 0.13, 0.5);
        put(P, 'footR0', 0.3, -0.9, 0);
        put(P, 'knee0', 0.6, 1, 0.2);
        put(P, 'hand', 0.32, 0.1, -0.5);
        put(P, 'elb0', 0.5, 0.3, -1);
        put(P, 'onGun', 0, 0.3, 0);
        put(P, 'grip', -0.12, 0.3, 0.0);
        put(P, 'dir', 0.9, 0.12, 0.4);
        put(P, 'up', 0, 1, -0.3);
        put(P, 'hold', 0, 0);
        put(P, 'elb1', -1, -0.4, -0.3);
      } else {
        // Rifle laid across the knees, forearms over it.
        put(P, 'grip', -0.2, 0.47, 0.1);
        put(P, 'dir', 1, 0.02, 0.1);
        put(P, 'up', 0, 0.6, 1);
        put(P, 'hold', 0.08, 1);
        put(P, 'onGun', 1, 0.48, 0.04);
        put(P, 'elb0', 1, -0.1, -0.5); put(P, 'elb1', -1, -0.1, -0.5);
      }
    } else if (kind === 'kneel') {
      put(P, 'hip', 0, 0.53, -0.02);
      put(P, 'hipR', -0.15, 0.05, 0);
      put(P, 'chestR', -0.15, 0.32, 0);
      put(P, 'headR', 0, 0.1, 0);
      put(P, 'foot0', 0.17, ANKLE, 0.36);
      put(P, 'footR0', 0.15, 0, 0);
      put(P, 'knee0', 0.2, 0.6, 1);
      put(P, 'foot1', -0.13, 0.2, -0.4);
      put(P, 'footR1', -0.05, 1.1, 0);
      put(P, 'knee1', -0.1, -1, 0.5);
      // Rifle stood on its butt outside the right knee; left forearm on the raised knee.
      put(P, 'grip', -0.4, 0.8, 0.16);
      put(P, 'dir', -0.06, 1, 0.04);
      put(P, 'up', 0, 0, 1);
      put(P, 'hold', 0.48, 1);
      put(P, 'elb1', -0.6, -1, -0.3);
      put(P, 'onGun', 0, 0.3, 0);
      put(P, 'hand', 0.12, 0.53, 0.5);
      put(P, 'elb0', 0.6, -0.2, -0.5);
    } else {
      // Crouched on the haunches.
      put(P, 'hip', 0, 0.42, -0.12);
      put(P, 'hipR', 0, 0.3, 0);
      put(P, 'chestR', -0.1, 0.5, 0);
      put(P, 'headR', 0, 0.1, 0);
      put(P, 'foot0', 0.19, ANKLE, 0.1);
      put(P, 'foot1', -0.19, ANKLE + 0.04, -0.02);
      put(P, 'footR0', 0.35, 0, 0); put(P, 'footR1', -0.35, 0.3, 0);
      put(P, 'knee0', 0.55, 0.2, 1); put(P, 'knee1', -0.55, 0.2, 1);
      put(P, 'grip', -0.17, 0.56, 0.26);
      put(P, 'dir', 0.9, 0.15, 0.4);
      put(P, 'hold', 0, 0);
      put(P, 'onGun', 1, 0.32, 0);
      put(P, 'elb0', 0.8, -0.6, 0); put(P, 'elb1', -0.8, -0.6, 0);
    }
  }

  // ---------- behavior ----------

  const HOLDS = ['low', 'ground', 'port', 'ground', 'low'];
  function pickHold(s) {
    const h = HOLDS[Math.floor(rnd() * HOLDS.length)];
    return s.heavy && h === 'ground' ? 'low' : h;
  }

  function make(s, i, ss) {
    const h = s.holder;
    const m = {
      s, i, ss, bones: NAMES.map((n) => s.model.getObjectByName(n)),
      helm: s.model.getObjectByName('helmet'),
      saved: NAMES.map(() => new T.Quaternion()), savedHip: new T.Vector3(), posed: false,
      P: new Float32Array(NC), V: new Float32Array(NC),
      homeX: h.position.x, homeZ: h.position.z, homeYaw: h.rotation.y,
      x: h.position.x, z: h.position.z, yaw: h.rotation.y, tx: h.position.x, tz: h.position.z, tyaw: h.rotation.y, sp: 0,
      w: 0, low: 0, rest: null, act: null, t: 0, dur: 0, wait: rr(0.3, 3), calm: 0,
      restAfter: rr(7, 16), rester: rnd() < 0.8, restFor: 0,
      rate: rr(0.8, 1.2), ph: rr(0, 100), clock: rr(0, 50),
      wide: rr(0, 0.05), stag: rr(-0.04, 0.08), slouch: rr(-0.02, 0.06),
      how: pickHold(s),
      shift: 0, shiftTo: rr(-1, 1), shiftIn: rr(2, 6),
      look: 0, lookTo: 0, nod: 0, nodTo: 0, lookIn: rr(0.5, 3),
      feet: [0, 1].map(() => ({ x: 0, z: 0, yaw: 0, fx: 0, fz: 0, fyaw: 0, t: -1, lift: 0 })), planted: false,
      side: 1, mate: null, tilt: 0,
      slotX: h.position.x, slotZ: h.position.z, spin: 0, lead: 0, quick: i ? 0.8 : 1.08,
    };
    // Squadmates do not both stand guard.
    if (i > 0 && !ss[0].idle.rester) m.rester = true;
    s.idle = m;
    return m;
  }

  // Asset <-> root.
  const toRootX = (m, ax, az) => { const c = Math.cos(m.yaw), s = Math.sin(m.yaw), k = m.s.holder.scale.x; return m.x + (-ax * c - az * s) * k; };
  const toRootZ = (m, ax, az) => { const c = Math.cos(m.yaw), s = Math.sin(m.yaw), k = m.s.holder.scale.x; return m.z + (ax * s - az * c) * k; };

  /** Yaw (in root space) that faces another point. */
  const faceTo = (m, x, z) => Math.atan2(-(x - m.x), -(z - m.z));

  function pickMate(m) {
    let best = null, bd = 1e9;
    for (const o of m.ss) {
      if (o === m.s || !o.idle || !o.holder.visible) continue;
      const d = Math.hypot(o.idle.x - m.x, o.idle.z - m.z) + rnd();
      if (d < bd) (bd = d), (best = o.idle);
    }
    return best;
  }

  function begin(m, act, dur) {
    m.act = act; m.t = 0; m.dur = dur || 4; m.side = rnd() < 0.5 ? -1 : 1; m.seedA = rr(0, 6);
    m.last = act;
    if (act === 'talk' || act === 'listen') {
      if (act === 'talk' || !m.mate) m.mate = pickMate(m);
      if (!m.mate) { m.act = 'look'; return; }
      if (m.low < 0.05) m.tyaw = faceTo(m, m.mate.x, m.mate.z) + rr(-0.25, 0.25);
      const o = m.mate;
      if (act === 'talk' && !o.hold && !(o.rester && !o.down && o.calm > o.restAfter - 2) && (!o.act || o.act === 'look' || o.act === 'shift')) {
        o.mate = m; begin(o, 'listen', m.dur); o.mate = m;
        if (o.low < 0.05) o.tyaw = faceTo(o, m.x, m.z) + rr(-0.3, 0.3);
      }
    } else if (act === 'stroll') {
      const away = Math.hypot(m.x - m.homeX, m.z - m.homeZ);
      if (away > 0.3 && rnd() < 0.6) { m.tx = m.homeX; m.tz = m.homeZ; }
      else {
        // Wander outward from the squad's middle so mates keep apart.
        const out = Math.hypot(m.homeX, m.homeZ) > 0.1 ? Math.atan2(m.homeZ, m.homeX) : rr(0, 6.28);
        const a = out + rr(-1.3, 1.3), r = rr(0.7, 1.3);
        m.tx = m.homeX + Math.cos(a) * r; m.tz = m.homeZ + Math.sin(a) * r;
      }
      m.endYaw = m.homeYaw + rr(-1.1, 1.1);
    } else if (act === 'turn') {
      m.tyaw = m.homeYaw + rr(-1.2, 1.2);
    } else if (act === 'shift') {
      m.shiftTo = m.shift > 0 ? -1 : 1;
    }
  }

  const ACTS = [['look', 3, 4, 7], ['shift', 2, 3, 5], ['talk', 3, 5, 9], ['stroll', 2.2, 4, 6], ['turn', 1, 2.5, 4],
    ['check', 1.6, 4, 6], ['helmet', 1.6, 2.6, 3.6], ['stretch', 1, 3, 4], ['scan', 1, 3.5, 5]];
  const REST_ACTS = [['look', 3, 4, 7], ['talk', 2.5, 5, 8], ['helmet', 1, 2.6, 3.6], ['doze', 1.5, 4, 7]];

  function choose(m, near) {
    const list = m.low > 0.05 ? REST_ACTS : ACTS;
    for (let tries = 0; tries < 6; tries++) {
      let tot = 0;
      for (const a of list) tot += a[1];
      let r = rnd() * tot, a = list[0];
      for (const b of list) if ((r -= b[1]) <= 0) { a = b; break; }
      if (a[0] === m.last || m.ss.some((o) => o.idle && o.idle.act === a[0])) continue;
      if (a[0] === 'talk' && m.ss.length < 2) continue;
      if (!near && a[0] !== 'look' && a[0] !== 'turn' && a[0] !== 'talk') continue;
      begin(m, a[0], rr(a[2], a[3]));
      return;
    }
    begin(m, 'look', 4);
  }

  function settle(m, kind) {
    if (!kind) {
      const opts = ['sit', 'sit', 'lounge', 'kneel', 'crouch'].filter((k) => !m.ss.some((o) => o !== m.s && o.idle && o.idle.rest === k));
      kind = opts[Math.floor(rnd() * opts.length)];
    }
    m.rest = kind; m.restFor = rr(25, 60); m.act = null; m.wait = rr(2, 5);
    m.tx = m.x; m.tz = m.z;
    const o = pickMate(m);
    m.tyaw = o && rnd() < 0.5 ? faceTo(m, o.x, o.z) + rr(-0.6, 0.6) : m.yaw + rr(-0.4, 0.4);
  }

  /** Build this frame's wanted pose. */
  function compose(m, P, alert, threat) {
    const t = m.clock, a = m.act, u = m.t / m.dur;
    const env = a ? ease(m.t / 0.7) * ease((m.dur - m.t) / 0.7) : 0;
    const breath = Math.sin(t * 1.6 * m.rate + m.ph);
    standBase(P, m);
    let look = m.look, nod = m.nod, tiltH = 0;
    let how = m.how;
    if (m.sp > 0.05 && how === 'ground') how = 'low';
    if (how === 'port' && (a === 'helmet' || a === 'scan')) how = 'low';
    if (alert) {
      put(P, 'hip', 0, 0.84, 0);
      put(P, 'hipR', -0.55, 0.05, 0); put(P, 'chestR', -0.5, 0.12, 0);
      put(P, 'foot0', 0.15, ANKLE, 0.2); put(P, 'foot1', -0.15, ANKLE, -0.14);
      put(P, 'footR1', -0.6, 0, 0);
      how = 'ready';
      look = clamp(threat, -0.6, 0.6) * 0.6 + m.look * 0.45;
    }
    add(P, 'chestR', 1, breath * 0.012);
    add(P, 'hip', 0, Math.sin(t * 0.5 + m.ph) * 0.008);
    if (a === 'look') look = Math.sin(u * Math.PI * 2 * 0.9 + 0.2) * 1.0 * m.side * (0.4 + 0.6 * env);
    if (a === 'talk' || a === 'listen') {
      look = m.mate ? clamp(wrap(faceTo(m, m.mate.x, m.mate.z) - m.yaw), -1.1, 1.1) : 0;
      nod = a === 'talk' ? 0.05 + Math.sin(t * 5.1) * 0.04 * Math.sin(t * 1.3) : 0.06 + Math.max(0, Math.sin(t * 4.5)) * 0.12 * (Math.sin(t * 1.1 + m.ph) > 0.2 ? 1 : 0);
      tiltH = Math.sin(t * 0.9 + m.ph) * 0.06;
      if (how === 'port') how = 'low';
    }
    if (a === 'check') { how = 'check'; look = 0.25; nod = 0.55; add(P, 'chestR', 1, 0.12); }
    if (a === 'stretch') { nod = -0.35; look = 0.3 * Math.sin(u * 6.28); add(P, 'chestR', 1, -0.16 * env); add(P, 'chestR', 2, 0.1 * Math.sin(u * 6.28) * env); tiltH = 0.2 * Math.sin(u * 6.28); }
    if (a === 'helmet') { nod = 0.18; tiltH = 0.12; look *= 0.3; }
    if (a === 'scan') { look = Math.sin(u * 3.5) * 0.6 * m.side; nod = -0.05; }
    if (a === 'shift') {
      // Settle onto one leg, the other knee eased forward.
      add(P, 'hip', 0, m.shift * 0.02); add(P, 'hip', 1, -0.015);
      add(P, 'chestR', 2, -m.shift * 0.05);
      add(P, m.shiftTo > 0 ? 'foot1' : 'foot0', 2, 0.1);
    }
    if (!alert) add(P, 'chestR', 0, look * 0.3);
    put(P, 'headR', look, 0.08 + nod, tiltH);

    if (how === 'check') {
      const roll = Math.sin(m.t * 1.3) * 0.5;
      chestPt(P, 'grip', -0.14, -0.06, 0.3);
      chestDir(P, 'dir', 0.8, 0.3, 0.5);
      chestDir(P, 'up', roll, 1, -0.4);
      // The left hand runs along the fore-end and back to the bolt.
      put(P, 'onGun', 1, 0.22 + 0.14 * Math.sin(m.t * 1.7), 0.02);
    } else carry(P, how);

    if (m.low > 0 && m.rest) {
      const L = K.low;
      restPose(L, m.rest, m);
      add(L, 'chestR', 1, breath * 0.015);
      add(L, 'chestR', 2, Math.sin(t * 0.4 + m.ph) * 0.03);
      let lk = look, nd = nod;
      if (a === 'doze') { nd = 0.5; lk = 0.1; add(L, 'chestR', 1, 0.12 * env); }
      add(L, 'chestR', 0, lk * 0.25);
      put(L, 'headR', lk, L[C.headR + 1] + nd, tiltH);
      settleHand(P);
      act(m, L, env);
      const k = ease(m.low);
      // Resolve the left hand before mixing so it travels cleanly.
      for (let i = 0; i < NC; i++) P[i] = lerp(P[i], L[i], k);
      // Lean over the feet on the way down and up.
      const mid = Math.sin(Math.PI * clamp(m.low, 0, 1));
      add(P, 'chestR', 1, mid * 0.45);
      add(P, 'hip', 2, mid * 0.06);
    } else act(m, P, env);
  }

  /** Turn a hold on the rifle into a plain target for the left hand. */
  function settleHand(P) {
    const on = P[C.onGun];
    if (on <= 0) return;
    const d = vecAt(K.r, P, 'dir').normalize();
    K.p.copy(vecAt(K.w, P, 'grip')).addScaledVector(d, P[C.onGun + 1] - P[C.hold]);
    K.p.y += P[C.onGun + 2] - 0.01;
    vecAt(K.f, P, 'hand').lerp(K.p, on).toArray(P, C.hand);
    P[C.onGun] = on * (1 - P[C.hold + 1]);
  }
  function freeHand(P, k) { P[C.onGun] *= 1 - k; }

  function act(m, P, env) {
    const i = C.hand, x = P[i], y = P[i + 1], z = P[i + 2], held = P[C.onGun] > 0;
    gesture(m, P, env);
    if (!held && (P[i] !== x || P[i + 1] !== y || P[i + 2] !== z)) {
      P[i] = lerp(x, P[i], env); P[i + 1] = lerp(y, P[i + 1], env); P[i + 2] = lerp(z, P[i + 2], env);
    }
    settleHand(P);
  }

  function gesture(m, P, env) {
    const a = m.act, t = m.clock;
    if (!a || env <= 0) return;
    if (a === 'helmet') {
      const wig = Math.sin(m.t * 9) * 0.012;
      headPt(P, 'hand', 0.1, 0.07 + wig, 0.17);
      freeHand(P, env);
      put(P, 'elb0', 0.8, -0.8, 0.3);
    } else if (a === 'scan') {
      headPt(P, 'hand', 0.07, 0.1, 0.2);
      freeHand(P, env);
      put(P, 'elb0', 1, -0.3, 0.3);
      P[C.palm] = 1.2;
    } else if (a === 'talk' && m.low < 0.05) {
      const g = 0.5 + 0.5 * Math.sin(t * 2.3 + m.seedA);
      chestPt(P, 'hand', 0.2 + 0.1 * g, -0.12 + 0.08 * Math.sin(t * 3.1), 0.36 + 0.06 * g);
      freeHand(P, env);
      put(P, 'elb0', 0.5, -1, -0.2);
      P[C.palm] = -1.0;
    }
  }

  // ---------- feet ----------

  function steps(m, P, dt, vx, vz) {
    const F = m.feet;
    let busy = F[0].t >= 0 || F[1].t >= 0;
    let pick = -1, worst = 0;
    const moving = Math.hypot(vx, vz) > 0.05;
    for (let f = 0; f < 2; f++) {
      const i = C['foot' + f], ft = F[f];
      const left = Math.hypot(m.tx - m.x, m.tz - m.z), v = Math.hypot(vx, vz);
      const lead = v > 0.05 ? Math.min(0.3, left / v) : 0;
      const wx = toRootX(m, P[i], P[i + 2]) + vx * lead, wz = toRootZ(m, P[i], P[i + 2]) + vz * lead;
      const wy = m.yaw + P[C['footR' + f]];
      ft.wx = wx; ft.wz = wz; ft.wy = wy;
      if (!m.planted) {
        // Take over from wherever the feet are now.
        const ax = m.P[i], az = m.P[i + 2];
        ft.x = toRootX(m, ax, az); ft.z = toRootZ(m, ax, az); ft.yaw = m.yaw + m.P[C['footR' + f]]; ft.t = -1;
      }
      const err = Math.hypot(wx - ft.x, wz - ft.z) + Math.abs(wrap(wy - ft.yaw)) * 0.25;
      if (err > worst) (worst = err), (pick = f);
    }
    m.planted = true;
    if (!busy && worst > (moving ? 0.12 : 0.07)) {
      const ft = F[pick];
      ft.fx = ft.x; ft.fz = ft.z; ft.fyaw = ft.yaw; ft.t = 0;
      ft.len = moving ? 0.36 : 0.34;
      ft.gx = ft.wx; ft.gz = ft.wz; ft.gyaw = ft.wy;
    }
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw), k = m.s.holder.scale.x;
    for (let f = 0; f < 2; f++) {
      const ft = F[f], i = C['foot' + f];
      ft.lift = 0;
      if (ft.t >= 0) {
        ft.t = Math.min(1, ft.t + dt / ft.len);
        const e = ease(ft.t);
        ft.x = lerp(ft.fx, ft.gx, e); ft.z = lerp(ft.fz, ft.gz, e); ft.yaw = ft.fyaw + wrap(ft.gyaw - ft.fyaw) * e;
        ft.lift = Math.sin(Math.PI * ft.t);
        if (ft.t >= 1) ft.t = -1;
      }
      const dx = (ft.x - m.x) / k, dz = (ft.z - m.z) / k;
      P[i] = -(dx * c - dz * s); P[i + 2] = -(dx * s + dz * c);
      P[i + 1] += ft.lift * 0.06;
      P[C['footR' + f]] = wrap(ft.yaw - m.yaw);
      P[C['footR' + f] + 1] += ft.lift * 0.15;
    }
  }

  // ---------- applying ----------

  function restore(m) {
    if (!m.posed) return;
    for (let i = 0; i < NB; i++) m.bones[i].quaternion.copy(m.saved[i]);
    m.bones[0].position.copy(m.savedHip);
    m.posed = false;
  }

  function unmount(m) {
    m.s.rifle.position.copy(K.gunP); m.s.rifle.quaternion.copy(K.gunQ);
    m.helm.rotation.set(0, 0, 0);
    m.s.shade.scale.set(1, 1, 1); m.s.shade.position.z = -0.06;
  }

  function apply(m) {
    const s = m.s, w = ease(m.w);
    for (let i = 0; i < NB; i++) m.saved[i].copy(m.bones[i].quaternion);
    m.savedHip.copy(m.bones[0].position);
    m.posed = true;
    const sh = s.shade.rotation;
    const gx = clamp(-Math.tan(sh.z), -0.4, 0.4), gz = clamp(Math.tan(sh.x), -0.4, 0.4);
    pose(m.P, gx, gz);
    for (let i = 0; i < NB; i++) {
      const q = i ? K.q.copy(K.Q[PARENT[i]]).invert().multiply(K.Q[i]) : K.Q[0];
      if (w >= 1) m.bones[i].quaternion.copy(q); else m.bones[i].quaternion.slerp(q, w);
    }
    m.bones[0].position.lerp(K.P[0], w);
    const hq = K.q.copy(K.Q[ARM[1] + 2]).invert();
    s.rifle.position.lerpVectors(K.gunP, K.a.subVectors(K.o, K.P[ARM[1] + 2]).applyQuaternion(hq), w);
    s.rifle.quaternion.slerpQuaternions(K.gunQ, K.q2.multiplyQuaternions(hq, K.q4), w);
    m.helm.rotation.set(-m.tilt * 0.12, 0, m.tilt * 0.08);
    const low = ease(m.low) * w, sat = m.rest === 'sit' || m.rest === 'lounge' ? 1 : 0.5;
    s.shade.scale.set(1 + low * 0.25 * sat, 1, 1 + low * 0.45 * sat);
    s.shade.position.z = -0.06 - low * 0.1 * sat;
  }

  function smooth(m, W, dt, time) {
    // Critically damped follow of every channel.
    const o = 2 / time, x = o * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const P = m.P, V = m.V;
    for (let i = 0; i < NC; i++) {
      const ch = P[i] - W[i], tmp = (V[i] + o * ch) * dt;
      V[i] = (V[i] - o * tmp) * e;
      P[i] = W[i] + (ch + tmp) * e;
    }
  }

  function home(m) {
    m.x = m.tx = m.homeX; m.z = m.tz = m.homeZ; m.yaw = m.tyaw = m.homeYaw; m.sp = 0;
    m.low = 0; m.rest = null; m.act = null; m.w = 0; m.planted = false; m.tilt = 0;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z; m.s.holder.rotation.y = m.yaw;
    if (m.ss[0].at) m.ss[0].at.x = null;
    unmount(m);
  }

  function stepMan(m, dt, q, near) {
    m.clock += dt;
    const busy = q.busy, alert = q.alert > 0 && !busy;
    if (busy || alert) { m.calm = 0; if (m.act) { m.act = null; m.wait = rr(0.5, 2.5); } m.down = false; m.tx = m.homeX; m.tz = m.homeZ;
      m.tyaw = alert ? clamp(wrap(faceTo(m, q.tx, q.tz)), -1.2, 1.2) : q.moving ? 0 : m.homeYaw; }
    else m.calm += dt;

    // Small habits.
    if ((m.shiftIn -= dt) < 0) { m.shiftIn = rr(3, 8); m.shiftTo = (m.shiftTo > 0 ? -1 : 1) * rr(0.4, 1); }
    m.shift += (m.shiftTo - m.shift) * (1 - Math.exp(-dt * 1.8));
    if ((m.lookIn -= dt) < 0) {
      m.lookIn = alert ? rr(1, 2.5) : rr(1.5, 5);
      m.lookTo = rnd() < 0.35 ? rr(-0.15, 0.15) : rr(-0.9, 0.9);
      m.nodTo = rr(-0.12, 0.18);
    }
    const kl = 1 - Math.exp(-dt * 4);
    m.look += (m.lookTo - m.look) * kl; m.nod += (m.nodTo - m.nod) * kl;

    if (!busy && !alert && !m.hold) {
      if (m.act) {
        m.t += dt;
        if (m.t >= m.dur && !(m.act === 'stroll' && Math.hypot(m.tx - m.x, m.tz - m.z) > 0.02)) {
          if (m.act === 'stroll') m.tyaw = m.endYaw;
          m.act = null; m.wait = rr(0.8, 4) / m.rate;
          if (!m.down && rnd() < 0.25) m.how = pickHold(m.s);
        }
      } else if (!m.down && m.rester && m.calm > m.restAfter && m.low <= 0) {
        settle(m); m.down = true;
      } else if (m.down && (m.restFor -= dt) < 0) {
        m.down = false; m.calm = 0; m.restAfter = rr(10, 25); m.wait = rr(2, 4);
      } else if ((m.wait -= dt) < 0 && (m.low <= 0 || m.low >= 1)) choose(m, near);
    } else if (m.hold && m.act) m.t = Math.min(m.t + dt, m.dur * 0.5);

    // Getting down takes a moment; getting up is quick when it has to be.
    const urgent = busy || alert;
    if (m.down) { if (m.low > 0 || Math.abs(wrap(m.tyaw - m.yaw)) < 0.15) m.low = Math.min(1, m.low + dt / (1.7 / m.rate)); }
    else if (m.low > 0) {
      m.low = Math.max(0, m.low - dt / (busy ? 0.45 : alert ? 0.7 : 1.4));
      if (m.low <= 0) m.rest = null;
    }

    // Walking about the spot.
    const ox = m.x, oz = m.z, oyaw = m.yaw;
    const dx = m.tx - m.x, dz = m.tz - m.z, d = Math.hypot(dx, dz);
    let goal = m.tyaw;
    if (busy && m.low > 0.3) {
      // Find his feet before setting off.
      m.x -= q.mx; m.z -= q.mz;
      const lag = Math.hypot(m.x - m.homeX, m.z - m.homeZ);
      if (lag > 2.5) { m.x = m.homeX + ((m.x - m.homeX) / lag) * 2.5; m.z = m.homeZ + ((m.z - m.homeZ) / lag) * 2.5; }
    } else if (d > 0.01 && m.low <= 0.3) {
      let top = busy ? 5 : alert ? 1.8 : 0.7 * Math.min(1.1, m.rate);
      if (!urgent && d > 0.25) { goal = faceTo(m, m.tx, m.tz); if (Math.abs(wrap(goal - m.yaw)) > 0.8) top = 0; }
      m.sp = toward(m.sp, Math.min(top, d * 2.5 + 0.15), dt * (urgent ? 12 : 2.5));
      const st = Math.min(d, m.sp * dt);
      m.x += (dx / d) * st; m.z += (dz / d) * st;
    } else {
      m.sp = 0;
      if (d <= 0.01) { m.x = m.tx; m.z = m.tz; }
    }
    if (busy && m.low <= 0.3 && dt > 0) {
      // Each man comes round on his own spot, easing in and out at his own pace.
      const dy = wrap(goal - m.yaw);
      const top = (q.moving ? 10 : 6.5) * m.quick * (0.9 + 0.1 * m.rate);
      const want = clamp(dy * (q.moving ? 11 : 7) * m.quick, -top, top);
      m.spin += (want - m.spin) * (1 - Math.exp(-dt * 16));
      let st = m.spin * dt;
      if (Math.abs(dy) < 0.004 || (st * dy > 0 && Math.abs(st) > Math.abs(dy))) { st = dy; m.spin = 0; }
      m.yaw = wrap(m.yaw + st);
    } else if (m.low <= 0 || urgent) {
      m.spin = 0;
      const dy = wrap(goal - m.yaw), r = (urgent ? 7 : 2.2) * dt;
      m.yaw = wrap(m.yaw + clamp(dy * Math.min(1, dt * (urgent ? 12 : 5)) + Math.sign(dy) * Math.min(Math.abs(dy), 0.2 * dt), -r, r));
    }
    if (m.x !== ox || m.z !== oz || m.yaw !== oyaw) {
      const h = m.s.holder;
      h.position.x = m.x; h.position.z = m.z; h.rotation.y = m.yaw;
      if (m.ss[0].at) m.ss[0].at.x = null;
    }

    // Weight of the procedural pose over the clip.
    const was = m.w;
    if (busy) { if (m.low < 0.5) m.w = Math.max(0, m.w - dt / 0.3); }
    else m.w = Math.min(1, m.w + dt / 0.6);
    if (m.w <= 0) {
      if (was > 0) unmount(m);
      m.planted = false; m.tilt = 0;
      return;
    }

    const threat = alert ? wrap(faceTo(m, q.tx, q.tz) - m.yaw) : 0;
    const W = K.want;
    compose(m, W, alert, threat);
    m.tilt = toward(m.tilt, m.act === 'helmet' && m.t > 0.6 && m.t < m.dur - 0.6 ? 0.6 + 0.4 * Math.sin(m.t * 9) : 0, dt * 4);
    if (was <= 0) { m.P.set(W); m.V.fill(0); }
    else smooth(m, W, dt, urgent ? 0.12 : m.low > 0 && m.low < 1 ? 0.15 : 0.4);
    if (m.low <= 0 && !busy && !alert && near) {
      // Feet are driven directly; keep them out of the smoothing.
      steps(m, W, dt, dt > 0 ? (m.x - ox) / dt : 0, dt > 0 ? (m.z - oz) / dt : 0);
      for (let i = C.foot0; i < C.knee0; i++) { m.P[i] = W[i]; m.V[i] = 0; }
    } else m.planted = false;
  }

  /**
   * The squad's root has turned by `a`. Carry every man back the other way, so
   * that each keeps his place on the ground and turns where he stands.
   */
  function holdGround(ss, q, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const keep = (o, x, z) => { const X = o[x], Z = o[z]; if (X === undefined) return; o[x] = X * c - Z * s; o[z] = X * s + Z * c; };
    keep(q, 'tx', 'tz');
    for (const man of ss) {
      const m = man.idle;
      keep(m, 'x', 'z'); keep(m, 'tx', 'tz'); keep(m, 'homeX', 'homeZ');
      m.yaw = wrap(m.yaw - a); m.tyaw = wrap(m.tyaw - a);
      if (m.endYaw !== undefined) m.endYaw = wrap(m.endYaw - a);
      for (const f of m.feet) {
        keep(f, 'x', 'z'); keep(f, 'fx', 'fz'); keep(f, 'gx', 'gz'); keep(f, 'wx', 'wz');
        f.yaw -= a; f.fyaw -= a;
        if (f.gyaw !== undefined) f.gyaw -= a;
        if (f.wy !== undefined) f.wy -= a;
      }
      man.holder.position.x = m.x; man.holder.position.z = m.z; man.holder.rotation.y = m.yaw;
    }
    if (ss[0].at) ss[0].at.x = null;
  }

  /** Head and shoulders lead the body into a turn. Laid over the clip. */
  function leadTurn(m, dt, q) {
    const want = q.busy && m.low <= 0 ? clamp(wrap(m.tyaw - m.yaw) * 0.7, -0.8, 0.8) : 0;
    m.lead += (want - m.lead) * (1 - Math.exp(-dt * 12));
    if (Math.abs(m.lead) < 0.003 && want === 0) { m.lead = 0; return; }
    if (m.w >= 1) return;
    if (!m.posed) {
      for (let i = 0; i < NB; i++) m.saved[i].copy(m.bones[i].quaternion);
      m.savedHip.copy(m.bones[0].position);
      m.posed = true;
    }
    const k = m.lead * (1 - ease(m.w));
    // Turn each joint about the upright, whatever way its parent is twisted.
    const up = K.q3.copy(m.bones[HIPS].quaternion);
    for (let i = SPINE; i <= HEAD; i++) {
      const part = i === SPINE ? 0.15 : i === CHEST ? 0.2 : i === NECK ? 0.25 : 0.4;
      K.q.setFromAxisAngle(K.a.set(0, 1, 0), k * part);
      K.q2.copy(up).invert().multiply(K.q).multiply(up);
      m.bones[i].quaternion.premultiply(K.q2);
      up.multiply(m.bones[i].quaternion);
    }
  }

  // ---------- the world around ----------

  const world = { fights: [], by: null, left: 0 };

  /** One look over the battlefield every half second, paced by whichever squad asks first. */
  function survey(game, q, dt) {
    if (world.by && world.by !== q && world.by.seen > performance.now() - 1000) return;
    world.by = q;
    if ((world.left -= dt) > 0) return;
    world.left = 0.4;
    const F = (world.fights = []);
    for (const o of game.units) {
      if (o.hp > 0 && ((o.weapon && o.weapon.cooldownLeft > 0) || (o.order && (o.order.type === 'attack' || o.order.type === 'attack-ground')))) F.push(o.x, o.y);
    }
    for (const p of game.projectiles || []) F.push(p.tx, p.ty);
    for (const f of game.fx || []) {
      if (f.type === 'tracer') F.push(f.x1, f.y1);
      else if (f.type === 'explode' || f.type === 'muzzle') F.push(f.x, f.y);
    }
    for (const b of game.buildings || []) {
      if (b.weapon && b.weapon.cooldownLeft > 0) { const c = D.Entities.buildingCenter(b); F.push(c.x, c.y); }
    }
    for (const w of game.worms || []) F.push(w.x, w.y);
  }

  function danger(q, u, game, root) {
    let best = 1e9, bx = 0, by = 0;
    const see = (x, y, r) => {
      const d = Math.hypot(x - u.x, y - u.y);
      if (d < r && d < best) { best = d; bx = x; by = y; }
    };
    for (const o of game.units) if (o.owner !== u.owner && o.hp > 0) see(o.x, o.y, ENEMY_R);
    for (const b of game.buildings || []) {
      if (b.owner === u.owner || b.hp <= 0 || !b.weapon) continue;
      const c = D.Entities.buildingCenter(b); see(c.x, c.y, ENEMY_R);
    }
    const F = world.fights;
    for (let i = 0; i < F.length; i += 2) see(F[i], F[i + 1], FIGHT_R);
    if (best < 1e9) {
      q.alert = 8;
      const X = D.FPFrame.toWorldX(bx) - root.position.x, Z = D.FPFrame.toWorldZ(by) - root.position.z;
      const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y);
      q.tx = X * c - Z * s; q.tz = X * s + Z * c;
    }
  }

  D.FPIdle = {
    three: null,
    init(three) { D.FPIdle.three = three; },

    /** Animate one squad. Stands in for D.FPSoldiers.update on each of its men. */
    update(ss, dt, speed, aiming, u, game, root, terrain, dist) {
      const lead = ss[0];
      if (dist > FAR + (lead.squadIdle && lead.squadIdle.on ? 6 : 0)) {
        if (lead.squadIdle && lead.squadIdle.on) {
          lead.squadIdle.on = false;
          for (const s of ss) { restore(s.idle); home(s.idle); s.idle.down = false; s.idle.calm = 0; }
        }
        for (const s of ss) D.FPSoldiers.update(s, dt, speed, aiming);
        return;
      }
      if (!K) setup(lead);
      let q = lead.squadIdle;
      if (!q) {
        q = lead.squadIdle = { on: true, busy: false, alert: 0, tx: 0, tz: -10, scan: 0, hp: u.hp, order: u.order, since: 0, still: 0, yaw: root.rotation.y, px: root.position.x, pz: root.position.z, mx: 0, mz: 0, seen: 0 };
        ss.forEach((s, i) => make(s, i, ss));
      }
      if (!q.on) { q.yaw = root.rotation.y; q.px = root.position.x; q.pz = root.position.z; }
      q.on = true;
      dt = Math.min(dt, 0.25);
      const swing = wrap(root.rotation.y - q.yaw);
      if (swing) holdGround(ss, q, swing);

      q.alert = Math.max(0, q.alert - dt);
      q.seen = performance.now();
      survey(game, q, dt);
      if ((q.scan -= dt) <= 0) { q.scan = rr(0.4, 0.6); danger(q, u, game, root); }
      if (u.hp < q.hp - 0.01 || aiming) q.alert = 8;
      q.hp = u.hp;

      const moving = (q.moving = speed > 0.2);
      const turned = Math.abs(wrap(root.rotation.y - q.yaw)) > 0.02;
      const c = Math.cos(root.rotation.y), sn = Math.sin(root.rotation.y);
      const X = root.position.x - q.px, Z = root.position.z - q.pz;
      q.mx = X * c - Z * sn; q.mz = X * sn + Z * c;
      q.px = root.position.x; q.pz = root.position.z;
      q.yaw = root.rotation.y;
      q.still = moving || turned ? 0 : q.still + dt;
      if (u.order !== q.order) { q.order = u.order; q.since = 0; }
      q.since += dt;
      const o = u.order;
      // Escorts waiting beside a parked leader may idle once they have settled.
      const ordered = !!o && !((o.type === 'follow' || u.stuck) && q.since > 4 && q.still > 3);
      q.busy = moving || aiming || ordered || q.still < 0.6;

      const near = dist < NEAR;
      for (const s of ss) {
        const m = s.idle;
        if (!s.holder.visible) {
          if (m.w > 0 || m.posed) { restore(m); home(m); m.down = false; }
          continue;
        }
        restore(m);
        stepMan(m, dt, q, near);
        const was = s.cur;
        D.FPSoldiers.update(s, moving ? dt : dt * m.rate, speed, aiming);
        // Mates setting off together do not march in step.
        if (s.cur !== was) { const a = s.actions[s.cur]; a.time = rnd() * a.getClip().duration; }
        if (m.w > 0) apply(m);
        leadTurn(m, dt, q);
      }
      // Shots leave from where the first man stands.
      if (q.muzzle === undefined) {
        q.muzzle = root.getObjectByName('muzzle') || null;
        if (q.muzzle) { q.mzx = q.muzzle.position.x - lead.idle.slotX; q.mzz = q.muzzle.position.z - lead.idle.slotZ; }
      }
      if (q.muzzle) { q.muzzle.position.x = lead.idle.x + q.mzx; q.muzzle.position.z = lead.idle.z + q.mzz; }
      if (lead.at && lead.at.x === null) D.FPSoldiers.plant(ss, root, terrain, dist);
    },

    /** Hand the bones back to the mixer, as before a fall. */
    release(s) {
      const m = s.idle;
      if (!m) return;
      restore(m); unmount(m);
      m.w = 0; m.low = 0;
    },

    /** For inspection: put a man straight into an action or resting posture. */
    force(s, what) {
      const m = s.idle;
      if (!m) return;
      m.hold = true; m.w = 1; m.calm = 99;
      if (['sit', 'lounge', 'kneel', 'crouch'].includes(what)) { settle(m, what); m.down = true; m.low = 1; m.yaw = m.tyaw; }
      else if (what === 'ground' || what === 'low' || what === 'port') { m.how = what; m.down = false; m.low = 0; m.rest = null; m.act = null; }
      else {
        if (what !== 'doze') { m.down = false; m.low = 0; m.rest = null; }
        begin(m, what, 6); m.t = 2;
        if (what === 'shift') m.shift = m.shiftTo;
        if (what !== 'stroll') m.yaw = m.tyaw;
      }
      m.planted = false;
      compose(m, K.want, false, 0);
      m.P.set(K.want); m.V.fill(0);
      s.holder.rotation.y = m.yaw;
      if (m.ss[0].at) m.ss[0].at.x = null;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
