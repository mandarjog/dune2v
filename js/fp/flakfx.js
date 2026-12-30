/* global Dune2 */
/**
 * What fire from the ground at the ornithopter (js/fp/flak.js) looks like.
 *
 * Machine guns send up strings of tracers, shells climb with a faint thread of
 * smoke behind them and rockets weave upward trailing exhaust. Shells burst in
 * the air with a brief flash and leave a ragged knot of soot that hangs and
 * drifts. Hits strike the flank of the airframe in sparks and torn scraps. A
 * damaged engine trails one unbroken stream of smoke, burning near the end, and
 * a shot-down craft loses a wing, rolls over and breaks up on the ground.
 *
 * Everything shares one instanced mesh under fx.group. Presentation only: the
 * rounds, their timing and the fall itself are left as js/fp/flak.js has them.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  let dice = 9182;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const fin = (v) => Number.isFinite(v);
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const V = (x, y, z) => ({ x, y, z });
  const copy = (p) => ({ x: p.x, y: p.y, z: p.z });
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const STREAK = 0, PUFF = 1, WISP = 2, BAND = 3, SHARD = 4, GLOW = 5, FLAME = 6;
  const MAX = 1400, SPEC = ['iA', 'iB', 'iC', 'iD', 'iE', 'iF', 'iG'];

  // core: half width (m); px: least half width in pixels; tail: seconds of flight; most: longest tail (m); tint: 0 red, 1 amber, 2 white-hot.
  const LOOK = {
    bullet: { core: 0.11, px: 2.1, tail: 0.05, most: 8, gain: 1.4, tint: 0 },
    shell: { core: 0.17, px: 2.4, tail: 0.11, most: 13, gain: 1.3, tint: 1 },
    heavy: { core: 0.17, px: 2.4, tail: 0.12, most: 14, gain: 1.3, tint: 1 },
    rocket: { core: 0.18, px: 2.4, tail: 0.06, most: 5, gain: 1.4, tint: 2 },
  };

  const SOOT = [0.04, 0.035, 0.031], SOOT1 = [0.12, 0.11, 0.1];
  const OIL = [0.2, 0.19, 0.18], OIL1 = [0.34, 0.33, 0.32];
  const THREAD = [0.66, 0.62, 0.58], EXHAUST = [0.72, 0.69, 0.65];
  const STEEL = [0.16, 0.14, 0.12], CLOTH = [0.26, 0.22, 0.16], CHARRED = [0.06, 0.05, 0.045];
  const NONE = [0, 0, 0];

  // STREAK iA head, half width; iB tail->head, scale; iC kind, k0, k1, gain; iD least px, tint, pull, cover.
  // PUFF, WISP iA place, half width; iB axis, stretch; iC kind, age, seed, gain; iD frame, heat, pull, fray; iE rgb, glow; iF place in cloud.
  // BAND iA p0, w0; iB p1, w1; iC kind, age0, age1, gain0; iD side0, gain1; iE rgb, u0; iF side1, u1; iG heat0, heat1, seed, pull.
  // SHARD iA place, size; iB velocity, stretch; iC kind, age, seed, gain; iD turn, squash, pull, heat; iE rgb.
  // GLOW iA place, size; iC kind, age, seed, gain; iD torn, tint, pull.
  // FLAME iA root, half width; iB axis, length; iC kind, clock, seed, gain; iD heat, 0, pull.
  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD; attribute vec4 iE; attribute vec4 iF; attribute vec4 iG;
    uniform float scale; uniform float fogDen; uniform vec3 sunDir;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec4 vE; varying vec4 vT;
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
      float gain = iC.w, w = iA.w, face = 1.0, pull = iD.z, age = iC.y;
      vec3 p = c; vec2 uv = q;
      vL = vec4(0.0, 0.0, 1.0, 0.5); vT = vec4(0.0, 1.0, 0.0, 0.0); vE = iE; vR = vec4(iD.xyw, 0.0);
      bool gone = c.z > -0.5;
      if (kind < 0.5) {
        vec3 tail = c - ax * iB.w;
        if (tail.z > -0.6 && c.z < -0.6) tail = mix(c, tail, (c.z + 0.6) / min(c.z - tail.z, -1e-3));
        tail.z = min(tail.z, -0.6);
        float core = max(min(w, d * 0.007), iD.x * px);
        gain *= mix(0.7, 1.0, sqrt(clamp(w / max(core, 1e-5), 0.0, 1.0)));
        vec2 dv = c.xy / d - tail.xy / -tail.z;
        float L = length(dv);
        vec2 dir = L > 1e-6 ? dv / L : vec2(1.0, 0.0);
        float e = position.x + 0.5;
        p = mix(tail, c, e);
        p.xy += (dir * q.x + vec2(-dir.y, dir.x) * q.y) * core * 4.0;
        face = min(L * d / max(core, 1e-5), 800.0);
        uv = vec2(e * face + q.x * 4.0, q.y * 4.0);
      } else if (kind > 2.5 && kind < 3.5) {
        float e = position.x + 0.5;
        vec3 wp = mix(iA.xyz, iB.xyz, e);
        float ww = mix(iA.w, iB.w, e);
        vec3 side = mix(iD.xyz, iF.xyz, e);
        vec3 off = side * q.y * ww;
        p = (viewMatrix * vec4(wp + off, 1.0)).xyz;
        d = max(0.1, -p.z);
        age = mix(iC.y, iC.z, e);
        gain = mix(iC.w, iD.w, e);
        uv = vec2(mix(iE.w, iF.w, e), q.y);
        face = mix(iG.x, iG.y, e);
        pull = iG.w;
        vec3 n = normalize(cameraPosition - wp + vec3(0.0, 1e-4, 0.0));
        vL = vec4(dot(sunDir, side), dot(sunDir, n), side.y, n.y);
        vR = vec4(iG.z, ww, 0.0, 0.0);
        gone = false;
      } else if (kind > 5.5) {
        float e = position.x + 0.5;
        p = c + an * e * iB.w + s3 * q.y * w;
        uv = vec2(e, q.y);
        gain *= smoothstep(0.12, 0.5, across);
      } else {
        // Faces the eye, turned about that line by an angle fixed in the world.
        vec3 n = normalize(cameraPosition - iA.xyz + vec3(0.0, 1e-4, 0.0));
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R0 = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 U0 = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float turn = kind > 3.5 && kind < 4.5 ? iD.x : iC.z * 6.283 + iG.x;
        float tc = cos(turn), ts = sin(turn);
        vec3 wx = R0 * tc + U0 * ts, wy = U0 * tc - R0 * ts;
        float st = 1.0, sy = 1.0;
        if (kind < 2.5) {
          if (iB.w > 1.01) {
            // Drawn out along its throw, easing back to round when seen end-on.
            vec3 wa = iB.xyz / max(al, 1e-4);
            wa -= fn * dot(wa, fn);
            float L = length(wa);
            if (L > 0.02) { wx = wa / L; wy = cross(fn, wx); }
            st = 1.0 + (iB.w - 1.0) * smoothstep(0.1, 0.7, L);
          }
          vL = vec4(dot(sunDir, wx), dot(sunDir, wy), dot(sunDir, fn), clamp(0.5 + dot(iF.xyz, sunDir) * 0.6 + iF.y * 0.35, 0.0, 1.0));
          vT = vec4(wx.y, wy.y, fn.y, pow(max(dot(-n, sunDir), 0.0), 6.0));
          vE.w = iE.w;
          face = iG.y;
        } else if (kind < 4.5) {
          float ww = max(w, 1.1 * px);
          gain *= mix(0.5, 1.0, w / ww);
          w = ww; st = iB.w; sy = iD.y;
        } else {
          float ww = max(w, 3.0 * px);
          gain *= mix(0.7, 1.0, w / ww);
          w = ww;
        }
        p = c + mat3(viewMatrix) * (wx * q.x * w * st + wy * q.y * w * sy);
      }
      float pd = max(0.1, -p.z);
      p *= max(0.35, 1.0 - pull / pd);
      vR.w = 1.0 - exp(-fogDen * fogDen * d * d);
      vP = vec4(uv, face, kind);
      vQ = vec4(age, iC.z, max(gain, 0.0), iG.z);
      gl_Position = gone ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform sampler2D blast; uniform sampler2D wisps; uniform sampler2D noise;
    uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec4 vE; varying vec4 vT;
    vec3 blastAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(blast, (clamp(q + 0.5, 0.01, 0.99) + cell) / 8.0, dx, dy).rgb;
    }
    vec3 wispAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(wisps, (clamp(q + 0.5, 0.02, 0.98) + cell) / 8.0, dx, dy).rgb;
    }
    vec3 burn(float t) {
      t = clamp(t, 0.0, 1.4);
      vec3 c = vec3(1.0, 0.16, 0.02) * smoothstep(0.0, 0.3, t);
      c = mix(c, vec3(2.6, 0.72, 0.09), smoothstep(0.25, 0.6, t));
      c = mix(c, vec3(4.2, 2.0, 0.55), smoothstep(0.55, 0.95, t));
      return mix(c, vec3(5.0, 3.3, 1.6), smoothstep(0.95, 1.4, t));
    }
    vec3 blackbody(float t) {
      float k = clamp(t, 0.0, 1.1);
      float T = mix(1100.0, 2500.0, pow(min(k, 1.0), 2.0));
      vec3 l = vec3(0.61, 0.55, 0.465);
      vec3 e = -14388.0 / (l * T);
      vec3 hue = pow(0.61 / l, vec3(5.0)) * exp(e - e.x);
      return hue * 2.6 * exp2((k - 1.0) * 3.8) * smoothstep(0.08, 0.35, k);
    }
    void main() {
      float kind = floor(vP.w + 0.5), age = vQ.x, seed = clamp(vQ.y, 0.0, 1.0), gain = max(vQ.z, 0.0), fog = clamp(vR.w, 0.0, 1.0);
      vec3 col = vec3(0.0); float a = 0.0; bool lit = false;
      if (kind < 0.5) {
        float len = max(vP.z, 0.0), u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y));
        if (r > 4.0) discard;
        float k = clamp(mix(vQ.x, vQ.y, len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0), 0.0, 1.0);
        float tint = clamp(vR.y, 0.0, 2.0), cover = clamp(vR.z, 0.0, 1.0);
        float taper = mix(0.6, 1.0, k);
        float core = exp(-(r * r) / (taper * taper) * 1.3);
        float halo = exp(-r * 1.1) * (1.0 - smoothstep(2.2, 4.0, r));
        float hd = length(vec2(max(len - u, 0.0) * 0.3 + max(u - len, 0.0) * 1.2, vP.y * 1.15));
        float head = exp(-hd * hd * 0.8) * smoothstep(0.75, 1.0, seed);
        float t1 = clamp(tint, 0.0, 1.0), t2 = clamp(tint - 1.0, 0.0, 1.0);
        vec3 c0 = mix(vec3(1.5, 0.1, 0.02), vec3(1.7, 0.3, 0.03), t1);
        vec3 c1 = mix(mix(vec3(3.6, 0.5, 0.08), vec3(3.6, 1.2, 0.18), t1), vec3(4.0, 1.9, 0.5), t2);
        vec3 c2 = mix(mix(vec3(5.0, 1.5, 0.5), vec3(5.4, 3.6, 1.7), t1), vec3(5.6, 4.2, 2.4), t2);
        vec3 c = mix(mix(c0, c1, smoothstep(0.05, 0.6, k)), c2, smoothstep(0.65, 1.0, k));
        float fade = smoothstep(0.0, 0.35, k) * (0.45 + 0.55 * k * k);
        float g = gain * (1.0 - fog * 0.8);
        col = (c * core + c1 * head * 0.3 + c1 * 0.4 * halo * 0.35) * fade * g;
        a = clamp((core * 0.8 + halo * 0.32) * fade * cover * min(g, 1.0), 0.0, 0.85);
      } else if (kind < 1.5) {
        // A billow of the simulated blast, burning at first and fraying as it ages.
        vec2 q = vP.xy * 0.86;
        vec2 S = q * 0.4, W = vec2(q.y, -q.x) * 0.45;
        float f = clamp(vR.x, 0.0, 63.99), f0 = floor(f), last = f < 32.0 ? 31.0 : 63.0;
        float heat = max(vR.y, 0.0), fray = clamp(vR.z, 0.0, 1.0), ag = clamp(age, 0.0, 1.0);
        vec2 dx = dFdx(S) / 8.0, dy = dFdy(S) / 8.0, wx = dFdx(W) / 8.0, wy = dFdy(W) / 8.0;
        vec2 aq = abs(q); float rim = 1.0 - smoothstep(0.72, 0.86, max(max(aq.x, aq.y), length(q) * 0.88));
        float soft = blastAt(S, f0, dx * 5.0 + vec2(0.004, 0.0), dy * 5.0 + vec2(0.0, 0.004)).b;
        if (soft < 0.01) discard;
        vec3 w = wispAt(W, floor(seed * 640.0), wx, wy);
        vec2 qq = S + (w.rb - vec2(0.3, 0.2)) * (0.05 + fray * 0.09);
        vec3 b = blastAt(qq, f0, dx, dy);
        if (heat > 0.0) b = mix(b, blastAt(qq, min(f0 + 1.0, last), dx, dy), fract(f));
        float inner = smoothstep(0.55, 0.97, b.b);
        float rel = clamp(b.g - 0.46, -0.3, 0.35) * inner;
        float tt = 0.0, hot = 0.0;
        if (heat > 0.0) {
          float heart = 1.0 - smoothstep(0.1, 1.3, length(q));
          tt = b.r + rel * 0.35 + (w.r - 0.35) * 0.3 + (heat - 1.0) * 0.45 + (heart - 0.45) * 0.36 - (1.0 - b.b) * 0.18;
          tt *= step(0.01, b.r);
          hot = smoothstep(0.1, 0.5, tt);
        }
        float body = soft * 0.95 + b.b * 0.2 + (w.r - 0.3) * (1.1 + fray * 1.0) + rel * 0.6 - fray * 0.62;
        float e = smoothstep(0.2, 1.35, body) * smoothstep(0.0, 0.5, soft);
        float cut = 0.08 + ag * 0.36 + (0.3 - w.b) * (0.15 + ag * 0.6);
        float den = clamp((w.r - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
        den = max(den, w.b * (0.2 + ag * 0.5) * (1.0 - ag * 0.5));
        float wisp = (1.0 - exp(-den * 3.0)) * smoothstep(0.25, 0.9, fray) * smoothstep(0.0, 0.3, soft);
        float cov = mix(max(e * 0.95, wisp * 0.85), min(1.0, b.b * (0.7 + 0.5 * b.b)), hot);
        a = mix(1.0 - exp(-cov * gain * 1.45), min(1.0, cov * gain), hot) * rim;
        if (a < 0.004) discard;
        vec3 nrm = normalize(vec3(q * 0.9, 0.75));
        float expo = clamp(vL.w, 0.0, 1.0);
        float det = rel * 1.4 + (w.g - 0.5) * (0.3 + fray * 0.4);
        float li = clamp(0.5 + dot(nrm, vL.xyz) * 0.35 + det, 0.0, 1.0);
        float sky = dot(nrm, vT.xyz);
        vec3 light = ambCol * (0.76 + sky * 0.22) * (0.66 + expo * 0.55) * (1.0 + det) + sunCol * li * (0.35 + expo * expo * 1.5);
        light += sunCol * clamp(vT.w, 0.0, 1.0) * (1.1 - cov * 0.8) * 0.5;
        col = vE.rgb * max(light, vec3(0.0));
        float fc = clamp(0.75 - length(q) * 0.8 + rel * 1.6, 0.0, 1.4);
        col += vec3(1.0, 0.3, 0.06) * max(vE.w, 0.0) * fc * 0.35;
        if (heat > 0.0) col = col * (1.0 - clamp(tt, 0.0, 1.0) * 0.75) + blackbody(tt * 0.92) * vec3(1.12, 0.86, 0.6) * 1.15;
        lit = true;
      } else if (kind < 2.5) {
        // Torn wisps, dense at the core and thinning toward the fringe.
        vec2 q = vP.xy * 0.47;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        float f = floor(vR.x + 0.5), sd = seed * 91.0, ag = clamp(age, 0.0, 1.0), loose = clamp(vR.z, 0.0, 1.0);
        vec3 w = wispAt(q, f, dx, dy);
        float tc = cos(sd), ts = sin(sd);
        vec2 q2 = vec2(tc * q.x + ts * q.y, -ts * q.x + tc * q.y) * 0.92;
        vec3 w2 = wispAt(q2, sd * 3.0, dx, dy);
        float body = w.r * 0.85 + (w2.r - 0.25) * 0.45 * smoothstep(0.0, 0.2, w.r + w.b);
        float cut = 0.06 + loose * 0.04 + ag * 0.34 + (0.3 - w.b) * (0.2 + ag * 0.55 + loose * 0.3);
        float den = clamp((body - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
        den = max(den, max(w.b, w2.b * 0.6) * (0.22 + ag * 0.5 + loose * 0.15) * (1.0 - ag * 0.5));
        a = min(1.0, (1.0 - exp(-den * mix(3.0, 2.6, loose))) * (1.0 - smoothstep(0.8, 1.0, length(vP.xy))) * gain);
        if (a < 0.004) discard;
        float occ = wispAt(q + vL.xy * 0.1, f, dx * 2.5, dy * 2.5).r;
        float li = clamp(0.5 + (w.r - occ) * 1.3 + vL.z * 0.25 + (w.g - 0.5) * 0.6, 0.0, 1.0);
        float expo = clamp(vL.w, 0.0, 1.0);
        vec3 light = ambCol * 0.78 * (0.72 + expo * 0.5) * (0.82 + w.g * 0.36) + sunCol * li * (0.3 + expo * expo * 1.6);
        col = vE.rgb * light * (0.88 + w.g * 0.24) + vec3(1.0, 0.36, 0.07) * max(vE.w, 0.0) * den * 0.4;
        lit = true;
      } else if (kind < 3.5) {
        // One unbroken stream of smoke. Its grain is fixed along the path it was laid on.
        float ag = clamp(age, 0.0, 1.0), heat = clamp(vP.z, 0.0, 1.5), y = clamp(vP.y, -1.0, 1.0), sd = vR.x;
        vec2 nc = vec2(vP.x + sd * 7.0, y * 0.16 + sd * 3.0);
        vec4 n1 = texture2D(noise, nc + vec2(0.0, ag * 0.05));
        vec4 n2 = texture2D(noise, nc * vec2(2.3, 2.0) + (n1.rg - 0.5) * 0.12 + vec2(0.31, -ag * 0.08));
        float yy = y + (n1.r - 0.5) * (0.5 + ag * 0.5);
        float prof = exp(-yy * yy * 3.4);
        float torn = (n1.r - 0.5) * 1.3 + (n2.g - 0.5) * 0.9 + (n2.r - 0.5) * 0.6;
        float body = max(0.0, prof * 1.25 + torn * (0.7 + ag * 0.9) * smoothstep(0.0, 0.35, prof) - 0.15 - ag * 0.55);
        float edge = 1.0 - smoothstep(0.7, 1.0, abs(y));
        a = (1.0 - exp(-body * gain * 1.5)) * edge;
        if (a < 0.004) discard;
        float det = (n1.r - 0.5) * 0.8 + (n2.g - 0.5) * 0.6;
        float li = clamp(0.5 + y * vL.x * 0.45 + vL.y * 0.2 + det * 0.7, 0.0, 1.0);
        float sky = y * vL.z * 0.7 + vL.w * 0.5;
        vec3 light = ambCol * (0.78 + sky * 0.2) * (0.9 + det * 0.5) + sunCol * li * 0.85;
        col = vE.rgb * max(light, vec3(0.0));
        if (heat > 0.0) {
          float tt = heat * (0.55 + prof * 0.6) + torn * 0.45 - 0.15;
          float hot = smoothstep(0.15, 0.55, tt);
          col = col * (1.0 - hot * 0.8) + blackbody(tt * 0.95) * vec3(1.12, 0.86, 0.6) * 1.2 + vec3(1.0, 0.3, 0.06) * heat * 0.12;
          a = max(a, hot * prof * min(1.0, gain * 1.5) * edge);
        }
        lit = true;
      } else if (kind < 4.5) {
        // A torn scrap of plate or cloth.
        vec2 q = vP.xy;
        float s1 = seed * 40.0;
        float r = max(max(dot(q, vec2(cos(s1), sin(s1))) - 0.55, dot(q, vec2(cos(s1 + 2.1), sin(s1 + 2.1))) - 0.7),
                      max(dot(q, vec2(cos(s1 + 3.6), sin(s1 + 3.6))) - 0.5, dot(q, vec2(cos(s1 + 5.0), sin(s1 + 5.0))) - 0.75));
        r = max(r, length(q) - 0.95);
        a = (1.0 - smoothstep(-0.12, 0.08, r)) * min(gain, 1.0);
        if (a < 0.01) discard;
        float sq = clamp(vR.y, 0.0, 1.0);
        col = vE.rgb * (ambCol * 0.8 + sunCol * (0.3 + sq * 1.2)) * (0.85 + q.x * 0.25) + burn(0.75) * clamp(vR.z, 0.0, 1.0) * 0.5;
        lit = true;
      } else if (kind < 5.5) {
        vec2 q = vP.xy;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        float torn = clamp(vR.x, 0.0, 1.0);
        float n = texture2D(noise, q * 0.35 + seed * 13.0).r;
        float g = exp(-r2 * 6.0 * (1.0 + torn * (n - 0.5) * 1.6)) * (1.0 - r2);
        vec3 c = mix(vec3(1.6, 0.42, 0.07), vec3(2.6, 1.15, 0.35), clamp(vR.y * 0.4 + g * g * 0.6, 0.0, 1.0));
        col = c * g * gain * (1.0 - fog * 0.8);
        a = g * torn * 0.5 * min(gain, 1.0);
      } else {
        // Flame streaming back from a burning engine.
        float e = clamp(vP.x, 0.0, 1.0), y = vP.y, t = age;
        vec2 nc = vec2(e * 0.55 - t * 1.3 + seed * 5.0, y * 0.2 + seed * 3.0);
        vec4 n1 = texture2D(noise, nc);
        vec4 n2 = texture2D(noise, vec2(e * 1.2 - t * 2.6, y * 0.45) + seed * 9.0 + (n1.rg - 0.5) * 0.15);
        float yy = y + (n1.r - 0.5) * 0.9 * e;
        float wide = 0.22 + 0.5 * sin(min(e * 1.6 + 0.12, 1.0) * 1.57) * (1.0 - e * 0.6);
        float prof = exp(-(yy * yy) / (wide * wide) * 1.6);
        float torn = (n1.r - 0.5) * 0.9 + (n2.g - 0.5) * 0.8;
        float tt = prof * (1.25 - e * 1.05) * clamp(vR.x, 0.0, 1.5) + torn * 0.75 * smoothstep(0.02, 0.4, prof) - 0.12;
        float ends = smoothstep(0.0, 0.08, e) * (1.0 - smoothstep(0.7, 1.0, e)) * (1.0 - smoothstep(0.75, 1.0, abs(y)));
        float hot = smoothstep(0.12, 0.5, tt) * ends * min(gain, 1.0);
        if (hot < 0.004) discard;
        col = blackbody(min(tt, 1.05) * 0.95) * vec3(1.12, 0.86, 0.6) * 1.3 * hot;
        a = hot * 0.7;
      }
      if (lit) {
        a = clamp(a, 0.0, 1.0);
        gl_FragColor = vec4(clamp(mix(col, fogCol, fog), 0.0, 10.0), a);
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

  // ---------- the airframe ----------
  // Fuselage of js/fp/craft.js: z, half width, half height, centre height. Local -z is forward.
  const HULL = [[-4.3, 0.45, 0.42, -0.12], [-3.0, 0.92, 0.88, 0.0], [-2.0, 1.05, 1.0, 0.05], [-0.8, 1.1, 1.05, 0.08], [0.6, 1.06, 1.0, 0.1], [1.8, 0.9, 0.88, 0.14], [3.2, 0.66, 0.68, 0.22], [4.8, 0.45, 0.5, 0.3]];
  function section(z) {
    let i = 0;
    while (i < HULL.length - 2 && HULL[i + 1][0] < z) i++;
    const A = HULL[i], B = HULL[i + 1], t = clamp01((z - A[0]) / (B[0] - A[0]));
    return { w: A[1] + (B[1] - A[1]) * t, h: A[2] + (B[2] - A[2]) * t, y: A[3] + (B[3] - A[3]) * t };
  }
  const ENGINE = [0.55, 1.45, 0.9];

  /** The spot on the airframe a round from local direction (lx, ly, lz) strikes, lifted toward the upper flank the chase camera sees. */
  function spot(lx, ly, lz, j0, j1) {
    const side = lx >= 0 ? 1 : -1;
    const z = clamp(0.6 + lz * 1.2 + (j0 - 0.5) * 2.4, -1.8, 3.2);
    const s = section(z);
    const a = 0.3 + j1 * 0.7; // above the waterline
    const nx = side * Math.cos(a), ny = Math.sin(a);
    return { x: nx * (s.w + 0.15), y: s.y + ny * (s.h + 0.15), z, nx, ny, nz: 0, side };
  }

  /** Where a near miss is shown: pushed clear of the line from the eye through the craft. */
  function clear(to, eye, craft, r) {
    let ax = craft.x - eye.x, ay = craft.y - eye.y, az = craft.z - eye.z;
    const L = Math.hypot(ax, ay, az);
    if (L < 3) return copy(to);
    ax /= L; ay /= L; az /= L;
    const tx = to.x - eye.x, ty = to.y - eye.y, tz = to.z - eye.z;
    const along = tx * ax + ty * ay + tz * az;
    if (along < L * 0.8) return copy(to);
    let ox = tx - ax * along, oy = ty - ay * along, oz = tz - az * along;
    const off = Math.hypot(ox, oy, oz), need = (r * along) / L;
    if (off >= need) return copy(to);
    // Sideways, level with the horizon.
    let sx = -az, sz = ax; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
    const sg = ox * sx + oz * sz >= 0 ? 1 : -1, push = Math.min(7, need - off);
    return V(to.x + sx * sg * push, to.y, to.z + sz * sg * push);
  }

  /** Progress of a round along its path: rockets gather speed. */
  const pace = (kind, k) => (kind === 'rocket' ? k * (0.55 + 0.45 * k) : k);

  // ---------- the system ----------
  /** host: { camera, ground(x, z), wind, dust, craft, st }. shared: uniforms of js/fp/airguns.js plus noise. */
  function create(THREE, group, shared, host) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const arr = {};
    for (const k of SPEC) {
      arr[k] = new Float32Array(MAX * 4);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, wisps: shared.wisps,
      sunDir: shared.sunDir || { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() }, noise: shared.noise, blast: { value: null } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'flakfx';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    let drawn = 0;
    // Only the flight camera draws it; the tactical inset borrows fx.group.
    mesh.onBeforeRender = (r, s, camera) => { const own = camera === host.camera; geo.instanceCount = own ? drawn : 0; if (own && warm > 0) warm--; };
    group.add(mesh);

    const list = [], shots = [], bands = [], gushes = [], loose = [];
    const byId = new Map();
    const stats = { tracers: 0, shells: 0, rockets: 0, bursts: 0, hits: 0, pings: 0, shards: 0, downs: 0, crashes: 0 };
    const wind = host.wind || { x: 0, z: 0 };
    const ground = (x, z) => { const g = host.ground ? host.ground(x, z) : 0; return fin(g) ? g : 0; };
    const dust = () => host.dust || [0.75, 0.52, 0.32];
    let cam = host.camera ? host.camera.position : V(0, 0, 0), clock = 0, load = 0, m = 0, warm = 3;
    let inside = false, trailK = 0, trailOn = 0, trail = null, trailRun = 0, ember = 0, burnK = 0;
    let fall = null;
    const vel = V(0, 0, 0), prev = V(NaN, 0, 0);

    const { iA, iB, iC, iD, iE, iF, iG } = arr;
    const set4 = (A, j, a, b, c, d) => { A[j] = a; A[j + 1] = b; A[j + 2] = c; A[j + 3] = d; };
    const far = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    const room = () => Math.max(0.45, 1 / (1 + Math.max(0, load - 2) * 0.25));
    const count = (n) => Math.max(1, Math.round(n * room()));
    const craft = () => host.craft;

    /** A point of the airframe in the world. */
    function world(lx, ly, lz, o) {
      const e = craft().matrixWorld.elements;
      o.x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      o.y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      o.z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      return o;
    }
    function turnW(lx, ly, lz, o) {
      const e = craft().matrixWorld.elements;
      o.x = e[0] * lx + e[4] * ly + e[8] * lz; o.y = e[1] * lx + e[5] * ly + e[9] * lz; o.z = e[2] * lx + e[6] * ly + e[10] * lz;
      return o;
    }
    function local(p) {
      const e = craft().matrixWorld.elements, x = p.x - e[12], y = p.y - e[13], z = p.z - e[14];
      const lx = e[0] * x + e[1] * y + e[2] * z, ly = e[4] * x + e[5] * y + e[6] * z, lz = e[8] * x + e[9] * y + e[10] * z;
      const l = Math.hypot(lx, ly, lz) || 1;
      return V(lx / l, ly / l, lz / l);
    }
    /** Smoke thins out before it reaches the eye, sooner from inside the cockpit. */
    const near = (d, w) => (inside ? smooth(5 + w, 13 + w * 2.2, d) : smooth(3 + w * 0.6, 10 + w * 1.6, d));

    // ---------- emitters ----------
    function add(kind, x, y, z, o) {
      if (list.length >= MAX - 300 || !fin(x + y + z)) return null;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 0, ay: 1, az: 0, s0: 1, s1: 1, st: 1, st1: 1, age: 0, life: 0.2, gain: 1,
        drag: 0, grav: 0, rise: 0, blow: 0, seed: rand(), pull: 0.5, hold: 0.4, key: 0, front: 0 }, o);
      if (o && o.wait) p.age = -o.wait;
      list.push(p);
      return p;
    }
    /** A billow. burn: seconds it burns. */
    function puff(x, y, z, o) {
      const b = rand() < 0.5 ? 0 : 32;
      return add(PUFF, x, y, z, Object.assign({ f0: o.burn ? b + rr(7, 11) : b + 16 + Math.floor(rand() * 14), f1: b + 30.9, burn: 0, heat: 1.15, glow: 0,
        fray0: 0.1, fray1: 1, grow: 6, fin: 0.05, drag: 4, blow: 1, o: [0, 0.3, 0], c0: SOOT, c1: SOOT1, spin: rnd(0.25), pull: 1 }, o));
    }
    function wisp(x, y, z, o) {
      return add(WISP, x, y, z, Object.assign({ f0: Math.floor(rand() * 64), fray0: 0.2, fray1: 0.5, glow: 0, grow: 5, fin: 0.06, drag: 4, blow: 1, o: [0, 0.3, 0], c0: SOOT, c1: SOOT1, spin: 0, pull: 1, st: 1.6, st1: 1.3 }, o));
    }
    function spark(x, y, z, vx, vy, vz, life, w, o) {
      return add(STREAK, x, y, z, Object.assign({ vx, vy, vz, s0: w, s1: w * 0.6, life, len: rr(0.025, 0.045), most: 1.6, drag: rr(1.2, 2.6), grav: 10, tint: rr(0.8, 1.2), px: 1.0, gain: rr(0.8, 1.15), hold: 0.4, pull: 0.8, cx: 0, cy: 0, cz: 0 }, o));
    }
    function shard(x, y, z, vx, vy, vz, size, col, o) {
      stats.shards++;
      return add(SHARD, x, y, z, Object.assign({ vx, vy, vz, s0: size, life: rr(1.2, 2.2), drag: rr(0.5, 1.3), grav: 13, c0: col, rot: rand() * TAU, spin: rnd(14), flip: rr(6, 14), st: rr(1.1, 1.9), hot: 0, g: ground(x, z), pull: 0.3 }, o));
    }
    const glow = (x, y, z, s0, s1, life, gain, o) => add(GLOW, x, y, z, Object.assign({ s0, s1, life, gain, torn: 0.3, tint: 0.6, pull: 1.5, hold: 0.15, fin: 0.03 }, o));

    // ---------- streams ----------
    /** A stream of smoke laid node by node. */
    function band(o) {
      if (bands.length > 40) { const i = bands.findIndex((b) => !b.open); bands.splice(i < 0 ? 0 : i, 1); }
      const B = Object.assign({ nodes: [], life: 1.5, w0: 0.2, w1: 1.2, gain: 0.6, c0: THREAD, grow: 3, heat: 0, cool: 0.3, step: 2, grain: 0.08, seed: rand(), run: 0, blow: 0.8, rise: 0.3, wob: 0.5, open: true, pull: 0.5, fin: 0.03, hold: 0.3, head: null, drag: 2 }, o);
      bands.push(B);
      return B;
    }
    function lay(B, x, y, z, vx = 0, vy = 0, vz = 0, k = 1) {
      const N = B.nodes, L = N[N.length - 1];
      if (L) {
        const d = Math.hypot(x - L.x0, y - L.y0, z - L.z0);
        if (d < B.step) { B.head = { x, y, z, u: B.run + d, k }; return false; }
        B.run += d;
      }
      const a = B.run * 0.21 + B.seed * 30;
      N.push({ x, y, z, x0: x, y0: y, z0: z, vx: vx + Math.sin(a) * B.wob, vy: vy + Math.sin(a * 1.3 + 2) * B.wob * 0.6, vz: vz + Math.cos(a * 0.8 + 1) * B.wob, age: 0, u: B.run, k, sx: 0, sy: 1, sz: 0, w: 0, g: 0, h: 0, t: 0 });
      B.head = null;
      return true;
    }
    function close(B, x, y, z) {
      if (!B || !B.open) return;
      if (x != null && B.nodes.length) { const s = B.step; B.step = 0.05; lay(B, x, y, z); B.step = s; }
      B.open = false; B.head = null;
    }

    // ---------- rounds ----------
    function pathOf(s, k, o) {
      const e = pace(s.kind, clamp01(k));
      o.x = s.a.x + (s.b.x - s.a.x) * e; o.y = s.a.y + (s.b.y - s.a.y) * e; o.z = s.a.z + (s.b.z - s.a.z) * e;
      if (k > 1) { o.x = s.b.x + (s.b.x - s.a.x) * (k - 1); o.y = s.b.y + (s.b.y - s.a.y) * (k - 1) - s.drop * (k - 1) * (k - 1); o.z = s.b.z + (s.b.z - s.a.z) * (k - 1); }
      const bow = Math.sin(Math.PI * clamp01(k));
      o.y += s.arc * bow;
      if (s.weave) {
        const ph = k * 9 + s.ph, wv = s.weave * bow;
        o.x += s.sx * Math.sin(ph) * wv; o.z += s.sz * Math.sin(ph) * wv; o.y += Math.cos(ph * 0.8) * wv * 0.6;
      }
      return o;
    }
    function aimOf(s) {
      if (s.spot) world(s.spot.x, s.spot.y, s.spot.z, s.b);
      else if (s.r && s.r.hit) { s.b.x = s.r.to.x; s.b.y = s.r.to.y; s.b.z = s.r.to.z; }
    }

    function spotFor(from) {
      const l = local(from);
      return spot(l.x, l.y, l.z, rand(), rand());
    }

    /** Round r has left its gun. */
    function fire(r, light) {
      if (!r || !fin(r.from.x + r.from.y + r.from.z + r.to.x + r.to.y + r.to.z) || !(r.dur > 0)) return false;
      const kind = r.kind === 'shell' || r.kind === 'rocket' ? r.kind : 'bullet';
      const K = kind === 'shell' && r.heavy ? LOOK.heavy : LOOK[kind];
      const a = copy(r.from), len = Math.max(1, gap(a, r.to));
      let sx = -(r.to.z - a.z), sz = r.to.x - a.x; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const sp = r.hit ? spotFor(a) : null;
      const b = r.hit ? copy(r.to) : kind === 'bullet' || inside ? copy(r.to) : clear(r.to, cam, craft().position, 6.5);
      const mk = (o) => {
        const s = Object.assign({ r, kind, K, a, b: copy(b), spot: sp, t: r.t || 0, dur: r.dur, len, arc: 0, weave: 0, ph: rand() * TAU, sx, sz, drop: 0, over: 0,
          tail: K.tail * rr(0.85, 1.15), gain: K.gain * rr(0.9, 1.1) * (r.warn ? 1.15 : 1), core: K.core * rr(0.9, 1.1), lead: false, done: false, band: null, stop: !!(r.hit || kind !== 'bullet') }, o);
        aimOf(s);
        shots.push(s);
        return s;
      };
      const s = mk({ lead: true });
      byId.set(r.id, s);
      const dx = (s.b.x - a.x) / len, dy = (s.b.y - a.y) / len, dz = (s.b.z - a.z) / len;
      const rm = room();
      if (kind === 'bullet') {
        stats.tracers++;
        const fly = (q) => { if (!q.stop) { q.over = r.warn ? rr(0.35, 0.6) : rr(0.25, 0.45); q.drop = r.warn ? len * 0.5 : len * 0.1; } };
        fly(s);
        const n = Math.max(1, Math.round((light ? 2 : 5) * rm));
        for (let i = 1; i <= n; i++) {
          const hit = r.hit && i % 2 === 1;
          const q = mk({ t: s.t - i * 0.055, spot: hit ? spotFor(a) : null, stop: hit, r: null });
          if (!hit) { const e = r.hit ? 3 : 1.8; q.b.x += rnd(e); q.b.y += rnd(e * 0.7) - (r.hit ? 5 : 0); q.b.z += rnd(e); }
          q.flash = true;
          fly(q);
        }
        glow(a.x, a.y, a.z, 1.3, 1.0, 0.1, 0.9, { torn: 1, tint: 0.3 });
        // A thin haze along the line of fire shows where it comes from.
        if (r.warn || (rm > 0.7 && !inside)) s.band = band({ life: r.warn ? 1.2 : 0.7, w0: 0.18, w1: 0.6, gain: r.warn ? 0.55 : 0.3, c0: THREAD, step: 3, wob: 0.2, hold: 0.1, grain: 0.05 });
      } else if (kind === 'shell') {
        stats.shells++;
        s.arc = len * (r.heavy ? 0.07 : 0.035);
        s.band = band({ life: r.warn ? 1.6 : 1.0, w0: 0.24, w1: r.heavy ? 1.1 : 0.85, gain: (r.warn ? 0.85 : 0.55) * (inside ? 0.6 : 1) * (0.5 + 0.5 * rm), c0: mixc(THREAD, dust(), 0.15), step: 2, wob: 0.5, hold: 0.15, grain: 0.08, grow: 4 });
        glow(a.x + dx, a.y + dy, a.z + dz, 2.6, 2.0, 0.14, 0.7, { torn: 0.8, tint: 0.5, pull: 2 });
      } else {
        stats.rockets++;
        s.weave = Math.min(0.7, len * 0.02);
        s.band = band({ life: 2.2, w0: 0.5, w1: 2.0, gain: inside ? 1.2 : 1.7, c0: mixc(EXHAUST, dust(), 0.12), step: 1.6, wob: 0.7, hold: 0.25, grain: 0.09, heat: 0.9, cool: 0.05, grow: 4 });
        for (let i = 0; i < 3; i++) wisp(a.x, a.y, a.z, { vx: -dx * rr(2, 6) + rnd(2), vy: rr(0.5, 2), vz: -dz * rr(2, 6) + rnd(2), ax: dx, ay: dy, az: dz, s0: 0.5, s1: rr(1.6, 2.2), life: rr(1.2, 1.8), gain: 0.6, c0: EXHAUST, c1: mixc(EXHAUST, dust(), 0.3), fray0: 0.6, fray1: 1, rise: 1 });
      }
      if (s.band) lay(s.band, a.x, a.y, a.z);
      return true;
    }

    // ---------- bursts in the air ----------
    function burst(p, s, dir, rocket) {
      const { x, y, z } = p;
      stats.bursts++;
      const rm = room(), thin = 1.25 - 0.25 * rm, lifeK = 0.5 + 0.5 * rm;
      load += 1;
      const c0 = rocket ? [0.12, 0.11, 0.1] : SOOT, c1 = rocket ? [0.36, 0.34, 0.32] : mixc(SOOT1, dust(), 0.08);
      const L = (rocket ? 0.55 : 1) * lifeK;
      // The flash: gone in a sixth of a second.
      glow(x, y, z, 2.6 * s, 3.2 * s, 0.16, inside ? 0.4 : 0.55, { torn: 0.8, tint: 0.5, pull: 2.5 });
      // One knot of soot that snaps outward and blackens at once. Sizes are those of the whole frame.
      const n = count(rocket ? 4 : 6), cx = dir.x * 2, cy = dir.y * 2, cz = dir.z * 2, turn = rand() * TAU;
      for (let i = 0; i < n; i++) {
        const oy = i ? -0.8 + (1.6 * (i - 0.75 + rand() * 0.5)) / (n - 1) : 0.1, an = turn + i * 2.4 + rnd(0.5), w = Math.sqrt(Math.max(0, 1 - oy * oy));
        const ox = i ? Math.cos(an) * w : 0, oz = i ? Math.sin(an) * w : 0, v = (i ? rr(5, 10) : 0) * s, at = 0.3 * s;
        puff(x + ox * at, y + oy * at, z + oz * at, {
          vx: ox * v + cx, vy: oy * v + cy, vz: oz * v + cz, drag: 6, rise: 0.2,
          s0: 2.2 * s, s1: (i ? rr(4.2, 5.2) : 5.6) * s * (1.2 - 0.2 * rm), grow: 9, life: rr(4.5, 6) * L, gain: 1.5 * thin, burn: i < 3 ? rr(0.18, 0.26) : 0, heat: 1.15, glow: 0.4,
          fray0: 0.18, fray1: 0.95, age0: 3.2, c0: mulc(c0, rr(0.9, 1.3)), c1, o: [ox, oy, oz], fin: i < 3 ? 0.03 : 0.08, blow: 1.1, front: i < 3 ? 2 : 0, hold: 0.45,
        });
      }
      // Lumps of soot thrown out unevenly, so that the outline is ragged.
      for (let i = 0, k = Math.round((rocket ? 2 : 4) * rm * rm); i < k; i++) {
        let ox = rnd(1) + dir.x * 0.5, oy = rnd(1) + dir.y * 0.5, oz = rnd(1) + dir.z * 0.5;
        const l = Math.hypot(ox, oy, oz) || 1; ox /= l; oy /= l; oz /= l;
        const v = rr(12, 17) * s;
        puff(x + ox * 0.5 * s, y + oy * 0.5 * s, z + oz * 0.5 * s, { vx: ox * v + cx, vy: oy * v + cy, vz: oz * v + cz, drag: 7, rise: 0.2,
          s0: 1.2 * s, s1: rr(2.6, 3.4) * s, grow: 8, life: rr(2.5, 4) * L, gain: rr(1.0, 1.3) * thin, c0: mulc(c0, 1.3), c1, o: [ox, oy, oz], fin: 0.08, blow: 1.1, glow: 0.2, fray0: 0.3, fray1: 1, age0: 3, hold: 0.35 });
      }
      // Burning fragments leave short fingers of smoke.
      if (!rocket) for (let i = 0, k = Math.round(3 * rm); i < k; i++) {
        let ox = rnd(1) + dir.x * 0.6, oy = rnd(1) + dir.y * 0.6, oz = rnd(1) + dir.z * 0.6;
        const l = Math.hypot(ox, oy, oz) || 1, v = rr(26, 36) * s;
        const B = band({ life: rr(0.6, 1.0), w0: 0.3 * s, w1: 0.9 * s, gain: 0.8, c0: mulc(c0, 1.6), step: 0.8, wob: 0.6, heat: 0.8, cool: 0.06, grain: 0.15, hold: 0.15 });
        lay(B, x, y, z);
        loose.push({ x, y, z, vx: (ox / l) * v, vy: (oy / l) * v, vz: (oz / l) * v, drag: 6, grav: 6, life: rr(0.2, 0.3), B, w: 0.06 });
      }
      // Fragments.
      for (let i = 0, k = Math.round((rocket ? 8 : 14) * rm); i < k; i++) {
        let ox = rnd(1) + dir.x * 0.4, oy = rnd(1) + dir.y * 0.4, oz = rnd(1) + dir.z * 0.4;
        const l = Math.hypot(ox, oy, oz) || 1, v = rr(20, 40);
        spark(x, y, z, (ox / l) * v, (oy / l) * v, (oz / l) * v, rr(0.12, 0.35), 0.05, { most: 2.2, drag: 3 });
      }
    }

    // ---------- hits on the airframe ----------
    const P = V(0, 0, 0), N = V(0, 0, 0), F = V(0, 0, 0);
    /** Sparks off the airframe, carried along with it and swept back. */
    function spray(sp, n, speed, big) {
      world(sp.x, sp.y, sp.z, P); turnW(sp.nx, sp.ny, sp.nz, N); turnW(0, 0, 1, F);
      for (let i = 0; i < n; i++) {
        const v = speed * rr(0.4, 1.2), back = rr(0.2, 1.4), keep = rr(0.75, 1.0);
        const cx = vel.x * keep, cy = vel.y * keep, cz = vel.z * keep;
        spark(P.x, P.y, P.z, cx + (N.x + F.x * back + rnd(0.7)) * v, cy + (N.y + 0.3 + F.y * back + rnd(0.7)) * v, cz + (N.z + F.z * back + rnd(0.7)) * v,
          big ? rr(0.2, 0.7) : rr(0.12, 0.35), big ? 0.055 : 0.045, { cx, cy, cz, most: big ? 2.0 : 1.3, drag: rr(1.5, 3), px: 1.15 });
      }
    }
    function scraps(sp, n, size, hot) {
      world(sp.x, sp.y, sp.z, P); turnW(sp.nx, sp.ny, sp.nz, N);
      for (let i = 0; i < n; i++) {
        const v = rr(4, 12), keep = rr(0.6, 0.9), cloth = rand() < 0.25;
        shard(P.x, P.y, P.z, vel.x * keep + (N.x + rnd(0.8)) * v, vel.y * keep + (N.y + rnd(0.8)) * v, vel.z * keep + (N.z + rnd(0.8)) * v,
          size * rr(0.5, 1.4), cloth ? CLOTH : hot ? CHARRED : STEEL, { hot: hot && !cloth ? rr(0.3, 1) : 0, drag: cloth ? 1.8 : 0.7 });
      }
    }
    /** From the cockpit: sparks streaking past the edge of the view on the side struck. */
    function inside_(sp, n, big) {
      const e = (craft().userData && craft().userData.eye) || [0, 0.9, -2.8];
      for (let i = 0; i < n; i++) {
        const side = i % 4 === 3 && big ? -sp.side : sp.side;
        const ahead = rr(7, 11);
        world(e[0] + side * ahead * rr(0.45, 0.8), e[1] - ahead * rr(0.15, 0.65), e[2] - ahead, P);
        turnW(side * rr(3, 10), rr(-2, 9), rr(6, 14), F);
        spark(P.x, P.y, P.z, vel.x + F.x, vel.y + F.y, vel.z + F.z, rr(0.3, 0.55), 0.045, { cx: vel.x, cy: vel.y, cz: vel.z, len: 0.07, most: 1.3, drag: 0.8, grav: 5, gain: 1.15, px: 1.5, close: true, wait: rr(0, 0.08) });
      }
    }

    function ping(sp) {
      stats.pings++;
      if (inside) return inside_(sp, 5, false);
      world(sp.x, sp.y, sp.z, P);
      glow(P.x, P.y, P.z, 0.9, 0.6, 0.1, 1.3, { torn: 1, tint: 0.8, on: sp, pull: 1.2, fin: 0.015 });
      spray(sp, 9, 14, false);
      scraps(sp, 2, 0.09, false);
      world(sp.x, sp.y, sp.z, P);
      wisp(P.x, P.y, P.z, { vx: vel.x * 0.6, vy: vel.y * 0.6 + 1, vz: vel.z * 0.6, ax: vel.x + 0.01, ay: vel.y, az: vel.z, s0: 0.3, s1: 1.0, life: 0.6, gain: 0.55, c0: OIL, c1: OIL1, drag: 3, fray0: 0.6, fray1: 1 });
    }

    function strike(sp, s) {
      stats.hits++;
      load += 0.6;
      if (inside) { inside_(sp, 14, true); return; }
      world(sp.x, sp.y, sp.z, P); turnW(sp.nx, sp.ny, 0, N);
      const x = P.x + N.x * 0.4, y = P.y + N.y * 0.4, z = P.z + N.z * 0.4, nx = N.x, ny = N.y, nz = N.z;
      glow(x, y, z, 2.2 * s, 2.7 * s, 0.16, 0.7, { torn: 0.8, tint: 0.7, on: sp, pull: 2 });
      for (let i = 0; i < 3; i++) {
        const v = rr(3, 6), keep = rr(0.75, 0.9);
        puff(x, y, z, { vx: vel.x * keep + (nx + rnd(0.5)) * v, vy: vel.y * keep + (ny + rnd(0.5)) * v, vz: vel.z * keep + (nz + rnd(0.5)) * v, drag: 1.5,
          s0: 1.5 * s, s1: rr(2.6, 3.2) * s, grow: 8, life: rr(0.7, 1.0), gain: 1.4, burn: rr(0.32, 0.45), heat: 1.2, glow: 0.6, fray0: 0.2, fray1: 1, pull: 1.8, front: 2, fin: 0.03, hold: 0.4, blow: 0 });
      }
      spray(sp, Math.round(20 * s), 18, true);
      scraps(sp, Math.round(10 * s), 0.16, true);
      gush(sp, 0.7, 0.9 * s, 0.8);
    }

    /** Smoke pouring from a fresh wound for a moment. */
    function gush(sp, secs, size, heat) {
      if (gushes.length > 2) close(gushes.shift().B);
      const B = band({ life: 1.3, w0: 0.5 * size, w1: 1.8 * size, gain: 0.8, c0: [0.08, 0.07, 0.062], step: 1.2, wob: 1.4, heat, cool: 0.22, grain: 0.08, grow: 2.5, hold: 0.15, pull: 1, rise: 0.8 });
      gushes.push({ sp, t: 0, secs, B, size, acc: 1 });
    }

    /** Round r has arrived. */
    function land(r) {
      if (!r || !fin(r.to.x + r.to.y + r.to.z)) return false;
      let s = byId.get(r.id);
      if (!s) { if (!fire(r, false)) return false; s = byId.get(r.id); }
      byId.delete(r.id);
      aimOf(s);
      s.done = true;
      s.t = Math.max(s.t, s.dur);
      if (s.band) close(s.band, s.b.x, s.b.y, s.b.z);
      const l = gap(s.a, s.b) || 1, dir = V((s.b.x - s.a.x) / l, (s.b.y - s.a.y) / l, (s.b.z - s.a.z) / l);
      if (s.kind === 'bullet') { if (r.hit) ping(s.spot); return true; }
      const size = s.kind === 'rocket' ? 0.7 : r.heavy ? 1.25 : 1.0;
      if (r.hit) strike(s.spot, size);
      else burst(s.b, size * (r.warn ? 1.05 : 0.9) * (inside ? 0.85 : 1), dir, s.kind === 'rocket');
      return true;
    }

    // ---------- damage ----------
    function feed(k) { trailK = clamp01(k); trailOn = 0.1; }

    function smokeTrail(dt) {
      trailOn -= dt;
      const on = trailOn > 0 && !inside && !(fall && fall.crashed);
      const k = trailK, want = on ? smooth(0.62, 0.85, k) : 0;
      burnK += (want - burnK) * Math.min(1, dt * 4);
      if (!on) { if (trail) { close(trail); trail = null; } return; }
      const side = fall ? fall.low : 1;
      world(ENGINE[0] * side, ENGINE[1], ENGINE[2], P);
      if (!trail) trail = band({ life: 2.6, w0: 0.4, w1: 2.6, gain: 1, c0: OIL, step: 1.6, wob: 0.9, grain: 0.045, grow: 1.6, hold: 0.25, pull: 0.8, rise: 1.0, fin: 0.04, cool: 0.3, drag: 1.5 });
      const dark = smooth(0.05, 0.75, k);
      trail.life = 2.0 + k * 1.4; trail.w0 = 0.45 + k * 0.3; trail.w1 = 2.3 + k * 1.5; trail.gain = 1.4 + k * 0.7;
      trail.c0 = mixc(OIL, [0.06, 0.053, 0.048], dark); trail.heat = burnK * 1.05; trail.cool = 0.16 + k * 0.1;
      const sp = Math.hypot(vel.x, vel.y, vel.z);
      trail.step = clamp(sp * 0.05, 0.8, 3);
      const laid = lay(trail, P.x, P.y, P.z, vel.x * 0.12, vel.y * 0.12, vel.z * 0.12);
      trailRun += dt * 7 + (laid ? 1.0 : 0);
      // Billows riding the stream give it body.
      while (trailRun >= 1) {
        trailRun -= 1;
        const o = [rnd(0.8), rnd(0.5) + 0.2, rnd(0.8)];
        puff(P.x + o[0] * 0.3, P.y + o[1] * 0.3, P.z + o[2] * 0.3, { vx: vel.x * 0.15 + o[0] * 1.2, vy: vel.y * 0.15 + 0.8, vz: vel.z * 0.15 + o[2] * 1.2, drag: 1.5, rise: 1.6, grow: 1.8,
          s0: 1.0 + k * 0.5, s1: (3.1 + k * 2.0) * rr(0.85, 1.15), life: trail.life * rr(0.7, 1.0), gain: 0.75 + k * 0.45, c0: trail.c0, c1: mixc(trail.c0, OIL1, 0.35 - k * 0.25),
          fray0: 0.2, fray1: 1, fin: 0.1, o, glow: burnK * 0.4, blow: 0.8, hold: 0.3, spin: rnd(0.5), trail: true });
      }
      if (burnK > 0.2 && (ember -= dt) <= 0) {
        ember = rr(0.04, 0.1) / burnK;
        spark(P.x, P.y, P.z, vel.x * 0.7 + rnd(3), vel.y * 0.7 + rnd(3), vel.z * 0.7 + rnd(3), rr(0.3, 0.7), 0.05, { cx: vel.x * 0.5, cy: vel.y * 0.5, cz: vel.z * 0.5, drag: 1, grav: 5, most: 0.8 });
      }
    }

    // ---------- going down ----------
    function down(f) {
      stats.downs++;
      inside = false;
      const side = f.roll > 0 ? 1 : -1, low = -side; // positive roll drops the left wing
      fall = { t: 0, side, low, crashed: false, wing: null, shed: 0.3, ct: 0 };
      for (const s of shots) { if (s.band) close(s.band); }
      shots.length = 0; byId.clear();
      const sp = { x: low * 1.3, y: 0.8, z: -0.6, nx: low * 0.8, ny: 0.6, nz: 0, side: low };
      world(sp.x, sp.y, sp.z, P);
      const x = P.x, y = P.y, z = P.z;
      glow(x, y, z, 3.5, 4.2, 0.22, 0.7, { torn: 0.8, tint: 0.7, on: sp, pull: 2.5 });
      turnW(low * 0.6, 0.4, 0.2, N);
      for (let i = 0; i < 6; i++) {
        const o = [rnd(0.7) + N.x, rr(-0.2, 0.8) + N.y, rnd(0.7) + N.z], v = rr(3, 6), keep = rr(0.8, 0.9);
        puff(x + o[0] * 0.6, y + o[1] * 0.6, z + o[2] * 0.6, { vx: vel.x * keep + o[0] * v, vy: vel.y * keep + o[1] * v, vz: vel.z * keep + o[2] * v, drag: 2.2, s0: 2.2, s1: rr(4.2, 5.4), grow: 6,
          life: rr(0.8, 1.2), gain: 1.2, burn: rr(0.45, 0.7), heat: 1.2, glow: 0.6, fray0: 0.15, fray1: 1, pull: 2, front: 2, fin: 0.03, o, hold: 0.4 });
      }
      spray(sp, 30, 22, true);
      scraps(sp, 14, 0.18, true);
      scraps({ x: -low * 1.2, y: 0.8, z: 1, nx: -low * 0.8, ny: 0.6, nz: 0, side: -low }, 8, 0.2, true);
      for (let i = 0; i < 2; i++) burning(x, y, z, 12);
      gush(sp, 0.5, 1.0, 1.0);
      // The fore wing on the low side tears away.
      const c = craft(), w = (c.wings || c.children.filter((q) => q.name === 'wing')).find((q) => q.userData && q.userData.side === low);
      if (w && c.parent) {
        c.updateMatrixWorld(true);
        const holder = new THREE.Group();
        w.getWorldPosition(holder.position); w.getWorldQuaternion(holder.quaternion);
        c.parent.add(holder);
        holder.attach(w);
        turnW(low, 0.4, 0.3, N);
        const B = band({ life: 1.4, w0: 0.3, w1: 1.3, gain: 0.9, c0: [0.08, 0.07, 0.06], step: 1.5, heat: 0.9, cool: 0.2, grain: 0.08 });
        fall.wing = { h: holder, vx: vel.x * 0.85 + N.x * 9, vy: vel.y * 0.85 + 6, vz: vel.z * 0.85 + N.z * 9, B, rest: false };
      }
      return true;
    }
    function burning(x, y, z, v) {
      const B = band({ life: rr(0.8, 1.2), w0: 0.18, w1: 0.7, gain: 0.7, c0: [0.07, 0.06, 0.055], step: 1.2, wob: 0.5, heat: 1.0, cool: 0.12, grain: 0.12, hold: 0.2 });
      lay(B, x, y, z);
      loose.push({ x, y, z, vx: vel.x * 0.8 + rnd(v), vy: vel.y * 0.8 + rr(-2, v * 0.7), vz: vel.z * 0.8 + rnd(v), drag: 0.6, grav: 12, life: rr(0.8, 1.5), B, w: 0.1 });
    }

    /** Bend the drawn craft as it falls. The flight path and the camera are untouched. */
    function pose(f, c, dt) {
      if (!fall) return;
      fall.t += dt;
      const t = fall.t, sd = fall.side;
      if (fall.crashed) {
        fall.ct += dt;
        const e = 1 - Math.exp(-fall.ct * 5), d = D.FPFrame ? D.FPFrame.dir(fall.heading) : { x: 1, z: 0 };
        const x = fall.x + d.x * fall.skid * e, z = fall.z + d.z * fall.skid * e;
        c.position.set(x, ground(x, z) + 0.2 - 0.3 * e, z);
        c.rotation.set(-0.12, c.rotation.y + sd * 0.5 * e, sd * 0.35);
        c.visible = true;
      } else {
        // Rolls on over toward the lost wing, the nose hunting slowly.
        const k = smooth(0, 0.5, t);
        c.rotation.z += sd * (0.9 * t * t + 0.5 * t) * k;
        c.rotation.x += Math.sin(t * 3.1) * 0.08 * k;
        c.rotation.y += Math.sin(t * 2.3) * 0.1 * k;
      }
      const fold = smooth(0, 0.6, t);
      for (const w of c.wings || []) {
        if (w.parent !== c) continue;
        const s = w.userData.side, aft = w.userData.phase ? 1 : 0;
        const flutter = fall.crashed ? 0 : Math.sin(t * 11 + aft * 2 + s) * 0.07;
        const lift = fall.crashed ? -0.15 + aft * 0.3 : 0.25 + aft * 0.15 + flutter;
        w.rotation.z += (s * lift - w.rotation.z) * fold;
        w.rotation.y += (-s * (0.6 - aft * 0.15) - w.rotation.y) * fold;
        w.rotation.x *= 1 - fold;
      }
    }

    function crash(f) {
      if (!fall) return false;
      stats.crashes++;
      // The smoke it trailed hangs over the wreck.
      if (trail) { trail.fast = 1.5; close(trail); trail = null; }
      for (const p of list) if (p.trail) p.fast = 1.5;
      Object.assign(fall, { crashed: true, x: f.x, z: f.z, heading: f.heading, skid: clamp((f.speed || 10) * 0.25, 3, 9), ct: 0 });
      const d = D.FPFrame ? D.FPFrame.dir(f.heading) : { x: 1, z: 0 }, g = ground(f.x, f.z), G = dust();
      const sp = Math.max(10, f.speed || 10);
      for (let i = 0; i < 26; i++) {
        const v = sp * rr(0.3, 1.1), a = rnd(0.8), ca = Math.cos(a), sa = Math.sin(a), ux = d.x * ca - d.z * sa, uz = d.x * sa + d.z * ca;
        shard(f.x + rnd(1.5), g + 1.2, f.z + rnd(1.5), ux * v, rr(4, 14), uz * v, rr(0.1, 0.3), i % 4 ? CHARRED : STEEL, { hot: i % 2 ? 0.8 : 0, life: 2, drag: 0.5 });
      }
      for (let i = 0; i < 30; i++) {
        const v = rr(10, 30);
        spark(f.x, g + 1, f.z, d.x * v + rnd(14), rr(4, 18), d.z * v + rnd(14), rr(0.4, 1.0), 0.07, { most: 2, drag: 1 });
      }
      const keep = copy(vel); vel.x = d.x * sp; vel.y = 8; vel.z = d.z * sp;
      for (let i = 0; i < 5; i++) burning(f.x, g + 1.5, f.z, 16);
      Object.assign(vel, keep);
      // A little earth skimming out ahead of the wreck, clear of the fire.
      for (let i = 0; i < 6; i++) {
        const a = (i / 5 - 0.5) * 2.4, ca = Math.cos(a), sa = Math.sin(a), ux = d.x * ca - d.z * sa, uz = d.x * sa + d.z * ca, v = rr(14, 22);
        wisp(f.x + ux * 6, g + 0.8, f.z + uz * 6, { vx: ux * v, vy: rr(0.5, 1.5), vz: uz * v, ax: ux, ay: 0.1, az: uz, st: 1.4, st1: 1.2, drag: 2.5, s0: 1.2, s1: rr(2.5, 3.5), grow: 3, life: rr(1.2, 1.8), gain: 0.3,
          c0: mulc(G, 0.6), c1: mulc(G, 0.75), fray0: 0.7, fray1: 1, fin: 0.15, o: [ux, 0.2, uz], pull: 1 });
      }
      return true;
    }

    // ---------- each frame ----------
    function put(kind, x, y, z, w, bx, by, bz, bw, age, seed, gain, d0, d1, pull, d3, col, ew, o, g0, g1) {
      if (m >= MAX) return;
      const j = m++ * 4;
      set4(iA, j, x, y, z, w); set4(iB, j, bx, by, bz, bw); set4(iC, j, kind, age, seed, gain); set4(iD, j, d0, d1, pull, d3);
      set4(iE, j, col[0], col[1], col[2], ew);
      if (o) set4(iF, j, o[0], o[1], o[2], 0); else set4(iF, j, 0, 0, 0, 0);
      set4(iG, j, g0 || 0, g1 || 0, 0, 0);
    }

    function stepBands(dt) {
      let n = 0;
      for (const B of bands) {
        const N = B.nodes, dr = Math.exp(-B.drag * dt);
        let k = 0;
        for (let i = 0; i < N.length; i++) {
          const q = N[i];
          q.age += B.fast ? dt * B.fast : dt;
          if (q.age > B.life) { B.cut = true; continue; }
          q.vx *= dr; q.vy *= dr; q.vz *= dr;
          const bl = B.blow * Math.min(1, q.age * 2);
          q.x += (q.vx + wind.x * bl) * dt; q.y += (q.vy + B.rise) * dt; q.z += (q.vz + wind.z * bl) * dt;
          N[k++] = q;
        }
        N.length = k;
        if (k || B.open) bands[n++] = B;
      }
      bands.length = n;
    }

    const H = { x: 0, y: 0, z: 0, age: 0, u: 0, k: 1, sx: 0, sy: 1, sz: 0, w: 0, g: 0, h: 0, t: 0 };
    function drawBand(B) {
      const N = B.nodes;
      if (!N.length) return;
      if (B.open && B.head) { H.x = B.head.x; H.y = B.head.y; H.z = B.head.z; H.u = B.head.u; H.k = B.head.k; N.push(H); }
      const n = N.length;
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i < n; i++) {
        const q = N[i], A = N[Math.max(0, i - 1)], C = N[Math.min(n - 1, i + 1)];
        let tx = C.x - A.x, ty = C.y - A.y, tz = C.z - A.z;
        const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
        let ex = cam.x - q.x, ey = cam.y - q.y, ez = cam.z - q.z;
        const d = Math.hypot(ex, ey, ez) || 1; ex /= d; ey /= d; ez /= d;
        let sx = ty * ez - tz * ey, sy = tz * ex - tx * ez, sz = tx * ey - ty * ex;
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 0.02) { sx /= sl; sy /= sl; sz /= sl; } else if (i) { sx = px; sy = py; sz = pz; } else { sx = 0; sy = 1; sz = 0; }
        if (i) { if (sx * px + sy * py + sz * pz < 0) { sx = -sx; sy = -sy; sz = -sz; } }
        else {
          // Keep the same edge on the same side from frame to frame.
          if (B.sx != null && sx * B.sx + sy * B.sy + sz * B.sz < 0) { sx = -sx; sy = -sy; sz = -sz; }
          B.sx = sx; B.sy = sy; B.sz = sz;
        }
        q.sx = px = sx; q.sy = py = sy; q.sz = pz = sz;
        const t = clamp01(q.age / B.life);
        const gr = 0.6 * (1 - Math.exp(-q.age * B.grow)) + 0.4 * t;
        q.w = (B.w0 + (B.w1 - B.w0) * gr) * (0.6 + 0.4 * q.k);
        q.t = t;
        q.g = B.gain * q.k * (1 - smooth(B.hold, 1, t)) * (i === 0 ? 0 : i === 1 && B.cut ? smooth(0, 1, (B.life - N[0].age) / 0.06) : 1) * (!B.open && i === n - 1 ? 0 : 1) * near(d, q.w) * (0.25 + 0.75 * smooth(0.05, 0.4, sl));
        q.h = B.heat * clamp01(1 - q.age / B.cool);
      }
      for (let i = 0; i + 1 < n && m < MAX; i++) {
        const A = N[i], C = N[i + 1];
        if (A.g < 0.004 && C.g < 0.004) continue;
        const j = m++ * 4;
        set4(iA, j, A.x, A.y, A.z, A.w); set4(iB, j, C.x, C.y, C.z, C.w);
        set4(iC, j, BAND, A.t, C.t, A.g); set4(iD, j, A.sx, A.sy, A.sz, C.g);
        set4(iE, j, B.c0[0], B.c0[1], B.c0[2], A.u * B.grain); set4(iF, j, C.sx, C.sy, C.sz, C.u * B.grain);
        set4(iG, j, A.h, C.h, B.seed, B.pull);
      }
      if (N[n - 1] === H) N.pop();
    }

    const C3 = [0, 0, 0], Q0 = V(0, 0, 0), Q1 = V(0, 0, 0);
    function drawOne(p) {
      const t = clamp01(p.age / p.life);
      if (p.kind === PUFF || p.kind === WISP) {
        const gr = 0.6 * (1 - Math.exp(-p.age * p.grow)) + 0.4 * Math.pow(t, 0.7);
        // Billow cards are cropped to the part of the frame the simulation fills.
        const w = (p.s0 + (p.s1 - p.s0) * gr) * (p.kind === PUFF ? 0.5 : 1);
        const g = p.gain * Math.min(1, p.age / p.fin) * (1 - smooth(p.hold, 1, t)) * near(far(p.x, p.y, p.z), w * (p.kind === PUFF ? 1.4 : 1));
        if (g < 0.01) return;
        const ct = Math.min(1, t * 1.3);
        for (let c = 0; c < 3; c++) C3[c] = p.c0[c] + (p.c1[c] - p.c0[c]) * ct;
        let frame = p.f0, heat = 0;
        if (p.kind === PUFF && p.burn) {
          const play = p.age / p.burn;
          frame = p.f0 + (p.f1 - p.f0) * Math.min(1, play);
          if (play < 1.1) heat = Math.max(0.01, p.heat - smooth(0.5, 1.1, play) * 1.3);
        }
        const fray = p.fray0 + (p.fray1 - p.fray0) * (p.age0 ? smooth(0.1, p.age0, p.age) : smooth(0.05, 0.9, t));
        put(p.kind, p.x, p.y, p.z, w, p.ax, p.ay, p.az, p.st + (p.st1 - p.st) * t, t, p.seed, g, frame, heat, p.pull, fray, C3, p.glow * clamp01(1 - p.age / 0.6), p.o, p.spin * p.age, 0);
        return;
      }
      const fade = t < p.hold ? 1 : clamp01(1 - (t - p.hold) / (1 - p.hold));
      if (p.kind === STREAK) {
        const rx = p.vx - p.cx, ry = p.vy - p.cy, rz = p.vz - p.cz, sp = Math.hypot(rx, ry, rz) || 1;
        const d = far(p.x, p.y, p.z), g = p.gain * fade * (p.close ? smooth(1.5, 4, d) : smooth(2, 6, d));
        if (g < 0.01) return;
        put(STREAK, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * t, rx, ry, rz, Math.min(p.len, p.age + 0.01, p.most / sp), 0.2, 1, g, p.px, Math.max(0, p.tint - t * 0.9), p.pull, 0.9, NONE, 0);
      } else if (p.kind === SHARD) {
        const g = Math.min(1, (1 - t) * 5) * smooth(2, 5, far(p.x, p.y, p.z));
        if (g < 0.01) return;
        put(SHARD, p.x, p.y, p.z, p.s0, 0, 0, 0, p.st, t, p.seed, g, p.rot, 0.3 + 0.7 * Math.abs(Math.cos(p.age * p.flip + p.seed * 9)), p.pull, p.hot * clamp01(1 - p.age / 0.8), p.c0, 0);
      } else {
        const e = 1 - (1 - t) * (1 - t), w = p.s0 + (p.s1 - p.s0) * e;
        const g = p.gain * fade * Math.min(1, 0.35 + p.age / p.fin) * (inside ? smooth(4, 12, far(p.x, p.y, p.z)) : 1);
        if (g < 0.01) return;
        put(GLOW, p.x, p.y, p.z, w, 0, 1, 0, 1, t, p.seed, g, p.torn, p.tint, p.pull, 0, NONE, 0);
      }
    }

    function update(dt, rate) {
      cam = host.camera.position;
      U.blast.value = D.FPBlastFire ? D.FPBlastFire.tex : null;
      const c = craft();
      if (!c) return;
      inside = !fall && !!(host.st && (host.st.cockpit || host.st.zoomOn || host.st.zoomHeld));
      if (dt > 0) {
        const o = c.position;
        if (fin(prev.x)) {
          const vx = (o.x - prev.x) / dt, vy = (o.y - prev.y) / dt, vz = (o.z - prev.z) / dt;
          if (Math.hypot(vx, vy, vz) < 200) { const k = 1 - Math.exp(-dt * 12); vel.x += (vx - vel.x) * k; vel.y += (vy - vel.y) * k; vel.z += (vz - vel.z) * k; }
          else { vel.x = vel.y = vel.z = 0; }
        }
        prev.x = o.x; prev.y = o.y; prev.z = o.z;
      }
      clock += dt;
      load *= Math.exp(-dt * 0.7);
      const rdt = dt * (rate || 1);

      // Rounds in flight.
      let n = 0;
      for (const s of shots) {
        const was = s.t;
        if (s.lead && !s.done) { s.t = s.r.t; if ((s.idle = s.t > was ? 0 : (s.idle || 0) + dt) > 1) { close(s.band); byId.delete(s.r.id); continue; } } else s.t += rdt;
        if (s.flash && was < 0 && s.t >= 0) glow(s.a.x, s.a.y, s.a.z, 1.1, 0.8, 0.08, 0.8, { torn: 1, tint: 0.3 });
        if (!s.done) aimOf(s);
        if (!s.lead && !s.done && s.t >= s.dur) { s.done = true; if (s.stop && s.spot) ping(s.spot); }
        const end = s.dur * (1 + s.over) + (s.stop ? s.tail : 0);
        if (s.done && s.t >= end) continue;
        if (s.band && !s.done) { pathOf(s, s.t / s.dur, Q0); lay(s.band, Q0.x, Q0.y, Q0.z); }
        shots[n++] = s;
      }
      shots.length = n;

      for (let i = gushes.length - 1; i >= 0; i--) {
        const G = gushes[i];
        G.t += dt;
        if (G.t > G.secs || (fall && fall.crashed)) { close(G.B); gushes.splice(i, 1); continue; }
        world(G.sp.x, G.sp.y, G.sp.z, P);
        const k = 1 - smooth(0.3, 1, G.t / G.secs);
        lay(G.B, P.x, P.y, P.z, vel.x * 0.35, vel.y * 0.35 + 0.5, vel.z * 0.35, k);
        if ((G.acc += dt * 15 * room()) >= 1) {
          G.acc = 0;
          puff(P.x, P.y, P.z, { vx: vel.x * 0.4 + rnd(1.5), vy: vel.y * 0.4 + rr(0, 2), vz: vel.z * 0.4 + rnd(1.5), drag: 2, s0: 0.9 * G.size, s1: rr(2.2, 2.9) * G.size, grow: 3, life: rr(0.8, 1.3), gain: 1.2 * k + 0.2,
            burn: G.t < 0.25 ? 0.22 : 0, heat: 1.1, fray0: 0.25, fray1: 1, fin: 0.05, hold: 0.25, o: [rnd(0.6), 0.4, rnd(0.6)] });
        }
      }
      for (let i = loose.length - 1; i >= 0; i--) {
        const L = loose[i], dr = Math.exp(-L.drag * dt);
        L.life -= dt;
        L.vx *= dr; L.vy = L.vy * dr - L.grav * dt; L.vz *= dr;
        L.x += L.vx * dt; L.y += L.vy * dt; L.z += L.vz * dt;
        if (L.life <= 0 || L.y < ground(L.x, L.z)) { close(L.B, L.x, L.y, L.z); loose.splice(i, 1); continue; }
        lay(L.B, L.x, L.y, L.z);
      }
      smokeTrail(dt);
      if (fall) {
        const W = fall.wing;
        if (W && !W.rest) {
          const o = W.h.position, dr = Math.exp(-1.1 * dt);
          W.vx *= dr; W.vz *= dr; W.vy = W.vy * dr - 12 * dt;
          o.x += W.vx * dt; o.y += W.vy * dt; o.z += W.vz * dt;
          W.h.rotateZ(fall.side * 4.5 * dt); W.h.rotateX(2.2 * dt);
          lay(W.B, o.x, o.y, o.z);
          if (o.y < ground(o.x, o.z) + 0.4) { W.rest = true; close(W.B); }
        }
        if (!fall.crashed && (fall.shed -= dt) <= 0) {
          fall.shed = rr(0.35, 0.6);
          world(0, 1, 0.5, P);
          burning(P.x, P.y, P.z, 8);
          scraps({ x: fall.low, y: 0.6, z: 0.5, nx: fall.low, ny: 0.3, nz: 0 }, 2, 0.18, true);
        }
      }
      stepBands(dt);

      n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += p.fast ? dt * p.fast : dt;
        if (p.age >= p.life) continue;
        const smoky = p.kind === PUFF || p.kind === WISP;
        if (p.on) world(p.on.x + p.on.nx * 0.3, p.on.y + p.on.ny * 0.3, p.on.z, p);
        else if (p.age >= 0) {
          if (smoky) {
            const dr = Math.exp(-p.drag * dt), bl = p.blow * (0.3 + 0.7 * Math.min(1, p.age));
            p.vx *= dr; p.vy = p.vy * dr + p.rise * dt; p.vz *= dr;
            p.x += (p.vx + wind.x * bl) * dt; p.y += p.vy * dt; p.z += (p.vz + wind.z * bl) * dt;
          } else if (p.kind === STREAK) {
            // Drag acts on the motion relative to the air the craft drags along, which itself dies away.
            const dr = Math.exp(-p.drag * dt), dc = Math.exp(-1.5 * dt);
            p.vx = p.cx * dc + (p.vx - p.cx) * dr; p.vy = p.cy * dc + (p.vy - p.cy) * dr - p.grav * dt; p.vz = p.cz * dc + (p.vz - p.cz) * dr;
            p.cx *= dc; p.cy *= dc; p.cz *= dc;
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          } else if (p.kind === SHARD && !p.rest) {
            const dr = Math.exp(-p.drag * dt);
            p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
            p.rot += p.spin * dt;
            if (p.y < p.g + 0.1) { p.g = ground(p.x, p.z); if (p.y < p.g + 0.1) { p.y = p.g + 0.1; p.rest = true; p.life = Math.min(p.life, p.age + 0.6); } }
          }
        }
        const d = Math.max(0, far(p.x, p.y, p.z) - (p.front ? p.front * clamp01(1.2 - p.age / (p.burn || 0.3)) : 0));
        p.key = (smoky ? 2e8 : p.kind === SHARD ? 1e8 : 0) + d * d;
        list[n++] = p;
      }
      list.length = n;
      if (n > 1) list.sort((a, b) => b.key - a.key);

      m = 0;
      for (const B of bands) drawBand(B);
      let i = 0;
      for (; i < n && list[i].key >= 1e8; i++) if (list[i].age >= 0) drawOne(list[i]);
      if (burnK > 0.03 && !inside && !(fall && fall.crashed)) {
        const side = fall ? fall.low : 1, sp = Math.hypot(vel.x, vel.y, vel.z);
        world(ENGINE[0] * side, ENGINE[1] - 0.1, ENGINE[2] - 1.2, P);
        turnW(0, 0.12, 1, F);
        let ax = F.x, ay = F.y + 1.2 * (1 - smooth(2, 15, sp)), az = F.z;
        if (sp > 3) { ax = -vel.x / sp; ay = -vel.y / sp + ay * 0.5; az = -vel.z / sp; }
        const L = (3.5 + Math.min(5, sp * 0.13)) * (0.5 + 0.5 * burnK) * (fall ? 1.3 : 1), w = (0.9 + 0.5 * burnK) * (fall ? 1.4 : 1);
        put(FLAME, P.x, P.y, P.z, w, ax, ay, az, L, clock % 1000, 0.37, burnK, 1.05, 0, 1.2, 0, NONE, 0);
        put(FLAME, P.x, P.y, P.z, w * 0.7, ax, ay + 0.1, az, L * 0.7, (clock * 1.3) % 1000, 0.71, burnK, 1.15, 0, 1.3, 0, NONE, 0);
        put(GLOW, P.x + ax, P.y + ay, P.z + az, 1.8 * w, 0, 1, 0, 1, 0, 0.5, 0.35 * burnK, 0.6, 0.2, 1.5, 0, NONE, 0);
      }
      for (; i < n; i++) if (list[i].age >= 0) drawOne(list[i]);
      for (const L of loose) put(STREAK, L.x, L.y, L.z, L.w, L.vx, L.vy, L.vz, 0.04, 0.2, 1, Math.min(1, L.life * 6), 1.3, 1.1, 1, 0.9, NONE, 0);
      for (const s of shots) {
        if (s.t < 0) continue;
        const head = s.t / s.dur, span = Math.min(s.tail, s.K.most / (s.len / s.dur)) / s.dur;
        let k1 = head, k0 = Math.max(0, head - span), g = s.gain * Math.min(1, 0.4 + s.t / 0.04);
        if (s.stop) k1 = Math.min(1, head);
        else g *= 1 - smooth(1 + s.over * 0.3, 1 + s.over, head);
        if (k1 <= k0 && head > 0.01) continue;
        if (g < 0.01) continue;
        pathOf(s, k0, Q0); pathOf(s, Math.max(k1, k0 + 1e-3), Q1);
        const d = Math.min(far(Q1.x, Q1.y, Q1.z), far(Q0.x, Q0.y, Q0.z));
        g *= inside ? smooth(5, 16, d) : smooth(4, 12, d);
        if (g < 0.01) continue;
        put(STREAK, Q1.x, Q1.y, Q1.z, Math.min(s.core, d * (inside ? 0.006 : 0.007)), Q1.x - Q0.x, Q1.y - Q0.y, Q1.z - Q0.z, 1, clamp01(1 - (head - k0) / span), clamp01(1 - (head - k1) / span), g, s.K.px, s.K.tint, 0.6, 1, NONE, 0);
        if (s.kind === 'rocket' && !s.done) put(GLOW, Q1.x, Q1.y, Q1.z, 1.3, 0, 1, 0, 1, 0, 0.3, 0.45 * g, 0.4, 0.8, 1, 0, NONE, 0);
      }
      // For the first frames one empty instance makes sure the shader is ready before it is needed.
      if (warm > 0 && !m) put(GLOW, 0, -1e4, 0, 0.01, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, NONE, 0);
      drawn = geo.instanceCount = m;
      mesh.visible = m > 0;
      if (m) for (const k of SPEC) { const a = geo.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * 4); a.needsUpdate = true; }
    }

    function clearAll() {
      list.length = shots.length = bands.length = gushes.length = loose.length = 0;
      byId.clear();
      if (fall && fall.wing && fall.wing.h.parent) fall.wing.h.parent.remove(fall.wing.h);
      fall = trail = null; trailOn = burnK = load = trailRun = 0;
      drawn = geo.instanceCount = 0;
      mesh.visible = false;
      prev.x = NaN; vel.x = vel.y = vel.z = 0;
    }

    return { mesh, host, list, shots, bands, stats, fire, land, feed, down, pose, crash, update, clear: clearAll, get count() { return drawn; }, get fall() { return fall; } };
  }

  // ---------- the one in use ----------
  const made = new WeakMap();
  let cur = null;
  const ready = () => !!cur && !api.off && !!(D.FPBlastFire && D.FPBlastFire.tex) && !!cur.mesh.material.uniforms.wisps.value;

  const api = {
    off: false, create, spot, clear: () => cur && cur.clear(), clearOf: clear, pace, LOOK, STREAK, PUFF, WISP, BAND, SHARD, GLOW, FLAME,
    reseed: (n) => { dice = n || 9182; },
    get now() { return cur; },
    /** Take off. host: { THREE, fx, camera, craft, st, ground }. */
    begin(host) {
      api.end();
      if (!host || !host.fx || !host.craft) return false;
      const fx = host.fx, G = fx.airGuns, R = fx.airRounds;
      if (!G || !R || !G.mesh || !R.mesh || !R.mesh.material.uniforms.noise || !G.mesh.material.uniforms.wisps) return false;
      const H = D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null;
      let S = made.get(fx.group);
      if (!S) {
        const shared = Object.assign({}, G.mesh.material.uniforms, { noise: R.mesh.material.uniforms.noise });
        S = create(host.THREE, fx.group, shared, { wind: (H && H.breeze) || { x: 0, z: -1.5 }, dust: fx.dustColor });
        made.set(fx.group, S);
      }
      Object.assign(S.host, { camera: host.camera, craft: host.craft, st: host.st, ground: host.ground });
      if (S.mesh.parent !== fx.group) fx.group.add(S.mesh);
      S.clear();
      S.update(0);
      cur = S;
      return true;
    },
    end() {
      if (!cur) return;
      cur.clear();
      if (cur.mesh.parent) cur.mesh.parent.remove(cur.mesh);
      cur.host.craft = null;
      cur = null;
    },
    fire(r, v) { return ready() && cur.fire(r, !!(v && v.info && v.info.infantry)); },
    land(r) { return ready() && cur.land(r); },
    trail(k) { if (!ready()) return false; cur.feed(k); return true; },
    down(f) { return ready() && cur.down(f); },
    pose(f, c, dt) { if (cur && cur.fall) cur.pose(f, c, dt); },
    crash(f) { return ready() && cur.crash(f); },
    draws() { return ready(); },
    update(dt, rate) { if (!cur) return; if (api.off) { if (cur.count) cur.clear(); return; } cur.update(dt, rate); },
  };
  D.FPFlakFx = api;
})(typeof window !== 'undefined' ? window : globalThis);
