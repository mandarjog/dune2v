/* global Dune2 */
/**
 * Smoke and fire from damaged tanks still fighting, seen from the tank.
 * Each opening trails one connected plume: a chain of parcels laid down along the
 * path the opening has travelled. Each is drawn as an irregular billow of simulated
 * smoke (assets/fp/plume_smoke.jpg), drawn out along the path to meet the next and
 * lit as part of one body. The plume leaves the deck narrow and dense, widens, rolls
 * and tears apart downwind, and streams unbroken behind a moving hull. Near
 * destruction tongues of flame (assets/fp/plume_fire.jpg) lick out of the deck and
 * the deepest breach and light the smoke above them.
 * js/fp/wounds.js feeds it; js/fp/effects.js draws it among its smoke and keeps
 * the older puffs for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 4139;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);
  /** Smooth wander in -1..1. */
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]];
  const MOST = 700; // parcels of all plumes together
  const SHARE = 6; // plumes that smoke at full rate together
  const MOST0 = MOST, SHARE0 = SHARE;
  const FIRE_FROM = 0.68; // smokiness at which the inside catches

  const T = {
    life0: 3.0, life1: 5.6, w0: 0.25, w1: 0.6, r0: 1.25, r1: 5.8,
    tau0: 1.1, tau1: 5.5, up0: 1.9, up1: 3.8, blow: 0.6, every: 0.2,
    pale: 0.48, pale2: 0.6, dark: 0.024, dark2: 0.085, flame: 3.6, glow: 1.0,
  };

  const TUNE = T;

  // ---------- drawing, spliced into the smoke shaders ----------
  // A billow of the plume, iD.x = -4: iPos middle; iA axis xyz, half length; iB side xyz, half width;
  // iC cell, turn, mirror, tear; iCol colour, optical depth; iD.yzw age, firelight, pull;
  // iE offset of the billow across the plume xyz, height of the opening.
  // Flame, iD.x = -5: iPos root; iA width, height, frame, kind; iB lean x, lean z, mirror, pull;
  // iCol heat, cover, seed, fade; iC churn, veil.
  const VERT = `
      if (iD.x < -3.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vD = iD; vE = vec4(0.0); vS = vec2(0.0); vUv = vec2(0.0); vUp = 0.0; vH = 1.0; vAhead = 0.0;
        vSun = vec3(0.0); vT = vec4(0.0); vC = iC; vCol = iCol;
        if (iD.x < -4.5) {
          vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 right = normalize(vec3(camR.x, 0.0, camR.z) + 1e-5);
          vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), camU, smoothstep(0.4, 0.95, vd.y)));
          float y = position.y + 0.5;
          vec3 p = iPos + right * position.x * iA.x + up * (y - 0.08) * iA.y;
          p.xz += iB.xy * y * y * iA.y;
          vec4 fm = viewMatrix * vec4(p, 1.0);
          float fd = max(0.1, -fm.z);
          fm.xyz *= max(0.2, 1.0 - iB.w / fd);
          vR = vec2(position.x * iB.z + 0.5, y);
          vQ = position.xy * 2.0;
          vD = vec4(-5.0, iA.z, iA.w, 0.0);
          vCol.a *= smoothstep(0.8, 3.0, fd);
          vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * fd * fd));
          gl_Position = projectionMatrix * fm;
          return;
        }
        vec3 off = iA.xyz * position.y * 2.0 * iA.w + iB.xyz * position.x * 2.0 * iB.w;
        vec4 mv = viewMatrix * vec4(iPos + off, 1.0);
        float d = max(0.1, -mv.z);
        mv.xyz *= max(0.3, 1.0 - iD.w / d);
        vQ = position.xy * 2.0;
        float c = cos(iC.y), s = sin(iC.y);
        vR = vec2(c * position.x + s * position.y, -s * position.x + c * position.y) * vec2(iC.z, 1.0);
        vSun = vec3(dot(sunDir, iB.xyz), dot(sunDir, iA.xyz), dot(sunDir, vd));
        vT = vec4(iB.y, iA.y, dot(iE.xyz, sunDir), iE.y);
        vH = (iPos.y + off.y - iE.w) / max(0.3, iB.w * 0.35);
        vCol.a *= smoothstep(1.0 + iB.w * 0.3, 4.0 + iB.w * 1.2, dist);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const PARS = `
    uniform sampler2D plumeTex; uniform sampler2D plumeFire;
    vec3 billowAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 4.0), 3.0 - floor(f / 4.0));
      return textureGrad(plumeTex, (clamp(q + 0.5, 0.01, 0.99) + cell) / 4.0, dx, dy).rgb;
    }
    vec3 tongueAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 16.0), 3.0 - floor(f / 16.0));
      return textureGrad(plumeFire, (clamp(q, 0.01, 0.99) + cell) / vec2(16.0, 4.0), dx, dy).rgb;
    }`;

  const FRAG = `
      if (vD.x < -4.5) {
        float kind = floor(vD.z + 0.5), f = vD.y, seed = vCol.z;
        vec2 dx = dFdx(vR) / vec2(16.0, 4.0), dy = dFdy(vR) / vec2(16.0, 4.0);
        float y = vR.y, xr = (vR.x - 0.5) * 2.0;
        // Turbulence carried up through the flame bends and tears it.
        vec2 nuv = (vR - 0.5) * vec2(0.5, 0.6) + vec2(seed - 0.5, 0.0) * 0.2;
        vec2 nx = dFdx(nuv) / 8.0, ny = dFdy(nuv) / 8.0;
        vec3 n = mix(wispAt(nuv, vC.x, nx, ny), wispAt(nuv, vC.x + 1.0, nx, ny), fract(vC.x));
        n = vec3(n.r * 0.8 + 0.2, n.g, n.b * 0.8 + 0.25);
        // Drawn in at the foot, where the flame leaves its opening.
        float pinch = 1.0 + 1.0 * (1.0 - smoothstep(0.05, 0.4, y));
        vec2 fq = vec2(0.5 + (vR.x - 0.5) * pinch + (n.b - 0.5) * 0.14 * y, 0.06 + y * 0.94 + (n.r - 0.5) * 0.03);
        vec3 pickF = vec3(equal(vec3(kind), vec3(0.0, 1.0, 2.0)));
        vec3 s = mix(tongueAt(fq, f, dx, dy), tongueAt(fq, f + 1.0, dx, dy), fract(f));
        float t0 = dot(s, pickF);
        float broad = dot(tongueAt(fq, f, vec2(0.003, 0.0) + dx, vec2(0.0, 0.006) + dy), pickF);
        // The full body of the first flame is cut through by the sharper folds of another.
        float cutF = kind < 0.5 ? s.b : s.r;
        float t1 = (kind < 0.5 ? t0 * (0.7 + cutF * 0.8) : t0 * 1.25 + cutF * 0.3 * (1.0 - y)) * (1.0 + 0.35 * y);
        float fold = t0 - broad;
        float soot = smoothstep(0.55, 0.95, n.r * 0.7 + n.b * 0.5) * vC.y * smoothstep(0.6, 1.0, y);
        float root = smoothstep(0.04, 0.3, y - xr * xr * 0.7 + (n.r - 0.5) * 0.3);
        float temp = (t1 * 0.72 + fold * 1.3 + broad * 0.3 + (n.g - 0.5) * 0.2) * vCol.x;
        temp *= mix(1.0, 0.62, smoothstep(0.3, 1.0, y));
        temp *= (1.0 - soot * 0.45) * mix(0.6, 1.0, root);
        float a = smoothstep(0.07, 0.45, t1) * root * (1.0 - clamp(soot, 0.0, 0.8)) * vCol.a * (1.0 - vK.w);
        if (a < 0.004) discard;
        gl_FragColor = vec4(fuelLight(temp), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * a, min(1.0, a * vCol.y));
        return;
      }
      if (vD.x < -3.5) {
        float tear = vC.w, cell = floor(vC.x + 0.5);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        vec3 n = billowAt(vR, cell, gx, gy);
        float den = mix(n.r, n.b, tear);
        den = den * (0.55 + 0.75 * den);
        float a = (1.0 - exp(-den * vCol.a)) * smoothstep(-0.6, 0.6, vH);
        if (a < 0.004) discard;
        float rel = (n.g - 0.5) * 1.5;
        // Lit as one body: the sunward side of the plume is brighter than its lee.
        float across = dot(vQ, vSun.xy);
        float lit = clamp(0.52 + across * 0.4 + vT.z * 0.45 + vSun.z * 0.15 + rel * 0.8, 0.05, 1.4);
        float upness = dot(vQ, vT.xy);
        vec3 sky = ambCol * max(0.4, 0.82 + upness * 0.28 + vT.w * 0.2 + rel * 0.5);
        vec3 light = sky + sunCol * lit * 1.2 + sunCol * vAhead * (1.1 - min(den, 1.0) * 0.6) * 0.5;
        vec3 col = vCol.rgb * light;
        if (vD.z > 0.001) {
          // Fire below lights the folds that face it.
          float under = clamp(0.6 - upness * 0.7 - rel * 0.45, 0.0, 1.3);
          col += vec3(1.0, 0.3, 0.045) * vD.z * under * under * 0.32;
        }
        gl_FragColor = vec4(mix(col, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  const maps = {};
  let asked = false;
  function fetchMap(THREE, name, tries) {
    new THREE.TextureLoader().load('assets/fp/plume_' + name + '.jpg', (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      maps[name] = t;
    }, undefined, () => { if (tries < 5) setTimeout(() => fetchMap(THREE, name, tries + 1), 300 * (tries + 1)); });
  }
  /** Until both maps arrive the older puffs are drawn. */
  function load(THREE) {
    if (asked || typeof document === 'undefined') return;
    asked = true;
    fetchMap(THREE, 'smoke', 0);
    fetchMap(THREE, 'fire', 0);
  }

  /** How a plume of smokiness k looks. `size` scales it. */
  function look(k, size, T = TUNE) {
    const s = size || 1, h = Math.pow(clamp01(k), 1.8), soot = smooth(0.0, 0.8, k);
    return {
      life: mix(T.life0, T.life1, k) * (0.6 + 0.4 * s),
      w0: mix(T.w0, T.w1, k) * s,
      w1: mix(T.r0, T.r1, h) * s,
      tau: mix(T.tau0, T.tau1, Math.pow(clamp01(k), 1.6)),
      up: mix(T.up0, T.up1, k),
      c0: T.pale * Math.pow(T.dark / T.pale, Math.pow(soot, 0.8)),
      c1: T.pale2 * Math.pow(T.dark2 / T.pale2, Math.pow(soot, 0.9)),
      fire: smooth(FIRE_FROM, 0.95, k),
    };
  }

  function card() {
    return { plume: true, fuel: true, fire: false, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
      cell: 0, turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, churn: 0, pull: 0,
      w: 1, h: 1, f: 0, kind: 0, lx: 0, lz: 0, flip: 1, heat: 1, cover: 0.8, veil: 0.5, seed: 0 };
  }

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    if (p.fire) {
      A.iA[j] = p.w; A.iA[j + 1] = p.h; A.iA[j + 2] = p.f; A.iA[j + 3] = p.kind;
      A.iB[j] = p.lx; A.iB[j + 1] = p.lz; A.iB[j + 2] = p.flip; A.iB[j + 3] = p.pull;
      A.iCol[j] = p.heat; A.iCol[j + 1] = p.cover; A.iCol[j + 2] = p.seed; A.iCol[j + 3] = p.a;
      A.iC[j] = p.churn; A.iC[j + 1] = p.veil; A.iC[j + 2] = 0; A.iC[j + 3] = 0;
      A.iD[j] = -5; A.iD[j + 1] = 0; A.iD[j + 2] = 0; A.iD[j + 3] = 0;
      A.iE[j] = 0; A.iE[j + 1] = 0; A.iE[j + 2] = 0; A.iE[j + 3] = 0;
      return;
    }
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.sx; A.iB[j + 1] = p.sy; A.iB[j + 2] = p.sz; A.iB[j + 3] = p.W;
    A.iC[j] = p.cell; A.iC[j + 1] = p.turn; A.iC[j + 2] = p.flip; A.iC[j + 3] = p.tear;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -4; A.iD[j + 1] = p.age; A.iD[j + 2] = p.glow; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ox; A.iE[j + 1] = p.oy; A.iE[j + 2] = p.oz; A.iE[j + 3] = p.floor;
  }

  /** host: { wind, budget, out } where `out` is the list of cards drawn among the smoke. */
  function create(host) {
    // js/fp/airhurt.js retunes its own plumes for flight.
    const T = host.T || TUNE, MOST = host.most || MOST0, SHARE = host.share || SHARE0, reach = host.reach || 1;
    const tanks = new Map();
    const plumes = [];
    const W = host.wind;
    let clock = 0, cards = 0, cam = { x: 0, y: 0, z: 0 };

    function plume(at, n, size, kind) {
      const P = { at, n, size, kind, nodes: [], k: 0, now: 0, fire: 0, on: true, x: 0, y: 0, z: 0, nx: 0, nz: 0, vx: 0, vz: 0,
        placed: false, acc: 0, ph: rand() * 100, tongues: [], L: look(0, size), g: 0, tank: null };
      plumes.push(P);
      return P;
    }

    function place(P, obj) {
      const r = obj.rotation.y, c = Math.cos(r), s = Math.sin(r), o = obj.position, p = P.at;
      const x = o.x + p[0] * c + p[2] * s, y = o.y + p[1], z = o.z - p[0] * s + p[2] * c;
      P.nx = P.n[0] * c + P.n[1] * s; P.nz = -P.n[0] * s + P.n[1] * c;
      P.tx = x; P.ty = y; P.tz = z;
      P.g = o.y;
      if (!P.placed) { P.x = x; P.y = y; P.z = z; P.placed = true; }
    }

    /** Keep a damaged tank's smoke going. Wd is its record in js/fp/wounds.js. */
    function feed(Wd, v, k) {
      const obj = Wd.obj;
      let K = tanks.get(Wd);
      if (!K) {
        const U = obj.userData || {}, info = v.info || U;
        const plan = !Wd.at && D.FPWreckFire && D.FPWW1 ? D.FPWreckFire.plan(obj) : null;
        const at = Wd.at || (plan && plan.vents[0] ? plan.vents[0].at : [0, (info.height || 3) * 0.75, (info.len || 6) * 0.2]);
        const sc = Wd.sc || Math.max(0.7, Math.min(1.2, 0.55 + (info.len || U.len || 6) * 0.065));
        K = { W: Wd, obj, sc, main: plume([at[0], at[1], at[2]], [0, 0], sc, 'deck'), side: null, hole: null, fed: 0 };
        K.main.tank = K;
        tanks.set(Wd, K);
      }
      K.fed = 0;
      K.main.k = k;
      K.main.on = k > 0;
      place(K.main, obj);
      // A lesser plume from a struck track, or from the deepest breach once the inside burns.
      const R = Wd.R;
      let w = R.gear[R.gear.length - 1] || null, k2 = R.gear.length > 1 ? 0.4 : 0.25, burn = false;
      if (!w && (k > 0.72 || (K.side && K.side.kind === 'breach' && k > 0.65))) {
        for (const q of R.hull) if (!q.h && (!w || q.deep > w.deep)) w = q;
        k2 = k * 0.8; burn = true;
      }
      if (w && K.hole !== w) {
        if (K.side) K.side.on = false;
        const d = SIDES[w.s];
        K.hole = w;
        K.side = plume([w.p[0] + d[0] * 0.15, w.p[1], w.p[2] + d[1] * 0.15], d, K.sc * (burn ? 0.36 : 0.38), burn ? 'breach' : 'gear');
        K.side.tank = K;
      }
      if (K.side) {
        K.side.on = !!w;
        K.side.k = k2;
        K.side.burn = burn ? k : 0;
        place(K.side, obj);
      }
      return true;
    }

    function emit(P, x, y, z) {
      const L = P.L, t = clock * 0.9;
      // Neighbouring parcels leave together, so the plume sways as one body.
      const sw = 0.3 + 0.4 * P.now;
      const push = P.kind === 'deck' ? 0 : 1.6;
      const gust = 0.85 + 0.3 * surge(clock * 1.2, P.ph);
      const c = card();
      c.cell = Math.floor(rand() * 16); c.flip = rand() < 0.5 ? -1 : 1;
      const a = rand() * TAU, o = rr(0.2, 1);
      const n = { x, y, z, vx: wander(t, P.ph) * sw + P.nx * push + P.vx * 0.35, vy: L.up * gust * (P.kind === 'deck' ? 1 : 0.8), vz: wander(t, P.ph + 40) * sw + P.nz * push + P.vz * 0.35,
        age: 0, life: L.life * rr(0.92, 1.08), w0: L.w0, w1: L.w1 * (0.78 + 0.44 * surge(clock * 1.8, P.ph + 3)) * rr(0.9, 1.1),
        tau: L.tau * (0.78 + 0.44 * surge(clock * 2.1, P.ph + 5)), up: L.up * gust, c0: L.c0, c1: L.c1, ph: clock, g: P.g, y0: P.y,
        w: L.w0, a: 0, glow: 0, c, ox: Math.cos(a) * o, oy: rnd(0.6), oz: Math.sin(a) * o,
        turn: rnd(0.5), spin: rnd(0.35), id: (P.n0 = (P.n0 || 0) + 1), melt: P.melt };
      P.nodes.push(n);
      cards++;
      return n;
    }

    function tongue(i, side) {
      const c = card();
      c.fire = true; c.kind = i; c.flip = rand() < 0.5 ? -1 : 1; c.f = rand() * 64; c.seed = rand();
      c.fps = rr(22, 30); c.ph = rand() * 50; c.s = [1, 0.8, 1.05][i];
      const a = i * 2.4 + rand();
      c.ox = i ? Math.cos(a) * 0.5 : 0; c.oz = i ? Math.sin(a) * 0.7 : 0;
      if (side) { c.ox = i ? 0.25 : 0; c.oz = 0; }
      c.wide = c.kind ? rr(0.7, 0.82) : rr(0.55, 0.62); c.bias = rr(0.8, 2.2); c.churn = rand() * 64;
      return c;
    }

    function burn(P, dt, far, share, out) {
      const side = P.kind !== 'deck', fl = P.fire;
      if (fl < 0.02 || far > 150) return;
      const facing = side ? smooth(-0.45, 0.05, (P.nx * (cam.x - P.x) + P.nz * (cam.z - P.z)) / Math.max(1, Math.hypot(cam.x - P.x, cam.z - P.z))) : 1;
      if (facing <= 0) return;
      const size = T.flame * P.tank.sc * (side ? 0.5 : 1) * (0.45 + 0.55 * fl);
      const n = side ? 2 : 3, third = smooth(90, 70, far) * smooth(0.4, 0.6, share);
      while (P.tongues.length < 3) P.tongues.push(tongue(P.tongues.length, side));
      // Flames lean with the wind and stream back from a moving hull.
      let lx = W.x * 0.05 - P.vx * 0.09 + P.nx * 0.3, lz = W.z * 0.05 - P.vz * 0.09 + P.nz * 0.3;
      const ll = Math.hypot(lx, lz);
      if (ll > 0.7) { lx *= 0.7 / ll; lz *= 0.7 / ll; }
      const whole = 0.85 + 0.3 * surge(clock * 0.9, P.ph);
      const fade = clamp01(fl * 3) * facing * smooth(150, 120, far);
      for (let i = 0; i < n; i++) {
        const c = P.tongues[i], show = i === 2 ? third : 1;
        if (show <= 0.01) continue;
        c.f = (c.f + dt * c.fps) % 64;
        c.churn = (c.churn + dt * 12) % 64;
        const h = size * c.s * (0.8 + 0.4 * surge(clock * 1.8, c.ph)) * whole;
        if (side) { c.x = P.x + P.nx * 0.15 - P.nz * c.ox; c.z = P.z + P.nz * 0.15 + P.nx * c.ox; c.y = P.y - 0.25; }
        else { c.x = P.x + c.ox * P.tank.sc; c.z = P.z + c.oz * P.tank.sc; c.y = P.y - 0.2; }
        c.h = h; c.w = h * c.wide;
        c.lx = lx + c.ox * 0.15; c.lz = lz + c.oz * 0.15;
        c.a = fade * show; c.heat = (c.kind ? 1.04 : 0.94) + 0.08 * fl; c.cover = 0.8; c.veil = 0.55;
        c.pull = side ? 0.5 : 0.9;
        const d = Math.max(0, Math.hypot(c.x - cam.x, c.y + h * 0.3 - cam.y, c.z - cam.z) - 1.0 - c.bias);
        c.key = d * d;
        out.push(c);
      }
    }

    /** Draw the plume as billows laid close along its path, each drawn out to meet the next. */
    function draw(P, on, out) {
      const N = P.nodes, m = N.length;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.age / q.life;
        // As billows swell, every other one melts into its neighbours.
        const odd = q.id & 1, thin = q.melt * smooth(0.3, 0.5, t);
        const keep = odd ? 1 - thin : 1;
        if (keep <= 0) continue;
        const o = N[Math.max(0, i - 2)], y = i < m - 1 ? N[Math.min(m - 1, i + 2)] : null;
        const yx = y ? y.x : on ? P.x : q.x, yy = y ? y.y : on ? P.y : q.y, yz = y ? y.z : on ? P.z : q.z;
        let tx = o.x - yx, ty = o.y - yy, tz = o.z - yz;
        const len = Math.hypot(tx, ty, tz), segs = Math.min(2, i) + (y ? Math.min(2, m - 1 - i) : on ? 1 : 0);
        if (len < 1e-4) { tx = 0; ty = 1; tz = 0; } else { tx /= len; ty /= len; tz /= len; }
        const gap = (segs ? len / segs : q.w * 0.5) * (2 / (2 - thin));
        let vx = cam.x - q.x, vy = cam.y - q.y, vz = cam.z - q.z;
        const dist = Math.hypot(vx, vy, vz) || 1;
        vx /= dist; vy /= dist; vz /= dist;
        let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
        const f = Math.hypot(sx, sy, sz);
        // Seen end on, the card turns upright instead of spinning.
        const up = 1 - smooth(0.1, 0.4, f);
        if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
        if (up > 0) {
          let rx = vz, rz = -vx; const rl = Math.hypot(rx, rz);
          if (rl > 1e-3) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
          if (rx * sx + rz * sz < 0) { rx = -rx; rz = -rz; }
          sx = mix(sx, rx, up); sy = mix(sy, 0, up); sz = mix(sz, rz, up);
          const dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
          const sl = Math.hypot(sx, sy, sz);
          if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = 0; sz = rz; }
        }
        let ax = vy * sz - vz * sy, ay = vz * sx - vx * sz, az = vx * sy - vy * sx;
        const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
        const c = q.c;
        // The body of a billow fills a little over half its card.
        const half = q.w * 1.7, sp = gap * f;
        const L = Math.min(half * 2.0, Math.max(half * 1.05, sp * 1.9));
        const spread = q.w * 0.5 * smooth(0.05, 0.6, t);
        const lead = L * 0.3 * (1 - smooth(0, 0.3, t));
        c.x = q.x + q.ox * spread + tx * lead; c.y = q.y + q.oy * spread + ty * lead; c.z = q.z + q.oz * spread + tz * lead;
        c.floor = q.y0 - 0.1 - 6 * smooth(0.2, 0.6, t);
        c.ax = ax; c.ay = ay; c.az = az; c.L = L; c.sx = sx; c.sy = sy; c.sz = sz; c.W = half;
        c.turn = q.turn + q.spin * q.age;
        c.ox = q.ox; c.oy = q.oy; c.oz = q.oz;
        const col = mix(q.c0, q.c1, Math.pow(t, 0.8));
        c.r = col; c.g = col * 0.95; c.b = col * 0.9;
        // Each billow carries its share of the depth of the plume.
        const eff = Math.max(sp, gap * 0.35);
        c.a = Math.min(5, (q.a * eff) / (0.75 * L)) * keep;
        c.age = t; c.glow = q.glow;
        c.tear = clamp01(smooth(0.3, 0.95, t) * 0.95 + (1 - clamp01(q.tau / 4.5)) * 0.5 + (P.kind === 'deck' ? 0 : 0.3));
        c.pull = Math.min(1.0, q.w * 0.5) * (1 - t) + 0.15;
        c.key = dist * dist;
        if (c.a > 0.003) out.push(c);
      }
    }

    function update(dt, eye) {
      cam = eye;
      clock += dt;
      const out = host.out;
      let live = 0;
      for (const [Wd, K] of tanks) {
        K.fed += dt;
        if (K.fed > 0.3 || K.obj.wounds !== Wd) {
          K.main.on = false; if (K.side) K.side.on = false;
          tanks.delete(Wd);
          continue;
        }
        if (K.main.on || (K.side && K.side.on)) live++;
      }
      const room = clamp01(1 - cards / MOST);
      // Many smoking tanks share one budget, as the older puffs did.
      const many = Math.min(1, SHARE / Math.max(1, live));
      const share = Math.max(0.25, many) * (0.5 + 0.5 * host.budget());
      const crowd = 0.72 + 0.28 * share, thinAll = Math.max(0.45, Math.pow(many, 0.6)) * (0.7 + 0.3 * host.budget());

      for (let pi = plumes.length - 1; pi >= 0; pi--) {
        const P = plumes[pi];
        const far = Math.hypot(P.x - cam.x, P.z - cam.z) / reach;
        const side = P.kind !== 'deck';
        const on = P.on && (!side || (far < 90 && live <= SHARE + 2));
        if (dt > 0) {
          let mx = P.tx - P.x, my = P.ty - P.y, mz = P.tz - P.z;
          const moved = Math.hypot(mx, my, mz);
          if (moved > 12) { P.x = P.tx; P.y = P.ty; P.z = P.tz; P.vx = P.vz = 0; P.nodes.length = 0; mx = my = mz = 0; }
          const e = 1 - Math.exp(-dt * 6);
          P.vx += (mx / dt - P.vx) * e; P.vz += (mz / dt - P.vz) * e;
          const want = on ? P.k : 0;
          if (on && P.now <= 0) P.now = want;
          P.now += Math.max(-dt, Math.min(dt * 1.5, want - P.now)) * (on ? 1 : 0);
          const L = (P.L = look(P.now, P.size, T));
          L.life *= crowd; L.tau *= thinAll;
          // Smoke laid along a moving hull's path is spread thinner and clears sooner.
          const pace = clamp01(Math.hypot(P.vx, P.vz) / 6);
          L.life *= 1 - 0.18 * pace; L.tau *= 1 - 0.2 * pace; L.w1 *= 1 - 0.1 * pace;
          if (side) { L.life *= 0.36 - 0.12 * pace; L.tau *= 0.45; L.w0 *= 1.5; }
          const wantFire = on ? (side ? smooth(FIRE_FROM + 0.05, 1, P.burn || 0) : L.fire) : 0;
          P.fire += Math.max(-dt * 2, Math.min(dt * 1.5, wantFire - P.fire));
          if (on && room > 0) {
            // In a crowd parcels come a little slower, and those laid far apart all stay.
            const rate = Math.max(0.5, Math.sqrt(share));
            P.melt = smooth(0.7, 0.95, rate) * (far > 90 ? 0.5 : 1);
            const every = T.every * (side ? 1.4 : 1) / rate * (far > 90 ? 1.6 : 1) * (1 + (1 - room));
            P.acc += dt / every; P.since = (P.since || 0) + dt;
            const last = P.nodes[P.nodes.length - 1];
            const gap = last ? Math.hypot(P.tx - last.x, P.ty - last.y, P.tz - last.z) : 0;
            const most = Math.max(0.8, L.w0 * 2.6) / rate * (1 + (1 - room)) * (far > 90 ? 1.5 : 1);
            let n = Math.floor(P.acc);
            if (gap > most) n = Math.max(n, Math.min(3, Math.floor(gap / most)));
            if (!last) n = Math.max(n, 1);
            n = Math.min(n, 3);
            if (n > 0) {
              P.acc = Math.max(0, Math.min(1, P.acc - n));
              const since = Math.max(dt, P.since || every);
              P.since = 0;
              for (let i = 1; i <= n; i++) {
                const f = i / n, back = since * (1 - f);
                // Parcels laid between frames have already drifted on.
                const bx = last ? last.x : P.x, by = last ? last.y : P.y, bz = last ? last.z : P.z;
                const q = emit(P, mix(bx, P.tx, f), mix(by, P.ty, f), mix(bz, P.tz, f));
                q.age = Math.min(back, 0.3) * 0.5;
              }
            }
          }
          P.x = P.tx; P.y = P.ty; P.z = P.tz;
        }
        burn(P, dt, far, share, out);

        const N = P.nodes;
        let m = 0;
        for (let i = 0; i < N.length; i++) {
          const q = N[i];
          q.age += dt;
          if (q.age >= q.life) continue;
          N[m++] = q;
          const t = q.age / q.life;
          const dr = Math.exp(-1.6 * dt);
          q.vx *= dr; q.vz *= dr;
          // Buoyancy fades as the smoke cools and the wind takes it.
          const lift = q.up * (1.15 - 0.6 * t);
          q.vy += (lift - q.vy) * (1 - Math.exp(-2 * dt));
          const catchW = T.blow * (0.25 + 0.75 * smooth(0, 1.6, q.age)) * (0.8 + 0.5 * clamp01((q.y - q.g) / 12));
          const roll = (0.1 + 0.7 * t) * (0.5 + q.w1 * 0.15);
          const ph = q.ph * 1.1 + q.age * 0.6 + P.ph;
          q.x += (q.vx + W.x * catchW + Math.sin(ph) * roll) * dt;
          q.y += (q.vy + Math.sin(ph * 1.3 + 1) * roll * 0.4) * dt;
          q.z += (q.vz + W.z * catchW + Math.cos(ph * 0.9 + 2) * roll) * dt;
          q.w = q.w0 + (q.w1 - q.w0) * Math.pow(t, 0.65);
          // Smoke thins as it spreads.
          q.a = q.tau * (1 - 0.5 * t) * (1 - smooth(0.5, 1, t)) * smooth(0, 0.15, q.age + 0.03) * (1 - 0.75 * P.fire * (0.4 + 0.6 * smooth(70, 35, far)) * (1 - smooth(0.15, 0.8, q.age)));
          const up = Math.hypot(q.x - P.x, q.y - P.y, q.z - P.z);
          const reach = T.flame * P.tank.sc * (side ? 0.5 : 1.0);
          q.glow = P.fire > 0.01 ? P.fire * T.glow * Math.pow(clamp01(1 - up / (reach * 1.5)), 1.5) : 0;
        }
        N.length = m;
        if (!m && (tanks.get(P.tank.W) !== P.tank || (side && P.tank.side !== P))) { plumes.splice(pi, 1); continue; }

        if (m) draw(P, on, out);
      }
      cards = 0;
      for (const P of plumes) cards += P.nodes.length;
    }

    return {
      feed, update, plumes, tanks,
      get busy() { return plumes.length + tanks.size > 0; },
      get count() { return cards; },
      clear() { tanks.clear(); plumes.length = 0; cards = 0; },
    };
  }

  D.FPPlume = { VERT, PARS, FRAG, create, put, load, look, T, MOST, off: false, get asked() { return asked; }, get tex() { return maps.smoke && maps.fire ? maps.smoke : null; }, get fireTex() { return maps.fire || null; }, reseed: (n) => { dice = n || 4139; } };
})(typeof window !== 'undefined' ? window : globalThis);
