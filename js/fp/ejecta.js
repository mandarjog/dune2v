/* global Dune2 */
/**
 * Earth thrown out by a shell bursting in the ground, seen from the tank.
 *
 * The plain burst of js/fp/effects.js throws a dozen oval cards of evenly spaced
 * grains, which part from the column and hang in the sky as dotted balls, and on
 * gravel and rock a dome of round stones of much the same size.
 *
 * Here the ground leaves the crater in a few throws that stay joined to it. Each
 * throw is a chain of the usual simulated billows, spread along one line and
 * braked by the air, so the body of earth holds together as it rises and settles.
 * Out of that body shoot ragged jets of grit: each is one ribbon along which the
 * same throw is spread over a range of speeds, the fastest grains leading and
 * slower ones trailing back toward the crater, textured with the simulated blast.
 * Jets are dense and dark at first, drawn out into streaks, and loosen into dust
 * within about a second. On soil, gravel and rock, clods and chips of different
 * sizes fly out with them, each trailing a thread of dust.
 *
 * Jets and clods share one instanced mesh under fx.group; the billows go through
 * the shared smoke. The plain cards stay for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 7717;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;

  const FINGER = 0, CLOD = 1;
  const MAX = 480, SEG = 8, GRAV = 11.5;
  const REACH = 120; // metres beyond which the plain burst stands

  const T = {
    throws: 4, links: 3, jets: 3, skirt: 3, clods: 1, splay: 0.72,
    reach: 6.8, body: 1.0, bodyA: 0.6,
    speed: 37, drag: 2.4, width: 2.15, alpha: 1, life: 1.7,
    dark: 0.21, light: 0.45, fling: 1.25, core: 0.95, wait: 0.03,
  };

  // How each ground breaks up: reach up and out, width and weight of the jets, clods and their size.
  const BEDS = {
    sand: { up: 1, out: 1, wide: 1.1, a: 0.9, dark: 0.25, clods: 0, size: 0.06, grit: 0.6, chip: 0.3 },
    soil: { up: 1.05, out: 0.95, wide: 1, a: 1, dark: 0.26, clods: 14, size: 0.09, grit: 1.0, chip: 0.28 },
    pebbles: { up: 0.9, out: 1.2, wide: 0.95, a: 0.9, dark: 0.28, clods: 22, size: 0.08, grit: 1.1, chip: 0.27 },
    bedrock: { up: 0.75, out: 1.1, wide: 0.9, a: 0.45, dark: 0.4, clods: 20, size: 0.085, grit: 1, chip: 0.5, hard: true },
  };
  BEDS.spice = Object.assign({}, BEDS.sand, { ash: 0.3 });
  BEDS.paved = BEDS.bedrock;

  /** Where a grain thrown at v with drag k and a share `gk` of gravity is after t seconds. */
  function flight(vx, vy, vz, k, t, o, gk = 1) {
    const e = (1 - Math.exp(-k * t)) / k, vt = (-GRAV * gk) / k;
    o.x = vx * e; o.y = (vy - vt) * e + vt * t; o.z = vz * e;
    return o;
  }

  // ---------- texture ----------
  let tex = null;
  /** Tileable. R broad lumps, G streaks drawn out along x, B scattered clots, A fine grain. */
  function bake(N) {
    let s = 311;
    const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const layer = (nx, ny) => {
      const g = new Float32Array(nx * ny); for (let i = 0; i < g.length; i++) g[i] = R();
      return (x, y) => {
        const fx = (x / N) * nx, fy = (y / N) * ny, ix = Math.floor(fx), iy = Math.floor(fy);
        let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
        const x0 = ix % nx, x1 = (ix + 1) % nx, y0 = (iy % ny) * nx, y1 = ((iy + 1) % ny) * nx;
        const a = g[y0 + x0], b = g[y0 + x1], c = g[y1 + x0], d = g[y1 + x1];
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
      };
    };
    const A = [layer(4, 4), layer(8, 8), layer(16, 16), layer(32, 32)];
    const F = [layer(5, 14), layer(8, 26), layer(12, 48), layer(20, 80)];
    const Q = [layer(24, 24), layer(48, 48), layer(96, 96)];
    const lump = new Float32Array(N * N), fib = new Float32Array(N * N), clot = new Float32Array(N * N), fine = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      lump[i] = clamp01((A[0](x, y) * 0.42 + A[1](x, y) * 0.3 + A[2](x, y) * 0.18 + A[3](x, y) * 0.1 - 0.5) * 2.3 + 0.5);
      fib[i] = clamp01((F[0](x, y) * 0.34 + F[1](x, y) * 0.3 + F[2](x, y) * 0.22 + F[3](x, y) * 0.14 - 0.5) * 2.6 + 0.5);
      fine[i] = clamp01((Q[0](x, y) * 0.4 + Q[1](x, y) * 0.35 + Q[2](x, y) * 0.25 - 0.5) * 2.6 + 0.5);
    }
    // Clots gather in loose knots; most are small, a few large.
    const knots = Math.round((N * N) / 2600);
    for (let n = 0; n < knots; n++) {
      const kx = R() * N, ky = R() * N, many = 6 + Math.floor(R() * 18), sp = (N / 256) * (8 + R() * 16);
      for (let c = 0; c < many; c++) {
        const cx = kx + (R() + R() - 1) * sp * 2.2, cy = ky + (R() + R() - 1) * sp;
        const q = R(), r = (1.1 + q * q * q * 2.6) * (N / 256), el = 1.0 + R() * 1.2, w = 0.4 + R() * 0.6;
        const rx = Math.ceil(r * el * 1.5), ry = Math.ceil(r * 1.5);
        for (let j = -ry; j <= ry; j++) for (let m = -rx; m <= rx; m++) {
          const px = Math.floor(cx) + m, py = Math.floor(cy) + j;
          const dx = (px + 0.5 - cx) / (r * el), dy = (py + 0.5 - cy) / r;
          const v = w * (1 - smooth(0.2, 1.45, Math.sqrt(dx * dx + dy * dy)));
          const i = (((py % N) + N) % N) * N + (((px % N) + N) % N);
          if (v > clot[i]) clot[i] = v;
        }
      }
    }
    const data = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      data[i * 4] = lump[i] * 255; data[i * 4 + 1] = fib[i] * 255; data[i * 4 + 2] = clot[i] * 255; data[i * 4 + 3] = fine[i] * 255;
    }
    return data;
  }
  function texture(THREE) {
    if (tex) return tex;
    const N = 256, t = new THREE.DataTexture(bake(N), N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    return (tex = t);
  }

  // ---------- drawing ----------
  // iA: origin, seconds aloft. iB: velocity of the fastest grains, their drag.
  // iC: kind, seed, half width, alpha. iD: slowest share, drag of the slowest, ground, wear.
  // iE: colour, firelight. iF: drift x, share of gravity, drift z, grit.
  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD; attribute vec4 iE; attribute vec4 iF;
    uniform float scale; uniform float fogDen; uniform vec3 sunDir;
    varying vec4 vP; varying vec4 vQ; varying vec4 vL; varying vec4 vE; varying vec3 vM;
    vec3 fly(vec3 v, float k, float t, float gk) {
      float e = (1.0 - exp(-k * t)) / k, vt = -${GRAV.toFixed(2)} * gk / k;
      return vec3(v.x * e, (v.y - vt) * e + vt * t, v.z * e);
    }
    vec3 along(float u) {
      float f = mix(iD.x, 1.0, u), k = mix(iD.y, iB.w, u);
      vec3 drift = vec3(iF.x, 0.0, iF.z) * (0.4 + 0.6 * u);
      return iA.xyz + fly(iB.xyz * f, k, iA.w, iF.y * mix(0.25, 1.0, u)) + drift;
    }
    void main() {
      float u = position.x, y = position.y, seed = iC.y, gain = iC.w;
      vec3 sv = mat3(viewMatrix) * sunDir;
      vec3 w, c, p;
      if (iC.x < 0.5) {
        w = along(u);
        vec3 wa = along(0.0), wb = along(1.0);
        vec3 w0 = along(max(u - 0.12, 0.0)), w1 = along(min(u + 0.12, 1.0));
        c = (viewMatrix * vec4(w, 1.0)).xyz;
        vec3 ax = mat3(viewMatrix) * (w1 - w0);
        vec3 whole = mat3(viewMatrix) * (wb - wa);
        float al = length(ax), len = length(whole);
        vec3 an = al > 1e-4 ? ax / al : vec3(0.0, 1.0, 0.0);
        vec3 wn = len > 1e-3 ? whole / len : an;
        vec3 toC = c / max(length(c), 1e-3);
        // One side for the whole ribbon, so that it cannot twist.
        vec3 mid = (viewMatrix * vec4(mix(wa, wb, 0.5), 1.0)).xyz;
        vec3 s3 = cross(wn, mid / max(length(mid), 1e-3));
        float across = length(s3);
        s3 = across > 0.02 ? s3 / across : vec3(1.0, 0.0, 0.0);
        float d = max(0.1, -c.z);
        // Full near the root and opening a little as it goes.
        float prof = 0.7 + 0.5 * u;
        float hw = max(iC.z * prof, 1.5 * d / scale);
        gain *= mix(0.6, 1.0, min(1.0, iC.z * prof / hw));
        // Seen end on, a ribbon would fold into a line.
        gain *= smoothstep(0.12, 0.45, across);
        gain *= smoothstep(0.3, 1.2, len / max(iC.z, 0.1));
        p = c + s3 * y * hw * 0.9;
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        float up = (w.y + (camR.y * s3.x + camUp.y * s3.y) * y * hw * 0.9 - iD.z) / max(0.35, hw * 0.7);
        // How much sun this side of the whole throw gets.
        vec3 out3 = normalize(iB.xyz + vec3(0.0, 1e-3, 0.0));
        float expo = clamp(0.5 + dot(out3, sunDir) * 0.6 + out3.y * 0.2, 0.0, 1.0);
        vP = vec4(u, y * 0.9, 0.0, len);
        vL = vec4(dot(sv, s3), dot(sv, wn), pow(max(dot(toC, sv), 0.0), 5.0), up);
        vM = vec3(hw, iF.w, expo);
        gain *= smoothstep(1.5, 5.0, d);
      } else {
        // A clod: a short streak back along its flight.
        w = iA.xyz + fly(iB.xyz, iB.w, iA.w, iF.y);
        float k = iB.w, ex = exp(-k * iA.w), vt = -${GRAV.toFixed(2)} * iF.y / k;
        vec3 vel = vec3(iB.x * ex, (iB.y - vt) * ex + vt, iB.z * ex);
        c = (viewMatrix * vec4(w, 1.0)).xyz;
        float d = max(0.1, -c.z);
        float core = max(iC.z, 0.8 * d / scale);
        gain *= mix(0.3, 1.0, iC.z / core);
        vec2 dv = (mat3(viewMatrix) * vel).xy;
        float sp = length(dv);
        vec2 dir = sp > 0.05 ? dv / sp : vec2(0.0, 1.0);
        vec2 side = vec2(-dir.y, dir.x);
        float tail = min(sp * iD.y, 1.8) / core;
        float e = u * (tail + 3.2) - tail - 1.6;
        p = c; p.xy += (dir * e + side * y * 1.6) * core;
        vP = vec4(e, y * 1.6, 1.0, tail);
        vL = vec4(dot(sv.xy, side), dot(sv.xy, dir), 0.0, (w.y - iD.z) / 0.5);
        vM = vec3(core, iF.w, 0.5);
        gain *= smoothstep(1.0, 3.5, d);
      }
      float d = max(0.1, -c.z);
      vQ = vec4(iD.w, seed, gain, 1.0 - exp(-fogDen * fogDen * d * d));
      vE = iE;
      gl_Position = projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform sampler2D tex; uniform sampler2D blast; uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec4 vL; varying vec4 vE; varying vec3 vM;
    vec3 blastAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(blast, (clamp(q + 0.5, 0.01, 0.99) + cell) / 8.0, dx, dy).rgb;
    }
    void main() {
      float wear = vQ.x, seed = vQ.y, gain = vQ.z, fog = vQ.w;
      vec2 o = vec2(seed * 7.31, seed * 3.17);
      vec3 col; float a;
      if (vP.z < 0.5) {
        float u = vP.x, y = vP.y;
        // Texture rides with the grains, so it stretches as they part.
        float span = 0.6 + vP.w * 0.08;
        vec2 tc = vec2(u * span, y * 0.2) + o;
        vec4 n1 = texture2D(tex, tc);
        // Clots and grain keep their shape in metres, drawn out only a little.
        vec2 mc = vec2(u * vP.w * 0.16 - wear * 0.5, y * vM.x * 0.24) + o.yx + 0.37;
        vec4 n2 = texture2D(tex, mc);
        float lump = n1.r, fib = mix(n1.g, n2.g, 0.4), fine = n2.a;
        float loose = smoothstep(0.05, 0.85, wear);
        // Simulated billows drawn out along the throw, two overlapping lengths of them.
        float ang = seed * 40.0, ca = cos(ang), sa = sin(ang);
        mat2 rot = mat2(ca, sa, -sa, ca);
        float f0 = (seed < 0.5 ? 0.0 : 32.0) + 15.0 + floor(fract(seed * 7.7) * 8.0);
        // Drawn out only so far, however long the jet grows.
        float asp = clamp(vP.w / max(vM.x, 0.2) * 0.28, 1.05, 1.5);
        vec2 q1 = rot * vec2((u - 0.34) * asp, y * 0.42), q2 = rot * vec2(y * 0.42, (u - 0.65) * asp * 1.05);
        // One frame each, churned slowly as the jet loosens.
        float churn = 0.04 + wear * 0.08;
        q1 += (vec2(fib, lump) - 0.5) * churn; q2 += (vec2(lump, fib) - 0.5) * churn;
        vec2 d1 = dFdx(q1) / 8.0, e1 = dFdy(q1) / 8.0, d2 = dFdx(q2) / 8.0, e2 = dFdy(q2) / 8.0;
        // Nothing shows past the rim or under the ground: leave before the costly lookups.
        float edge = 1.0 - smoothstep(0.6, 0.9, abs(y));
        float fade = edge * (1.0 - smoothstep(0.9, 1.0, u)) * gain * smoothstep(0.0, 1.0, vL.w);
        if (fade < 0.004) discard;
        float fa = f0, g0 = mod(fa + 32.0, 64.0);
        vec3 b1 = blastAt(q1, fa, d1, e1), b2 = blastAt(q2, g0, d2, e2);
        float s1 = blastAt(q1, fa, d1 * 6.0 + vec2(0.005, 0.0), e1 * 6.0 + vec2(0.0, 0.005)).b;
        float s2 = blastAt(q2, g0, d2 * 6.0 + vec2(0.005, 0.0), e2 * 6.0 + vec2(0.0, 0.005)).b;
        float pick = smoothstep(-0.3, 0.3, s2 - s1);
        float cover = max(s1, s2) * 0.7 + max(b1.b, b2.b) * 0.3, rel = (mix(b1.g, b2.g, pick) - 0.5) * smoothstep(0.1, 0.6, cover);
        float yy = y;
        // The spine wanders, so that no side runs straight.
        float wob = (sin(u * 5.0 + seed * 60.0) * 0.6 + sin(u * 11.0 + seed * 23.0) * 0.4) * 0.2 * smoothstep(0.0, 0.5, u);
        float core = 1.0 - abs(y + wob) / mix(0.75, 0.5, u);
        float body = cover * 1.1 - 0.4 + core * 0.3;
        float tip = 1.0 - smoothstep(0.6, 1.0, u + (fib - 0.5) * 0.5);
        // While the charge burns, the root stays clear of the fire.
        float root = smoothstep(0.0, 0.25 + vE.w * 0.3, u + (lump - 0.5) * 0.2) * smoothstep(0.0, 0.06, u);
        float den = body + rel * 0.35 + (fib - 0.5) * mix(0.7, 0.2, loose) + (lump - 0.5) * 0.7 + (fine - 0.5) * mix(0.4, 0.2, loose);
        den -= wear * 0.7 * (1.25 - lump * 0.6);
        den -= (1.0 - tip) * 0.8;
        float mass = smoothstep(-0.2, mix(0.75, 1.1, loose), den);
        // Clots ride in and just outside the mass while it is young.
        float clot = n2.b * vM.y * smoothstep(-1.0, -0.1, body) * (1.0 - loose * 0.85) * smoothstep(0.1, 0.35, u);
        clot *= 1.0 - smoothstep(0.8, 1.0, u);
        a = clamp(max(mass * root, min(clot, 1.0) * 0.7) * fade, 0.0, 1.0);
        if (a < 0.004) discard;
        float expo = vM.z;
        float lit = clamp(0.5 + yy * vL.x * 0.3 + rel * 1.65 + (fib - 0.5) * 0.22 + (fine - 0.5) * 0.25, 0.05, 1.15);
        // Lit as the billows of js/fp/effects.js are.
        vec3 light = ambCol * (0.7 + expo * 0.55) * max(0.4, 0.95 + rel * 1.1) + sunCol * (0.25 + expo * expo * 1.9) * lit + sunCol * vL.z * (1.0 - mass * 0.7) * 0.4;
        col = vE.rgb * light * mix(1.0, 0.65, min(clot, 1.0) * (1.0 - mass * 0.5));
        col += vec3(1.0, 0.42, 0.08) * vE.w * (1.0 - u) * (vE.rgb * 1.5 + 0.04);
      } else {
        float e = vP.x, y = vP.y, tail = vP.w;
        float ang = seed * 50.0 + wear * 10.0;
        vec2 q = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * vec2(e, y);
        float n = texture2D(tex, q * 0.1 + o).r;
        // An angular chip rather than a ball.
        vec2 aq = abs(vec2(q.x * (0.7 + 0.5 * fract(seed * 13.0)), q.y * 1.25));
        float r = mix(length(aq), (aq.x + aq.y) * 0.8, 0.6) + (n - 0.5) * 1.2;
        float head = 1.0 - smoothstep(0.6, 1.15, r);
        float back = clamp(-e / max(tail, 0.01), 0.0, 1.0);
        float thread = e < 0.0 ? exp(-y * y * (2.2 - back * 1.2)) * (1.0 - back) * (1.0 - back) * vM.y : 0.0;
        thread *= 0.6 + 0.8 * texture2D(tex, vec2(e * 0.02, y * 0.1) + o).g;
        a = clamp(max(head, thread) * gain * smoothstep(0.0, 1.0, vL.w), 0.0, 1.0);
        if (a < 0.01) discard;
        float lit = clamp(0.5 + (y * vL.x + e * vL.y) * 0.6 + (n - 0.5) * 0.8, 0.1, 1.2);
        vec3 light = ambCol * 0.9 + sunCol * (0.15 + lit * 0.8);
        col = mix(vE.rgb * 1.7, vE.rgb, head) * light;
      }
      gl_FragColor = vec4(clamp(mix(col, fogCol, fog), 0.0, 8.0), a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;

  let last = null;

  /** host: { budget, wind, cloud(x, y, z, o), shown() } */
  function create(THREE, group, shared, host) {
    const geo = new THREE.InstancedBufferGeometry();
    const pos = [], idx = [];
    for (let i = 0; i <= SEG; i++) {
      pos.push(i / SEG, -1, 0, i / SEG, 1, 0);
      if (i < SEG) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    geo.setIndex(idx);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const names = ['iA', 'iB', 'iC', 'iD', 'iE', 'iF'], arr = {};
    for (const k of names) {
      arr[k] = new Float32Array(MAX * 4);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, sunDir: shared.sunDir, tex: { value: texture(THREE) }, blast: shared.blast || { value: null } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ejecta';
    mesh.frustumCulled = false;
    // Behind the smoke, so that the fire and the dark heart of the burst stay in front.
    mesh.renderOrder = 1.9;
    let drawn = 0, warm = 3;
    // The tactical inset borrows fx.group and must not see this.
    mesh.onBeforeRender = () => { if (!U.blast.value && D.FPBlastFire) U.blast.value = D.FPBlastFire.tex; const on = host.shown(); geo.instanceCount = on && !D.FPEjecta.plain ? drawn : 0; if (on && warm > 0) warm--; };
    group.add(mesh);

    const list = [], order = [], W = host.wind || { x: 0, z: 0 }, P = { x: 0, y: 0, z: 0 };
    let bursts = 0;
    const lent = [], hid = []; // billows handed to the shared smoke, and plain ones kept from the tank view
    const prune = (L) => { if (L.length <= 200) return; let k = 0; for (const q of L) if (!(q.age >= q.life)) L[k++] = q; L.length = k; };
    const puff = (x, y, z, o) => { const q = host.cloud(x, y, z, o); if (q) lent.push(q); return q; };

    function add(kind, o) {
      if (list.length >= MAX) return null;
      const p = Object.assign({ kind, age: 0, seed: rand(), dx: 0, dz: 0, key: 0, hot: 0, blow: 0.3, gk: 1, rank: 0 }, o);
      list.push(p);
      return p;
    }
    const tint = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

    /**
     * A shell of size s bursts at (x, g, z) in ground `kind`. G: { dust, dust2, grain } colours.
     * Returns 0 when nothing is thrown and the plain effect should stand, 1 when jets and
     * clods replace the plain grains and stones, 2 when the body of earth is replaced too.
     */
    function burst(x, g, z, s, kind, G, cam) {
      const far = Math.hypot(x - cam.x, z - cam.z);
      if (!(far <= REACH) || !Number.isFinite(x + g + z + s)) return 0;
      const room = clamp01(1 - list.length / MAX);
      if (room < 0.1) return 0;
      const B = BEDS[kind] || BEDS.sand;
      // Far off, bare rock has only its chips to show.
      if (B.hard && far >= 90) return 0;
      // Thrown spice is mixed with the sand and soot around it.
      if (B.ash) { const grey = (c) => { const l = (c[0] + c[1] + c[2]) / 3; return blend(c, [l * 1.25, l, l * 0.75], B.ash); }; G = { dust: grey(G.dust), dust2: grey(G.dust2 || G.dust), grain: grey(G.grain) }; }
      const bud = host.budget();
      // In a barrage each burst throws fewer, broader jets.
      let aloft = 0;
      for (const p of list) if (p.kind === FINGER) aloft++;
      const crowd = smooth(14, 50, aloft);
      const spend = Math.max(0.4, Math.min(1, bud * 1.1)) * mix(1, 0.5, smooth(35, REACH, far)) * mix(0.5, 1, smooth(0.1, 0.5, room)) * mix(1, 0.4, crowd);
      const lift = 0.6 + s * 0.5, big = 0.55 + 0.45 * s, kick = 0.55 + 0.5 * s;
      const dust2 = G.dust2 || G.dust;
      const soil = B.hard ? blend([0.12, 0.11, 0.1], tint(G.dust, B.dark), 0.5) : tint(G.dust, B.dark);
      // The colour the plain dust settles to.
      const burnt = [G.dust[0] * 0.42, G.dust[1] * 0.46, G.dust[2] * 0.52];
      const settled = B.hard ? blend([0.3, 0.29, 0.28], G.dust, 0.5) : blend(blend(dust2, burnt, 0.65), G.grain, 0.35);
      const lean = rand() * TAU, lx = Math.cos(lean), lz = Math.sin(lean), bias = rr(0.05, 0.18);
      const a0 = rand() * TAU;
      const hub = { x, y: g + 3, z };
      bursts++;
      prune(lent); prune(hid);

      const jet = (ox, oy, oz, sp, wide, alpha, life, wait) => {
        const k = T.drag * rr(0.85, 1.15), tone = rr(0.8, 1.3);
        return add(FINGER, {
          hub, x: x + ox * 0.4 * s, y: g + 0.2, z: z + oz * 0.4 * s,
          vx: ox * sp, vy: oy * sp, vz: oz * sp, k, k2: k * rr(1.8, 2.6), f0: rr(0.15, 0.3), gk: rr(0.7, 1),
          w0: 0.3 * big * wide, w1: T.width * big * wide * B.wide * rr(0.75, 1.3) * (1 + 0.2 * crowd), a: T.alpha * B.a * alpha * (1 + 0.15 * crowd),
          life: life * rr(0.8, 1.2) * (1 - 0.2 * crowd), g, grit: B.grit, hot: 1,
          c0: tint(soil, (T.dark / 0.25) * tone), c1: blend(soil, settled, clamp01(T.light * 1.6)),
          age: -wait, rank: rand(),
        });
      };

      const n = Math.max(2, Math.round(T.throws * (0.6 + 0.4 * s) * Math.max(0.6, bud)));
      const links = bud > 0.5 && far < 80 && crowd < 0.6 ? T.links : 2;
      const heads = [];
      for (let i = 0; i < n; i++) {
        // Spread round the crater, steep and shallow throws in turn.
        const a = a0 + ((i + rnd(0.25)) / n) * TAU;
        const tilt = i === 0 ? rr(0.1, 0.25) : mix(0.38, T.splay, (((i * 0.618 + 0.2) % 1) * 0.8 + rand() * 0.2));
        const ox = Math.cos(a) * Math.sin(tilt) * B.out + lx * bias, oz = Math.sin(a) * Math.sin(tilt) * B.out + lz * bias, oy = Math.cos(tilt) * B.up;
        const q = rr(0.82, 1.08) * (i ? 1.04 - tilt * 0.25 : 0.92);
        const reach = T.reach * (0.7 + 0.35 * s) * q;
        heads.push({ ox, oy, oz, q });
        // The body of the throw: billows strung along one line.
        if (!B.hard && host.cloud) {
          const shade = rr(0.85, 1.15) * T.core, drag = 3.2;
          for (let j = 0; j < links; j++) {
            const f = 1 - (j / links) * 0.95, v = reach * drag * f * (1 - tilt * 0.15), wait = 0.06 + j * 0.03 + rand() * 0.04;
            const size = rr(2.3, 3.0) * s * T.body * (1.05 - 0.1 * f) * (links < 3 ? 1.15 : 1);
            puff(x + ox * 0.5 * s, g + 0.7 * s, z + oz * 0.5 * s, {
              vx: ox * v + rnd(0.8), vy: oy * v, vz: oz * v + rnd(0.8), drag, rise: rr(0.2, 0.7), life: rr(2.3, 3.3), s0: 0.9 * s, s1: size, grow: 4,
              a: T.bodyA * (j ? 0.85 : 1), c0: tint(soil, shade * (j ? 0.85 : 1.1)), c1: settled, o: [ox, mix(-0.3, 0.6, f), oz], solid: true, fin: 0.14, wait, spin: 0.7, drift: 0.6,
              lean: [ox * 0.5 * f, -0.25 * f, oz * 0.5 * f], wide: rr(0.85, 1.05), tall: rr(1.05, 1.3), g, earth: [rr(0.25, 0.45), rr(0.6, 1.0), j ? 1.1 : 0.7, wait],
            });
          }
        }
        // Grit shooting out ahead of it.
        const m = B.hard ? 0 : Math.max(1, Math.round(T.jets * spend * (0.6 + 0.4 * s)));
        for (let j = 0; j < m; j++) {
          const sp = T.speed * kick * q * (1.08 - tilt * 0.15) * (j ? rr(0.65, 1.08) : 1.03);
          const jx = ox + rnd(j ? 0.26 : 0.05), jy = oy + rnd(0.08), jz = oz + rnd(j ? 0.26 : 0.05);
          jet(jx, jy, jz, sp, (j ? rr(0.65, 1.0) : 1.15) * (i ? 1 : 1.25), rr(0.75, 1), T.life, T.wait + rr(0, 0.08));
        }
      }
      // Dust left hanging in the wake of the throws, joined to them.
      if (!B.hard && host.cloud) for (let i = 0, k = Math.max(1, Math.round(2.4 * s * bud)); i < k; i++) {
        const h = heads[i % heads.length], f = 0.35 + 0.5 * ((i + rand()) / k), v = T.reach * (0.7 + 0.35 * s) * h.q * 2 * f, wait = 0.14 + i * 0.05;
        puff(x + h.ox, g + 0.8 + f * 1.5 * s, z + h.oz, {
          vx: h.ox * v, vy: h.oy * v, vz: h.oz * v, drag: 2, rise: rr(0.4, 1.0), life: rr(3.0, 4.6), s0: 1.2 * s, s1: rr(3.0, 4.2) * s, grow: 3, a: 0.45,
          c0: tint(blend(soil, G.dust, 0.08), rr(0.85, 1.3)), c1: settled, o: [h.ox, f - 0.3, h.oz], wait, fin: 0.25, spin: 0.6, drift: 1.1, lean: [h.ox * 0.8 + lx * 0.5, f * 0.6 - 0.2, h.oz * 0.8 + lz * 0.5],
          wide: rr(0.95, 1.25), tall: rr(0.9, 1.1), g: g - 0.6, earth: [rr(0.2, 0.45), rr(0.7, 1.1), 0.5, wait],
        });
      }
      // Low throws skimming out with the surge.
      const m = B.hard ? 0 : Math.round(T.skirt * (0.6 + 0.4 * s) * spend * (1 - crowd));
      for (let i = 0; i < m; i++) {
        const a = a0 + ((i + rand()) / m) * TAU, tilt = rr(1.05, 1.3);
        const p = jet(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt), T.speed * kick * rr(0.55, 0.8), 0.8, 0.5, 0.9, rr(0.02, 0.08));
        if (p) { p.y = g + 0.4; p.hot = 0.3; }
      }
      // Clods and stones, most of them riding with a throw.
      const nc = far < 90 ? Math.round(B.clods * T.clods * (0.6 + 0.4 * s) * spend) : 0;
      for (let i = 0; i < nc; i++) {
        const h = heads[i % heads.length], q = rand();
        let hx = h.ox, hz = h.oz, hy = h.oy;
        if (rand() < 0.3) { const a = rand() * TAU, r = rr(0.3, 0.9); hx = Math.cos(a) * r; hz = Math.sin(a) * r; hy = rr(0.6, 1); }
        const size = B.size * (0.55 + q * q * 1.1) * big;
        // Heavier clods fly lower.
        const sp = rr(9, 16) * T.fling * lift * (1.1 - q * 0.25);
        const c0 = B.hard ? tint([0.26, 0.22, 0.18], rr(0.4, 1.0)) : tint(G.grain, B.chip * rr(0.7, 1.3));
        add(CLOD, {
          hub, x: x + rnd(0.3), y: g + 0.5, z: z + rnd(0.3), vx: (hx + rnd(0.2)) * sp * 1.15, vy: (hy + rnd(0.1)) * sp, vz: (hz + rnd(0.2)) * sp * 1.15,
          k: rr(0.3, 0.55), k2: rr(0.04, 0.1) * (0.6 + q), f0: 1, gk: 1.15, w0: size, w1: size, a: 1, life: 2.6, g, grit: B.hard ? 0.35 : rr(0.35, 0.6), blow: 0,
          c0, c1: c0, age: -rr(0.01, 0.08), rank: 2 + rand(),
        });
      }
      return B.hard || !host.cloud ? 1 : 2;
    }

    function update(dt, cam) {
      if (!list.length && !drawn && warm <= 0) return;
      let n = 0;
      order.length = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        if (p.age > 0) {
          if (p.kind === CLOD) {
            flight(p.vx, p.vy, p.vz, p.k, p.age, P, p.gk);
            if (p.y + P.y < p.g && p.age > 0.1) continue;
          } else {
            const b = p.blow * smooth(0.2, 1.0, p.age) * dt;
            p.dx += W.x * b; p.dz += W.z * b;
          }
          // Bursts back to front; within one burst the order never changes.
          const H = p.hub;
          p.key = Math.hypot(H.x - cam.x, H.y - cam.y, H.z - cam.z) * 1000 - p.rank;
          order.push(p);
        }
        list[n++] = p;
      }
      list.length = n;
      order.sort((a, b) => b.key - a.key);
      const { iA, iB, iC, iD, iE, iF } = arr;
      let m = 0;
      for (let i = 0; i < order.length; i++) {
        const p = order[i], t = p.age / p.life, j = m * 4;
        let a, w, wear;
        if (p.kind === FINGER) {
          a = p.a * smooth(0, 0.1, p.age) * (1 - smooth(0.4, 1, t));
          w = mix(p.w0, p.w1, 0.7 * (1 - Math.exp(-p.age * 4)) + 0.3 * t);
          wear = smooth(0.1, 0.9, t);
        } else { a = p.a * smooth(0, 0.05, p.age) * (1 - smooth(0.75, 1, t)); w = p.w0; wear = t; }
        if (a < 0.004) continue;
        const ct = smooth(0.15, 0.9, t);
        iA[j] = p.x; iA[j + 1] = p.y; iA[j + 2] = p.z; iA[j + 3] = p.age;
        iB[j] = p.vx; iB[j + 1] = p.vy; iB[j + 2] = p.vz; iB[j + 3] = p.k;
        iC[j] = p.kind; iC[j + 1] = p.seed; iC[j + 2] = w; iC[j + 3] = a;
        iD[j] = p.f0; iD[j + 1] = p.k2; iD[j + 2] = p.g; iD[j + 3] = wear;
        iE[j] = mix(p.c0[0], p.c1[0], ct); iE[j + 1] = mix(p.c0[1], p.c1[1], ct); iE[j + 2] = mix(p.c0[2], p.c1[2], ct);
        iE[j + 3] = p.hot * Math.max(0, 1 - p.age / 0.55) ** 1.2;
        iF[j] = p.dx; iF[j + 1] = p.gk; iF[j + 2] = p.dz; iF[j + 3] = p.grit;
        m++;
      }
      drawn = m;
      // One empty instance on the first frames, so the pipeline is built before it is needed.
      if (!m && warm > 0) { for (const k of names) arr[k].fill(0, 0, 4); iA[1] = -1e4; iB[3] = 1; iD[1] = 1; drawn = 1; }
      geo.instanceCount = drawn;
      if (drawn) for (const k of names) { const at = geo.attributes[k]; at.clearUpdateRanges(); at.addUpdateRange(0, drawn * 4); at.needsUpdate = true; }
    }

    const sys = {
      mesh, burst, update, list,
      get busy() { return list.length > 0 || drawn > 0 || warm > 0; },
      get drawn() { return drawn; },
      get bursts() { return bursts; },
      /** Leaving the tank view: the billows go too, and the plain ones show again. */
      drop() { for (const q of lent) q.age = q.life; for (const q of hid) q.only = 0; sys.clear(); },
      hide(q) { q.only = 3; hid.push(q); },
      get held() { return lent.length > 0 || hid.length > 0 || sys.busy; },
      clear() { lent.length = 0; hid.length = 0; list.length = 0; order.length = 0; drawn = 0; geo.instanceCount = 0; },
    };
    last = sys;
    return sys;
  }

  /** Which of the plain puffs of a burst give way to what `burst` threw. */
  function replaces(q, took) {
    if (q.spray || (q.grav && !q.o)) return true;
    // The billows of the throws, and the loose clumps left hanging over them.
    return took === 2 && !!q.earth && (q.back < 1 || q.earth[2] === 0.5);
  }

  D.FPEjecta = { create, flight, bake, replaces, BEDS, T, MAX, REACH, FINGER, CLOD, VERT, FRAG, off: false, plain: false,
    sys: () => last, reseed: (n) => { dice = n || 7717; },
    stats: () => (last ? { live: last.list.length, drawn: last.drawn, bursts: last.bursts } : null) };
})(typeof window !== 'undefined' ? window : globalThis);
