/* global Dune2 */
/**
 * Shells and rockets bursting in the ground, seen from the ornithopter.
 *
 * The plain burst of js/fp/effects.js opens as a round fireball, turns into one
 * compact lump of smoke that lifts off the crater and floats away, and looks the
 * same on sand, spice and bare rock.
 *
 * Here the charge burns briefly, half buried, and the ground leaves the crater in
 * a few uneven throws that stay joined to it. Grit shoots out ahead of them in
 * ragged streaks and falls back. A low surge of dust rolls out along the ground,
 * and what is left hangs over the crater, settles and drifts off downwind. Sand
 * throws tall, full fans; spice reddens them; gravel throws wider and lower with
 * stones; bare rock gives an open flash, sparks, chips and a flatter grey cloud.
 *
 * Everything is drawn inside the shared smoke mesh, sorted among the other smoke.
 * The plain puffs stay for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 5198;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;

  const EARTH = 0, CLOD = 1, SHADE = 2, FIRE = 3;
  const MAX = 640; // cards aloft in all
  const GRAV = 11;
  const LENS = 1 / Math.tan((35 * Math.PI) / 180);

  const T = {
    throws: 4, links: 3, jets: 4, surge: 5, hang: 4, reach: 8.3, splay: 0.8, drag: 3.4,
    body: 3.5, alpha: 1.5, jet: 2.4, jetA: 1.05, surgeA: 0.55, surgeR: 4.0, hangA: 1.05,
    dark: 0.36, tone: 0.52, grey: 0.95, life: 4.2, fire: 4.6, burn: 0.38, heat: 1.15, glow: 1.0, shade: 0.35, blow: 0.55, sink: 0.5,
  };

  // How each ground answers: reach up and out, weight of earth and dust, the flash, stones, tint on sand dust.
  const BEDS = {
    sand: { up: 1, out: 1, a: 1, dust: 1, jets: 1, burn: 1, fire: 1, dark: 1, clods: 0, sparks: 0, soot: 0.2, tint: [1, 0.95, 0.88] },
    spice: { up: 1, out: 1, a: 0.85, dust: 0.8, jets: 1, burn: 1, fire: 1, dark: 0.95, clods: 0, sparks: 0, soot: 0.25, tint: [1.0, 0.7, 0.56], tone: 0.85 },
    soil: { up: 1, out: 0.95, a: 1, dust: 0.9, jets: 1, burn: 1.05, fire: 1, dark: 0.85, clods: 8, sparks: 0, soot: 0.2, tint: [0.78, 0.68, 0.6] },
    pebbles: { up: 0.85, out: 1.25, a: 0.95, dust: 0.9, jets: 0.9, burn: 1.2, fire: 1.05, dark: 0.9, clods: 14, sparks: 5, soot: 0.3, tint: [0.9, 0.88, 0.86], tone: 0.95 },
    bedrock: { up: 0.72, out: 1.25, a: 0.95, dust: 0.85, jets: 0.6, burn: 1.3, fire: 1.15, dark: 0.8, clods: 14, sparks: 14, soot: 0.7, tint: [0.9, 0.9, 0.94], tone: 0.95, hard: true },
  };
  BEDS.paved = BEDS.bedrock;

  // ---------- drawing, spliced into the smoke shaders ----------
  // iA: axis xyz, half length. iB: half width, ground, firelight, wear.
  // iC: place in the whole cloud, streakiness. iD: -11, cell, seed, pull.
  // iE: kind, blast frame, turn of the texture, how flat the body lies.
  const VERT = `
      if (iD.x < -10.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 n = toCam / dist;
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 U = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float kind = iE.x, W = max(iB.x, 0.01), L = max(iA.w, 0.01);
        vec3 ax, ay;
        float gain = 1.0;
        if (kind > 1.5) {
          ax = vec3(iA.x, 0.0, iA.z); ay = vec3(-iA.z, 0.0, iA.x);
        } else {
          vec3 a3 = iA.xyz;
          vec3 pr = a3 - fn * dot(a3, fn);
          float f = length(pr);
          // Seen end on, the card turns smoothly to a steady frame and loses its stretch.
          float c = cos(iE.z), s = sin(iE.z);
          vec3 rest = R * c + U * s;
          vec3 m3 = pr + rest * 0.25 * (1.0 - smoothstep(0.0, 0.5, f));
          m3 -= fn * dot(m3, fn);
          float ml = length(m3);
          ax = ml > 1e-3 ? m3 / ml : R;
          ay = cross(fn, ax);
          L = mix(W, L, f);
          if (kind > 0.5) {
            // A clod keeps about a pixel and dims instead of shrinking further.
            float px = dist / max(projectionMatrix[1][1] * 450.0, 1.0);
            float w2 = max(W, px * 1.1);
            gain = clamp(W / w2, 0.35, 1.0);
            L = max(L, w2); W = w2;
          } else {
            L *= sqrt(max(0.0, 1.0 - ax.y * ax.y) + ax.y * ax.y * iE.w * iE.w);
            W *= sqrt(max(0.0, 1.0 - ay.y * ay.y) + ay.y * ay.y * iE.w * iE.w);
          }
        }
        vec2 q = position.xy * 2.0;
        vec3 off = ax * q.x * L + ay * q.y * W;
        vec3 p = iPos + off;
        float h = p.y - iB.y;
        // What lies under the ground is lifted toward the eye along its own ray.
        vec3 ray = cameraPosition - p;
        float rl = max(length(ray), 0.1);
        ray /= rl;
        float need = max(0.0, 0.5 - h) / max(ray.y, 0.15);
        float pull = min(max(iD.w, min(need, W * 2.0 + 2.0)), rl * 0.6);
        vec4 mv = viewMatrix * vec4(p + ray * pull, 1.0);
        float d = max(0.1, -mv.z);
        vQ = q;
        float ang = iE.z * 5.0 + iD.z * 40.0 + iB.w * (iD.z - 0.5) * 1.2, c2 = cos(ang), s2 = sin(ang);
        vR = vec2(c2 * position.x + s2 * position.y, -s2 * position.x + c2 * position.y);
        vSun = vec3(dot(sunDir, ax), dot(sunDir, ay), dot(sunDir, fn));
        vS = vec2(c2 * vSun.x + s2 * vSun.y, -s2 * vSun.x + c2 * vSun.y);
        float expo = clamp(0.5 + dot(iC.xyz, sunDir) * 0.5 + iC.y * 0.3, 0.0, 1.0);
        vC = vec4(dot(iC.xyz, ax), dot(iC.xyz, ay), expo, iC.w);
        vT = vec4(ax.y, ay.y, fn.y, kind);
        vD = vec4(-11.0, iD.y, iD.z, iE.y);
        vE = vec4(iB.z, iB.w, L / W, 0.0);
        vUv = vec2(0.0);
        vUp = 0.0;
        vH = h / max(0.5, W * 0.45);
        vCol = iCol;
        vCol.a *= gain * smoothstep(3.0 + W * 0.5, 8.0 + W * 2.0, dist);
        vAhead = pow(max(dot(-n, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -10.5) {
        float kind = vT.w, cell = floor(vD.y + 0.5), seed = vD.z;
        float wear = clamp(vE.y, 0.0, 1.0), glow = clamp(vE.x, 0.0, 2.0), streak = clamp(vC.w, 0.0, 1.0);
        float expo = clamp(vC.z, 0.0, 1.0), fog = clamp(vK.w, 0.0, 1.0), ahead = clamp(vAhead, 0.0, 1.0);
        float depth = max(vCol.a, 0.0);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        float r2 = dot(vQ, vQ);
        if (kind > 1.5) {
          float sh = (1.0 - exp(-dustAt(vR, cell, gx, gy).b * depth)) * smoothstep(0.8, 0.95, dot(sunCol, vec3(0.33)) / max(0.01, dot(ambCol, vec3(0.33)))) * (1.0 - fog);
          if (sh < 0.004) discard;
          gl_FragColor = vec4(vec3(0.08, 0.05, 0.04) * sh, sh);
          return;
        }
        if (kind > 0.5) {
          float ca = (1.0 - smoothstep(0.15, 1.0, r2)) * min(depth, 1.0) * smoothstep(-0.5, 0.5, vH);
          if (ca < 0.01) discard;
          gl_FragColor = vec4(mix(vCol.rgb * (ambCol * 0.9 + sunCol * 0.6), fogCol, fog), ca);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb *= gl_FragColor.a;
          return;
        }
        float rim = 1.0 - smoothstep(0.5, 1.0, r2);
        if (rim <= 0.0) discard;
        float wf = floor(seed * 63.0);
        vec2 wq = vR.yx * 0.95;
        vec3 w = wispAt(wq, wf, gx.yx * 0.5, gy.yx * 0.5);
        // Strands drawn out along the throw.
        vec2 sq = vec2(vQ.x * 0.3 - wear * 0.08, vQ.y * 0.4 + (seed - 0.5) * 0.08);
        vec3 st = wispAt(sq, wf + 17.0, dFdx(sq) / 8.0, dFdy(sq) / 8.0);
        vec2 tq = vR * 0.98 + (w.rb - vec2(0.3, 0.2)) * (0.08 + wear * 0.06);
        vec3 n = dustAt(tq, cell, gx, gy);
        float loose = smoothstep(0.0, 0.8, wear);
        float den = mix(n.r, n.b, loose * 0.8);
        // The simulated blast gives young earth its torn, heavier folds.
        float rel = (n.g - 0.5) * 1.7 + (w.g - 0.5) * 0.3;
        float young = 1.0 - smoothstep(0.25, 1.0, wear) * 0.9;
        if (young > 0.0) {
          vec3 b = blastAt(tq.yx * 0.8, floor(vD.w + 0.5), gx.yx * 0.4, gy.yx * 0.4);
          float inner = smoothstep(0.3, 0.9, b.b);
          rel += clamp(b.g - 0.46, -0.3, 0.35) * inner * 1.7 * young;
          den = mix(den, den * (0.45 + 0.75 * b.b), young * 0.85);
        }
        den *= 0.7 + 0.65 * den;
        // Eaten away from the fringe inward as it thins.
        float tear = (w.r - 0.3) * (0.9 + wear * 0.8);
        den = max(0.0, den + tear * smoothstep(0.0, 0.3, den) - wear * 0.16);
        float fib = clamp(0.3 + st.r * 1.8, 0.0, 1.7);
        den *= mix(1.0, fib, streak);
        float a = (1.0 - exp(-den * depth)) * rim * smoothstep(-0.6, 0.7, vH);
        if (a < 0.004) discard;
        vec3 o = dustAt(tq + vS * 0.09, cell, gx * 3.0 + vec2(0.002, 0.0), gy * 3.0 + vec2(0.0, 0.002));
        float occ = clamp((den - mix(o.r, o.b, loose * 0.8)) * 0.9, -0.55, 0.55);
        vec2 body = vC.xy * 0.9 + vQ * 0.45;
        vec3 N = normalize(vec3(body, 0.8));
        float lit = clamp(0.45 + dot(N, vSun) * 0.6 + (expo - 0.5) * 0.8 + occ * 0.65 + rel * 0.75, 0.0, 1.25);
        float upness = clamp(dot(body, vT.xy), -1.0, 1.0);
        vec3 sky = ambCol * max(0.45, 0.88 + upness * 0.28 + rel * 0.55 + occ * 0.4) * (0.72 + expo * 0.48);
        vec3 light = sky + sunCol * lit * (0.6 + expo * 0.5) + sunCol * ahead * (1.1 - min(den, 1.0) * 0.7) * 0.5;
        vec3 col = vCol.rgb * max(light, vec3(0.0));
        if (glow > 0.0) {
          vec2 inward = -vC.xy / max(length(vC.xy), 0.3);
          float fc = clamp(0.5 + dot(vQ, inward) * 0.7 + rel * 1.2, 0.0, 1.3);
          col += vec3(1.0, 0.36, 0.07) * glow * fc * (vCol.rgb * 1.2 + 0.05);
        }
        gl_FragColor = vec4(clamp(mix(col, fogCol, fog), 0.0, 8.0), min(a, 0.96));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    if (p.kind === FIRE) {
      // Fire burns as the lobes of js/fp/airfire.js do.
      A.iA[j] = p.W; A.iA[j + 1] = p.turn; A.iA[j + 2] = p.frame; A.iA[j + 3] = 0;
      A.iB[j] = p.ground; A.iB[j + 1] = p.heat; A.iB[j + 2] = p.glow; A.iB[j + 3] = p.wear;
      A.iC[j] = p.ox; A.iC[j + 1] = p.oy; A.iC[j + 2] = p.oz; A.iC[j + 3] = p.t;
      A.iD[j] = -3; A.iD[j + 1] = Math.floor(p.seed * 63); A.iD[j + 2] = p.seed; A.iD[j + 3] = 0.3;
      A.iE[j] = 0; A.iE[j + 1] = 0; A.iE[j + 2] = 0; A.iE[j + 3] = 0;
      return;
    }
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.W; A.iB[j + 1] = p.ground; A.iB[j + 2] = p.glow; A.iB[j + 3] = p.wear;
    A.iC[j] = p.ox; A.iC[j + 1] = p.oy; A.iC[j + 2] = p.oz; A.iC[j + 3] = p.streak;
    A.iD[j] = -11; A.iD[j + 1] = p.cell; A.iD[j + 2] = p.seed; A.iD[j + 3] = p.pull;
    A.iE[j] = p.kind; A.iE[j + 1] = p.frame; A.iE[j + 2] = p.turn; A.iE[j + 3] = p.flat;
  }

  /** Where something thrown at v with drag k and terminal fall vt is after t seconds. */
  const along = (v, k, t) => (v * (1 - Math.exp(-k * t))) / k;
  const risen = (v, k, vt, t) => along(v - vt, k, t) + vt * t;

  /** Share of the cards a burst keeps when `n` are already aloft. */
  const crowd = (n) => mix(1, 0.4, smooth(90, 380, n));
  /** Share of its dust a burst keeps beside `n` others still hanging close by, so a barrage stays open. */
  const huddle = (n) => 1 / (1 + 0.3 * Math.max(0, n - 1.5));

  let last = null;

  /** host: { wind, budget, dust (rgb), groundAt(x, z, fb), sunDir, sun, bed(x, z)?, sparks? } */
  function create(host) {
    const list = [], spare = [], recent = [];
    const wind = host.wind || { x: 0, z: 0 };
    const stats = { bursts: 0, refused: 0, kinds: {} };
    let cam = { x: 0, y: 0, z: 0 }, zoom = 1, clock = 0, paved = new Set(), pavedAt = -9, drawn = 0;
    const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);

    function bedAt(x, z) {
      if (host.bed) return host.bed(x, z);
      const W = world(), game = (D.Loop && D.Loop.game) || null;
      if (clock - pavedAt > 3) {
        pavedAt = clock; paved = new Set();
        for (const b of (game && game.buildings) || []) if (b.type === 'concrete')
          for (let i = 0; i < (b.tileW || 1); i++) for (let j = 0; j < (b.tileH || 1); j++) paved.add((b.tileX + i) * 4096 + b.tileY + j);
      }
      return D.AirDust && D.AirDust.groundOf ? D.AirDust.groundOf(game, W && W.terrain, x, z, paved) : 'sand';
    }

    function add(kind, H, o) {
      const p = spare.pop() || { airBurst: true, fuel: true, aloft: true, key: 0 };
      p.kind = kind; p.H = H; p.age = 0; p.life = 1;
      p.x0 = H.x; p.y0 = H.g; p.z0 = H.z; p.vx = 0; p.vy = 0; p.vz = 0; p.k = 3; p.vt = 0;
      p.ax = 0; p.ay = 1; p.az = 0; p.w0 = 1; p.w1 = 2; p.l0 = 1; p.l1 = 1; p.grow = 4;
      p.A = 1; p.fin = 0.1; p.hold = 0.3; p.blow = 1; p.hot = 0; p.st0 = 0; p.wear0 = 0; p.wearT = 2; p.colT = 1.2;
      p.flat = 1; p.pull = 0.5; p.front = 0; p.ox = 0; p.oy = 0; p.oz = 0; p.ground = H.g; p.wander = 0.5;
      p.seed = rand(); p.cell = Math.floor(rand() * 16); p.turn = rand() * TAU;
      p.frame = (rand() < 0.5 ? 0 : 32) + 14 + Math.floor(rand() * 12);
      p.burn = 0.3; p.skip = 8; p.base = 0; p.hot0 = 1; p.heat = 0; p.glow = 0; p.wear = 0; p.streak = 0; p.t = 0;
      p.r = p.g = p.b = p.a = 0; p.x = p.y = p.z = 0; p.L = p.W = 1; p.dx = p.dz = 0;
      Object.assign(p, o);
      list.push(p);
      return p;
    }

    /** A burst of size s (0.55 rocket, 1 shell, 1.5 heavy shell). False leaves the plain one. */
    function burst(x, g, z, s, eye) {
      if (!Number.isFinite(x + g + z + s)) return false;
      if (eye) cam = eye;
      if (list.length > MAX - 40) { stats.refused++; return false; }
      const kind = bedAt(x, z), B = BEDS[kind] || BEDS.sand;
      const dist = Math.hypot(x - cam.x, g - cam.y, z - cam.z) / zoom;
      const bud = host.budget ? host.budget() : 1;
      let near = 0;
      for (let i = recent.length - 1; i >= 0; i--) {
        const o = recent[i], age = clock - o.at;
        if (age > 4) { recent.splice(i, 1); continue; }
        near += (1 - smooth(8, 28, Math.hypot(o.x - x, o.z - z))) * (1 - smooth(2, 4, age)) * o.s;
      }
      const room = huddle(near) * (0.45 + 0.55 * bud) * mix(1, 0.75, smooth(150, 400, list.length));
      const share = crowd(list.length) * mix(1, 0.55, smooth(140, 320, dist)) * (0.6 + 0.4 * bud) * (0.5 + 0.5 * room);
      const full = Math.min(1.25, 1 / Math.sqrt(share)); // fewer cards, each a little fuller
      const big = 0.5 + 0.5 * s, far = 1 + Math.min(0.35, Math.max(0, dist - 60) / 500);
      const S = big * far;
      const base = host.dust || [0.75, 0.52, 0.32];
      const grey = host.sun ? 1 - smooth(0.42, 0.64, host.sun.x) : 0;
      const dust = [0, 1, 2].map((i) => base[i] * B.tint[i] * T.tone * (B.tone || 1) * mix(1, T.grey, grey));
      const lum = dust[0] * 0.3 + dust[1] * 0.55 + dust[2] * 0.15;
      const settled = dust.map((v, i) => mix(v, lum * [1.1, 1, 0.9][i], B.soot * 0.6));
      const earth = dust.map((v, i) => mix(v * T.dark * B.dark * [1, 0.97, 0.95][i], 0.07, B.soot * 0.7));
      const tint = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
      const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
      recent.push({ x, z, s, at: clock });
      const H = { x, g, z, s, kind, room, burn: T.burn * B.burn * (0.8 + 0.2 * s) };
      stats.bursts++; stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;

      const lean = rand() * TAU, bias = rr(0.15, 0.38), lx = Math.cos(lean) * bias, lz = Math.sin(lean) * bias;
      const a0 = rand() * TAU, ph = rand() * TAU;
      const reach = T.reach * (0.55 + 0.45 * s) * far;
      const life = T.life * (0.75 + 0.25 * s) * mix(0.75, 1, share) * mix(0.7, 1, room);

      // The flash: a few lobes, one leading up the steepest throw.
      const nf = share > 0.6 ? 3 : 2;
      for (let i = 0; i < nf; i++) {
        const a = a0 + i * 2.4, r = i ? rr(0.5, 0.9) : 0.15, ox = Math.cos(a) * r, oz = Math.sin(a) * r, oy = i ? rr(0, 0.6) : 0.3;
        const sp = (B.hard ? 9 : 6) * S;
        add(FIRE, H, { x0: x + ox * 0.6 * S, y0: g + (0.9 + oy * 0.6) * S, z0: z + oz * 0.6 * S, vx: ox * sp, vy: (rr(5, 9) + oy * 6) * S * B.up, vz: oz * sp, k: 5, vt: 0.4,
          w0: T.fire * S * B.fire * 0.7, w1: T.fire * S * B.fire * rr(0.9, 1.15) * (i ? 0.85 : 1.05), grow: 10, life: H.burn * 2.6, burn: H.burn * rr(0.85, 1.2),
          base: rand() < 0.5 ? 0 : 32, skip: rr(7, 12), hot0: T.heat * (i ? 0.9 : 1.05), A: 0.95, c0: [0.07, 0.062, 0.056], c1: tint(earth, 1.2), colT: H.burn * 2,
          ox, oy, oz, front: 2.2 * S, blow: 0.5, ground: g - 0.3 });
      }

      // Throws of earth, each a chain of billows strung along one line.
      const n = Math.max(3, Math.round(T.throws * (0.7 + 0.3 * s) * (0.6 + 0.4 * share)));
      const links = share > 0.7 ? T.links : 2;
      const heads = [];
      for (let i = 0; i < n; i++) {
        const a = a0 + ((i + rnd(0.45)) / n) * TAU;
        const tilt = i === 0 ? rr(0.08, 0.28) : mix(0.28, T.splay, (((i * 0.618 + 0.2) % 1) * 0.7 + rand() * 0.3));
        let ox = Math.cos(a) * Math.sin(tilt) * B.out + lx, oy = Math.cos(tilt) * B.up, oz = Math.sin(a) * Math.sin(tilt) * B.out + lz;
        const q = rr(0.7, 1.15) * (i ? 1.08 - tilt * 0.3 : 1.08);
        const l = Math.hypot(ox, oy, oz);
        const h = { ox, oy, oz, q, ux: ox / l, uy: oy / l, uz: oz / l };
        heads.push(h);
        const tone = rr(0.85, 1.2);
        for (let j = 0; j < links; j++) {
          const f = 1 - (j / links) * 1.0, v = reach * q * T.drag * f;
          const w = T.body * S * rr(0.85, 1.15) * (0.9 + 0.4 * (1 - f)) * Math.min(1.3, 0.85 + 0.15 * full * full);
          add(EARTH, H, { x0: x + ox * 0.4 * S, y0: g + 0.5 * S, z0: z + oz * 0.4 * S, vx: ox * v + rnd(0.12) * v, vy: oy * v, vz: oz * v + rnd(0.12) * v, k: T.drag,
            vt: mix(0.25, -T.sink, f), ax: h.ux, ay: h.uy, az: h.uz, w0: w * 0.35, w1: w, l0: 1.3, l1: 1.08, grow: 4.5,
            age: -(0.03 + j * 0.025 + rand() * 0.04), life: life * rr(0.8, 1.15) * (0.85 + 0.2 * f), A: T.alpha * B.a * (j ? 0.85 : 1) * Math.min(1.4, full), fin: 0.1, hold: 0.35,
            c0: tint(earth, tone * (0.9 + 0.25 * f)), c1: tint(blend(settled, earth, mix(0.32, 0.08, f)), 0.94 + (tone - 1) * 0.4), colT: rr(1.8, 2.8), st0: 0.35, wear0: 0.08, wearT: rr(2.4, 3.2),
            ox: h.ux, oy: mix(-0.4, 0.6, f), oz: h.uz, hot: j ? 1 : 0.6, blow: 0.5 + 0.6 * f, pull: 0.6, wander: 0.4 + f * 0.4 });
        }
      }

      // Grit shooting out ahead, drawn into streaks, falling back.
      const nj = Math.round(T.jets * B.jets * (0.6 + 0.4 * s) * share);
      for (let i = 0; i < nj; i++) {
        const h = heads[i % heads.length], sp = i < heads.length ? 0.12 : 0.35;
        let ux = h.ux + rnd(sp), uy = Math.max(0.15, h.uy + rnd(sp * 0.6)), uz = h.uz + rnd(sp);
        const l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
        const k = rr(2.0, 2.8), v = reach * h.q * k * rr(0.9, 1.12) * (B.hard ? 0.9 : 1), w = T.jet * S * rr(0.8, 1.3);
        add(EARTH, H, { x0: x + ux * 0.5, y0: g + 0.4, z0: z + uz * 0.5, vx: ux * v, vy: uy * v, vz: uz * v, k, vt: -rr(1.5, 3),
          ax: ux, ay: uy, az: uz, w0: w * 0.4, w1: w * 1.25, l0: rr(1.45, 1.75), l1: 1.15, grow: 5,
          age: -rr(0.02, 0.1), life: rr(1.0, 1.5), A: T.jetA * B.a * rr(0.7, 1), fin: 0.06, hold: 0.25,
          c0: tint(earth, rr(0.85, 1.25)), c1: blend(earth, settled, 0.6), colT: 1.3, st0: 0.75, wear0: 0.1, wearT: 1.5,
          ox: ux, oy: 0.3, oz: uz, hot: 0.5, blow: 0.4, pull: 0.8, front: 0.5, wander: 0.2 });
      }

      // Dust left hanging low over the crater.
      const nh = Math.max(1, Math.round(T.hang * (0.6 + 0.4 * s) * share));
      for (let i = 0; i < nh; i++) {
        const h = heads[i % heads.length], f = 0.12 + 0.55 * ((i + rand()) / nh), v = reach * h.q * 2.2 * f, w = T.body * 1.2 * S * rr(0.9, 1.2);
        add(EARTH, H, { x0: x + h.ox, y0: g + 0.8 * S, z0: z + h.oz, vx: h.ox * v * 1.3, vy: h.oy * v, vz: h.oz * v * 1.3, k: 2.2, vt: rr(-0.1, 0.3),
          ax: h.ux, ay: h.uy * 0.6, az: h.uz, w0: w * 0.4, w1: w * Math.min(1.25, full), l0: 1.4, l1: 1.2, grow: 3,
          age: -(0.12 + i * 0.06), life: life * rr(1.05, 1.35), A: T.hangA * B.a * Math.min(1.4, full), fin: 0.3, hold: 0.4,
          c0: blend(earth, settled, 0.15), c1: blend(settled, earth, 0.3), colT: 2.4, st0: 0.15, wear0: 0.15, wearT: 3.2,
          ox: h.ux * 0.7, oy: f - 0.3, oz: h.uz * 0.7, hot: 0.4, blow: 0.8, pull: 0.6, wander: 0.7, ground: g - 0.3 });
      }

      // A surge rolling out along the ground, farther in some sectors.
      const ns = Math.max(3, Math.round(T.surge * (0.6 + 0.4 * s) * share));
      for (let i = 0; i < ns; i++) {
        const a = a0 + ((i + rnd(0.45)) / ns) * TAU, ox = Math.cos(a), oz = Math.sin(a);
        const wgt = Math.max(0.55, Math.min(1.4, 1 + 0.3 * Math.sin(a + ph) + 0.15 * Math.sin(a * 2 - ph) + (ox * lx + oz * lz) * 0.8 + rnd(0.1)));
        const out = T.surgeR * (0.55 + 0.45 * s) * far * wgt * (B.hard ? 1.2 : 1), k = 3;
        const g2 = host.groundAt ? host.groundAt(x + ox * out * 0.7, z + oz * out * 0.7, g) : g;
        const gg = Number.isFinite(g2) && Math.abs(g2 - g) < 4 ? g2 : g;
        const w = T.body * 1.35 * S * (0.75 + 0.3 * wgt) * Math.min(1.3, full);
        add(EARTH, H, { x0: x + ox * S, y0: g + 0.5 * S, z0: z + oz * S, vx: ox * out * k, vy: (gg - g) * 0.7 * k + rr(0.6, 1.6), vz: oz * out * k, k, vt: 0.05,
          ax: -oz, ay: 0.05, az: ox, w0: w * 0.4, w1: w, l0: 1.4, l1: 1.3, grow: 3.5, flat: 0.7,
          age: -rr(0.02, 0.1), life: life * rr(0.6, 0.9), A: T.surgeA * B.dust * Math.min(1.5, wgt * wgt) * Math.min(1.3, full), fin: 0.15, hold: 0.25,
          c0: blend(earth, dust, 0.55), c1: tint(dust, 0.92), colT: 1.6, st0: 0.1, wear0: 0.6, wearT: 2.2,
          ox: ox * 0.6, oy: -0.1, oz: oz * 0.6, hot: 0.5, blow: 0.5, pull: 0.8, wander: 0.4, ground: Math.min(g, gg) - 0.4 });
      }

      // Stones and chips.
      const nc = dist < 200 ? Math.round(B.clods * (0.6 + 0.4 * s) * share) : 0;
      for (let i = 0; i < nc; i++) {
        const h = heads[i % heads.length], q = rand(), sp = rr(9, 17) * (0.7 + 0.3 * s);
        const vx = (h.ux + rnd(0.35)) * sp, vy = Math.max(5, (h.uy + 0.2 + rnd(0.2)) * sp), vz = (h.uz + rnd(0.35)) * sp;
        const w = (0.09 + q * q * 0.12) * big;
        const c = B.hard ? tint([0.2, 0.17, 0.14], rr(0.6, 1.2)) : tint(earth, rr(0.7, 1.1));
        add(CLOD, H, { y0: g + 0.5, vx, vy, vz, k: 0.3, vt: -GRAV / 0.3, w0: w, w1: w, l0: 1, l1: 1, age: -rr(0, 0.08), life: 2.4, A: 0.9, fin: 0.05, c0: c, c1: c, blow: 0, pull: 0.3, wander: 0, front: 1 });
      }

      // Sparks off stone, borrowed from the gunfire.
      const guns = host.guns;
      if (B.sparks && guns && guns.list && D.FPAirGuns && dist < 260) for (let i = 0, m = Math.round(B.sparks * (0.6 + 0.4 * s) * share); i < m && guns.list.length < 600; i++) {
        const a = rand() * TAU, sp = rr(8, 18) * (0.7 + 0.3 * s), up = rr(0.25, 0.8), w = rr(0.05, 0.08);
        guns.list.push({ kind: D.FPAirGuns.SPARK, x, y: g + 0.6, z, vx: Math.cos(a) * sp, vy: up * sp, vz: Math.sin(a) * sp, ax: 1, ay: 0, az: 0, s0: w, s1: w * 0.6, l0: rr(0.022, 0.036), l1: 1,
          age: 0, life: rr(0.25, 0.6), gain: rr(0.7, 1.1), heat: rr(1.0, 1.3), cool: 0.75, f0: 0, f1: 0, pull: 0.6, cover: 0.55, drag: rr(1.4, 3), grav: 11, g, seed: rand(), hold: 0.45, key: 0 });
      }

      // Its shade on the ground beside it.
      const sd = host.sunDir;
      if (sd && T.shade > 0 && share > 0.6 && dist < 220) {
        const sl = Math.hypot(sd.x, sd.z) || 1, ux = -sd.x / sl, uz = -sd.z / sl, off = Math.min(8, (reach * 0.45 * B.up / Math.max(0.3, sd.y)) * sl);
        const gs = host.groundAt ? host.groundAt(x + ux * off, z + uz * off, g) : g;
        if (Math.abs(gs - g) < 2.5) add(SHADE, H, { x0: x + ux * off * 0.6, y0: Math.max(g, gs) + 0.3, z0: z + uz * off * 0.6, vx: ux * off * 1.2, vz: uz * off * 1.2, k: 3, ax: ux, ay: 0, az: uz,
          w0: 1.5 * S, w1: reach * 0.6, l0: 1.5, l1: 1.5, grow: 4, age: -0.08, life: life * 0.8, A: T.shade * B.a, fin: 0.25, hold: 0.25, c0: [0, 0, 0], c1: [0, 0, 0], ground: g - 20, pull: 1.5, front: -12, blow: 0.7, wander: 0 });
      }
      return true;
    }

    function update(dt, eye, out) {
      cam = eye; clock += dt;
      const W = world(), e = W && W.camera && W.camera.projectionMatrix && W.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      let n = 0; drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) { spare.push(p); continue; }
        if (p.age <= 0) { list[n++] = p; continue; }
        const age = p.age, t = age / p.life, H = p.H;
        const bl = p.blow * T.blow * (0.2 + 0.8 * smooth(0.1, 1.4, age)) * dt;
        p.dx += wind.x * bl; p.dz += wind.z * bl;
        const e1 = p.wander * smooth(0.3, 2, age), ph = p.seed * 40 + age * 0.8;
        p.x = p.x0 + along(p.vx, p.k, age) + p.dx + Math.sin(ph) * e1;
        p.y = p.y0 + risen(p.vy, p.k, p.vt, age);
        p.z = p.z0 + along(p.vz, p.k, age) + p.dz + Math.cos(ph * 1.3) * e1;
        if (p.kind === CLOD && age > 0.15 && p.y < H.g) { spare.push(p); continue; }
        list[n++] = p;
        if (p.kind === EARTH && p.y < p.ground + 0.3) p.y = p.ground + 0.3;
        p.t = t;
        const gr = 0.7 * (1 - Math.exp(-age * p.grow)) + 0.3 * t;
        p.W = mix(p.w0, p.w1, gr);
        const ct = smooth(0, p.colT, age);
        p.r = mix(p.c0[0], p.c1[0], ct); p.g = mix(p.c0[1], p.c1[1], ct); p.b = mix(p.c0[2], p.c1[2], ct);
        let front = p.front;
        if (p.kind === FIRE) {
          const play = age / p.burn;
          p.frame = p.base + Math.min(30.99, p.skip + (31 - p.skip) * Math.min(1, play));
          p.heat = play < 1.1 ? Math.max(0.01, p.hot0 - smooth(0.7, 1.1, play) * 1.2) : 0;
          p.glow = 0.5 * clamp01(1.1 - play * 0.6);
          p.wear = 0.2 * smooth(0.6, 1.1, play) + 0.8 * smooth(1, 2.4, play);
          p.W *= 1 + 0.25 * smooth(0.6, 2, play);
          p.a = p.A * Math.min(1, age / 0.015 + 0.3) * (1 - smooth(1.1, 2.6, play)) * mix(1, 1.3, smooth(0.6, 1.1, play));
          front *= 1 - smooth(0.5, 1.6, play);
        } else if (p.kind === CLOD) {
          const ex = Math.exp(-p.k * age), vx = p.vx * ex, vy = (p.vy - p.vt) * ex + p.vt, vz = p.vz * ex, sp = Math.hypot(vx, vy, vz) || 1;
          p.ax = vx / sp; p.ay = vy / sp; p.az = vz / sp;
          p.L = p.W + Math.min(0.5, sp * 0.025);
          p.a = p.A * smooth(0, p.fin, age) * smooth(0, 1, p.y - H.g);
        } else {
          const relax = smooth(0.15, 1.6, age);
          p.L = p.W * mix(p.l0, p.l1, relax);
          p.a = Math.min(3.5, p.A * smooth(0, p.fin, age) * (1 - smooth(p.hold, 1, t))) * (p.kind === EARTH ? mix(1, H.room, 0.4 + 0.6 * smooth(0.1, 0.8, age)) : H.room);
          p.wear = clamp01(p.wear0 + (1 - p.wear0) * smooth(0.1, p.wearT, age));
          p.streak = p.st0 * (1 - smooth(0.2, 1.1, age));
          p.glow = p.hot * T.glow * Math.pow(clamp01(1 - age / (H.burn * 1.5)), 1.5);
        }
        if (p.a < 0.006) continue;
        const d = Math.max(0.1, Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) - front);
        p.key = d * d;
        out.push(p); drawn++;
      }
      list.length = n;
    }

    const sys = {
      burst, update, list, stats, bedAt,
      get busy() { return list.length > 0; },
      get drawn() { return drawn; },
      clear() { while (list.length) spare.push(list.pop()); recent.length = 0; drawn = 0; },
    };
    last = sys;
    return sys;
  }

  D.FPAirBurst = { VERT, FRAG, put, create, crowd, huddle, along, risen, BEDS, T, MAX, EARTH, CLOD, SHADE, FIRE, off: false,
    sys: () => last, reseed: (n) => { dice = n || 5198; } };
})(typeof window !== 'undefined' ? window : globalThis);
