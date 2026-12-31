/* global Dune2 */
/**
 * Chimney vapour and smoke as the tank view shows it. The parcels of js/fp/stacks.js are
 * carried along a plume of their own: a jet the width of the mouth stays joined to the
 * stack, bends over into the wind, shows a lit and a shaded side and frays into strands
 * as it thins out.
 *
 * It draws with a short branch of its own (iD.x = -8.25) ahead of the branch that engine
 * exhaust and flight share, in the same smoke mesh. The parcels of js/fp/stacks.js go on
 * as before, so switching this off, or a failure, shows the old plumes at once.
 * Presentation only. Off with D.FPChimney.off = true or ?chimney=0.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const CODE = -8.25;
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;

  const T = { blow: 1.25, take: 0.9, lift: 0.8, gain: 1, stretch: 1.55, fray: 1, strand: 0.4, sway: 1.3, root: 1 };

  // mouth: half width of the opening. tau: optical depth at rest and at work. thin: how fast it thins.
  // c0, c1: albedo at each end. dim: brightness under cloud. fray: how soon it tears.
  const KINDS = {
    vapour: { mouth: 0.66, w1: [3.0, 4.0], tau: [2.2, 2.7], thin: 0.8, c0: [0.8, 0.82], c1: [0.84, 0.84], tint: [1.0, 0.99, 0.98], dim: 0.52, fray: 1.0, end: 0.45, lift: 0.95 },
    coal: { mouth: 0.76, w1: [2.6, 3.9], tau: [1.5, 2.6], thin: 0.75, c0: [0.26, 0.19], c1: [0.42, 0.37], tint: [1.0, 0.97, 0.94], dim: 0.85, fray: 0.85, end: 0.6, lift: 1.1 },
    wood: { mouth: 0.2, w1: [1.4, 1.8], tau: [2.0, 2.6], thin: 1.0, c0: [0.46, 0.44], c1: [0.54, 0.54], tint: [0.96, 0.98, 1.03], dim: 0.78, fray: 1.0, end: 0.5, lift: 1 },
  };

  // iA axis xyz, half length; iB side xyz, half width; iC frame of the wisps, turn, mirror, fray;
  // iCol colour, optical depth; iD.yzw age, place along the flow, pull;
  // iE offset across the plume, taper, flow per half length, height of the mouth.
  const VERT = `
      if (iD.x < -8.1) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vQ = position.xy * 2.0;
        float taper = 1.0 + iE.y * vQ.y;
        vec3 off = iA.xyz * vQ.y * iA.w + iB.xyz * vQ.x * iB.w * taper;
        vec4 mv = viewMatrix * vec4(iPos + off, 1.0);
        float d = max(0.1, -mv.z);
        mv.xyz *= max(0.3, 1.0 - iD.w / d);
        float c = cos(iC.y), s = sin(iC.y);
        vec2 e = vQ * vec2(0.42, 0.36);
        vR = vec2(c * e.x + s * e.y, -s * e.x + c * e.y) * vec2(iC.z, 1.0);
        vSun = vec3(dot(sunDir, iB.xyz), dot(sunDir, iA.xyz), dot(sunDir, vd));
        vS = vec2(c * vSun.x + s * vSun.y, -s * vSun.x + c * vSun.y) * vec2(iC.z, 1.0);
        vT = vec4(iB.y, iA.y, iD.z + vQ.y * iE.z, vQ.x + iE.x);
        vE = iE; vUv = vec2(0.0); vUp = vd.y;
        vD = iD; vC = iC; vCol = iCol;
        vH = (iPos.y + off.y - iE.w) / 0.12;
        vCol.a *= smoothstep(1.0 + iB.w * 0.3, 4.0 + iB.w * 1.2, dist);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 3.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -8.1) {
        vec2 gx = dFdx(vR) / 8.0, gy = dFdy(vR) / 8.0;
        float along = 1.0 - vQ.y * vQ.y;
        if (along <= 0.0) discard;
        float fray = vC.w, f = vC.x;
        // Eddies carried along with the plume, the same in neighbouring parcels.
        float u = vT.z, v = vT.w;
        vec2 p = vec2(u * 1.7 + sin(v * 2.3 + u * 0.7) * 0.9, v * 2.6 + sin(u * 1.3 - v) * 0.8);
        float e1 = sin(p.x * 1.3 + p.y * 0.8) * 0.5 + sin(p.x * 2.3 - p.y * 1.7 + 1.3) * 0.32 + sin(p.x * 3.9 + p.y * 3.1 + 0.4) * 0.18;
        float e2 = sin(p.x * 1.1 - p.y * 1.9 + 2.0) * 0.6 + sin(p.x * 2.1 + p.y * 3.3 + e1 * 2.0) * 0.4;
        vec2 wq = vR + vec2(e1, e2) * (0.02 + 0.04 * fray);
        vec3 w = mix(wispAt(wq, f, gx, gy), wispAt(wq, f + 1.0, gx, gy), fract(f));
        float x = vQ.x + e1 * (0.14 + 0.16 * fray);
        float across = abs(x);
        // Dense in the middle, dissolving outward, with strands left behind as it frays.
        float body = 1.0 - smoothstep(0.2, 0.95, length(vec2(across, vQ.y * 0.7)) + (0.42 - w.r) * 0.75 - e1 * 0.12);
        float cut = 0.04 + fray * 0.45 + (0.3 - w.b) * (0.25 + fray * 0.6) + e2 * (0.08 + 0.08 * fray);
        float den = body * clamp((w.r * 1.15 + 0.1 * (1.0 - across) - cut) / 0.7, 0.0, 1.2);
        den += body * w.b * (0.15 + 0.95 * fray) * (0.8 + 0.4 * e2);
        den += 0.2 * body * (1.0 - smoothstep(0.0, 0.5, across)) * (1.0 - fray);
        float rim = 1.0 - smoothstep(0.7, 1.0, abs(vQ.x));
        float a = (1.0 - exp(-max(den, 0.0) * rim * along * along * vCol.a)) * smoothstep(-1.0, 1.0, vH);
        if (a < 0.003) discard;
        // Light across the whole plume: one side faces the sun, the other lies in its own shade.
        float side = clamp((x + vE.x) * 1.4 + (w.g - 0.5) * 0.5, -1.0, 1.0);
        float occ = wispAt(wq + vS * 0.08, f, gx * 3.0 + vec2(0.003, 0.0), gy * 3.0 + vec2(0.0, 0.003)).r;
        vec3 n = normalize(vec3(side, 0.3 * vQ.y + (w.g - 0.5) * 0.8, sqrt(max(0.08, 1.0 - side * side)) * 0.8));
        float face = clamp(side * vSun.x / max(0.6, abs(vSun.x) + 0.3) * 0.9 + n.y * vSun.y * 0.8 + n.z * vSun.z * 0.4 + 0.5 + (w.r - occ) * 1.3 + e1 * 0.08, 0.0, 1.0);
        float grey = 1.0 - smoothstep(0.32, 0.62, sunCol.x);
        float thick = min(den, 1.0);
        float lit = mix(0.05, mix(1.45, 1.05, grey), face * face * (3.0 - 2.0 * face));
        float up = side * vT.x + sqrt(max(0.0, 1.0 - side * side)) * vUp;
        float rel = (w.g - 0.5) * 0.9 + (w.r - occ) * 0.8;
        vec3 sky = ambCol * max(0.35, mix(0.75 + 0.15 * face, 0.85, grey) + up * mix(0.3, 0.3, grey) + rel * 0.55 + e1 * 0.05);
        sky += ambCol * vec3(0.06, 0.03, 0.0) * max(-up, 0.0) * (1.0 - grey);
        vec3 light = sky + sunCol * lit * mix(1.0, 0.85, grey) + sunCol * vAhead * (1.0 - thick * 0.85) * 0.5;
        gl_FragColor = vec4(mix(vCol.rgb * light, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  const stats = { frames: 0, cards: 0, most: 0, prepared: 0, meshes: 0 };
  const bound = [];
  let linked = false, oldV = '', oldF = '';

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    refresh();
  }

  function refresh() {
    for (const b of bound) { try { b.refresh(); } catch (e) { /* the next update draws the old plumes */ } }
  }

  function splice() {
    const S = D.FPStacks;
    if (!S || typeof S.put !== 'function' || typeof S.VERT !== 'string' || typeof S.FRAG !== 'string') throw new Error('chimney: no smoke branch');
    if (S.VERT.indexOf('if (iD.x < -7.5)') < 0 || S.FRAG.indexOf('if (vD.x < -7.5)') < 0) throw new Error('chimney: smoke branch changed');
    oldV = S.VERT; oldF = S.FRAG;
    S.VERT = VERT + oldV; S.FRAG = FRAG + oldF;
    linked = true;
  }

  function card() {
    return { fuel: true, stack: true, chimney: true, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
      cell: 0, turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, pull: 0, flip: 1 };
  }

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.sx; A.iB[j + 1] = p.sy; A.iB[j + 2] = p.sz; A.iB[j + 3] = p.W;
    A.iC[j] = p.cell; A.iC[j + 1] = p.turn; A.iC[j + 2] = p.flip; A.iC[j + 3] = p.tear;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = CODE; A.iD[j + 1] = p.age; A.iD[j + 2] = p.glow; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ox; A.iE[j + 1] = p.oy; A.iE[j + 2] = p.oz; A.iE[j + 3] = p.floor;
  }

  /** Carry one parcel on. */
  function drift(S, K, q, o, dt, wx, wz, ws) {
    const age = o.age + dt * 0.5, t = Math.min(1, age / q.life);
    const lift = q.lift * T.lift * K.lift * (1 - 0.25 * smooth(3, 9, ws));
    const up = q.up * 1.05 * Math.exp(-age / lift) + 0.12 * S.M.s * (1 - t);
    const gust = 1 + 0.12 * Math.sin(q.ph * 0.9 + S.ph) + 0.07 * Math.sin(q.ph * 2.1 + S.ph * 2);
    const take = (0.12 + 0.88 * (1 - Math.exp(-age / T.take))) * T.blow * gust;
    const sway = (0.1 + 0.6 * t) * (0.5 + o.w * 0.25) * T.sway;
    const roll = q.ph * 1.1 + S.ph + age * 0.2;
    const vx = wx * take + (q.mx + 0.6 * Math.sin(roll)) * sway;
    const vy = up + (q.my * 0.6 + 0.5 * Math.sin(roll * 1.4 + 1)) * sway * 0.6;
    const vz = wz * take + (q.mz + 0.6 * Math.cos(roll * 0.9 + 2)) * sway;
    o.x += vx * dt; o.y += vy * dt; o.z += vz * dt;
    o.age += dt;
    o.w = o.w0 + (o.w1 - o.w0) * Math.pow(Math.min(1, o.age / q.life), 0.7);
  }

  function parcel(S, K, q, wx, wz, ws) {
    const work = S.work, s = S.M.s;
    const old = D.FPStacks.look(S.M.kind, work, s, S.M.k, {});
    const o = { x: S.x, y: S.y, z: S.z, age: 0, w0: K.mouth * s, w1: mix(K.w1[0], K.w1[1], work) * s * (q.w1 / Math.max(0.1, old.w1)) * (1 + 0.15 * Math.sin(q.ph * 2.7 + S.ph)),
      w: K.mouth * s, tau: mix(K.tau[0], K.tau[1], work) * S.M.k * (q.tau / Math.max(0.1, old.tau)), c0: mix(K.c0[0], K.c0[1], work), c1: mix(K.c1[0], K.c1[1], work),
      c: card(), f: card(), flow: (q.age - S.t) * 0.8 + (S.ph % 7), step: S.chimneyStep || 0.22 };
    const last = S.chimneyLast;
    if (last && last.ch && last.ch.age > q.age && q.id === last.id + 1) o.step = S.chimneyStep = Math.min(0.6, Math.max(0.08, last.ch.age - q.age));
    S.chimneyLast = q;
    o.c.flip = q.c.flip; o.f.flip = -q.c.flip;
    const n = Math.ceil(q.age / 0.2);
    for (let i = 0; i < n; i++) drift(S, K, q, o, q.age / n, wx, wz, ws);
    o.age = q.age;
    return o;
  }

  /** Lay a card along the flow, facing the eye. Returns how far it is seen side on. */
  function orient(c, tx, ty, tz, cam) {
    let vx = cam.x - c.x, vy = cam.y - c.y, vz = cam.z - c.z;
    const dist = Math.hypot(vx, vy, vz) || 1;
    vx /= dist; vy /= dist; vz /= dist;
    let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
    const f = Math.hypot(sx, sy, sz);
    const end = 1 - smooth(0.1, 0.45, f);
    if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
    if (end > 0) {
      let rx = vz, rz = -vx; const rl = Math.hypot(rx, rz);
      if (rl > 1e-3) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
      if (rx * sx + rz * sz < 0) { rx = -rx; rz = -rz; }
      sx = mix(sx, rx, end); sy = mix(sy, 0, end); sz = mix(sz, rz, end);
      const dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
      const sl = Math.hypot(sx, sy, sz);
      if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = 0; sz = rz; }
    }
    const ax = vy * sz - vz * sy, ay = vz * sx - vx * sz, az = vx * sy - vy * sx, al = Math.hypot(ax, ay, az) || 1;
    c.ax = ax / al; c.ay = ay / al; c.az = az / al; c.sx = sx; c.sy = sy; c.sz = sz;
    c.key = dist * dist;
    return f;
  }

  function check(c) {
    if (!Number.isFinite(c.x + c.y + c.z + c.a + c.L + c.W + c.ax + c.ay + c.az + c.sx + c.sy + c.sz + c.r + c.g + c.b + c.key + c.glow + c.oy + c.oz)) throw new Error('chimney: bad parcel');
  }

  function draw(S, cam, out, wx, wz, ws, fade, grey) {
    const K = KINDS[S.M.kind];
    if (!K) throw new Error('chimney: unknown stack ' + S.M.kind);
    const N = S.nodes, m = N.length;
    if (!m) return 0;
    if (!Number.isFinite(wx + wz + ws + cam.x + cam.y + cam.z + fade)) throw new Error('chimney: bad view');
    const dim = mix(1, K.dim, grey), tint = K.tint;
    for (let i = 0; i < m; i++) {
      const q = N[i];
      if (!q.ch) q.ch = parcel(S, K, q, wx, wz, ws);
      else if (q.age > q.ch.age) { const dt = q.age - q.ch.age; drift(S, K, q, q.ch, dt, wx, wz, ws); q.ch.age = q.age; }
    }
    const stackKey = (cam.x - S.x) ** 2 + (cam.y - S.y) ** 2 + (cam.z - S.z) ** 2;
    let n = 0;
    // The jet stays pinned in the mouth.
    const o0 = N[m - 1].ch;
    const R = S.chimneyRoot || (S.chimneyRoot = { c: card(), k: 0, t: S.t, seen: false });
    const dt = Math.max(0, S.t - R.t);
    R.k = S.on ? (R.seen ? Math.min(1, R.k + dt * 3) : 1) : Math.max(0, R.k - dt * 1.5);
    R.seen = true; R.t = S.t;
    if (R.k > 0.01) {
      const c = R.c, y0 = N[m - 1];
      let tx = wx * 0.25, ty = S.L && S.L.up ? S.L.up : y0.up, tz = wz * 0.25;
      const l = Math.hypot(tx, ty, tz);
      tx /= l; ty /= l; tz /= l;
      const L = o0.w0 * 2.2 * T.root;
      c.x = S.x + tx * L * 0.15; c.y = S.y + ty * L * 0.15; c.z = S.z + tz * L * 0.15;
      orient(c, tx, ty, tz, cam);
      c.L = L; c.W = o0.w0 * 1.35;
      c.ox = 0; c.oy = 0.2; c.oz = 0.35;
      c.glow = -S.t * 0.8 + (S.ph % 7);
      c.floor = S.y - 0.02;
      c.turn = 0.2 * Math.sin(S.t * 0.3); c.cell = (S.t * 5 + (S.ph % 20)) % 64;
      c.age = 0; c.tear = 0.15; c.pull = 0.5;
      const col = mix(K.c0[0], K.c0[1], S.work) * dim;
      c.r = col * tint[0]; c.g = col * tint[1]; c.b = col * tint[2];
      c.a = mix(K.tau[0], K.tau[1], S.work) * S.M.k * 0.75 * R.k * fade * T.gain;
      check(c);
      if (c.a > 0.003) { out.push(c); n++; }
    }
    for (let i = 0; i < m; i++) {
      const q = N[i], o = q.ch, t = q.age / q.life;
      const a = N[Math.max(0, i - 2)].ch, y = i < m - 1 ? N[Math.min(m - 1, i + 2)].ch : null;
      const yx = y ? y.x : S.on ? S.x : o.x, yy = y ? y.y : S.on ? S.y : o.y, yz = y ? y.z : S.on ? S.z : o.z;
      let tx = a.x - yx, ty = a.y - yy, tz = a.z - yz;
      const len = Math.hypot(tx, ty, tz);
      if (len < 1e-4) { tx = 0; ty = 1; tz = 0; } else { tx /= len; ty /= len; tz /= len; }
      const thin = smooth(0.3, 0.5, t), odd = q.id & 1, keep = odd ? 1 - thin : 1;
      const span2 = a.age - (y ? y.age : S.on ? 0 : o.age);
      const gap = (span2 > 1e-3 ? (len / span2) * o.step : o.w * 0.5) * (2 / (2 - thin));
      const depth = o.tau * Math.pow(Math.max(0, 1 - t), K.thin) * (1 - smooth(K.end, 1, t)) * smooth(0, 0.6, q.age) * fade * T.gain;
      const col = mix(o.c0, o.c1, Math.pow(t, 0.8)) * dim;
      const floor = S.y - 0.02 - 10 * smooth(0.2, 0.55, t);
      const fray = clamp01(0.12 + smooth(0.05, 0.75, t) * K.fray * T.fray);
      const taper = Math.max(0, Math.min(0.2, ((a.w - (y ? y.w : o0.w0)) / Math.max(0.1, len)) * 1.2));
      if (keep > 0) {
        const c = o.c;
        const spread = o.w * 0.45 * smooth(0.05, 0.7, t);
        c.x = o.x + q.ox * spread; c.y = o.y + q.oy * spread; c.z = o.z + q.oz * spread;
        const f = orient(c, tx, ty, tz, cam);
        const half = o.w * 1.7, sp = gap * f;
        const L = Math.min(half * 2.0, Math.max(half * mix(0.9, T.stretch, smooth(0.1, 0.6, f)), sp * 2.2));
        c.L = L; c.W = half;
        c.ox = ((q.ox * c.sx + q.oy * c.sy + q.oz * c.sz) * spread) / half;
        c.oy = taper; c.oz = 0.4 * (L / half) * smooth(0.1, 0.5, f);
        c.glow = o.flow;
        c.floor = floor;
        c.turn = q.turn * 0.8 + q.spin * q.age;
        c.cell = (q.c.f0 + q.age * 2.5) % 64;
        c.age = t; c.tear = fray;
        c.pull = Math.min(1.2, o.w * 0.7) * (1 - t) + 0.15;
        c.r = col * tint[0]; c.g = col * tint[1]; c.b = col * tint[2];
        c.a = Math.min(2.5, (depth * Math.max(sp, gap * 0.35)) / (0.6 * L)) * keep;
        c.key = c.key * 0.8 + stackKey * 0.2;
        check(c);
        if (c.a > 0.003) { out.push(c); n++; }
      }
      // Strands peel away from the plume and trail off downwind.
      if ((q.id & 3) === 1 && thin > 0) {
        const c = o.f;
        const peel = o.w * (0.35 + 0.3 * t);
        const sgn = (q.id & 4) ? 1 : -1;
        c.x = o.x; c.y = o.y; c.z = o.z;
        const f = orient(c, tx, ty, tz, cam);
        c.x += c.sx * sgn * peel; c.y += c.sy * sgn * peel; c.z += c.sz * sgn * peel;
        c.L = o.w * mix(1.1, 2.0, f); c.W = o.w * 1.0;
        c.ox = sgn * 0.55; c.oy = -0.1; c.oz = 0.8 * f;
        c.glow = o.flow + 3.1;
        c.floor = floor;
        c.turn = q.turn * 0.2; c.cell = (q.c.f0 + 20 + q.age * 2) % 64;
        c.age = t; c.tear = clamp01(0.55 + fray * 0.6);
        c.pull = 0.2;
        c.r = col * tint[0]; c.g = col * tint[1]; c.b = col * tint[2];
        c.a = Math.min(1.0, depth * T.strand * 1.5) * thin * smooth(0.5, 0.9, f) * (1 - smooth(0.35, 0.6, Math.abs(ty)));
        c.key = c.key * 0.8 + stackKey * 0.2;
        check(c);
        if (c.a > 0.003) { out.push(c); n++; }
      }
    }
    return n;
  }

  /** Called by js/fp/stacks.js for each stack. False leaves the stack to the old plumes. */
  function plume(S, cam, out, wx, wz, ws, fade, grey, shown) {
    try {
      if (!api.on() || !shown || !shown()) return false;
      const at = out.length;
      try {
        stats.cards += api.draw(S, cam, out, wx, wz, ws, fade, grey);
        return true;
      } catch (e) {
        out.length = at;
        throw e;
      }
    } catch (e) { drop(e); return false; }
  }

  function attach(refreshNow) {
    try {
      if (typeof refreshNow !== 'function') throw new Error('chimney: no host');
      bound.push({ refresh: refreshNow });
      if (bound.length > 4) bound.shift();
      return true;
    } catch (e) { drop(e); return false; }
  }

  /** Ahead of boarding: rehearse the work and name the mesh that draws it. */
  function prepare(group) {
    if (!api.on()) return [];
    const out = [], cam = { x: 0, y: 3, z: -60 };
    const L = D.FPStacks.look('vapour', 1, 1, 1, {});
    const nodes = [];
    for (let i = 0; i < 12; i++) nodes.push({ age: 6 - i * 0.5, life: 7, w1: L.w1, tau: L.tau, up: L.up, lift: L.lift, ph: i * 0.5, mx: 0.2, my: 0.1, mz: 0, ox: 0.3, oy: 0.2, oz: 0.1, turn: 0.3, spin: 0.05, id: 11 - i, c: { f0: i, flip: 1 } });
    const S = { x: 0, y: 12, z: 0, t: 8, ph: 3, work: 1, on: true, nodes, M: { kind: 'vapour', s: 1, k: 1 } };
    api.draw(S, cam, out, 2.6, 0, 2.6, 1, 0);
    if (!out.length) throw new Error('chimney: nothing drawn');
    const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
    D.FPStacks.put(out[0], 0, A);
    if (A.iD[0] !== CODE) throw new Error('chimney: branch not taken');
    const list = ((group && group.children) || []).filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE);
    const found = list.filter((o) => !o.material.fragmentShader || o.material.fragmentShader.indexOf(FRAG) >= 0).slice(0, 1);
    if (list.length && !found.length) throw new Error('chimney: shader branch missing');
    stats.prepared++; stats.meshes = found.length;
    return found;
  }

  /** If the smoke shader did not link with this branch, take the branch out again. */
  function watch(mesh) {
    try {
      if (!mesh || !mesh.material || mesh.material.fragmentShader.indexOf(FRAG) < 0) { drop(new Error('chimney: shader branch missing')); return; }
      const was = mesh.onBeforeRender;
      let left = 600;
      mesh.onBeforeRender = function (r) {
        const res = was.apply(this, arguments);
        if (left <= 0) return res;
        left--;
        try {
          const props = r.properties.get(mesh.material), prog = props && props.currentProgram;
          if (!prog || !prog.program) return res;
          if (prog.isReady && !prog.isReady()) return res;
          left = 0;
          const gl = r.getContext();
          if (gl.getProgramParameter(prog.program, gl.LINK_STATUS) === false && !gl.isContextLost()) {
            const M = mesh.material;
            M.vertexShader = M.vertexShader.replace(VERT, '');
            M.fragmentShader = M.fragmentShader.replace(FRAG, '');
            M.needsUpdate = true;
            D.FPStacks.VERT = oldV; D.FPStacks.FRAG = oldF;
            linked = false;
            drop(new Error('chimney: shader did not link'));
          }
        } catch (e) { left = 0; }
        return res;
      };
    } catch (e) { drop(e); }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('chimney') === '0'; } catch (e) { off = false; }
  const api = {
    T, KINDS, CODE, VERT, FRAG, put, plume, draw, attach, prepare, watch, drop, stats, failed: false, error: '',
    get off() { return off; },
    set off(v) { off = !!v; refresh(); },
    on: () => linked && !off && !api.failed,
    frame(n) { stats.frames++; if (n > stats.most) stats.most = n; },
  };
  D.FPChimney = api;
  try { splice(); } catch (e) { drop(e); }
})(typeof window !== 'undefined' ? window : globalThis);
