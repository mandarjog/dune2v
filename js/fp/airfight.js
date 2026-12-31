/* global Dune2 */
/**
 * Infantry in a firefight, seen from the ornithopter. Each man of a squad takes
 * his own stance (standing, crouched, kneeling or prone), handles his rifle
 * between shots, throws himself down or ducks near a shell burst, runs low under
 * fire, shifts about while waiting and falls the way the killing blow sends him.
 *
 * The poses are taken once from the soldiers of the tank view (js/fp/idle.js and
 * js/fp/fall.js) and kept in one table on the GPU. Near and far figures are both
 * posed from that table by the same state, so a change of detail moves nothing.
 * Presentation only; the command view and the tactical inset never come here.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
  const NB = 17, STRIDE = (NB + 2) * 12, TILE = 10;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const sm = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
  const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
  const hash = (id, k) => Math.abs(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453) % 1;

  // ---------- what a man can be doing ----------
  const STANCES = ['stand', 'crouch', 'kneel', 'heel'];
  const ACTS = ['bolt', 'peer', 'reload'];
  const IDLES = ['low', 'port', 'cradle', 'ground', 'trail'];
  const HABITS = ['scan', 'check', 'helmet', 'stretch'];
  const RESTS = ['sit', 'restKneel'];
  const WAYS = 2; // ways of lying down
  // Falls: [name, kind, direction in the man's frame (0 ahead, PI behind), speed]
  const FALLS = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) FALLS.push(['shot' + i + j, 'shot', (i * Math.PI) / 3, 0]);
  for (let i = 0; i < 6; i++) FALLS.push(['blast' + i, 'blast', (i * Math.PI) / 3 + 0.26, 0]);
  for (let i = 0; i < 6; i += 3) FALLS.push(['blast' + i + 'b', 'blast', (i * Math.PI) / 3 - 0.2, 0]);
  FALLS.push(['dive0', 'dive', 0, 4], ['dive1', 'dive', 0, 4], ['dive2', 'dive', 0, 4]);
  for (let i = 0; i < WAYS; i++) FALLS.push(['slump' + i, 'slump', 0, 0]);

  /** The table's layout without its poses, for tests and as the shape the baker fills. */
  function nominal() {
    const clips = {};
    const add = (n, dur, o) => (clips[n] = Object.assign({ name: n, at: 0, n: 2, dur, once: true, hip: 0.9, head: 1.55, lie: 0, cx: 0, cz: 0, tip: [0, 1.4, -0.9] }, o));
    const H = { stand: [0.87, 1.5, 0, 1.38], crouch: [0.7, 1.28, 0.1, 1.15], kneel: [0.52, 1.1, 0.2, 0.98], heel: [0.45, 0.98, 0.25, 0.86] };
    for (const s of STANCES) {
      const [hip, head, lie, ty] = H[s], o = { hip, head, lie, tip: [0, ty, -0.95] };
      add(s, 0.3, o);
      for (const a of ACTS) add(s + ':' + a, a === 'reload' ? 1.9 : 1.2, o);
    }
    for (let i = 0; i < WAYS; i++) {
      add('way' + i, 1, { hip: 0.16, head: 0.38, lie: 1, tip: [0, 0.25, -1.3], way: true });
      add('hug' + i, 0.3, { hip: 0.15, head: 0.25, lie: 1, tip: [0, 0.2, -1.3] });
      add('prone' + i + ':bolt', 1.2, { hip: 0.16, head: 0.38, lie: 1, tip: [0, 0.25, -1.3] });
      add('prone' + i + ':peer', 1.3, { hip: 0.16, head: 0.38, lie: 1, tip: [0, 0.25, -1.3] });
    }
    add('duck', 0.3, { hip: 0.42, head: 0.8, lie: 0.3, tip: [0, 0.6, -0.8] });
    for (const s of IDLES) add('idle:' + s, 1, { hip: 0.9, head: 1.55 });
    for (const s of HABITS) add('habit:' + s, 1, { hip: 0.9, head: 1.55 });
    add('sit:way', 1, { hip: 0.15, head: 0.8, lie: 0.5, seat: true }); add('restKneel:way', 1, { hip: 0.5, head: 1.1, lie: 0.2, seat: true });
    add('sit', 1, { hip: 0.15, head: 0.8, lie: 0.5 }); add('restKneel', 1, { hip: 0.5, head: 1.1, lie: 0.2 });
    add('run', 0.79, { once: false, hip: 0.85, head: 1.4 }); add('rush', 0.79, { once: false, hip: 0.7, head: 1.12 });
    add('run2', 0.79, { once: false, hip: 0.85, head: 1.4 }); add('rush2', 0.79, { once: false, hip: 0.7, head: 1.12 });
    for (const [n, kind, a] of FALLS) {
      const go = kind === 'blast' ? 1.8 : kind === 'dive' ? 2 : kind === 'slump' ? 0.05 : 0.7;
      // In the drawn frame the man faces -z.
      const dx = -Math.sin(a), dz = -Math.cos(a);
      add(n, 1.2, { kind, dx, dz, go, land: 0.6, hip: 0.15, head: 0.15, lie: 1, cx: dx * go, cz: dz * go, hip0: kind === 'slump' ? 0.16 : 0.87 });
    }
    if (D.AirShock) D.AirShock.nominal(clips);
    if (D.AirAbout) D.AirAbout.nominal(clips);
    return clips;
  }

  // ---------- baking ----------
  let THREE = null, lib = null, failed = false, bakeMs = 0;

  function* bake(owner) {
    const clips = nominal(), rows = [], meta = [];
    const I = D.FPIdle;
    const m4 = new THREE.Matrix4(), inv = new THREE.Matrix4(), pre = new THREE.Matrix4(), v3 = new THREE.Vector3();
    const put = (out, o, e) => { for (let r = 0; r < 3; r++) { out[o + r * 4] = e[r]; out[o + r * 4 + 1] = e[4 + r]; out[o + r * 4 + 2] = e[8 + r]; out[o + r * 4 + 3] = e[12 + r]; } };
    let made = 0, gunLen = 0.8, posing = null;

    /** A private soldier on level ground, driven as in the tank view. */
    function* actor(order) {
      const s = D.FPSoldiers.create(owner, 'infantry');
      s.holder.scale.set(1, 1, 1); s.holder.rotation.y = 0; s.still = 1;
      const root = new THREE.Group(); root.add(s.holder);
      const X = -4000 - made++ * 60, Z = -4000;
      root.position.set(X, 0, Z);
      const u = { id: -made, type: 'infantry', x: X / TILE, y: Z / TILE, hp: 400, hpMax: 400, owner, order: order || null, weapon: { cooldownLeft: 0 }, facing: 0 };
      const A = { s, root, ss: [s], u, game: { units: [u], speedMult: 1, fx: [], projectiles: [], buildings: [] }, ter: { heightAt: () => 0 } };
      A.body = s.model.getObjectByName('soldierBody'); A.helm = s.model.getObjectByName('helmet');
      A.bones = BONES.map((n) => s.model.getObjectByName(n));
      A.step = (dt, aim = true, speed = 0) => {
        u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - dt);
        root.position.z -= speed * dt; u.y = root.position.z / TILE;
        I.update(A.ss, dt, speed, aim, u, A.game, root, A.ter, 10);
      };
      A.run = function* (secs, aim = true, speed = 0, dt = 0.05) { for (let t = 0, n = 0; t < secs - 1e-6; t += dt) { A.step(dt, aim, speed); if (++n % 6 === 0) yield; } };
      A.done = () => { I.release(s); s.mixer.stopAllAction(); posing = null; };
      posing = A;
      yield;
      A.step(0.02, !!order);
      const m = s.idle; m.homeYaw = m.yaw = m.tyaw = 0;
      yield;
      return A;
    }
    const calmF = (F) => { F.sway = F.swayTo = 0; F.swayIn = 99; F.aimX = F.aimY = F.aimTX = F.aimTY = 0; F.stay = 99; };

    /** The pose now on the actor, in the frame of his holder. */
    function grab(A, gun) {
      A.root.updateMatrixWorld(true);
      inv.copy(A.s.holder.matrixWorld).invert();
      const B = A.body, sk = B.skeleton;
      sk.update();
      pre.multiplyMatrices(inv, B.matrixWorld).multiply(B.bindMatrixInverse);
      const row = new Float32Array(STRIDE);
      for (let b = 0; b < NB; b++) put(row, b * 12, m4.fromArray(sk.boneMatrices, b * 16).premultiply(pre).multiply(B.bindMatrix).elements);
      put(row, NB * 12, m4.multiplyMatrices(inv, A.helm.matrixWorld).elements);
      put(row, (NB + 1) * 12, (gun || m4.multiplyMatrices(inv, A.s.rifle.matrixWorld)).elements);
      const at = (b) => v3.setFromMatrixPosition(A.bones[b].matrixWorld).applyMatrix4(inv).toArray();
      const tip = v3.set(0, 0.07, gunLen).applyMatrix4(A.s.rifle.matrixWorld).applyMatrix4(inv).toArray();
      const hip = at(0), head = at(4), f0 = at(13), f1 = at(16);
      const feet = [(f0[0] + f1[0]) / 2, (f0[1] + f1[1]) / 2, (f0[2] + f1[2]) / 2];
      return { row, hip, head, feet, tip, b: [(head[0] + feet[0]) / 2, (head[2] + feet[2]) / 2, Math.hypot(head[0] - feet[0], head[2] - feet[2]), Math.atan2(head[0] - feet[0], head[2] - feet[2])] };
    }
    const joints = (A) => ({ from: A.bones.map((b) => b.quaternion.clone()), fromP: A.bones[0].position.clone() });
    function keep(name, list, o, end) {
      const c = clips[name], e = end || list[list.length - 1];
      c.at = rows.length; c.n = list.length;
      for (const g of list) { rows.push(g.row); meta.push({ b: g.b, tip: g.tip, head: g.head, hip: g.hip }); }
      c.hip = e.hip[1]; c.head = e.head[1]; c.tip = e.tip;
      c.cx = (e.head[0] + e.feet[0]) / 2; c.cz = (e.head[2] + e.feet[2]) / 2;
      c.len = Math.hypot(e.head[0] - e.feet[0], e.head[2] - e.feet[2]);
      c.axis = Math.atan2(e.head[0] - e.feet[0], e.head[2] - e.feet[2]);
      Object.assign(c, o);
      return c;
    }
    const mixRow = (a, b, k) => { const row = new Float32Array(STRIDE); for (let i = 0; i < STRIDE; i++) row[i] = a.row[i] + (b.row[i] - a.row[i]) * k; return Object.assign({}, k < 0.5 ? a : b, { row }); };

    /** What he does between shots, leaving from and coming back to `base`. */
    function* act(A, name, what, base, n = 10) {
      I.drill(A.s, null, what);
      const F = A.s.idle.fight; calmF(F);
      A.step(0.02);
      const dur = F.dur, list = [base];
      for (let i = 1; i < n - 1; i++) {
        yield* A.run(dur / (n - 1), true, 0, dur / (n - 1) / 2); calmF(F);
        const g = grab(A), edge = Math.min(i, n - 1 - i);
        list.push(edge === 1 ? mixRow(base, g, 0.6) : g);
      }
      list.push(base);
      yield* A.run(0.3); F.act = F.next = null;
      keep(name, list, { dur });
    }
    /** Aiming, and the kick of a shot: two frames to blend between. */
    function* aim(A, name) {
      const F = A.s.idle.fight; calmF(F); A.step(0.02);
      const base = grab(A);
      A.u.weapon.cooldownLeft = 3; A.step(0.03); A.step(0.03);
      const kick = grab(A);
      F.next = F.act = null; A.u.weapon.cooldownLeft = 0;
      yield* A.run(0.8); F.next = F.act = null; calmF(F);
      keep(name, [base, kick], { dur: 1, kick: true }, base);
      return base;
    }

    let standJ, proneJ = [], runJ, rest = null;
    try {
      const fight = { type: 'attack', targetId: -999 };
      // Stances.
      for (const st of STANCES) {
        const A = yield* actor(fight);
        if (st === 'stand') {
          const g = A.s.rifle.geometry; if (g) { if (!g.boundingBox) g.computeBoundingBox(); gunLen = clamp(g.boundingBox.max.z - 0.26, 0.6, 1.1); }
          if (A.body.skeleton.boneInverses) { rest = new Float32Array(NB * 12); for (let b = 0; b < NB; b++) put(rest, b * 12, m4.copy(A.body.skeleton.boneInverses[b]).invert().premultiply(A.body.bindMatrixInverse).elements); }
        }
        I.drill(A.s, st); yield* A.run(1.4);
        const base = yield* aim(A, st); if (D.AirAbout) D.AirAbout.note(st, A, base);
        if (st === 'stand') standJ = joints(A);
        for (const a of ACTS) yield* act(A, st + ':' + a, a, base);
        if (st === 'heel') {
          // Ducking: folded over the knee with the head down.
          const b = A.bones, q = new THREE.Quaternion(), e = new THREE.Euler();
          const bend = (i, x, y, z) => b[i].quaternion.multiply(q.setFromEuler(e.set(x, y, z, 'YXZ')));
          bend(1, 0.28, 0, 0); bend(2, 0.3, 0.15, 0); bend(3, 0.25, 0.3, 0); bend(4, 0.3, 0.3, 0);
          keep('duck', [grab(A)], { dur: 1 });
        }
        A.done();
        yield;
      }
      // Going to ground.
      for (let w = 0; w < WAYS; w++) {
        const A = yield* actor(fight);
        I.drill(A.s, 'crouch'); yield* A.run(1.2);
        const F = A.s.idle.fight; calmF(F);
        I.drill(A.s, 'prone');
        const G = F.gnd; G.side = w ? -1 : 1; G.draw = w ? 0.15 : 0.85; G.splay = w ? 0.8 : 0.3; G.pace = 1;
        const N = 16, list = [grab(A)];
        for (let i = 0; i < 200 && list.length < N; i++) {
          A.step(0.02); calmF(F);
          if (i % 6 === 5) yield;
          if (G.u >= (list.length / (N - 1)) - 1e-6 || G.u >= 1) list.push(grab(A));
        }
        yield* A.run(0.8); calmF(F); A.step(0.02);
        const base = grab(A);
        while (list.length < N) list.push(base);
        list[N - 1] = base;
        proneJ.push(joints(A));
        keep('way' + w, list, { dur: 1 });
        yield* act(A, 'prone' + w + ':bolt', 'bolt', base, 9);
        yield* act(A, 'prone' + w + ':peer', 'peer', base, 9);
        G.hug = 5; yield* A.run(0.6); calmF(F);
        keep('hug' + w, [grab(A)], { dur: 1 });
        A.done();
        yield;
      }
      // Running, and running low under fire.
      for (const two of ['', '2']) for (const hot of [false, true]) {
        const A = yield* actor(hot ? fight : { type: 'move' });
        yield* A.run(1.6, hot, 6);
        const a = A.s.actions['rifle-run'], dur = a.getClip().duration, N = 20, list = [];
        if (hot && !two) runJ = joints(A);
        for (let i = 0; i < N; i++) {
          // Step on to the wanted phase.
          const want = (i / N) * dur;
          let d = (want - a.time + dur) % dur;
          if (i === 0 && d < 0.01) d += dur;
          const ts = a.timeScale || 1;
          A.step(Math.max(1e-4, d / ts), hot, 6);
          list.push(grab(A));
          if (i % 6 === 5) yield;
        }
        keep((hot ? 'rush' : 'run') + two, list, { dur, once: false });
        A.done();
        yield;
      }
      // Waiting.
      {
        const A = yield* actor(null), m = A.s.idle;
        yield* A.run(1.2, false);
        const pose = function* (what, look, shift) {
          I.force(A.s, what);
          m.tyaw = m.yaw = 0; m.tx = m.x = 0; m.tz = m.z = 0;
          for (let i = 0; i < 12; i++) { m.lookTo = m.look = look; m.lookIn = 9; m.shiftTo = m.shift = shift; m.shiftIn = 9; m.tyaw = 0; A.step(0.05, false); if (i === 5) yield; }
          return grab(A);
        };
        for (const h of IDLES) { const l = yield* pose(h, -0.8, -1); if (D.AirAbout) D.AirAbout.note('idle:' + h, A, l); keep('idle:' + h, [l, (yield* pose(h, 0.8, 1))], { dur: 1 }); }
        for (const h of HABITS) { I.force(A.s, 'low'); keep('habit:' + h, [(yield* pose(h, 0, 0))], { dur: 1 }); }
        for (const [n, what] of [['sit', 'sit'], ['restKneel', 'kneel']]) {
          (yield* pose('low', 0, 0));
          I.force(A.s, what); m.tyaw = m.yaw = 0; m.tx = m.x = 0; m.tz = m.z = 0;
          m.hold = false; m.low = 0.001; m.down = true; m.restFor = 99; m.wait = 99; m.act = null; m.rate = 1; A.s.squadIdle.alert = 0;
          const N = 10, list = [];
          for (let i = 0; i < 200 && list.length < N; i++) {
            m.lookTo = m.look = 0; m.lookIn = 9; m.shiftTo = m.shift = 0; m.shiftIn = 9; m.tyaw = 0; m.wait = 99;
            A.step(0.04, false);
            if (i % 6 === 5) yield;
            if (m.low >= list.length / (N - 1) - 1e-6) list.push(grab(A));
          }
          yield* A.run(0.5, false);
          const base = grab(A);
          while (list.length < N) list.push(base);
          list[N - 1] = base;
          keep(n + ':way', list, { dur: 1 });
          keep(n, [base, (yield* pose(what, 0.8, 0))], { dur: 1 });
          m.hold = false; m.down = false; m.low = 0; m.rest = null; m.rester = false;
        }
        A.done();
        yield;
      }
      // Falls.
      {
        const A = yield* actor(fight);
        A.done();
        yield;
        const off = A.bones.map((b) => b.position.clone());
        const gunM = new THREE.Matrix4(), p0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3(), p1 = new THREE.Vector3(), q1 = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
        const pp = new THREE.Vector3(), qq = new THREE.Quaternion(), eu = new THREE.Euler();
        const fallOf = (idx, [name, kind, a, speed], src, supine) => {
          const blow = { kind: kind === 'blast' ? 'blast' : 'shot', power: kind === 'blast' ? 0.5 : 0.25, dx: Math.sin(a), dz: Math.cos(a) };
          const T = D.FPFall.plan({ three: THREE, off, from: src.from, fromP: src.fromP, speed, belly: kind === 'slump' ? 1 : 0, supine, blow });
          const dur = Math.min((T.n - 1) / 30, T.land + 0.5), N = kind === 'slump' ? 8 : 16, list = [];
          const set = (i) => {
            A.bones[0].position.fromArray(T.p, i * 3);
            for (let b = 0; b < NB; b++) A.bones[b].quaternion.fromArray(T.q, (i * NB + b) * 4);
          };
          // The rifle leaves his hands and comes to lie beside him.
          set(Math.min(T.n - 1, 3)); A.root.updateMatrixWorld(true);
          inv.copy(A.s.holder.matrixWorld).invert();
          m4.multiplyMatrices(inv, A.s.rifle.matrixWorld).decompose(p0, q0, s0);
          const end = T.n - 1, ex = -T.p[end * 3], ez = -T.p[end * 3 + 2], dx = -T.dx, dz = -T.dz, side = idx & 1 ? 1 : -1;
          const far = kind === 'blast' ? 0.75 : kind === 'slump' ? 0.5 : 0.55;
          p1.set(ex + -dz * side * far + dx * 0.15, 0.045, ez + dx * side * far + dz * 0.15);
          q1.setFromEuler(eu.set(0, Math.atan2(dx, dz) + (hash(idx, 3) - 0.5) * 1.6, Math.PI / 2, 'YXZ'));
          const drop = Math.max(0.3, Math.min(0.6, T.land));
          for (let f = 0; f < N; f++) {
            // More frames while he is going down.
            const u = f / (N - 1), t = u < 0.75 ? (u / 0.75) * T.land : T.land + ((u - 0.75) / 0.25) * (dur - T.land);
            set(Math.min(T.n - 1, Math.round(t * 30)));
            const k = clamp((t - 0.1) / drop, 0, 1);
            pp.lerpVectors(p0, p1, k); pp.y = p0.y + (p1.y - p0.y) * k * k + (kind === 'blast' ? Math.sin(k * Math.PI) * 0.4 : 0);
            qq.slerpQuaternions(q0, q1, sm(k));
            list.push(grab(A, f === 0 ? null : gunM.compose(pp, qq, one)));
          }
          keep(name, list, { dur, land: T.land, dx, dz, go: T.go, hip0: list[0].hip[1], warp: true });
        };
        for (let idx = 0; idx < FALLS.length; idx++) {
          const kind = FALLS[idx][1];
          fallOf(idx, FALLS[idx], kind === 'slump' ? proneJ[+FALLS[idx][0].slice(5)] : kind === 'dive' ? runJ : standJ);
          yield;
        }
        if (D.AirShock) yield* D.AirShock.bake({ actor, calm: calmF, grab, keep, joints, mix: mixRow, drop: () => { if (posing) posing.done(); },
          slump: function* (name, src) { fallOf(0, [name, 'slump', 0, 0], src, true); yield; } });
        if (D.AirAbout) yield* D.AirAbout.bake({ grab, keep });
      }
    } finally { if (posing) posing.done(); }

    const data = new Float32Array(rows.length * STRIDE);
    rows.forEach((r, i) => data.set(r, i * STRIDE));
    const tex = new THREE.DataTexture(data, STRIDE / 4, rows.length, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    return { clips, data, meta, tex, rows: rows.length, rest };
  }

  // ---------- choosing what to do ----------
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + rnd() * (b - a);
  const pick = (L) => L[Math.floor(rnd() * L.length) % L.length];

  /** A squad's men, each with his own temper. */
  function enlist(C, Q, id) {
    const S = { id, men: [], fight: 0, heat: 0, cd: undefined, gap: 2.4, hp: undefined, seq, mode: '', calm: 0, seen: frame, dead: false, x: Q.x, z: Q.z, heavy: !!C.heavy, k: C.s || 1.35, look: 0, hot: 0, room: null };
    for (let i = 0; i < Q.men.length; i++) {
      const h = (k) => hash(id * 3.1 + i * 17.3, k);
      const M = {
        i, S, c: null, t: 0, f: null, ft: 0, k: 1, fade: 0.3, rate: 0.9 + h(1) * 0.2,
        lag: h(2), nerve: h(3), pace: 0.85 + h(4) * 0.3, way: (id + i) % WAYS, gait: h(5) < 0.5 ? '' : '2',
        stance: null, want: null, wait: 0, stay: 0, u: 0, lie: false, keepLie: false, lieFor: 0, dive: false, hug: 0, cool: 0, duck: 0, duckIn: 0,
        kick: 0, shotIn: -1, actIn: -1, rounds: 2 + Math.floor(h(6) * 5), acting: false,
        idle: IDLES[(Math.floor(hash(id, 7) * 5) + i * 2) % IDLES.length], sway: h(8), swayTo: h(9), swayIn: h(10) * 3, habitIn: 2 + h(11) * 8, habit: 0, rest: null, seat: 0, seatOf: 'sit', restIn: 5 + h(12) * 14, rester: h(13) < 0.6,
        turn: 0, turnTo: 0, ex: 0, ez: 0, open: 1, phase: h(14) * 3, runIn: 0, low: false, yaw: Q.men[i].yaw, fall: null, flat: 0, gx: 1e9, gz: 0, gy: 0, nx: 0, nz: 0, sx: 0, sz: 0,
      };
      S.men.push(M);
    }
    return S;
  }

  /** Ease into another clip. */
  function go(M, c, t, fade) {
    if (M.c === c) return;
    if (!M.c || fade <= 0) { M.c = c; M.t = t; M.f = null; M.k = 1; return; }
    // Caught between two, leave from the one that shows more.
    if (!M.f || M.k >= 0.5) { M.f = M.c; M.ft = M.t; M.k = 0; }
    else if (M.f === c) { M.f = M.c; M.ft = M.t; M.k = 1 - M.k; }
    M.c = c; M.t = t; M.fade = fade;
  }
  const table = () => (lib ? lib.clips : (plain || (plain = nominal())));
  let plain = null;

  function chooseStance(S, M, not) {
    const W = [['kneel', 4], ['crouch', 3.2], ['stand', 3.4], ['heel', 1.4]];
    let tot = 0;
    const w = W.map(([k, x]) => {
      if (k === not || S.men.some((o) => o !== M && (o.want === k || (!o.want && o.stance === k)))) return 0;
      if (S.heavy) x *= k === 'stand' ? 0.4 : k === 'crouch' ? 1.2 : 1.6;
      if ((k === 'kneel' || k === 'heel') && S.men.some((o) => o !== M && /kneel|heel/.test(o.want || o.stance || ''))) x *= 0.3;
      tot += x; return x;
    });
    let r = rnd() * tot;
    for (let i = 0; i < W.length; i++) if (w[i] > 0 && (r -= w[i]) <= 0) return W[i][0];
    return 'crouch';
  }
  function wantsProne(S, M) {
    let p = 0.3 + (M.nerve - 0.5) * 0.25 + Math.min(0.08, S.heat * 0.03) + (S.heavy ? 0.2 : 0);
    const others = S.men.filter((o) => o !== M && o.lie).length;
    if (others) p *= S.men.length > 2 && others < 2 ? 0.25 : 0.08; else if (S.men.length > 1) p += 0.2;
    return rnd() < p && (!S.room || S.room(M));
  }
  function lieDown(M, wait, dive) {
    M.lie = true; M.wait = wait; M.dive = dive; M.want = null;
    if (!M.stance) M.stance = 'crouch';
  }
  function getUp(M) { M.lie = M.keepLie = false; M.lieFor = 0; M.lain = 0; M.cool = Math.max(M.cool, rr(6, 12)); }

  function enlistFight(S, M, now) {
    M.stance = now ? null : 'stand'; M.rest = null; M.habit = 0; M.turnTo = 0; M.acting = false;
    M.stay = rr(7, 15);
    if (wantsProne(S, M)) {
      M.stance = 'crouch';
      lieDown(M, now ? 0 : 0.3 + M.lag * 1.2 + M.i * 0.25, false); M.keepLie = true;
      if (now) M.u = 1;
      return;
    }
    const st = chooseStance(S, M, null);
    if (now) M.stance = st; else { M.want = st; M.wait = 0.1 + M.lag * 0.9 + M.i * 0.15; }
  }

  /** A burst nearby: flat on the ground, or down behind a knee. */
  function cover(S, M, k, delay) {
    if (M.lie || M.u > 0.5) { M.hug = Math.max(M.hug, rr(0.6, 1.2) * k + 0.2); if (!M.keepLie) M.lieFor = Math.max(M.lieFor, Math.min(1.5, 7 - (M.lain || 0))); return; }
    if (M.cool > 0 || M.u > 0 || M.duck > 0) return;
    const others = S.men.filter((o) => o !== M && o.lie).length;
    const p = k * (0.45 + M.nerve * 0.6) * (others > 1 ? 0.15 : others ? 0.6 : 1);
    if (rnd() < p && (!S.room || S.room(M))) {
      lieDown(M, delay + rr(0, 0.2) + M.i * 0.08, true);
      M.hug = rr(1.2, 2.4); M.lieFor = rr(2.5, 5); M.keepLie = S.fight > 0 && !others && rnd() < 0.3;
      M.rest = null; M.habit = 0;
    } else if (k > 0.3) { M.duck = rr(0.8, 1.6); M.duckIn = delay + rr(0, 0.15); M.cool = rr(4, 8); }
  }

  /** Shots and bursts of the last moments, read once a frame. */
  let seq = 0, log = [], seenFx = new WeakSet(), field = null, tail = null, nfx = -1;
  const scout = [{}];
  const owners = new Map();
  function ownerOf(game, id) {
    if (id === undefined) return undefined;
    let o = owners.get(id);
    if (o === undefined && game.units) { if (owners.size > 4000) owners.clear(); for (const u of game.units) owners.set(u.id, u.owner); o = owners.get(id); if (o === undefined) owners.set(id, (o = null)); }
    return o === null ? undefined : o;
  }
  function listen(game, now) {
    if (!game) return;
    if (game !== field) { field = game; log = []; owners.clear(); seenFx = new WeakSet(); tail = null; nfx = -1; }
    if (D.FPFall && game.projectiles) D.FPFall.watch(scout, scout, game);
    while (log.length && (now - log[0].at > 0.5 || log.length > 48)) log.shift();
    const F = game.fx;
    if (!F) return;
    const last = F[F.length - 1];
    if (F.length === nfx && last === tail) return;
    nfx = F.length; tail = last;
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      if (seenFx.has(f)) continue;
      seenFx.add(f);
      if (f.type === 'tracer') {
        const dx = f.x1 - f.x0, dz = f.y1 - f.y0, l = Math.hypot(dx, dz) || 1;
        log.push({ seq: ++seq, at: now, x: f.x1 * TILE, z: f.y1 * TILE, dx: dx / l, dz: dz / l, len: l * TILE, blast: 0, src: f.src, owner: ownerOf(game, f.src), hard: f.wk !== 'bullet' });
      } else if (f.type === 'explode') {
        if ((f.impact && f.wk !== 'shell') || f.kill === 'infantry' || f.color === '#c2a05a') continue;
        log.push({ seq: ++seq, at: now, x: f.x * TILE, z: f.y * TILE, dx: 0, dz: 0, len: 0, blast: f.kill === 'building' ? 1.8 : f.kill === 'vehicle' ? 1.4 : f.heavy ? 1.3 : 1 });
        if (D.AirShock) D.AirShock.note(f, log[log.length - 1]);
      }
    }
  }
  function hear(S, u, running, far, Q, T) {
    if (S.seq === seq) return;
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      if (e.seq <= S.seq) continue;
      const ox = S.x - e.x, oz = S.z - e.z;
      if (ox > 60 || ox < -60 || oz > 60 || oz < -60) continue;
      const d = Math.hypot(ox, oz);
      S.hot = 6;
      if (e.blast) {
        const R = 14 * e.blast;
        if (d > R * 1.5) continue;
        S.heat = Math.min(4, S.heat + 1.5);
        if (D.AirShock && D.AirShock.hear(S, Q, e, running, far, T)) continue;
        if (d < R && !running && !far) for (const M of S.men) cover(S, M, clamp(1.2 - d / R, 0.25, 1), 0.04 + d / 60);
      } else {
        if (d > 30 || (u && (e.src === u.id || (e.owner !== undefined && e.owner === u.owner)))) continue;
        const back = clamp(-(ox * e.dx + oz * e.dz), 0, e.len), near = Math.hypot(ox + e.dx * back, oz + e.dz * back);
        if (near > 6) continue;
        S.heat = Math.min(4, S.heat + (e.hard ? 0.9 : 0.45) * (1 - near / 9));
        if (S.heat > 2.8 && near < 4 && !running && !far && rnd() < 0.15 && !S.men.some((M) => M.lie)) cover(S, pick(S.men), 0.45, 0.1);
      }
    }
    S.seq = seq;
  }

  /** Men stand a little further apart than the formation has them, so that there is room to lie down. */
  function spread(S, Q, dt, fresh) {
    const n = S.men.length;
    if (n < 2) return;
    let cx = 0, cz = 0;
    for (const P of Q.men) { cx += P.ox / n; cz += P.oz / n; }
    for (let i = 0; i < n; i++) {
      const M = S.men[i], P = Q.men[i];
      if (!fresh && M.sh && M.sh.held) continue;
      let dx = P.ox - cx, dz = P.oz - cz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      // Close in again while stepping round a stone.
      const want = P.dx || P.dz ? (P.b && P.b.on && P.dx === P.b.ox && P.dz === P.b.oz ? 1 : 0) : 1;
      M.open = fresh ? want : M.open + clamp(want - M.open, -dt, dt * 0.7);
      const r = S.k * (0.3 + M.nerve * 0.25) * sm(M.open);
      M.ex = dx * r; M.ez = dz * r;
      if (P.b && P.b.guess && D.AirBerth) D.AirBerth.spread(P, M.ex, M.ez);
    }
  }

  /**
   * Advance a living squad. `run` and `aiming` are what the squad as a whole does;
   * `fresh` puts men straight into place, as when first seen.
   */
  function think(S, Q, u, dt, run, aiming, fresh, far, pace) {
    const T = table();
    S.x = Q.x; S.z = Q.z;
    const cd = (u && u.weapon && u.weapon.cooldownLeft) || 0;
    const fired = S.cd !== undefined && cd > S.cd + 0.05;
    S.cd = cd;
    if (fired) {
      S.gap = clamp(cd, 0.5, 8);
      for (const M of S.men) M.shotIn = M.i ? 0.25 + M.i * 0.3 + rnd() * 0.4 : 0;
      if (S.shOn && D.AirShock) S.men[D.AirShock.shooter(S)].shotIn = 0;
      if (D.AirTrigger) D.AirTrigger.fired(S, u);
    }
    // Escorts and others who fire without an order keep their stance between shots.
    if (aiming || fired) S.fight = Math.max(S.fight, fired ? Math.min(5, S.gap + 0.8) : 1.2); else S.fight = Math.max(0, S.fight - dt);
    if (u) { if (S.hp !== undefined && u.hp < S.hp - 0.01) { S.heat = Math.min(4, S.heat + 0.8); S.hot = 6; } S.hp = u.hp; }
    S.heat = Math.max(0, S.heat - dt * 0.35); S.hot = Math.max(0, S.hot - dt);
    if (S.fight > 0) S.hot = Math.max(S.hot, 5);
    if (S.shOn && D.AirShock) D.AirShock.squad(S, Q, dt, fresh);
    if (fresh) S.seq = seq; else hear(S, u, run, far, Q, T);
    const mode = run ? 'run' : S.fight > 0 ? 'fight' : 'idle';
    const changed = mode !== S.mode;
    S.mode = mode;
    spread(S, Q, dt, fresh);
    S.calm = mode === 'idle' && S.hot <= 0 ? S.calm + dt : 0;
    const trig = D.AirTrigger; if (trig) trig.squad(S, Q, u, dt, fresh, cd);
    const ab = D.AirAbout;

    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i], P = Q.men[i];
      M.cool -= dt;
      const aside = !run && !!P.b && P.b.go; // stepping clear of a hull (js/fp/airberth.js)
      if (changed) {
        M.acting = false; M.actIn = -1; M.want = null; M.duck = 0; M.habit = 0;
        if (mode === 'fight') { if (M.lie || M.u > 0) { M.keepLie = M.keepLie || (M.lie && !S.men.some((o) => o.keepLie) && rnd() < 0.4); M.stay = rr(8, 16); } else enlistFight(S, M, fresh); }
        else if (mode === 'run') { M.rest = null; M.turnTo = 0; if (M.lie || M.u > 0) { getUp(M); M.cool = rr(0.5, 2); } M.runIn = fresh ? 0 : M.lag * 0.12; M.stance = null; }
        else { if (M.keepLie) { getUp(M); M.cool = 2; } M.stance = null; M.wait = fresh ? 0 : 0.2 + M.lag * 1.2; M.restIn = 4 + M.lag * 12; }
      }
      const was = M.yaw;
      if (S.shOn && M.sh && D.AirShock && D.AirShock.man(S, Q, M, P, dt, run, T, moves, pace)) { if (ab && !(M.sh.runner && M.sh.kind === 'shield' && ab.shield(M, P, dt, run, was))) ab.lost(M); continue; }
      // Shots.
      if (M.shotIn >= 0 && !(trig && trig.later(S, M, dt)) && (M.shotIn -= dt) <= 0) {
        M.shotIn = -1; M.kick = 1;
        if (mode === 'fight' && !far) { M.actIn = 0.3 + rnd() * 0.15; M.rounds--; }
      }
      if (M.kick > 0) M.kick = Math.max(0, M.kick - dt / 0.28);
      let due = !M.i && cd > 0 ? cd : 9;
      if (trig) due = trig.due(S, M, cd, due);

      if (aside) {
        if (M.lie) { M.lieAgain = M.keepLie; getUp(M); if (M.lieAgain) M.cool = 0.5; }
        M.acting = false; M.duck = 0; M.rest = null; M.habit = 0; M.turnTo = 0; M.aside = true;
      } else if (M.aside) {
        M.aside = false;
        if (mode === 'fight') {
          if (M.lieAgain && (!S.room || S.room(M)) && !S.men.some((o) => o !== M && o.lie)) { lieDown(M, 0.2 + M.lag * 0.4, false); M.keepLie = true; }
          else if (!M.want && (!M.stance || M.stance === 'stand')) { M.want = chooseStance(S, M, null); M.wait = 0.1 + M.lag * 0.5; }
          if (!M.stance) M.stance = 'stand';
        }
        M.lieAgain = false;
      }

      // The way down and up.
      if (M.lie) {
        M.lain = (M.lain || 0) + dt;
        if (!M.keepLie && (M.lieFor -= dt) <= 0 && M.u >= 1) getUp(M);
        else if (M.keepLie && mode === 'fight' && (M.stay -= dt) < 0 && M.u >= 1) { M.stay = rr(10, 20); if (rnd() < 0.3) { getUp(M); M.stance = 'kneel'; } }
        if (M.lie && M.u > 0 && Math.abs(wrap(P.yaw - (ab ? ab.paced(M) : M.yaw))) > 0.7) { M.turnUp = true; }
      }
      if (M.turnUp && M.u <= 0) { M.turnUp = false; M.wait = rr(0.3, 0.8); M.dive = false; }
      const down = M.lie && !M.turnUp;
      if (down) {
        if (M.u > 0 || (M.wait -= dt) <= 0) M.u = Math.min(1, M.u + (dt * M.pace * (M.u < 0.25 && (M.stance === 'kneel' || M.stance === 'heel') ? 2 : 1)) / (M.dive ? 0.95 : 1.45));
      } else if (M.u > 0) M.u = Math.max(0, M.u - (dt * M.pace) / (run || aside ? 0.55 : M.turnUp ? 0.8 : 1.3));
      if (M.u >= 0.8 && M.hug > 0) M.hug -= dt;
      if (due < 0.5 && M.u >= 1) M.hug = 0;

      // Facing: a man on the ground swings slowly.
      let want = P.b && P.b.face != null ? P.b.face : P.yaw + M.turn;
      if (ab) want = ab.stride(S, M, P, want, dt, run, aside, fresh);
      if (trig) want = trig.face(S, M, P, want, dt, aside);
      if (ab && ab.turn(S, M, P, want, dt, run, aside, fresh, due, trig)) { /* eased round */ } else if (fresh) M.yaw = want;
      else {
        const d = wrap(want - M.yaw), l0 = (M.u > 0.3 && !aside ? 0.9 : 14) * dt, lim = trig ? trig.limit(S, M, l0, d, dt) : l0;
        M.yaw = wrap(M.yaw + clamp(d, -lim, lim));
      }
      M.turn += clamp(M.turnTo - M.turn, -1.6 * dt, 1.6 * dt);

      if (M.rest && mode !== 'idle') M.rest = null;
      if (M.rest) M.seat = Math.min(1, M.seat + (dt * M.pace) / 1.7);
      else if (M.seat > 0) M.seat = Math.max(0, M.seat - dt / (mode === 'idle' && S.hot <= 0 && !aside ? 1.4 : 0.55));
      // Which clip.
      let c = M.c, t = M.t, fade = 0.35;
      if (M.acting) {
        M.t += dt * M.pace;
        if (M.t >= M.c.dur || due < 0.25 || M.hug > 0 || M.duck > 0 || (M.lie !== !!M.c.flatAct) || (M.u > 0 && M.u < 1)) { M.acting = false; if (M.t >= M.c.dur) { M.c = M.base; M.t = 0; } }
        t = M.t; c = M.c;
      }
      if (M.u > 0) {
        const way = T['way' + M.way];
        if (M.u < 1) { c = way; t = M.u; fade = M.c === T['hug' + M.way] || (M.c && M.c.flatAct) ? 0.25 : 0.3; }
        else if (M.hug > 0) { c = T['hug' + M.way]; t = 0; fade = 0.3; }
        else if (!M.acting) {
          if (M.actIn >= 0 && (M.actIn -= dt) < 0 && due > 1.5 && M.k >= 1) { start(M, way, T['prone' + M.way + (rnd() < 0.6 ? ':bolt' : ':peer')], true); c = M.c; t = 0; }
          else { c = way; t = 1; fade = 0.4; }
        }
      } else if (aside) {
        M.low = S.hot > 0;
        M.phase += dt * clamp(P.b.sp * 0.22, 0.5, 1.7) * M.rate;
        c = T[(M.low ? 'rush' : 'run') + M.gait]; t = M.phase; fade = 0.25;
      } else if (mode === 'run') {
        const low = S.hot > 0;
        M.runIn -= dt;
        if (low !== M.low && (fresh || M.runIn <= -0.05 - M.lag * 0.4)) M.low = low;
        M.phase += dt * (P.b && P.b.on && (P.b.ox || P.b.oz) ? clamp((pace * P.b.sp) / Math.max(1, Math.hypot(Q.vx, Q.vz)), 0.6, 1.9) : pace) * M.rate;
        if (M.runIn <= 0 || !M.c || M.c.way) { c = T[(M.low ? 'rush' : 'run') + M.gait]; t = M.phase; fade = M.c && !M.c.once ? 0.5 : 0.28; }
      } else if (M.duck > 0 && (M.duckIn -= dt) <= 0) {
        M.duck -= dt; M.acting = false; c = T.duck; t = 0; fade = 0.22;
      } else if (mode === 'fight' || M.lie) {
        if (M.want && (M.wait -= dt) <= 0) { M.stance = M.want; M.want = null; M.acting = false; }
        if (!M.lie && !M.want && (M.stay -= dt) < 0 && !M.acting) {
          M.stay = rr(7, 15);
          if (M.cool <= 0 && wantsProne(S, M)) { lieDown(M, 0.2, false); M.keepLie = true; }
          else { M.want = chooseStance(S, M, M.stance); M.wait = 0; }
        }
        const st = M.stance || 'stand', base = T[st];
        if (!M.acting) {
          if (M.actIn >= 0 && (M.actIn -= dt) < 0 && !M.want && !M.lie && due > 1.4 && M.k >= 1 && !(M.c && M.c.step)) {
            let a = rnd() < 0.35 ? 'bolt' : 'peer';
            if (S.men.some((o) => o.acting && o.c.name.endsWith(a))) a = a === 'bolt' ? 'peer' : 'bolt';
            if (M.rounds <= 0 && due > 2.1) { a = 'reload'; M.rounds = 4 + Math.floor(rnd() * 4); }
            start(M, base, T[st + ':' + a], false);
          } else { c = base; t = sm(M.kick); fade = M.c === T.duck ? 0.5 : M.c && M.c.way ? 0.3 : M.c && !M.c.once ? 0.3 : 0.6 / M.pace; }
        }
        if (M.acting) { c = M.c; t = M.t; }
      } else if (M.wait > 0 && M.c && !M.c.way && M.c.once) {
        M.wait -= dt; // holds his aim a moment after the fight
      } else {
        if (!M.rest && M.seat <= 0 && M.rester && S.calm > M.restIn && !S.men.some((o) => o.rest)) { M.rest = M.seatOf = pick(RESTS); M.restFor = rr(20, 45); M.habit = 0; M.sway = 0; }
        if (M.rest && ((M.restFor -= dt) < 0 || S.hot > 0)) { M.rest = null; M.restIn = S.calm + rr(10, 25); }
        if ((M.swayIn -= dt) < 0) { M.swayIn = rr(2, 6); M.swayTo = rnd() < 0.3 ? 0.5 : rnd() < 0.5 ? rr(0, 0.25) : rr(0.75, 1); }
        M.sway += (M.swayTo - M.sway) * (1 - Math.exp(-dt * 2.2));
        if (M.habit > 0) M.habit -= dt;
        else if (!M.rest && (M.habitIn -= dt) < 0) {
          M.habitIn = rr(4, 11);
          const r = rnd();
          if (r < 0.45 && !far) { M.habit = rr(1.6, 3.2); M.what = pick(HABITS); }
          else if (r < 0.75) M.turnTo = Math.abs(M.turnTo) > 0.2 ? 0 : rr(-0.7, 0.7);
          else M.idle = pick(IDLES.filter((x) => !S.men.some((o) => o.idle === x)));
        }
        if (M.rest) { c = T[M.rest]; t = M.sway * 0.8; fade = 0.3; }
        else if (M.habit > 0) { c = T['habit:' + M.what]; t = 0; fade = 0.7; }
        else { c = T['idle:' + M.idle]; t = M.sway; fade = M.c && !M.c.once ? 0.35 : M.c && M.c.seat ? 0.4 : 0.7; }
      }
      if (M.seat > 0 && M.seat < 1 && M.u <= 0) { c = T[M.seatOf + ':way']; t = M.seat; fade = 0.4; M.acting = false; }
      if (ab) { if (c && c.step) { c = T[c.base]; t = 0; } const st = ab.steps(M, c, T, dt); if (st) { c = st; t = M.ab.phase; fade = 0.12; } else if (M.c && M.c.step) fade = Math.min(fade, 0.15); }
      if (c !== M.c) go(M, c, t, fresh ? 0 : fade); else M.t = t;
      blend(M, dt);
    }
  }
  function start(M, base, c, flat) {
    c.flatAct = flat;
    if (M.c !== base) { go(M, c, 0, 0.25); } else { M.c = c; M.t = 0; }
    M.base = base; M.acting = true;
  }
  function blend(M, dt) {
    if (!M.f) return;
    if (!M.f.once) M.ft += dt * M.rate;
    M.k = Math.min(1, M.k + dt / M.fade);
    if (M.k >= 1) M.f = null;
  }

  const moves = { go, blend, getUp };
  /** How flat a clip lays a man at time t. */
  const flatOf = (c, t) => (!c ? 0 : c.sh ? D.AirShock.flatAt(c, t) : c.way ? sm((t - 0.3) / 0.6) : c.seat ? c.lie * sm(t) : c.kind ? (c.kind === 'slump' ? 1 : sm(t / c.land)) : c.lie);

  /** Choose how each man of a fallen squad goes down. B: what killed them, or null. */
  function fell(S, Q, B, room) {
    const T = table(), speed = Q.run ? Math.hypot(Q.vx, Q.vz) : 0, ends = [];
    S.dead = true;
    let lastClip = null;
    for (let i = 0; i < S.men.length; i++) {
      const M = S.men[i], P = Q.men[i], k = S.k;
      const x = Q.x + P.ox + P.dx + M.ex, z = Q.z + P.oz + P.dz + M.ez;
      const B2 = P.b && P.b.on && P.b.go && !Q.run ? P.b : null, sp = B2 ? B2.sp : speed;
      let dx = B ? B.dx : 0, dz = B ? B.dz : 0;
      const blast = !!B && B.kind === 'blast';
      if (blast) {
        const ox = x - B.x, oz = z - B.z, l = Math.hypot(ox, oz);
        if (l > 0.3) { const w = dx || dz ? Math.min(1.6, 0.45 + l * 0.25) : 1; dx += (ox / l) * w; dz += (oz / l) * w; }
      }
      const l = Math.hypot(dx, dz);
      if (l > 1e-3) { dx /= l; dz /= l; }
      const lying = M.sh && D.AirShock ? D.AirShock.fell(M) : null, prone = M.u > 0.45 || !!lying;
      const kind = prone ? 'slump' : blast ? 'blast' : sp > 2.5 ? 'dive' : 'shot';
      if (kind === 'dive') { dx = (B2 ? B2.vx : Q.vx) / sp + dx * 0.3; dz = (B2 ? B2.vz : Q.vz) / sp + dz * 0.3; }
      if (l < 1e-3 && kind !== 'dive') { const a = M.yaw + Math.PI + rr(-0.8, 0.8); dx = -Math.sin(a); dz = -Math.cos(a); }
      let c, twist = 0;
      if (prone) c = T[lying === 'back' ? 'sh:slumpB' : 'slump' + M.way];
      else {
        // Wanted direction in his own frame.
        const a0 = Math.atan2(dx, dz) + rr(-0.25, 0.25) * (kind === 'dive' ? 0.5 : 1);
        let best = -1e9;
        const offs = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1];
        for (const o of offs) {
          const a = a0 + o, wx = Math.sin(a), wz = Math.cos(a);
          const cy = Math.cos(M.yaw), sy = Math.sin(M.yaw), lx = wx * cy - wz * sy, lz = wx * sy + wz * cy;
          for (const F of FALLS) {
            if (F[1] !== kind) continue;
            const C = T[F[0]], tw = wrap(Math.atan2(lx, lz) - Math.atan2(C.dx, C.dz));
            if (Math.abs(tw) > 0.75) continue;
            const go = C.go * k;
            let r = 2;
            for (let s = -0.6; s <= 0.61; s += 0.6) {
              const ex = x + wx * (go + s * k), ez = z + wz * (go + s * k);
              for (let j = 0; j < S.men.length; j++) if (j !== i) {
                const E = ends[j], O = Q.men[j];
                if (E) for (let q = 0; q < E.length; q += 2) r = Math.min(r, Math.hypot(ex - E[q], ez - E[q + 1]));
                else r = Math.min(r, Math.hypot(ex - (Q.x + O.ox + O.dx + S.men[j].ex), ez - (Q.z + O.oz + O.dz + S.men[j].ez)));
              }
              if (room) r = Math.min(r, room(ex, ez) + 0.3);
            }
            const sc = Math.min(r, 1.1) * 4 - Math.abs(o) * 1.4 - Math.abs(tw) * 1.5 - (C === lastClip ? 0.8 : 0) + rnd() * 0.5;
            if (sc > best) { best = sc; c = C; twist = tw; }
          }
          if (best > 3) break;
        }
        if (!c) { c = T[kind === 'dive' ? 'dive0' : kind === 'blast' ? 'blast0' : 'shot00']; twist = 0; }
      }
      lastClip = c;
      const a = M.yaw + twist, cy = Math.cos(a), sy = Math.sin(a);
      const wx = c.dx * cy + c.dz * sy, wz = -c.dx * sy + c.dz * cy;
      const E = [];
      for (let s = -0.6; s <= 0.61; s += 0.6) E.push(x + wx * (c.go + s) * k, z + wz * (c.go + s) * k);
      ends.push(E);
      // Join the fall no higher than his hips already are.
      let t0 = 0;
      const hip = M.c && M.c.sh ? 0.87 - 0.72 * flatOf(M.c, M.t) : M.c ? (M.c.way ? 0.7 - 0.55 * M.u : M.c.seat ? 0.9 + (M.c.hip - 0.9) * M.seat : M.c.hip) : 0.9;
      if (!prone && hip < 0.75) t0 = c.land * (kind === 'blast' ? 0.1 : clamp((0.87 - hip) / 0.7, 0, 0.6) * 0.8);
      let push = 0;
      if (prone && blast) push = rr(0.5, 0.9) * k; else if (B && B.kind === 'rocket' && kind === 'shot') push = 0.45 * k;
      if (lying && room && push > 0) while (push > 0.05 && room(x + dx * (push + k), z + dz * (push + k)) < 0.3) push -= 0.1;
      if (push < 0) push = 0;
      M.fall = { c, kind, twist, yaw0: M.yaw, t: t0, t0, at: i ? (blast ? rr(0.02, 0.07) : kind === 'dive' ? rr(0.03, 0.15) : 0.06 + i * 0.1 + rnd() * 0.15) : 0, rate: rr(0.9, 1.12), px: (l > 1e-3 ? dx : wx) * push, pz: (l > 1e-3 ? dz : wz) * push, on: false, wx, wz, age: 0 };
      M.acting = false;
    }
  }
  function sink(S, dt) {
    for (const M of S.men) {
      const F = M.fall;
      F.age += dt;
      if (F.age < F.at) { if (M.c && !M.c.once) M.t += dt; blend(M, dt); continue; }
      if (!F.on) { F.on = true; go(M, F.c, F.t, F.kind === 'blast' ? 0.2 : 0.32); }
      F.t = Math.min(F.c.dur, F.t + dt * F.rate); M.t = F.t;
      blend(M, dt);
      const u = sm((F.t - F.t0) / Math.max(0.2, (F.c.land - F.t0) * 0.8));
      M.yaw = F.yaw0 + F.twist * u;
      const e = 1 - (1 - u) * (1 - u);
      M.sx = F.px * e; M.sz = F.pz * e;
    }
  }

  // ---------- drawing ----------
  const SKIN = `
    uniform highp sampler2D uPose; attribute vec2 bones; attribute float hold; attribute vec4 mixA; attribute vec4 mixB;
    mat4 rowAt(int x, float r) {
      int y = int(r + 0.5);
      return transpose(mat4(texelFetch(uPose, ivec2(x, y), 0), texelFetch(uPose, ivec2(x + 1, y), 0), texelFetch(uPose, ivec2(x + 2, y), 0), vec4(0.0, 0.0, 0.0, 1.0)));
    }
    mat4 clipAt(int x, vec4 m) {
      mat4 a = rowAt(x, m.x);
      if (m.z > 0.01) a = m.z > 0.99 ? rowAt(x, m.y) : a * (1.0 - m.z) + rowAt(x, m.y) * m.z;
      return a;
    }
    mat4 boneAt(float b) {
      int x = int(b + 0.5) * 3;
      mat4 a = clipAt(x, mixA);
      if (mixA.w < 0.99) a = clipAt(x, mixB) * (1.0 - mixA.w) + a * mixA.w;
      return a;
    }`;
  // While a squad changes detail the two figures share its pixels.
  const DITHER = `
    if (vFade != 0.0) {
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      if (vFade > 0.0 ? n > vFade : n <= -vFade) discard;
    }`;
  const SKINNED = `mat4 skinM = boneAt(bones.x);
    if (hold < 0.99) skinM = skinM * hold + boneAt(bones.y) * (1.0 - hold);`;

  let depth = null;
  function depthMaterial() {
    if (depth) return depth;
    const m = (depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPose = { value: lib.tex };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + SKIN)
        .replace('#include <begin_vertex>', `${SKINNED}
          vec3 transformed = (skinM * vec4(position, 1.0)).xyz;
          // The flight shadow map is biased well off the ground; draw the legs down to meet it.
          float upright = smoothstep(0.75, 1.2, texelFetch(uPose, ivec2(${NB * 3 + 1}, int(mixA.y + 0.5)), 0).w);
          transformed.y -= 0.3 * upright * (1.0 - smoothstep(0.0, 0.9, transformed.y));`);
    };
    m.customProgramCacheKey = () => 'air-fight-depth';
    return m;
  }

  /** The light figure's paint: that of the crowd in js/fp/cmdunits.js, read off the body at rest. */
  function lightMaterial() {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPose = { value: lib.tex };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + SKIN + '\nattribute vec2 team; attribute vec4 look; varying float vOpen; varying float vFade;')
        .replace('#include <color_vertex>', `#include <color_vertex>
          vFade = mixB.w;
          float y = team.y;
          vec3 cloth = color.rgb * look.rgb;
          cloth = mix(cloth, vec3(0.2, 0.15, 0.1), look.a * (1.0 - smoothstep(0.0, 0.7, y)) * 0.45);
          vOpen = mix(0.68, 1.0, smoothstep(0.0, 1.5, y));
          vColor.rgb = mix(cloth, instanceColor.rgb * (0.55 + color.g * 3.2), team.x);`)
        .replace('#include <beginnormal_vertex>', `${SKINNED}\nvec3 objectNormal = mat3(skinM) * normal;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = (skinM * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vOpen; varying float vFade;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + DITHER)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.05;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.indirectDiffuse *= vOpen * 1.25;
          reflectedLight.directDiffuse *= mix(0.8, 1.08, vOpen);
          reflectedLight.indirectSpecular *= 0.3 * vOpen;
          reflectedLight.directSpecular *= 0.4;`);
    };
    m.customProgramCacheKey = () => 'air-fight-light';
    return m;
  }

  let light = null, lightMat = null;
  /** A thinned body, shared by every nation. */
  function lightBody(geo) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, R = geo.attributes.region.array;
    const SI = geo.attributes.skinIndex.array, SW = geo.attributes.skinWeight.array, I = geo.index.array;
    const of = new Int32Array(P.length / 3).fill(-1), cells = new Map(), C = [];
    for (let i = 0; i < I.length; i++) {
      const v = I[i];
      if (of[v] >= 0) continue;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      let b = 0; for (let j = 1; j < 4; j++) if (SW[v * 4 + j] > SW[v * 4 + b]) b = j;
      const bone = SI[v * 4 + b], s = bone === 4 ? 0.06 : 0.085;
      // Points of different limbs stay apart.
      const limb = bone < 5 ? 0 : bone < 8 ? 1 : bone < 11 ? 2 : bone < 14 ? 3 : 4;
      const key = limb * 1e6 + (Math.floor(x / s) + 50) * 1e4 + Math.floor(y / s) * 100 + Math.floor(z / s) + 50;
      let c = cells.get(key);
      if (c === undefined) { c = C.length; cells.set(key, c); C.push({ p: [0, 0, 0], n: [0, 0, 0], k: 0, src: v, open: 0 }); }
      const q = C[c];
      for (let j = 0; j < 3; j++) { q.p[j] += P[v * 3 + j]; q.n[j] += N[v * 3 + j]; }
      q.open += R[v * 4 + 1]; q.k++; of[v] = c;
    }
    const o = { p: [], n: [], si: [], sw: [], idx: [], role: [] };
    for (const q of C) {
      const v = q.src, l = Math.hypot(q.n[0], q.n[1], q.n[2]) || 1, nx = q.n[0] / l, ny = q.n[1] / l, nz = q.n[2] / l;
      const x = q.p[0] / q.k, y = q.p[1] / q.k, z = q.p[2] / q.k;
      o.p.push(x + nx * 0.012, y + ny * 0.01, z + nz * 0.012); o.n.push(nx, ny, nz);
      const b = [0, 1, 2, 3].sort((i, j) => SW[v * 4 + j] - SW[v * 4 + i]);
      const w0 = SW[v * 4 + b[0]], w1 = SW[v * 4 + b[1]];
      o.si.push(SI[v * 4 + b[0]], SI[v * 4 + b[1]]); o.sw.push(w0 / (w0 + w1 || 1));
      const arm = R[v * 4 + 3] > 0.5, pack = R[v * 4 + 2] > 0.5 && y > 0.9 && y < 1.5 && Math.abs(x) < 0.2;
      let r = 0, t = 0;
      if (R[v * 4] > 0.5 && (y < 1.4 || z > 0.04)) r = 1;
      else if (y < 0.16) r = 3;
      else if (pack) r = 2;
      else if (y > 1.34 && y < 1.46) t = 0.7;
      else if (arm && Math.abs(y - 1.27) < 0.05) t = 0.6;
      else if (Math.abs(y - 1.04) < 0.045 && Math.abs(x) < 0.2) r = 5;
      else if (y < 0.45) r = 7;
      else if (y < 0.95 && !arm) r = 6;
      let k = (0.5 + 0.6 * (q.open / q.k || 1)) * (0.85 + 0.22 * clamp(y / 1.5, 0, 1));
      if (y > 1.5) k *= 0.78;
      o.role.push([r, t, k, y]);
    }
    const seen = new Set();
    for (let i = 0; i < I.length; i += 3) {
      const a = of[I[i]], b = of[I[i + 1]], c = of[I[i + 2]];
      if (a === b || b === c || a === c) continue;
      const lo = Math.min(a, b, c), hi = Math.max(a, b, c), key = (lo * C.length + (a + b + c - lo - hi)) * C.length + hi;
      if (seen.has(key)) continue;
      seen.add(key); o.idx.push(a, b, c);
    }
    return o;
  }
  function lightFigure(R) {
    if (!light) light = lightBody(R.geo);
    const U = R.uniform, lift = (c, k = 1.25) => new THREE.Color(c).multiplyScalar(k);
    const legs = lift(U.cloth).multiply(new THREE.Color(U.legs[0], U.legs[1], U.legs[2])).multiplyScalar(0.8), boots = lift('#201810');
    const role = [lift(U.cloth), lift('#8a6448', 1.1), lift(U.pack, 1.05), boots, lift('#444444'), lift(U.boots ? U.web : '#3a2f22'), legs, U.boots ? boots.clone().multiplyScalar(1.3) : legs.clone().lerp(lift('#8a8068'), 0.45)];
    const o = { p: light.p.slice(), n: light.n.slice(), si: light.si.slice(), sw: light.sw.slice(), idx: light.idx.slice(), col: [], team: [] };
    for (const [r, t, k, y] of light.role) { const c = role[r]; o.col.push(c.r * k, c.g * k, c.b * k); o.team.push(t, y); }
    const kit = (g, bone, c, t, y) => {
      const base = o.p.length / 3, p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) { o.p.push(p.getX(i), p.getY(i), p.getZ(i)); o.n.push(n.getX(i), n.getY(i), n.getZ(i)); o.col.push(c.r, c.g, c.b); o.team.push(t, y); o.si.push(bone, bone); o.sw.push(1); }
      for (const i of g.index.array) o.idx.push(base + i);
    };
    const hc = lift(U.helmet, 1.3), br = U.kind === 'brodie';
    kit(new THREE.BoxGeometry(0.06, 0.08, 0.75).translate(0, 0.045, 0.05), NB + 1, new THREE.Color('#4a3222'), 0, 1.2);
    kit(new THREE.BoxGeometry(0.04, 0.05, 0.52).translate(0, 0.06, 0.67), NB + 1, new THREE.Color('#2a2928'), 0, 1.2);
    kit(new THREE.SphereGeometry(0.13, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.08, br ? 1.0 : 1.2, 1.15).translate(0, 0.04, 0.01), NB, hc, 0.5, 1.6);
    kit(new THREE.CylinderGeometry(0.165, 0.18, 0.03, 8, 1, true).scale(1, 1, 1.15).translate(0, br ? 0.06 : 0.02, 0.01), NB, hc, 0.2, 1.6);
    const g = new THREE.BufferGeometry(), set = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
    set('position', o.p, 3); set('normal', o.n, 3); set('color', o.col, 3); set('team', o.team, 2); set('bones', o.si, 2); set('hold', o.sw, 1);
    g.setIndex(o.idx);
    return g;
  }

  const sets = {};
  let group = null, eye = null, groundAt = null, frame = 0, clock = 0, open = false;
  function makeSet(key, geo, mat, cap, grows) {
    const S = { n: 0, cap, mesh: null, grows };
    S.make = (cap) => {
      const old = S.mesh, m = new THREE.InstancedMesh(geo, mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      for (const a of ['look', 'mixA', 'mixB']) {
        const at = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
        if (old) at.array.set(geo.attributes[a].array);
        S[a] = at;
      }
      if (old) { geo.dispose(); m.instanceMatrix.array.set(old.instanceMatrix.array); m.instanceColor.array.set(old.instanceColor.array); group.remove(old); old.dispose(); }
      for (const a of ['look', 'mixA', 'mixB']) geo.setAttribute(a, S[a]);
      m.customDepthMaterial = depthMaterial();
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
      const sp = geo.userData.split;
      if (sp) { m.onBeforeShadow = () => geo.setDrawRange(sp[0], sp[1]); m.onAfterShadow = () => geo.setDrawRange(0, sp[0]); }
      m.count = 0; m.visible = false; m.name = 'air-fight';
      group.add(m); S.mesh = m; S.cap = cap;
    };
    S.make(cap);
    if (D.AirKit) D.AirKit.add(S, key, geo, mat, S.mesh.customDepthMaterial, { role: light && light.role }, THREE);
    if (D.AirHelm) D.AirHelm.add(S, key, geo, mat, THREE);
    return (sets[key] = S);
  }
  const SPARE = 12; // men fading out of full detail
  function fullSet(C) {
    const key = D.FPWW1.nationOf(C.owner) + (C.heavy ? ':h' : '');
    if (sets[key]) return sets[key];
    const K = D.AirMen.kit(C.owner, C.heavy, SKIN, DITHER, lib.tex);
    return makeSet(key, K.geo, K.mat, D.AirMen.MOST + SPARE, false);
  }
  function lightSet(owner) {
    const key = 'l:' + D.FPWW1.nationOf(owner);
    return sets[key] || makeSet(key, lightFigure(D.FPSoldiers.rig(owner, 'infantry')), lightMat || (lightMat = lightMaterial()), 128, true);
  }

  const canBake = () => !!(D.FPIdle && D.FPIdle.drill && D.FPFall && D.FPSoldiers && D.FPSoldiers.create && D.AirMen.kit && D.FPFrame);
  let baking = null, unheard = false;
  const alone = { gather: () => [] };
  /** Carry the bake on for about `ms`, on ground of its own and with its own run of chance. */
  function bakeOn(owner, ms) {
    if (!baking) {
      let s = 153;
      baking = { job: bake(owner), rnd: () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296), at: performance.now() };
    }
    const I = D.FPIdle, was = Math.random, hulls0 = I.hulls, prone0 = I.prone, t0 = performance.now();
    Math.random = baking.rnd; I.hulls = alone; I.prone = true; I.held = baking.at;
    try {
      for (;;) {
        const s = baking.job.next();
        if (s.done) { lib = s.value; baking = null; return true; }
        if (performance.now() - t0 > ms) return false;
      }
    } finally { Math.random = was; I.hulls = hulls0; I.prone = prone0; I.held = 0; bakeMs += performance.now() - t0; }
  }
  function ready(owner) {
    unheard = false;
    if (lib) return true;
    if (failed || !THREE) return false;
    try {
      if (!canBake()) throw new Error('no soldiers to pose');
      bakeOn(owner, Infinity);
    } catch (e) { failed = true; lib = null; baking = null; console.warn('air soldiers kept plain', e); return false; }
    return true;
  }
  /** Bake the poses ahead of a flight, a little at a time. True once nothing is left to do. */
  function prepare(three, owner, ms) {
    if (lib || failed || !API.on || !three || !D.AirMen || !canBake() || !D.FPIdle.three) return true;
    THREE = THREE || three;
    // Left for the first flight to report, should it fail.
    try { if (!bakeOn(owner, ms)) return false; unheard = true; } catch (e) { baking = null; API.prepare = null; }
    return true;
  }

  function sample(c, t, out, o) {
    if (c.n === 1) { out[o] = out[o + 1] = c.at; out[o + 2] = 0; return; }
    let f;
    if (c.once) {
      let u;
      if (c.warp) u = t < c.land ? (0.75 * Math.max(0, t)) / c.land : 0.75 + 0.25 * Math.min(1, (t - c.land) / Math.max(1e-3, c.dur - c.land));
      else u = clamp(t / c.dur, 0, 1);
      f = u * (c.n - 1);
      const i = Math.min(c.n - 2, Math.floor(f));
      out[o] = c.at + i; out[o + 1] = c.at + i + 1; out[o + 2] = f - i;
    } else {
      f = (((t / c.dur) % 1) + 1) % 1 * c.n;
      const i = Math.min(c.n - 1, Math.floor(f));
      out[o] = c.at + i; out[o + 1] = c.at + ((i + 1) % c.n); out[o + 2] = f - i;
    }
  }
  const A4 = [0, 0, 0, 1], B4 = [0, 0, 0, 0];
  function put(S, m, col, dim, fade, dull) {
    if (S.n >= S.cap) { if (!S.grows) return false; S.make(S.cap * 2); }
    const i = S.n++, o = i * 4;
    S.mesh.setMatrixAt(i, W);
    const c = S.mesh.instanceColor.array; c[i * 3] = col.r * dim; c[i * 3 + 1] = col.g * dim; c[i * 3 + 2] = col.b * dim;
    const L = S.look.array; L[o] = m.look[0] * dull; L[o + 1] = m.look[1] * dull; L[o + 2] = m.look[2] * dull; L[o + 3] = m.look[3];
    const a = S.mixA.array, b = S.mixB.array;
    a[o] = A4[0]; a[o + 1] = A4[1]; a[o + 2] = A4[2]; a[o + 3] = A4[3];
    b[o] = B4[0]; b[o + 1] = B4[1]; b[o + 2] = B4[2]; b[o + 3] = fade;
    return true;
  }

  const BD = [0, 0, 0, 0];
  function body(s) {
    const a = lib.meta[s[0]].b, b = lib.meta[s[1]].b, w = s[2];
    for (let i = 0; i < 3; i++) BD[i] = a[i] + (b[i] - a[i]) * w;
  }
  let W, W2, nrm, qt, qy, Y, pos, scl, tip;
  const rocks = [];
  /** Lay a frame on the ground: yaw about the up axis, leaned by `lean` onto the slope. */
  function frameOn(M, yaw, lean) {
    qy.setFromAxisAngle(Y, yaw);
    if (lean > 0.001 && (M.nx || M.nz)) { nrm.set(M.nx * lean, 1, M.nz * lean).normalize(); qt.setFromUnitVectors(Y, nrm); qy.premultiply(qt); }
    return qy;
  }
  function survey(M, x, z, r, slopes) {
    if (Math.abs(x - M.gx) + Math.abs(z - M.gz) < (slopes ? 0.08 : 0.04) && (M.sl || !slopes)) return;
    M.gx = x; M.gz = z; M.gy = groundAt(x, z); M.sl = slopes;
    if (!slopes) { M.nx = M.nz = 0; return; }
    const a = groundAt(x + r, z), b = groundAt(x - r, z), c = groundAt(x, z + r), d = groundAt(x, z - r);
    M.nx = clamp((b - a) / (2 * r), -0.45, 0.45); M.nz = clamp((d - c) / (2 * r), -0.45, 0.45);
    // Rest on the high points rather than sink into them.
    M.lift = clamp(((a + b + c + d) / 4 - M.gy) * 0.7, 0, 0.12);
  }

  let hulls = [], hullN = 0, near = 0, count = { full: 0, light: 0 };
  function gatherHulls(game) {
    hullN = 0;
    const U = game && game.units, defs = D.config && D.config.units;
    if (!U || !defs) return;
    for (let i = 0; i < U.length; i++) {
      const u = U[i], d = defs[u.type];
      if (!d || d.kind !== 'vehicle' || u.hp <= 0) continue;
      const H = hulls[hullN] || (hulls[hullN] = {}); hullN++;
      H.x = u.x * TILE; H.z = u.y * TILE; H.c = Math.cos(u.facing || 0); H.s = Math.sin(u.facing || 0);
      const sz = D.Crash && D.Crash.size ? D.Crash.size(u.type) : null;
      H.l = sz ? sz[0] : 3.2; H.w = sz ? sz[1] : 1.8;
    }
  }
  let hullsAt = -1;
  function hullRoom(x, z) {
    if (D.AirBerth && D.AirBerth.live()) return D.AirBerth.room(x, z);
    if (hullsAt !== frame) { hullsAt = frame; gatherHulls(field); }
    let r = 9;
    for (let i = 0; i < hullN; i++) {
      const H = hulls[i], dx = x - H.x, dz = z - H.z;
      if (dx > 8 || dx < -8 || dz > 8 || dz < -8) continue;
      r = Math.min(r, Math.max(Math.abs(dx * H.c + dz * H.s) - H.l, Math.abs(dz * H.c - dx * H.s) - H.w));
    }
    return r;
  }
  const game = () => (D.Loop && D.Loop.game) || null;

  // ---------- the end of a drawn barrel, for js/fp/airrounds.js ----------
  const ends = {}, GM = new Float32Array(12), G1 = [0, 0, 0], G2 = [0, 0, 0];
  /** Where the barrel of a rifle ends in its own frame, short of any bayonet. */
  function barrelEnd(owner, heavy) {
    const key = owner + (heavy ? ':h' : '');
    if (ends[key]) return ends[key];
    let end = [0.07, heavy ? 1.17 : 0.8];
    const R = D.FPSoldiers.rig(owner, heavy ? 'trooper' : 'infantry'), g = R && R.model.getObjectByName('rifle');
    const P = g && g.geometry && g.geometry.attributes.position;
    if (P) {
      let z = 0;
      for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i)) > 0.006 && P.getZ(i) > z) z = P.getZ(i);
      let y0 = 9, y1 = -9;
      for (let i = 0; i < P.count; i++) if (P.getZ(i) > z - 0.04 && P.getZ(i) <= z) { y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i)); }
      if (z > 0.4 && y1 >= y0) end = [(y0 + y1) / 2, z];
    }
    return (ends[key] = end);
  }
  function gunRow(c, t, w) {
    sample(c, t, G1, 0);
    const o = (NB + 1) * 12, a = G1[0] * STRIDE + o, b = G1[1] * STRIDE + o, k = G1[2];
    for (let i = 0; i < 12; i++) GM[i] += (lib.data[a + i] * (1 - k) + lib.data[b + i] * k) * w;
  }

  const API = (D.AirFight = {
    on: true, FALLS, STANCES, prepare,
    logic: { nominal, enlist, think, fell, sink, listen, go, flatOf, sample, reseed: (s) => { seed = s; log = []; field = null; if (D.AirShock) D.AirShock.reseed(s); } },
    begin(three, g, cam, heightAt) {
      THREE = three; group = g; eye = cam; groundAt = heightAt; frame++; open = true;
      if (!W && three) { W = new THREE.Matrix4(); W2 = new THREE.Matrix4(); nrm = new THREE.Vector3(); qt = new THREE.Quaternion(); qy = new THREE.Quaternion(); Y = new THREE.Vector3(0, 1, 0); pos = new THREE.Vector3(); scl = new THREE.Vector3(); tip = new THREE.Vector3(); }
      near = 0;
      if (D.AirShock) D.AirShock.begin(0);
      if (D.AirTrigger) D.AirTrigger.begin();
      if (D.AirAbout) D.AirAbout.begin();
      if (D.AirLain) D.AirLain.begin(three, g, cam, heightAt);
      if (D.AirKit) D.AirKit.begin(three);
      if (D.AirHelm) D.AirHelm.begin(three);
      if (lib && !unheard) listen(game(), clock);
    },
    /** Meshes made ahead so their shaders compile before they are needed. */
    standAhead(owner, g, full) { if (!API.on || !lib || eye || !g) return null; group = g; return (full ? fullSet({ owner, heavy: false }) : lightSet(owner)).mesh; },
    standIns(owner) {
      if (!API.on || !eye || !ready(owner)) return [];
      return [fullSet({ owner, heavy: false }).mesh, lightSet(owner).mesh];
    },
    leave() { if (D.AirKit) D.AirKit.leave(); if (D.AirHelm) D.AirHelm.leave(); if (D.AirLain) D.AirLain.leave(); if (D.AirShock) D.AirShock.leave(); if (D.AirTrigger) D.AirTrigger.leave(); if (D.AirAbout) D.AirAbout.leave(); eye = null; open = false; log = []; field = null; hullN = 0; hullsAt = -1; for (const k in sets) { sets[k].n = 0; sets[k].mesh.count = 0; sets[k].mesh.visible = false; } },
    stats: () => ({ ready: !!lib, bakeMs: Math.round(bakeMs), rows: lib ? lib.rows : 0, full: count.full, light: count.light, lightTris: light ? light.idx.length / 3 : 0 }),
    table: () => lib && lib.clips,
    poses: () => lib, // read-only, for js/fp/airlain.js
    /** Where a man's head and hips are drawn, in his own frame. For inspection. */
    joints(M) { const o = [0, 0, 0]; sample(M.c, M.t, o, 0); return lib.meta[o[2] < 0.5 ? o[0] : o[1]]; },
    of: (v) => v.obj.crowd.fight,
    /** The end of man i's barrel as drawn, and the way it points: out { x, y, z, dx, dy, dz }. */
    bore(v, i, out) {
      const C = v.obj.crowd, S = C && C.fight, M = S && S.men[i];
      if (!lib || !M || !M.c || !M.drawn) return null;
      const w = M.f ? sm(M.k) : 1;
      GM.fill(0); gunRow(M.c, M.t, w); if (M.f) gunRow(M.f, M.ft, 1 - w);
      const E = S.lod >= 0.5 ? barrelEnd(C.owner, C.heavy) : (G2[0] = 0.06, G2[1] = 0.93, G2), F = M.drawn;
      const x = GM[1] * E[0] + GM[2] * E[1] + GM[3], y = GM[5] * E[0] + GM[6] * E[1] + GM[7], z = GM[9] * E[0] + GM[10] * E[1] + GM[11];
      out.x = F[0] * x + F[4] * y + F[8] * z + F[12]; out.y = F[1] * x + F[5] * y + F[9] * z + F[13]; out.z = F[2] * x + F[6] * y + F[10] * z + F[14];
      const dx = F[0] * GM[2] + F[4] * GM[6] + F[8] * GM[10], dy = F[1] * GM[2] + F[5] * GM[6] + F[9] * GM[10], dz = F[2] * GM[2] + F[6] * GM[6] + F[10] * GM[10], l = Math.hypot(dx, dy, dz) || 1;
      out.dx = dx / l; out.dy = dy / l; out.dz = dz / l;
      return out;
    },

    /** Draw one squad seen from the air. False leaves it to the older path. */
    draw(v, o, C, Q, dt, grow, F, shade) {
      if (!API.on || !eye || !open || !ready(C.owner)) return false;
      dt = Math.max(0, dt);
      const p = o.position, dead = C.dead >= 0, u = v.u;
      const dist = D.AirMen.apparent(Math.hypot(p.x - eye.position.x, p.y - eye.position.y, p.z - eye.position.z), eye.projectionMatrix.elements[5]);
      let S = C.fight, fresh = false;
      if (!S || S.Q !== Q) {
        S = C.fight = enlist(C, Q, u ? u.id : Math.floor(C.men[0].t * 1000)); S.Q = Q; S.lod = -1; fresh = true;
        S.F = F;
        S.room = (M) => {
          const P = Q.men[M.i], x = Q.x + P.ox + P.dx + M.ex, z = Q.z + P.oz + P.dz + M.ez, fx = -Math.sin(P.yaw) * S.k, fz = -Math.cos(P.yaw) * S.k;
          for (let s = -0.9; s <= 0.91; s += 0.9) {
            const ex = x + fx * s, ez = z + fz * s;
            for (let j = 0; j < Q.men.length; j++) if (j !== M.i) {
              const O = Q.men[j], ox = Q.x + O.ox + O.dx + S.men[j].ex, oz = Q.z + O.oz + O.dz + S.men[j].ez, lies = S.men[j].lie;
              if (Math.hypot(ex - ox, ez - oz) < (lies ? 1.0 : 0.6) * S.k) return false;
            }
            if (hullRoom(ex, ez) < (D.AirBerth && D.AirBerth.live() ? 0.25 : 0.6)) return false;
            if (D.AirApart && D.AirApart.near(P, ex, ez, 0.6)) return false;
            if (S.F && D.FPDetour.room(S.F.near(ex, ez, 2, rocks), ex, ez, 1) < 0.3) return false;
          }
          return true;
        };
      }
      S.F = F;
      const away = frame - S.seen > 3;
      S.seen = frame;
      // Far off, and in great crowds, men keep their stances but drop the small business.
      const far = dist > 220 || ++near > 90;
      if (dead) {
        if (!S.dead) {
          if (fresh || away) think(S, Q, u, 0, Q.run, Q.aim > 0, true, true, 1);
          const g = game();
          let B = null;
          if (g && u && D.FPFall) { listen(g, clock); B = D.FPFall.cause(g, u); }
          if (D.AirShock) B = D.AirShock.cause(S, Q, B);
          fell(S, Q, B, (x, z) => Math.min(hullRoom(x, z), F ? D.FPDetour.room(F.near(x, z, 2, rocks), x, z, 1) : 9));
          S.y0 = p.y; S.blow = B;
        }
        sink(S, away && !fresh ? 5 : dt);
      } else {
        const sp = Math.hypot(Q.vx, Q.vz), stride = (D.FPSoldiers.gait && D.FPSoldiers.gait.GAIT.stride) || 3.6;
        const pace = clamp((sp * lib.clips.run.dur) / (stride * C.s), 0.8, 1.9);
        if (!S.held) think(S, Q, u, dt, Q.run, Q.aim > 0, fresh || away, far, pace);
        if (D.AirTrigger) D.AirTrigger.drawn(S, v);
      }

      // Detail eases in and out.
      const full = S.forceLod !== undefined ? S.forceLod : D.AirMen.wants(C, p);
      if (S.lod < 0 || away) S.lod = full ? 1 : 0;
      else S.lod = clamp(S.lod + (full ? dt : -dt) / 0.35, 0, 1);
      let FS = null;
      if (S.lod > 0) { FS = S.full || (S.full = fullSet(C)); if (FS.n + C.men.length > FS.cap) { FS = null; S.lod = 0; } }
      const LS = S.lod < 1 ? S.light || (S.light = lightSet(C.owner)) : null;
      const sunk = dead ? Math.min(0, p.y - S.y0) : 0, left = dead ? 1 - clamp(-sunk / 0.8, 0, 1) : 1;

      for (let i = 0; i < S.men.length; i++) {
        const M = S.men[i], m = C.men[i], P = Q.men[i], k = C.s * m.k * grow;
        const x = p.x + P.ox + P.dx + M.ex + M.sx, z = p.z + P.oz + P.dz + M.ez + M.sz;
        sample(M.c, M.t, A4, 0);
        let flat = flatOf(M.c, M.t), c = M.c;
        if (M.f) { sample(M.f, M.ft, B4, 0); A4[3] = sm(M.k); flat = flatOf(M.f, M.ft) + (flat - flatOf(M.f, M.ft)) * A4[3]; } else A4[3] = 1;
        // Where the body lies, in the world.
        const cy = Math.cos(M.yaw), sy = Math.sin(M.yaw), g = lib.meta[A4[2] < 0.5 ? A4[0] : A4[1]];
        let bx = 0, bz = 0, len = 0, ax = 0;
        if (flat > 0.001) {
          // The line of the body, followed smoothly between frames and clips.
          body(A4); ax = c.axis;
          if (M.f) { const x0 = BD[0], z0 = BD[1], l0 = BD[2], w = A4[3]; body(B4); BD[0] += (x0 - BD[0]) * w; BD[1] += (z0 - BD[1]) * w; BD[2] += (l0 - BD[2]) * w; if (M.f.lie > c.lie) ax = M.f.axis; }
          bx = BD[0] * k; bz = BD[1] * k; len = BD[2];
        }
        const wx = (bx * cy + bz * sy) * flat, wz = (-bx * sy + bz * cy) * flat;
        if (dist < 300 || M.gx === 1e9 || ((frame + S.id) & 7) === 0) survey(M, x + wx, z + wz, 0.8 * k, flat > 0.05 && dist < 260);
        // The frame's origin lies off the middle of the body, where the ground was read.
        const gy = M.gy + (M.sl ? M.lift * flat + (M.nx * (M.gx - x) + M.nz * (M.gz - z)) : 0);
        let y = gy - 0.03 + sunk;
        if (F && F.floor && P.w) y = dead ? y + (P.w.y || 0) : D.FPDetour.stand(F, P.w, x, z, y, dt, false);
        const yaw = M.yaw + (!dead && P.w && P.w.turn ? P.w.turn : 0);
        W.compose(pos.set(x, y, z), frameOn(M, yaw, flat), scl.set(k, k, k));
        if (!dead) (M.drawn || (M.drawn = new Float32Array(16))).set(W.elements); // for js/fp/airrounds.js
        // The fallen lose their color, so that they are told from men firing prone.
        const gone = dead && M.fall.on ? sm((M.fall.age - M.fall.at) / 1.6) : 0, dim = 0.9 - 0.5 * gone, dull = 1 - 0.22 * gone;
        const mix = S.lod > 0 && S.lod < 1;
        if (FS) { if (put(FS, m, C.col, dim, mix ? Math.max(0.01, S.lod) : 0, dull) && (!D.AirHelm || D.AirHelm.put(FS, S, i, gone)) && D.AirKit) D.AirKit.put(FS, S, i); count.f++; }
        if (LS) { if (put(LS, m, C.col, dim, mix ? -Math.max(0.01, S.lod) : 0, dull) && (!D.AirHelm || D.AirHelm.put(LS, S, i, gone)) && D.AirKit) D.AirKit.put(LS, S, i); count.l++; }
        if (i === (S.shOn && D.AirShock ? D.AirShock.shooter(S) : 0) && !dead && v.parts && v.parts.muzzle) {
          const src = c.sh || (c.way && M.u < 1) ? g.tip : (M.acting ? M.base : c).tip;
          tip.set(src[0], src[1], src[2]).applyMatrix4(W);
          o.worldToLocal(tip);
          v.parts.muzzle.position.copy(tip); v.parts.muzzle.updateMatrixWorld(true);
        }
        // Shade under him, drawn out along the body as he lies down.
        if (left > 0.05 && dist < 320) {
          const wide = (1.1 + 0.1 * flat) * k * left, long = (1.1 + (Math.max(1.4, len + 1.0) - 1.1) * flat) * k * left;
          // Turn the short way from his facing to the line of the body.
          let da = wrap(ax); if (da > Math.PI / 2) da -= Math.PI; else if (da < -Math.PI / 2) da += Math.PI;
          W2.compose(pos.set(x + wx, y - (M.sl ? M.nx * wx + M.nz * wz : 0) + 0.12, z + wz), frameOn(M, yaw + da * flat, 1), scl.set(wide, 1, long));
          if (!(D.AirLain && D.AirLain.shade(M, W, W2, A4, B4, flat, left, dist, y - gy + 0.03 - sunk, sunk, F && P.w ? F : null))) shade(W2);
        }
      }
      return true;
    },

    end(dt) {
      if (open) { clock += Math.max(0, dt || 0); if (D.AirShock) D.AirShock.end(Math.max(0, dt || 0)); if (D.AirTrigger) D.AirTrigger.end(Math.max(0, dt || 0)); }
      if (count.f || count.l) { count.full = count.f; count.light = count.l; }
      count.f = count.l = 0;
      if (D.AirKit) D.AirKit.end();
      if (D.AirHelm) D.AirHelm.end();
      for (const k in sets) {
        const S = sets[k], m = S.mesh;
        m.count = S.n; m.visible = S.n > 0;
        if (S.n) for (const a of [m.instanceMatrix, m.instanceColor, S.look, S.mixA, S.mixB]) { a.clearUpdateRanges(); a.addUpdateRange(0, S.n * a.itemSize); a.needsUpdate = true; }
        S.n = 0;
      }
      if (D.AirLain) D.AirLain.end(open, dt);
      open = false;
    },
  });
  count.f = count.l = 0;
})(typeof window !== 'undefined' ? window : globalThis);
