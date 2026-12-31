/* global Dune2 */
/**
 * Rounds in flight and small-arms fire seen from the ornithopter.
 *
 * Each round is a streak laid along its true path: a hot head and a tail that
 * cools behind it, held a pixel or so wide so that it does not shimmer. Shells
 * and anti-tank rounds fly to the spot where js/fp/airguns.js bursts them.
 * Bullets glance off the plate facing the gun in short sparks, or kick a soft,
 * uneven cloud of dust out of the ground. Guns flash once for each round, and
 * every man of a squad flashes as he fires. All of it shares one instanced mesh.
 * js/fp/effects.js keeps the older effects for the inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, TILE = 10;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9174;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const fin = (v) => Number.isFinite(v);
  const ok = (p) => !!p && fin(p.x + p.y + p.z);
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const copy = (p) => ({ x: p.x, y: p.y, z: p.z });

  const STREAK = 0, SPARK = 1, TONGUE = 2, GLINT = 3, DUST = 4, GRAIN = 5;
  const MAX = 1800, GAP = 0.08, LOW = 0.3, SPARK_LEN = 0.8;
  const BASE = 1 / Math.tan((35 * Math.PI) / 180);

  // core: half width (m); px: least half width in pixels; tail: seconds of flight; most: longest tail (m).
  const LOOK = {
    bullet: { core: 0.045, px: 1.15, tail: 0.026, most: 7, gain: 1.0, halo: 0.7 },
    rocket: { core: 0.07, px: 1.4, tail: 0.036, most: 8, gain: 1.15, halo: 0.9 },
    shell: { core: 0.085, px: 1.55, tail: 0.05, most: 8, gain: 1.2, halo: 1.0 },
    heavy: { core: 0.12, px: 1.8, tail: 0.09, most: 9, gain: 1.25, halo: 1.1 },
  };
  // How each ground answers a bullet.
  const BEDS = {
    sand: { up: 1, spread: 1, dust: 1, grains: 4, sparks: 0, tint: [1, 1, 1] },
    spice: { up: 1, spread: 1, dust: 1, grains: 4, sparks: 0, tint: [0.98, 0.66, 0.5] },
    soil: { up: 0.95, spread: 1, dust: 0.9, grains: 5, sparks: 0, tint: [0.76, 0.66, 0.58] },
    pebbles: { up: 0.8, spread: 1.25, dust: 0.8, grains: 6, sparks: 2, tint: [0.86, 0.88, 0.94] },
    bedrock: { up: 0.65, spread: 1.4, dust: 0.75, grains: 5, sparks: 3, tint: [0.86, 0.92, 1.04] },
  };
  BEDS.paved = BEDS.bedrock;

  // iA: place, half width. iB: axis (tail to head for streaks), length. iC: kind, age, seed, gain.
  // iD: heat or cell, second value, pull toward the eye, cover. iE: colour, ground.
  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD; attribute vec4 iE;
    uniform float scale; uniform float fogDen; uniform vec3 sunDir;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec3 vE;
    void main() {
      float kind = iC.x;
      vec3 c = (viewMatrix * vec4(iA.xyz, 1.0)).xyz;
      vec3 ax = mat3(viewMatrix) * iB.xyz;
      float d = max(0.1, -c.z), px = d / scale;
      vec2 q = position.xy * 2.0;
      float al = length(ax);
      vec3 an = al > 1e-4 ? ax / al : vec3(1.0, 0.0, 0.0);
      vec3 toC = c / max(length(c), 1e-3);
      vec3 s3 = cross(an, toC);
      float across = length(s3);
      s3 = across > 1e-3 ? s3 / across : vec3(1.0, 0.0, 0.0);
      float gain = iC.w, w = iA.w, face = 1.0, pull = iD.z;
      vR = vec4(0.0);
      vec3 p = c; vec2 uv = q;
      vL = vec4(0.0);
      if (kind < 1.5 || kind > 4.5) {
        // A capsule about the path as it falls on the screen.
        vec3 tail = c - ax * iB.w;
        tail.z = min(tail.z, -0.5);
        float R = kind < 0.5 ? 5.0 : kind < 1.5 ? 3.0 : 1.6;
        float least = (kind < 0.5 ? iD.x : 1.0) * px;
        float core = max(w, least);
        // A sub-pixel round keeps much of its light, so that it reads and holds steady.
        gain *= kind < 0.5 ? mix(0.62, 1.0, sqrt(w / core)) : mix(kind < 1.5 ? 0.6 : 0.4, 1.0, w / core);
        vec2 dv = c.xy / d - tail.xy / -tail.z;
        float L = length(dv);
        vec2 dir = L > 1e-6 ? dv / L : vec2(1.0, 0.0);
        float e = position.x + 0.5;
        p = mix(tail, c, e);
        p.xy += (dir * q.x + vec2(-dir.y, dir.x) * q.y) * core * R;
        face = min(L * d / core, 600.0);
        uv = vec2(e * face + q.x * R, q.y * R);
      } else if (kind < 2.5) {
        float e = position.x + 0.5, ww = max(w, 2.6 * px);
        gain *= mix(0.7, 1.0, w / ww) * smoothstep(0.2, 0.6, across);
        p = c + an * e * max(iB.w, 7.0 * px) + s3 * q.y * ww;
        uv = vec2(e, iC.z < 0.5 ? q.y : -q.y);
      } else {
        // Faces the eye, turned about that line by an angle fixed in the world.
        vec3 n = normalize(cameraPosition - iA.xyz + vec3(0.0, 1e-4, 0.0));
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R0 = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 U0 = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float tc = cos(iC.z * 6.283), ts = sin(iC.z * 6.283);
        vec3 wx = R0 * tc + U0 * ts, wy = U0 * tc - R0 * ts;
        if (kind < 3.5) {
          float ww = max(w, 2.6 * px);
          gain *= mix(0.7, 1.0, w / ww) * mix(1.0, 1.0 - smoothstep(0.35, 0.75, across), iB.w);
          p = c + mat3(viewMatrix) * (wx * q.x + wy * q.y) * ww;
        } else {
          // Dust is drawn out along its throw, easing back to its own turn when seen end-on.
          vec3 wa = iB.xyz / max(al, 1e-4);
          wa -= fn * dot(wa, fn);
          float L = length(wa);
          float along = smoothstep(0.15, 0.6, L);
          float st = 1.0 + (iB.w - 1.0) * along;
          vR.w = along;
          if (L > 0.05) { wx = wa / L; wy = cross(fn, wx); }
          // The card reaches from just behind the root out along the throw.
          vec3 off = wx * (q.x + 0.5 * along) * w * st + wy * q.y * w;
          p = c + mat3(viewMatrix) * off;
          float h = iA.y + off.y - iE.w;
          // What lies under the ground is lifted toward the eye on its own ray.
          pull = max(pull, min(max(0.0, 0.4 - h) / max(n.y, 0.15), w * 2.5 + 1.5));
          vL = vec4(dot(sunDir, wx), dot(sunDir, wy), dot(sunDir, fn), h / max(0.3, w * 0.4));
        }
      }
      float pd = max(0.1, -p.z);
      p *= max(0.4, 1.0 - pull / pd);
      float fog = 1.0 - exp(-fogDen * fogDen * d * d);
      vP = vec4(uv, face, kind);
      vQ = vec4(iC.y, iC.z, gain * smoothstep(3.0, 8.0, d) * (kind > 3.5 ? 1.0 : 1.0 - fog * 0.8), iD.w);
      vR.xyz = vec3(iD.x, iD.y, fog);
      vE = iE.rgb;
      gl_Position = c.z > -0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform sampler2D flash; uniform sampler2D noise;
    uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec3 vE;
    vec3 flashAt(vec2 q, float f) {
      vec2 cell = vec2(mod(f, 4.0), 1.0 - floor(f / 4.0));
      vec2 dx = dFdx(q) / vec2(4.0, 2.0), dy = dFdy(q) / vec2(4.0, 2.0);
      return textureGrad(flash, (clamp(q, 0.005, 0.995) + cell) / vec2(4.0, 2.0), dx, dy).rgb;
    }
    vec3 burn(float t) {
      t = clamp(t, 0.0, 1.4);
      vec3 c = vec3(1.0, 0.16, 0.02) * smoothstep(0.0, 0.3, t);
      c = mix(c, vec3(2.6, 0.72, 0.09), smoothstep(0.25, 0.6, t));
      c = mix(c, vec3(4.2, 2.0, 0.55), smoothstep(0.55, 0.95, t));
      return mix(c, vec3(5.2, 3.5, 1.7), smoothstep(0.95, 1.4, t));
    }
    void main() {
      float kind = floor(vP.w + 0.5), age = vQ.x, seed = vQ.y, gain = vQ.z, cover = vQ.w, fog = vR.z;
      vec3 col = vec3(0.0); float a = 0.0;
      if (kind < 0.5) {
        float len = vP.z, u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y));
        if (r > 5.0) discard;
        // 0 at the end of the tail, 1 at the round itself.
        float k = clamp(mix(vQ.x, vQ.y, len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0), 0.0, 1.0);
        float taper = mix(0.65, 1.0, k);
        float core = exp(-(r * r) / (taper * taper) * 1.3);
        float halo = exp(-r * 1.0) * (1.0 - smoothstep(2.5, 5.0, r));
        // The head itself, drawn out a little along the streak behind it.
        float hd = length(vec2(max(len - u, 0.0) * 0.3 + max(u - len, 0.0) * 1.2, vP.y * 1.15));
        float head = exp(-hd * hd * 0.9) * smoothstep(0.75, 1.0, vQ.y);
        vec3 c = mix(mix(vec3(1.6, 0.26, 0.03), vec3(3.4, 1.05, 0.16), smoothstep(0.1, 0.65, k)), vec3(5.6, 3.9, 2.0), smoothstep(0.7, 1.0, k));
        float fade = smoothstep(0.0, 0.45, k) * (0.3 + 0.7 * k * k);
        col = (c * core + vec3(2.6, 1.6, 0.7) * head * 0.25 + vec3(1.5, 0.42, 0.07) * halo * 0.32 * vR.y) * fade * gain;
        // Cover in and about the core holds the streak's colour against bright sand.
        a = clamp((core * 0.75 + halo * 0.3 * vR.y) * fade * cover * min(gain, 1.0), 0.0, 0.85);
      } else if (kind < 1.5) {
        float len = vP.z, u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y));
        if (r > 3.0) discard;
        float k = len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0;
        float core = exp(-r * r * 1.2), halo = exp(-r * 1.3) * (1.0 - smoothstep(1.6, 3.0, r));
        float fade = mix(0.35, 1.0, k * k) * smoothstep(0.0, 0.25, k + step(len, 0.5));
        col = (burn(vR.x * mix(0.65, 0.95, k)) * core * 1.15 + vec3(1.6, 0.5, 0.1) * halo * 0.3) * fade * gain;
        a = core * fade * cover * min(gain, 1.0);
      } else if (kind < 2.5) {
        // A tongue of flame: narrow at the muzzle, opening quickly and fraying to a ragged point.
        float e = vP.x, y = vP.y;
        vec3 b = flashAt(vec2(e * 0.85, y * 0.5 + 0.5), mod(floor(seed * 97.0), 4.0));
        float n = texture2D(noise, vec2(e * 0.35 + seed * 7.0, y * 0.5 + seed * 3.0)).g;
        float n2 = texture2D(noise, vec2(e * 0.9 + seed * 5.0, y * 0.8 + seed * 11.0)).g;
        float prof = (0.08 + 0.85 * smoothstep(0.0, 0.3, e) * pow(max(1.0 - e, 0.0), 1.0)) * (0.4 + 1.2 * n);
        float yy = y + (n - 0.5) * 0.5 * e;
        float body = clamp(1.0 - abs(yy) / max(prof, 0.02), 0.0, 1.0);
        float spine = exp(-yy * yy * 40.0) * (1.0 - smoothstep(0.15, 0.7, e + (n2 - 0.5) * 0.4));
        float gone = smoothstep(0.35, 1.0, age);
        float t = sqrt(body) * (0.45 + 1.0 * b.r + (n2 - 0.5) * 1.1) * (1.0 - 0.55 * e);
        t = clamp(max(t, spine * 0.95) - gone * 0.6 * (1.3 - b.g), 0.0, 1.0) * (1.0 - smoothstep(0.8, 1.0, e));
        float den = smoothstep(0.1, 0.5, t);
        col = burn((0.3 + t * t * 0.85) * vR.x) * den * gain;
        a = den * cover * min(gain, 1.0);
      } else if (kind < 3.5) {
        // The glint of a strike, or a flash seen end-on: a small, lopsided, torn fleck of light.
        vec2 q = vP.xy;
        float r = length(q);
        vec3 b = flashAt(q * 0.42 + 0.5, 4.0 + mod(floor(seed * 97.0), 2.0));
        vec4 n = texture2D(noise, q * 0.45 + seed * 13.0);
        if (r > 1.0) discard;
        float gone = smoothstep(0.2, 1.0, age);
        vec2 o = q - vec2(0.12, -0.08);
        float heart = exp(-dot(o * vec2(1.0, 1.7), o * vec2(1.0, 1.7)) * 16.0);
        float t = clamp(heart * (0.6 + 0.8 * n.g) + (b.r - 0.45) * 0.9 * (1.0 - smoothstep(0.2, 0.8, r)) + (n.r - 0.55) * 0.8 * (1.0 - r) - gone * 0.5, 0.0, 1.0);
        float den = smoothstep(0.12, 0.6, t);
        col = burn((0.35 + t * 0.75) * vR.x) * den * gain;
        a = den * cover * min(gain, 1.0);
      } else if (kind < 4.5) {
        // One diffuse puff of dust: dense near its root, opening and dissolving along its throw.
        vec2 q = vP.xy;
        float along = vR.w, u = q.x * 0.5 + 0.5;
        vec2 o = vec2(seed * 13.1, seed * 7.7);
        vec2 nc = vec2(q.x * 0.42 - age * 0.1, q.y * 0.4) + o;
        vec4 n1 = texture2D(noise, nc);
        vec4 n2 = texture2D(noise, nc * 1.9 + 0.37 + (n1.rg - 0.5) * 0.2);
        float wide = mix(0.5, 0.8, smoothstep(0.15, 0.7, u));
        float bend = (n1.g - 0.5) * 0.6 * u;
        float thrown = exp(-((q.y - bend) / wide) * ((q.y - bend) / wide) * 1.6) * smoothstep(0.05, 0.22, u) * (1.0 - smoothstep(0.25, 0.95, u)) * 1.5;
        float round0 = exp(-dot(q, q) * 3.2);
        float env = mix(round0, thrown, along);
        float loose = clamp(vR.y + age * 0.8, 0.0, 1.0);
        float torn = (n1.r - 0.5) * 2.2 + (n2.r - 0.5) * 1.2 + (n2.g - 0.5) * 0.6;
        float body = max(0.0, env * 1.2 + torn * 0.85 * smoothstep(0.0, 0.4, env) - 0.2 - loose * 0.4 * (1.1 - n1.r * 0.7));
        body = body * (0.5 + 1.0 * smoothstep(0.0, 0.8, body));
        float edge = (1.0 - smoothstep(0.65, 1.0, abs(q.y))) * (1.0 - smoothstep(0.75, 1.0, abs(q.x))) * mix(1.0 - smoothstep(0.6, 1.0, length(q)), 1.0, along);
        a = min((1.0 - exp(-body * gain * 1.6)) * edge * smoothstep(-1.2, 0.3, vL.w), 0.85);
        if (a < 0.004) discard;
        // Lit much as the ground it came from, so that it keeps the ground's colour.
        float grey = 1.0 - smoothstep(0.45, 0.65, sunCol.r);
        float lum = dot(ambCol, vec3(0.333));
        vec3 amb = mix(ambCol, lum * vec3(1.12, 0.98, 0.8), 0.6 + grey * 0.3);
        float lit = 0.62 + dot(q, vL.xy) * 0.15 + (n1.r - 0.5) * 0.55 + (n2.r - 0.5) * 0.4;
        vec3 light = (amb * 0.85 + sunCol * lit) * mix(vec3(0.95, 0.92, 0.84), vec3(1.1, 1.03, 0.95), grey);
        float shade = mix(0.92, 1.06, mix(0.6, smoothstep(0.1, 0.4, u + (n1.r - 0.5) * 0.3), along)) * cover;
        gl_FragColor = vec4(clamp(mix(vE * light * shade, fogCol, fog), 0.0, 8.0), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      } else {
        float over = max(max(-vP.x, vP.x - vP.z), 0.0);
        float r = length(vec2(over, vP.y));
        a = clamp((1.0 - smoothstep(0.3, 1.4, r)) * gain, 0.0, 1.0);
        if (a < 0.01) discard;
        gl_FragColor = vec4(clamp(mix(vE * (ambCol * 0.85 + sunCol * 0.6), fogCol, fog), 0.0, 8.0), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }
      col = clamp(col, 0.0, 12.0); a = clamp(a, 0.0, 1.0);
      if (a < 0.003 && max(col.r, max(col.g, col.b)) < 0.003) discard;
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  let noiseTex = null;
  /** Tileable noise: R soft billows, G sharper strands, B fine grain. */
  function noise(THREE) {
    if (noiseTex) return noiseTex;
    const N = 128, data = new Uint8Array(N * N * 4);
    let s = 174;
    const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const layer = (n) => {
      const g = new Float32Array(n * n); for (let i = 0; i < n * n; i++) g[i] = R();
      return (x, y) => {
        const fx = (x / N) * n, fy = (y / N) * n, ix = Math.floor(fx), iy = Math.floor(fy);
        let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
        const x1 = (ix + 1) % n, y0 = (iy % n) * n, y1 = ((iy + 1) % n) * n;
        const a = g[y0 + ix] + (g[y0 + x1] - g[y0 + ix]) * u, b = g[y1 + ix] + (g[y1 + x1] - g[y1 + ix]) * u;
        return a + (b - a) * v;
      };
    };
    const A = [layer(4), layer(8), layer(16), layer(32)], B = [layer(8), layer(16), layer(32), layer(64)], C = layer(64);
    const put = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      data[i] = put((A[0](x, y) * 0.45 + A[1](x, y) * 0.28 + A[2](x, y) * 0.17 + A[3](x, y) * 0.1 - 0.5) * 2.2 + 0.5);
      data[i + 1] = put((B[0](x, y) * 0.3 + B[1](x, y) * 0.3 + B[2](x, y) * 0.25 + B[3](x, y) * 0.15 - 0.5) * 2.6 + 0.5);
      data[i + 2] = put(C(x, y)); data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    return (noiseTex = t);
  }

  // ---------- hulls ----------
  const isHull = (v) => !!v && !!v.obj && !!v.drive && v.obj.visible !== false && !(v.info && v.info.infantry);
  const scaleOf = (o) => (o.scale && o.scale.x) || 1;

  /** A spot on a hull, kept in the hull's own frame so that it goes where the hull goes. */
  function hold(v, h) {
    const o = v.obj, sc = scaleOf(o), c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    const dx = (h.x - o.position.x) / sc, dz = (h.z - o.position.z) / sc;
    return { v, x: dx * c - dz * s, y: (h.y - o.position.y) / sc, z: dx * s + dz * c, nx: h.nx * c - h.nz * s, ny: h.ny, nz: h.nx * s + h.nz * c, size: h.size };
  }
  function place(H, out) {
    const o = H.v.obj, sc = scaleOf(o), c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    out.x = o.position.x + (H.x * c + H.z * s) * sc; out.y = o.position.y + H.y * sc; out.z = o.position.z + (H.z * c - H.x * s) * sc;
    out.nx = H.nx * c + H.nz * s; out.ny = H.ny; out.nz = H.nz * c - H.nx * s; out.size = H.size;
    return out;
  }

  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]], CELL = 0.25; // as in js/fp/smallarms.js
  /** The outermost plate of the hull drawn in flight, seen from each side. */
  function skinOf(o) {
    const K = o.crowd && o.crowd.K, g = K && K.parts && K.parts[0] && K.parts[0].geo;
    if (!g || !D.FPSmallArms || !D.FPSmallArms.skinOf) return null;
    if (K.airSkin === undefined) {
      const children = [{ isLOD: true, levels: [{ object: { geometry: g } }] }];
      for (const q of K.parts.slice(1)) {
        const t = q.path && q.path.length && o.children[q.path[0]];
        if (t && q.geo) children.push({ name: 'turret', position: t.position, children: [{ isLOD: true, levels: [{ object: { geometry: q.geo } }] }] });
      }
      K.airSkin = D.FPSmallArms.skinOf({ userData: { key: 'air:' + K.type + ':' + K.owner, len: K.info.len, half: K.info.half, height: K.info.height }, children }) || null;
    }
    return K.airSkin;
  }

  /** Up to `n` spots walked across the side of hull `v` that faces `from`, held in its frame. */
  function plate(v, from, n) {
    if (!isHull(v) || !ok(from)) return null;
    // The model's own size: in flight v.info is already enlarged.
    const o = v.obj, U = o.userData || {}, I = U.len ? U : v.info || U;
    const len = I.len || (I.radius || 2.5) * 1.8, half = I.half || I.tread || (I.radius || 2.5) * 0.6, top = I.height || 2.6;
    const c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    let fx = (from.x - o.position.x) * c - (from.z - o.position.z) * s, fz = (from.x - o.position.x) * s + (from.z - o.position.z) * c;
    const fl = Math.hypot(fx, fz);
    if (!(fl > 0.5)) return null;
    fx /= fl; fz /= fl;
    const wx = Math.abs(fx) ** 3 * 1.4, wz = Math.abs(fz) ** 3, flank = rand() < wx / (wx + wz + 1e-9);
    const sx = flank ? Math.sign(fx) : 0, sz = flank ? 0 : Math.sign(fz) || -1;
    let nx = sx * 0.75 + fx * 0.25, nz = sz * 0.75 + fz * 0.25;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const reach = flank ? len * 0.3 : half * 0.55;
    const a0 = Math.max(-reach, Math.min(reach, rnd(reach * 0.6) + (flank ? fz : fx) * reach * 0.4));
    // High on the plate, where the air sees it.
    const y0 = Math.max(0.6, top * rr(0.42, 0.66)), walk = (a0 > 0 ? -1 : 1) * rr(0.35, 0.8) * Math.min(1, len / 6), climb = rnd(0.2);
    const out = [], put = (x, y, z) => out.push({ v, x: x + sx * 0.08, y, z: z + sz * 0.08, nx, ny: 0.3, nz, size: 1 });
    const K = skinOf(o), side = flank ? (sx > 0 ? 0 : 1) : sz < 0 ? 2 : 3;
    if (K && K.good[side].length > 6) {
      const L = K.good[side], g = K.G[side], nu = K.nu, sg = SIDES[side][0] + SIDES[side][1];
      // The outermost of a few cells near the chosen spot.
      let j = -1, bs = -1e9;
      for (let k = 0; k < 10; k++) {
        const q = L[Math.floor(rand() * L.length)];
        const score = g[q] * 0.8 - Math.abs(((q % nu) + 0.5) * CELL - K.ext - a0) * 0.6 - Math.abs((Math.floor(q / nu) + 0.5) * CELL - y0) * 1.5;
        if (score > bs) { bs = score; j = q; }
      }
      const u0 = j % nu, w0 = Math.floor(j / nu), dir = ((u0 + 0.5) * CELL - K.ext > 0 ? -1 : 1) * Math.abs(walk);
      for (let i = 0; i < n; i++) {
        let u = u0 + Math.round((dir * i) / CELL), w = w0 + Math.round((climb * i + (i ? rnd(0.15) : 0)) / CELL);
        if (u < 0 || w < 1 || u >= nu || w >= K.nv || Math.abs(g[w * nu + u] - g[j]) > 0.7) { u = u0; w = Math.max(1, w0 - (i % 2)); if (g[w * nu + u] < -1e8) w = w0; }
        const d = g[w * nu + u] * sg, al = (u + 0.5) * CELL - K.ext + rnd(0.1), y = (w + 0.5) * CELL + rnd(0.1);
        if (flank) put(d, y, al); else put(al, y, d);
      }
      return out;
    }
    const cast = D.FPWW1 && D.FPWW1.partAt && v.u && U.nation;
    for (let i = 0; i < n; i++) {
      let al = Math.max(-reach, Math.min(reach, a0 + walk * i + rnd(0.1))), y = Math.max(0.5, Math.min(top * 0.78, y0 + climb * i + rnd(0.08)));
      let lx = flank ? sx * half * 0.9 : al, lz = flank ? al : sz * len * 0.45;
      if (cast) {
        const d = [-sx, 0, -sz];
        let h = null, ro;
        for (let k = 0; k < 4 && !h; k++) {
          ro = flank ? [sx * 12, y, al] : [al, y, sz * 12];
          h = D.FPWW1.partAt(o, v.u.type, ro, d);
          if (h && !(h.t > 0)) h = null;
          if (!h) { al *= 0.5; y = Math.max(0.6, y * 0.8); }
        }
        if (h) { lx = ro[0] + d[0] * h.t; lz = ro[2] + d[2] * h.t; }
        else if (out.length) { out.push(Object.assign({}, out[0], { y: out[0].y - 0.15 * i })); continue; }
      }
      put(lx, y, lz);
    }
    return out;
  }

  // ---------- men ----------
  function squadOf(v) {
    const C = v && v.obj && v.obj.crowd, S = C && C.fight;
    return S && S.Q && S.men && S.men.length && !S.dead && D.AirFight && D.AirFight.on !== false && S.men[0].c ? S : null;
  }
  /** A point of man `i` of squad view `v`, given in his own frame, in the world. */
  function onMan(v, S, i, a, cam, out) {
    const M = S.men[i], C = v.obj.crowd, o = v.obj.position;
    const F = M.drawn;
    if (F) {
      out.x = F[0] * a[0] + F[4] * a[1] + F[8] * a[2] + F[12];
      out.y = F[1] * a[0] + F[5] * a[1] + F[9] * a[2] + F[13];
      out.z = F[2] * a[0] + F[6] * a[1] + F[10] * a[2] + F[14];
      return out;
    }
    const P = S.Q.men[i], m = C.men && C.men[i];
    const grow = cam ? 1 + 0.7 * clamp01((Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z) - 70) / 300) : 1;
    const k = (C.s || 1.35) * ((m && m.k) || 1) * grow, c = Math.cos(M.yaw), s = Math.sin(M.yaw);
    out.x = o.x + P.ox + (P.dx || 0) + M.ex + M.sx + (a[0] * c + a[2] * s) * k;
    out.y = (M.gy || 0) + a[1] * k;
    out.z = o.z + P.oz + (P.dz || 0) + M.ez + M.sz + (a[2] * c - a[0] * s) * k;
    return out;
  }
  const J = [0, 0, 0];
  function chestOf(v, S, i, cam) {
    const M = S.men[i], j = D.AirFight.joints ? D.AirFight.joints(M) : null;
    if (j && j.head && j.hip) for (let k = 0; k < 3; k++) J[k] = j.head[k] * 0.6 + j.hip[k] * 0.4;
    else { J[0] = 0; J[1] = M.c.head * 0.6 + M.c.hip * 0.4; J[2] = 0; }
    return onMan(v, S, i, J, cam, {});
  }
  function tipOf(v, S, i, cam) {
    const M = S.men[i], j = (M.c.sh || (M.c.way && M.u < 1)) && D.AirFight.joints ? D.AirFight.joints(M) : null;
    return onMan(v, S, i, (j && j.tip) || (M.acting && M.base ? M.base : M.c).tip, cam, {});
  }
  /** Whether a man has his rifle up to fire. */
  const aiming = (M) => M.S.mode === 'fight' && !M.acting && !(M.hug > 0) && !(M.u > 0 && M.u < 1) && M.c && M.c.name !== 'duck' && !M.c.sh && !!M.c.tip;

  const GAS = [0.55, 0.45, 0.35], FUME = [0.32, 0.28, 0.24], WAKE = [0.55, 0.5, 0.45];
  const NONE = [0, 0, 0], CALM = { x: 0, z: 0 };

  /**
   * host: { budget, groundAt, dust() -> rgb, guns (of D.FPAirGuns), wind,
   *         world() -> { units, remains, camera, terrain }, game() }.
   */
  function create(THREE, group, shared, host) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const spec = ['iA', 'iB', 'iC', 'iD', 'iE'], arr = {};
    for (const k of spec) {
      arr[k] = new Float32Array(MAX * 4);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, noise: { value: noise(THREE) },
      sunDir: shared.sunDir || { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() }, flash: { value: null } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    // In the scene from the start, so that its shader is compiled with the view.
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'airrounds';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);

    const world = host.world || (() => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null));
    const gameOf = host.game || (() => (D.Loop && D.Loop.game) || null);
    const wind = host.wind || CALM;
    const list = [], shots = [], queue = [], mates = [], flown = new Map(), live = new Map();
    const kept = new Float32Array(600 * 12);
    const stats = { tracers: 0, thinned: 0, shells: 0, joined: 0, sparks: 0, kicks: 0, flashes: 0, mates: 0 };
    let cam = { x: 0, y: 0, z: 0 }, load = 0, fire = 0, zoom = 1, nKept = 0, m = 0, burst = null, last = null, liveAt = -1, frame = 0;
    let heard = new WeakSet();
    const api = { mesh, list, shots, flown, stats, seq: 0, last: null };

    /** Distance as it looks through the zoom. */
    const far = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom;
    /** How much of each effect is kept in a crowded fight. */
    const room = () => Math.max(0.3, 1 / (1 + Math.max(0, load - 8) / 22)) * (0.55 + 0.45 * host.budget());
    const grow = (d) => 1 + Math.min(0.6, Math.max(0, d - 45) / 220);
    const ground = (x, z, fb) => host.groundAt(x, z, fb);
    const bedAt = (x, z) => {
      if (host.bed) return host.bed(x, z);
      const W = world();
      return D.AirDust && D.AirDust.groundOf ? D.AirDust.groundOf(gameOf(), W && W.terrain, x, z, null) : 'sand';
    };

    const add = (kind, x, y, z, o) => {
      if (list.length >= MAX - 200 || !fin(x + y + z)) return null;
      const p = { kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        pull: 0.8, cover: 0.6, drag: 0, grav: 0, g: -1e5, seed: rand(), hold: 0.45, col: NONE, c1: null, rate: 0, loose: 0, blow: 0, rise: 0, on: null, off: 0, key: 0 };
      Object.assign(p, o);
      list.push(p);
      return p;
    };
    const spark = (x, y, z, vx, vy, vz, life, w, g, k) => add(SPARK, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.65, l0: rr(0.03, 0.045), life, gain: k * rr(0.8, 1.2), heat: rr(0.95, 1.2), cool: 0.55, drag: rr(2, 3.2), grav: 11, g, cover: 0.6, hold: 0.5, pull: 1.0 });
    const puff = (x, y, z, o) => add(DUST, x, y, z, Object.assign({ heat: Math.floor(rand() * 16), rate: 8, drag: 6, cover: 1, hold: 0.25, pull: 0.8, l0: 1.4, l1: 1.1, blow: 0.5 }, o, { age: -(o.wait || 0) }));

    // ---------- who fired at whom ----------
    /** The event of the simulation behind a round drawn from a to b. */
    function eventOf(a, b, kind, W) {
      const g = gameOf(), F = g && g.fx;
      if (!F || !W || !W.units) return null;
      let best = null, bs = 30;
      for (let i = 0; i < F.length; i++) {
        const f = F[i];
        if (f.type !== 'tracer' || (f.wk || 'bullet') !== kind || heard.has(f)) continue;
        const v = W.units.get(f.src);
        if (!v || !v.obj) continue;
        const man = D.AirBerth && v.info && v.info.infantry ? D.AirBerth.shiftOf(v) : null;
        const da = Math.hypot(v.obj.position.x + (man ? man.x : 0) - a.x, v.obj.position.z + (man ? man.z : 0) - a.z);
        if (da > 9) continue;
        const at = D.AirBerth && D.AirBerth.live() ? D.AirBerth.shotAt(f.x1, f.y1) : null;
        const db = Math.hypot(f.x1 * TILE + (at ? at.x : 0) - b.x, f.y1 * TILE + (at ? at.z : 0) - b.z);
        if (da * 2 + db < bs) { bs = da * 2 + db; best = f; }
      }
      if (best) heard.add(best);
      return best;
    }
    function unitAt(W, mx, my) {
      const man = D.AirBerth && D.AirBerth.live() ? D.AirBerth.squadAt(mx, my) : null;
      if (man) return man;
      const at = (w) => w && w.u && Math.abs(w.u.x - mx) < 0.25 && Math.abs(w.u.y - my) < 0.25;
      for (const w of W.units.values()) if (at(w)) return w;
      // Killed by this very shot.
      const R = W.remains || [];
      for (let i = R.length - 1; i >= 0; i--) if (!R[i].man && R[i].age < 2 && at(R[i].v)) return R[i].v;
      return null;
    }
    function squadAt(W, x, z) {
      let best = null, bd = 3;
      for (const w of W.units.values()) {
        if (!w.info || !w.info.infantry || !w.obj) continue;
        const man = D.AirBerth && D.AirBerth.live() ? D.AirBerth.shiftOf(w) : null;
        const d = Math.hypot(w.obj.position.x + (man ? man.x : 0) - x, w.obj.position.z + (man ? man.z : 0) - z);
        if (d < bd) { bd = d; best = w; }
      }
      return best;
    }

    // ---------- rounds without a shell ----------
    /** Round `i` of a burst from a to b will arrive at `end` in `dur` seconds. */
    function round(end, a, b, kind, hit, i, dur, lit, eye) {
      cam = eye;
      if (i === 0) {
        burst = null;
        if (!ok(a) || !ok(b)) return;
        const W = world(), f = eventOf(a, b, kind, W);
        const src = f ? W.units.get(f.src) : null, tgt = f ? unitAt(W, f.x1, f.y1) : null;
        let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
        const hl = Math.hypot(dx, dz) || 1, fx = dx / hl, fz = dz / hl;
        const B = (burst = { a: copy(a), dx, dy, dz, fx, fz, src, kind, hit, light: !!(src && src.info && src.info.infantry), spots: null, kicks: null, to: null, sizes: null, mine: false, held: null, man: null });
        const d = far(b.x, b.y, b.z);
        if (kind === 'rocket') {
          if (hit === 'armor') {
            if (end.airFrom && host.guns) {
              const v = D.FPAirGuns.hullAt(end.x + fx * 1.4, end.z + fz * 1.4, 2.5, W && W.units, W && W.remains);
              const h = v && D.FPAirGuns.strike(v, a, false);
              if (h) { B.held = hold(v, h); B.to = copy(h); }
            }
          } else B.to = { x: end.x, y: ground(end.x, end.z, end.y - 1.2) + LOW, z: end.z };
        } else if (kind === 'bullet') {
          if (hit === 'armor') {
            const v = isHull(tgt) ? tgt : f ? null : W && D.FPAirGuns.hullAt(b.x + fx * 1.4, b.z + fz * 1.4, 2.5, W.units, W.remains);
            B.spots = v ? plate(v, a, 3) : null;
            if (B.spots) { B.mine = true; B.to = copy(place(B.spots[0], {})); }
          } else {
            B.mine = true;
            const lead = Math.floor(rand() * 3);
            B.sizes = [0, 1, 2].map((j) => (j === lead ? rr(1.1, 1.3) : rr(0.7, 1.0)));
            let cx = b.x, cz = b.z, L;
            const sg = rand() < 0.5 ? -1 : 1;
            if (hit === 'soft') {
              const w = tgt && tgt.info && tgt.info.infantry ? tgt : !f && W && W.units ? squadAt(W, b.x, b.z) : null;
              const S = squadOf(w);
              if (S) {
                w.airTurn = ((w.airTurn || 0) + 1 + Math.floor(rand() * 2)) % 997;
                B.man = chestOf(w, S, w.airTurn % S.men.length, cam);
                if (D.AirTrigger && !D.AirTrigger.off) { B.trigMan = w.airTurn % S.men.length; B.trigTo = w; }
                if (ok(B.man)) { cx = B.man.x; cz = B.man.z; } else B.man = null;
              }
              // Rounds kick up the ground close about the man, never on him.
              L = [[rr(-0.9, 0.5), sg * rr(0.6, 1.0)], [rr(0.2, 1.2), sg * rr(1.0, 1.6)], [rr(0.3, 2.0), -sg * rr(0.8, 1.8)]];
            } else {
              const s1 = rr(0.4, 1.2), s2 = s1 + (s1 < 0.8 ? rr(0.9, 1.6) : rr(0.4, 0.9)), sw = rnd(0.5);
              L = [[0, 0], [s1, sw + rnd(0.4)], [s2, sw * 2 + rnd(0.5)]];
            }
            B.kicks = L.map(([al, sd]) => ({ x: cx + fx * al - fz * sd, z: cz + fz * al + fx * sd }));
            B.to = { x: B.kicks[0].x, y: ground(B.kicks[0].x, B.kicks[0].z, b.y - 1) + 0.1, z: B.kicks[0].z };
          }
        }
        B.d = d;
        last = B;
        const to = B.to || copy(end);
        api.seq++;
        api.last = { to, strike: B.mine || B.held ? to : null, B };
        if (B.light && D.AirTrigger && !D.AirTrigger.off && squadOf(src)) D.AirTrigger.take(B, squadOf(src), B.trigTo || tgt, to, dur, trig, f, gameOf());
        if (lit) {
          // In a thick fight fewer of the rounds burn.
          const keep = kind === 'rocket' ? 1 : Math.max(0.55, 1 - Math.max(0, fire - 6) / 30);
          fire += 1;
          if (keep < 1 && rand() > keep) stats.thinned++;
          else {
            const K = LOOK[kind] || LOOK.bullet;
            stats.tracers++;
            const from = B.light && squadOf(src) && D.AirFight.bore && D.AirFight.bore(src, B.trig >= 0 ? B.trig : D.AirShock ? D.AirShock.shooter(squadOf(src)) : 0, tip);
            const tr = { a: ok(from) ? copy(from) : B.a, b: to, held: B.held || (B.spots && B.spots[0]), dur, t: 0, K, tail: Math.min(K.most, (l / dur) * K.tail * rr(0.7, 1.3)) / l * dur, gain: K.gain * rr(0.75, 1.15) * (0.7 + 0.3 * keep), core: K.core * rr(0.85, 1.15) };
            if (B.trig < 0) B.trigW.tr = tr; else shots.push(tr);
          }
        }
      }
      if (burst) end.air = { B: burst, i };
    }

    // ---------- firing ----------
    const tip = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
    /** The end of a barrel now: a vehicle's gun, or the rifle of man `on.i`. */
    function tipOfGun(on) {
      if (on.v) return D.AirFight.bore(on.v, on.i, tip);
      on.updateWorldMatrix(true, false);
      const e = on.matrixWorld.elements;
      tip.x = e[12]; tip.y = e[13]; tip.z = e[14];
      return tip;
    }
    function flash(x, y, z, dx, dy, dz, size, gain, gun) {
      const L = size * rr(0.88, 1.12), W = L * rr(0.34, 0.42), life = rr(0.065, 0.085), g = gain * rr(0.85, 1.1), man = !!(gun && gun.v);
      stats.flashes++;
      const back = man ? 0.06 : 0;
      add(TONGUE, x - dx * back, y - dy * back, z - dz * back, { ax: dx, ay: dy, az: dz, s0: W, s1: W * 1.08, l0: L, l1: L * 1.08, life, gain: g, heat: 1.0, cool: 0.3, cover: 0.8, pull: man ? 0.5 : 1.0, hold: 0.5, on: gun, off: -back });
      // Seen end-on, a compact burst stands in for the tongue.
      const ex = x - cam.x, ey = y - cam.y, ez = z - cam.z, along = (ex * dx + ey * dy + ez * dz) / (Math.hypot(ex, ey, ez) || 1);
      if (Math.abs(along) < 0.55) return;
      const f = L * 0.2, R = L * 0.45;
      add(GLINT, x + dx * f, y + dy * f, z + dz * f, { ax: dx, ay: dy, az: dz, s0: R, s1: R * 1.1, l0: 1, l1: 1, life, gain: g * 0.9, heat: 1.0, cool: 0.3, cover: 0.75, pull: man ? 0.5 : 1.0, hold: 0.5, on: gun, off: f });
    }
    /** Seat a flash on the barrel of man `i` as he is drawn. False when his rifle points elsewhere. */
    function seated(v, i, dx, dy, dz, size, gain, strict) {
      const on = { v, i }, t = D.AirFight.bore && D.AirFight.bore(v, i, tip);
      if (!t || !ok(t)) return false;
      const agree = t.dx * dx + t.dy * dy + t.dz * dz;
      if (strict && agree < 0.75) return false;
      if (agree > 0.6) flash(t.x, t.y, t.z, t.dx, t.dy, t.dz, size, gain, on);
      else flash(t.x, t.y, t.z, dx, dy, dz, size, gain, null);
      return true;
    }

    /** A gun firing from p along dir. `light` for a man on foot. */
    function muzzle(p, dir, kind, light, eye) {
      cam = eye;
      if (!ok(p)) return;
      let dx = dir.x, dy = dir.y || 0, dz = dir.z, B = null;
      if (last && Math.abs(last.a.x - p.x) + Math.abs(last.a.y - p.y) + Math.abs(last.a.z - p.z) < 0.05) {
        B = last;
        const t = B.to;
        if (t) { dx = t.x - p.x; dy = t.y - p.y; dz = t.z - p.z; } else { dx = B.dx; dy = B.dy; dz = B.dz; }
      }
      last = null;
      if (B && B.trig < 0) { if (B.trigW.state === 'wait') B.trigW.flash = { p: copy(p), dir: { x: dir.x, y: dir.y, z: dir.z }, kind, light }; return; }
      const dl = Math.hypot(dx, dy, dz);
      if (!(dl > 1e-3) || !fin(dl)) return;
      dx /= dl; dy /= dl; dz /= dl;
      const d = far(p.x, p.y, p.z), rm = room(), heavy = kind === 'rocket';
      const size = (heavy ? 1.7 : light ? 0.95 : 1.7) * grow(d), gain = (heavy ? 1.15 : 1.05) * (0.7 + 0.3 * rm);
      let { x, y, z } = p; const src = B && B.src;
      let gun = null;
      if (!light && src && src.parts && src.parts.muzzle && src.parts.muzzle.updateWorldMatrix) {
        const t = tipOfGun(src.parts.muzzle);
        if (Math.abs(t.x - x) + Math.abs(t.y - y) + Math.abs(t.z - z) < 0.1) gun = src.parts.muzzle;
      }
      if (light && squadOf(src) && seated(src, B.trig >= 0 ? B.trig : D.AirShock ? D.AirShock.shooter(squadOf(src)) : 0, dx, dy, dz, size, gain, false)) { x = tip.x; y = tip.y; z = tip.z; }
      else flash(x, y, z, dx, dy, dz, size, gain, gun);
      load += 0.5;
      // The later rounds of a machine gun's burst, in step with their strikes.
      if (!light && !heavy && queue.length < 120 && (rm > 0.5 || rand() < rm)) for (let i = 1; i < 3; i++) queue.push({ t: i * GAP, x, y, z, dx, dy, dz, size, gain, gun });
      if (light && src && d < 220 && mates.length < 60 && (rm > 0.6 || rand() < rm * 0.8)) {
        const S = squadOf(src);
        const was = mates.findIndex((q) => q.S === S);
        if (was >= 0) mates.splice(was, 1);
        if (S && S.men.length > 1) mates.push({ v: src, S, t: 2.2, dx, dy, dz, size: size * 0.85, gain: gain * 0.9, was: S.men.map((M) => M.kick), by: B.trig });
      }
      // A scrap of smoke that stalls and lifts away.
      if (d > 200 || (!heavy && rand() > rm * 0.7)) return;
      const G = host.dust(), c0 = mixc(GAS, G, 0.4), s = heavy ? 1.7 : light ? 0.8 : 1;
      for (let i = 0, n = heavy ? 3 : 1; i < n; i++) {
        const sp = rr(2, 6) * s, o = (0.3 + i * 0.6) * s;
        puff(x + dx * o, y + dy * o, z + dz * o, { vx: dx * sp + rnd(1), vy: rr(0.3, 1.2), vz: dz * sp + rnd(1), ax: dx, ay: 0.2, az: dz, drag: 5, rise: 1.2, life: rr(0.7, 1.1) * (heavy ? 1.3 : 1),
          s0: 0.3 * s, s1: rr(0.8, 1.1) * s, gain: (heavy ? 0.3 : 0.22) * (0.6 + 0.4 * rm), col: c0, c1: mixc(GAS, G, 0.6), loose: 0.6, l0: 1.5, l1: 1.15, wait: 0.02 + i * 0.03, blow: 0.8, g: ground(x, z, y - 1.5) - 0.3 });
      }
      // The blast of an anti-tank rifle fired low lifts dust off the ground.
      if (heavy) {
        const g = ground(x, z, y - 1.5);
        if (y - g < 1.4) for (let i = 0; i < 2; i++) {
          const sg = i ? 1 : -1, ox = dx - dz * sg * 0.7, oz = dz + dx * sg * 0.7;
          puff(x + dx * 0.6, g + 0.35, z + dz * 0.6, { vx: ox * 6, vy: 0.8, vz: oz * 6, ax: ox, ay: 0, az: oz, drag: 5, life: rr(0.7, 1.0), s0: 0.4, s1: rr(1.0, 1.3), gain: 0.35, col: mulc(G, 0.85), loose: 0.5, g, l0: 1.5 });
        }
      }
    }

    // ---------- strikes ----------
    function glance(h, B, k) {
      let nx = h.nx, ny = h.ny, nz = h.nz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const d = far(h.x, h.y, h.z), rm = room(), big = 1 + (grow(d) - 1) * 0.7;
      const g = ground(h.x, h.z, h.y - 1.5), px = h.x + nx * 0.15, py = h.y + ny * 0.15, pz = h.z + nz * 0.15;
      const dn = B.dx * nx + B.dy * ny + B.dz * nz;
      let rx = B.dx - 2 * dn * nx, ry = B.dy - 2 * dn * ny, rz = B.dz - 2 * dn * nz;
      let tx = -nz, tz = nx; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const kick = rnd(0.9);
      rx = rx * 0.6 + nx * 0.6 + tx * kick; ry = ry * 0.5 + rr(0.3, 1.0); rz = rz * 0.6 + nz * 0.6 + tz * kick;
      const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
      stats.sparks++;
      add(GLINT, px, py, pz, { s0: 0.34 * k * big, s1: 0.4 * k * big, l0: 0, l1: 0, life: 0.05, gain: 0.85 * (0.7 + 0.3 * rm), heat: 1.0, cool: 0.5, cover: 0.6, pull: 1.6, hold: 0.3 });
      const n = Math.max(2, Math.round(8 * k * rm * (d > 200 ? 0.35 : d > 110 ? 0.6 : 1)));
      const plate = [nx, ny, nz]; // for js/fp/airsparks.js
      for (let i = 0; i < n; i++) {
        const slow = i % 4 === 3;
        let vx, vy, vz;
        if (slow || i % 4 === 2) { const a = rand() * TAU, o = rr(0.3, 1.0); vx = tx * Math.cos(a) + nx * o; vy = Math.sin(a) * 0.7 + 0.5; vz = tz * Math.cos(a) + nz * o; }
        else { vx = rx + rnd(0.45); vy = ry + rnd(0.4); vz = rz + rnd(0.45); }
        const out = vx * nx + vz * nz;
        if (out < 0.15) { vx += nx * (0.2 - out); vz += nz * (0.2 - out); }
        const sp = (slow ? rr(4, 7) : rr(10, 18)) / (Math.hypot(vx, vy, vz) || 1);
        const q = spark(px, py, pz, vx * sp, vy * sp, vz * sp, slow ? rr(0.3, 0.5) : rr(0.14, 0.28), (slow ? 0.026 : 0.03) * big, g, 1.15);
        if (q) q.plate = plate;
      }
      if (d < 120 && rand() < rm * 0.35) {
        puff(h.x + nx * 0.4, h.y + 0.2, h.z + nz * 0.4, { vx: nx * 3, vy: 1.5, vz: nz * 3, ax: nx, ay: 0.5, az: nz, drag: 5, rise: 1, life: rr(0.45, 0.7), s0: 0.3, s1: rr(0.8, 1.1) * k, gain: 0.28, col: FUME, c1: mixc(FUME, host.dust(), 0.5), loose: 0.7, pull: 1.4 });
      }
    }

    function earth(x, z, B, k) {
      const g = ground(x, z, 0), d = far(x, g, z), rm = room();
      const S = BEDS[bedAt(x, z)] || BEDS.sand, G = host.dust();
      const tone = rr(0.9, 0.98), body = [G[0] * S.tint[0] * tone, G[1] * S.tint[1] * tone, G[2] * S.tint[2] * tone];
      const root = [body[0] * 0.8, body[1] * 0.76, body[2] * 0.72];
      const s = k * (1 + (grow(d) - 1) * 0.8) * rr(0.9, 1.15), fx = B.fx, fz = B.fz;
      // Thrown up and onward along the line of fire, each kick leaning a little its own way.
      const side = rnd(0.3), ax = fx - fz * side, az = fz + fx * side, up = rr(0.45, 0.75) * S.up;
      const a = S.dust * (0.65 + 0.35 * rm), life = 0.8 + 0.2 * rm, sp = rr(2, 3.5) * s;
      stats.kicks++;
      if (host.kick) { host.kick(x, g, z, ax * sp * 0.4, rr(3, 5) * S.up, az * sp * 0.4, s, a, rr(0.9, 1.4) * life); return; }
      puff(x, g + 0.3 * s, z, { vx: ax * sp, vy: sp * up, vz: az * sp, ax, ay: up, az, drag: 6, rise: -0.5, rate: 9, life: rr(0.9, 1.25) * life,
        s0: 0.85 * s, s1: rr(1.4, 1.7) * s * (0.8 + 0.2 * S.spread), gain: 1.8 * a, col: body, c1: body, cover: 1, g, l0: 1.8, l1: 1.5, loose: 0.0, blow: 0.6, hold: 0.35 });
      if (d < 90) for (let i = 0, n = Math.round(S.grains * 0.7 * rm); i < n; i++) {
        const v = rr(4, 7) * (0.6 + 0.4 * s), o = 0.5 * S.spread;
        add(GRAIN, x, g + 0.15, z, { vx: (ax * 0.9 + rnd(o)) * v, vy: (0.8 + rnd(0.25)) * v * S.up, vz: (az * 0.8 + rnd(o)) * v, s0: rr(0.025, 0.035), s1: 0.025, l0: 0.02, life: rr(0.4, 0.7), gain: 0.6, drag: 0.5, grav: 13, g, col: mulc(root, rr(0.7, 0.9)), hold: 0.7, pull: 0.5 });
      }
      for (let i = 0, n = Math.round(S.sparks * rm); i < n; i++) {
        const v = rr(8, 14);
        spark(x, g + 0.15, z, (fx * 0.8 + rnd(0.5)) * v, rr(0.2, 0.6) * v, (fz * 0.8 + rnd(0.5)) * v, rr(0.1, 0.2), 0.03, g, 1.0);
      }
    }

    const H0 = {};
    /** Whether the strike of round `p` is drawn here. */
    const takes = (p) => !!(p && p.air && p.air.B.mine);
    function hit(p, what, eye) {
      cam = eye;
      const { B, i } = p.air;
      if (B.d > 420) return;
      if (B.trigW && B.trigW.clGone) return;
      if (B.clHit) what = B.clHit;
      if (B.trigW && (B.trigW.t > 0 || B.trig < 0)) { if (B.trigW.state === 'wait') { B.trigW.strikes.push(p, what); return; } if (B.trigW.state === 'go' && !B.trigW.done) { trigLater.push({ t: B.trigW.t, p, what }); return; } }
      // A rifle's shot reads as one or two strikes, a machine gun's as three.
      if (i > 0) {
        if (B.kicks && what === 'soft' ? i === 1 || (B.light && rand() > 0.3 + 0.5 * room()) : B.light && i === 2) return;
        if (load > 40 && rand() < 0.6) return;
      }
      load += 0.5;
      const k = B.light ? 0.85 : 1;
      if (B.spots) { glance(place(B.spots[i] || B.spots[0], H0), B, k); return; }
      const q = B.kicks[i] || B.kicks[0];
      earth(q.x, q.z, B, (what === 'soft' ? k * 0.85 : k) * B.sizes[i]);
    }

    // ---------- shells ----------
    function shellOf(g, id) {
      if (liveAt !== frame) { liveAt = frame; live.clear(); for (const s of g.projectiles || []) live.set(s.id, s); }
      return live.get(id) || null;
    }
    const tickOf = () => (D.config && D.config.DT_SEC) || 0.05;
    const paceOf = (g) => Math.max(0.25, Math.min(3, Number(g.speedMult) || 1));
    function leftOf(F) {
      const s = F.s, tick = tickOf();
      if (F.sx !== s.x || F.sy !== s.y || F.sl !== s.life) { F.sx = s.x; F.sy = s.y; F.sl = s.life; F.left = D.FPRounds.timeLeft(s, 0, tick); }
      const alpha = host.alpha ? host.alpha() : clamp01(((D.Loop && D.Loop._accMs) || 0) / (tick * 1000));
      return Math.max(0, F.left - alpha * tick);
    }
    /** Where the older effects burst shell F, and where its drawn flight ends. */
    function aimShell(F) {
      const s = F.s, v = F.v;
      let x = s.tx * TILE, z = s.ty * TILE;
      if (v && v.drive && fin(v.drive.x + v.sx)) { x += v.drive.x - v.sx; z += v.drive.z - v.sz; }
      else if (v && D.AirBerth) { const man = D.AirBerth.shiftOf(v); if (man) { x += man.x; z += man.z; } }
      F.ox = x; F.oz = z;
      if (F.held) place(F.held, F.end);
      else { F.end.x = x; F.end.z = z; F.end.y = ground(x, z, F.m.y - 1.5) + LOW; }
    }
    function launch(s, p, heavy, g, W) {
      const R = D.FPRounds;
      if (!R || !s || g.replay || g.multiplayer || !(R.timeLeft(s, 0, tickOf()) >= 0)) return null;
      const v = !s.ground && s.targetId != null ? W.units.get(s.targetId) : null;
      if (!s.ground && s.targetId != null && !v) return null; // a building, or out of sight
      if (v && !(v.info && v.info.infantry) && !isHull(v)) return null;
      const F = { s, v, g, held: null, m: copy(p), end: {}, ox: 0, oz: 0, sx: NaN };
      aimShell(F);
      if (isHull(v)) {
        const h = D.FPAirGuns.strike(v, p, !!heavy);
        if (!h) return null;
        F.held = hold(v, h);
        aimShell(F);
      }
      F.f = R.begin(F.m, F.end, heavy, (x, z) => ground(x, z, -1e4));
      F.f.end = F.end;
      F.fresh = true;
      return F;
    }

    /** Shell `id` is drawn at p this frame by the older effects. */
    function shell(id, p, heavy, eye) {
      cam = eye;
      if (!ok(p)) return;
      let F = flown.get(id);
      if (!F) {
        const g = gameOf(), W = world();
        F = (g && W && W.units && launch(shellOf(g, id), p, heavy, g, W)) || { s: null, m: copy(p), end: copy(p), vx: 0, vy: 0, vz: 0, run: 0 };
        const K = heavy ? LOOK.heavy : LOOK.shell;
        Object.assign(F, { K, heavy: !!heavy, x: p.x, y: p.y, z: p.z, tail: K.tail * rr(0.8, 1.2), gain: K.gain * rr(0.85, 1.1), core: K.core * rr(0.9, 1.1), wake: 0, spent: false });
        flown.set(id, F);
        stats.shells++;
      }
      F.seen = true;
      if (F.s) aimShell(F);
      else { F.nx = p.x; F.ny = p.y; F.nz = p.z; }
    }
    function endShells() { for (const [id, F] of flown) { if (!F.seen) flown.delete(id); else F.seen = false; } }

    /** The spot chosen at launch for the round now bursting at p, or null. */
    function strike(p, kind, heavy) {
      if (kind === 'rocket') {
        const B = p.air && p.air.B;
        if (!B || !B.held) return null;
        stats.joined++;
        return place(B.held, {});
      }
      let best = null, bd = 4;
      for (const F of flown.values()) {
        if (!F.s || F.spent || F.heavy !== !!heavy) continue;
        if ((F.g.projectiles || []).includes(F.s)) continue;
        aimShell(F);
        const d = Math.hypot(F.ox - p.x, F.oz - p.z);
        if (d < bd) { bd = d; best = F; }
      }
      if (!best) return null;
      best.spent = true;
      if (!best.held) return null;
      if (host.guns && host.guns.source) host.guns.source(p);
      stats.joined++;
      return place(best.held, {});
    }

    // ---------- drawing ----------
    function put(ax, ay, az, aw, bx, by, bz, bw, c0, c1, c2, c3, d0, d1, d2, d3, col, g) {
      if (m >= MAX) return;
      const j = m++ * 4, { iA, iB, iC, iD, iE } = arr;
      iA[j] = ax; iA[j + 1] = ay; iA[j + 2] = az; iA[j + 3] = aw;
      iB[j] = bx; iB[j + 1] = by; iB[j + 2] = bz; iB[j + 3] = bw;
      iC[j] = c0; iC[j + 1] = c1; iC[j + 2] = c2; iC[j + 3] = c3;
      iD[j] = d0; iD[j + 1] = d1; iD[j + 2] = d2; iD[j + 3] = d3;
      iE[j] = col[0]; iE[j + 1] = col[1]; iE[j + 2] = col[2]; iE[j + 3] = g;
    }
    const streak = (F, tx, ty, tz, hx, hy, hz, k0, k1, gain) => put(hx, hy, hz, F.core, hx - tx, hy - ty, hz - tz, 1, STREAK, k0, k1, gain, F.K.px, F.K.halo, 0.6, 1, NONE, 0);
    const Q = { x: 0, y: 0, z: 0 };

    function update(dt, eye) {
      cam = eye;
      frame++;
      U.flash.value = D.FPGunfire ? D.FPGunfire.tex : null;
      const W = world(), e = W && W.camera && W.camera.projectionMatrix && W.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / BASE) : 1;
      load *= Math.exp(-dt * 1.2);
      fire *= Math.exp(-dt * 1.5);

      if (D.AirTrigger) {
        D.AirTrigger.bind(trig);
        D.AirTrigger.update(dt);
        for (let i = trigLater.length - 1; i >= 0; i--) { const q = trigLater[i]; if ((q.t -= dt) > 0) continue; if (q.f) { if (!q.f() && (q.n = (q.n || 0) + 1) < 10) continue; trigLater.splice(i, 1); continue; } trigLater.splice(i, 1); if (q.k) { host.guns.hit(place(q.p.air.B.held, {}), q.k, cam); continue; } const W = q.p.air.B.trigW; W.done = true; hit(q.p, q.what, cam); W.done = false; }
      }
      for (let i = queue.length - 1; i >= 0; i--) {
        const q = queue[i];
        if ((q.t -= dt) > 0) continue;
        queue.splice(i, 1);
        flash(q.x, q.y, q.z, q.dx, q.dy, q.dz, q.size, q.gain, q.gun);
      }
      // Each squadmate flashes as his rifle kicks.
      for (let i = mates.length - 1; i >= 0; i--) {
        const q = mates[i], S = q.S;
        if ((q.t -= dt) <= 0 || S.dead || squadOf(q.v) !== S) { mates.splice(i, 1); continue; }
        for (let j = q.by > 0 ? 0 : 1; j < S.men.length; j++) {
          const M = S.men[j];
          if (j !== q.by && M.kick > q.was[j] + 0.3 && aiming(M)) {
            if (D.AirFight.bore) { if (seated(q.v, j, q.dx, q.dy, q.dz, q.size, q.gain, true)) stats.mates++; }
            else { const t = tipOf(q.v, S, j, cam); stats.mates++; flash(t.x, t.y, t.z, q.dx, q.dy, q.dz, q.size, q.gain, null); }
          }
          q.was[j] = M.kick;
        }
      }

      for (const F of flown.values()) {
        if (!F.s) {
          const mx = F.nx - F.x, my = F.ny - F.y, mz = F.nz - F.z;
          if (dt > 0 && (mx || mz)) { F.vx = mx / dt; F.vy = my / dt; F.vz = mz / dt; F.run += Math.hypot(mx, my, mz); }
          F.x = F.end.x = F.nx; F.y = F.end.y = F.ny; F.z = F.end.z = F.nz;
          continue;
        }
        const R = D.FPRounds, pace = paceOf(F.g);
        R.advance(F.f, (F.fresh ? 1 / 120 : 0) + Math.max(0, dt) * pace, leftOf(F));
        F.fresh = false;
        R.pointOn(F.f, F.f.k, F);
        // A heavy shell leaves a few loose scraps of smoke behind it.
        if (F.heavy && dt > 0 && (F.wake -= dt) <= 0) {
          F.wake = rr(0.05, 0.11) / room();
          const f = F.f, ax = f.end.x - f.m.x, az = f.end.z - f.m.z, ay = (f.end.y - f.m.y) + Math.cos(f.k * Math.PI) * Math.PI * f.arc;
          if (f.k > 0.08) puff(F.x, F.y, F.z, { vx: rnd(0.5), vy: 0.3, vz: rnd(0.5), ax, ay, az, drag: 2, rate: 3, life: rr(0.6, 1.0), s0: 0.4, s1: rr(1.1, 1.6), gain: rr(0.2, 0.34), col: mixc(WAKE, host.dust(), 0.4), loose: 0.7, l0: 2.0, l1: 1.4, blow: 0.8 });
        }
      }

      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        if (p.kind === DUST) {
          if (p.age >= 0) {
            const dr = Math.exp(-p.drag * dt), bl = p.blow * Math.min(1, p.age * 2);
            p.vx *= dr; p.vy = p.vy * dr + p.rise * dt; p.vz *= dr;
            p.x += (p.vx + wind.x * bl) * dt; p.y = Math.max(p.g + 0.2, p.y + p.vy * dt); p.z += (p.vz + wind.z * bl) * dt;
          }
        } else if (p.on) {
          const t = tipOfGun(p.on);
          if (!t) continue;
          if (p.on.v) { p.ax = t.dx; p.ay = t.dy; p.az = t.dz; }
          p.x = t.x + p.ax * p.off; p.y = t.y + p.ay * p.off; p.z = t.z + p.az * p.off;
        } else if (p.drag || p.grav) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < p.g) { if (p.kind === GRAIN) continue; p.y = p.g; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
        }
        p.key = (p.kind >= DUST ? 1e8 : 0) + (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
        list[n++] = p;
      }
      list.length = n;
      if (n > 1) list.sort((a, b) => b.key - a.key);
      m = 0;
      const C = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const p = list[i];
        if (p.age < 0) continue;
        const t = clamp01(p.age / p.life);
        if (p.kind === DUST) {
          if (host.guns && host.guns.sorted && host.guns.sorted.take(p, true)) continue;
          const gr = 0.65 * (1 - Math.exp(-p.age * p.rate)) + 0.35 * t;
          const fade = clamp01(0.5 + p.age / 0.05) * (1 - smooth(p.hold, 1, t));
          let col = p.col;
          if (p.c1) { for (let c = 0; c < 3; c++) C[c] = p.col[c] + (p.c1[c] - p.col[c]) * t; col = C; }
          put(p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * gr, p.ax, p.ay, p.az, p.l0 + (p.l1 - p.l0) * gr, DUST, t, p.seed, p.gain * fade, p.heat, p.loose, p.pull, p.cover, col, p.g);
          continue;
        }
        const ex = 1 - (1 - t) * (1 - t), fade = t < p.hold ? 1 : clamp01(1 - (t - p.hold) / (1 - p.hold)), w = p.s0 + (p.s1 - p.s0) * ex;
        if (p.kind === SPARK || p.kind === GRAIN) {
          const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
          put(p.x, p.y, p.z, w, p.vx, p.vy, p.vz, Math.min(p.l0, p.age + 0.008, SPARK_LEN / sp), p.kind, t, p.seed, p.gain * fade, p.heat * (1 - p.cool * t), 0, p.pull, p.cover, p.col, 0);
        } else put(p.x, p.y, p.z, w, p.ax, p.ay, p.az, p.l0 + (p.l1 - p.l0) * ex, p.kind, t, p.seed, p.gain * fade, p.heat * (1 - p.cool * t), 0, p.pull, p.cover, NONE, 0);
      }

      // Rounds in flight, over the rest.
      let r = 0;
      for (let i = 0; i < shots.length; i++) {
        const s = shots[i];
        s.t += dt;
        if (s.t >= s.dur + s.tail) continue;
        shots[r++] = s;
        if (s.held) { place(s.held, H0); s.b.x = H0.x; s.b.y = H0.y; s.b.z = H0.z; }
        const head = s.t / s.dur, span = s.tail / s.dur, k1 = Math.min(1, head), k0 = Math.max(0, head - span);
        const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, dz = s.b.z - s.a.z;
        streak(s, s.a.x + dx * k0, s.a.y + dy * k0, s.a.z + dz * k0, s.a.x + dx * k1, s.a.y + dy * k1, s.a.z + dz * k1, 1 - (head - k0) / span, 1 - (head - k1) / span, s.gain);
      }
      shots.length = r;
      const calm = 1 - 0.3 * smooth(6, 30, flown.size);
      for (const F of flown.values()) {
        if (F.s) {
          const f = F.f, speed = f.speed * paceOf(F.g), span = Math.max(0.01, Math.min(F.K.most, speed * F.tail) / f.len);
          const k0 = Math.max(0, f.k - span);
          D.FPRounds.pointOn(f, k0, Q);
          streak(F, Q.x, Q.y, Q.z, F.x, F.y, F.z, 1 - (f.k - k0) / span, 1, F.gain * calm);
        } else {
          const sp = Math.hypot(F.vx, F.vy, F.vz), L = Math.min(F.K.most, sp * F.tail) || 1, l = Math.min(L, F.run), k = sp > 0 ? l / sp : 0;
          streak(F, F.x - F.vx * k, F.y - F.vy * k, F.z - F.vz * k, F.x, F.y, F.z, 1 - l / L, 1, F.gain * calm);
        }
      }
      geo.instanceCount = m;
      if (m) for (const k of spec) { const a = geo.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * 4); a.needsUpdate = true; }
    }

    /** The older sprites of this frame's rounds, kept for the inset. */
    function keep(x, y, z, r, g, b, a, s, vx, vy, vz, st) {
      if (nKept >= 600) return;
      const j = nKept++ * 12;
      kept[j] = x; kept[j + 1] = y; kept[j + 2] = z; kept[j + 3] = r; kept[j + 4] = g; kept[j + 5] = b; kept[j + 6] = a; kept[j + 7] = s; kept[j + 8] = vx; kept[j + 9] = vy; kept[j + 10] = vz; kept[j + 11] = st;
    }
    function legacy(emit) {
      for (let i = 0, j = 0; i < nKept; i++, j += 12) emit(kept[j], kept[j + 1], kept[j + 2], kept[j + 3], kept[j + 4], kept[j + 5], kept[j + 6], kept[j + 7], kept[j + 8], kept[j + 9], kept[j + 10], kept[j + 11]);
    }
    function clear() {
      list.length = shots.length = queue.length = mates.length = trigLater.length = 0;
      if (D.AirTrigger) D.AirTrigger.clear();
      flown.clear(); live.clear(); liveAt = -1;
      geo.instanceCount = 0; nKept = 0; load = fire = 0; burst = last = null; heard = new WeakSet();
    }

    // Rounds that wait for a man of the squad to be ready (js/fp/airtrigger.js).
    const trigLater = [];
    const trig = {
      cam: () => cam, ground, world, burst: () => !!host.burst && host.burst(),
      loose(W) {
        const B = W.B, from = D.AirFight.bore && D.AirFight.bore(B.src, W.i, tip);
        if (W.tr) { W.tr.a = ok(from) ? copy(from) : B.a; shots.push(W.tr); }
        if (W.flash) { const was = last; last = B; muzzle(W.flash.p, W.flash.dir, W.flash.kind, W.flash.light, cam); last = was; }
        trigStrikes(W, W.dur);
      },
      drop(W) { if (W.tr) { stats.tracers--; W.tr = null; } if (W.clGone) { W.strikes.length = 0; W.f = W.k = null; return; } trigStrikes(W, 0); },
    };
    function defer(p, struck, k) {
      const W = p.air.B.trigW;
      if (W && W.clGone) return true;
      if (W && W.state !== 'drop' && typeof k === 'function') {
        if (W.clOn) { const B = p.air.B, k0 = k; k = () => { if (!B.clMoved) return k0(); if (B.held && host.guns && host.guns.hit) { host.guns.hit(place(B.held, {}), 0.55, cam); return true; } const x = p.x, z = p.z; p.x = B.to.x; p.z = B.to.z; try { return k0(); } finally { p.x = x; p.z = z; } }; }
        if (W.state === 'wait') { W.f = k; return true; }
        if (!(W.t > 0)) return !!p.air.B.clMoved && k() !== false;
        trigLater.push({ t: W.t, f: k });
        return true;
      }
      if (!W || !p.air.B.held || W.state === 'drop') return false;
      if (W.state === 'wait') { W.k = k; W.strikes.push(p, null); return true; }
      if (!(W.t > 0)) return false;
      trigLater.push({ t: W.t, p, k });
      return true;
    }
    function trigStrikes(W, t) {
      if (W.f) { trigLater.push({ t, f: W.f }); W.f = null; return; }
      if (W.k) {
        const p = W.strikes[0];
        if (t > 0) trigLater.push({ t, p, k: W.k }); else host.guns.hit(place(W.B.held, {}), W.k, cam);
        W.strikes.length = 0;
        return;
      }
      for (let i = 0; i < W.strikes.length; i += 2) {
        const p = W.strikes[i];
        if (t > 0) trigLater.push({ t: t + p.air.i * 0.08, p, what: W.strikes[i + 1] });
        else { W.done = true; hit(p, W.strikes[i + 1], cam); W.done = false; }
      }
      W.strikes.length = 0;
    }
    if (D.AirTrigger) D.AirTrigger.bind(trig);

    return Object.assign(api, { round, muzzle, takes, hit, defer, shell, endShells, strike, update, keep, legacy, clear, begin() { nKept = 0; },
      get load() { return load; }, get busy() { return list.length + shots.length + queue.length + mates.length + trigLater.length + flown.size + nKept > 0; } });
  }

  D.FPAirRounds = { create, plate, skinOf, hold, place, chestOf, tipOf, squadOf, LOOK, STREAK, SPARK, TONGUE, GLINT, DUST, GRAIN, SPARK_LEN, off: false, reseed: (n) => { dice = n || 9174; } };
})(typeof window !== 'undefined' ? window : globalThis);
