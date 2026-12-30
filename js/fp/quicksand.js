/* global Dune2 */
/**
 * The sandworm is never seen: what shows is a whirlpool of quicksand draining into
 * the ground above it. Shared by the tank view (D.FPWorm) and the command and
 * flyover views (D.CmdWorms): the funnel's shape, its course through a visit, the
 * look of the running sand and the low veil of dust that turns over it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const REACH = 3.4; // nothing moves beyond this many radii
  const WAKE = 3.0; // length of the disturbed trail, in radii
  const OPEN = 0.85; // seconds for the funnel to open
  const FILL = 3.4; // seconds for it to fill in again
  const SETTLE = 7; // seconds for the stirred sand to settle afterwards
  const DROP = 1.8; // seconds a swallowed unit takes to go under

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  const f3 = (v) => v.toFixed(3);

  // ---------- shape: height() and its GLSL twin must agree ----------
  /** Uneven outline: distance from the centre in radii. */
  function outline(r, a, sd) {
    return r * (1 + (0.07 * Math.sin(a * 2 + sd * 2.3) + 0.055 * Math.sin(a * 3 + sd) + 0.035 * Math.sin(a * 5 - sd * 1.7) + 0.02 * Math.sin(a * 9 + sd)) * sstep(0.2, 0.95, r));
  }
  /** Share of the depth at q: a soft sag at cone 0, a straight-walled funnel at cone 1. */
  function profile(q, cone) {
    const c = sat(1 - q);
    const bowl = c * c * (3 - 2 * c);
    // Rounded over the lip, nearly straight down the wall, a little steeper and cupped at the throat.
    const e = ((c * c) / (c + 0.08)) * 1.08;
    const f = e * (1.12 - 0.12 * e) * 0.88 + 0.12 * sstep(0.6, 1, c);
    return mix(bowl, f, cone);
  }
  /** Offset in meters at (dx, dz) from the centre of pit P. */
  function height(P, dx, dz) {
    const R = P.r, r = Math.hypot(dx, dz) / R;
    if (r > REACH) return 0;
    const a = Math.atan2(dz, dx + 1e-4), sd = P.seed, q = outline(r, a, sd);
    let h = -P.depth * profile(q, P.cone);
    if (P.rim > 0) {
      // Sand lies in uneven heaps round the lip, with gaps where it has slumped in.
      const back = r > 1e-3 ? ((dx * P.bx + dz * P.bz) / (r * R)) * P.bank : 0;
      // A banked side reaches further down the wall.
      const up = Math.max(0, back);
      const e = (q - 1.08) / (q < 1.08 ? 0.2 + 0.35 * up : 0.32 + 0.1 * up);
      const heap = Math.max(0, 0.7 + 0.3 * Math.sin(a * 2 - sd) + 0.25 * Math.sin(a * 3 + sd * 3.1) + 0.14 * Math.sin(a * 7 + sd * 0.7));
      h += P.rim * (heap * Math.max(0, 1 + Math.min(0, back) * 1.2) + up * (0.75 + 0.35 * heap)) * Math.exp(-e * e);
    }
    if (P.wake > 0) {
      const b = (dx * P.tx + dz * P.tz) / R, s = (dz * P.tx - dx * P.tz) / R;
      const k = sstep(0.3, 1.1, b) * (1 - sstep(1.0, WAKE, b));
      const w = 0.62 - 0.12 * Math.max(0, b - 1);
      h -= P.wake * k * Math.exp(-(s * s) / (w * w));
    }
    return h * (1 - sstep(REACH - 0.5, REACH, r));
  }

  const SHAPE_GLSL = `
    float qsOutline(float r, float a, float sd){
      return r * (1.0 + (0.07 * sin(a * 2.0 + sd * 2.3) + 0.055 * sin(a * 3.0 + sd) + 0.035 * sin(a * 5.0 - sd * 1.7) + 0.02 * sin(a * 9.0 + sd)) * smoothstep(0.2, 0.95, r));
    }
    float qsProfile(float q, float cone){
      float c = clamp(1.0 - q, 0.0, 1.0);
      float bowl = c * c * (3.0 - 2.0 * c);
      float e = ((c * c) / (c + 0.08)) * 1.08;
      float f = e * (1.12 - 0.12 * e) * 0.88 + 0.12 * smoothstep(0.6, 1.0, c);
      return mix(bowl, f, cone);
    }
    // A: x, z, r, seed. B: depth, cone, rim, bank. C: wake direction, wake depth. E.xy: bank direction.
    float qsHeight(vec4 A, vec4 B, vec4 C, vec2 bk, vec2 o){
      float R = A.z, r = length(o) / R;
      if (r > ${f3(REACH)}) return 0.0;
      float a = atan(o.y, o.x + 1e-4), sd = A.w, q = qsOutline(r, a, sd);
      float h = -B.x * qsProfile(q, B.y);
      if (B.z > 0.0) {
        float back = r > 1e-3 ? dot(o, bk) / (r * R) * B.w : 0.0;
        float up = max(0.0, back);
        float e = (q - 1.08) / (q < 1.08 ? 0.2 + 0.35 * up : 0.32 + 0.1 * up);
        float heap = max(0.0, 0.7 + 0.3 * sin(a * 2.0 - sd) + 0.25 * sin(a * 3.0 + sd * 3.1) + 0.14 * sin(a * 7.0 + sd * 0.7));
        h += B.z * (heap * max(0.0, 1.0 + min(0.0, back) * 1.2) + up * (0.75 + 0.35 * heap)) * exp(-e * e);
      }
      if (C.z > 0.0) {
        float b = dot(o, C.xy) / R, s = dot(o, vec2(-C.y, C.x)) / R;
        float k = smoothstep(0.3, 1.1, b) * (1.0 - smoothstep(1.0, ${f3(WAKE)}, b));
        float w = 0.62 - 0.12 * max(0.0, b - 1.0);
        h -= C.z * k * exp(-(s * s) / (w * w));
      }
      return h * (1.0 - smoothstep(${f3(REACH - 0.5)}, ${f3(REACH)}, r));
    }`;

  // ---------- the look of running sand ----------
  // Streams run along fixed spiral paths. Scrolling the pattern along those paths
  // carries it inward and round without ever winding it up; the paths tighten and the
  // pace quickens toward the middle. A second layer of loose clods is carried by a
  // faster, shearing flow in two crossfaded phases.
  const FLOW_GLSL = `
    uniform sampler2D tQS;
    // Travel coordinate: its slope grows outward, so a steady scroll runs faster inside.
    float qsTravel(float q){ float s = q + 0.3; return s * sqrt(s) * 1.1; }
    float qsTravelD(float q){ return 1.65 * sqrt(q + 0.3); }
    // Turns the paths have wound by at q: nearly straight down the upper wall, curling in below.
    float qsWind(float q){ return 0.3 * log(q + 0.15) - 0.025 / (q + 0.22); }
    float qsWindD(float q){ float s = q + 0.22; return 0.3 / (q + 0.15) + 0.025 / (s * s); }
    // o: offset from the centre in radii; gx, gy: its change per pixel; clk: flow clock.
    // Returns tone (0.5 even), and in w how much sand runs here. lean: tilt of the normal in world xz.
    vec4 qsFlow(vec2 o, vec2 gx, vec2 gy, float clk, float sd, float flow, out vec2 lean){
      float q = max(length(o), 1e-3);
      vec2 rd = o / q, tg = vec2(-rd.y, rd.x);
      float a = atan(o.y, o.x + 1e-5) / 6.2831853;
      float dTw = qsWindD(q), dTr = qsTravelD(q);
      vec2 across = normalize(tg + rd * (6.2831853 * dTw * q));
      float r1 = dot(gx, rd), r2 = dot(gy, rd);
      vec2 g1 = vec2(dot(gx, tg) / (6.2831853 * q) + dTw * r1, dTr * r1);
      vec2 g2 = vec2(dot(gy, tg) / (6.2831853 * q) + dTw * r2, dTr * r2);
      vec4 wob = textureGrad(tQS, o * 0.4 + sd, gx * 0.4, gy * 0.4);
      vec2 uv = vec2(a + qsWind(q) + (wob.a - 0.5) * 0.06 + sd, qsTravel(q) + clk);
      // Broad tongues of sliding sand, each with its own pace.
      vec2 s3 = vec2(3.0, 0.7);
      vec4 S = textureGrad(tQS, uv * s3 + vec2(0.61, 0.2), g1 * s3, g2 * s3);
      float surge = S.a;
      vec2 s1 = vec2(4.0, 1.0);
      vec4 A = textureGrad(tQS, uv * s1, g1 * s1, g2 * s1);
      vec2 s2 = vec2(8.0, 2.2);
      vec4 B = textureGrad(tQS, uv * s2 + vec2(0.37, clk * 0.7), g1 * s2, g2 * s2);
      // Loose clods sheared round faster inside, in two crossfaded phases.
      float ph0 = fract(clk * 1.4 + wob.a * 0.8), ph1 = fract(clk * 1.4 + wob.a * 0.8 + 0.5), bl = abs(ph0 * 2.0 - 1.0);
      float spin = (0.25 + 0.5 / (q + 0.3)) * 0.12 * flow, fall = 0.3 * flow / (q + 0.5);
      vec2 base = vec2(a + sd, q * 1.5);
      vec2 mv = vec2(-spin, fall);
      vec2 s4 = vec2(8.0, 1.6), h1 = vec2(dot(gx, tg) / (6.2831853 * q), r1 * 1.5) * s4, h2 = vec2(dot(gy, tg) / (6.2831853 * q), r2 * 1.5) * s4;
      vec4 C = mix(textureGrad(tQS, (base + mv * (ph0 - 0.5)) * s4, h1, h2), textureGrad(tQS, (base + mv * (ph1 - 0.5)) * s4 + 0.43, h1, h2), bl);
      float run = smoothstep(0.35, 0.68, surge + (A.r - 0.5) * 0.5);
      float tone = 0.5 + (A.r - 0.5) * 0.8 + (B.r - 0.5) * 0.55 + (C.r - 0.5) * 0.3 + (run - 0.5) * 0.16;
      vec2 sl = (A.gb - 0.5) * 1.2 + (B.gb - 0.5) * 0.8;
      lean = across * sl.x + rd * sl.y + (tg * (C.g - 0.5) + rd * (C.b - 0.5)) * 0.6;
      return vec4(tone, sl, run);
    }
    // Broken ledges where the crust at the lip has slumped inward. Returns (slope along rd, shade).
    vec2 qsSlump(vec2 o, float q, float sd, float clk){
      vec4 n = textureLod(tQS, o * 0.55 + sd * 1.7, 1.0);
      float band = smoothstep(0.7, 0.88, q) * (1.0 - smoothstep(1.1, 1.28, q)) * smoothstep(0.45, 0.62, n.a);
      float ph = fract(q * 6.0 + n.r * 2.5 + clk * 0.3);
      float ledge = smoothstep(0.0, 0.2, ph) * (1.0 - smoothstep(0.2, 0.55, ph));
      return vec2(ledge, 1.0 - smoothstep(0.0, 0.25, ph)) * band;
    }`;

  // ---------- baked pattern ----------
  let tex = null, baking = null;
  function* bake(THREE) {
    const S = 256, N = S * S;
    let seed = 4711;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    // Tileable value noise with cx cells across and cy along.
    function* layer(out, cx, cy, amp) {
      const g = Float32Array.from({ length: cx * cy }, rnd);
      for (let y = 0; y < S; y++) {
        const fy = (y / S) * cy, iy = Math.floor(fy), ty = sstep(0, 1, fy - iy), y0 = iy * cx, y1 = ((iy + 1) % cy) * cx;
        for (let x = 0; x < S; x++) {
          const fx = (x / S) * cx, ix = Math.floor(fx), tx = sstep(0, 1, fx - ix), x1 = (ix + 1) % cx;
          out[y * S + x] += amp * mix(mix(g[y0 + ix], g[y0 + x1], tx), mix(g[y1 + ix], g[y1 + x1], tx), ty);
        }
        if (y % 64 === 63) yield;
      }
    }
    const norm = (A, k) => {
      let m = 0, s = 0;
      for (let i = 0; i < N; i++) m += A[i];
      m /= N;
      for (let i = 0; i < N; i++) s += (A[i] - m) * (A[i] - m);
      s = Math.sqrt(s / N) || 1;
      for (let i = 0; i < N; i++) A[i] = sat(0.5 + ((A[i] - m) / s) * k);
      return A;
    };
    const H = new Float32Array(N), W = new Float32Array(N), L = new Float32Array(N);
    // Rills drawn out along the flow, with some lumps riding in them.
    yield* layer(H, 6, 2, 1);
    yield* layer(H, 12, 4, 0.65);
    yield* layer(H, 24, 8, 0.4);
    yield* layer(H, 48, 16, 0.2);
    yield* layer(L, 12, 12, 1);
    yield* layer(L, 24, 24, 0.5);
    norm(H, 0.2); norm(L, 0.2);
    for (let i = 0; i < N; i++) H[i] = sat(H[i] * 0.78 + L[i] * 0.22 + (rnd() - 0.5) * 0.03);
    yield* layer(W, 4, 4, 1);
    yield* layer(W, 8, 8, 0.55);
    yield* layer(W, 16, 16, 0.3);
    norm(W, 0.2);
    const data = new Uint8Array(N * 4), at = (x, y) => H[((y + S) % S) * S + ((x + S) % S)];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      data[i] = H[y * S + x] * 255;
      // Normal lean: away from rising ground.
      data[i + 1] = sat(0.5 - (at(x + 2, y) - at(x - 2, y)) * 3.2) * 255;
      data[i + 2] = sat(0.5 - (at(x, y + 2) - at(x, y - 2)) * 4.5) * 255;
      data[i + 3] = W[y * S + x] * 255;
    }
    const t = new THREE.DataTexture(data, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    tex = t;
  }
  /** The shared pattern; with a budget in ms, null until it is done. */
  function texture(THREE, budget) {
    if (tex) return tex;
    if (!baking) baking = bake(THREE);
    const t0 = budget ? performance.now() : 0;
    while (!baking.next().done) if (budget && performance.now() - t0 > budget) return null;
    baking = null;
    return tex;
  }

  // ---------- the course of one visit ----------
  /** `look`: { r, depth, rim, wake, bank } of the fully open funnel. */
  function create(w, look) {
    const F = D.FPFrame, x = F.toWorldX(w.x), z = F.toWorldZ(w.y);
    let h = 0;
    for (const ch of String(w.id)) h = (h * 31 + ch.charCodeAt(0)) % 997;
    const seed = ((h * 0.618 + w.x * 0.137 + w.y * 0.291) % 1) * TAU;
    return {
      id: w.id, look, sim: w, mode: 'rumble', x, z, vx: 0, vz: 0, speed: 0, drive: 0, k: 1,
      t: 0, ph: 0, age: 0, down: 0, open: 0, sag: 0, clock: 0, gulp: 0, gulpT: 9, bites: 0, was: null, rose: false, done: false,
      pit: { x, z, r: look.r * 0.7, seed, depth: 0, cone: 0, rim: 0, bank: 0, bx: 0, bz: 0, tx: Math.cos(seed), tz: Math.sin(seed), wake: 0,
        churn: 0, flow: 0, tremor: 0, t: 0, clock: 0, erase: 0, veil: 0, trail: 0 },
    };
  }

  /** Advance one visit. `w` is null once the simulation has dropped the worm. False when all has settled. */
  function step(v, w, dt) {
    const P = v.pit, L = v.look, F = D.FPFrame, cfg = (D.config && D.config.worms) || {};
    v.t += dt;
    if (w) {
      v.sim = w;
      const tx = F.toWorldX(w.x), tz = F.toWorldZ(w.y), e = ease(10, dt);
      const mx = (tx - v.x) * e, mz = (tz - v.z) * e;
      if (dt > 0) (v.vx += (mx / dt - v.vx) * ease(4, dt)), (v.vz += (mz / dt - v.vz) * ease(4, dt));
      v.x += mx; v.z += mz;
      let bites = w.swallows | 0;
      for (const id in w.chew || {}) bites += w.chew[id].n | 0;
      if (bites > v.bites && v.gulpT > 0.5) v.gulpT = Math.min(v.gulpT, 0.15);
      v.bites = bites;
    } else (v.vx *= 1 - ease(4, dt)), (v.vz *= 1 - ease(4, dt));
    const speed = (v.speed = Math.hypot(v.vx, v.vz));
    v.gulpT += dt;
    v.gulp = sstep(0, 0.35, v.gulpT) * (1 - sstep(0.6, 1.8, v.gulpT));

    if (w && w.phase === 'surface' && v.mode === 'rumble') {
      v.mode = 'up'; v.rose = true; v.age = 0;
      v.was = Object.assign({}, P);
      if (w.phaseT > 2) v.age = OPEN; // met midway, as when changing views
    }
    if (v.mode !== 'down' && (!w || w.phase === 'dive')) {
      v.mode = 'down'; v.down = 0;
      v.was = Object.assign({}, P);
    }
    const R = L.r * v.k, Dp = L.depth * v.k;
    let pace = 0;
    if (v.mode === 'rumble') {
      v.ph += (sat(w.phaseT / (cfg.rumbleSec || 2)) - v.ph) * ease(14, dt);
      const q = v.ph, on = sstep(0, 0.25, v.t);
      // The sand trembles, then sags and begins to turn.
      v.sag = sstep(0.1, 1, q);
      P.r = R * mix(0.6, 0.85, v.sag);
      P.depth = Dp * 0.24 * v.sag * v.sag + Dp * 0.04 * v.sag;
      P.cone = 0.3 * v.sag;
      P.rim = L.rim * v.k * 0.35 * sstep(0.2, 1, q);
      P.tremor = on * (0.55 + 0.45 * sstep(0, 0.6, q));
      P.churn = on * (0.25 + 0.6 * sstep(0, 0.8, q));
      P.flow = 0.6 * sstep(0.3, 1, q);
      P.veil = on * (0.3 + 0.4 * q);
      P.erase = P.r * 0.9 * sstep(0.4, 1, q);
      pace = 0.08 + 0.3 * v.sag;
    } else if (v.mode === 'up') {
      v.age += dt;
      const B = v.was, s = sat(v.age / OPEN);
      const g = (v.open = 1 - (1 - s) * (1 - s));
      v.drive += (sat(speed / 20) - v.drive) * ease(2.5, dt);
      if (speed > 4) {
        const cur = Math.atan2(P.tz, P.tx), to = Math.atan2(-v.vz, -v.vx);
        const d = v.turned ? F.turnToward(cur, to, dt * 2.2) : to;
        v.turned = true;
        P.tx = Math.cos(d); P.tz = Math.sin(d);
      }
      const breathe = Math.sin(v.t * 1.7 + P.seed) * 0.03 + v.gulp * 0.12;
      P.r = mix(B.r, R, g);
      P.depth = mix(B.depth, Dp * (1 + breathe), g);
      P.cone = mix(B.cone, 1, g);
      P.rim = mix(B.rim, L.rim * v.k * (1 + 0.3 * v.drive), sstep(0.1, 1.3, v.age));
      P.tremor = mix(B.tremor, 0.3 + 0.25 * v.drive, sstep(0, 1, v.age));
      P.churn = mix(B.churn, 1, g);
      P.flow = mix(B.flow, 1, g);
      P.veil = mix(B.veil, 1, g);
      P.wake += (L.wake * v.k * v.drive - P.wake) * ease(2, dt);
      P.trail += (sstep(0.1, 0.6, v.drive) - P.trail) * ease(v.drive > P.trail ? 3 : 0.8, dt);
      P.erase = P.r * 1.25;
      pace = mix(0.38, 0.75, g) + v.gulp * 0.35;
    } else {
      v.down += dt;
      const B = v.was, t = v.down, fill = v.rose ? FILL : 1.6, after = Math.max(0, t - fill);
      const s = sstep(0, 1, t / fill), rest = v.rose ? 1 - sstep(SETTLE * 0.2, SETTLE, after) : 0;
      // The walls slump inward: the throat fills first and a shallow dish is left.
      const left = Math.min(B.depth, Dp * 0.1);
      P.depth = mix(B.depth, left, s) * (v.rose ? rest : 1 - s);
      P.cone = mix(B.cone, 0, sstep(0, 0.8, t / fill));
      P.r = mix(B.r, B.r * 0.92, s);
      P.rim = mix(B.rim, B.rim * 0.3, s) * rest;
      P.wake = B.wake * (1 - sstep(0, fill * 1.2, t));
      P.trail = B.trail * (1 - sstep(0, fill * 1.5, t));
      P.tremor = B.tremor * (1 - sstep(0, 1.2, t));
      P.flow = B.flow * (1 - sstep(0.2, 1.3, t / fill));
      P.veil = B.veil * (1 - sstep(0.1, 1, t / fill));
      P.churn = B.churn * (v.rose ? 1 - sstep(SETTLE * 0.15, SETTLE, after) : 1 - s);
      P.erase = t < 0.6 ? B.erase : 0; // once it has gone, fresh tracks stay
      v.open = v.rose ? 1 - s : 0;
      pace = mix(0.75, 0.12, sstep(0, 1.2, t / fill)) * (v.rose ? 1 : 0.5);
      if (t > fill + (v.rose ? SETTLE : 0)) { v.done = true; return false; }
    }
    P.bank = L.bank || 0;
    v.clock += dt * pace;
    P.x = v.x; P.z = v.z; P.t = v.t; P.clock = v.clock;
    return true;
  }

  const safe = (u) => !!u && (D.Worms && D.Worms.isSafeUnitType ? D.Worms.isSafeUnitType(u.type) : u.type === 'harvester' || u.type === 'saboteur');
  /** Whether the open funnel of visit v has hold of unit u. */
  function holds(v, u) {
    const g = v.sim;
    if (v.mode !== 'up' || !g || !u || u.hp <= 0 || safe(u)) return false;
    const reach = ((D.config.worms || {}).swallowRadiusTiles || 1.6) + 0.6;
    const d = Math.hypot(u.x - g.x, u.y - g.y);
    return d < reach && !!(g.chew && g.chew[u.id]);
  }
  /** Whether unit u, gone from the game, was swallowed. */
  function swallowed(game, u) {
    return !!u && u.hp <= 0 && !safe(u) && (game.fx || []).some((f) => f.color === '#c2a05a' && f.x === u.x && f.y === u.y);
  }

  /**
   * Where a swallowed unit is t seconds on. f: { ox, oz } offset from the centre at the
   * start. Fills out with offset, extra depth under the sand (share of its height),
   * turn about the vertical and tilt toward the middle.
   */
  function drag(f, t, out) {
    const q = sat(t / DROP);
    const r0 = Math.hypot(f.ox, f.oz), a0 = Math.atan2(f.oz, f.ox);
    const pull = q * q * (3 - 2 * q) * 0.7 + q * 0.3;
    const r = mix(r0, Math.min(r0, 2.5), pull * 0.75);
    const turn = (0.5 + 0.7 * q) * q;
    out.x = Math.cos(a0 + turn) * r; out.z = Math.sin(a0 + turn) * r;
    out.under = mix(f.under || 0, 1.6, 0.15 * q + 0.85 * q * q);
    out.turn = turn * 0.8;
    out.tilt = mix(f.tilt || 0, 0.75, sstep(0, 0.7, q));
    out.dx = -Math.cos(a0 + turn); out.dz = -Math.sin(a0 + turn);
    return out;
  }

  // ---------- the veil of dust turning over the funnel ----------
  // A few low, open skirts of dust lean in over the funnel, with a sheet skimming its
  // walls. Each skirt turns rigidly at its own pace, the inner ones faster.
  const SKIRTS = [[1.25, 1.05, 0.8, 0.08], [1.0, 0.8, 1.0, 0.12], [0.75, 0.55, 1.15, 0.18], [0.5, 0.32, 1.3, 0.27], [0.28, 0.15, 1.4, 0.4]];
  let veilGeo = null;
  function veilGeometry(THREE) {
    if (veilGeo) return veilGeo;
    const pos = [], info = [], idx = [], SEG = 72, ROWS = 5;
    let n = 0;
    const strip = (fn, kind, pace, seed) => {
      for (let j = 0; j <= ROWS; j++) for (let i = 0; i <= SEG; i++) {
        const t = j / ROWS, a = (i / SEG) * TAU, [r, y] = fn(t);
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        info.push(i / SEG, t, kind + seed * 2, pace);
      }
      for (let j = 0; j < ROWS; j++) for (let i = 0; i < SEG; i++) {
        const k = n + j * (SEG + 1) + i;
        idx.push(k, k + 1, k + SEG + 1, k + 1, k + SEG + 2, k + SEG + 1);
      }
      n += (ROWS + 1) * (SEG + 1);
    };
    SKIRTS.forEach(([r0, r1, h, pace], i) => strip((t) => [mix(r0, r1, t * t * 0.6 + t * 0.4), t * h], 0, pace, i));
    strip((t) => [mix(1.2, 0.1, t), 0.3], 1, 0.2, 5);
    veilGeo = new THREE.BufferGeometry();
    veilGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    veilGeo.setAttribute('qsV', new THREE.Float32BufferAttribute(info, 4));
    veilGeo.setIndex(idx);
    return veilGeo;
  }
  function veil(THREE, fogged) {
    const U = Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), {
      tQS: { value: texture(THREE) },
      uA: { value: new THREE.Vector4() }, uB: { value: new THREE.Vector4() }, uC: { value: new THREE.Vector4() }, uK: { value: new THREE.Vector2() },
      uV: { value: new THREE.Vector4() }, // ground height, veil height, strength, clock
      uLag: { value: new THREE.Vector2() }, uGain: { value: new THREE.Vector2(1, 1) },
      tint: { value: new THREE.Vector3(0.7, 0.5, 0.3) },
      sunDir: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() }, sunCol: { value: new THREE.Vector3(0.6, 0.5, 0.4) }, ambCol: { value: new THREE.Vector3(0.55, 0.58, 0.62) },
      tMap: { value: null }, uMap: { value: new THREE.Vector2(1, 1) }, uFogOn: { value: 0 },
    });
    const mat = new THREE.ShaderMaterial({
      uniforms: U, fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      defines: fogged ? { QS_FOW: 1 } : {},
      vertexShader: `attribute vec4 qsV; uniform vec4 uA, uB, uC, uV; uniform vec2 uK, uLag; uniform vec3 sunDir, sunCol, ambCol;
        varying vec4 vQ; varying vec4 vS; varying vec3 vLit; varying vec2 vW;
        #include <common>
        #include <fog_pars_vertex>
        ${SHAPE_GLSL}
        void main(){
          float seed = floor(qsV.z / 2.0 + 0.01), pace = qsV.w, kind = qsV.z - seed * 2.0;
          vec2 o = position.xz * uA.z;
          float g = qsHeight(uA, uB, uC, uK, o);
          float t = qsV.y, lift = kind > 0.5 ? 0.0 : t;
          // Inner skirts rise out of the hollow to about the height of the outer ones.
          float up = kind > 0.5 ? position.y * uV.y : mix(-0.5, position.y * uV.y - min(g, 0.0), t);
          vec3 wp = vec3(uA.x + o.x + uLag.x * lift, uV.x + g + up, uA.y + o.y + uLag.y * lift);
          vec3 toEye = cameraPosition - wp; float dist = length(toEye); toEye /= max(dist, 1e-3);
          vec2 rd = normalize(position.xz);
          float seen = kind > 0.5 ? smoothstep(0.25, 0.6, toEye.y) : smoothstep(0.15, 0.7, abs(dot(rd, normalize(toEye.xz + 1e-4)))) * (1.0 - 0.6 * smoothstep(0.35, 0.8, toEye.y));
          vQ = vec4(qsV.x - uV.w * pace, t, kind, seed);
          vS = vec4(seen * smoothstep(6.0, 26.0, dist), length(position.xz), pace, 0.0);
          vec3 n = normalize(vec3(rd.x * 0.7, 0.7, rd.y * 0.7));
          float diff = smoothstep(-0.7, 0.9, dot(n, sunDir));
          float ahead = pow(max(dot(-toEye, sunDir), 0.0), 4.0);
          vec3 amb = mix(ambCol, vec3(dot(ambCol, vec3(0.333))), 0.5);
          float low = clamp(-g / max(uB.x, 3.0), 0.0, 1.0);
          vLit = (amb * 1.05 + sunCol * (0.25 + diff * 0.95 + ahead * 0.5)) * (1.0 - 0.35 * low * (1.0 - lift));
          vW = wp.xz;
          vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `uniform sampler2D tQS; uniform vec4 uV; uniform vec2 uGain; uniform vec3 tint;
        #ifdef QS_FOW
        uniform sampler2D tMap; uniform vec2 uMap; uniform float uFogOn;
        #endif
        varying vec4 vQ; varying vec4 vS; varying vec3 vLit; varying vec2 vW;
        #include <common>
        #include <fog_pars_fragment>
        void main(){
          float t = vQ.y, seed = vQ.w * 0.37;
          // Whole turns around, so the pattern closes on itself. Streaks lie along the way round.
          vec2 uv = vec2(t * 0.35 + seed - vQ.x * 1.0, vQ.x * 4.0 + seed);
          vec2 dx = dFdx(uv), dy = dFdy(uv);
          vec4 a = textureGrad(tQS, uv, dx, dy);
          vec2 uv2 = vec2(t * 0.9 + seed * 2.0 - uV.w * 0.06, vQ.x * 6.0 - uV.w * vS.z * 2.0 + seed);
          vec4 b = textureGrad(tQS, uv2, dx * 2.0, dy * 2.0);
          vec4 c = textureGrad(tQS, vec2(vQ.x * 2.0 + seed, t * 0.35 + uV.w * 0.04), dx.yx * 0.7, dy.yx * 0.7);
          float body = a.r * 0.35 + b.r * 0.2 + c.a * 0.45;
          float alpha;
          if (vQ.z > 0.5) {
            alpha = smoothstep(0.4, 0.7, body) * smoothstep(0.0, 0.35, t) * (1.0 - smoothstep(0.75, 1.0, t)) * 0.45 * uGain.y;
          } else {
            float top = 1.0 - smoothstep(0.3, 1.0, t + (c.a - 0.5) * 1.0 + (a.r - 0.5) * 0.5);
            alpha = smoothstep(0.36, 0.64, body + (0.5 - t) * 0.25) * top * smoothstep(0.0, 0.2, t) * (1.0 - smoothstep(0.75, 1.0, t)) * 0.7 * uGain.x;
          }
          alpha *= vS.x * uV.z;
          if (alpha < 0.003) discard;
          vec3 col = tint * vLit * (1.0 + 0.5 * (b.r - 0.5) + 0.6 * (a.r - 0.5) + 0.5 * (c.a - 0.5));
          #ifdef QS_FOW
          col *= 1.0 - min(1.0, texture2D(tMap, vW / uMap).g * 1.08) * uFogOn;
          #endif
          gl_FragColor = vec4(col, min(alpha, 0.75));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const m = new THREE.Mesh(veilGeometry(THREE), mat);
    m.frustumCulled = false;
    m.renderOrder = 1;
    m.name = 'quicksand-veil';
    return m;
  }
  /** Light falling on the dust of an effects system, if it has one. */
  function airOf(fx) {
    const c = fx && fx.group && fx.group.children.find((m) => m.material && m.material.uniforms && m.material.uniforms.ambCol && m.material.uniforms.sunDir);
    return c ? c.material.uniforms : null;
  }
  function placeVeil(m, v, y, tall, strength, fx, air) {
    const U = m.material.uniforms, P = v.pit;
    U.uA.value.set(P.x, P.z, P.r, P.seed);
    U.uB.value.set(P.depth, P.cone, P.rim, P.bank);
    U.uC.value.set(P.tx, P.tz, P.wake, 0);
    U.uK.value.set(P.bx, P.bz);
    U.uV.value.set(y, tall, strength, v.clock);
    U.uLag.value.set(-v.vx * 0.18, -v.vz * 0.18);
    const dc = fx && fx.dustColor;
    if (dc) {
      const wet = D.FPRain && D.FPRain.wetU ? 1 - 0.35 * D.FPRain.wetU.uWet.value[0] : 1;
      U.tint.value.set(dc[0] * wet, dc[1] * wet, dc[2] * wet);
    }
    if (air) {
      U.sunDir.value.copy(air.sunDir.value);
      U.sunCol.value.copy(air.sunCol.value);
      U.ambCol.value.copy(air.ambCol.value);
    }
  }

  D.FPQuicksand = { REACH, WAKE, OPEN, FILL, SETTLE, DROP, SHAPE_GLSL, FLOW_GLSL, outline, profile, height, texture, create, step, safe, holds, swallowed, drag, veil, airOf, placeVeil, sat, mix, sstep, ease };
})(typeof window !== 'undefined' ? window : globalThis);
