/* global Dune2 */
/**
 * Unbroken smoke columns over burning wrecks in the tank view.
 *
 * The plain column of fx.burn is a string of separate round puffs. Beyond 120 m a wreck
 * lets one go every 0.4 s instead of every 0.16 s, a crowded battle drops up to two
 * thirds of them at random, and each lives 7 to 10 s, so the column beads and its last
 * survivors float off as balls.
 *
 * Here every wreck lays one steady chain of parcels at any distance and in any crowd.
 * They rise, swell, lean and darken as the plain puffs do and are drawn with the same
 * texture and light, but neighbours move together, overlap along the flow, share the
 * smoke the plain puffs would have carried, and fray away together at the top. Up close
 * with room to spare the parcels are drawn as the plain puffs were.
 *
 * The plain puffs are still simulated for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 4243;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const SOOT = [0.035, 0.031, 0.028], SOOT2 = [0.17, 0.165, 0.16], ASH = [0.09, 0.085, 0.08], GREY = [0.3, 0.29, 0.28];
  const MOST = 640;

  const T = {
    every: 0.18, everyFar: 0.26, // seconds between parcels near and far
    near: 35, far: 110, // over these metres the parcels take their joined shape
    floor: 0.27, // least share of a full column's smoke kept in a crowd
    keep: 0.9, // how closely a thinned column follows the plain one's smoke
    gain: 0.9, gainFar: 0.88,
    stretch: 1.2, most: 1.7, reach: 2.4,
    wide: 1.04,
    life: 9.0, fade: 0.52,
    sway: 0.9, jit: 0.5,
    thin: 0.5,
  };

  // ---------- drawing, spliced into the smoke shaders ahead of every other kind ----------
  // iD.x = -9. iA size, turn, cell, wear. iB ground, heat, back light, stretch.
  // iC axis xyz, joined shape 0..1. iD.yzw fray, seed, swell. iE.xy broad swell offset.
  const VERT = `
      if (iD.x < -8.5) {
        vCol = iCol;
        float size = iA.x, c = cos(iA.y), s = sin(iA.y);
        vec4 mv = viewMatrix * vec4(iPos, 1.0);
        float d = max(0.1, -mv.z);
        vec2 av = (mat3(viewMatrix) * iC.xyz).xy;
        float al = length(av);
        // Seen end on, the parcel stays upright and round.
        vec2 ad = av / max(al, 1e-3);
        vec2 ax = normalize(mix(vec2(0.0, 1.0), ad, smoothstep(0.15, 0.5, al) * smoothstep(-0.6, 0.0, ad.y)) + vec2(0.0, 1e-4));
        float len = 1.0 + (iB.w - 1.0) * smoothstep(0.1, 0.7, al);
        vec2 side = vec2(ax.y, -ax.x);
        vec2 off = side * position.x * size + ax * position.y * size * len;
        mv.xy += off;
        vQ = position.xy * 2.0;
        // Clamped at the corners as the plain puffs are, which enlarges a turned sprite.
        vec2 tr = vec2(c * position.x + s * position.y, -s * position.x + c * position.y);
        vR = mix(clamp(tr, -0.48, 0.48), tr * 0.85, iC.w);
        vec3 sv = mat3(viewMatrix) * sunDir;
        vec2 sl = vec2(dot(sv.xy, side), dot(sv.xy, ax));
        vSun = vec3(c * sl.x + s * sl.y, -s * sl.x + c * sl.y, sv.z);
        float cell = iA.z, o2 = mod(iA.z + 1.0, 4.0);
        vT = vec4(mod(cell, 2.0), floor(cell / 2.0), mod(o2, 2.0), floor(o2 / 2.0));
        vC = vec4(sl, iC.w, 0.0);
        vD = iD; vE = iE; vS = vec2(0.0); vUv = vec2(0.0);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float up = dot(off, camUp.xy);
        vUp = up / max(size, 0.01);
        vH = (iPos.y + up - iB.x) / max(0.4, size * 0.3);
        vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 6.0);
        vK = vec4(iA.w, iB.y, iB.z, 1.0 - exp(-fogDen * fogDen * d * d));
        vCol.a *= smoothstep(0.4 + size * 0.15, 2.0 + size * 0.6, d);
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -8.5) {
        float r = length(vQ), k = vC.z, fray = vD.y;
        vec4 cells = floor(vT + 0.5);
        vec2 uv = (clamp(vR, -0.48, 0.48) + 0.5 + cells.xy) * 0.5;
        vec2 gx = dFdx(vR) * 0.5, gy = dFdy(vR) * 0.5;
        if (r >= 1.0) discard;
        float rim = 1.0 - smoothstep(0.8, 1.0, r);
        vec4 t = textureGrad(map, uv, gx, gy);
        float den = t.a * rim;
        float broad = 0.5, fine = t.b;
        if (k > 0.0 || fray > 0.0) {
          // A broad swell shared along the column and a second, finer grain.
          broad = textureGrad(map, (clamp(vE.xy + vQ * vec2(0.13, 0.16), 0.2, 0.8) + cells.zw) * 0.5, gx * 0.3 + vec2(0.004, 0.0), gy * 0.3 + vec2(0.0, 0.004)).b;
          vec2 u2 = clamp(vec2(vR.y, -vR.x) * 0.62 + 0.5, 0.1, 0.9);
          fine = textureGrad(map, (u2 + cells.zw) * 0.5, gx * 0.62, gy * 0.62).b;
          float sd = vD.z * 6.2832, an = atan(vQ.y, vQ.x + 1e-5);
          float lobe = sin(an * 2.0 + sd) * 0.5 + sin(an * 3.0 - sd * 1.7) * 0.35 + sin(an * 5.0 + sd * 2.3) * 0.15;
          // Fuller inside, so the outline is cut by the swell and not by the sprite's circle.
          vec4 inner = textureGrad(map, (clamp(vR * 0.9, -0.48, 0.48) + 0.5 + cells.xy) * 0.5, gx * 0.9, gy * 0.9);
          float edge = r + lobe * 0.13 + (0.5 - broad) * 0.7 + (0.5 - fine) * 0.35 + (0.5 - t.b) * 0.2;
          // Along the flow the ends melt into the neighbours.
          float ends = abs(vQ.y);
          float body = 1.0 - smoothstep(0.56, 0.9, edge);
          body *= 1.0 - smoothstep(0.72, 1.0, r);
          body = max(body, (1.0 - smoothstep(0.35, 0.95, abs(vQ.x) * 1.4 + ends * 0.75)) * 0.9 * (1.0 - smoothstep(0.8, 1.0, r)));
          den = mix(den, max(inner.a, 0.7) * body, k);
          t.b = mix(t.b, clamp((mix(t.b, fine, 0.4) - 0.5) * 1.25 + 0.5, 0.0, 1.0), k);
        }
        float wear = vK.x * (0.75 - t.b * 0.5);
        float a = clamp((den - wear) / max(0.35, 1.0 - wear), 0.0, 1.0);
        if (fray > 0.0) {
          // The top is eaten through along its thinner folds.
          float f = clamp((mix(broad, t.b, 0.55) - 0.5) * 1.8 + 0.5, 0.0, 1.0);
          float cut = fray * 0.95;
          a *= mix(1.0, smoothstep(cut - 0.35, cut + 0.3, f * 0.8 + den * 0.35), min(1.0, fray * 2.5));
        }
        a = mix(a, a * (0.55 + t.b * 0.9), 0.5) * vCol.a * smoothstep(0.0, 1.0, vH);
        if (a < 0.004) discard;
        vec2 n2 = t.rg * 2.0 - 1.0;
        // Joined, each parcel gives up its own roundness for the light across the column.
        vec2 n3 = n2 - vR * 1.5 * 0.6 * k;
        vec3 n = normalize(vec3(n3, sqrt(max(0.05, 1.0 - dot(n3, n3)))));
        float diff = clamp(dot(n, vSun) * 0.65 + 0.4, 0.0, 1.0);
        diff = clamp(diff + k * (vQ.x * vC.x * 0.22 + (broad - 0.5) * 0.3 - 0.06), 0.0, 1.0);
        float body2 = 0.82 + t.b * 0.36;
        vec3 light = ambCol * (0.85 + vUp * 0.5 * (1.0 - 0.7 * k)) + sunCol * diff;
        light += sunCol * vAhead * (1.3 - den * 0.9) * vK.z;
        vec3 col = vCol.rgb * light * body2 * (1.0 - 0.06 * k);
        if (vK.y > 0.0) {
          float h = clamp(vK.y * (0.25 + t.b * 1.1 + den * 0.25) - (1.0 - den) * 0.5, 0.0, 2.0);
          vec3 fire = vec3(1.0, 0.12, 0.01) * smoothstep(0.2, 0.7, h) * 1.5
                    + vec3(1.0, 0.4, 0.06) * smoothstep(0.6, 1.3, h) * 2.0
                    + vec3(1.0, 0.75, 0.4) * smoothstep(1.4, 2.2, h) * 1.0;
          col = col * (1.0 - smoothstep(0.1, 0.8, h) * 0.7) + fire;
        } else if (vK.y < 0.0) {
          float under = clamp(0.45 - vQ.y * 0.75 + (t.b - 0.5) * 1.6, 0.0, 1.3);
          col += vec3(1.0, 0.25, 0.035) * -vK.y * under * under * (0.4 + den * 0.6);
        }
        gl_FragColor = vec4(mix(col, fogCol, vK.w), min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.gr; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iA[j] = p.size; A.iA[j + 1] = p.rot; A.iA[j + 2] = p.tex; A.iA[j + 3] = p.wear;
    A.iB[j] = p.g; A.iB[j + 1] = p.hot; A.iB[j + 2] = 1; A.iB[j + 3] = p.len;
    A.iC[j] = p.ax; A.iC[j + 1] = p.ay; A.iC[j + 2] = p.az; A.iC[j + 3] = p.join;
    A.iD[j] = -9; A.iD[j + 1] = p.fray; A.iD[j + 2] = p.seed; A.iD[j + 3] = 0;
    A.iE[j] = p.ox; A.iE[j + 1] = p.oy; A.iE[j + 2] = 0; A.iE[j + 3] = 0;
  }

  /** Puffs a second the plain column lets go (js/fp/view.js updateRemains, fx.burn). */
  function plainRate(k, far, ws, budget) {
    const every = mix(0.16 + (1 - k) * 0.2, 0.4, smooth(100, 140, far)) / (1 + Math.min(0.6, ws / 20));
    return Math.min(1, budget * 1.2 + 0.1) / (every + 0.01);
  }

  let last = null;

  /** host: { wind, budget, out, clock? } where `out` is the list of cards drawn among the smoke. */
  function create(host) {
    const W = host.wind, cols = new Map();
    let count = 0, clock = 0;

    /** One call of fx.burn for wreck `r`. `fire` is its D.FPWreckFire fire, if any. */
    function feed(r, x, y, z, k, g, far, fire) {
      let C = cols.get(r);
      if (!C) {
        C = { r, nodes: [], acc: 1, fed: 0, k, g, far, fire: null, x, y, z, ph: rand() * 100, t: 0, id: 0, share: -1, gone: 0 };
        cols.set(r, C);
      }
      C.k = k; C.g = g; C.far = far; C.fire = fire || null; C.x = x; C.y = y; C.z = z; C.fed = 0;
      return true;
    }

    function source(C) {
      const F = C.fire;
      if (F && F.vents) return F.vents[rand() < 0.7 ? 0 : 1].at;
      const s = C.r.spots;
      return s && s.length > 1 ? s[rand() < 0.65 ? 0 : 1] : C;
    }

    function emit(C, every) {
      const k = C.k, at = source(C), fire = !!C.fire;
      // Black smoke eases into grey as the fire dies down, so no head is cut loose.
      const big = smooth(0.44, 0.56, k);
      const far = smooth(T.near, T.far, C.far);
      const join = Math.max(far, 1 - smooth(0.55, 0.95, C.share));
      const t = C.t * 0.7, ph = C.ph;
      const j = mix(1, T.jit, join), co = join;
      const jit = 0.5 * k + 0.2;
      const ref = mix(4.25, 8.5, big);
      const c0 = [0, 1, 2].map((i) => mix(ASH[i], SOOT[i], big)), c1 = [0, 1, 2].map((i) => mix(GREY[i], SOOT2[i], big));
      const share = Math.max(T.floor, Math.pow(Math.min(1, C.share), T.keep));
      const q = {
        fuel: true, column: true, id: C.id++,
        x: at.x + rnd(jit), y: at.y + (fire ? 1.15 : 0.9) * big, z: at.z + rnd(jit),
        vx: rnd(1.1) * j + wander(t, ph) * T.sway * co + Math.sin(clock * 0.7) * 0.6 * mix(1, 0.5, join),
        vz: rnd(1.1) * j + wander(t, ph + 40) * T.sway * co + Math.cos(clock * 0.5) * 0.6 * mix(1, 0.5, join),
        vy: (3.25 + rnd(0.75) * j * mix(1, 0.8, join) + wander(t, ph + 80) * 0.4 * co) * (0.7 + k * 0.6),
        rise: 0.6 + 0.9 * k, age: 0, ref, life: ref * (T.life / 8.5) * (1 + wander(t, ph + 9) * 0.04),
        s0: 0.9 + k * 0.9, s1: (4 + k * 13) * (1.025 + rnd(0.225) * j + wander(t * 1.6, ph + 20) * 0.3 * co),
        a0: 0.36 + 0.3 * k, every, ease: C.r.ease >= 0.5 ? 1 : 0, sparse: 1 - smooth(0.55, 0.95, C.share), mass: share * every * (1 / (0.16 + (1 - k) * 0.2 + 0.01)),
        c0, c1, fin: mix(0.35, 0.45, big), heat: fire ? 0 : 0.75 * big, F: fire && big > 0.5 ? C.fire : null,
        g: C.g, rot: rand() * TAU, spin: rnd(0.3), tex: Math.floor(rand() * 4), seed: rand(), born: C.t,
        r: 0, gr: 0, b: 0, a: 0, size: 1, wear: 0, hot: 0, len: 1, ax: 0, ay: 1, az: 0, join: 0, fray: 0, ox: 0.5, oy: 0.5, key: 0,
      };
      C.nodes.push(q);
      count++;
      return q;
    }

    function move(q, dt) {
      q.age += dt;
      const drag = Math.exp(-0.3 * dt);
      q.vx *= drag; q.vy = q.vy * drag + q.rise * dt; q.vz *= drag;
      const up = clamp01((q.y - q.g) / 12);
      const blow = 0.45 * (0.25 + 0.75 * Math.min(1, q.age / 1.2)) * (0.6 + up * 0.7);
      q.x += (q.vx + W.x * blow) * dt; q.y += q.vy * dt; q.z += (q.vz + W.z * blow) * dt;
      q.rot += q.spin * dt;
    }

    function draw(C, cam, out) {
      const N = C.nodes, m = N.length;
      const far = smooth(T.near, T.far, C.far);
      for (let i = 0; i < m; i++) {
        const q = N[i];
        const t = Math.min(1, q.age / q.ref), u = q.age / q.life;
        // Higher up every other parcel melts into its neighbours.
        const odd = q.id & 1, thin = Math.max(smooth(T.thin, T.thin + 0.2, t) * q.sparse, q.ease ? smooth(0.12, 0.32, t) : 0);
        const keep = odd ? 1 - thin : 1;
        if (keep <= 0) continue;
        const join = Math.max(far, q.sparse);
        // The way the smoke runs here, taken over several parcels so it holds steady.
        const blow = 0.45 * (0.25 + 0.75 * Math.min(1, q.age / 1.2)) * (0.6 + clamp01((q.y - q.g) / 12) * 0.7);
        let tx = q.vx + W.x * blow, ty = q.vy + 0.3, tz = q.vz + W.z * blow;
        const l = Math.hypot(tx, ty, tz) || 1;
        const gap = l * q.every * (1 + thin);
        q.ax = tx / l; q.ay = ty / l; q.az = tz / l;
        // Smoke cut loose from a wreck that has gone thins from its lower end as well.
        const loose = C.gone > 0 ? smooth(0, 3, C.gone) * (1 - smooth(0, 1.5, q.age - N[m - 1].age)) * join : 0;
        // The head of a young column is worn a little, so it does not sit there as a ball.
        const head = join * (1 - smooth(0, 1.2, N[0].age - q.age)) * smooth(0.5, 2.5, q.age);
        const fray = Math.max(smooth(T.fade, 1, u), loose * 0.6, head * 0.4);
        const grow = Math.pow(Math.min(1.15, q.age / q.ref), 0.6);
        const size = (q.s0 + (q.s1 - q.s0) * grow) * 1.15;
        const len = Math.min(T.most, Math.max(mix(1, T.stretch + loose * 0.3, join), (gap * T.reach) / size));
        q.size = size * mix(1, T.wide * mix(0.94, 1.04, smooth(0, 0.5, t)), join);
        q.len = len;
        q.join = join;
        q.fray = fray * mix(0.5, 1, join);
        q.wear = t * 0.6;
        q.r = mix(q.c0[0], q.c1[0], t); q.gr = mix(q.c0[1], q.c1[1], t); q.b = mix(q.c0[2], q.c1[2], t);
        const plain = (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5);
        const tail = (1 - t * t * 0.55) * (1 - smooth(T.fade + 0.1, 1, u)) * (1 - loose * 0.5);
        const fade = mix(plain, tail, Math.max(join, 0.75));
        const base = q.a0 * Math.min(1, q.age / q.fin) * fade;
        const mass = q.mass * (odd ? keep : 1 + thin * 1.3) * mix(T.gain, T.gainFar * mix(1.35, 0.85, smooth(0.05, 0.6, t)), join) / Math.pow(len, 0.8);
        // Share out optical depth, so many thin parcels cover what few thick ones did.
        q.a = mass >= 1 ? Math.min(1, base * mass) : 1 - Math.pow(1 - Math.min(0.98, base), mass);
        if (q.ease && !odd && thin > 0 && mass >= 1) q.a = mix(Math.min(1, base * mass / (1 + thin * 1.3)), Math.max(base, 1 - Math.pow(1 - Math.min(0.98, base), mass)), thin);
        if (q.F) {
          const F = q.F, kk = clamp01(1 - (q.y - F.vents[0].at.y - 0.5) / 5.5);
          q.hot = -0.07 * kk * kk * Math.min(1.6, F.light) * F.on;
        } else q.hot = q.heat ? q.heat * Math.max(0, 1 - q.age / 0.9) ** 1.5 : 0;
        const sw = q.born * 0.5 + C.ph + q.age * 0.06;
        q.ox = 0.5 + 0.14 * Math.sin(sw); q.oy = 0.5 + 0.14 * Math.cos(sw * 0.73);
        q.key = (q.x - cam.x) ** 2 + (q.y - cam.y) ** 2 + (q.z - cam.z) ** 2;
        if (q.a > 0.004) out.push(q);
      }
    }

    function update(dt, cam) {
      if (!cols.size) return;
      clock = host.clock ? host.clock() : clock + dt;
      const ws = Math.hypot(W.x, W.z), budget = host.budget();
      let live = 0;
      for (const C of cols.values()) if (C.fed < 1.0 && !C.r.out) live++;
      const crowd = Math.min(1.6, Math.max(1, live / 7, count / 400));
      for (const [r, C] of cols) {
        const o = r.v && r.v.obj ? r.v.obj.position : C;
        C.far = Math.hypot(o.x - cam.x, o.z - cam.z);
        if (dt > 0) {
          C.t += dt; C.fed += dt;
          C.gone = C.fed >= 1.0 || r.out ? C.gone + dt : Math.max(0, C.gone - dt);
          const full = 1 / (0.16 + (1 - C.k) * 0.2 + 0.01);
          const want = plainRate(C.k, C.far, ws, budget) / full;
          C.share = C.share < 0 ? want : C.share + (want - C.share) * Math.min(1, dt * 1.5);
          const N = C.nodes;
          let n = 0;
          for (let i = 0; i < N.length; i++) {
            const q = N[i];
            if (q.age + dt >= q.life) { count--; continue; }
            move(q, dt); N[n++] = q;
          }
          N.length = n;
          if (C.fed < 1.0 && !r.out && count < MOST) {
            const every = mix(T.every, T.everyFar, smooth(60, 200, C.far)) * (1 + (1 - C.k) * 0.8) * crowd / (1 + Math.min(0.6, ws / 20));
            C.acc += dt / every;
            let e = Math.min(3, Math.floor(C.acc));
            C.acc = Math.min(1, C.acc - e);
            while (e-- > 0) { move(emit(C, every), e * every); }
          }
        }
        if (!C.nodes.length && (C.fed >= 1.0 || r.out)) { cols.delete(r); continue; }
        if (!api.plain) draw(C, cam, host.out);
      }
    }

    const sys = {
      feed, update, cols,
      get busy() { return cols.size > 0; },
      get count() { return count; },
      clear() { cols.clear(); count = 0; },
    };
    last = sys;
    return sys;
  }

  const api = (D.FPColumn = { VERT, FRAG, put, create, plainRate, T, MOST, off: false, plain: false,
    stats: () => (last ? { columns: last.cols.size, parcels: last.count } : null),
    sys: () => last, reseed: (n) => { dice = n || 4243; } });
})(typeof window !== 'undefined' ? window : globalThis);
