/* global Dune2 */
/**
 * Hands that close around the rifle, for soldiers seen close in the tank view.
 *
 * The model has no finger bones. Men near the eye, or large in the gun sight, are drawn
 * with a copy of the body whose stiff hands give way to jointed ones. Each hand is seated
 * on the stock where the arm holds it, fingers wrapped one way and thumb the other, and
 * opens to a loose curl when it lets go. The 17 bones of the rig, the rifle and the shared
 * body are left alone: the copy and its extra joints are worn only while a frame is drawn.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let T = null, K = null, rig = null, tried = null;

  const IN = 24, OUT = 27; // metres, as seen without zoom, inside which hands are jointed
  const MOST = 14; // men drawn so at once
  const CLOSE = 0.16, OPEN = 0.2; // seconds to take hold and to let go
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const toward = (x, to, d) => (x < to ? Math.min(to, x + d) : Math.max(to, x - d));

  // ---------- the hand ----------
  // Hand space: origin at the wrist, +y to the fingertips, +z out of the palm. The thumb of a
  // right hand lies toward +x, of a left toward -x.
  const PALM = 0.088; // wrist to the middle knuckle
  const THICK = 0.0125; // half the palm
  // [across, along, out, lengths of three joints, radius] for index to little finger, then thumb.
  const DIGITS = [
    [0.0295, 0.085, 0, [0.038, 0.027, 0.023], 0.0112],
    [0.0100, 0.090, -0.001, [0.042, 0.030, 0.024], 0.0114],
    [-0.0097, 0.086, 0, [0.039, 0.029, 0.023], 0.0110],
    [-0.0285, 0.079, 0.002, [0.032, 0.023, 0.021], 0.0100],
    [0.022, 0.026, 0.006, [0.040, 0.030, 0.025], 0.0125],
  ];
  const PER = 1 + DIGITS.length * 3; // joints of one hand
  // Curl of each joint when the hand hangs loose, and when it pinches a bolt or a clip.
  const LOOSE = [[0.28, 0.45, 0.25], [0.36, 0.55, 0.3], [0.44, 0.62, 0.34], [0.52, 0.7, 0.38]];
  const PINCH = [[0.55, 0.85, 0.45], [0.75, 1.05, 0.55], [0.9, 1.15, 0.6], [1.0, 1.2, 0.6]];
  const SPREAD = [0.05, 0.0, -0.04, -0.09];

  // ---------- the rifle ----------
  // Sections of the stock in soldierkit.js: [z, centre y, half width, half height].
  const STOCK = [[-0.33, -0.014, 0.02, 0.062], [-0.3, -0.012, 0.022, 0.062], [-0.2, -0.004, 0.021, 0.05], [-0.12, 0.004, 0.018, 0.036],
    [-0.07, 0.012, 0.016, 0.024], [-0.03, 0.024, 0.017, 0.022], [0.01, 0.036, 0.021, 0.03], [0.14, 0.04, 0.022, 0.03], [0.2, 0.046, 0.021, 0.026]];

  /** What a hand closes around at `z` along the rifle: wood and the steel over it. */
  function section(gun, z, out) {
    const end = gun.end, S = STOCK;
    let cy, hw, hh;
    if (z >= 0.2) {
      const mid = end * 0.7;
      if (z > end) { hw = gun.heavy ? 0.022 : 0.013; const by = gun.heavy ? 0.075 : 0.07; out.cy = by; out.a = hw; out.b = hw; return out; }
      const k1 = clamp((z - 0.2) / (mid - 0.2), 0, 1), k2 = clamp((z - mid) / (end - mid), 0, 1);
      cy = lerp(lerp(0.046, 0.05, k1), 0.054, k2); hw = lerp(lerp(0.021, 0.019, k1), 0.016, k2); hh = lerp(lerp(0.026, 0.022, k1), 0.017, k2);
    } else {
      let i = 0;
      while (i < S.length - 2 && z > S[i + 1][0]) i++;
      const A = S[i], B = S[i + 1], k = clamp((z - A[0]) / (B[0] - A[0]), 0, 1);
      cy = lerp(A[1], B[1], k); hw = lerp(A[2], B[2], k); hh = lerp(A[3], B[3], k);
    }
    let lo = cy - hh, hi = cy + hh;
    if (gun.wood) hi = Math.min(hi + 0.004, 0.06);
    else if (gun.heavy) {
      if (z > -0.06 && z < 0.22) { hi = Math.max(hi, 0.103); hw = Math.max(hw, 0.027); }
      else if (z >= 0.22) { hi = Math.max(hi, 0.075 + 0.024); hw = Math.max(hw, 0.023); }
    } else {
      if (z > -0.06 && z < -0.03) hi = Math.max(hi, lerp(hi, 0.081, clamp((z + 0.06) / 0.02, 0, 1)));
      else if (z >= -0.03 && z < 0.15) hi = Math.max(hi, 0.089);
      else if (z >= 0.15) hi = Math.max(hi, 0.083);
      if (z > 0.055 && z < 0.125) lo = Math.min(lo, -0.017);
    }
    out.cy = (lo + hi) / 2; out.a = hw * 1.04; out.b = ((hi - lo) / 2) * 1.04;
    return out;
  }

  // ---------- small helpers ----------
  function tools() {
    const V = () => new T.Vector3(), Q = () => new T.Quaternion(), M = () => new T.Matrix4();
    K = { V, Q, M, one: new T.Vector3(1, 1, 1), X: new T.Vector3(1, 0, 0), Y: new T.Vector3(0, 1, 0), Z: new T.Vector3(0, 0, 1) };
    for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'n', 'o', 't', 'x', 'y', 'z', 'S', 'E', 'W', 'E2', 'W2', 'p', 'q', 'look']) K[n] = V();
    for (const n of ['q1', 'q2', 'q3', 'q4']) K[n] = Q();
    for (const n of ['m1', 'm4', 'inv', 'gun', 'gunI']) K[n] = M();
    K.pts = [V(), V(), V(), V()];
    K.sec = { cy: 0, a: 0, b: 0 };
    K.sec2 = { cy: 0, a: 0, b: 0 };
  }

  /** Rotation whose +y runs along `dir` and whose +z leans toward `face`. */
  function frame(q, dir, face) {
    const y = K.y.copy(dir).normalize();
    const x = K.x.crossVectors(y, face);
    if (x.lengthSq() < 1e-10) x.set(1, 0, 0).cross(y);
    x.normalize();
    const z = K.z.crossVectors(x, y);
    return q.setFromRotationMatrix(K.m4.makeBasis(x, y, z));
  }
  /** Rotation whose +y runs along `dir` and whose +x leans toward `hinge`. */
  function hinged(q, dir, hinge) {
    const y = K.y.copy(dir).normalize();
    const z = K.z.crossVectors(hinge, y);
    if (z.lengthSq() < 1e-10) z.set(0, 0, 1).cross(y);
    z.normalize();
    const x = K.x.crossVectors(y, z);
    return q.setFromRotationMatrix(K.m4.makeBasis(x, y, z));
  }

  // ---------- shape ----------
  class Skin {
    constructor() { this.p = []; this.n = []; this.uv = []; this.si = []; this.sw = []; this.reg = []; this.kit = []; this.idx = []; }
    get count() { return this.p.length / 3; }
    vert(p, n, uv, b0, b1, w1, skin, open, arm, cur, bunch) {
      const l = Math.hypot(n.x, n.y, n.z) || 1;
      this.p.push(p.x, p.y, p.z); this.n.push(n.x / l, n.y / l, n.z / l);
      this.uv.push(clamp(uv[0], 0, 1), clamp(uv[1], 0, 1));
      w1 = clamp(w1 || 0, 0, 1);
      this.si.push(b0, w1 > 0 ? b1 : 0, 0, 0); this.sw.push(1 - w1, w1, 0, 0);
      open = clamp(open, 0.25, 1);
      this.reg.push(skin ? 1 : 0, open, 0, 0);
      this.kit.push(clamp(arm, 0, 1), open, clamp(cur || 0, -1, 1), clamp(bunch || 0, 0, 1));
      return this.count - 1;
    }
    /** A triangle wound to face the way its corners' normals point. */
    tri(a, b, c) {
      const P = this.p, N = this.n, i = a * 3, j = b * 3, k = c * 3;
      const ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2];
      const d = (uy * vz - uz * vy) * (N[i] + N[j] + N[k]) + (uz * vx - ux * vz) * (N[i + 1] + N[j + 1] + N[k + 1]) + (ux * vy - uy * vx) * (N[i + 2] + N[j + 2] + N[k + 2]);
      if (d < 0) this.idx.push(a, c, b); else this.idx.push(a, b, c);
    }
    /** Skin a run of rings, each a list of vertex numbers. */
    join(rings, closed) {
      for (let r = 0; r < rings.length - 1; r++) {
        const A = rings[r], B = rings[r + 1], n = Math.max(A.length, B.length);
        for (let i = 0; i < (closed === false ? n - 1 : n); i++) {
          const j = (i + 1) % n;
          if (B.length === 1) this.tri(A[i], A[j], B[0]);
          else if (A.length === 1) this.tri(A[0], B[i], B[j]);
          else { this.tri(A[i], A[j], B[i]); this.tri(A[j], B[j], B[i]); }
        }
      }
    }
  }

  /** Layout of one hand: where each digit starts and how it lies at rest. */
  function layout(side) {
    const s = side ? 1 : -1; // toward the thumb
    const digits = DIGITS.map((d, i) => {
      const root = new T.Vector3(d[0] * s, d[1], d[2]);
      const rest = new T.Quaternion();
      if (i === 4) frame(rest, new T.Vector3(0.62 * s, 0.72, 0.3), new T.Vector3(-0.75 * s, 0.1, 0.65));
      return { root, rest, len: d[3], r: d[4] };
    });
    return { s, digits };
  }

  function buildHand(skin, L, base, toRest, armBone, uv) {
    const s = L.s, p = K.V(), n = K.V(), c = K.V(), ax = K.V(), az = K.V(), ay = K.V();
    const put = (x, y, z, nx, ny, nz, b0, b1, w, open, cur) => skin.vert(p.set(x, y, z).applyMatrix4(toRest), n.set(nx, ny, nz).transformDirection(toRest), uv, b0, b1, w, 1, open, 1, cur, 0);

    // Wrist and palm. [y, half width, half depth, shift across, shift out, share of the forearm]
    const rows = [[-0.075, 0.03, 0.025, 0, 0, 1], [-0.04, 0.03, 0.024, 0, 0, 0.9], [-0.012, 0.0295, 0.021, 0, 0, 0.5], [0.012, 0.033, 0.0185, 0.002, 0.001, 0.12],
      [0.035, 0.040, 0.018, 0.003, 0.001, 0], [0.058, 0.042, 0.016, 0.001, 0, 0], [0.078, 0.042, 0.014, 0, -0.001, 0], [0.091, 0.040, 0.0118, 0, -0.001, 0], [0.1, 0.033, 0.007, 0, 0, 0]];
    const SEG = 14, rings = [];
    for (const [y, hw, hd, ox, oz, wa] of rows) {
      const ring = [];
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const ex = Math.sign(ca) * Math.pow(Math.abs(ca), 0.8), ez = Math.sign(sa) * Math.pow(Math.abs(sa), 0.85);
        let x = ex * hw + ox * s, z = ez * hd + oz, yy = y;
        const across = x * s;
        // The heel of the thumb swells on the palm side; the palm hollows a little.
        if (sa > 0 && y > 0 && y < 0.07) z += 0.007 * Math.max(0, across / 0.04) * Math.sin((y / 0.07) * Math.PI) - 0.003 * Math.max(0, 1 - Math.abs(across + 0.005) / 0.02) * Math.sin((y / 0.08) * Math.PI);
        // Knuckles fall away toward the little finger.
        if (y > 0.05) yy -= (y - 0.05) * 0.3 * clamp((0.01 - across) / 0.04, 0, 1) + (y - 0.05) * 0.1 * clamp((across - 0.01) / 0.03, 0, 1);
        const open = y < -0.01 ? 0.55 + (y + 0.075) * 4 : sa > 0 ? 0.78 : 0.95;
        ring.push(put(x, yy, z, ex / hw, y > 0.09 ? 40 : 0, ez / hd, base, armBone, wa, open, 0));
      }
      rings.push(ring);
    }
    rings.push([put(0, 0.103, 0, 0, 1, 0, base, 0, 0, 0.8, 0)]);
    skin.join(rings);

    // Fingers and thumb.
    L.digits.forEach((d, i) => {
      ax.set(1, 0, 0).applyQuaternion(d.rest); ay.set(0, 1, 0).applyQuaternion(d.rest); az.set(0, 0, 1).applyQuaternion(d.rest);
      const [l0, l1, l2] = d.len, tot = l0 + l1 + l2, b = base + 1 + i * 3, thumb = i === 4;
      // [along, scale, joint a, joint b, share of b, shade]
      const R = [[-0.014, thumb ? 1.25 : 0.8, base, b, 0.3, 0.8], [-0.003, thumb ? 1.35 : 1.04, base, b, 0.6, 0.92], [0.01, thumb ? 1.28 : 1.0, b, base, 0.15, 0.97],
        [l0 * 0.6, thumb ? 1.1 : 0.95, b, 0, 0, 1], [l0 - 0.005, 1.01, b, b + 1, 0.25, 1], [l0 + 0.004, 1.0, b + 1, b, 0.3, 0.95],
        [l0 + l1 * 0.6, 0.9, b + 1, 0, 0, 1], [l0 + l1, 0.95, b + 1, b + 2, 0.5, 0.93],
        [tot - 0.009, 0.86, b + 2, 0, 0, 1], [tot - 0.003, 0.6, b + 2, 0, 0, 1]];
      const N = 8, rr = [];
      const v = (along, ox, oz, nx, ny, nz, b0, b1, w, open) => {
        c.copy(d.root).addScaledVector(ay, along).addScaledVector(ax, ox).addScaledVector(az, oz);
        n.set(0, 0, 0).addScaledVector(ax, nx).addScaledVector(ay, ny).addScaledVector(az, nz);
        return put(c.x, c.y, c.z, n.x, n.y, n.z, b0, b1, w, open, 0);
      };
      for (const [t, k, b0, b1, w, sh] of R) {
        const ring = [], r = d.r * k, tip = t > tot - 0.008 ? 0.8 : 0;
        for (let j = 0; j < N; j++) {
          const a = ((j + 0.5) / N) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
          // Sides between fingers and the palm side sit in shade.
          const open = sh * (0.68 + 0.32 * Math.max(0, -sa) + (thumb ? 0.12 : 0) + (t > tot - 0.012 ? 0.08 : 0));
          ring.push(v(t, ca * r, sa * r * 0.92, ca, tip, sa, b0, b1, w, open));
        }
        rr.push(ring);
      }
      rr.push([v(tot + 0.0005, 0, 0, 0, 1, 0, b + 2, 0, 0, 0.9)]);
      skin.join(rr);
    });
  }

  // ---------- poses of the digits ----------
  const curls = () => Array.from({ length: 15 }, () => new T.Quaternion());

  /** Digits of a hand holding nothing. `pinch` draws them in as around a bolt knob. */
  function loose(L, pinch, out) {
    const e = new T.Euler();
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const a = lerp(LOOSE[i][j], PINCH[i][j], pinch);
      out[i * 3 + j].setFromEuler(e.set(a, 0, j ? 0 : -SPREAD[i] * L.s * (1 - pinch * 0.7), 'ZXY'));
    }
    const s = L.s;
    const q = frame(new T.Quaternion(), new T.Vector3(lerp(0.38, 0.3, pinch) * s, 0.85, lerp(0.38, 0.62, pinch)), new T.Vector3(-0.8 * s, 0.1, 0.6));
    out[12].copy(q);
    out[13].setFromAxisAngle(K.X, lerp(0.2, 0.45, pinch));
    out[14].setFromAxisAngle(K.X, lerp(0.25, 0.4, pinch));
    return out;
  }

  // ---------- closing on a bar ----------
  // Bar space: the bar runs along z through (0, 0); its section is an oval of half sizes a, b.

  const oval = (a, b, th, r, o) => { o.x = (a + r) * Math.cos(th); o.y = (b + r) * Math.sin(th); return o; };
  const O2 = { x: 0, y: 0 };
  /** Angle on the oval, `r` outside it, one chord `len` on from (x, y) going round by `w`. */
  function march(a, b, x, y, th, w, len, r) {
    let lo = th, hi = th, step = 0.15;
    for (let i = 0; i < 40; i++) {
      hi = lo + w * step;
      oval(a, b, hi, r, O2);
      if (Math.hypot(O2.x - x, O2.y - y) >= len) break;
      lo = hi;
    }
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      oval(a, b, m, r, O2);
      if (Math.hypot(O2.x - x, O2.y - y) >= len) hi = m; else lo = m;
    }
    return hi;
  }
  const angleOf = (a, b, x, y, r) => Math.atan2(y / (b + r), x / (a + r));

  /**
   * Seat hand L on a bar. `th` is where round the bar the palm bears, `dir` which way along
   * it the thumb points, `lean` how far the hand slants along it. `secAt(z)` gives the oval
   * there. Fills G.p, G.q (the wrist in bar space) and G.c (each joint's turn).
   */
  function seat(L, th, dir, lean, z0, secAt, G) {
    const w = L.s * dir; // the way round that the fingers go
    const S0 = secAt(z0, K.sec), a = S0.a, b = S0.b, cy = S0.cy;
    const ox = Math.cos(th), oy = Math.sin(th);
    const bear = Math.hypot(a * ox, b * oy) + THICK;
    const tx = -oy * w, ty = ox * w;
    const cl = Math.cos(lean), sl = Math.sin(lean);
    // The heel of the hand stands off the bar a little, easing the bend at the wrist.
    const ct = Math.cos(0.22), st = Math.sin(0.22), fx = tx * ct - ox * st, fy = ty * ct - oy * st;
    const F = K.f.set(fx * cl, fy * cl, dir * sl).normalize();
    const N = K.n.set(-(ox * ct + tx * st), -(oy * ct + ty * st), 0);
    frame(G.q, F, N);
    // The middle knuckle just past where the palm bears.
    const lead = 0.012;
    G.p.set(ox * bear + tx * lead, cy + oy * bear + ty * lead, z0).addScaledVector(F, -PALM);
    // Keep every knuckle outside the wood.
    let push = 0;
    for (let i = 0; i < 4; i++) {
      const d = L.digits[i], k = K.a.copy(d.root).applyQuaternion(G.q).add(G.p), S = secAt(k.z, K.sec2);
      const r = d.r * 0.7, ex = k.x / (S.a + r), ey = (k.y - S.cy) / (S.b + r), m = Math.hypot(ex, ey);
      if (m < 1) push = Math.max(push, (1 - m) * (S.a + S.b + 2 * r) * 0.5);
    }
    G.p.x += ox * push; G.p.y += oy * push;
    const hinge = K.h.set(0, 0, w);
    const P = K.pts;

    const chain = (i, prev) => {
      for (let j = 0; j < 3; j++) {
        const q = hinged(K.q1, K.b.subVectors(P[j + 1], P[j]), hinge);
        G.c[i * 3 + j].copy(prev).invert().multiply(q);
        prev = K.q2.copy(q);
      }
    };
    for (let i = 0; i < 4; i++) {
      const d = L.digits[i];
      P[0].copy(d.root).applyQuaternion(G.q).add(G.p);
      let drift = dir * sl * 0.55;
      let S = secAt(P[0].z, K.sec2);
      let ang = angleOf(S.a, S.b, P[0].x, P[0].y - S.cy, d.r);
      for (let j = 0; j < 3; j++) {
        const len = d.len[j], dz = len * drift, l2 = Math.sqrt(Math.max(1e-6, len * len - dz * dz));
        const z = P[j].z + dz;
        S = secAt(z, K.sec2);
        // A straight joint spans a curve, so stand it off a little more.
        const r = d.r * 0.8 + ((l2 * l2) / (8 * ((S.a + S.b) / 2 + d.r))) * 0.6;
        ang = march(S.a, S.b, P[j].x, P[j].y - S.cy, ang, w, l2, r);
        oval(S.a, S.b, ang, r, O2);
        P[j + 1].set(O2.x, S.cy + O2.y, z).sub(P[j]).setLength(len).add(P[j]);
        drift *= 0.8;
      }
      chain(i, G.q);
    }
    // Thumb the other way round, reaching on along the bar.
    {
      const d = L.digits[4];
      P[0].copy(d.root).applyQuaternion(G.q).add(G.p);
      let S = secAt(P[0].z, K.sec2);
      let ang = angleOf(S.a, S.b, P[0].x, P[0].y - S.cy, d.r);
      const along = G.thumb || [0.5, 0.75, 0.8];
      for (let j = 0; j < 3; j++) {
        const len = d.len[j], dz = dir * len * along[j], l2 = Math.sqrt(len * len - dz * dz), z = P[j].z + dz;
        S = secAt(z, K.sec2);
        const r = d.r * (j ? 0.85 : 1.1);
        oval(S.a, S.b, ang, r, O2);
        if (Math.hypot(O2.x - P[j].x, O2.y + S.cy - P[j].y) > l2) {
          // Too far to touch yet: reach in toward the bar.
          oval(S.a, S.b, ang - w * 0.9, r, O2);
        } else {
          ang = march(S.a, S.b, P[j].x, P[j].y - S.cy, ang, -w, l2, r);
          oval(S.a, S.b, ang, r, O2);
        }
        P[j + 1].set(O2.x, S.cy + O2.y, z).sub(P[j]).setLength(len).add(P[j]);
        ang = angleOf(S.a, S.b, P[j + 1].x, P[j + 1].y - S.cy, r);
      }
      let prev = G.q;
      for (let j = 0; j < 3; j++) {
        const mid = K.c.addVectors(P[j], P[j + 1]).multiplyScalar(0.5);
        S = secAt(mid.z, K.sec2);
        const q = frame(K.q1, K.b.subVectors(P[j + 1], P[j]), K.d.set(-mid.x, S.cy - mid.y, 0));
        G.c[12 + j].copy(prev).invert().multiply(q);
        prev = K.q2.copy(q);
      }
    }
    G.th = th; G.z = z0; G.lean = lean; G.dir = dir;
    return G;
  }

  // ---------- the body with jointed hands ----------
  function prepare(body) {
    const g = body.geometry, sk = body.skeleton;
    if (!g || !g.index || !sk || !g.attributes.skinIndex || !g.attributes.region) return null;
    const names = sk.bones.map((b) => b.name);
    const rest = (n) => new T.Vector3().setFromMatrixPosition(sk.boneInverses[names.indexOf(n)].clone().invert());
    const A = g.attributes, P = A.position.array, I = A.skinIndex.array, Wt = A.skinWeight.array, U = A.uv.array;
    const n = P.length / 3, nb = names.length;
    const weight = (i, b) => { let w = 0; for (let c = 0; c < 4; c++) if (I[i * 4 + c] === b) w += Wt[i * 4 + c]; return w; };
    const R = { src: g, nb, hands: [], inv: [] };
    const skin = new Skin();
    const cut = new Uint8Array(n), owner = new Int8Array(n).fill(-1);
    ['Left', 'Right'].forEach((nm, side) => {
      const up = names.indexOf(nm + 'UpperArm'), lo = names.indexOf(nm + 'LowerArm'), ha = names.indexOf(nm + 'Hand');
      const sg = side ? -1 : 1;
      const E = rest(nm + 'LowerArm'), W = rest(nm + 'Hand');
      const axis = W.clone().sub(E).normalize();
      // Middle of the cuff.
      const cuff = new T.Vector3(), lo3 = new T.Vector3(9, 9, 9), hi3 = new T.Vector3(-9, -9, -9), v = new T.Vector3();
      let skinUv = null, clothUv = null, best = 9;
      for (let i = 0; i < n; i++) {
        const wh = weight(i, ha), wl = weight(i, lo);
        if (wh + wl < 0.5) continue;
        v.fromArray(P, i * 3).sub(W);
        const t = v.dot(axis);
        owner[i] = side;
        if (t > CUT + 0.03) cut[i] = 1;
        if (t > -0.02 && t < 0.03) { v.addScaledVector(axis, -t); lo3.min(v); hi3.max(v); }
        if (wh > 0.99 && t > 0.07 && t < 0.1 && A.normal.array[i * 3] * sg > 0.8 && Math.abs(t - 0.085) < best) { best = Math.abs(t - 0.085); skinUv = [U[i * 2], U[i * 2 + 1]]; }
        if (!clothUv && wl > 0.99 && t < -0.08 && t > -0.12) clothUv = [U[i * 2], U[i * 2 + 1]];
      }
      if (lo3.x < 9) cuff.addVectors(lo3, hi3).multiplyScalar(0.5);
      if (g.index.count === SOURCE) skinUv = SKIN_UV;
      skinUv = skinUv || [0.5, 0.5]; clothUv = clothUv || skinUv;
      // The hand at rest lies where the model's own did.
      const L = layout(side);
      const dir = new T.Vector3(0.3 * sg, -0.93, 0.22).normalize();
      const q = frame(new T.Quaternion(), dir, new T.Vector3(-sg, -0.32, 0.05));
      const o = W.clone().add(cuff).addScaledVector(axis, SEAT);
      const toRest = new T.Matrix4().compose(o, q, K.one);
      const base = nb + side * PER;
      R.inv.push(toRest.clone().invert());
      for (const d of L.digits) {
        const at = d.root.clone();
        for (let j = 0; j < 3; j++) {
          R.inv.push(new T.Matrix4().compose(at, d.rest, K.one).premultiply(toRest).invert());
          at.addScaledVector(new T.Vector3(0, 1, 0).applyQuaternion(d.rest), d.len[j]);
        }
      }
      buildHand(skin, L, base, toRest, lo, skinUv);
      // Close the end of the sleeve.
      const c0 = W.clone().add(cuff), u = new T.Vector3().crossVectors(axis, K.Z).normalize(), w2 = new T.Vector3().crossVectors(axis, u);
      const ring = (t, r, nz) => Array.from({ length: 12 }, (_, i) => {
        const an = (i / 12) * Math.PI * 2, rad = u.clone().multiplyScalar(Math.cos(an)).addScaledVector(w2, Math.sin(an));
        return skin.vert(c0.clone().addScaledVector(axis, t).addScaledVector(rad, r), rad.clone().addScaledVector(axis, nz), clothUv, lo, 0, 0, 0, nz > 2 ? 0.4 : 0.85, 1, 0, 0.3);
      });
      skin.join([ring(-0.03, 0.042, 0), ring(0.016, 0.043, 0.5), ring(0.026, 0.036, 2.5), ring(0.015, 0.02, 3)]);
      R.hands.push({ L, up, lo, ha, base, o, q, axis, c0, l1: E.distanceTo(rest(nm + 'UpperArm')), l2: W.distanceTo(E), loose: loose(L, 0, curls()), pinch: loose(L, 1, curls()) });
    });
    const extra = skin.count;
    const out = new T.BufferGeometry();
    const add = { position: skin.p, normal: skin.n, uv: skin.uv, skinIndex: skin.si, skinWeight: skin.sw, region: skin.reg, kit: skin.kit };
    for (const k in A) {
      const src = A[k], arr = new src.array.constructor((n + extra) * src.itemSize);
      arr.set(src.array);
      if (add[k]) arr.set(add[k], n * src.itemSize);
      out.setAttribute(k, new T.BufferAttribute(arr, src.itemSize));
    }
    // The cuff stays with the forearm.
    const si = out.attributes.skinIndex.array, rg = out.attributes.region.array;
    const PP = out.attributes.position.array, v = new T.Vector3();
    for (let i = 0; i < n; i++) {
      if (owner[i] < 0) continue;
      const H = R.hands[owner[i]];
      // Fold what hung past the cuff back inside it, for an even hem.
      v.fromArray(PP, i * 3).sub(H.c0);
      const t = v.dot(H.axis);
      if (t > CUT - 0.012) {
        v.addScaledVector(H.axis, -t);
        const r = v.length(), k = clamp((t - CUT + 0.012) / 0.04, 0, 1);
        v.multiplyScalar(r > 1e-4 ? lerp(r, Math.min(r, 0.03), k) / r : 1).addScaledVector(H.axis, CUT - 0.012 + 0.012 * Math.sin(k * 2.4)).add(H.c0).toArray(PP, i * 3);
      }
      for (let c = 0; c < 4; c++) if (si[i * 4 + c] === H.ha) si[i * 4 + c] = H.lo;
      rg[i * 4] = 0;
    }
    const idx = [], S = g.index.array;
    for (let t = 0; t < S.length; t += 3) if (!cut[S[t]] && !cut[S[t + 1]] && !cut[S[t + 2]]) idx.push(S[t], S[t + 1], S[t + 2]);
    for (const i of skin.idx) idx.push(n + i);
    out.setIndex(idx);
    out.boundingSphere = g.boundingSphere ? g.boundingSphere.clone() : null;
    out.boundingBox = g.boundingBox ? g.boundingBox.clone() : null;
    R.geo = out;
    R.tris = skin.idx.length / 3;
    return R;
  }
  const CUT = 0.03; // how far past the wrist joint the sleeve is kept
  const SEAT = 0.03; // and where the new wrist sits
  const SOURCE = 54495; // indices of the body these measures were taken from
  const SKIN_UV = [0.1738, 0.3018]; // an even patch of skin in its texture

  // ---------- one man ----------
  const men = new Set(), worn = [], near = [];
  let units = null, clock = 0, hooked = null, frameNo = 0;

  function state(s) {
    if (s.grip) return s.grip;
    return (s.grip = { s, want: [1, 1], work: 0, dt: 0, on: false, fresh: true, hands: null, e: 0, gun: null, skel: null, seen: 0 });
  }

  function dress(G) {
    const s = G.s, body = s.model.getObjectByName('soldierBody');
    if (!body || !body.skeleton) return false;
    if (!rig) { if (tried === body.geometry || (s.mates && s.mates[0].farFolk && s.mates[0].farFolk.light)) return false; tried = body.geometry; rig = prepare(body); }
    if (!rig || rig.src !== body.geometry) return false;
    const sk = body.skeleton, bones = sk.bones.slice(), inv = sk.boneInverses.slice();
    G.body = body; G.own = sk;
    // Stand-ins for the arm bones, so the sleeve can follow the wrist.
    for (const H of rig.hands) for (const b of [H.up, H.lo]) { bones[b] = { matrixWorld: new T.Matrix4(), name: sk.bones[b].name }; }
    for (let i = 0; i < rig.inv.length; i++) { bones.push({ matrixWorld: new T.Matrix4(), name: 'digit' }); inv.push(rig.inv[i]); }
    const skel = (G.skel = new T.Skeleton(bones, inv));
    G.local = bones.map(() => new T.Matrix4());
    skel.update = function () {
      pose(G);
      const W = body.matrixWorld;
      for (const H of rig.hands) {
        for (const b of [H.up, H.lo]) bones[b].matrixWorld.multiplyMatrices(W, G.local[b]);
        for (let i = H.base; i < H.base + PER; i++) bones[i].matrixWorld.multiplyMatrices(W, G.local[i]);
      }
      T.Skeleton.prototype.update.call(this);
    };
    const free = sk.dispose;
    sk.dispose = function () { skel.dispose(); return free.call(this); };
    const len = G.len || 1.1;
    G.gun = { heavy: !!s.heavy, end: s.heavy ? 0.5 : (len - 0.32) * 0.8, len: s.heavy ? 1.17 : len - 0.32 };
    G.secAt = (z, o) => section(G.gun, z, o);
    const wood = Object.assign({ wood: true }, G.gun);
    G.woodAt = (z, o) => section(wood, z, o);
    G.hands = rig.hands.map((H, side) => ({ H, side, k: 0, pinch: 0, has: false, dir: 1, th: 0, z: 0, lean: 0.4, pistol: false,
      G: { p: K.V(), q: K.Q(), c: curls(), th: 99, z: 99, lean: 99, dir: 0 }, p: K.V(), q: K.Q(), rel: K.V(), relQ: K.Q() }));
    return true;
  }

  const PISTOL = { cy: 0, a: 0.016, b: 0.023 };
  const pistolAt = (z, o) => { o.cy = 0; o.a = PISTOL.a; o.b = PISTOL.b; return o; };

  /** Choose where and how this hand takes the rifle. W, E in rifle space. */
  function choose(G, h, W, E, dt, snap) {
    const gun = G.gun, right = h.side === 1;
    const f = K.g.subVectors(W, E).normalize();
    const std = right && Math.abs(W.z - 0.03) < 0.12;
    const pistol = std && gun.heavy;
    if (pistol !== h.pistol) { h.pistol = pistol; snap = true; h.G.dir = 0; }
    if (pistol) {
      // The trooper's rifle has a pistol grip under the receiver.
      h.dir = 1; h.th = -2.6; h.z = 0.012; h.lean = 0.3; h.has = true; h.trigger = false;
      return;
    }
    // Thumb toward the muzzle unless the arm comes from ahead.
    const along = f.z;
    let dir = h.dir;
    if (snap || !h.has) dir = along < -0.35 && !std ? -1 : 1;
    else if (!std && along * dir < -0.5) dir = -dir;
    if (dir !== h.dir && h.has && !snap && h.k > 0.05) { h.turn = true; return; }
    h.turn = false;
    if (dir !== h.dir) { h.dir = dir; snap = true; }
    const w = h.H.L.s * dir;
    let z = W.z + f.z * 0.07;
    h.trigger = std;
    if (std) z = -0.06;
    else if (right) z = clamp(z, -0.08, gun.len - 0.12);
    else z = clamp(z, gun.heavy ? 0.2 : 0.17, gun.end - 0.06);
    if (right && !std && Math.abs(z - 0.06) < 0.1) z = z < 0.06 ? -0.06 : 0.17;
    const S = section(gun, z, K.sec);
    // The wrist trails back toward the elbow.
    let ex = E.x - W.x * 0.3, ey = E.y - S.cy;
    const el = Math.hypot(ex, ey) || 1;
    ex /= el; ey /= el;
    // Leaning toward the usual hold: left under the fore-end, right beside the small of the stock.
    const usual = right ? 2.2 : -0.5;
    const pull = (std ? 1.6 : right ? 0.3 : 0.8) + (1 - clamp(el / 0.15, 0, 1)) * 2;
    if (dir > 0) { ex += Math.cos(usual) * pull; ey += Math.sin(usual) * pull; }
    const lean = clamp(Math.asin(clamp(along * dir, -1, 1)) * 0.7 + 0.12, std ? 0.35 : 0.12, std ? 0.5 : 0.45);
    const th = Math.atan2(ey, ex) + w * (1.0 - lean * 0.3);
    if (snap || !h.has) { h.th = th; h.z = z; h.lean = lean; h.has = true; return; }
    const k = 1 - Math.exp(-dt * 10);
    h.th = wrap(h.th + wrap(th - h.th) * k);
    h.z += (z - h.z) * k;
    h.lean += (lean - h.lean) * k;
  }

  function local(o, P, Q) {
    K.m1.multiplyMatrices(K.inv, o.matrixWorld).decompose(P, Q, K.e);
  }

  function pose(G) {
    const s = G.s, body = G.body, bones = G.own.bones;
    const dt = Math.min(G.dt, 1); G.dt = 0;
    K.inv.copy(body.matrixWorld).invert();
    const held = s.rifle && s.rifle.parent === bones[rig.hands[1].ha];
    if (held) {
      local(s.rifle, K.p, K.q4);
      K.gun.compose(K.p, K.q4, K.one); K.gunI.copy(K.gun).invert();
      G.gunQ = (G.gunQ || K.Q()).copy(K.q4);
    }
    for (const h of G.hands) {
      const H = h.H, S = K.S, E = K.E, W = K.W;
      const qu = K.q3, ql = (h.ql = h.ql || K.Q()), qh = (h.qh = h.qh || K.Q());
      local(bones[H.up], S, qu); local(bones[H.lo], E, ql); local(bones[H.ha], W, qh);
      // Where the hand would hang.
      const fp = K.o.copy(H.o).sub(H.rest || (H.rest = W0(G, H))).applyQuaternion(qh).add(W);
      const fq = (h.fq = h.fq || K.Q()).multiplyQuaternions(qh, H.q);
      // A wrist bends only so far.
      const fd = K.c.set(0, 1, 0).applyQuaternion(fq), ad = K.d.subVectors(W, E).normalize();
      const bend = fd.angleTo(ad);
      if (bend > 0.9) { K.q1.setFromUnitVectors(fd, ad); K.q2.identity().slerp(K.q1, 1 - 0.9 / bend); fq.premultiply(K.q2); }

      let want = 0;
      if (held) {
        const Wg = K.t.copy(W).applyMatrix4(K.gunI), Eg = (h.eg = h.eg || K.V()).copy(E).applyMatrix4(K.gunI);
        const off = Math.hypot(Wg.x, Wg.y - 0.04);
        const within = 1 - ease((off - 0.17) / 0.1);
        want = clamp(G.want[h.side], 0, 1) * within * (Wg.z > -0.3 && Wg.z < G.gun.len ? 1 : 0);
        if (want > 0.5 || (!h.has && want > 0)) choose(G, h, Wg, Eg, dt, G.fresh || h.k <= 0);
        if (h.turn) { want = 0; if (h.k <= 0.05) { h.has = false; h.turn = false; } }
      }
      const snap = G.fresh;
      h.k = snap ? (want > 0.5 ? 1 : 0) : toward(h.k, want > 0.5 ? 1 : 0, dt / (want > 0.5 ? CLOSE : OPEN));
      const pinch = h.side === 1 ? G.work : 0;
      h.pinch = snap ? pinch : toward(h.pinch, pinch, dt / 0.15);

      h.p.copy(fp); h.q.copy(fq);
      const k = ease(h.k);
      if (h.k > 0) {
        if (held) {
          const g = h.G;
          if (g.trig !== !!h.trigger) { g.trig = !!h.trigger; g.dir = 0; g.thumb = g.trig ? [0.45, 0.5, 0.55] : null; }
          if (g.dir !== h.dir || Math.abs(wrap(g.th - h.th)) > 0.004 || Math.abs(g.z - h.z) > 0.0008 || Math.abs(g.lean - h.lean) > 0.004) seat(H.L, h.th, h.dir, h.lean, h.z, h.pistol ? pistolAt : g.trig ? G.woodAt : G.secAt, g);
          const gp = K.a.copy(g.p), gq = K.q1.copy(g.q);
          if (h.pistol) { gp.applyQuaternion(K.tilt); gp.y -= 0.045; gp.z -= 0.02; gq.premultiply(K.tilt); }
          gp.applyMatrix4(K.gun); gq.premultiply(G.gunQ);
          // Remembered against the forearm, for letting go as he falls.
          K.q2.copy(ql).invert();
          h.rel.subVectors(gp, E).applyQuaternion(K.q2); h.relQ.multiplyQuaternions(K.q2, gq);
        }
        const gp = K.a.copy(h.rel).applyQuaternion(ql).add(E), gq = K.q1.multiplyQuaternions(ql, h.relQ);
        h.p.lerp(gp, k); h.q.slerp(gq, k);
      }
      // Bring the sleeve to the wrist.
      const E2 = K.E2.copy(E), W2 = K.W2.copy(W);
      const qu2 = (h.qu2 = h.qu2 || K.Q()).copy(qu), ql2 = (h.ql2 = h.ql2 || K.Q()).copy(ql);
      if (h.k > 0) {
        // Where the joint must go for the cuff to meet the new wrist.
        const off = K.b.copy(H.o).sub(H.rest).applyQuaternion(ql);
        const tgt = K.c.subVectors(h.p, off);
        tgt.lerpVectors(W, tgt, k);
        reach(S, E, W, tgt, E2, W2);
        K.q1.setFromUnitVectors(K.a.subVectors(E, S).normalize(), K.b.subVectors(E2, S).normalize());
        qu2.premultiply(K.q1);
        K.a.subVectors(W, E).normalize().applyQuaternion(K.q1);
        K.q2.setFromUnitVectors(K.a, K.b.subVectors(W2, E2).normalize());
        ql2.premultiply(K.q1).premultiply(K.q2);
        // Out of reach, the hand stays with the sleeve.
        const miss = K.d.subVectors(W2, tgt);
        if (miss.lengthSq() > 0.0004) h.p.addScaledVector(miss, 1 - 0.02 / miss.length());
      }
      G.local[H.up].compose(S, qu2, K.one);
      G.local[H.lo].compose(E2, ql2, K.one);
      G.local[H.base].compose(h.p, h.q, K.one);
      // Fingers open before the hand leaves and close once it has arrived.
      const kc = ease((h.k - 0.35) / 0.65);
      const at = K.a, q = K.q1;
      for (let i = 0; i < 5; i++) {
        const d = H.L.digits[i];
        at.copy(d.root).applyQuaternion(h.q).add(h.p); q.copy(h.q);
        for (let j = 0; j < 3; j++) {
          const c = i * 3 + j, lq = K.q2;
          if (kc >= 1) lq.copy(h.G.c[c]);
          else {
            lq.copy(H.loose[c]);
            if (h.pinch > 0) lq.slerp(H.pinch[c], h.pinch);
            if (kc > 0) lq.slerp(h.G.c[c], kc);
          }
          q.multiply(lq);
          G.local[H.base + 1 + c].compose(at, q, K.one);
          at.addScaledVector(K.b.set(0, 1, 0).applyQuaternion(q), d.len[j]);
        }
      }
    }
    G.fresh = false;
  }
  const W0 = (G, H) => new T.Vector3().setFromMatrixPosition(G.own.boneInverses[H.ha].clone().invert());

  /** Two-bone reach that keeps the elbow on the side it was. */
  function reach(S, E, W, tgt, E2, W2) {
    const l1 = S.distanceTo(E), l2 = E.distanceTo(W);
    const d = K.f.subVectors(tgt, S), len = clamp(d.length(), 0.1, (l1 + l2) * 0.998);
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len), hh = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = K.n.subVectors(E, S);
    side.addScaledVector(d, -side.dot(d));
    if (side.lengthSq() < 1e-8) side.set(0, -1, 0).addScaledVector(d, d.y);
    side.normalize();
    E2.copy(S).addScaledVector(d, along).addScaledVector(side, hh);
    W2.copy(S).addScaledVector(d, len);
  }

  // ---------- drawing ----------
  const shown = (o) => { for (; o; o = o.parent) { if (!o.visible) return false; if (o.isScene) return true; } return false; };

  function consider(s, cam, scale) {
    const G = s.grip || state(s), root = s.holder.parent;
    if (!root) return;
    G.seenAt = frameNo;
    const dx = root.position.x + s.holder.position.x - cam.x, dz = root.position.z + s.holder.position.z - cam.z;
    const e = Math.hypot(dx, dz) / scale;
    if (e > (G.on ? OUT : IN) || !shown(s.model)) { G.on = false; return; }
    // Those in the middle of the picture come first.
    const d = Math.hypot(dx, dz) || 1, off = 1 - (dx * K.look.x + dz * K.look.z) / d;
    G.e = e * (1 + 6 * off * Math.min(1, d / 6)) - (G.on ? 2 : 0);
    near.push(G);
  }

  function begin(camera) {
    end();
    api.count = 0;
    if (api.off || !T) return;
    const cam = camera.position;
    // How much larger things look than through the usual 70 degree view.
    const scale = Math.max(1, camera.projectionMatrix.elements[5] / 1.428);
    near.length = 0; frameNo++;
    camera.getWorldDirection(K.look); K.look.y = 0; K.look.normalize();
    if (units) for (const v of units.values()) {
      const ss = v.parts && v.parts.soldiers;
      if (!ss) continue;
      if (v.obj.visible) for (const s of ss) consider(s, cam, scale);
      else for (const s of ss) if (s.grip) s.grip.on = false;
    }
    for (const s of men) {
      if (!(s.holder.parent && s.holder.parent.parent)) { men.delete(s); continue; }
      if (s.grip.seenAt === frameNo) continue;
      consider(s, cam, scale);
    }
    if (near.length > MOST) near.sort((a, b) => a.e - b.e);
    for (let i = 0; i < near.length; i++) {
      const G = near[i];
      if (i >= MOST) { G.on = false; continue; }
      if (!G.skel && !dress(G)) { G.on = false; continue; }
      if (G.body.geometry !== rig.src) { G.on = false; continue; }
      if (!G.on) G.fresh = true;
      else if (!G.dt) G.dt = clock - G.seen;
      G.seen = clock;
      G.on = true;
      if (!G.body.boundingSphere) G.body.computeBoundingSphere();
      G.body.geometry = rig.geo; G.body.skeleton = G.skel;
      worn.push(G);
    }
    api.count = worn.length;
  }
  function end() {
    for (let i = 0; i < worn.length; i++) { const G = worn[i]; G.body.geometry = rig.src; G.body.skeleton = G.own; }
    worn.length = 0;
  }

  /** Ride along with the per-frame calls the tank view alone makes. */
  function hook() {
    const F = D.FPFarFolk;
    if (!F || hooked === F) return;
    hooked = F;
    const fr = F.frame, b = F.begin, e = F.end;
    F.frame = function (three, camera, u, z, dt) {
      units = u; clock += Math.max(0, dt || 0);
      return fr.call(this, three, camera, u, z, dt);
    };
    F.begin = function (camera) { b.call(this, camera); begin(camera); };
    F.end = function () { end(); return e.call(this); };
  }

  const api = {
    IN, OUT, MOST, off: false, count: 0,
    init(three) {
      T = three; tools(); rig = tried = units = null; men.clear(); worn.length = 0;
      // Bar space of the pistol grip: its axis runs up, leaning a little.
      K.tilt = new T.Quaternion().setFromAxisAngle(K.X, -Math.PI / 2 + 0.2);
    },
    /** Note a man as he is made. */
    add(s, len) { state(s).len = len; hook(); },
    /** How firmly each hand means to hold the rifle (0..1), and whether the right works the bolt. */
    step(s, dt, left, right, work) {
      const G = s.grip || state(s);
      G.want[0] = left; G.want[1] = right; G.work = work || 0;
      if (G.on) G.dt += dt;
    },
    /** He falls and lets go. */
    fall(s) {
      const G = state(s);
      G.want[0] = G.want[1] = 0; G.work = 0;
      men.add(s);
    },
    begin, end,
    /** Stand in for the tank view's frame, where there is none. */
    frame(u, dt) { units = u; clock += dt; },
    stats: () => ({ men: api.count, tris: rig ? rig.tris : 0 }),
    // For tests.
    _: { section, layout, seat, curls, rig: () => rig },
  };
  D.FPGrip = api;
})(typeof window !== 'undefined' ? window : globalThis);
