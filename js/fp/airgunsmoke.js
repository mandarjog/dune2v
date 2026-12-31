/* global Dune2 */
/**
 * Gun and armor-hit smoke seen from the ornithopter, drawn among the other smoke.
 *
 * js/fp/airguns.js and js/fp/airrounds.js go on moving their smoke as before. Here
 * each of its cards is handed to the shared smoke mesh of js/fp/effects.js, so that
 * it is depth-sorted with wreck columns, blasts and dust. Flashes, sparks and tracers
 * stay where they were. The cards are drawn as diffuse, torn masses, lit as one body
 * and stretched along the wind. Where they meet other smoke they take on its colour
 * and thin out, and they keep their full weight in the open. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (s, k) => (s * k) % 1;
  const MARK = -12, MAX = 420, ROOM = 2480, CELL = 7, HOLD = 0.6;
  const T = { soot: 1.5, gas: 0.7, scrap: 1.1, wide: 1.25, pale: 0.64, dark: 0.68, merge: 0.55, thin: 0.55, crowd: 0.38, wind: 0.6 };

  // ---------- drawing, spliced into the smoke shaders ----------
  // iA: axis xyz, half length. iB: half width, ground, glow, wear.
  // iC: place in the whole cloud, share of other smoke. iD: -12, cell, seed, pull.
  // iE: looseness, blast frame, turn, soot.
  const VERT = `
      if (iD.x < -11.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 n = toCam / dist;
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 U = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float W = max(iB.x, 0.01), L = max(iA.w, 0.01);
        vec3 pr = iA.xyz - fn * dot(iA.xyz, fn);
        float f = clamp(length(pr), 0.0, 1.0);
        float c = cos(iE.z), s = sin(iE.z);
        // Fixed across the axis, so that the two never cancel.
        vec3 side = normalize(vec3(-iA.z, 0.0, iA.x) + vec3(1e-3, 0.0, 0.0));
        vec3 rest = side * c + cross(iA.xyz, side) * s * 0.6;
        // Seen end on, the card turns smoothly to a steady frame and loses its stretch.
        vec3 m3 = pr + rest * 0.4 * (1.0 - smoothstep(0.0, 0.5, f));
        m3 -= fn * dot(m3, fn);
        float ml = length(m3);
        vec3 ax = ml > 1e-3 ? m3 / ml : rest, ay = cross(fn, ax);
        L = mix(W, L, f);
        vec2 q = position.xy * 2.0;
        vec3 p = iPos + ax * q.x * L + ay * q.y * W;
        float h = p.y - iB.y;
        vec3 ray = cameraPosition - p;
        float rl = max(length(ray), 0.1);
        ray /= rl;
        float need = max(0.0, 0.5 - h) / max(ray.y, 0.15);
        float pull = clamp(max(iD.w, min(need, W * 2.0 + 2.0)), 0.0, rl * 0.6);
        vec4 mv = viewMatrix * vec4(p + ray * pull, 1.0);
        float d = max(0.1, -mv.z);
        vQ = q;
        float ang = iD.z * 40.0 + iB.w * (iD.z - 0.5) * 0.8, c2 = cos(ang), s2 = sin(ang);
        vR = vec2(c2 * position.x + s2 * position.y, -s2 * position.x + c2 * position.y);
        vSun = clamp(vec3(dot(sunDir, ax), dot(sunDir, ay), dot(sunDir, fn)), -1.0, 1.0);
        vS = vec2(c2 * vSun.x + s2 * vSun.y, -s2 * vSun.x + c2 * vSun.y);
        float expo = clamp(0.55 + dot(iC.xyz, sunDir) * 0.45 + iC.y * 0.25, 0.0, 1.0);
        vC = vec4(clamp(vec2(dot(iC.xyz, ax), dot(iC.xyz, ay)), -1.0, 1.0), expo, clamp(iC.w, 0.0, 1.0));
        vT = clamp(vec4(ax.y, ay.y, iE.x, iE.w), -1.0, 1.0);
        vD = vec4(-12.0, iD.y, iD.z, iE.y);
        vE = vec4(clamp(iB.zw, 0.0, 1.0), 0.0, 0.0);
        vUv = vec2(0.0);
        vUp = 0.0;
        vH = clamp(h / max(0.5, W * 0.45), -3.0, 3.0);
        vCol = clamp(iCol, vec4(0.0), vec4(1.0, 1.0, 1.0, 4.0));
        vCol.a *= smoothstep(3.0 + W * 0.5, 8.0 + W * 2.0, dist);
        vAhead = clamp(pow(max(dot(-n, sunDir), 0.0), 5.0), 0.0, 1.0);
        vK = vec4(0.0, 0.0, 0.0, clamp(1.0 - exp(-fogDen * fogDen * d * d), 0.0, 1.0));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -11.5) {
        vec2 q = clamp(vQ, -1.0, 1.0), r = clamp(vR, -0.75, 0.75);
        float r2 = dot(q, q);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        if (r2 >= 1.0) discard;
        float cell = clamp(floor(vD.y + 0.5), 0.0, 15.0), seed = clamp(vD.z, 0.0, 1.0), frame = clamp(floor(vD.w + 0.5), 0.0, 63.0);
        float wear = clamp(vE.y, 0.0, 1.0), glow = clamp(vE.x, 0.0, 1.0), mixed = clamp(vC.w, 0.0, 1.0);
        float loose = clamp(vT.z, 0.0, 1.0), soot = clamp(vT.w, 0.0, 1.0), expo = clamp(vC.z, 0.0, 1.0);
        float depth = clamp(vCol.a, 0.0, 4.0), fog = clamp(vK.w, 0.0, 1.0), ahead = clamp(vAhead, 0.0, 1.0);
        float wf = floor(seed * 63.0);
        // Strands drawn out along the throw.
        vec2 sq = vec2(q.x * 0.3 - wear * 0.07, q.y * 0.42 + (seed - 0.5) * 0.06);
        vec3 st = wispAt(sq, wf + 17.0, dFdx(sq) / 4.0, dFdy(sq) / 4.0);
        vec3 w = wispAt(r.yx * 0.8, wf, gx.yx * 1.5, gy.yx * 1.5);
        vec2 tq = r * 0.95 + (w.rr - 0.3) * (0.14 + wear * 0.06);
        vec3 n = dustAt(tq, cell, gx * 2.0, gy * 2.0);
        // Lopsided, and thinning from the heart outward.
        vec2 o = q - (vec2(fract(seed * 7.3), fract(seed * 3.7)) - 0.5) * 0.36 + vec2(st.b - 0.3, w.b - 0.3) * 0.5;
        float env = clamp(1.0 - dot(o, o) * 1.15, 0.0, 1.0);
        float body = mix(n.r, n.b, 0.35 + 0.55 * max(loose, wear)) * 0.75 + w.r * 0.65;
        float tear = (w.r - 0.3) * (1.4 + wear * 0.8) + (st.r - 0.3) * 1.4;
        float den = max(0.0, body * env * (1.0 + 0.8 * env) + tear * 0.85 * smoothstep(0.0, 0.8, env) - 0.02 - wear * 0.08 - mixed * 0.05);
        den = den * (0.5 + 1.1 * clamp(st.r * 1.6, 0.0, 1.0)) + (w.b * 0.25 + n.b * 0.15) * env;
        float edge = 1.0 - r2;
        float a = (1.0 - exp(-den * depth)) * edge * (0.5 + 0.5 * edge) * smoothstep(0.0, 0.4, edge) * smoothstep(-0.6, 0.7, clamp(vH, -2.0, 2.0));
        if (a < 0.006) discard;
        // Folds of the simulated blast keep the inside from going flat.
        vec3 b = blastAt(tq.yx * 0.85, frame, gx.yx * 0.4, gy.yx * 0.4);
        float rel = clamp(b.g - 0.46, -0.3, 0.3) * smoothstep(0.1, 0.8, b.b) * 3.2 + (n.g - 0.5) * 1.8 + (w.g - 0.5) * 1.3 + (st.r - 0.3) * 0.8;
        vec3 N = normalize(vec3(clamp(vC.xy, -1.0, 1.0) * 0.9 + q * 0.2, 0.85));
        float lit = clamp(0.5 + dot(N, clamp(vSun, -1.0, 1.0)) * 0.35 + rel * 1.1, 0.0, 1.0);
        float sky = clamp(dot(N, vec3(clamp(vT.xy, -1.0, 1.0), 0.7)), -1.0, 1.0);
        vec3 light = ambCol * (0.8 + sky * 0.18) * (0.75 + expo * 0.4) * max(0.4, 1.0 + rel * 0.9) + sunCol * lit * (0.45 + expo * 0.9);
        light += sunCol * ahead * (1.0 - min(den, 1.0) * 0.4) * 0.3;
        vec3 alb = clamp(vCol.rgb, 0.0, 1.0) * mix(vec3(1.0), mix(vec3(0.88, 0.85, 0.82), vec3(0.72), smoothstep(0.1, 1.2, den)), soot * (1.0 - mixed));
        vec3 col = alb * light + vec3(1.0, 0.36, 0.07) * glow * min(den, 1.0) * 0.3;
        gl_FragColor = vec4(clamp(mix(col, fogCol, fog), 0.0, 8.0), clamp(a, 0.0, 0.85));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.W; A.iB[j + 1] = p.ground; A.iB[j + 2] = p.glow; A.iB[j + 3] = p.wear;
    A.iC[j] = p.ox; A.iC[j + 1] = p.oy; A.iC[j + 2] = p.oz; A.iC[j + 3] = p.mixed;
    A.iD[j] = MARK; A.iD[j + 1] = p.cell; A.iD[j + 2] = p.seed; A.iD[j + 3] = p.pull;
    A.iE[j] = p.loose; A.iE[j + 1] = p.frame; A.iE[j + 2] = p.turn; A.iE[j + 3] = p.soot;
  }

  // ---------- the other smoke around a card ----------
  const cellKey = (i, j, k) => ((i + 512) * 1024 + (k + 512)) * 256 + (j + 64);
  function field() {
    const cells = new Map(), used = [];
    let n = 0;
    function cell(key) {
      let c = cells.get(key);
      if (!c) {
        c = used[n] || (used[n] = { w: 0, r: 0, g: 0, b: 0, own: 0, near: null, nw: 0 });
        n++; c.w = c.r = c.g = c.b = c.own = c.nw = 0; c.near = null;
        cells.set(key, c);
      }
      return c;
    }
    /** Trilinear splat of one puff. */
    function add(x, y, z, w, r, g, b, p) {
      const fx = x / CELL, fy = y / CELL, fz = z / CELL, i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
      const u = fx - i, v = fy - j, t = fz - k;
      for (let e = 0; e < 8; e++) {
        const a = e & 1, c = (e >> 1) & 1, d = e >> 2;
        const q = w * (a ? u : 1 - u) * (c ? v : 1 - v) * (d ? t : 1 - t);
        if (q < 0.01) continue;
        const C = cell(cellKey(i + a, j + c, k + d));
        if (!p) { C.own += q; continue; }
        C.w += q; C.r += r * q; C.g += g * q; C.b += b * q;
        if (q > C.nw) { C.nw = q; C.near = p; }
      }
    }
    function at(x, y, z, o) {
      const fx = x / CELL, fy = y / CELL, fz = z / CELL, i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
      const u = fx - i, v = fy - j, t = fz - k;
      let w = 0, r = 0, g = 0, b = 0, own = 0, nw = 0;
      o.near = null;
      for (let e = 0; e < 8; e++) {
        const a = e & 1, c = (e >> 1) & 1, d = e >> 2;
        const C = cells.get(cellKey(i + a, j + c, k + d));
        if (!C) continue;
        const q = (a ? u : 1 - u) * (c ? v : 1 - v) * (d ? t : 1 - t);
        w += C.w * q; r += C.r * q; g += C.g * q; b += C.b * q; own += C.own * q;
        if (C.nw * q > nw) { nw = C.nw * q; o.near = C.near; }
      }
      o.w = w; o.own = own;
      if (w > 1e-4) { o.r = r / w; o.g = g / w; o.b = b / w; }
      return o;
    }
    return { add, at, clear() { cells.clear(); n = 0; }, get size() { return n; } };
  }

  /** Keeps the side a card was on until its neighbour has clearly passed it. */
  function hold(d, nd, side) {
    const diff = d - nd;
    if (side < 0 && diff > 0 && diff < HOLD) return nd - 0.01;
    if (side > 0 && diff < 0 && diff > -HOLD) return nd + 0.01;
    return d;
  }

  const card = () => ({ gunSmoke: true, fuel: true, aloft: true, key: 0, src: null, scrap: false, x: 0, y: 0, z: 0, ax: 1, ay: 0, az: 0, L: 1, W: 1,
    r: 0, g: 0, b: 0, a: 0, ground: 0, glow: 0, wear: 0, ox: 0, oy: 0, oz: 0, mixed: 0, cell: 0, seed: 0, pull: 1, loose: 0, frame: 20, turn: 0, soot: 0,
    mr: 0, mg: 0, mb: 0, own: 0, lean: 1, fresh: true, seen: 0, nb: null, side: 0, bias: 0, d: 0 });

  let last = null;

  /** host: { guns, rounds, smoke, wind, groundAt, sun } */
  function create(host) {
    const list = [], spare = [], F = field(), o = { w: 0, r: 0, g: 0, b: 0, own: 0, near: null };
    const wind = host.wind || { x: 0, z: 0 };
    const stats = { taken: 0, left: 0, held: 0 };
    const warm = card();
    let tick = 0, since = 1, drawn = 0, warming = 0, on = false, room = MAX, others = 0;

    function survey() {
      F.clear();
      const S = host.smoke;
      for (let i = 0; i < S.list.length; i++) {
        const p = S.list[i];
        if (p.age < 0 || p.lane === 1 || p.woke || p.tank || p.vented || p.spray || p.grav || p.s1 < 2) continue;
        const t = clamp01(p.age / p.life), s = mix(p.s0, p.s1, Math.sqrt(t));
        const w = p.a * Math.min(1, p.age / 0.3) * (1 - t * t) * Math.min(2.5, (s * s) / 30) * (p.air && p.air.kind === 1 ? 1.8 : 1.2);
        if (w < 0.03) continue;
        const c0 = p.c0, c1 = p.c1;
        F.add(p.x, p.y, p.z, w, mix(c0[0], c1[0], t), mix(c0[1], c1[1], t), mix(c0[2], c1[2], t), p);
      }
      for (let i = 0; i < S.flames.length; i++) {
        const p = S.flames[i];
        if (p.gunSmoke || !p.aloft || p.fire || !(p.a > 0.05) || !Number.isFinite(p.r) || !(p.W > 0)) continue;
        if (p.airBurst && p.kind !== 0) continue;
        const w = Math.min(1.5, p.a * 0.6) * Math.min(2, (p.W * p.W) / 12) * (p.dust ? 0.5 : 1);
        F.add(p.x, p.y, p.z, w, p.r, p.g, p.b, p);
      }
      for (let i = 0; i < list.length; i++) F.add(list[i].x, list[i].y, list[i].z, 0.3, 0, 0, 0, null);
    }

    /** Called by the emitters for each smoke card: true when it is drawn here. */
    function take(p, scrap) {
      if (!on) { p.gs = undefined; return false; }
      if (p.gs === undefined) {
        if (list.length >= MAX || room <= 0) { p.gs = null; stats.left++; return false; }
        room--; stats.taken++;
        const c = spare.pop() || card(), sd = p.seed;
        c.src = p; c.scrap = !!scrap; c.seed = sd; c.fresh = true; c.seen = tick;
        c.cell = Math.floor(hash(sd, 91.7) * 16); c.frame = (sd < 0.5 ? 0 : 32) + 18 + Math.floor(hash(sd, 37.1) * 12);
        c.turn = sd * 6.283;
        const al = Math.hypot(p.ax, p.ay, p.az) || 1;
        c.ax0 = p.ax / al; c.ay0 = p.ay / al; c.az0 = p.az / al;
        c.lean = c.ax0 * wind.x + c.az0 * wind.z < 0 ? -1 : 1;
        const c0 = scrap ? p.col : p.c0;
        c.soot = 1 - smooth(0.18, 0.32, c0[0]);
        c.loose = scrap ? 0.8 : clamp01(0.3 + (p.loose || 0) * 0.6);
        c.pull = scrap ? 0.8 : 1.4;
        c.bias = scrap ? 0 : (p.front || 0) * 0.3 + (hash(sd, 53.3) - 0.5) * 0.4;
        c.ox = p.o ? p.o[0] : c.ax0 * 0.3; c.oy = p.o ? p.o[1] : 0.3; c.oz = p.o ? p.o[2] : c.az0 * 0.3;
        const g = host.groundAt ? host.groundAt(p.x, p.z, p.y - 2) : 0;
        c.ground = Number.isFinite(g) ? g : p.y - 2;
        c.x = p.x; c.y = p.y; c.z = p.z;
        c.mixed = c.own = 0; c.nb = null; c.side = 0;
        p.gs = c; list.push(c);
      }
      if (!p.gs) return false;
      p.gs.seen = tick;
      return true;
    }

    /** Before the emitters update. */
    function begin(live) {
      if (!live) { if (on || list.length) clear(); return; }
      if (!on) warming = 3;
      on = true; tick++;
      room = ROOM - host.smoke.list.length - others - list.length;
    }

    function update(dt, cam, out) {
      if (!on) return;
      others = out.length;
      since += dt;
      if (since >= 0.1 && list.length) { since = 0; survey(); }
      const wl = Math.hypot(wind.x, wind.z), wx = wl > 0.1 ? wind.x / wl : 0, wz = wl > 0.1 ? wind.z / wl : 0;
      const ease = 1 - Math.exp(-dt * 3);
      const many = smooth(40, 180, list.length), crowd = 1 - T.crowd * many;
      const grey = host.sun ? 1 - smooth(0.42, 0.64, host.sun.x) : 0;
      const pale = T.pale * (1 - 0.12 * grey);
      let n = 0;
      drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i], p = c.src;
        if (c.seen !== tick) { p.gs = undefined; c.src = c.nb = null; spare.push(c); continue; }
        list[n++] = c;
        const age = Math.max(0, p.age), t = clamp01(age / p.life);
        F.at(p.x, p.y, p.z, o);
        const m = 1 - Math.exp(-o.w * 1.8), own = clamp01((o.own - 1.2) / 3);
        if (c.fresh) {
          c.mixed = m; c.own = own;
          if (o.w > 1e-4) { c.mr = o.r; c.mg = o.g; c.mb = o.b; }
        } else {
          c.mixed = mix(c.mixed, m, ease); c.own = mix(c.own, own, ease);
          if (o.w > 1e-4) {
            const e = c.mixed < 0.02 ? 1 : ease;
            c.mr = mix(c.mr, o.r, e); c.mg = mix(c.mg, o.g, e); c.mb = mix(c.mb, o.b, e);
          }
        }
        const d0 = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        let fade, gr, col0, col1;
        if (c.scrap) {
          gr = 0.65 * (1 - Math.exp(-age * p.rate)) + 0.35 * t;
          fade = smooth(0, 0.08, age) * (1 - smooth(p.hold, 1, t));
          col0 = p.col; col1 = p.c1 || p.col;
        } else {
          gr = 0.6 * (1 - Math.exp(-age * p.grow)) + 0.4 * Math.pow(t, 0.7);
          fade = smooth(0, Math.max(0.12, p.fin * 1.4), age) * (1 - 0.5 * t * t) * (1 - smooth(0.35, 0.95, t));
          col0 = p.c0; col1 = p.c1;
        }
        c.x = p.x; c.y = Math.max(p.y, c.ground + 0.3); c.z = p.z;
        const k = mix(pale, T.dark, c.soot);
        const mm = c.mixed * T.merge * (0.85 + 0.15 * t);
        c.r = clamp01(mix(mix(col0[0], col1[0], t) * k, c.mr, mm));
        c.g = clamp01(mix(mix(col0[1], col1[1], t) * k, c.mg, mm));
        c.b = clamp01(mix(mix(col0[2], col1[2], t) * k, c.mb, mm));
        const base = c.scrap ? T.scrap : mix(T.gas, T.soot, c.soot);
        c.a = Math.min(3, p.gain * base * fade * crowd * (1 - T.thin * c.mixed) * (1 - 0.25 * c.own));
        c.wear = clamp01(t * 0.9 + c.mixed * 0.15);
        c.glow = c.scrap ? 0 : clamp01((p.glow || 0) * clamp01(1 - age / 0.35));
        const far = 1 + Math.min(0.4, Math.max(0, d0 - 50) / 400);
        c.W = mix(p.s0, p.s1, gr) * far * T.wide * (1 + 0.05 * c.mixed - 0.08 * many);
        const drag = smooth(0.3, 1.8, age) * T.wind * Math.min(1, wl);
        c.L = c.W * (mix(p.l0, p.l1, t) + 0.15 * hash(c.seed, 29.1) + 0.15 * drag);
        const x = mix(c.ax0, wx * c.lean, drag), y = mix(c.ay0, 0.15, drag), z = mix(c.az0, wz * c.lean, drag), l = Math.hypot(x, y, z) || 1;
        const splay = (hash(c.seed, 17.3) - 0.5) * c.W * 0.5 * gr;
        c.x -= z / l * splay; c.z += x / l * splay;
        c.ax = x / l; c.ay = y / l; c.az = z / l;
        let dd = Math.max(0.1, Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) - c.bias);
        const nb = c.nb;
        const alive = nb && nb.key >= 0 && (nb.fuel ? nb.a > 0.05 : nb.age < nb.life);
        if (!alive || Math.hypot(nb.x - c.x, nb.y - c.y, nb.z - c.z) > CELL * 1.5) { c.nb = o.near; c.side = 0; }
        if (c.nb) {
          // The shared smoke moves after this, so its own key is a frame old.
          const nk = c.nb.fuel ? c.nb.key : (c.nb.x - cam.x) ** 2 + (c.nb.y - cam.y) ** 2 + (c.nb.z - cam.z) ** 2;
          const nd = Math.sqrt(Math.max(0, nk)), h = hold(dd, nd, c.side);
          if (h !== dd) stats.held++;
          dd = Math.max(0.1, h);
          c.side = dd < nd ? -1 : 1;
        }
        c.key = dd * dd;
        c.fresh = false;
        if (c.a < 0.008) continue;
        out.push(c); drawn++;
      }
      list.length = n;
      if (warming > 0) {
        // An empty card, so that the branch and its texture are in use before the first shot.
        warming--;
        warm.x = cam.x; warm.y = cam.y - 12; warm.z = cam.z; warm.L = warm.W = 30; warm.a = 0; warm.key = 1; warm.ground = cam.y - 5;
        out.push(warm);
      }
    }

    function clear() {
      for (const c of list) { c.src.gs = undefined; c.src = c.nb = null; spare.push(c); }
      list.length = 0; drawn = 0; on = false; since = 1; warming = 0; others = 0;
      F.clear();
    }

    const sys = { take, begin, update, clear, list, stats, get on() { return on; }, get drawn() { return drawn; } };
    last = sys;
    return sys;
  }

  D.FPAirGunSmoke = { VERT, FRAG, put, create, field, hold, T, MARK, MAX, HOLD, off: false, sys: () => last };
})(typeof window !== 'undefined' ? window : globalThis);
