/* global Dune2 */
/**
 * Idle life for infantry in the first-person view. Each man of a waiting squad
 * keeps his own time: he looks about, shifts his weight, talks to a mate, takes
 * a few steps, fusses with his rifle or helmet, and after a quiet spell may sit
 * or kneel to rest. Orders, movement and nearby fighting bring him back up.
 * On the move each man carries his rifle his own way and works it with his stride.
 * In a fight each takes his own stance, standing, crouched, kneeling or lying prone, and works the bolt between shots.
 * Under fire men run low, and some throw themselves down at a burst.
 * Poses are solved on the bones after the mixer; the simulation is untouched.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const NEAR = 34; // full behavior inside this many metres
  const FAR = 62; // beyond this men just stand
  const KEPT = 38; // a squad kept alive at any range (D.FPFarFolk) fights and runs as it would from here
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

  // ---------- the ground under one man ----------

  // Where the man being posed stands, so that each foot can find its own ground.
  const FOOTING = 26, FOOTING_END = 36; // metres from the eye over which this fades out
  const G0 = { ter: null, x: 0, z: 0, y: 0, a: 1, b: 0, c: 0, d: 1, k: 1, w: 0, gx: 0, gz: 0, kneel: 0 };

  function standOn(m, q, terrain, dist) {
    const h = m.s.holder, sh = m.s.shade.rotation;
    G0.w = terrain && terrain.heightAt ? 1 - ease((dist - FOOTING) / (FOOTING_END - FOOTING)) : 0;
    G0.gx = clamp(-Math.tan(sh.z), -0.4, 0.4); G0.gz = clamp(Math.tan(sh.x), -0.4, 0.4);
    G0.kneel = m.rest === 'kneel' ? ease(m.low) * G0.w : 0;
    if (G0.w <= 0) return;
    const c = q.c, sn = q.sn, mc = Math.cos(m.yaw), ms = Math.sin(m.yaw), k = h.scale.x;
    G0.ter = terrain;
    G0.x = q.px + m.x * c + m.z * sn; G0.z = q.pz - m.x * sn + m.z * c;
    // Asset (x, z) to world offset.
    const r0 = -mc * k, r1 = -ms * k, r2 = ms * k, r3 = -mc * k;
    G0.a = r0 * c + r2 * sn; G0.b = r1 * c + r3 * sn;
    G0.c = -r0 * sn + r2 * c; G0.d = -r1 * sn + r3 * c;
    G0.k = 1 / h.scale.y;
    G0.y = terrain.heightAt(G0.x, G0.z);
  }

  /** Height of the ground at an asset-space point, above that under the man's middle. */
  const relief = (x, z) => (G0.ter.heightAt(G0.x + G0.a * x + G0.b * z, G0.z + G0.c * x + G0.d * z) - G0.y) * G0.k;
  function under(x, z) {
    if (G0.w >= 1) return clamp(relief(x, z), -0.25, 0.25);
    const flat = G0.gx * x + G0.gz * z;
    return G0.w <= 0 ? flat : lerp(flat, clamp(relief(x, z), -0.25, 0.25), G0.w);
  }

  /** Turn that lays a sole along the ground at (x, z). */
  function lie(out, x, z, k) {
    let gx = G0.gx, gz = G0.gz;
    if (G0.w > 0) {
      const y = relief(x, z);
      gx = lerp(gx, clamp((relief(x + 0.15, z) - y) / 0.15, -0.4, 0.4), G0.w);
      gz = lerp(gz, clamp((relief(x, z + 0.15) - y) / 0.15, -0.4, 0.4), G0.w);
    }
    return out.setFromUnitVectors(K.a.set(0, 1, 0), K.b.set(-gx * k, 1, -gz * k).normalize());
  }

  /** Solve the whole body for pose P into K.P / K.Q; the rifle goes to K.o / K.q4. */
  function pose(P, body) {
    const { Q, P: W } = K;
    vecAt(W[HIPS], P, 'hip');
    const f0 = C.foot0, f1 = C.foot1;
    const u0 = under(P[f0], P[f0 + 2]), u1 = under(P[f1], P[f1 + 2]);
    // A kneeling man bears on his right knee, just ahead of the hips.
    const lift = G0.kneel > 0 ? under(lerp(W[HIPS].x, P[f1], G0.kneel), lerp(W[HIPS].z, P[f1 + 2] + 0.42, G0.kneel)) : under(W[HIPS].x, W[HIPS].z);
    W[HIPS].y += lift;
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
      t.y += f ? u1 : u0;
      place(i);
      const dx = t.x - W[i].x, dz = t.z - W[i].z, r = (L.l1 + L.l2) * 0.985;
      const top = t.y + Math.sqrt(Math.max(0.01, r * r - dx * dx - dz * dz));
      sink = Math.max(sink, W[i].y - top);
    }
    if (sink > 0) for (let i = 0; i <= 4; i++) W[i].y -= Math.min(sink, 0.2);
    for (let f = 0; f < 2; f++) {
      const i = LEG[f], t = vecAt(K.f, P, 'foot' + f);
      t.y += f ? u1 : u0;
      place(i);
      solve(i, t, vecAt(K.g, P, 'knee' + f));
      const j = C['footR' + f];
      rotAt(Q[i + 2], P, 'footR' + f);
      // Lay planted soles along the slope.
      if (P[C['foot' + f] + 1] < ANKLE + 0.03 && Math.abs(P[j + 1]) < 0.5) {
        Q[i + 2].premultiply(lie(K.q, t.x, t.z, 1));
      }
    }

    if (body) return;

    // Rifle and right arm.
    const drop = Math.min(sink, 0.2) - lift;
    const dir = vecAt(K.r, P, 'dir').normalize();
    gunFrame(K.q4, dir, vecAt(K.u, P, 'up'));
    const along = P[C.hold], loose = P[C.hold + 1];
    const g = vecAt(K.w, P, 'grip');
    g.y -= drop;
    if (G0.w > 0 && dir.y > 0.7 && loose > 0.5) {
      // A rifle stood on its butt rests where the butt meets the ground.
      const back = along + 0.31, by = g.y + drop - dir.y * back;
      const k = ease((dir.y - 0.7) / 0.2) * ease((loose - 0.5) / 0.4) * ease((0.35 - by) / 0.25) * G0.w;
      if (k > 0) g.y += (under(g.x - dir.x * back, g.z - dir.z * back) + drop) * k;
    }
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
    if (G0.w > 0) {
      // A hand propped on the ground, or laid over the raised knee.
      const prop = ease((0.4 - t.y) / 0.25) * G0.w;
      if (prop > 0) t.y += (under(t.x, t.z) + drop) * prop;
      if (G0.kneel > 0) t.y += (u0 + drop) * 0.7 * G0.kneel * (1 - prop) * ease((0.75 - t.y) / 0.15);
    }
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
    const w = m.wide, sh = m.shift, S = m.style, tw = -0.12 + S.twist;
    // Weight rests over one leg: that hip rides high and the shoulders answer it.
    put(P, 'hip', sh * 0.075, 0.915 - Math.abs(sh) * 0.018 - S.sink, 0.02 + S.fore);
    put(P, 'hipR', tw + sh * 0.14, 0.02, sh * 0.13);
    put(P, 'chestR', tw - 0.06 + sh * 0.1, 0.05 + m.slouch + S.slouch, -sh * 0.1);
    put(P, 'headR', 0, 0.08, 0);
    put(P, 'foot0', 0.13 + w + S.wide, ANKLE, 0.08 + m.stag + S.stag);
    put(P, 'foot1', -0.13 - w - S.wide, ANKLE, -0.04 - m.stag * 0.5 - S.stag * 0.5);
    put(P, 'footR0', 0.22 + S.splay, 0, 0); put(P, 'footR1', -0.3 - S.splay, 0, 0);
    // The unweighted knee eases inward.
    put(P, 'knee0', 0.25 + Math.min(0, sh) * 0.3, 0, 1); put(P, 'knee1', -0.3 + Math.max(0, sh) * 0.3, 0, 1);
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
    } else if (how === 'trail') {
      // Hanging from the right hand at his side, muzzle down; the left fist on the hip.
      put(P, 'grip', -0.3 + P[C.hip], 0.86, 0.02);
      put(P, 'dir', 0.1, -0.42, 0.9);
      put(P, 'up', -0.3, 1, 0.4);
      put(P, 'elb1', -0.4, -0.2, -1);
      put(P, 'onGun', 0, 0.3, 0);
      chestPt(P, 'hand', 0.22, -0.16, 0.02);
      put(P, 'elb0', 1, 0.1, -0.5);
      put(P, 'palm', 0.6, 0);
    } else if (how === 'cradle') {
      // Cradled level across the waist in both hands, arms hanging easy.
      chestPt(P, 'grip', -0.15, -0.25, 0.23);
      chestDir(P, 'dir', 0.9, 0.22, 0.38);
      chestDir(P, 'up', -0.1, 1, -0.3);
      put(P, 'onGun', 1, 0.34, 0);
      put(P, 'elb0', 0.7, -0.8, -0.5); put(P, 'elb1', -0.7, -0.8, -0.5);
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

  const HOLDS = ['low', 'ground', 'port', 'trail', 'cradle', 'ground', 'low'];
  /** A way of holding the rifle that no mate is using. */
  function pickHold(s, ss) {
    const n = HOLDS.length, k = Math.floor(rnd() * n);
    for (let j = 0; j < n; j++) {
      const h = HOLDS[(k + j) % n];
      if (s.heavy && (h === 'ground' || h === 'trail')) continue;
      if (ss && ss.some((o) => o !== s && o.idle && o.idle.how === h)) continue;
      return h;
    }
    return 'low';
  }

  /** Each man's own build of stance and gait, drawn from his phase so that no two are alike. */
  function styleOf(s, i, ss, ph) {
    const h = (k) => { const v = Math.sin(ph * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    const r = (k, a, b) => a + (b - a) * h(k);
    const lead = i > 0 && ss[0].idle ? ss[0].idle.style : null;
    // Mates carry differently on the move.
    let gait = Math.floor(h(1) * 3);
    if (lead && gait === lead.gait) gait = (gait + 1 + (h(2) < 0.5 ? 1 : 0)) % 3;
    return {
      gait, twist: r(3, -0.28, 0.3), sink: r(4, 0, 0.02), fore: r(5, -0.02, 0.02), slouch: r(6, -0.04, 0.08),
      wide: r(7, 0, 0.04), stag: r(8, -0.16, 0.08), splay: r(9, -0.1, 0.15),
      lean: r(10, -0.08, 0.1), pump: r(11, 0.8, 1.25), cant: r(12, -0.08, 0.08), tilt: r(13, -0.06, 0.06),
    };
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
      how: pickHold(s, ss), style: null,
      wind: 0, breath: 0, heft: 0, heftTo: 0, heftIn: 2, body: 0, bodyTo: 0,
      shift: 0, shiftTo: ((v) => (v < 0 ? -1 : 1) * (0.6 + Math.abs(v) * 0.4))(rr(-1, 1)), shiftIn: rr(2, 6),
      look: 0, lookTo: 0, nod: 0, nodTo: 0, lookIn: rr(0.5, 3),
      feet: [0, 1].map(() => ({ x: 0, z: 0, yaw: 0, fx: 0, fz: 0, fyaw: 0, t: -1, lift: 0 })), planted: false,
      side: 1, mate: null, tilt: 0,
      slotX: h.position.x, slotZ: h.position.z, spin: 0, lead: 0, quick: i ? 0.8 : 1.08,
    };
    m.style = styleOf(s, i, ss, m.ph);
    m.breath = m.ph; m.heftIn = 1 + (m.ph % 3);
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
      if (stony(m, m.tx, m.tz)) { m.tx = m.x; m.tz = m.z; m.act = 'look'; m.dur = 4; return; }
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
    // Breath: in a little quicker than out, deeper and faster after a run.
    const wind = m.wind, breath = Math.sin(m.breath + 0.35 * Math.sin(m.breath)) * (1 + wind * 1.6);
    standBase(P, m);
    let look = m.look, nod = m.nod, tiltH = m.style.tilt;
    let how = m.how;
    if (m.sp > 0.05 && how === 'ground') how = 'low';
    if ((how === 'port' || how === 'cradle') && (a === 'helmet' || a === 'scan')) how = 'low';
    if (alert) {
      put(P, 'hip', 0, 0.84, 0);
      put(P, 'hipR', -0.55, 0.05, 0); put(P, 'chestR', -0.5, 0.12, 0);
      put(P, 'foot0', 0.15, ANKLE, 0.2); put(P, 'foot1', -0.15, ANKLE, -0.14);
      put(P, 'footR1', -0.6, 0, 0);
      how = 'ready';
      look = clamp(threat, -0.6, 0.6) * 0.6 + m.look * 0.45;
    }
    add(P, 'chestR', 1, -breath * 0.028 + (alert ? 0 : wind * 0.1));
    add(P, 'hip', 0, Math.sin(t * 0.5 + m.ph) * 0.008 + Math.sin(t * 0.83 + m.ph * 2) * 0.005);
    add(P, 'hip', 2, Math.sin(t * 0.37 + m.ph) * 0.01);
    if (!alert) {
      add(P, 'chestR', 0, m.body);
      const go = ease(m.sp / 0.6);
      add(P, 'hip', 1, -0.025 * go); add(P, 'chestR', 1, 0.07 * go);
    }
    // A glance one way, held, then the other.
    if (a === 'look') look = lerp(m.look, m.side * (1.05 * ease(u / 0.12) - 1.9 * ease((u - 0.45) / 0.16)), env);
    if (a === 'talk' || a === 'listen') {
      look = m.mate ? clamp(wrap(faceTo(m, m.mate.x, m.mate.z) - m.yaw), -1.1, 1.1) : 0;
      nod = a === 'talk' ? 0.05 + Math.sin(t * 5.1) * 0.04 * Math.sin(t * 1.3) : 0.06 + Math.max(0, Math.sin(t * 4.5)) * 0.12 * (Math.sin(t * 1.1 + m.ph) > 0.2 ? 1 : 0);
      tiltH = Math.sin(t * 0.9 + m.ph) * 0.06;
      if (how === 'port' || how === 'cradle') how = 'low';
    }
    if (a === 'check') { how = 'check'; look = 0.25; nod = 0.55; add(P, 'chestR', 1, 0.12); }
    if (a === 'stretch') { nod = -0.35; look = 0.3 * Math.sin(u * 6.28); add(P, 'chestR', 1, -0.16 * env); add(P, 'chestR', 2, 0.1 * Math.sin(u * 6.28) * env); tiltH = 0.2 * Math.sin(u * 6.28); }
    if (a === 'helmet') { nod = 0.18; tiltH = 0.12; look *= 0.3; }
    if (a === 'scan') { look = m.side * (-0.5 + 0.55 * ease((u - 0.25) / 0.15) + 0.5 * ease((u - 0.6) / 0.15)); nod = -0.05; }
    if (a === 'shift') {
      // Settle onto one leg, the other knee eased forward.
      add(P, 'hip', 0, m.shift * 0.02); add(P, 'hip', 1, -0.015);
      add(P, 'chestR', 2, -m.shift * 0.05);
      add(P, m.shiftTo > 0 ? 'foot1' : 'foot0', 2, 0.14);
      add(P, m.shiftTo > 0 ? 'foot1' : 'foot0', 0, m.shiftTo > 0 ? -0.04 : 0.04);
    }
    if (!alert) add(P, 'chestR', 0, look * 0.3);
    put(P, 'headR', look, 0.08 + nod + breath * 0.012, tiltH + (alert ? 0 : m.shift * 0.04));

    if (how === 'check') {
      const roll = Math.sin(m.t * 1.3) * 0.5;
      chestPt(P, 'grip', -0.14, -0.06, 0.3);
      chestDir(P, 'dir', 0.8, 0.3, 0.5);
      chestDir(P, 'up', roll, 1, -0.4);
      // The left hand runs along the fore-end and back to the bolt.
      put(P, 'onGun', 1, 0.22 + 0.14 * Math.sin(m.t * 1.7), 0.02);
    } else {
      carry(P, how);
      // The rifle rises with each breath, and now and then he takes a fresh hold of it.
      if (how !== 'ground') {
        const k = alert ? 0.3 : 1, heft = m.heft * k;
        add(P, 'grip', 1, breath * 0.008 + heft * 0.02);
        add(P, 'dir', 1, breath * 0.01 + heft * 0.05);
        add(P, 'dir', 0, heft * 0.04 + m.style.cant * k);
      }
    }

    if (m.low > 0 && m.rest) {
      const L = K.low;
      restPose(L, m.rest, m);
      add(L, 'chestR', 1, -breath * 0.03 + m.heft * 0.07);
      add(L, 'chestR', 2, Math.sin(t * 0.4 + m.ph) * 0.03 + m.body * 0.3);
      add(L, 'chestR', 0, m.body * 0.8);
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
    keepPose(m);
    // Strolling: the body passes over each planted foot. Too quick for the smoothing, so laid on here.
    const over = m.sway || 0;
    if (Math.abs(over) > 0.01 && m.low <= 0) {
      const P = K.want;
      P.set(m.P);
      add(P, 'hip', 0, over * 0.025);
      add(P, 'hipR', 2, over * 0.04);
      add(P, 'chestR', 0, -over * 0.08); add(P, 'chestR', 2, -over * 0.04);
      add(P, 'grip', 0, over * 0.025); add(P, 'grip', 1, Math.abs(over) * 0.012);
      add(P, 'hand', 0, over * 0.025); add(P, 'hand', 1, Math.abs(over) * 0.012);
      pose(P);
    } else pose(m.P);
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
    if (m.dodge) m.dodge.on = m.dodge.rock = false;
    if (m.rock) D.FPDetour.reset(m.rock);
    if (D.FPCover) D.FPCover.reset(m);
    if (m.shock) D.FPShock.reset(m);
    if (D.FPAbout) D.FPAbout.reset(m);
    if (apartOn()) D.FPApart.reset(m);
    if (m.cl && lineOn()) D.FPClearLine.reset(m);
    m.low = 0; m.rest = null; m.act = null; m.w = 0; m.planted = false; m.tilt = 0; m.readyUp = false;
    if (m.gait) m.gait.w = 0;
    m.rush = 0;
    dropFight(m);
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z; m.s.holder.rotation.y = m.yaw;
    if (m.ss[0].at) m.ss[0].at.x = null;
    unmount(m);
  }

  /** Each man comes round on his own spot, easing in and out at his own pace. */
  function comeRound(m, goal, g, moving, dt) {
    if (dt <= 0) return;
    if (D.FPAbout && D.FPAbout.turn(m, goal, g, moving, dt)) return;
    const dy = wrap(goal - m.yaw);
    const top = (g && moving ? 13 : moving ? 10 : 6.5) * m.quick * (0.9 + 0.1 * m.rate);
    const want = clamp(dy * (g && moving ? 16 : moving ? 11 : 7) * m.quick, -top, top);
    m.spin += (want - m.spin) * (1 - Math.exp(-dt * (g && moving ? 30 : 16)));
    let st = m.spin * dt;
    if (Math.abs(dy) < 0.004 || (st * dy > 0 && Math.abs(st) > Math.abs(dy))) { st = dy; m.spin = 0; }
    m.yaw = wrap(m.yaw + st);
  }

  /** Between the sparser updates of a distant squad, men go on turning and keep to their own way round hulls. */
  function carryOn(ss, q, root, dt) {
    if (!(dt > 0)) return;
    q.pre = Math.min(0.25, (q.pre || 0) + dt);
    const c = q.c, sn = q.sn;
    let moved = false;
    for (let i = 0; i < ss.length; i++) {
      const m = ss[i].idle, h = ss[i].holder;
      if (!m || !h.visible) continue;
      const g = m.dodge && m.dodge.on ? m.dodge : null;
      if (g && !g.rock) {
        const X = g.x + g.vx * q.pre - root.position.x, Z = g.z + g.vz * q.pre - root.position.z;
        m.x = m.tx = X * c - Z * sn; m.z = m.tz = X * sn + Z * c;
        h.position.x = m.x; h.position.z = m.z; moved = true;
      }
      if ((q.busy || (g && g.go)) && m.low <= 0.3 && !(m.fight && m.fight.gnd && m.fight.gnd.u > 0.12 && !(g && g.go)) && !(m.shock && m.shock.held && m.shock.on)) {
        const was = m.yaw;
        comeRound(m, m.tyaw, g, g ? g.go : q.moving, dt);
        if (m.yaw !== was) { h.rotation.y = m.yaw; moved = true; }
      }
    }
    if (moved && q.muzzle) flashAt(q, ss[0]);
  }

  function stepMan(m, dt, q, near) {
    m.clock += dt;
    const g = m.dodge && m.dodge.on ? m.dodge : null;
    const struckBy = !!(m.shock && m.shock.held && m.shock.on);
    const busy = q.busy || struckBy || !!(g && g.go), alert = q.alert > 0 && !busy;
    const moving = g ? g.go : q.moving;
    if (busy || alert) { m.calm = 0; if (m.act) { m.act = null; m.wait = rr(0.5, 2.5); } m.down = false; m.tx = g ? m.x : m.homeX; m.tz = g ? m.z : m.homeZ;
      m.tyaw = alert ? clamp(wrap(faceTo(m, q.tx, q.tz)), -1.2, 1.2) : moving ? (g ? g.yaw : 0) : m.cover && m.cover.on ? D.FPCover.face(m, m.homeYaw) : q.trig && D.FPTrigger ? D.FPTrigger.face(m, q, m.homeYaw) : m.homeYaw; if (D.FPAbout && !struckBy) m.tyaw = D.FPAbout.face(m, q, g, moving, m.tyaw, dt); }
    else m.calm += dt;
    if (D.FPAbout && (struckBy || (!busy && !alert))) D.FPAbout.lost(m);

    // Small habits.
    if ((m.shiftIn -= dt) < 0) { m.shiftIn = rr(2.5, 6.5); m.shiftTo = (m.shiftTo > 0 ? -1 : 1) * rr(0.65, 1); }
    m.shift += (m.shiftTo - m.shift) * (1 - Math.exp(-dt * 2.6));
    // Out of breath after a run, recovering over several seconds.
    m.wind = moving ? Math.min(1, m.wind + dt / 6) : Math.max(0, m.wind - dt / 9);
    m.breath = (m.breath + dt * (1.7 + m.wind * 2.2) * m.rate) % (Math.PI * 200);
    if ((m.heftIn -= dt) < 0) {
      const h = Math.sin(m.clock * 3.7 + m.ph) * 0.5 + 0.5, j = Math.sin(m.clock * 9.1 + m.ph * 1.3);
      m.heftIn = 1.8 + h * 3; m.heftTo = j; m.bodyTo = (h - 0.5) * 0.3;
    }
    const kh = 1 - Math.exp(-dt * 3);
    m.heft += (m.heftTo - m.heft) * kh; m.body += (m.bodyTo - m.body) * kh;
    if ((m.lookIn -= dt) < 0) {
      m.lookIn = alert ? rr(1, 2.5) : rr(1.5, 5);
      m.lookTo = rnd() < 0.35 ? rr(-0.15, 0.15) : rr(-0.9, 0.9);
      m.nodTo = rr(-0.12, 0.18);
    }
    const kl = 1 - Math.exp(-dt * 6);
    m.look += (m.lookTo - m.look) * kl; m.nod += (m.nodTo - m.nod) * kl;

    if (!busy && !alert && !m.hold) {
      if (m.act) {
        m.t += dt;
        if (m.t >= m.dur && !(m.act === 'stroll' && Math.hypot(m.tx - m.x, m.tz - m.z) > 0.02)) {
          if (m.act === 'stroll') m.tyaw = m.endYaw;
          m.act = null; m.wait = rr(0.6, 3) / m.rate;
          if (!m.down && rnd() < 0.35) m.how = pickHold(m.s, m.ss);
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
    if (g) m.tx = m.x, m.tz = m.z;
    else if (proneHeld(m, q, dt)) {
      // A man on the ground gets his feet under him before he sets off.
      m.x -= q.mx; m.z -= q.mz;
      const lag = Math.hypot(m.x - m.homeX, m.z - m.homeZ);
      if (lag > 1.4) { m.x = m.homeX + ((m.x - m.homeX) / lag) * 1.4; m.z = m.homeZ + ((m.z - m.homeZ) / lag) * 1.4; }
      m.sp = 0;
    } else if (busy && m.low > 0.3) {
      // Find his feet before setting off.
      m.x -= q.mx; m.z -= q.mz;
      const lag = Math.hypot(m.x - m.homeX, m.z - m.homeZ);
      if (lag > 2.5) { m.x = m.homeX + ((m.x - m.homeX) / lag) * 2.5; m.z = m.homeZ + ((m.z - m.homeZ) / lag) * 2.5; }
    } else if (d > 0.01 && m.low <= 0.3) {
      let top = busy ? 5 : alert ? 1.8 : 0.7 * Math.min(1.1, m.rate);
      if (busy && m.fight && m.fight.gnd && m.fight.gnd.lag) top = m.fight.gnd.u > 0 ? 1.5 : 3;
      if (!urgent && d > 0.25) { goal = faceTo(m, m.tx, m.tz); if (Math.abs(wrap(goal - m.yaw)) > 0.8) top = 0; }
      m.sp = toward(m.sp, Math.min(top, d * 2.5 + 0.15), dt * (urgent ? 12 : 2.5));
      const st = Math.min(d, m.sp * dt);
      m.x += (dx / d) * st; m.z += (dz / d) * st;
    } else {
      m.sp = 0;
      if (d <= 0.01) { m.x = m.tx; m.z = m.tz; if (m.fight && m.fight.gnd) m.fight.gnd.lag = false; }
    }
    if (struckBy) { m.tyaw = m.yaw; m.spin = 0; } // thrown where the blast sends him
    else if (m.fight && m.fight.gnd && m.fight.gnd.u > 0.12 && !(g && g.go)) m.spin = 0; // no pivoting on his belly
    else if (busy && m.low <= 0.3 && dt > 0) {
      comeRound(m, goal, g, moving, q.pre ? Math.max(0, dt - q.pre) : dt);
    } else if (urgent && dt > 0 && D.FPAbout && D.FPAbout.turn(m, goal, g, moving, dt)) {
      // Alert, or getting up.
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
      m.sway = (m.sway || 0) + ((m.feet[1].lift - m.feet[0].lift) * ease(m.sp / 0.5) - (m.sway || 0)) * (1 - Math.exp(-dt * 12));
    } else { m.planted = false; m.sway = (m.sway || 0) * Math.exp(-dt * 12); }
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
      if (m.dodge) m.dodge.yaw = wrap(m.dodge.yaw - a);
      if (m.cover) keep(m.cover, 'ax', 'az');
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

  // ---------- men seen from afar ----------
  // Out of reach of the full behavior each man still keeps his place on the ground
  // and turns where he stands. The first man remembers the squad's heading in afar.

  function afarOf(ss, root) {
    const lead = ss[0];
    if (lead.afar) return lead.afar;
    const A = (lead.afar = { yaw: root.rotation.y, muzzle: root.getObjectByName('muzzle') || null, mzx: 0, mzz: 0, paced: false });
    for (const s of ss) {
      const m = s.idle, p = s.holder.position;
      s.berth = m ? { x: m.slotX, z: m.slotZ, yaw: m.homeYaw, hx: m.homeX, hz: m.homeZ } : { x: p.x, z: p.z, yaw: s.holder.rotation.y, hx: p.x, hz: p.z };
    }
    if (A.muzzle) {
      const q = lead.squadIdle;
      if (q && q.muzzle) (A.mzx = q.mzx), (A.mzz = q.mzz);
      else (A.mzx = A.muzzle.position.x - lead.berth.x), (A.mzz = A.muzzle.position.z - lead.berth.z);
    }
    return A;
  }

  /** Carry distant men against a turn of their root, and on toward their own heading and place. */
  function holdAfar(ss, root, dt) {
    const A = afarOf(ss, root), a = wrap(root.rotation.y - A.yaw);
    if (A.rocks && dt > 0) paceAfar(A, root, dt);
    A.yaw = root.rotation.y;
    const c = a ? Math.cos(a) : 1, sn = a ? Math.sin(a) : 0;
    let moved = !!a;
    for (let i = 0; i < ss.length; i++) {
      const h = ss[i].holder, p = h.position, b = ss[i].berth;
      if (a) {
        const X = p.x, Z = p.z, hx = b.hx, hz = b.hz;
        p.x = X * c - Z * sn; p.z = X * sn + Z * c;
        b.hx = hx * c - hz * sn; b.hz = hx * sn + hz * c;
        h.rotation.y = wrap(h.rotation.y - a);
      }
      if (dt <= 0) continue;
      const dy = wrap(b.yaw - h.rotation.y);
      if (Math.abs(dy) > 1e-3) {
        const lim = Math.min(i ? 6.5 : 8, Math.abs(dy) * 9 + 0.6) * dt;
        h.rotation.y = wrap(h.rotation.y + clamp(dy, -lim, lim));
      }
      if (A.rocks && i === 0 && skirtAfar(A, b, p, root, dt)) { moved = true; continue; }
      // Left aside by a hull or a stroll, he walks back to his place.
      const ex = b.hx - p.x, ez = b.hz - p.z, e = Math.hypot(ex, ez);
      if (e > 1e-3) { const k = Math.min(1, (Math.min(3, e * 2 + 0.2) * dt) / e); p.x += ex * k; p.z += ez * k; moved = true; }
    }
    if (moved && ss[0].at) ss[0].at.x = null;
    if (A.muzzle) { A.muzzle.position.x = ss[0].holder.position.x + A.mzx; A.muzzle.position.z = ss[0].holder.position.z + A.mzz; }
  }

  /** Distant men keep clear of stones too. True while he is off his place. */
  function skirtAfar(A, b, p, root, dt) {
    const c = Math.cos(A.yaw), sn = Math.sin(A.yaw), X = root.position.x, Z = root.position.z;
    const hx = X + b.hx * c + b.hz * sn, hz = Z - b.hx * sn + b.hz * c;
    const L = D.FPDetour.about(A.rocks, A.near || (A.near = {}), hx, hz, 8);
    const ex = p.x - b.hx, ez = p.z - b.hz, fresh = !A.walked;
    A.walked = true;
    if (!L.length && Math.abs(ex) + Math.abs(ez) < 1e-3) { A.took = false; if (b.w) D.FPDetour.reset(b.w); return false; }
    const W = b.w || (b.w = D.FPDetour.walker(1));
    if (A.took) { D.FPDetour.reset(W); W.ox = ex * c + ez * sn; W.oz = -ex * sn + ez * c; A.took = false; }
    D.FPDetour.step(A.rocks, W, L, hx, hz, A.vx, A.vz, dt, fresh, rockMates, 0);
    if (!W.ox && !W.oz && Math.abs(ex) + Math.abs(ez) < 1e-3) return false;
    p.x = b.hx + W.ox * c - W.oz * sn; p.z = b.hz + W.ox * sn + W.oz * c;
    return true;
  }
  /** Follow how fast a distant squad travels. */
  function paceAfar(A, root, dt) {
    if (A.px !== undefined && dt > 0) {
      const k = 1 - Math.exp(-dt * 8);
      let vx = (root.position.x - A.px) / dt, vz = (root.position.z - A.pz) / dt;
      if (Math.hypot(vx, vz) > 30) vx = vz = 0;
      A.vx += (vx - A.vx) * k; A.vz += (vz - A.vz) * k;
    }
    A.px = root.position.x; A.pz = root.position.z;
  }

  /** Hand a squad between the near and the far way of holding its ground, without moving a man. */
  function leaveNear(ss, q, root) {
    const swing = wrap(root.rotation.y - q.yaw);
    if (swing) (holdGround(ss, q, swing), (q.yaw = root.rotation.y));
    afarOf(ss, root).yaw = root.rotation.y;
    Object.assign(ss[0].afar, { took: true, walked: true, px: undefined, vx: q.vx || 0, vz: q.vz || 0 });
    for (const s of ss) {
      const m = s.idle, x = m.x, z = m.z, yaw = m.yaw;
      restore(m); calm(m); home(m); m.down = false; m.calm = 0; m.spin = 0;
      s.berth.hx = m.homeX; s.berth.hz = m.homeZ;
      s.holder.position.x = x; s.holder.position.z = z; s.holder.rotation.y = yaw;
    }
  }
  function comeNear(ss, q, root) {
    const A = ss[0].afar;
    if (!A) return;
    holdAfar(ss, root, 0);
    for (const s of ss) {
      const m = s.idle, b = s.berth, h = s.holder;
      m.slotX = b.x; m.slotZ = b.z; m.homeYaw = b.yaw; m.homeX = b.hx; m.homeZ = b.hz;
      m.x = m.tx = h.position.x; m.z = m.tz = h.position.z; m.yaw = h.rotation.y; m.tyaw = b.yaw; m.spin = 0;
    }
    if (A.muzzle) (q.muzzle = A.muzzle), (q.mzx = A.mzx), (q.mzz = A.mzz);
  }

  /** Head and shoulders lead the body into a turn. Laid over the clip. */
  function leadTurn(m, dt, q) {
    let want = q.busy && m.low <= 0 ? clamp(wrap(m.tyaw - m.yaw) * 0.7, -0.8, 0.8) : 0;
    if (want && D.FPAbout) want = D.FPAbout.lead(m, want);
    m.lead += (want - m.lead) * (1 - Math.exp(-dt * 12));
    if (Math.abs(m.lead) < 0.003 && want === 0) { m.lead = 0; return; }
    if (m.w >= 1 || (m.fight && m.fight.w > 0 && m.fight.k >= 1)) return;
    if (!m.posed) {
      for (let i = 0; i < NB; i++) m.saved[i].copy(m.bones[i].quaternion);
      m.savedHip.copy(m.bones[0].position);
      m.posed = true;
    }
    const k = m.lead * (1 - ease(m.w)) * (m.fight && m.fight.w > 0 ? 1 - m.fight.k : 1);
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

  // ---------- recoil, hits and blasts ----------

  // Each channel is a critically damped spring knocked off rest by an impulse,
  // seen through a second spring so that motion starts from rest. OMEGA sets
  // the pace: the peak comes about 2.15/w seconds after the knock.
  const KICK = 0, ROCK = 1, JOLTX = 2, JOLTZ = 3, TWIST = 4, HUNCH = 5, DUCK = 6, SHY = 7;
  const OMEGA = [34, 17, 15, 15, 13, 8, 7, 7];
  const LIMIT = [1.8, 1.8, 0.32, 0.32, 0.4, 1.3, 1.15, 1.2];
  const NR = OMEGA.length;
  const BLAST_R = 16; // metres

  function knock(r, i, amp) {
    // Soft cap, so that a burst of fire does not fold a man in half.
    const w = OMEGA[i], g = w * Math.E * 1.25;
    const now = Math.max(Math.abs(r.x[i]), Math.abs(r.p[i]) * 1.25 + Math.abs(r.v[i]) / g);
    const room = clamp(1 - now / LIMIT[i], 0.1, 1);
    r.v[i] += amp * room * g;
    r.on = true;
  }

  function settleSprings(r, dt) {
    let live = false;
    // Short substeps keep the follower true when distant men update slowly.
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    for (let i = 0; i < NR; i++) {
      let p = r.p[i], v = r.v[i], x = r.x[i], u = r.u[i];
      if (p === 0 && v === 0 && x === 0 && u === 0) continue;
      const w = OMEGA[i], w2 = w * 2, e = Math.exp(-w * h), e2 = e * e;
      for (let k = 0; k < n; k++) {
        let c = (v + w * p) * h;
        p = (p + c) * e; v = (v - w * c) * e;
        const o = x - p;
        c = (u + w2 * o) * h;
        x = p + (o + c) * e2; u = (u - w2 * c) * e2;
      }
      if (Math.abs(p) < 0.0015 && Math.abs(v) < 0.0015 * w && Math.abs(x) < 0.0015) p = v = x = u = 0;
      else live = true;
      r.p[i] = p; r.v[i] = v; r.x[i] = x; r.u[i] = u;
    }
    r.on = live;
  }

  function reactor(m) {
    const A = () => new Float64Array(NR);
    return m.react || (m.react = { p: A(), v: A(), x: A(), u: A(), on: false, wait: [], stand: m.ss[0].squadIdle.moving ? 0 : 1 });
  }
  function calm(m) {
    const r = m.react;
    if (r) { r.p.fill(0); r.v.fill(0); r.x.fill(0); r.u.fill(0); r.on = false; r.wait.length = 0; }
  }

  /** World direction into the asset space of man m. */
  function toAsset(m, root, X, Z, out) {
    const a = root.rotation.y + m.yaw, c = Math.cos(a), s = Math.sin(a);
    out.x = -(X * c - Z * s); out.z = -(X * s + Z * c);
    return out;
  }

  function recoil(m, k) {
    const r = reactor(m), amp = k * (m.s.heavy ? 1.6 : 1) * rr(0.85, 1.15);
    knock(r, KICK, amp);
    knock(r, ROCK, amp);
    loosed(m);
  }

  /** Struck by a round travelling along (dx, dz) in asset space. */
  function struck(m, dx, dz, k) {
    const r = reactor(m), side = rnd() < 0.5 ? -1 : 1;
    // The blow throws the shoulders along its line and wrenches them round;
    // then he folds over the wound and gives at the knees.
    knock(r, JOLTX, dx * 0.22 * k + side * 0.04 * k);
    knock(r, JOLTZ, dz * 0.24 * k);
    knock(r, TWIST, side * 0.26 * k);
    knock(r, HUNCH, 0.9 * k);
  }

  /** A shell bursts; (dx, dz) points away from it in asset space. */
  function cower(m, dx, dz, k) {
    if (m.shock && m.shock.on) k *= 0.35; // his whole body is answering already
    const r = reactor(m);
    knock(r, DUCK, k);
    knock(r, JOLTX, dx * 0.12 * k);
    knock(r, JOLTZ, dz * 0.12 * k);
    // Turn the face away from the burst.
    knock(r, SHY, (Math.abs(dx) > 0.2 ? Math.sign(dx) : rnd() < 0.5 ? -1 : 1) * k);
  }

  function later(m, t, fn) {
    if (t <= 0) fn(); else reactor(m).wait.push({ t, fn });
  }

  const battle = { seen: new WeakSet(), log: [], seq: 0, n: -1, tail: null, by: null, game: null, d: { x: 0, z: 0 } };

  /** Gather fresh shots and bursts once, however many squads ask. */
  function listen(game, q) {
    const F = game.fx;
    if (battle.game !== game) { battle.game = game; battle.log.length = 0; battle.n = -1; }
    if (!F) return;
    const tail = F[F.length - 1];
    if (F.length === battle.n && tail === battle.tail && battle.by !== q) return;
    battle.n = F.length; battle.tail = tail; battle.by = q;
    const now = performance.now(), L = battle.log;
    while (L.length && (now - L[0].at > 600 || L.length > 64)) L.shift();
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      if (battle.seen.has(f)) continue;
      battle.seen.add(f);
      if (f.type === 'tracer') {
        const dx = f.x1 - f.x0, dz = f.y1 - f.y0, l = Math.hypot(dx, dz) || 1;
        L.push({ seq: ++battle.seq, at: now, x: f.x1 * 10, z: f.y1 * 10, dx: dx / l, dz: dz / l, blast: f.wk === 'rocket' ? 0.5 : 0, len: l * 10, src: f.src, owner: f.owner, gun: proneOn() && f.wk === 'bullet' && mounted(game, f.src) });
      } else if (f.type === 'explode') {
        if ((f.impact && f.wk !== 'shell') || f.kill === 'infantry' || f.color === '#c2a05a') continue;
        const p = f.kill === 'building' ? 1.8 : f.kill === 'vehicle' ? 1.4 : f.heavy ? 1.3 : 1;
        L.push({ seq: ++battle.seq, at: now, x: f.x * 10, z: f.y * 10, dx: 0, dz: 0, blast: p });
      }
    }
  }

  function feel(ss, q, u, game, root, hurt, dt) {
    q.clock = (q.clock || 0) + dt;
    listen(game, q);
    const cd = (u.weapon && u.weapon.cooldownLeft) || 0;
    const fresh = q.cd === undefined;
    const fired = !fresh && cd > q.cd + 0.05;
    q.cd = cd;
    if (fresh) { q.seq = battle.seq; q.hits = 0; q.shotAt = -1e9; }
    if (fired) q.shotAt = q.clock;
    const X = root.position.x, Z = root.position.z, L = battle.log, d = battle.d;

    if (fired && !(D.FPTrigger && D.FPTrigger.fired(ss, q, u, game, root, TRIGGER))) {
      ss.forEach((s, i) => {
        if (!s.holder.visible) return;
        // The flash is at the first man's muzzle; his mate looses a round just after.
        later(s.idle, i ? rr(0.3, 0.7) : 0, () => recoil(s.idle, i ? 0.8 : 1));
      });
    }

    if (hurt > 0) {
      let dx = 0, dz = 0, burst = false;
      for (let i = L.length - 1; i >= 0; i--) {
        const e = L[i];
        if (Math.abs(e.x - X) > 12 || Math.abs(e.z - Z) > 12) continue;
        if (e.dx || e.dz) { dx = e.dx; dz = e.dz; break; }
        burst = true;
        const ox = X - e.x, oz = Z - e.z, l = Math.hypot(ox, oz);
        if (l > 1.5) { dx = ox / l; dz = oz / l; }
        break;
      }
      if (!dx && !dz) {
        // No line of fire known: take it from the front.
        const a = root.rotation.y; dx = Math.sin(a); dz = Math.cos(a);
      }
      const who = ss.length > 1 && ss[1].holder.visible ? q.hits++ % ss.length : 0;
      const k = clamp(0.75 + hurt / 20, 0.85, 1.25) * (burst ? 1.1 : 1);
      const flinch = (late) => ss.forEach((s, i) => {
        if (!s.holder.visible || (late && s.idle.gone)) return;
        toAsset(s.idle, root, dx, dz, d);
        const ax = d.x, az = d.z;
        if (i === who) struck(s.idle, ax, az, k);
        else later(s.idle, rr(0.08, 0.16), () => cower(s.idle, ax, az, 0.35));
      });
      if (burst || !D.FPRhythm || !D.FPRhythm.on || !D.FPRhythm.flinch(u, game, () => flinch(true))) flinch(false);
    }

    if (q.seq !== battle.seq) {
      for (let i = 0; i < L.length; i++) {
        const e = L[i];
        if (e.seq <= q.seq || !e.blast) continue;
        const R = BLAST_R * e.blast, ox = X - e.x, oz = Z - e.z;
        if (Math.abs(ox) > R || Math.abs(oz) > R) continue;
        const c = Math.cos(root.rotation.y), sn = Math.sin(root.rotation.y);
        for (const s of ss) {
          if (!s.holder.visible) continue;
          const m = s.idle;
          let ax = X + m.x * c + m.z * sn - e.x, az = Z - m.x * sn + m.z * c - e.z;
          const l = Math.hypot(ax, az);
          if (l > R) continue;
          if (l < 0.3) { ax = sn; az = c; } else { ax /= l; az /= l; }
          toAsset(m, root, ax, az, d);
          const k = clamp(1.25 * (1 - l / R) + 0.15, 0.25, 1) * rr(0.85, 1.1), bx = d.x, bz = d.z;
          later(m, 0.03 + l / 120 + rr(0, 0.08), () => cower(m, bx, bz, k));
        }
      }
      q.seq = battle.seq;
    }
  }

  function keepPose(m) {
    if (m.posed) return;
    for (let i = 0; i < NB; i++) m.saved[i].copy(m.bones[i].quaternion);
    m.savedHip.copy(m.bones[0].position);
    m.posed = true;
  }

  /** Re-bend a limb to reach `target`, keeping the twist and bend plane it had. */
  function rebend(i, target, endQ) {
    const { P, Q } = K, S = P[i], E = P[i + 1], H = P[i + 2];
    const a = K.a.subVectors(E, S), b = K.b.subVectors(H, E);
    const l1 = a.length(), l2 = b.length(), was = S.distanceTo(H);
    const d = K.d.subVectors(target, S);
    const len = clamp(d.length(), 0.1, Math.max(was, (l1 + l2) * 0.995));
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = K.k.copy(a).addScaledVector(d, -a.dot(d));
    if (side.lengthSq() < 1e-8) side.set(0, i >= LEG[0] ? 0 : -1, i >= LEG[0] ? 1 : 0).addScaledVector(d, i >= LEG[0] ? -d.z : d.y);
    side.normalize();
    const E2 = K.c.copy(S).addScaledVector(d, along).addScaledVector(side, h);
    const H2 = K.h.copy(S).addScaledVector(d, len);
    const qa = K.q.setFromUnitVectors(a.normalize(), K.n.subVectors(E2, S).normalize());
    b.applyQuaternion(qa).normalize();
    const qb = K.q2.setFromUnitVectors(b, K.n.subVectors(H2, E2).normalize());
    Q[i].premultiply(qa);
    Q[i + 1].premultiply(qa).premultiply(qb);
    Q[i + 2].copy(endQ);
  }

  /** Rotation that tips the upright toward (x, z) by their length in radians, then turns. */
  function tip(out, x, z, yaw) {
    const ang = Math.hypot(x, z);
    if (ang > 1e-6) out.setFromAxisAngle(K.n.set(z / ang, 0, -x / ang), ang); else out.identity();
    if (yaw) out.premultiply(K.q.setFromAxisAngle(K.n.set(0, 1, 0), yaw));
    return out;
  }

  function react(m, dt, q) {
    const r = m.react;
    if (!r) return;
    for (let i = r.wait.length - 1; i >= 0; i--) {
      const w = r.wait[i];
      if ((w.t -= dt) <= 0) { r.wait.splice(i, 1); w.fn(); }
    }
    r.stand = toward(r.stand, (m.dodge && m.dodge.on ? m.dodge.go : q.moving) ? 0 : 1, dt * 4);
    if (!r.on) return;
    settleSprings(r, dt);
    if (!r.on) return;
    keepPose(m);
    if (!K.foot) { K.foot = [new T.Vector3(), new T.Vector3()]; K.footQ = [new T.Quaternion(), new T.Quaternion()]; K.rq = [0, 1, 2, 3].map(() => new T.Quaternion()); K.rv = [0, 1, 2, 3, 4, 5].map(() => new T.Vector3()); }
    const { P, Q } = K, B = m.bones, x = r.x;
    const [R1, R2, R3, R4] = K.rq, [piv, dir, upv, shift, t0, t1] = K.rv;

    // The pose as it stands, in asset space.
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 1; i < NB; i++) { place(i); Q[i].multiplyQuaternions(Q[PARENT[i]], B[i].quaternion); }
    for (let f = 0; f < 2; f++) { K.foot[f].copy(P[LEG[f] + 2]); K.footQ[f].copy(Q[LEG[f] + 2]); }

    // A man sitting or running gives less.
    const F = m.fight, knelt = F && F.w > 0 ? F.k : 0;
    // Lying down, the ground takes most of the blow.
    const flatK = knelt && F.gnd ? ramp(F.gnd.u, 0.2, 0.8) * knelt : 0;
    const g = (1 - 0.6 * ease(m.low) * ease(m.w)) * (1 - 0.75 * flatK);
    const st = ease(r.stand) * g * (1 - ease(m.low)) * (1 - (knelt ? knelt * Math.min(0.85, F.down * 0.8) : 0)) * (1 - flatK);
    const kick = x[KICK] * (1 - 0.3 * flatK), rock = x[ROCK] * (1 - 0.6 * flatK), hunch = x[HUNCH] * g, duck = x[DUCK] * g, shy = x[SHY] * g;
    const jx = x[JOLTX] * g, jz = x[JOLTZ] * g, tw = x[TWIST] * g;
    const upper = lerp(0.6, 1, r.stand) * (1 - 0.5 * flatK);

    // Weight shifts over planted feet.
    const mvx = jx * 0.22 * st, mvz = (jz * 0.22 - rock * 0.025 - hunch * 0.03) * st;
    const drop = (hunch * 0.09 + duck * 0.26 + rock * 0.012 + Math.hypot(jx, jz) * 0.08) * st;
    P[0].x += mvx; P[0].y -= drop; P[0].z += mvz;

    const lx = jx * upper, lz = (jz - rock * 0.08 + hunch * 0.3 + duck * 0.38) * upper;
    const yaw = (tw - rock * 0.13 + shy * 0.18) * upper;
    tip(R1, lx * 0.45, lz * 0.45, yaw * 0.4);
    tip(R2, lx * 0.55, lz * 0.55, yaw * 0.6);
    place(SPINE); Q[SPINE].premultiply(R1);
    place(CHEST); Q[CHEST].premultiply(R1).premultiply(R2);
    tip(R3, 0, -kick * 0.1 + hunch * 0.22 + duck * 0.3 - jz * 0.5, shy * 0.6 - tw * 0.4);
    place(NECK); Q[NECK].premultiply(R1).premultiply(R2).premultiply(K.q.identity().slerp(R3, 0.5));
    place(HEAD); Q[HEAD].premultiply(R1).premultiply(R2).premultiply(R3);

    // Arms ride with the chest; the rifle then moves as one piece in both hands.
    for (let i = ARM[0]; i < LEG[0]; i++) { place(i); Q[i].premultiply(R1).premultiply(R2); }
    const ri = ARM[1] + 2, li = ARM[0] + 2;
    R4.multiplyQuaternions(Q[ri], m.s.rifle.quaternion);
    dir.set(0, 0, 1).applyQuaternion(R4); upv.set(0, 1, 0).applyQuaternion(R4);
    piv.copy(m.s.rifle.position).applyQuaternion(Q[ri]).add(P[ri]);
    // How firmly the left hand holds the fore-end.
    const along = t0.subVectors(P[li], piv).dot(dir);
    const off = t0.addScaledVector(dir, -along).length();
    const held = ease((0.24 - off) / 0.1);
    piv.addScaledVector(dir, -0.28);
    // Muzzle climbs about the butt; a folded body keeps some of its aim.
    const climb = (kick * 0.13 + hunch * 0.22 + duck * 0.2 - rock * 0.03) * held;
    const slew = (tw * 0.4 + kick * 0.02) * held;
    K.n.crossVectors(dir, upv).normalize();
    R3.setFromAxisAngle(K.n, climb).premultiply(K.q.setFromAxisAngle(K.b.set(0, 1, 0), slew));
    shift.copy(dir).multiplyScalar(-kick * 0.065 * held);
    shift.y -= (hunch * 0.05 + duck * 0.04) * held;
    t1.subVectors(P[ri], piv).applyQuaternion(R3).add(piv).add(shift);
    t0.subVectors(P[li], piv).applyQuaternion(R3).add(piv).add(shift);
    if (held > 0) {
      rebend(ARM[1], t1, R4.copy(Q[ri]).premultiply(R3));
      rebend(ARM[0], t0, R4.copy(Q[li]).premultiply(R3));
    }

    const legs = drop > 1e-5 || mvx || mvz;
    if (legs) for (let f = 0; f < 2; f++) {
      const i = LEG[f];
      place(i); place(i + 1); place(i + 2);
      rebend(i, K.foot[f], K.footQ[f]);
    }

    B[0].position.copy(P[0]);
    for (let i = 1; i < (legs ? NB : LEG[0]); i++) B[i].quaternion.copy(Q[PARENT[i]]).invert().multiply(Q[i]);
  }

  /** Bend a leg toward `target`. The reach eases off near full stretch and the knee keeps forward, so it never snaps. */
  function stride(i, target, endQ) {
    const { P, Q } = K, S = P[i], E = P[i + 1], H = P[i + 2];
    const a = K.a.subVectors(E, S), b = K.b.subVectors(H, E);
    const l1 = a.length(), l2 = b.length(), full = l1 + l2, was = S.distanceTo(H);
    const d = K.d.subVectors(target, S);
    let len = Math.max(0.1, d.length());
    d.normalize();
    if (len > was) {
      const room = Math.max(1e-4, full * 0.998 - was);
      len = was + room * (1 - Math.exp(-(len - was) / room));
    }
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    // The clip's own bend, steadied by a forward bias when the leg is nearly straight.
    const side = K.k.copy(a).addScaledVector(d, -a.dot(d));
    side.z += 0.02; side.addScaledVector(d, -side.dot(d));
    side.normalize();
    const E2 = K.c.copy(S).addScaledVector(d, along).addScaledVector(side, h);
    const H2 = K.h.copy(S).addScaledVector(d, len);
    const qa = K.q.setFromUnitVectors(a.normalize(), K.n.subVectors(E2, S).normalize());
    b.applyQuaternion(qa).normalize();
    const qb = K.q2.setFromUnitVectors(b, K.n.subVectors(H2, E2).normalize());
    Q[i].premultiply(qa);
    Q[i + 1].premultiply(qa).premultiply(qb);
    Q[i + 2].copy(endQ);
  }

  /** Set each foot of a clip onto the ground beneath it. The body stays upright. */
  function footing(m, dt, moving) {
    if (G0.w <= 0 || m.w >= 1 || (m.fight && m.fight.w > 0 && m.fight.k >= 1)) { m.sink = undefined; return; }
    const { P, Q } = K, B = m.bones;
    if (!K.sole) { K.sole = [new T.Vector3(), new T.Vector3()]; K.soleQ = [new T.Quaternion(), new T.Quaternion()]; }
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    let want = 0, most = 0;
    for (let f = 0; f < 2; f++) {
      const i = LEG[f], L = K.limbs[i];
      for (let j = i; j < i + 3; j++) { place(j); Q[j].multiplyQuaternions(Q[PARENT[j]], B[j].quaternion); }
      const t = K.sole[f].copy(P[i + 2]);
      const u = clamp(relief(t.x, t.z), -0.25, 0.25) * G0.w;
      // How firmly this foot bears weight in the clip.
      const down = ease((0.3 - t.y) / 0.16);
      K.soleQ[f].copy(Q[i + 2]);
      if (down > 0) K.soleQ[f].premultiply(lie(K.q, t.x, t.z, down * G0.w * (moving ? 0.6 : 1)));
      // A foot swung high needs less of the correction.
      t.y += u * lerp(0.6, 1, down);
      most = Math.max(most, Math.abs(u));
      if (u < 0 && !moving) {
        const dx = t.x - P[i].x, dz = t.z - P[i].z;
        const r = Math.max(P[i].distanceTo(P[i + 2]), (L.l1 + L.l2) * 0.985);
        const top = t.y + Math.sqrt(Math.max(0.01, r * r - dx * dx - dz * dz));
        want = Math.max(want, Math.min(-u, P[i].y - top) * down);
      }
    }
    // In stride the hips ride evenly, low enough for the lower end of the step.
    if (moving) want = Math.max(0, -Math.min(relief(0, 0.3), relief(0, -0.3))) * 0.8 * G0.w;
    want = Math.min(want, 0.15);
    if (m.sink === undefined) m.sink = want;
    else m.sink += (want - m.sink) * (1 - Math.exp(-dt * (moving ? 5 : 10)));
    if (most < 0.0005 && m.sink < 0.0005) return;
    keepPose(m);
    P[0].y -= m.sink;
    B[0].position.y = P[0].y;
    for (let f = 0; f < 2; f++) {
      const i = LEG[f];
      place(i); place(i + 1); place(i + 2);
      stride(i, K.sole[f], K.soleQ[f]);
      for (let j = i; j < i + 3; j++) B[j].quaternion.copy(Q[PARENT[j]]).invert().multiply(Q[j]);
    }
  }

  // ---------- life above the waist on the move ----------

  // Ways of carrying the rifle on the move. Grip is from the chest joint, in a frame
  // that turns with the shoulders but stays mostly upright. `pump` is how far the
  // arms work with each stride.
  const CARRIES = [
    // Port arms: high and diagonal across the chest.
    { grip: [-0.12, -0.1, 0.28], dir: [0.68, 0.58, 0.45], up: [-0.4, 0.7, -0.5], pump: 1, lean: 0.02 },
    // Low and forward, muzzle a little down.
    { grip: [-0.14, -0.15, 0.23], dir: [0.72, 0.06, 0.69], up: [-0.3, 1, 0], pump: 1.1, lean: -0.05 },
    // Tucked in at the right hip, barrel out ahead.
    { grip: [-0.17, -0.14, 0.17], dir: [0.5, 0.3, 0.81], up: [-0.2, 1, 0], pump: 0.9, lean: 0.06 },
    // Ready, with fighting near: held closer to the aim and steadier.
    { grip: [-0.12, -0.05, 0.27], dir: [0.48, 0.14, 0.87], up: [-0.2, 1, 0], pump: 0.6, lean: 0.04 },
  ];
  const TAU = Math.PI * 2;

  function strider(m) {
    return m.gait || (m.gait = { w: 0, ph: 0, run: 1, v: 0, surge: 0, bank: 0, glance: 0, off: 0, raw: 0, act: null, c: new Float32Array(13), fresh: true });
  }

  /** Lay a living upper body over the walk or run clip. Hips and legs are left exactly as the clip has them. */
  function strideLife(m, dt, runs, q, aiming, dist) {
    const s = m.s, cur = s.cur, act = s.actions && s.actions[cur];
    const clipRun = cur === 'rifle-run', clipWalk = cur === 'rifle-walk';
    const on = runs && (clipRun || clipWalk) && !!act;
    if (!on && (!m.gait || m.gait.w <= 0)) return;
    const G = strider(m), S = m.style;
    const firing = q.clock - q.shotAt < 2.5;
    const hot = aiming || firing || q.alert > 0;
    // A man walking with his sights up, or firing on the move, keeps the clip's aim.
    let want = on && !(firing || (clipWalk && hot)) ? 1 : 0;
    want *= 1 - ease((dist - 44) / 14);
    if (G.w <= 0) { if (want <= 0) return; G.fresh = true; G.v = s.mps || 0; G.surge = G.bank = G.glance = G.off = 0; G.act = null; }
    G.w = toward(G.w, want, dt / (want > G.w ? 0.5 : firing || aiming ? 0.25 : 0.5));
    if (G.w <= 0) return;

    // Keep step with the clip; both clips have the left foot furthest ahead near phase 0.
    if (on) {
      const p = act.time / (act.getClip().duration || 1);
      // A clip starting over at a new phase is caught up with, not jumped to.
      if (G.act && (G.act !== act || Math.abs(wrap((p - G.raw) * TAU)) > 1.2)) G.off = wrap((G.ph - p) * TAU) / TAU;
      G.act = act; G.raw = p;
      G.off *= Math.exp(-dt * 4);
      G.ph = p + G.off; G.ph -= Math.floor(G.ph);
      G.run = G.fresh ? (clipRun ? 1 : 0) : toward(G.run, clipRun ? 1 : 0, dt / 0.3);
    }
    const run = ease(G.run), k = ease(G.w) * (1 - ease(m.w));
    if (k <= 0.001) return;

    // Ease from one carry to the next.
    const C0 = CARRIES[hot ? 3 : S.gait];
    const c = G.c, kc = G.fresh ? 1 : 1 - Math.exp(-dt * 5);
    for (let i = 0; i < 3; i++) {
      c[i] += (C0.grip[i] - c[i]) * kc; c[3 + i] += (C0.dir[i] - c[3 + i]) * kc; c[6 + i] += (C0.up[i] - c[6 + i]) * kc;
    }
    c[10] += (C0.pump - c[10]) * kc; c[11] += (C0.lean - c[11]) * kc;
    G.fresh = false;

    // Lean into a burst of speed, sit back when slowing, bank into a turn.
    const v = on ? s.mps || 0 : 0;
    if (dt > 0) {
      G.v += (v - G.v) * (1 - Math.exp(-dt * 3));
      G.surge += (clamp((v - G.v) * 0.03, -0.12, 0.12) - G.surge) * (1 - Math.exp(-dt * 6));
      G.bank += (clamp(m.spin * 0.025 * run, -0.14, 0.14) - G.bank) * (1 - Math.exp(-dt * 7));
    }

    keepPose(m);
    if (!K.gq) { K.gq = [0, 1, 2, 3, 4, 5].map(() => new T.Quaternion()); K.gv = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new T.Vector3()); }
    const { P, Q } = K, B = m.bones;
    const [R1, R2, R3, F, GQ, LQ] = K.gq, [grip, dir, upv, wrist, tgt, pole, was, cup] = K.gv;
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 1; i < LEG[0]; i++) { place(i); Q[i].multiplyQuaternions(Q[PARENT[i]], B[i].quaternion); }

    // swing > 0 with the left leg ahead. load peaks just after each footfall.
    const th = G.ph * TAU, amp = lerp(0.45, 1, run) * S.pump * (1 + 0.6 * (m.rush || 0));
    const swing = Math.cos(th + 0.3), lag = Math.cos(th - 0.25);
    const load = Math.cos(2 * (th - 0.2 * TAU)), late = Math.cos(2 * (th - 0.2 * TAU) - 0.9);
    const bear = Math.cos(th - 0.2 * TAU); // > 0 over the left foot

    const yaw = swing * 0.04 * amp;
    const lean = (S.lean + c[11]) * lerp(0.5, 1, run) + G.surge + load * 0.03 * amp;
    const side = bear * 0.03 * amp + G.bank;
    tip(R1, side * 0.5 * k, lean * 0.5 * k, yaw * 0.4 * k);
    tip(R2, side * 0.5 * k, lean * 0.5 * k, yaw * 0.6 * k);
    Q[SPINE].premultiply(R1);
    place(CHEST); Q[CHEST].premultiply(R1).premultiply(R2);
    // The head holds its course, and glances aside now and then when all is quiet.
    G.glance += ((hot ? 0 : m.look * 0.6) - G.glance) * (1 - Math.exp(-dt * 5));
    tip(R3, -side * 0.6 * k, (-lean * 0.65 + load * 0.02 * amp) * k, (-yaw * 0.85 + G.glance) * k);
    place(NECK); Q[NECK].premultiply(R1).premultiply(R2).premultiply(K.q.identity().slerp(R3, 0.5));
    place(HEAD); Q[HEAD].premultiply(R1).premultiply(R2).premultiply(R3);

    // Frame for the carry: part of the shoulders' turn and lean, so the rifle rides with them but lags.
    const fw = K.a.set(0, 0, 1).applyQuaternion(Q[CHEST]);
    rot(F, Math.atan2(fw.x, fw.z) * 0.6, Math.asin(clamp(-fw.y, -1, 1)) * 0.4, 0);

    // Both hands drive the rifle across and up with each stride, a beat behind the legs.
    const pump = c[10] * amp * (s.heavy ? 0.6 : 1);
    grip.set(c[0] + lag * 0.025 * pump, c[1] - late * 0.02 * pump - (1 - run) * 0.02, c[2] + lag * 0.025 * pump).applyQuaternion(F).add(P[CHEST]);
    dir.set(c[3] + lag * 0.07 * pump + S.cant, c[4] + (lag * 0.07 - late * 0.05) * pump, c[5]).normalize().applyQuaternion(F);
    upv.set(c[6] + lag * 0.12 * pump, c[7], c[8]).applyQuaternion(F);
    gunFrame(GQ, dir, upv);

    // Arms keep the twist the clip gave them and are carried over to the new hold.
    const ri = ARM[1], li = ARM[0];
    for (let i = li; i < LEG[0]; i++) { place(i); Q[i].premultiply(R1).premultiply(R2); }
    // Where the rifle is held now, and how far the left hand is from its fore-end.
    R3.multiplyQuaternions(Q[ri + 2], s.rifle.quaternion);
    was.copy(s.rifle.position).applyQuaternion(Q[ri + 2]).add(P[ri + 2]);
    pole.set(0, 0, 1).applyQuaternion(R3);
    const along = K.a.subVectors(P[li + 2], was).dot(pole);
    const held = ease((0.4 - K.a.addScaledVector(pole, -along).length()) / 0.15);
    const kk = k * held;
    // The left wrist's place under the fore-end, in the rifle's frame.
    cup.set(0.03, -0.005, 0.27);
    // Draw the rifle in if the fore-end would be beyond the left hand's reach.
    const L = K.limbs[li], most = (L.l1 + L.l2) * 0.97;
    tgt.copy(cup).applyQuaternion(GQ).add(grip).sub(P[li]);
    const over = tgt.length() - most;
    if (over > 0) grip.addScaledVector(tgt.normalize(), -over);
    if (kk < 1) { grip.lerpVectors(was, grip, kk); GQ.copy(LQ.slerpQuaternions(R3, GQ, kk)); dir.set(0, 0, 1).applyQuaternion(GQ); }
    // Turn of the rifle from the clip's hold to this one.
    LQ.copy(R3).invert().premultiply(GQ);
    R3.copy(Q[ri + 2]).premultiply(LQ);
    wrist.copy(s.rifle.position).applyQuaternion(R3).negate().add(grip);
    reachTo(ri, wrist, pole.set(-0.7, -1, -0.3).applyQuaternion(F), kk, R3);
    grip.copy(s.rifle.position).applyQuaternion(Q[ri + 2]).add(P[ri + 2]);

    tgt.copy(cup).applyQuaternion(GQ).add(grip);
    if (kk < 1) tgt.lerpVectors(P[li + 2], tgt, kk);
    LQ.multiply(Q[li + 2]);
    reachTo(li, tgt, pole.set(0.6, -1, -0.2).applyQuaternion(F), kk, LQ);
    // Cup the fore-end from below, fingers reaching across and up around it.
    R3.copy(Q[li + 1]);
    K.a.copy(K.limbs[li].axis).applyQuaternion(R3);
    K.b.set(-0.6, 0.7, 0.3).normalize().applyQuaternion(GQ);
    K.a.lerp(K.b, 0.6).normalize();
    K.b.copy(K.limbs[li].axis).applyQuaternion(R3);
    R3.premultiply(K.q.setFromUnitVectors(K.b, K.a));
    Q[li + 2].slerp(R3, kk);

    for (let i = 1; i < LEG[0]; i++) B[i].quaternion.copy(Q[PARENT[i]]).invert().multiply(Q[i]);
  }

  /** Like rebend, but draws the elbow toward `pole` by k and leaves the joints where they end up. */
  function reachTo(i, target, pole, k, endQ) {
    const { P, Q } = K, S = P[i], E = P[i + 1], H = P[i + 2];
    const a = K.a.subVectors(E, S), b = K.b.subVectors(H, E);
    const l1 = a.length(), l2 = b.length(), was = S.distanceTo(H);
    const d = K.d.subVectors(target, S);
    const len = clamp(d.length(), 0.1, Math.max(was, (l1 + l2) * 0.995));
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = K.k.copy(a).addScaledVector(d, -a.dot(d)).normalize();
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    side.lerp(pole, k).addScaledVector(d, -side.dot(d)).normalize();
    const E2 = K.c.copy(S).addScaledVector(d, along).addScaledVector(side, h);
    const H2 = K.h.copy(S).addScaledVector(d, len);
    const qa = K.q.setFromUnitVectors(a.normalize(), K.n.subVectors(E2, S).normalize());
    b.applyQuaternion(qa).normalize();
    const qb = K.q2.setFromUnitVectors(b, K.n.subVectors(H2, E2).normalize());
    Q[i].premultiply(qa);
    Q[i + 1].premultiply(qa).premultiply(qb);
    Q[i + 2].copy(endQ);
    E.copy(E2); H.copy(H2);
  }

  /** Let a reaction still showing ease out over the start of a fall. */
  function easeOut(m) {
    const s = m.s;
    if (!m.react || !m.react.on || !m.posed || !s.mixer || m.w > 0) return;
    const off = m.bones.map((b, i) => b.quaternion.clone().multiply(m.saved[i].clone().invert()));
    const hip = m.bones[0].position.clone().sub(m.savedHip);
    const step = s.mixer.update;
    let t = 0;
    s.mixer.update = function (dt) {
      restore(m);
      const out = step.call(this, dt);
      t += dt / 0.35;
      if (t >= 1) { delete s.mixer.update; return out; }
      const k = 1 - ease(t);
      keepPose(m);
      for (let i = 1; i < NB; i++) m.bones[i].quaternion.premultiply(K.q.identity().slerp(off[i], k));
      m.bones[0].position.addScaledVector(hip, k);
      return out;
    };
  }

  // ---------- in a fight ----------
  // Each man who halts to fire takes up a stance of his own, unlike his mate's, and
  // works his rifle between shots. Laid over the clip; the legs of a runner are left alone.

  // hip, hipR, chestR, then per foot its place, turn and knee; `down` is how low it sits,
  // `knee` how far he bears on his right knee, `brace` how far the left elbow seeks the left knee.
  const STANCES = {
    // On his feet, bladed, leaning into the shot.
    stand: { hip: [0, 0.875, 0.0], hipR: [-0.6, 0.08, 0], chestR: [-0.72, 0.16, 0],
      f0: [0.1, ANKLE, 0.24], f1: [-0.17, ANKLE, -0.2], r0: [-0.15, 0, 0], r1: [-0.95, 0, 0],
      k0: [-0.05, 0, 1], k1: [-0.75, 0, 0.7], down: 0, knee: 0, brace: 0 },
    // Hunched in a wide half crouch, weight forward.
    crouch: { hip: [0, 0.7, -0.08], hipR: [-0.4, 0.28, 0], chestR: [-0.62, 0.42, 0],
      f0: [0.17, ANKLE, 0.24], f1: [-0.2, ANKLE + 0.02, -0.24], r0: [0.05, 0, 0], r1: [-0.7, 0.18, 0],
      k0: [0.2, 0, 1], k1: [-0.6, 0, 0.8], down: 0.5, knee: 0, brace: 0.2 },
    // Down on the right knee, left elbow over the raised knee.
    kneel: { hip: [0, 0.515, -0.04], hipR: [-0.35, 0.2, 0], chestR: [-0.62, 0.4, 0],
      f0: [0.08, ANKLE, 0.32], f1: [-0.2, 0.19, -0.44], r0: [0, 0, 0], r1: [-0.2, 1.1, 0],
      k0: [-0.1, 0.7, 1], k1: [-0.35, -1, 0.5], down: 1, knee: 1, brace: 1 },
    // Sat back on the right heel, folded low over the rifle.
    heel: { hip: [-0.02, 0.45, -0.18], hipR: [-0.3, 0.32, 0], chestR: [-0.58, 0.58, 0],
      f0: [0.1, ANKLE, 0.28], f1: [-0.14, 0.17, -0.44], r0: [0.1, 0, 0], r1: [-0.1, 1.35, 0],
      k0: [-0.05, 0.9, 1], k1: [-0.35, -0.35, 1], down: 1.2, knee: 1, brace: 1 },
  };
  const STANCE_W = [['kneel', 5], ['crouch', 3], ['stand', 2.6], ['heel', 1.1]];
  const ramp = (u, a, b) => ease((u - a) / (b - a));
  const bell = (u, a, b, c, d) => ramp(u, a, b) * (1 - ramp(u, c, d));

  function fighter(m) {
    if (m.fight) return m.fight;
    const h = (k) => { const v = Math.sin(m.ph * 7.13 + k * 31.7) * 43758.5453; return v - Math.floor(v); };
    const geo = m.s.rifle.geometry;
    let len = m.s.heavy ? 1.17 : 0.8;
    if (!m.s.heavy && geo) { if (!geo.boundingBox) geo.computeBoundingBox(); len = clamp(geo.boundingBox.max.z - 0.26, 0.6, 1.1); }
    return (m.fight = {
      w: 0, on: false, kind: 'stand', from: 'stand', to: 'stand', want: 'stand', mix: 1, wait: 0, stay: 0, rise: 0,
      act: null, next: null, t: 0, dur: 1, cut: 1, since: 9, rounds: 3 + Math.floor(h(1) * 6), last: null, side: 1, glance: 0,
      down: 0, knee: 0, brace: 0, tread: 0, trod: 0, trodWay: 1, len, tip: new T.Vector3(), held: false,
      // His own way of holding any stance.
      lean: (h(2) - 0.5) * 0.12, twist: (h(3) - 0.5) * 0.2, wide: h(4) * 0.05, elbow: h(5), lag: h(6), pace: 0.85 + h(7) * 0.35,
      sway: 0, swayTo: 0, swayIn: h(8) * 2, aimX: 0, aimY: 0, aimTX: 0, aimTY: 0,
      P: new Float32Array(NC),
    });
  }

  function dropFight(m) {
    const F = m.fight;
    if (!F) return;
    F.w = 0; F.on = false; F.act = F.next = null; F.down = F.knee = F.rise = 0; F.held = false;
    const G = F.gnd;
    if (G) { G.u = G.hug = G.hugK = G.lie = G.aim = G.held = 0; G.want = G.keep = G.dive = G.turn = G.fit = false; }
  }

  function mateOf(m) {
    for (const o of m.ss) if (o !== m.s && o.holder.visible && o.idle && o.idle.fight && o.idle.fight.on) return o.idle;
    return null;
  }

  /** A stance unlike his mate's and unlike the one he leaves. The man in front goes low more often. */
  function pickStance(m, F, not) {
    const o = mateOf(m);
    let front = 0;
    for (const s of m.ss) if (s !== m.s && s.holder.visible && s.idle) front = s.idle.z - m.z; // root -z is ahead
    let tot = 0;
    const W = STANCE_W.map(([k, w]) => {
      if (k === not || (o && (o.fight.want === k || (STANCES[k].knee && STANCES[o.fight.want].knee)))) return 0;
      const low = STANCES[k].knee;
      if (front > 0.5) w *= low ? 2.2 : 0.6; else if (front < -0.5) w *= low ? 0.5 : 1.6;
      if (m.s.heavy) w *= low ? 2 : k === 'stand' ? 0.3 : 1;
      tot += w;
      return w;
    });
    let r = rnd() * tot;
    for (let i = 0; i < W.length; i++) if (W[i] > 0 && (r -= W[i]) <= 0) return STANCE_W[i][0];
    return o && o.fight.want === 'stand' ? 'crouch' : 'stand';
  }

  function takeStance(F, kind, now) {
    if (kind === F.to && !now) return;
    if (now) { F.from = F.to = kind; F.mix = 1; return; }
    if (F.mix < 1) return; // finish the one under way
    F.from = F.to; F.to = kind; F.mix = 0;
  }

  /** Whether squad q is in a fight. Men firing without an attack order keep at it between shots. */
  function engaged(q, u, game, aiming, dt) {
    const cd = (u.weapon && u.weapon.cooldownLeft) || 0, k = 1 / clamp(Number(game.speedMult) || 1, 0.25, 4);
    const now = (q.clock || 0) + dt;
    if (q.cd !== undefined && cd > q.cd + 0.05) { q.gap = clamp(cd * k, 0.5, 8); q.fired = now; }
    q.due = cd * k;
    if (aiming) q.fought = now;
    else if (q.fought === undefined) return false;
    const since = now - q.fought;
    return aiming || since < 1.2 || (now - q.fired < q.gap + 0.8 && since < 6);
  }

  /** Man m has just fired. Choose what he does before the next round. */
  function loosed(m) {
    const F = fighter(m);
    if (!F.on) { F.owed = true; return; }
    F.owed = false;
    F.since = 0;
    if (F.act) F.cut = Math.min(F.cut, 0.999);
    const q = m.ss[0].squadIdle;
    const room = (m.i && !(q.trig && q.trig.shooter === m.i && D.FPIdle.hulls) ? (q.gap || 2.4) : q.due) - 0.35 - (m.i ? 0.25 : 0.5);
    F.next = null;
    if (room < 0.7) return;
    const o = mateOf(m), theirs = o && (o.fight.act || o.fight.next);
    let act;
    if (--F.rounds <= 0 && room > 1.25 && theirs !== 'reload') { act = 'reload'; F.rounds = m.s.heavy ? 3 + Math.floor(rnd() * 2) : 5 + Math.floor(rnd() * 3); }
    else {
      const r = rnd();
      act = r < 0.55 ? 'bolt' : r < 0.85 ? 'peer' : 'settle';
      if (act === theirs || (act === F.last && act !== 'bolt')) act = act === 'bolt' ? 'peer' : 'bolt';
      if (act === theirs) act = 'settle';
    }
    F.next = act;
    F.ndur = Math.min(room, act === 'reload' ? 1.9 : act === 'bolt' ? rr(0.95, 1.25) : rr(1.1, 1.5));
    F.aimTX = rr(-0.025, 0.025); F.aimTY = rr(-0.015, 0.012);
    if (m.cover) D.FPCover.fired(m, F, q);
  }

  function stanceBody(P, F, m) {
    const A = STANCES[F.from], B = STANCES[F.to], k = ease(F.mix), r = ease(F.rise);
    const mix = (n, key, up) => {
      const a = A[key], b = B[key], i = C[n];
      // A man getting up or caught in a wide turn comes part way back to his feet.
      const S = STANCES.stand[key];
      for (let j = 0; j < 3; j++) P[i + j] = lerp(lerp(a[j], b[j], k), S[j], r);
      if (up && F.mix < 1) {
        const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
        P[i + 1] += Math.sin(Math.PI * ramp(F.mix, up > 0 ? 0.05 : 0.3, up > 0 ? 0.65 : 0.95)) * Math.min(0.07, d * 0.3);
      }
    };
    mix('hip', 'hip'); mix('hipR', 'hipR'); mix('chestR', 'chestR');
    mix('foot0', 'f0', 1); mix('foot1', 'f1', -1); mix('footR0', 'r0'); mix('footR1', 'r1'); mix('knee0', 'k0'); mix('knee1', 'k1');
    F.down = lerp(lerp(A.down, B.down, k), 0, r);
    F.knee = lerp(lerp(A.knee, B.knee, k), 0, r);
    F.brace = lerp(lerp(A.brace, B.brace, k), 0, r);
    const mid = F.mix < 1 ? Math.sin(Math.PI * F.mix) * Math.min(1, Math.abs(A.down - B.down) * 1.5 + 0.2) : 0;
    add(P, 'chestR', 1, F.lean + mid * 0.18);
    add(P, 'chestR', 0, F.twist);
    add(P, 'hipR', 0, F.twist * 0.6);
    add(P, 'foot0', 0, F.wide); add(P, 'foot1', 0, -F.wide);
    // Turning on the spot, he lifts one foot and then the other.
    const tread = F.tread * (1 - F.knee);
    if (tread > 0.01) {
      const a = Math.sin(F.trod);
      for (let f = 0; f < 2; f++) {
        const up = Math.max(0, f ? -a : a) * tread;
        P[C.foot0 + f * 3 + 1] += up * 0.09;
        P[C.footR0 + f * 3 + 1] += up * 0.2;
        P[C.footR0 + f * 3] += F.trodWay * up * 0.3;
      }
      add(P, 'hip', 0, -a * 0.02 * tread);
    }
  }

  /** Advance one fighting man. `runs` when he is on the move. */
  function fightStep(m, dt, q, runs, dist, fresh) {
    const G0p = m.fight && m.fight.gnd;
    // Caught in the open outside a fight of his own, a man still goes to ground.
    const cover = !!G0p && (G0p.want || G0p.u > 0);
    const hot = (q.fight || cover) && !runs && m.low <= 0.05 && dist < 66;
    if (!hot && (!m.fight || m.fight.w <= 0)) { if (m.fight) m.fight.on = m.fight.owed = false; if (G0p) { G0p.cool -= dt; if (G0p.want && !(G0p.keep && q.fight && (G0p.shuffle += dt) < 1.2)) G0p.want = G0p.keep = false; } return; }
    const F = fighter(m);
    if (hot && !F.on) {
      F.on = true;
      F.want = F.pin || (m.cover && D.FPCover.stance(m)) || pickStance(m, F, null);
      F.stay = rr(6, 13);
      if (F.w <= 0) {
        F.act = F.next = null; F.since = 9; F.rise = 0; F.cut = 1;
        if (fresh || F.pin) { takeStance(F, F.want, true); F.wait = 0; if (fresh) F.w = 1; }
        else { takeStance(F, 'stand', true); F.wait = 0.1 + F.lag * 0.6 + rr(0, 0.4); }
      }
      if (q.fight && proneOn() && !cover && wantsProne(m, F, q)) {
        const G = F.gnd;
        goDown(m, F, 0.35 + F.lag * 0.9 + rr(0, 0.8) + (m.i ? 0.3 : 0), false);
        G.keep = true; F.want = 'crouch'; F.stay = rr(12, 24);
        if (fresh && dist > 30) { takeStance(F, 'crouch', true); G.u = 1; G.wait = 0; fitGround(m, q, G); }
      } else if (F.gnd && F.gnd.pin) { goDown(m, F, 0, false); F.gnd.keep = true; }
    }
    const shel = m.cover ? D.FPCover.stance(m) : null;
    if (m.cover) D.FPCover.step(m, F, q, dt);
    if (F.gnd) {
      proneStep(m, F, dt, q, runs, dist);
      if (F.gnd.u > 0) { F.rise = toward(F.rise, 0, dt / 0.5); F.swing = 0; }
    }
    const lying = !!F.gnd && (F.gnd.u > 0 || (F.gnd.want && !F.gnd.turn));
    const down = !!F.gnd && F.gnd.u > 0;
    if (!hot) F.on = false;
    if (F.owed) { F.owed = false; if (hot) loosed(m); }

    const far = 1 - ease((dist - 54) / 10);
    if (hot) {
      F.w = Math.min(1, F.w + dt / (0.3 + F.lag * 0.15));
      // Swinging far round to a new target, a kneeling man comes up off his knee.
      const miss = Math.abs(wrap(m.tyaw - m.yaw));
      if (down) {
        if (!F.pin && F.gnd.keep && (F.stay -= dt) < 0 && !F.act) {
          F.stay = rr(10, 20);
          if (rnd() < 0.35) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = rr(6, 12); F.want = 'kneel'; }
        }
      } else {
        if (miss > 0.9) F.swing = 1; else if (miss < 0.12) F.swing = 0;
        const up = !!m.cover && (m.cover.back || (m.cover.on && !m.cover.there && m.cover.wait < 0.35));
        const sidle = STANCES[F.to].knee > 0 && (!!shel ? D.FPCover.stepping(m) > 0 : !!m.cl && m.cl.go && lineOn()); // up off the knee to sidestep
        F.rise = toward(F.rise, up ? 1 : F.swing ? 0.75 : sidle ? 0.8 : 0, dt / (up ? 0.3 : F.swing || sidle ? 0.35 : 0.7));
        if (shel && !F.pin && m.cover.there) { F.want = shel; if (F.wait > 0.2) F.wait = 0.2; }
        if ((F.wait -= dt) <= 0) {
          if (F.pin) F.want = F.pin;
          else if (shel) F.stay = Math.max(F.stay, 3);
          else if (!lying && (F.stay -= dt) < 0 && !F.act) {
            F.stay = rr(7, 15);
            if (wantsProne(m, F, q)) { goDown(m, F, 0.2, false); F.gnd.keep = true; F.stay = rr(12, 24); }
            else F.want = pickStance(m, F, F.want);
          }
          if (!lying) takeStance(F, F.want);
        }
      }
    } else if (down) {
      F.swing = 0;
      if (F.act) F.cut = Math.min(F.cut, 0.999);
      F.next = null;
    } else {
      F.swing = 0;
      if (F.act) F.cut = Math.min(F.cut, 0.999);
      F.next = null;
      if (runs) {
        F.rise = toward(F.rise, 1, dt / 0.35);
        F.w = Math.max(0, F.w - dt / (F.down > 0.3 ? 0.5 : 0.4));
      } else {
        // The fight is over: get up, then hand over to whatever comes next.
        F.rise = toward(F.rise, 1, dt / 0.7);
        if ((F.rise > 0.6 || F.down < 0.1) && (q.busy || m.w > 0.5)) F.w = Math.max(0, F.w - dt / 0.5);
        else if (F.rise >= 1 && (F.idleFor = (F.idleFor || 0) + dt) > 1.5) F.w = Math.max(0, F.w - dt / 0.5);
      }
    }
    if (hot) F.idleFor = 0;
    F.k = ease(F.w) * far;
    if (F.w <= 0) { dropFight(m); if (m.w <= 0) unmount(m); return; }
    if (F.mix < 1) F.mix = Math.min(1, F.mix + dt / (0.75 / F.pace));
    const spin = runs || down || (D.FPAbout && D.FPAbout.stepping(m)) ? 0 : Math.abs(m.spin);
    const steps = shel && !runs ? D.FPCover.stepping(m) : m.cl && m.cl.go && !runs && lineOn() ? D.FPClearLine.stepping(m) : 0;
    const tread0 = steps > 0 && D.FPAbout && D.FPAbout.stepping(m) && ((lineOn() && D.FPClearLine.sidling(m)) || (D.FPAbout.steps && D.FPAbout.steps(m))) ? 0 : steps;
    F.tread = toward(F.tread, Math.max(ease((spin - 0.8) / 2), tread0), dt * 6);
    if (F.tread > 0) { F.trod = (F.trod + dt * (9 + Math.min(Math.max(spin, steps * 3), 6) * 1.5)) % TAU; if (spin > 0.5) F.trodWay += (Math.sign(m.spin) - F.trodWay) * Math.min(1, dt * 10); }

    // Between shots.
    F.since += dt;
    if (F.next && lying && (F.gnd.u < 1 || F.gnd.hugK > 0 || !F.gnd.want) && F.since > 0.35) F.next = null;
    if (F.next && F.since > 0.35 && !F.act) {
      F.act = F.last = F.next; F.next = null; F.t = 0; F.dur = F.ndur; F.cut = 1;
      F.side = rnd() < 0.5 ? -1 : 1; F.glance = rr(0.35, 0.65);
    }
    if (F.act) {
      F.t += dt;
      if (m.readyUp || (!m.i && q.due > 0 && q.due < 0.3 && F.dur - F.t > q.due)) F.cut = Math.min(F.cut, 0.999);
      if (F.cut < 1) F.cut = Math.max(0, F.cut - dt / 0.2);
      if (F.t >= F.dur || F.cut <= 0) { F.act = null; F.cut = 1; }
    }
    if ((F.swayIn -= dt) < 0) { F.swayIn = rr(1.5, 4); F.swayTo = rr(-1, 1); }
    const ks = 1 - Math.exp(-dt * 2.5);
    F.sway += (F.swayTo - F.sway) * ks;
    F.aimX += (F.aimTX - F.aimX) * ks; F.aimY += (F.aimTY - F.aimY) * ks;
  }

  /** Solve the fighting pose into K.P / K.Q, rifle at K.o / K.q4. */
  function fightPose(m, F) {
    const G = F.gnd;
    if (!G || G.u <= 0) { fightSolve(m, F, null); return; }
    if (!K.pv) { K.pv = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new T.Vector3()); K.bq = NAMES.map(() => new T.Quaternion()); K.bh = new T.Vector3(); K.bo = new T.Vector3(); K.boq = new T.Quaternion(); }
    // Leaving the stance, carry over how its feet sat on the ground.
    const carryK = 1 - ramp(G.u, 0, 0.22);
    if (carryK > 0) {
      fightSolve(m, F, null);
      for (let i = 0; i < NB; i++) K.bq[i].copy(K.Q[i]);
      K.bh.copy(K.P[0]); K.bo.copy(K.o); K.boq.copy(K.q4);
    }
    fightSolve(m, F, G);
    proneTilt(G);
    if (carryK > 0) {
      for (let i = 0; i < NB; i++) K.Q[i].slerp(K.bq[i], carryK);
      K.P[0].lerp(K.bh, carryK);
      for (let i = 1; i < NB; i++) place(i);
      K.o.lerp(K.bo, carryK); K.q4.slerp(K.boq, carryK);
    }
  }

  function fightSolve(m, F, G) {
    const P = F.P, { Q, P: W } = K;
    common(P);
    stanceBody(P, F, m);
    const tuck = !G && m.cover && m.cover.k > 0 ? D.FPCover.tucked(m, F) : 0;
    if (!G && m.cover && m.cover.k > 0) D.FPCover.body(m, F, P, C);
    const L = G ? ramp(G.u, 0.5, 0.95) : 0, hug = G ? ease(G.hugK) * L : 0;
    if (G) proneBody(P, F, m);
    const u = F.act ? F.t / F.dur : 0, c = F.act ? ease(F.cut) : 0;
    let off = 0, load = 0, hand = 0, glance = 0, nod = 0, cant = 0, lift = 0;
    let hx = -0.06, hy = 0.07, hz = 0.0, pouch = 0;
    if (F.act === 'bolt') {
      // Off the cheek a little; up, back, home and down with the bolt.
      off = 0.6 * bell(u, 0, 0.2, 0.75, 1) * c;
      cant = 0.5 * bell(u, 0.05, 0.25, 0.7, 0.95) * c;
      hand = bell(u, 0.08, 0.26, 0.74, 0.92) * c;
      const up = bell(u, 0.26, 0.36, 0.64, 0.74), back = bell(u, 0.36, 0.48, 0.52, 0.64);
      hx = -0.09 + up * 0.04; hy = 0.09 + up * 0.07; hz = 0.02 - back * 0.13;
      nod = 0.12 * off;
      // The body gives a little with each stroke.
      add(P, 'chestR', 0, -0.1 * back * c * (1 - L * 0.7));
      add(P, 'chestR', 1, -0.04 * back * c);
    } else if (F.act === 'peer') {
      // Rifle down from the cheek to look over it along the line.
      off = bell(u, 0, 0.25, 0.7, 1) * c;
      glance = F.side * F.glance * bell(u, 0.15, 0.35, 0.6, 0.8) * c;
      nod = -0.1 * off;
      lift = off;
    } else if (F.act === 'settle') {
      // Takes a fresh seat in the shoulder.
      off = 0.35 * bell(u, 0, 0.3, 0.45, 0.8) * c;
      add(P, 'chestR', 2, 0.06 * F.side * bell(u, 0.1, 0.35, 0.5, 0.9) * c);
      glance = F.side * 0.12 * off * 2;
    } else if (F.act === 'reload') {
      // Rifle across the chest, a clip from the belt pouch, thumbed home, bolt shut.
      load = bell(u, 0, 0.18, 0.8, 1) * c;
      hand = bell(u, 0.08, 0.2, 0.8, 0.92) * c;
      pouch = bell(u, 0.2, 0.34, 0.4, 0.54);
      const press = Math.max(0, Math.sin(ramp(u, 0.54, 0.7) * Math.PI * 2));
      const shut = ramp(u, 0.7, 0.8);
      hx = lerp(-0.02, -0.06, shut); hy = 0.13 - press * 0.05 - shut * 0.04; hz = lerp(0.06, -0.06, ramp(u, 0.12, 0.2)) + shut * 0.08 + ramp(u, 0.4, 0.54) * 0.1;
      nod = 0.4 * load;
    }
    if (tuck > 0) { off = Math.max(off, tuck * 0.8); nod += 0.45 * tuck; glance += 0.5 * tuck; }
    const breath = Math.sin(m.breath * 1.4) * (1 + m.wind);
    const lead = G ? m.lead * (1 - ramp(G.u, 0, 0.3)) : m.lead;
    const up = 1 - L;
    add(P, 'hip', 0, F.sway * 0.025 * (1 - F.knee * 0.6) * up);
    add(P, 'hip', 1, (-0.006 * breath + lift * 0.03 * (F.knee ? 0.5 : 1)) * up);
    add(P, 'chestR', 0, lead * 0.4 + (glance * 0.3 + load * 0.3) * (1 - L * 0.8));
    add(P, 'chestR', 1, -breath * 0.015 - off * 0.08 * (1 - L * 0.5) + load * 0.06);
    add(P, 'chestR', 2, -F.sway * 0.03);
    const aimYaw = F.aimX + lead * 0.6 + (G ? G.aim : 0);
    const weld = 1 - Math.max(off, load);
    put(P, 'headR', aimYaw + glance + load * 0.25 - 0.08 * weld, 0.06 + 0.1 * weld + nod + F.knee * 0.04, 0.16 * weld + m.style.tilt * 0.5 + (!G && m.cover ? D.FPCover.tilt(m, F) : 0));

    if (G) {
      // Head up behind the sights; ducked and turned aside under a burst.
      const way = bell(G.u, 0.3, 0.5, 0.7, 0.95);
      add(P, 'headR', 1, way * 0.25 + L * (0.0 - nod * 0.5) + hug * 0.7);
      add(P, 'headR', 0, hug * 0.7 * G.side);
      P[C.headR] -= glance * 0.4 * L;
      proneSolve(P, F);
    } else {
      const kn = G0.kneel;
      G0.kneel = F.knee * G0.w;
      pose(P, true);
      G0.kneel = kn;
    }

    if (!K.fv) K.fv = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new T.Vector3());
    const [dir, upv, g, tgt, pole, alt, altD, side] = K.fv;
    const ri = ARM[1], li = ARM[0];
    place(ri); place(li);
    const S = W[ri], H = W[HEAD], Ch = W[CHEST];

    // Shouldered: butt in the pocket, sights under the right eye.
    dir.set(Math.sin(aimYaw) + glance * 0.35, F.aimY + breath * 0.004 - off * 0.24 * (1 - L * 0.85), Math.cos(aimYaw)).normalize();
    side.set(dir.z, 0, -dir.x).normalize();
    g.copy(S).lerp(H, 0.45);
    g.y = Math.max(S.y + 0.03, H.y - 0.1) - off * 0.17;
    g.addScaledVector(dir, 0.31 - off * 0.03);
    upv.set(0, 1, 0).addScaledVector(side, cant);
    let carryK = 0;
    if (G) {
      if (L > 0) {
        // Prone: butt in the shoulder, cheek down on the stock, elbows under it.
        alt.copy(S).lerp(H, 0.45);
        alt.y = Math.max(0.17, H.y - 0.1) - off * 0.04;
        alt.addScaledVector(dir, 0.25 - off * 0.02);
        g.lerp(alt, L);
        if (hug > 0) {
          alt.set(S.x - 0.08, 0.13, S.z + 0.22);
          g.lerp(alt, hug); dir.lerp(altD.set(0.35, 0.06, 1).normalize(), hug).normalize();
          upv.lerp(tgt.set(0.8, 1, 0), hug);
        }
      }
      // On the way down the rifle rides in the right hand, muzzle up and clear.
      carryK = bell(G.u, 0.05, 0.45, 0.7, 1);
      if (carryK > 0) {
        alt.set(S.x - 0.16, Math.max(0.18, S.y - 0.32), S.z + 0.14);
        g.lerp(alt, carryK); dir.lerp(altD.set(0.05, 0.16, 1).normalize(), carryK).normalize();
        upv.lerp(tgt.set(-0.3, 1, 0), carryK);
      }
    }
    if (tuck > 0) {
      // Ducked behind cover the rifle comes in across the chest, muzzle up.
      alt.set(-0.08, -0.02, 0.26).applyQuaternion(rot(K.q, P[C.chestR] * 0.5, P[C.chestR + 1] * 0.5, 0)).add(Ch);
      g.lerp(alt, tuck); dir.lerp(altD.set(0.5, 0.55, 0.65).normalize(), tuck).normalize();
    }
    if (load > 0) {
      altD.set(0.55, 0.3, 0.78).normalize();
      alt.set(-0.06, -0.06, 0.27).applyQuaternion(rot(K.q, P[C.chestR] * 0.5, P[C.chestR + 1] * 0.5, 0)).add(Ch);
      if (L > 0) { alt.set(S.x + 0.02, 0.2, S.z + 0.3); altD.set(0.5, 0.14, 0.85).normalize(); }
      g.lerp(alt, load); dir.lerp(altD, load).normalize();
      upv.lerp(tgt.set(-0.35, 1, 0.1), load);
    }
    gunFrame(K.q4, dir, upv);
    // Keep the fore-end within the left hand's reach.
    const LA = K.limbs[li], most = (LA.l1 + LA.l2) * lerp(lerp(0.93, 0.86, F.brace), 0.74, L);
    const fore = lerp(0.25 - 0.04 * F.brace - 0.1 * L, 0.3 - 0.08 * L, load);
    tgt.set(0.03, 0.0, fore).applyQuaternion(K.q4).add(g).sub(W[li]);
    const over = tgt.length() - most;
    if (over > 0) g.addScaledVector(tgt.normalize(), -over * (1 - carryK));
    if (G) {
      // Keep butt and muzzle out of the sand.
      const low = Math.min(g.y - dir.y * 0.32 - 0.08, g.y + dir.y * F.len - 0.0);
      if (low < 0.08) g.y += (0.08 - low) * ramp(G.u, 0, 0.3);
    }
    K.o.copy(g);

    // Right arm, on the grip or working the bolt.
    K.q2.copy(K.q4).multiply(K.handQ);
    const wrist = K.f.copy(K.gunP).applyQuaternion(K.q2).negate().add(g);
    pole.set(-1, lerp(-0.8, -0.2, F.elbow) * weld - (1 - weld) * 0.9, -0.15);
    if (hand > 0) {
      alt.set(hx, hy, hz).applyQuaternion(K.q4).add(g);
      if (pouch > 0) alt.lerp(L > 0 ? tgt.set(Ch.x - 0.36, 0.14, Ch.z + 0.16) : tgt.set(-0.1, 0.1, 0.17).applyQuaternion(Q[HIPS]).add(W[HIPS]), pouch);
      // The wrist trails the fingers.
      tgt.subVectors(alt, S).normalize();
      alt.addScaledVector(tgt, -0.08);
      alt.y += 0.02;
      wrist.lerp(alt, hand);
      pole.lerp(tgt.set(-1, -0.1 - pouch * 0.5, -0.4), hand);
    }
    if (G) {
      pole.lerp(K.pv[5].set(-0.8, -1 + hand * L * 0.8, -0.1 - hand * L * 0.3), Math.max(carryK, L));
      if (L > 0 && wrist.y < 0.07) wrist.y = lerp(wrist.y, 0.07, L);
      prop(ri, wrist, pole, 0.055, L * (1 - hand * 0.8), -1);
    } else solve(ri, wrist, pole);
    if (hand > 0) Q[ri + 2].slerpQuaternions(K.q2, K.q3.setFromAxisAngle(K.limbs[ri].axis, -0.6).premultiply(Q[ri + 1]), hand);
    else Q[ri + 2].copy(K.q2);

    // Left arm under the fore-end, elbow drawn down over a raised knee.
    tgt.set(0.03, 0.0, fore).applyQuaternion(K.q4).add(g);
    pole.set(0.4, -1, 0);
    if (F.brace > 0) pole.lerp(alt.subVectors(W[LEG[0] + 1], W[li]).normalize(), 0.9 * F.brace * (1 - load));
    let plantK = 0;
    if (G) {
      // The free hand goes to the ground to take his weight.
      plantK = bell(G.u, 0.2, 0.5, 0.66, 1);
      if (plantK > 0) {
        tgt.lerp(K.pv[5].set(0.22, 0.07, 0.5), plantK);
        // Swing the hand out and forward on its way, clear of the shoulder.
        const arc = Math.sin(Math.PI * plantK) * (G.u > 0.6 ? 1 : 0.4);
        tgt.x += arc * 0.06; tgt.z += arc * 0.08;
      }
      pole.lerp(K.pv[5].set(1, -0.6, -0.1), ramp(G.u, 0.2, 0.6));
      prop(li, tgt, pole, 0.055, ramp(G.u, 0.55, 0.95), 1);
    } else solve(li, tgt, pole);
    K.a.copy(K.limbs[li].axis).applyQuaternion(Q[li + 1]);
    K.b.set(-0.6, 0.7, 0.3).normalize().applyQuaternion(K.q4);
    if (plantK > 0) K.b.lerp(K.pv[5].set(-0.1, -0.1, 1).normalize(), plantK).normalize();
    K.a.lerp(K.b, 0.6 + 0.3 * plantK).normalize();
    K.b.copy(K.limbs[li].axis).applyQuaternion(Q[li + 1]);
    Q[li + 2].premultiply(K.q.setFromUnitVectors(K.b, K.a));
    F.offL = plantK; F.offR = hand;
  }

  function fightApply(m) {
    const F = m.fight;
    if (!F || F.w <= 0) return;
    const s = m.s, w = F.k;
    if (w <= 0) { if (F.held && m.w <= 0) unmount(m); F.held = false; return; }
    F.held = true;
    keepPose(m);
    fightPose(m, F);
    for (let i = 0; i < NB; i++) {
      const q = i ? K.q.copy(K.Q[PARENT[i]]).invert().multiply(K.Q[i]) : K.Q[0];
      if (w >= 1) m.bones[i].quaternion.copy(q); else m.bones[i].quaternion.slerp(q, w);
    }
    m.bones[0].position.lerp(K.P[0], w);
    const ri = ARM[1] + 2, hq = K.q.copy(K.Q[ri]).invert();
    K.a.subVectors(K.o, K.P[ri]).applyQuaternion(hq);
    K.q2.multiplyQuaternions(hq, K.q4);
    if (m.w <= 0) { s.rifle.position.lerpVectors(K.gunP, K.a, w); s.rifle.quaternion.slerpQuaternions(K.gunQ, K.q2, w); }
    else { s.rifle.position.lerp(K.a, w); s.rifle.quaternion.slerp(K.q2, w); }
    const low = Math.min(1, F.down) * w;
    if (m.w <= 0 || low > 0) { s.shade.scale.set(1 + low * 0.12, 1, 1 + low * 0.25); s.shade.position.z = -0.06; }
    if (F.gnd && F.gnd.u > 0) {
      const L = ramp(F.gnd.u, 0.3, 0.95) * w;
      s.shade.scale.set(1 + low * 0.12 + L * 0.25, 1, 1 + low * 0.25 + L * 0.75); s.shade.position.z = -0.06 + L * 0.2;
    }
    F.tip.set(0, 0.07, F.len).applyQuaternion(K.q4).add(K.o);
  }

  /** Where the barrel ends in the pose finally shown, recoil and all. */
  function barrelEnd(m, F) {
    const { P, Q } = K, B = m.bones, ri = ARM[1] + 2;
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (const i of SPINE_ARM) { place(i); Q[i].multiplyQuaternions(Q[PARENT[i]], B[i].quaternion); }
    K.q.multiplyQuaternions(Q[ri], m.s.rifle.quaternion);
    F.tip.set(0, 0.07, F.len).applyQuaternion(K.q).add(K.a.copy(m.s.rifle.position).applyQuaternion(Q[ri])).add(P[ri]);
  }
  const SPINE_ARM = [SPINE, CHEST, ARM[1], ARM[1] + 1, ARM[1] + 2];

  /** Put the squad's flash on the end of the first man's barrel. */
  function flashAt(q, lead) {
    const m = lead.idle, F = m.fight, p = q.muzzle.position;
    if (q.mzy === undefined) q.mzy = p.y;
    if (m.shock && m.shock.on && m.shock.w > 0 && !(F && F.w > 0 && F.held)) {
      const f = fighter(m), w = m.shock.w;
      barrelEnd(m, f);
      p.x = lerp(m.x + q.mzx, toRootX(m, f.tip.x, f.tip.z), w); p.z = lerp(m.z + q.mzz, toRootZ(m, f.tip.x, f.tip.z), w);
      p.y = lerp(q.mzy, lead.holder.position.y + f.tip.y * lead.holder.scale.y, w);
    } else if (!F || F.w <= 0 || !F.held) { p.x = m.x + q.mzx; p.y = q.mzy; p.z = m.z + q.mzz; }
    else {
      const h = lead.holder, w = F.k;
      if (m.posed) barrelEnd(m, F);
      p.x = lerp(m.x + q.mzx, toRootX(m, F.tip.x, F.tip.z), w);
      p.z = lerp(m.z + q.mzz, toRootZ(m, F.tip.x, F.tip.z), w);
      p.y = lerp(q.mzy, h.position.y + F.tip.y * h.scale.y, w);
    }
    const clear = m.cover && m.cover.there ? D.FPCover.muzzle(m, q, p.x, p.z) : null;
    if (clear) { p.x = clear.x; p.z = clear.z; }
  }

  // ---------- running low under fire ----------
  // Near fighting a man on the move drops his hips over his planted feet and throws his
  // chest forward. The feet stay where the clip put them.
  function rushStep(m, dt, q, runs, dist) {
    const on = proneOn();
    if (!on && !(m.rush > 0)) return 0;
    const near = q.alert > 0 && (q.threat === undefined || q.threat < 7 || q.heat > 0.3 || q.fight);
    const want = on && runs && near ? (1 - ease((dist - 40) / 14)) * (0.85 + 0.15 * clamp((q.heat || 0) / 1.5 + (q.fight ? 0.6 : 0), 0, 1)) : 0;
    let r = m.rush || 0;
    if (want <= 0 && r <= 0) { m.rushIn = 0; return 0; }
    // Each man ducks in his own time.
    m.rushIn = (m.rushIn || 0) + dt;
    if (want > r && r <= 0 && m.rushIn < 0.05 + ((m.ph * 7.7) % 1) * 0.3 + m.i * 0.12) return 0;
    if (runs) { const fast = ease(((m.s.mps || 0) - 1.5) / 3); m.rushV = r <= 0 ? fast : m.rushV + (fast - m.rushV) * (1 - Math.exp(-dt * 6)); }
    r = m.rush = toward(r, want, dt / (want > r ? 0.45 : runs ? 1.2 : 0.5));
    return ease(r);
  }

  function rush(m, k) {
    if (k <= 0.001) return;
    k *= 1 - ease(m.w);
    if (k <= 0.001) return;
    const { P, Q } = K, B = m.bones, S = m.style;
    if (!K.sole) { K.sole = [new T.Vector3(), new T.Vector3()]; K.soleQ = [new T.Quaternion(), new T.Quaternion()]; }
    if (!K.uq) { K.uq = [0, 1, 2, 3, 4].map(() => new T.Quaternion()); K.uv = [0, 1, 2, 3, 4].map(() => new T.Vector3()); }
    const [R1, R2, R3, R4] = K.uq, [piv, dir, t0, t1, gp] = K.uv;
    keepPose(m);
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 1; i < NB; i++) { place(i); Q[i].multiplyQuaternions(Q[PARENT[i]], B[i].quaternion); }
    for (let f = 0; f < 2; f++) { K.sole[f].copy(P[LEG[f] + 2]); K.soleQ[f].copy(Q[LEG[f] + 2]); }
    const own = 0.85 + ((m.ph * 3.3) % 1) * 0.3 + (m.i ? 0.08 : -0.04);
    const a = k * own;
    P[0].y -= lerp(0.15, 0.13, m.rushV) * a;
    P[0].z -= 0.04 * a;
    // How much of the clip's aim he keeps.
    const aimed = m.gait ? 1 - ease(m.gait.w) : 1;
    const lean = lerp(0.5, 0.55, m.rushV) * a * (1 - 0.25 * aimed);
    const ri = ARM[1] + 2, li = ARM[0] + 2;
    R4.multiplyQuaternions(Q[ri], m.s.rifle.quaternion);
    dir.set(0, 0, 1).applyQuaternion(R4);
    gp.copy(m.s.rifle.position).applyQuaternion(Q[ri]).add(P[ri]);
    const al = t0.subVectors(P[li], gp).dot(dir);
    const held = ease((0.3 - t0.addScaledVector(dir, -al).length()) / 0.12);
    tip(R1, 0, lean * 0.55, 0); tip(R2, S.tilt * a, lean * 0.45, 0);
    place(SPINE); Q[SPINE].premultiply(R1);
    place(CHEST); Q[CHEST].premultiply(R1).premultiply(R2);
    // Eyes stay up the line of advance, chin tucked.
    tip(R3, 0, -lean * 0.8, 0);
    place(NECK); Q[NECK].premultiply(R1).premultiply(R2).premultiply(K.q.identity().slerp(R3, 0.5));
    place(HEAD); Q[HEAD].premultiply(R1).premultiply(R2).premultiply(R3);
    for (let i = ARM[0]; i < LEG[0]; i++) { place(i); Q[i].premultiply(R1).premultiply(R2); }
    // Bring the rifle back toward level, riding with the shoulders.
    const keep = held * lerp(0.55, 1, aimed);
    if (keep > 0.01) {
      const back = K.uq[4].identity().slerp(K.q.copy(R1).multiply(R2).invert(), keep), now = piv.copy(P[ARM[1]]);
      t0.subVectors(P[li], now).applyQuaternion(back).add(now);
      t1.subVectors(P[ri], now).applyQuaternion(back).add(now);
      rebend(ARM[1], t1, R3.copy(Q[ri]).premultiply(back));
      rebend(ARM[0], t0, R3.copy(Q[li]).premultiply(back));
    }
    for (let f = 0; f < 2; f++) {
      const i = LEG[f];
      place(i); place(i + 1); place(i + 2);
      stride(i, K.sole[f], K.soleQ[f]);
    }
    B[0].position.copy(P[0]);
    for (let i = 1; i < NB; i++) B[i].quaternion.copy(Q[PARENT[i]]).invert().multiply(Q[i]);
  }

  // ---------- going to ground ----------
  // Under fire some men lie down to shoot, and men caught by a burst or by heavy fire
  // throw themselves flat and get up again. The way down runs over one knee, the free
  // hand and then the chest, and the way up runs back along it. Only in the tank view,
  // where the drawn hulls are known.

  const proneOn = () => D.FPIdle.prone && !!D.FPIdle.hulls;
  const PRONE_IN = 44, PRONE_OUT = 50; // metres from the eye

  // Keys along the way down, after the stance he leaves. The right knee and the right
  // toes keep their place from the kneel on; the hips travel forward over that knee.
  const WAY = [
    { u: 0.26, hip: [0.02, 0.5, -0.3], hipR: [-0.25, 0.3, 0], chestR: [-0.4, 0.6, 0],
      f0: [0.17, ANKLE, 0.06], f1: [-0.1, 0.19, -0.72], r0: [0.1, 0, 0], r1: [-0.1, 1.15, 0], k0: [0.15, 0.7, 1], k1: [-0.2, -1, 0.4] },
    { u: 0.5, hip: [0.04, 0.4, -0.16], hipR: [-0.2, 1.1, 0.1], chestR: [-0.28, 1.5, 0.12],
      f0: [0.26, ANKLE + 0.03, -0.12], f1: [-0.08, 0.18, -0.76], r0: [0.25, 0.4, 0], r1: [-0.1, 1.3, 0], k0: [0.8, 0.3, 0.7], k1: [-0.3, -1, 0.2] },
    { u: 0.72, hip: [0.06, 0.26, -0.08], hipR: [-0.25, 1.35, 0.1], chestR: [-0.3, 1.4, 0.05],
      f0: [0.42, 0.14, -0.62], f1: [-0.04, 0.15, -0.8], r0: [0.3, 1.0, 0], r1: [-0.1, 1.5, 0], k0: [1, -0.1, 0.3], k1: [-0.5, -0.8, 0] },
    { u: 0.9, hip: [0.08, 0.14, -0.02], hipR: [-0.3, 1.56, 0.06], chestR: [-0.3, 1.24, 0],
      f0: [0.54, 0.11, -0.7], f1: [0.0, 0.11, -0.86], r0: [0.3, 1.6, 0], r1: [-0.1, 1.8, 0], k0: [1, -0.25, 0.1], k1: [-1, -0.3, 0] },
  ];
  const WAY_KEYS = [['hip', 'hip'], ['hipR', 'hipR'], ['chestR', 'chestR'], ['foot0', 'f0'], ['foot1', 'f1'], ['footR0', 'r0'], ['footR1', 'r1'], ['knee0', 'k0'], ['knee1', 'k1']];

  function proneOf(m, F) {
    if (F.gnd) return F.gnd;
    const h = (k) => { const v = Math.sin(m.ph * 3.71 + k * 57.3) * 43758.5453; return v - Math.floor(v); };
    return (F.gnd = {
      u: 0, want: false, keep: false, wait: 0, dive: false, hug: 0, hugK: 0, lie: 0, cool: 0, look: 0, turn: false, held: 0, lag: false, shuffle: 0,
      nerve: h(1), draw: h(2), splay: h(3), cant: (h(4) - 0.5) * 0.16, pace: 0.9 + h(5) * 0.25, side: h(6) < 0.5 ? -1 : 1,
      gx: 0, gz: 0, gy: 0, fit: false, aim: 0, pin: false,
    });
  }

  /** Hermite through the keys, so the body flows from one to the next. */
  function wayAt(u, base, key, j) {
    let i = 0;
    while (i < 3 && u > WAY[i].u) i++;
    const T_ = (n) => (n <= 0 ? 0 : WAY[Math.min(3, n - 1)].u);
    const V_ = (n) => (n <= 0 ? base : WAY[Math.min(3, n - 1)][key][j]);
    const ta = T_(i), tb = T_(i + 1), a = V_(i), b = V_(i + 1), dt = tb - ta;
    const tan = (n) => (n <= 0 || n >= 4 ? 0 : (V_(n + 1) - V_(n - 1)) / (T_(n + 1) - T_(n - 1)));
    const s = clamp((u - ta) / dt, 0, 1), s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * dt * tan(i) + (-2 * s3 + 3 * s2) * b + (s3 - s2) * dt * tan(i + 1);
  }

  /** World position of asset point (ax, az) of man m. */
  const spot = { x: 0, z: 0 };
  function spotOf(m, q, ax, az) {
    const x = toRootX(m, ax, az), z = toRootZ(m, ax, az);
    spot.x = q.px + x * q.c + z * q.sn; spot.z = q.pz - x * q.sn + z * q.c;
    return spot;
  }

  /** Whether there is clear, even ground for man m to lie on. `tight` asks less, for a man already down. */
  function roomToLie(m, q, tight) {
    const ter = q.ter;
    const o = spotOf(m, q, 0.05, 0), X = o.x, Z = o.z;
    const e = spotOf(m, q, -0.1, 0.75), hx = e.x - X, hz = e.z - Z;
    const f = spotOf(m, q, 0.3, -0.95), fx = f.x - X, fz = f.z - Z;
    const pad = tight ? 0.3 : 0.5;
    for (const h of hulls) {
      const more = Math.abs(h.v) > 0.5 ? 2.5 : 0;
      for (let k = -1; k <= 1; k += 0.5) {
        const px = X + (k < 0 ? -fx * k : hx * k), pz = Z + (k < 0 ? -fz * k : hz * k);
        if (gap(h, px, pz) < pad + more) return false;
      }
    }
    if (rocks && rockL.length) for (let k = -1; k <= 1; k += 0.5) {
      const px = X + (k < 0 ? -fx * k : hx * k), pz = Z + (k < 0 ? -fz * k : hz * k);
      if (D.FPDetour.room(rockL, px, pz, 1) < (tight ? 0.2 : 0.35)) return false;
    }
    // Other men, and the ground they lie on.
    const clearOf = (ox, oz, r) => {
      for (let k = -1; k <= 1; k += 0.5) {
        const px = X + (k < 0 ? -fx * k : hx * k), pz = Z + (k < 0 ? -fz * k : hz * k);
        if (Math.hypot(px - ox, pz - oz) < r) return false;
      }
      return true;
    };
    for (const o2 of folk) {
      const om = o2.m;
      if (om === m || Math.abs(o2.x - X) > 3 || Math.abs(o2.z - Z) > 3 || om.gone || !om.s.holder.visible || q.seen - o2.at > 1500) continue;
      const G = om.fight && om.fight.gnd;
      if (G && (G.u > 0 || G.want)) {
        const oq = om.ss[0].squadIdle;
        for (let k = -1; k <= 1; k += 0.5) {
          const p = spotOf(om, oq, 0.1 - 0.2 * k, k * 0.85);
          if (!clearOf(p.x, p.z, tight ? 0.5 : 0.7)) return false;
        }
      } else if (!clearOf(o2.x, o2.z, tight ? 0.4 : 0.65)) return false;
    }
    if (apartOn() && (D.FPApart.dead > 0 && D.FPApart.onDead(X, Z, 0.6))) return false;
    if (tight || !ter || !ter.heightAt) return true;
    // Not across a ridge or a hollow, nor on a steep face.
    const y0 = ter.heightAt(X, Z), y1 = ter.heightAt(X + hx, Z + hz), y2 = ter.heightAt(X + fx, Z + fz);
    const len = Math.hypot(hx - fx, hz - fz), l = Math.hypot(hx, hz) || 1;
    const sx = (-hz / l) * 0.4, sz = (hx / l) * 0.4;
    const y3 = ter.heightAt(X + sx, Z + sz), y4 = ter.heightAt(X - sx, Z - sz);
    return Math.abs(y1 - y2) / len < 0.3 && Math.abs(y3 - y4) / 0.8 < 0.3 && Math.abs(y0 - (y1 + y2) / 2) < 0.08;
  }

  /** Fit one plane to the ground under a man lying down. */
  function fitGround(m, q, G) {
    const ter = q.ter, k = 1 / m.s.holder.scale.y;
    G.gx = G.gz = G.gy = 0; G.fit = true;
    if (!ter || !ter.heightAt) return;
    const at = (ax, az) => { const p = spotOf(m, q, ax, az); return ter.heightAt(p.x, p.z); };
    const y0 = at(0, 0);
    const gz = clamp(((at(0, 0.6) - at(0.2, -0.8)) / 1.4) * k * m.s.holder.scale.x, -0.35, 0.35);
    const gx = clamp(((at(0.45, 0.1) - at(-0.35, 0.1)) / 0.8) * k * m.s.holder.scale.x, -0.35, 0.35);
    // Rest on the high points rather than sink into them.
    let lift = -0.03;
    for (const [ax, az] of [[0.08, 0], [0, 0.3], [0.25, -0.45], [0.3, -0.8], [0.15, 0.55], [-0.3, 0.4]]) lift = Math.max(lift, (at(ax, az) - y0) * k - gx * ax - gz * az);
    G.gx = gx; G.gz = gz; G.gy = Math.min(0.06, lift * 0.8);
  }

  /** Whether man m means to fight lying down. */
  function wantsProne(m, F, q) {
    if (!proneOn() || F.pin || q.dist > PRONE_IN || (m.cover && (m.cover.on || m.cover.back))) return false;
    if (q.cover && D.FPCover.seeking(m, q)) return false;
    if (m.shock && m.shock.held) return false;
    const G = proneOf(m, F);
    if (G.cool > 0) return false;
    const o = mateOf(m), og = o && o.fight.gnd;
    let front = 0;
    for (const s of m.ss) if (s !== m.s && s.holder.visible && s.idle) front = s.idle.z - m.z;
    let p = 0.5 + (G.nerve - 0.5) * 0.2 + Math.min(0.12, (q.heat || 0) * 0.05);
    if (m.s.heavy) p += 0.2;
    if (front > 0.5) p += 0.1; else if (front < -0.5) p -= 0.1;
    // Mostly one man of a squad lies down while his mate covers him.
    if (og && (og.want || og.u > 0)) p *= 0.15; else if (o) p += 0.25;
    return rnd() < p && roomToLie(m, q, false);
  }

  function goDown(m, F, wait, dive) {
    const G = proneOf(m, F);
    G.want = true; G.wait = wait; G.dive = dive; G.turn = false; G.shuffle = 0;
    if (G.u <= 0) G.fit = false;
  }

  /** Caught in the open by a burst or a stream of fire: throw down, or hug the ground if already there. */
  function takeCover(m, k, delay, burst) {
    if (m.shock && m.shock.held) return;
    if (burst && D.FPShock && D.FPShock.on && D.FPIdle.hulls) {
      // Bursts are answered by D.FPShock. Men already down hug the ground, and no longer stay pinned.
      const G = m.fight && m.fight.gnd;
      if (G && G.u > 0.5 && !m.hold) G.hug = Math.max(G.hug, rr(0.8, 1.4) * k);
      return;
    }
    if (m.cover && m.cover.on && D.FPCover.flinch(m, k, delay)) return;
    if (!proneOn() || !m.s.holder.visible) return;
    const q = m.ss[0].squadIdle;
    if (!q || q.moving || q.dist > PRONE_IN || (m.dodge && m.dodge.on && m.dodge.go) || m.low > 0.05 || m.hold) return;
    const F = fighter(m), G = proneOf(m, F);
    if (F.pin && !G.pin) return;
    if (G.u > 0.5 || G.want) { G.hug = Math.max(G.hug, rr(0.8, 1.6) * k); if (!G.keep && !(D.FPShock && D.FPShock.on)) G.lie = Math.max(G.lie, rr(1.5, 3)); return; }
    if (G.cool > 0 || G.u > 0) return;
    for (const o of m.ss) { const og = o !== m.s && o.idle && o.idle.fight && o.idle.fight.gnd; if (og && og.want) k *= 0.5; }
    if (rnd() > k * (0.55 + G.nerve * 0.6)) { G.cool = rr(2, 4); return; }
    if (!roomToLie(m, q, false)) { G.cool = 2; return; }
    goDown(m, F, delay + rr(0, 0.25) + (m.i ? rr(0.1, 0.35) : 0), true);
    G.hug = rr(1.2, 2.4);
    G.lie = rr(2.5, 5);
    // Some stay down and fight from there.
    G.keep = !!q.fight && rnd() < 0.3;
  }

  /** Whether the fire comes from a gun on a vehicle or a turret. */
  function mounted(game, id) {
    if (id === undefined || id === null) return false;
    const U = game.units;
    for (let i = 0; i < U.length; i++) if (U[i].id === id) { const c = D.config && D.config.units && D.config.units[U[i].type]; return !!c && c.kind !== 'infantry'; }
    return true;
  }

  /** Read the fire falling about squad q. */
  function underFire(ss, q, u, hurt, dt) {
    q.heat = Math.max(0, (q.heat || 0) - dt * 0.35);
    if (q.pseq === undefined) q.pseq = battle.seq;
    if (hurt > 0) q.heat = Math.min(4, q.heat + 0.8);
    if (q.pseq === battle.seq) return;
    const L = battle.log, X = q.px, Z = q.pz;
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.seq <= q.pseq) continue;
      const ox = X - e.x, oz = Z - e.z;
      if (Math.abs(ox) > 30 || Math.abs(oz) > 30) continue;
      const d = Math.hypot(ox, oz);
      if (e.dx || e.dz) {
        if (e.owner === u.owner || e.src === u.id) continue;
        // How near the line of fire passes.
        const back = clamp(-(ox * e.dx + oz * e.dz), 0, e.len || 0);
        const near = Math.hypot(ox + e.dx * back, oz + e.dz * back);
        if (near > 6) continue;
        const mg = e.gun;
        q.heat = Math.min(4, q.heat + (mg ? 1.1 : 0.45) * (1 - near / 9));
        if (q.heat > (mg ? 1.6 : 2.2) && near < 4) for (const s of ss) takeCover(s.idle, mg ? 0.4 : 0.12, 0.1);
      } else if (e.blast) {
        const R = 13 * e.blast;
        if (d > R * 1.6) continue;
        q.heat = Math.min(4, q.heat + 1.5);
        if (d < R) for (const s of ss) takeCover(s.idle, clamp(1.2 - d / R, 0.25, 0.95), 0.05 + d / 60, true);
      }
    }
    q.pseq = battle.seq;
  }

  function proneHeld(m, q, dt) {
    const G = m.fight && m.fight.gnd;
    if (!G) return false;
    if (G.u <= 0) { G.held = 0; return false; }
    if (!q.moving || G.u <= 0.3 || G.held >= 0.4) return false;
    G.held += dt; G.lag = true;
    return true;
  }

  /** Advance the way down or up. */
  function proneStep(m, F, dt, q, runs, dist) {
    const G = F.gnd;
    if (!G) return;
    G.cool -= dt;
    if (G.lie > 0) G.lie -= dt;
    const miss = Math.abs(wrap(m.tyaw - m.yaw));
    let down = G.want && proneOn();
    if (!runs && G.u > 0) G.shuffle = 0;
    if (G.want && !G.pin) {
      if (!G.keep && G.lie <= 0) G.want = down = false;
      else if (G.keep && !q.fight) G.want = down = false;
      else if (dist > PRONE_OUT) G.want = down = false;
      else if (runs && G.u <= 0 && G.keep && (G.shuffle += dt) < 1.2) { down = false; G.wait = Math.max(G.wait, 0.4 + F.lag * 0.6); } // a step or two in the line
      else if (runs) { G.want = down = false; G.cool = rr(1, 3); }
      else if ((G.look -= dt) <= 0 && G.u > 0) { G.look = 0.5; if (!roomToLie(m, q, true)) { G.want = down = false; G.cool = 4; } }
      if (!G.want) { G.keep = false; G.cool = Math.max(G.cool, rr(5, 10)); }
    }
    if (runs) down = false;
    // A wide turn is made on one knee.
    if (G.u > 0 && miss > 0.55) G.turn = true;
    if (G.turn) { down = false; if (G.u <= 0 && miss < 0.15) { G.turn = false; G.wait = rr(0.3, 0.9); G.dive = false; } }
    if (down && G.u <= 0) {
      if ((G.wait -= dt) > 0 || F.w < 0.6 || (!G.dive && (miss > 0.2 || F.mix < 1))) down = false;
      else if (!G.pin && !roomToLie(m, q, false)) { G.want = G.keep = down = false; G.cool = 3; }
      else if (F.act && !G.dive && G.wait > -0.8) down = false;
    }
    if (down) {
      if (G.u <= 0 || !G.fit) fitGround(m, q, G);
      // From a kneel the first part of the way is already made.
      const skip = G.u < 0.26 ? 1 + F.knee * 0.6 : 1;
      G.u = Math.min(1, G.u + (dt * skip * G.pace) / (G.dive ? 1.1 : 1.5));
      if (F.act && G.u < 0.9) F.cut = Math.min(F.cut, 0.999);
    } else if (G.u > 0) {
      if (F.act) F.cut = Math.min(F.cut, 0.999);
      const t = runs ? 0.62 : G.turn || dist > PRONE_OUT ? 0.9 : 1.4;
      G.u = Math.max(0, G.u - (dt * G.pace * (G.u < 0.26 ? 1 + F.knee : 1)) / t);
      if (G.u <= 0) { G.dive = false; G.fit = false; }
    }
    if (G.u >= 0.8 && G.hug > 0) G.hug -= dt;
    // Back on the sights before the next round leaves.
    const due = !!m.readyUp || (!m.i && q.fight && q.due > 0 && q.due < 0.45);
    if (due) G.hug = 0;
    const hug = G.hug > 0 && G.u > 0.6 && !due ? 1 : 0;
    G.hugK = toward(G.hugK, hug, dt / (hug ? 0.3 : 0.4));
    if (G.hugK > 0 && F.act) F.cut = Math.min(F.cut, 0.999);
    G.aim += (clamp(wrap(m.tyaw - m.yaw), -0.3, 0.3) * ramp(G.u, 0.7, 1) - G.aim) * (1 - Math.exp(-dt * 5));
  }

  /** Lay the way down over the stance in P. */
  function proneBody(P, F, m) {
    const G = F.gnd, u = G.u;
    for (let n = 0; n < WAY_KEYS.length; n++) {
      const c = C[WAY_KEYS[n][0]], key = WAY_KEYS[n][1];
      for (let j = 0; j < 3; j++) P[c + j] = wayAt(u, P[c + j], key, j);
    }
    // Steps on the way to the kneel.
    if (u < 0.26) {
      const s = Math.sin((Math.PI * u) / 0.26);
      add(P, 'foot1', 1, s * 0.06 * (1 - F.knee));
    }
    // The left foot comes off the ground as it is thrown back.
    add(P, 'foot0', 1, 0.07 * Math.sin(Math.PI * ramp(u, 0.5, 0.74)));
    const L = ramp(u, 0.6, 0.95), hug = ease(G.hugK);
    // Each man lies his own way: one knee drawn up, or both legs spread.
    const draw = G.draw * L;
    add(P, 'foot1', 0, -0.14 * draw); add(P, 'foot1', 2, 0.2 * draw);
    add(P, 'knee1', 0, -0.5 * draw); add(P, 'knee1', 1, 0.25 * draw);
    add(P, 'foot0', 0, 0.08 * G.splay * L);
    add(P, 'hipR', 0, G.cant * L); add(P, 'hipR', 2, -0.08 * draw);
    add(P, 'chestR', 0, G.cant * 0.5 * L + G.aim * 0.5);
    add(P, 'chestR', 1, F.lean * 0.4 * L + hug * 0.16 * L);
    add(P, 'hip', 1, -0.01 * hug * L);
    F.down = lerp(F.down, 1.25, ramp(u, 0, 0.5));
    F.brace *= 1 - ramp(u, 0.2, 0.5);
  }

  /** Solve a limb so that its middle joint rests at height `floor`, swung toward `pole`. */
  function prop(i, target, pole, floor, k, out) {
    const L = K.limbs[i], S = K.P[i];
    const d = K.pv[0].subVectors(target, S);
    const len = clamp(d.length(), 0.08, (L.l1 + L.l2) * 0.998);
    d.normalize();
    const al = (L.l1 * L.l1 - L.l2 * L.l2 + len * len) / (2 * len), h = Math.sqrt(Math.max(0, L.l1 * L.l1 - al * al));
    const side = K.pv[1].copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    if (k > 0 && h > 0.01) {
      // The upright within the plane the joint can swing in.
      const up = K.pv[2].set(0, 1, 0).addScaledVector(d, -d.y), ul = up.length();
      if (ul > 0.05) {
        up.multiplyScalar(1 / ul);
        const ac = K.pv[3].crossVectors(d, up);
        // Swing to the outer side of the body, whichever way the limb points.
        const sgn = ac.x * out + ac.z * 0.15 < 0 ? -1 : 1;
        const c = clamp((floor - (S.y + d.y * al)) / (h * ul), -1, 1);
        const want = K.pv[4].copy(up).multiplyScalar(c).addScaledVector(ac, sgn * Math.sqrt(1 - c * c));
        side.lerp(want, k);
        if (side.lengthSq() < 1e-4) side.copy(want);
        side.normalize();
      }
    }
    solve(i, target, side);
  }

  /** Body on the way down, solved over level ground. */
  function proneSolve(P, F) {
    const { Q, P: W } = K, G = F.gnd, u = G.u;
    vecAt(W[HIPS], P, 'hip');
    rotAt(Q[HIPS], P, 'hipR');
    rotAt(Q[CHEST], P, 'chestR');
    Q[SPINE].slerpQuaternions(Q[HIPS], Q[CHEST], 0.5);
    rotAt(Q[HEAD], P, 'headR');
    Q[NECK].slerpQuaternions(Q[CHEST], Q[HEAD], lerp(0.4, 0.6, ramp(u, 0.4, 0.9)));
    for (let i = 1; i <= 4; i++) place(i);
    const free = 1 - ramp(u, 0, 0.2);
    if (free > 0) {
      let sink = 0;
      for (let f = 0; f < 2; f++) {
        const i = LEG[f], L = K.limbs[i], t = vecAt(K.f, P, 'foot' + f);
        place(i);
        const dx = t.x - W[i].x, dz = t.z - W[i].z, r = (L.l1 + L.l2) * 0.985;
        sink = Math.max(sink, W[i].y - (t.y + Math.sqrt(Math.max(0.01, r * r - dx * dx - dz * dz))));
      }
      if (sink > 0) for (let i = 0; i <= 4; i++) W[i].y -= Math.min(sink, 0.2) * free;
    }
    for (let f = 0; f < 2; f++) {
      const i = LEG[f], t = vecAt(K.f, P, 'foot' + f);
      place(i);
      const lie = f ? ramp(u, 0.55, 0.9) : ramp(u, 0.55, 0.85);
      prop(i, t, vecAt(K.g, P, 'knee' + f), 0.085, lie, f ? -1 : 1);
      rotAt(Q[i + 2], P, 'footR' + f);
      // Lying, the toes turn outward and the instep lies toward the ground.
      if (lie > 0) Q[i + 2].slerp(K.q.copy(Q[i + 1]).multiply(rot(K.q2, 0, 0.95, 0)).multiply(K.q3.setFromAxisAngle(K.limbs[i].axis, f ? -0.7 : 0.7)), lie);
    }
  }

  /** Tilt the solved body onto the ground it lies on. */
  function proneTilt(G) {
    const k = ramp(G.u, 0.15, 0.8);
    if (k <= 0 || (!G.gx && !G.gz && !G.gy)) return;
    const { Q, P: W } = K;
    const tq = K.q.setFromUnitVectors(K.a.set(0, 1, 0), K.b.set(-G.gx * k, 1, -G.gz * k).normalize());
    for (let i = 0; i < NB; i++) { W[i].applyQuaternion(tq); W[i].y += G.gy * k; Q[i].premultiply(tq); }
    K.o.applyQuaternion(tq); K.o.y += G.gy * k; K.q4.premultiply(tq);
  }

  // ---------- keeping clear of hulls ----------

  // Drawn hulls lag their simulated units and are longer than the circles the
  // simulation keeps apart, so a squad's way often runs through a tank. Each man
  // then leaves his place, runs round the hull and falls back in beyond it.
  const ROOM = 0.5; // metres kept between a man and a hull
  const probe = { x: 0, z: 0, near: [] };
  const hulls = []; // hulls near the squad being updated
  const pool = [];
  const seg = { t0: 0, t1: 0 };
  const out = { x: 0, z: 0, d: 0 };

  function obstacle(id, x, z, heading, l, w, type, v) {
    const h = pool[hulls.length] || (pool[hulls.length] = {});
    h.id = id; h.x = x; h.z = z; h.c = Math.cos(heading); h.n = Math.sin(heading); h.l = l;
    // Gun sponsons stand out from the flanks of tanks.
    h.w = w + (type === 'combatTank' || type === 'siegeTank' ? 0.3 : 0);
    h.v = v;
    hulls.push(h);
    return h;
  }

  function gatherHulls(root, game) {
    hulls.length = 0;
    const crowd = D.FPIdle.hulls;
    if (!crowd) return hulls;
    const X = (probe.x = root.position.x), Z = (probe.z = root.position.z);
    for (const s of crowd.gather(probe)) {
      if (s.unit && s.unit.hp <= 0) continue;
      obstacle(s, s.x, s.z, s.heading, s.hl, s.hw, s.type, s.speed || 0);
    }
    if (!game) return hulls;
    // Burnt-out hulls, for as long as they stand. Each keeps the identity it had alive.
    const W = game.wrecks && game.wrecks.list;
    if (W) for (let i = 0; i < W.length; i++) {
      const r = W[i].key, v = r && r.v;
      if (!v || !v.obj || !v.u || r.sink >= 0.35) continue;
      const p = v.obj.position;
      if (Math.abs(p.x - X) > 16 || Math.abs(p.z - Z) > 16) continue;
      const d = v.drive, type = v.u.type;
      const size = D.Crash ? D.Crash.size(type) : d && d.hl ? [d.hl, d.hw] : null;
      if (size) obstacle(d || r, p.x, p.z, v.hull || 0, size[0], size[1], type, 0);
    }
    return hulls;
  }

  const along = (h, x, z) => (x - h.x) * h.c + (z - h.z) * h.n;
  const across = (h, x, z) => (z - h.z) * h.c - (x - h.x) * h.n;
  const wx = (h, a, b) => h.x + a * h.c - b * h.n;
  const wz = (h, a, b) => h.z + a * h.n + b * h.c;

  /** How far (x, z) is from the hull's skin; negative inside. */
  function gap(h, x, z) {
    const a = Math.abs(along(h, x, z)) - h.l, b = Math.abs(across(h, x, z)) - h.w;
    return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
  }

  /** Clip the segment from (x, z) along (dx, dz) to the hull grown by r. Leaves the span in seg. */
  function clip(h, x, z, dx, dz, r, t0, t1) {
    const a = along(h, x, z), b = across(h, x, z);
    const da = dx * h.c + dz * h.n, db = dz * h.c - dx * h.n;
    const A = h.l + r, B = h.w + r;
    if (Math.abs(da) < 1e-9) { if (Math.abs(a) >= A) return false; }
    else {
      let p = (-A - a) / da, q = (A - a) / da;
      if (p > q) { const t = p; p = q; q = t; }
      if (p > t0) t0 = p; if (q < t1) t1 = q;
      if (t0 >= t1) return false;
    }
    if (Math.abs(db) < 1e-9) { if (Math.abs(b) >= B) return false; }
    else {
      let p = (-B - b) / db, q = (B - b) / db;
      if (p > q) { const t = p; p = q; q = t; }
      if (p > t0) t0 = p; if (q < t1) t1 = q;
      if (t0 >= t1) return false;
    }
    seg.t0 = t0; seg.t1 = t1;
    return true;
  }

  /** Push (x, z) out to r from the hull's skin. Result in out; out.d is how far it moved. */
  function evict(h, x, z, r) {
    const a = along(h, x, z), b = across(h, x, z);
    const ea = Math.abs(a) - h.l, eb = Math.abs(b) - h.w;
    let na = a, nb = b;
    out.d = 0; out.x = x; out.z = z;
    if (ea >= r || eb >= r) return out;
    if (ea > 0 && eb > 0) {
      const d = Math.hypot(ea, eb);
      if (d >= r) return out;
      na = Math.sign(a) * (h.l + (ea / d) * r); nb = Math.sign(b) * (h.w + (eb / d) * r);
      out.d = r - d;
    } else if (ea > eb) { na = (a < 0 ? -1 : 1) * (h.l + r); out.d = r - ea; }
    else { nb = (b < 0 ? -1 : 1) * (h.w + r); out.d = r - eb; }
    out.x = wx(h, na, nb); out.z = wz(h, na, nb);
    return out;
  }

  /** Half the hull's breadth measured along unit (ux, uz). */
  const breadth = (h, ux, uz) => h.l * Math.abs(ux * h.c + uz * h.n) + h.w * Math.abs(uz * h.c - ux * h.n);

  function dodger(m) {
    return m.dodge || (m.dodge = { on: false, x: 0, z: 0, vx: 0, vz: 0, sp: 0, go: false, hull: null, side: 0, turn: 0, turnHull: null, face: 0, faceHull: null, far: 0, yaw: 0, fx: 0, fz: 0, wx: 0, wz: 0, tx: 0, tz: 0, lane0: (m.ph % 1) * 0.7 });
  }

  const goal = { x: 0, z: 0 };
  const folk = new Set(); // men near enough to be kept apart
  let pruned = 0;

  function note(m, q) {
    const f = m.folk || (m.folk = { m, x: 0, z: 0, at: 0 });
    f.x = q.px + m.x * q.c + m.z * q.sn; f.z = q.pz - m.x * q.sn + m.z * q.c; f.at = q.seen;
    if (folk.size > 96 && !(q.kept && q.seen - pruned < 200)) { pruned = q.seen; for (const o of folk) if (q.seen - o.at > 400) folk.delete(o); }
    f.baked = !!D.FPIdle.held;
    folk.add(f);
  }

  /**
   * Where the man would like to be: his place (hx, hz), moved aside from any hull
   * on the way. (fx, fz) is the way the squad travels, at `pace` m/s.
   */
  function clearSpot(m, g, hx, hz, fx, fz, pace, q) {
    let x = hx, z = hz;
    const px = g.on ? g.x : hx, pz = g.on ? g.z : hz;
    let held = null;
    if (pace > 1.5) {
      const nx = -fz, nz = fx;
      // The hull that matters most: the one he is passing, else the first ahead.
      let best = null, bt = 1e9, b0 = 0, b1 = 0;
      for (const h of hulls) {
        // A hull driving the same way faster than he runs is no obstacle.
        const rel = pace - h.v * (h.c * fx + h.n * fz);
        if (rel < 1) continue;
        if (!clip(h, hx, hz, fx, fz, ROOM + 0.1, -4, 8)) continue;
        const t = (h.id === g.hull ? -20 : 0) + (seg.t1 < 0 ? -seg.t1 + 3 : Math.max(0, seg.t0));
        if (t < bt) { bt = t; best = h; b0 = seg.t0; b1 = seg.t1; }
      }
      if (best) {
        const h = best;
        const lat = (h.x - hx) * nx + (h.z - hz) * nz, E = breadth(h, nx, nz) + ROOM + 0.2;
        // Lateral place of the squad's middle, so mates mostly keep together.
        const mine = (hx - q.px) * nx + (hz - q.pz) * nz;
        // The side is kept as a direction on the ground, so it survives a change of course.
        if (g.hull === h.id) g.side = g.sx * nx + g.sz * nz < 0 ? -1 : 1;
        else {
          const from = (px - hx) * nx + (pz - hz) * nz;
          const lean = from - lat - mine * 0.6;
          g.side = Math.abs(lean) > 0.05 ? Math.sign(lean) : m.i ? 1 : -1;
          g.hull = h.id;
        }
        g.sx = nx * g.side; g.sz = nz * g.side;
        held = h.id;
        const need = lat + g.side * (E + Math.max(0, mine * g.side) * 0.8 + g.lane0);
        if (need * g.side > 0) {
          const ramp = clamp(Math.abs(need) * 1.4 + 1.5, 2.5, 7.5);
          const k = b0 > 0 ? ease(1 - b0 / ramp) : b1 < 0 ? ease(1 + b1 / Math.min(4, ramp)) : 1;
          x += nx * need * k; z += nz * need * k;
        }
      }
    }
    // Step out of the lane of a hull bearing down.
    for (const h of hulls) {
      const dir = h.v < 0 ? -1 : 1;
      // How fast it gains on him.
      const v = Math.abs(h.v) - (fx * h.c + fz * h.n) * dir * pace;
      if (v < 2.5) continue;
      const a = along(h, x, z) * dir, b = across(h, x, z);
      const reach = h.l + ROOM + 0.8 + Math.min(v, 10) * 0.7, wide = h.w + ROOM + (g.lane === h.id ? 0.6 : 0.2);
      if (a < -h.l || a > reach || Math.abs(b) > wide) continue;
      let side;
      if (g.lane === h.id) side = g.laneSide;
      else {
        const pb = across(h, px, pz);
        const drift = (fz * h.c - fx * h.n) * pace;
        side = (pb + drift * 0.5) < 0 ? -1 : 1;
        g.lane = h.id; g.laneSide = side;
      }
      const nb = side * (h.w + ROOM + 0.9);
      x = wx(h, a * dir, nb); z = wz(h, a * dir, nb);
      g.laneHeld = true;
    }
    if (!g.laneHeld) g.lane = null;
    g.laneHeld = false;
    if (!held) { g.hull = null; g.side = 0; }
    // Still inside a hull: stand beside it, on the side he is already on.
    let inside = null;
    for (let it = 0; it < 2; it++) for (const h of hulls) {
      if (gap(h, x, z) >= ROOM + 0.1) continue;
      const A = h.l + ROOM + 0.15, B = h.w + ROOM + 0.15;
      const a = along(h, x, z), b = across(h, x, z);
      let f;
      if (g.faceHull === h.id && it === 0) f = g.face;
      else {
        const pa = along(h, px, pz), pb = across(h, px, pz);
        const cost = [A - a + (A - pa) * 0.7, A + a + (A + pa) * 0.7, B - b + (B - pb) * 0.7, B + b + (B + pb) * 0.7];
        f = 0;
        for (let i = 1; i < 4; i++) if (cost[i] < cost[f]) f = i;
        if (it === 0) { g.faceHull = h.id; g.face = f; }
      }
      if (it === 0) inside = h.id;
      const na = f === 0 ? A : f === 1 ? -A : a, nb = f === 2 ? B : f === 3 ? -B : b;
      x = wx(h, na, nb); z = wz(h, na, nb);
    }
    if (!inside) g.faceHull = null;
    // Mates sent to the same spot stand a pace apart.
    if (m.i && (x !== hx || z !== hz)) for (let i = 0; i < m.i; i++) {
      const o = m.ss[i].dodge;
      if (!o || !o.on || !m.ss[i].holder.visible) continue;
      let dx = x - o.tx, dz = z - o.tz, d = Math.hypot(dx, dz);
      if (d >= 1.1) continue;
      if (d < 0.05) { dx = q.c; dz = -q.sn; d = 1; }
      x = o.tx + (dx / d) * 1.1; z = o.tz + (dz / d) * 1.1;
      for (const h of hulls) { const e = evict(h, x, z, ROOM + 0.15); x = e.x; z = e.z; }
    }
    g.tx = x; g.tz = z;
    goal.x = x; goal.z = z;
    return goal;
  }

  const CORNER = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const way = { x: 0, z: 0, round: false, left: 0 };

  /** The next point to head for on the way round whatever stands between. */
  function route(g, tx, tz) {
    const dx = tx - g.x, dz = tz - g.z, d = Math.hypot(dx, dz);
    way.x = tx; way.z = tz; way.round = false; way.left = d;
    if (d < 0.05) return way;
    let hit = null, ht = 2;
    for (const h of hulls) if (clip(h, g.x, g.z, dx, dz, ROOM * 0.6, 0, 1) && seg.t0 < ht) { ht = seg.t0; hit = h; }
    if (!hit) { g.turnHull = null; return way; }
    const h = hit, A = h.l + ROOM + 0.25 + g.lane0, B = h.w + ROOM + 0.25 + g.lane0;
    const pa = along(h, g.x, g.z), pb = across(h, g.x, g.z), ta = along(h, tx, tz), tb = across(h, tx, tz);
    const R = ROOM * 0.6;
    const sees = (a0, b0, a1, b1) => { const X = wx(h, a0, b0), Z = wz(h, a0, b0); return !clip(h, X, Z, wx(h, a1, b1) - X, wz(h, a1, b1) - Z, R, 0, 1); };
    let bestLen = 1e9, bestK = -1, bestS = 0;
    for (const s of [1, -1]) {
      for (let k = 0; k < 4; k++) {
        // Only start on a corner that lies onward in this sense.
        const ca = CORNER[k][0] * A, cb = CORNER[k][1] * B;
        if ((pa * cb - pb * ca) * s < -1e-6 && Math.hypot(ca - pa, cb - pb) > 0.3) continue;
        if (!sees(pa, pb, ca, cb)) continue;
        let len = Math.hypot(ca - pa, cb - pb), j = k, a = ca, b = cb;
        for (let n = 0; n < 3 && !sees(a, b, ta, tb); n++) {
          j = (j + s + 4) % 4;
          const na = CORNER[j][0] * A, nb = CORNER[j][1] * B;
          len += Math.hypot(na - a, nb - b); a = na; b = nb;
        }
        len += Math.hypot(ta - a, tb - b);
        if (hulls.length > 1) { const X = wx(h, ca, cb), Z = wz(h, ca, cb); for (const o of hulls) if (o !== h && gap(o, X, Z) < ROOM) len += 8; }
        // Stick with the way round already chosen unless it has become much longer.
        if (g.turnHull === h.id && s !== g.turn) len += 4;
        if (len < bestLen) { bestLen = len; bestK = k; bestS = s; }
      }
    }
    if (bestK < 0) { g.turnHull = null; return way; }
    g.turnHull = h.id; g.turn = bestS;
    let k = bestK;
    // Already at that corner: carry on to the next.
    if (Math.hypot(CORNER[k][0] * A - pa, CORNER[k][1] * B - pb) < 0.7) k = (k + bestS + 4) % 4;
    way.x = wx(h, CORNER[k][0] * A, CORNER[k][1] * B); way.z = wz(h, CORNER[k][0] * A, CORNER[k][1] * B);
    way.round = true; way.left = bestLen;
    return way;
  }

  /** Move one man round the hulls near his squad. True while he is off his place. */
  const extraHulls = [];
  // Only in the tank view. Poses baked for the flight view and the flight view itself never call it.
  const apartOn = () => !!D.FPApart && !!D.FPIdle.hulls && !D.FPIdle.held;
  const lineOn = () => !!D.FPClearLine && !!D.FPIdle.hulls && !D.FPIdle.held && D.FPClearLine.on;
  let apartNow = false, rimL = null, rimSlack = 0;
  function dodge(m, q, dt, fresh) {
    const c = q.c, sn = q.sn;
    const hx = q.px + m.homeX * c + m.homeZ * sn, hz = q.pz - m.homeX * sn + m.homeZ * c;
    const apart = apartNow && apartOn() && D.FPApart.on;
    if (!hulls.length && !(m.dodge && m.dodge.on) && !(apart && D.FPApart.meets(m, q, hx, hz))) return false;
    const g = dodger(m);
    const pace = Math.hypot(q.vx, q.vz);
    // Look ahead only along a steady course; shuffling in a fight has none.
    const course = Math.hypot(q.cx, q.cz);
    const fx = course > 1e-3 ? q.cx / course : 0, fz = course > 1e-3 ? q.cz / course : 0;
    const all = hulls.length;
    if (extraHulls.length) hulls.length -= extraHulls.length;
    const T = clearSpot(m, g, hx, hz, fx, fz, course > 3.5 ? Math.max(course, pace) : 0, q);
    if (hulls.length < all) for (let j = 0; j < extraHulls.length; j++) hulls.push(extraHulls[j]);
    if (apart && (g.on || T.x !== hx || T.z !== hz || (course <= 3.5 && (D.FPApart.dead > 0 && D.FPApart.onDead(hx, hz))))) {
      const P = D.FPApart.spot(m, g, T.x, T.z, g.on ? g.x : hx, g.on ? g.z : hz, course > 3.5);
      g.tx = T.x = P.x; g.tz = T.z = P.z;
    }
    const tx = T.x, tz = T.z, off = Math.hypot(tx - hx, tz - hz);
    if (!g.on) {
      const x = q.px + m.x * c + m.z * sn, z = q.pz - m.x * sn + m.z * c;
      let hit = off > 0.05 || (apart && D.FPApart.meets(m, q, x, z));
      if (!hit) for (const h of hulls) if (gap(h, x, z) < ROOM * 0.9) { hit = true; break; }
      if (!hit) return false;
      g.on = true; g.far = 0; g.cut = false; g.turnHull = null;
      if (apart) { g.rock = false; if (m.apart) { m.apart.jam = false; m.apart.n = 0; m.apart.back = 0; } }
      if (fresh) { g.x = tx; g.z = tz; g.vx = g.vz = g.fx = g.fz = 0; g.sp = 0; g.go = false; }
      else { g.x = x - q.dx; g.z = z - q.dz; g.vx = g.fx = q.vx; g.vz = g.fz = q.vz; g.sp = pace; g.go = q.moving; g.yaw = 0; }
    }
    const ox = g.x, oz = g.z;
    if (g.snug > 0) g.snug -= dt;
    if (dt > 0) {
      // Left far behind in a jam, he cuts through rather than lose his squad.
      const lag = Math.hypot(tx - g.x, tz - g.z);
      g.far = lag > 8 + rimSlack ? g.far + dt : Math.max(0, g.far - dt);
      let J = null;
      if (apart) {
        J = D.FPApart.dodge(m, q, g, T, dt, rimSlack);
        if (g.cut && lag < 1) { g.cut = false; g.far = 0; }
      } else {
        if (g.far > 1 || lag > 12) g.cut = true;
        if (g.cut && lag < 1) { g.cut = false; g.far = 0; }
      }
      const W = J && J.jam ? J : g.cut ? ((way.x = tx), (way.z = tz), (way.round = false), (way.left = lag), way) : route(g, tx, tz);
      let vx, vz;
      const rush = J ? J.rush : 0;
      const top0 = Math.max(8.8, pace + 2.4) + clamp(W.left - 4, 0, 5) * 0.7, top = rush ? Math.max(top0, Math.min(13.5, top0 + Math.min(2, rush))) : top0;
      if (W.round) {
        const dx = W.x - g.x, dz = W.z - g.z, d = Math.hypot(dx, dz) || 1;
        const v = Math.min(top, Math.max(pace + Math.min(3.5, W.left * 1.5), Math.min(7, W.left * 3)) + rush);
        vx = (dx / d) * v; vz = (dz / d) * v;
      } else {
        const ex = tx - q.vx * dt - g.x, ez = tz - q.vz * dt - g.z, e = Math.hypot(ex, ez);
        let k = 5;
        if (!q.moving) k = e > 1e-6 ? Math.min(7 + clamp(e - 4, 0, 5) * 0.7 + rush, e * 3.5 + 0.8) / e : 0;
        vx = q.vx + ex * k; vz = q.vz + ez * k;
        // A man standing still does not shuffle after every twitch of his spot.
        if (!q.moving && e < (g.go || off <= 0.05 ? 0.04 : 0.6) && !(apart && e > 0.04 && (D.FPApart.dead > 0 && D.FPApart.onDead(g.x, g.z, 0.6)))) vx = vz = 0;
      }
      // Keep a little room from other men while on the move.
      if (apart) { const P = D.FPApart.steer(m, g.x, g.z, vx, vz, W.left, dt, null, null, q.moving && !W.round && !g.lane ? q : null); vx = P.x; vz = P.z; }
      if (apart && rush && !W.round && q.moving && lag > 3) { const l = Math.hypot(vx, vz) || 1, k = Math.min(1 + rush / l, top / l); if (k > 1) { vx *= k; vz *= k; } }
      if (!(apart && rush > 2.2 && !W.round) && Math.hypot(vx, vz) > 1) for (const f of folk) {
        const dx = g.x - f.x, dz = g.z - f.z;
        if (dx > 1.2 || dx < -1.2 || dz > 1.2 || dz < -1.2 || f.m === m) continue;
        if (q.seen - f.at > 400 || f.m.gone) { folk.delete(f); continue; }
        const d = Math.hypot(dx, dz);
        if (d >= 1.2 || d < 1e-3) continue;
        const push = ((1.2 - d) * 6) / d;
        vx += dx * push; vz += dz * push;
      }
      const v = Math.hypot(vx, vz);
      let lim0 = top;
      g.pivot = false;
      // Setting off from a standstill, he turns before he runs.
      if (!q.moving && v > 0.5) {
        const miss = Math.abs(wrap(Math.atan2(-(vx * c - vz * sn), -(vx * sn + vz * c)) - m.yaw));
        lim0 = top * (1 - 0.75 * ease((miss - 0.6) / 1.2));
        g.pivot = miss > 0.8 && v > 1.5;
        if (D.FPAbout) lim0 = D.FPAbout.dodgePace(m, g, v, top, lim0, miss, W.left, dt);
      }
      if (v > lim0) { vx *= lim0 / v; vz *= lim0 / v; }
      g.wx = vx; g.wz = vz;
      let ax = vx - g.vx, az = vz - g.vz;
      const a = Math.hypot(ax, az), lim = (q.moving ? 28 : 36) * dt;
      if (a > lim) { ax *= lim / a; az *= lim / a; }
      g.vx += ax; g.vz += az;
      let sx = g.vx * dt, sz = g.vz * dt;
      if (!q.moving && !W.round && !(apart && Math.abs(m.apart.lat) > 0.3 && lag > 0.6)) {
        const e = Math.hypot(tx - g.x, tz - g.z);
        if (Math.hypot(sx, sz) > e) { sx = tx - g.x; sz = tz - g.z; }
      }
      g.x += sx; g.z += sz;
      const still = apart && !g.go && !q.moving && v <= 0.5;
      if (apart) D.FPApart.after(m, q, g, v, dt);
      // Hulls are solid. A hull that catches a man shoves him, but never throws him.
      let cx = g.x, cz = g.z, shove = 0;
      const room = J ? J.skin : ROOM;
      if (!g.cut) for (let it = 0; it < 2; it++) for (const h of hulls) {
        const o = evict(h, cx, cz, room);
        if (o.d > 0) { cx = o.x; cz = o.z; shove = Math.max(shove, Math.abs(h.v)); }
      }
      cx -= g.x; cz -= g.z;
      const cd = Math.hypot(cx, cz);
      if (cd > 1e-6) {
        // Stepping away from cover taken close against the plates, he eases out.
        const cap = (g.snug > 0 && shove < 2.5 ? 2.5 : Math.max(8, shove + 3)) * dt;
        if (cd > cap) { cx *= cap / cd; cz *= cap / cd; }
        g.x += cx; g.z += cz;
        // Slide along the skin.
        const ux = cx / Math.hypot(cx, cz), uz = cz / Math.hypot(cx, cz), into = g.vx * ux + g.vz * uz;
        if (into < 0) { g.vx -= ux * into; g.vz -= uz * into; }
      }
      if (rimL && rimL.length) D.FPApart.rim(m, g, ox, oz, rimL, dt);
      const kf = 1 - Math.exp(-dt * 16);
      g.fx += ((g.x - ox) / dt - g.fx) * kf; g.fz += ((g.z - oz) / dt - g.fz) * kf;
      g.sp = Math.hypot(g.fx, g.fz);
      // Facing in root space: along the way he is going, or means to go.
      const hx2 = g.sp > 1.5 || q.moving ? g.fx : g.wx, hz2 = g.sp > 1.5 || q.moving ? g.fz : g.wz;
      if (Math.hypot(hx2, hz2) > 0.3 && !still) g.yaw = Math.atan2(-(hx2 * c - hz2 * sn), -(hx2 * sn + hz2 * c));
      const now = Math.hypot(g.x - ox, g.z - oz) / dt;
      if (g.go) { if (g.sp < 0.4 && now < 0.4 && !g.pivot) g.go = false; }
      else if (g.sp > 0.6 || (now > 1.2 && Math.hypot(g.vx, g.vz) > 1) || g.pivot) g.go = true;
    }
    const left = Math.hypot(g.x - hx, g.z - hz);
    if (!rimL && off <= 0.05 && left < 0.08 && Math.hypot(g.vx - q.vx, g.vz - q.vz) < 2.5 && !(apart && D.FPApart.passing(m, dt))) {
      g.on = false; g.hull = null; g.side = 0; g.turnHull = null;
      m.x = m.tx = m.homeX; m.z = m.tz = m.homeZ; m.sp = 0;
      m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
      if (m.ss[0].at) m.ss[0].at.x = null;
      return false;
    }
    const X = g.x - q.px, Z = g.z - q.pz;
    m.x = m.tx = X * c - Z * sn; m.z = m.tz = X * sn + Z * c;
    m.sp = 0;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
    if (m.ss[0].at) m.ss[0].at.x = null;
    return true;
  }

  // ---------- keeping clear of stones ----------
  // D.FPDetour picks each man's way round the stones. He walks it in the same state
  // he uses round hulls, so gait, facing, rest and shots all follow. With a hull near,
  // the hull detour takes over and aims for the spot clear of stones.
  let rocks = null;
  let rockL = [];
  const rockNone = [], rockMates = [0, 0, 0, 0, 0, 0];
  let rockN = 0;

  function gatherRocks(q, terrain, game) {
    rocks = D.FPDetour ? D.FPDetour.read(terrain, 'ground', game) : null;
    rockN = 0;
    rockL = rocks ? D.FPDetour.about(rocks, q.near || (q.near = {}), q.px + q.vx * 0.3, q.pz + q.vz * 0.3, 9) : rockNone;
  }

  function skirt(m, q, dt, fresh, carried) {
    if (!rocks) return dodge(m, q, dt, fresh);
    const c = q.c, sn = q.sn;
    const hx = q.px + m.homeX * c + m.homeZ * sn, hz = q.pz - m.homeX * sn + m.homeZ * c;
    let W = m.rock;
    if (!W && !rockL.length) { if (rockN < 3) (rockMates[rockN * 2] = hx), (rockMates[rockN * 2 + 1] = hz), rockN++; return dodge(m, q, dt, fresh); }
    if (!W) W = m.rock = D.FPDetour.walker(Math.floor(m.ph));
    const g0 = m.dodge && m.dodge.on ? m.dodge : null;
    const apart = apartNow && apartOn() && D.FPApart.on;
    if (apart && !fresh && !g0 && (W.ox || W.oz || W.tx || W.tz)) {
      // Left over from before he went to cover or dodged home.
      D.FPDetour.reset(W);
      W.rx = W.rz = undefined;
    }
    const fromDodge = !!g0 && !g0.rock;
    if (fresh || fromDodge) {
      D.FPDetour.reset(W);
      if (g0) (W.ox = g0.x - hx + q.dx), (W.oz = g0.z - hz + q.dz);
      else if (carried) { const X = m.x - m.homeX, Z = m.z - m.homeZ; W.ox = X * c + Z * sn; W.oz = -X * sn + Z * c; }
    }
    if (apart && !fresh && fromDodge) {
      const most = rocks.K.roam * 1.4, far = Math.hypot(W.ox, W.oz);
      if (far > most - 0.3 && !(hulls.length && far < most - 0.05 && Math.hypot(g0.tx - g0.x, g0.tz - g0.z) < 1)) {
        // Further off than the way round stones reaches: he keeps dodging until he is within it.
        W.ox *= (most - 0.3) / far; W.oz *= (most - 0.3) / far;
        D.FPDetour.step(rocks, W, rockL, hx, hz, q.moving ? q.vx : 0, q.moving ? q.vz : 0, 0, false, rockMates, rockN);
        if (rockN < 3) (rockMates[rockN * 2] = hx + W.tx), (rockMates[rockN * 2 + 1] = hz + W.tz), rockN++;
        let ax = W.tx, az = W.tz;
        rimSlack = 3;
        if (hulls.length) {
          // Among hulls he makes for a spot on his own side, so that the way round them is shorter.
          const k = clamp((far - most) / 6, 0, 0.6);
          ax += (W.ox - ax) * k; az += (W.oz - az) * k;
          if (D.FPDetour.blocked(rockL, hx + ax, hz + az, 0.3)) { ax = W.tx; az = W.tz; }
          rimSlack = Math.hypot(ax - W.ox, az - W.oz);
        }
        const X = m.homeX, Z = m.homeZ;
        m.homeX = X + ax * c - az * sn; m.homeZ = Z + ax * sn + az * c;
        rimL = hulls.length && far > 8 ? rockNone : D.FPDetour.about(rocks, g0.rim || (g0.rim = {}), g0.x, g0.z, 4);
        if (m.apart) { if (!m.apart.back) D.FPApart.stats.handed++; m.apart.back += dt; }
        dodge(m, q, dt, fresh);
        rimL = null; rimSlack = 0;
        m.homeX = X; m.homeZ = Z;
        g0.rock = false;
        return true;
      }
      if (m.apart) m.apart.back = 0;
      // He carries on at the pace he had.
      const wx = g0.vx - (q.moving ? q.vx : 0), wz = g0.vz - (q.moving ? q.vz : 0), wl = Math.hypot(wx, wz), k = wl > 5 ? 5 / wl : 1;
      W.vx = wx * k; W.vz = wz * k;
    }
    const ox = W.ox, oz = W.oz;
    D.FPDetour.step(rocks, W, rockL, hx, hz, q.moving ? q.vx : 0, q.moving ? q.vz : 0, dt, fresh && !carried, rockMates, rockN);
    if (rockN < 3) (rockMates[rockN * 2] = hx + W.tx), (rockMates[rockN * 2 + 1] = hz + W.tz), rockN++;
    const off = W.ox !== 0 || W.oz !== 0;
    if (hulls.length || fromDodge) {
      if (!off) return dodge(m, q, dt, fresh);
      const X = m.homeX, Z = m.homeZ;
      m.homeX = X + W.ox * c - W.oz * sn; m.homeZ = Z + W.ox * sn + W.oz * c;
      const aside = dodge(m, q, dt, fresh);
      m.homeX = X; m.homeZ = Z;
      if (aside) { m.dodge.rock = false; return true; }
    }
    if (!off && !hulls.length && apart && D.FPApart.meets(m, q, hx, hz)) W.ox = 0.001;
    else if (!off) {
      if (g0 && g0.rock) {
        g0.on = g0.rock = false; g0.go = false;
        m.x = m.tx = m.homeX; m.z = m.tz = m.homeZ; m.sp = 0;
        m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
        if (m.ss[0].at) m.ss[0].at.x = null;
      }
      return false;
    }
    const g = dodger(m);
    if (!g.on) { g.on = true; g.far = 0; g.cut = false; g.hull = g.turnHull = g.faceHull = null; g.go = q.moving; g.yaw = 0; g.sp = Math.hypot(q.vx, q.vz); g.fx = q.vx; g.fz = q.vz; }
    g.rock = true; g.pivot = false;
    if (apart) { g.cut = false; g.far = 0; D.FPApart.skirt(m, q, W, hx, hz, dt); }
    g.x = hx + W.ox; g.z = hz + W.oz; g.tx = hx + W.tx; g.tz = hz + W.tz;
    if (dt > 0) {
      const svx = (W.ox - ox) / dt, svz = (W.oz - oz) / dt, side = Math.hypot(svx, svz);
      g.vx = q.vx + svx; g.vz = q.vz + svz;
      const kf = 1 - Math.exp(-dt * 12);
      g.fx += (g.vx - g.fx) * kf; g.fz += (g.vz - g.fz) * kf;
      g.sp = Math.hypot(g.fx, g.fz);
      const left = Math.hypot(W.tx - W.ox, W.tz - W.oz);
      if (q.moving) g.go = true;
      else if (g.go) { if (g.sp < 0.4 && side < 0.5 && left < 0.3) g.go = false; }
      else if (side > 0.8 && left > 0.25) g.go = true;
      if (g.sp > 0.5) g.yaw = Math.atan2(-(g.fx * c - g.fz * sn), -(g.fx * sn + g.fz * c));
    }
    const X = g.x - q.px, Z = g.z - q.pz;
    m.x = m.tx = X * c - Z * sn; m.z = m.tz = X * sn + Z * c;
    m.sp = 0;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
    if (m.ss[0].at) m.ss[0].at.x = null;
    return true;
  }

  /** Whether a stroll from where he stands to (tx, tz) in root space crosses a stone. */
  function stony(m, tx, tz) {
    const q = m.ss[0].squadIdle;
    if (!rocks || !rockL.length || !q) return false;
    const c = q.c, sn = q.sn;
    return !D.FPDetour.clear(rockL, q.px + m.x * c + m.z * sn, q.pz - m.x * sn + m.z * c, q.px + tx * c + tz * sn, q.pz - tx * sn + tz * c, rocks.K.rest);
  }

  // ---------- shots at men who have stepped aside ----------

  const marked = []; // squads with a man off his place
  const shells = new Map(); // projectile -> { q, i, s }
  const shift = { x: 0, z: 0 };
  const offBy = (m) => (m.dodge && m.dodge.on && m.s.holder.visible ? Math.hypot(m.x - m.homeX, m.z - m.homeZ) : 0);

  /** The man of squad q a shot should find: the one who feels the hit, if he is aside. */
  function pick(q, next) {
    const ss = q.ss, n = ss.length;
    let i = n > 1 && ss[1].holder.visible ? (((q.hits || 0) - (next ? 0 : 1) + n) % n) : 0;
    if (offBy(ss[i].idle) > 0.3) return i;
    for (let j = 0; j < n; j++) if (offBy(ss[j].idle) > offBy(ss[i].idle)) i = j;
    return i;
  }

  /** How far to move a shot at squad q so that it finds man i. Eases out as he falls back in. */
  function shiftTo(q, i) {
    const m = q.ss[i].idle, k = q.on ? ease(offBy(m) / 0.25) : 0;
    if (k <= 0) return null;
    shift.x = (m.x * q.c + m.z * q.sn) * k; shift.z = (-m.x * q.sn + m.z * q.c) * k;
    return shift;
  }

  function squadAt(x, z) {
    let best = null, bd = 1.2;
    const now = performance.now();
    for (let i = marked.length - 1; i >= 0; i--) {
      const q = marked[i];
      const dead = q.u.hp <= 0;
      if (dead && !q.died) q.died = now;
      if (!q.on || (dead ? now - q.died > 1000 : !q.ss.some((s) => offBy(s.idle) > 0))) { q.marked = false; marked.splice(i, 1); continue; }
      const d = Math.hypot(q.u.x * 10 - x, q.u.y * 10 - z);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  /**
   * The view has dropped the models of a squad that still lives, as when the player leaves it.
   * Nothing else would ever let go of its record, and on the next visit that stale record
   * would be found ahead of the squad's new one.
   */
  function forget(q) {
    if (q.cover && q.ss) D.FPCover.forget(q, q.ss);
    if (!q.marked || q.u.hp <= 0) return;
    q.marked = false;
    marked.splice(marked.indexOf(q), 1);
    for (const [id, e] of shells) if (e.q === q) shells.delete(id);
  }

  // ---------- the world around ----------

  const world = { fights: [], by: null, left: 0 };

  /** One look over the battlefield every half second, paced by whichever squad asks first. */
  function survey(game, q, dt) {
    if (world.by && world.by !== q && world.by.seen > (D.FPIdle.held || performance.now()) - 1000) return;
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
    q.threat = best;
    if (best < 1e9) {
      q.alert = 8;
      const X = D.FPFrame.toWorldX(bx) - root.position.x, Z = D.FPFrame.toWorldZ(by) - root.position.z;
      const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y);
      q.tx = X * c - Z * s; q.tz = X * s + Z * c;
    }
  }

  // What D.FPShock borrows to move and pose a man.
  const SHOCK = { three: () => T, K: () => K, rot, place, solve, gunFrame, keepPose, dodger, tip, reachTo, stride, PARENT };

  // What D.FPTrigger borrows to give the recoil to the man who fires.
  const TRIGGER = { recoil, later, loosed, rr };

  D.FPIdle = {
    three: null,
    prone: true, // men go to ground and run low under fire, where hulls are known
    held: 0, // a clock held still while poses are baked over several frames (js/fp/airfight.js)
    hulls: null, // crowd of drawn hulls (D.FPDrive.crowd) that men keep clear of
    init(three) { D.FPIdle.three = three; },

    /** Animate one squad. Stands in for D.FPSoldiers.update on each of its men. */
    update(ss, dt, speed, aiming, u, game, root, terrain, dist) {
      const lead = ss[0];
      if (D.FPFall) D.FPFall.watch(ss, u, game);
      const kept = !!lead.farLife;
      if (!kept && dist > FAR + (lead.squadIdle && lead.squadIdle.on ? 6 : 0)) {
        if (lead.squadIdle && lead.squadIdle.on) {
          lead.squadIdle.on = lead.squadIdle.aside = false;
          const q0 = lead.squadIdle;
          if (q0.muzzle && q0.mzy !== undefined) q0.muzzle.position.y = q0.mzy;
          leaveNear(ss, lead.squadIdle, root);
        }
        if (D.FPDetour) { const A = afarOf(ss, root); if (A.rocks === undefined) Object.assign(A, { rocks: D.FPDetour.read(terrain, 'ground', game), vx: A.vx || 0, vz: A.vz || 0 }); }
        holdAfar(ss, root, lead.afar && lead.afar.paced ? 0 : Math.min(dt, 0.25));
        for (const s of ss) D.FPSoldiers.update(s, dt, speed, aiming);
        return;
      }
      if (!K) setup(lead);
      let q = lead.squadIdle;
      const fresh = !q || !q.on;
      if (!q) {
        q = lead.squadIdle = { on: true, busy: false, alert: 0, tx: 0, tz: -10, scan: 0, hp: u.hp, order: u.order, since: 0, still: 0, yaw: root.rotation.y, px: root.position.x, pz: root.position.z, mx: 0, mz: 0, seen: 0 };
        ss.forEach((s, i) => make(s, i, ss));
        comeNear(ss, q, root);
      }
      if (!q.on) { q.cd = undefined; q.yaw = root.rotation.y; q.px = root.position.x; q.pz = root.position.z; q.swung = 0; comeNear(ss, q, root); }
      q.on = true;
      if (fresh) q.fought = q.fired = undefined;
      dt = Math.min(dt, 0.25);
      const swing = wrap(root.rotation.y - q.yaw);
      if (swing) holdGround(ss, q, swing);

      q.alert = Math.max(0, q.alert - dt);
      q.seen = D.FPIdle.held || performance.now();
      survey(game, q, dt);
      if ((q.scan -= dt) <= 0) { q.scan = rr(0.4, 0.6) * (kept && dist > FAR ? 2 : 1); danger(q, u, game, root); }
      if (u.hp < q.hp - 0.01 || aiming) q.alert = 8;
      q.fight = engaged(q, u, game, aiming, dt);
      q.hurtNow = u.hp < q.hp - 0.01 ? q.hp - u.hp : 0;
      feel(ss, q, u, game, root, q.hurtNow, dt);
      q.hp = u.hp;

      const moving = (q.moving = speed > 0.2);
      const turned = Math.abs(wrap(root.rotation.y - q.yaw) + (q.swung || 0)) > 0.02;
      q.swung = 0;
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
      q.busy = moving || aiming || ordered || q.still < 0.6 || (q.fight && !moving);

      const near = dist < NEAR;
      q.c = c; q.sn = sn; q.dx = X; q.dz = Z;
      if (fresh || q.vx === undefined) { q.vx = q.vz = q.cx = q.cz = 0; }
      if (dt > 0) {
        const kv = 1 - Math.exp(-dt * 10);
        let vx = X / dt, vz = Z / dt;
        const v = Math.hypot(vx, vz);
        if (v > 14) { vx *= 14 / v; vz *= 14 / v; }
        q.vx += (vx - q.vx) * kv; q.vz += (vz - q.vz) * kv;
        const kc = 1 - Math.exp(-dt * 4);
        q.cx += (vx - q.cx) * kc; q.cz += (vz - q.cz) * kc;
        if (!moving && Math.hypot(q.vx, q.vz) < 0.3) q.vx = q.vz = 0;
      }
      gatherHulls(root, game);
      gatherRocks(q, terrain, game);
      // What men do in a fight does not hang on how far off they are seen from.
      const life = kept ? Math.min(dist, KEPT) : dist;
      q.kept = kept;
      q.ter = terrain; q.dist = life;
      if (proneOn()) { if (fresh) { q.pseq = undefined; q.heat = 0; } underFire(ss, q, u, q.hurtNow, dt); }
      apartNow = apartOn() && D.FPApart.squad(ss, q, hulls, rockL, folk, game);
      if (D.FPCover) D.FPCover.squad(ss, q, u, game, hulls, rockL, folk, dt, fresh, dodger, dist);
      if (D.FPShock) D.FPShock.squad(ss, q, u, game, hulls, rockL, folk, dt, fresh, SHOCK, dist);
      if (lineOn()) D.FPClearLine.squad(ss, q, u, game, root, hulls, rockL, folk, dt, fresh, dist);
      if (D.FPTrigger) D.FPTrigger.squad(ss, q, u, game, root, dt, fresh, TRIGGER);
      if (D.FPAbout) { D.FPAbout.squad(hulls, SHOCK); if (fresh) for (const s of ss) D.FPAbout.reset(s.idle); }
      if (apartNow) {
        if (fresh) for (const s of ss) D.FPApart.reset(s.idle);
        const had0 = hulls.length;
        for (let i = 0; i < ss.length; i++) {
          const I = ss[i].idle, g = I.dodge;
          if (!g || !g.on || Math.max(Math.abs(g.x - q.px), Math.abs(g.z - q.pz)) < 9 || I.plant || (I.cover && (I.cover.on || I.cover.back)) || (I.shock && I.shock.held)) continue;
          probe.x = g.x; probe.z = g.z;
          for (const h of D.FPIdle.hulls.gather(probe)) {
            if (h.unit && h.unit.hp <= 0) continue;
            let had = false;
            for (let j = 0; j < hulls.length && !had; j++) had = hulls[j].id === h;
            if (!had) obstacle(h, h.x, h.z, h.heading, h.hl, h.hw, h.type, h.speed || 0);
          }
        }
        extraHulls.length = 0;
        for (let j = had0; j < hulls.length; j++) extraHulls.push(hulls[j]);
        hulls.length = had0;
      } else extraHulls.length = 0;
      q.aside = false;
      let away = false;
      for (const s of ss) {
        const m = s.idle;
        if (!s.holder.visible) {
          if (m.w > 0 || m.posed) { restore(m); home(m); m.down = false; }
          calm(m);
          if (m.shock && (m.shock.on || m.shock.held)) D.FPShock.reset(m);
          if (m.dodge && m.dodge.on) home(m);
          continue;
        }
        restore(m);
        const shel = (!!m.shock && D.FPShock.move(m, q, dt)) || (!!q.cover && D.FPCover.move(m, q, dt));
        if (!shel && extraHulls.length) for (let j = 0; j < extraHulls.length; j++) hulls.push(extraHulls[j]);
        const aside = shel || skirt(m, q, dt, fresh, fresh && !!lead.afar && !!lead.afar.walked);
        if (!shel && extraHulls.length) hulls.length -= extraHulls.length;
        // A way round stones rides along with the root, so distant squads keep their sparser pace.
        if (aside && m.dodge.go && !m.dodge.rock && !shel) q.aside = true;
        if (aside) away = true;
        stepMan(m, dt, q, near);
        if (D.FPIdle.hulls) note(m, q);
        const was = s.cur;
        // The man whose muzzle flashes keeps his rifle up while he is firing.
        if (s === lead && aiming && q.clock - q.shotAt < 5 && s.cur !== 'rifle-reload' && (s.still + dt * m.rate) % 9 > 6.2) s.still = 0;
        const runs = aside ? m.dodge.go : moving;
        fightStep(m, dt, q, runs, life, fresh);
        const fights = !!m.fight && m.fight.w > 0;
        // Under the fighting pose the clip stays on the aim.
        if (fights && !runs && (s.still + dt * m.rate) % 9 > 6.2) s.still = 0;
        D.FPSoldiers.update(s, runs ? dt : dt * m.rate, aside ? (runs ? Math.max(0.3, m.dodge.sp) : 0) : speed, aiming || (fights && !runs));
        // Mates setting off together do not march in step.
        if (s.cur !== was) { const a = s.actions[s.cur]; a.time = rnd() * a.getClip().duration; }
        standOn(m, q, terrain, dist);
        footing(m, dt, runs);
        if (m.w > 0) apply(m);
        strideLife(m, dt, runs, q, aiming, life);
        rush(m, rushStep(m, dt, q, runs, life));
        leadTurn(m, dt, q);
        if (fights) fightApply(m);
        if (D.FPAbout && m.about) D.FPAbout.pose(m, q, dt, runs, dist);
        react(m, dt, q);
        if (m.shock && m.shock.on) D.FPShock.pose(m, q, dt);
        if (D.FPGrip && s.grip && (s.grip.on || dist < 130)) {
          // Which hands hold the rifle, for the fingers drawn round it.
          const F = m.fight, fk = fights && F.k > 0 ? F.k : 0, iw = m.w > 0 ? ease(m.w) : 0;
          const l = lerp(1, Math.max(m.P[C.onGun], m.rest === 'sit' ? m.P[C.hold + 1] : 0), iw), r = lerp(1, 1 - ((F && F.offR) || 0), fk);
          D.FPGrip.step(s, dt, lerp(l, 1 - ((F && F.offL) || 0), fk) * (m.shock && m.shock.on ? 1 - m.shock.offL : 1), r, 1 - r);
        }
      }
      q.pre = 0;
      if (lead.afar) lead.afar.walked = true;
      if (away && !q.marked) {
        for (let i = marked.length - 1; i >= 0; i--) { const o = marked[i]; if (o.game !== game || !o.on || (o.u.hp <= 0 && q.seen - o.seen > 2000) || (o.u.hp > 0 && !o.ss.some((e) => offBy(e.idle) > 0))) { o.marked = false; marked.splice(i, 1); } }
        q.marked = true; q.u = u; q.ss = ss; q.game = game; marked.push(q);
        if (!q.watched) { q.watched = true; root.addEventListener('removed', () => forget(q)); } }
      // Shots leave from where the first man stands.
      if (q.muzzle === undefined) {
        q.muzzle = root.getObjectByName('muzzle') || null;
        if (q.muzzle) { q.mzx = q.muzzle.position.x - lead.idle.slotX; q.mzz = q.muzzle.position.z - lead.idle.slotZ; }
      }
      if (q.muzzle) flashAt(q, lead);
      if (lead.at && lead.at.x === null) D.FPSoldiers.plant(ss, root, terrain, dist);
      if (q.trig && D.FPTrigger) D.FPTrigger.posed(ss, q, dt);
    },

    /**
     * Every frame, also between the sparser updates of distant squads: hold each
     * man on his ground while the root turns under him.
     */
    steady(ss, root, dt) {
      const lead = ss[0], q = lead.squadIdle;
      if (q && q.on) {
        const swing = wrap(root.rotation.y - q.yaw);
        if (!swing) return;
        holdGround(ss, q, swing);
        q.swung = (q.swung || 0) + swing;
        q.yaw = root.rotation.y;
        q.c = Math.cos(q.yaw); q.sn = Math.sin(q.yaw);
        if (q.muzzle) flashAt(q, lead);
        return;
      }
      holdAfar(ss, root, Math.max(0, Math.min(dt, 0.25)));
      lead.afar.paced = true;
    },

    /** A squad long out of range starts over in whatever stance it would be in. */
    renew(ss, root) {
      const q = ss[0].squadIdle;
      if (!q || !q.on) return;
      q.on = q.aside = false; q.pre = 0;
      leaveNear(ss, q, root);
    },

    /** On a frame a distant squad skips its update. */
    carryOn(ss, root, dt) {
      const q = ss[0].squadIdle;
      if (q && q.on) carryOn(ss, q, root, dt);
    },

    /** Shift (x, z) for a shell in flight at unit u, or null. */
    shellAt(s, u) {
      if (!marked.length && !shells.size) return null;
      let e = shells.get(s.id);
      if (!e) {
        const q = marked.find((o) => o.u === u);
        if (!q) return null;
        if (shells.size > 32) shells.delete(shells.keys().next().value);
        shells.set(s.id, (e = { q, s, i: pick(q, true) }));
      }
      if (offBy(e.q.ss[e.i].idle) < 0.25) e.i = pick(e.q, true);
      return shiftTo(e.q, e.i);
    },

    /** Where the men of enemy squad u are drawn, off its place, into `out` as [x, z, ...]. Returns how many. */
    drawnAt(u, out) {
      for (let i = 0; i < marked.length; i++) {
        const q = marked[i];
        if (q.u !== u || !q.on) continue;
        let n = 0;
        for (let j = 0; j < q.ss.length && n < 4; j++) {
          const s = q.ss[j], o = s.holder.visible && s.idle ? shiftTo(q, j) : null;
          if (o) { out[n * 2] = o.x; out[n * 2 + 1] = o.z; n++; }
        }
        return n;
      }
      return 0;
    },
    /** Where the next round at enemy squad u will strike, off its place. */
    nextAt(u) { for (let i = 0; i < marked.length; i++) if (marked[i].u === u && marked[i].on) return shiftTo(marked[i], pick(marked[i], true)); return null; },
    /** Shift (x, z) that brings a shot landing at world (x, z) onto the drawn man, or null. peek leaves a landed shell on record. */
    shotAt(x, z, peek) {
      if (!marked.length && !shells.size) return null;
      for (const [id, e] of shells) {
        const live = e.q.game.projectiles;
        if (live && live.includes(e.s)) continue;
        if (Math.hypot(e.s.tx * 10 - x, e.s.ty * 10 - z) < 0.5) { if (!peek) shells.delete(id); return shiftTo(e.q, e.i) || shiftTo(e.q, pick(e.q, false)); }
      }
      const q = squadAt(x, z);
      return q && shiftTo(q, pick(q, false));
    },

    /** Hand the bones back to the mixer, as before a fall. */
    release(s) {
      const m = s.idle;
      if (!m) return;
      m.gone = true;
      if (D.FPCover) D.FPCover.reset(m);
      if (m.shock) D.FPShock.reset(m);
      if (D.FPAbout) D.FPAbout.reset(m);
      if (apartOn()) { D.FPApart.fell(m); D.FPApart.reset(m); }
      if (m.cl && lineOn()) D.FPClearLine.reset(m);
      if (m.folk) folk.delete(m.folk);
      easeOut(m); restore(m); unmount(m); calm(m);
      m.w = 0; m.low = 0;
      dropFight(m);
    },

    /** For inspection: hold a fighting man in one stance, and start what he does between shots. */
    drill(s, kind, act) {
      if (!s.idle) return;
      const F = fighter(s.idle);
      if (kind === 'prone' || kind === 'dive') {
        const G = proneOf(s.idle, F);
        F.pin = F.want = F.w > 0 ? F.to : 'stand'; F.wait = 0;
        goDown(s.idle, F, 0, kind === 'dive'); G.pin = G.keep = true;
        if (kind === 'dive') G.hug = 1.6;
      } else if (kind) {
        if (F.gnd && (F.gnd.pin || kind !== 'any')) F.gnd.pin = F.gnd.want = F.gnd.keep = false;
        F.pin = kind === 'any' ? null : kind; if (F.pin) { F.want = F.pin; F.wait = 0; }
      }
      if (act) { F.act = null; F.next = act; F.ndur = act === 'reload' ? 1.9 : act === 'bolt' ? 1.1 : 1.3; F.since = 1; F.stay = 99; }
    },

    /** For inspection: put a man straight into an action or resting posture. */
    force(s, what) {
      const m = s.idle;
      if (!m) return;
      m.hold = true; m.w = 1; m.calm = 99;
      if (['sit', 'lounge', 'kneel', 'crouch'].includes(what)) { settle(m, what); m.down = true; m.low = 1; m.yaw = m.tyaw; }
      else if (HOLDS.includes(what)) { m.how = what; m.down = false; m.low = 0; m.rest = null; m.act = null; }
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
