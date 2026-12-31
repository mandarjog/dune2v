/* global Dune2 */
/**
 * Explosions and burning wrecks seen from the ornithopter. The puffs are the same
 * ones the tactical inset draws; only their look in flight changes. Blasts burn as
 * lobes of the simulated explosion (D.FPBlastFire's atlas) and their smoke keeps
 * the simulation's billows until it frays into wisps. Wreck smoke rises as dark,
 * self-shadowed billows that tear apart toward the top of the column.
 *
 * Each card faces the eye, but its turn about that line is fixed in the world,
 * so the picture on it neither spins with the camera nor flips as the craft
 * passes overhead. Spliced into the cloud shader of js/fp/effects.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const hash = (s, k) => (s * k) % 1;

  // iA: size, turn, frame, 0. iB: ground, heat, firelight, fray.
  // iC: place in the whole cloud, age. iD: -3, wisp frame, seed, pull toward the eye.
  // iE: kind (0 blast, 1 column), 0, 0, 0.
  const VERT = `
      if (iD.x < -2.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 n = toCam / dist;
        // The shortest turn from straight up to the line of sight: steady overhead.
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 U = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float c = cos(iA.y), s = sin(iA.y);
        vec3 ax = R * c + U * s, ay = U * c - R * s;
        float size = iA.x;
        // The card is cropped to the part of the frame the simulation fills.
        vec2 pc = position.xy * 0.86;
        vec3 off = (ax * pc.x + ay * pc.y) * size;
        vec4 mv = viewMatrix * vec4(iPos + off, 1.0);
        float d = max(0.1, -mv.z);
        mv.xyz *= max(0.3, 1.0 - size * iD.w / d);
        vCol = iCol;
        vCol.a *= smoothstep(2.0 + size * 0.3, 6.0 + size * 1.1, dist);
        vQ = pc * 2.0;
        vS = pc * 0.8;
        vR = vec2(pc.y, -pc.x) * 0.9;
        vSun = vec3(dot(sunDir, ax), dot(sunDir, ay), dot(sunDir, fn));
        vT = vec4(ax.y, ay.y, fn.y, iE.x);
        float expo = clamp(0.5 + dot(iC.xyz, sunDir) * 0.6 + iC.y * 0.35, 0.0, 1.0);
        vC = vec4(dot(iC.xyz, ax), dot(iC.xyz, ay), expo, iC.w);
        vD = vec4(-3.0, iD.y, iA.z, iB.w);
        vE = vec4(iB.y, iB.z, 0.0, 0.0);
        vUv = vec2(0.0);
        vUp = off.y / max(size, 0.01);
        vH = (iPos.y + off.y - iB.x) / max(0.6, size * 0.22);
        vAhead = pow(max(dot(-n, sunDir), 0.0), 6.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -2.5) {
        float f = vD.z, f0 = floor(f), last = f < 32.0 ? 31.0 : 63.0;
        float fray = vD.w, age = vC.w, heat = vE.x, kind = vT.w;
        vec2 dx = dFdx(vS) / 8.0, dy = dFdy(vS) / 8.0;
        vec2 wx = dFdx(vR) / 8.0, wy = dFdy(vR) / 8.0;
        vec2 aq = abs(vQ); float rim = 1.0 - smoothstep(0.72, 0.86, max(max(aq.x, aq.y), length(vQ) * 0.88));
        float soft = blastAt(vS, f0, dx * 5.0 + vec2(0.004, 0.0), dy * 5.0 + vec2(0.0, 0.004)).b;
        if (soft < 0.01) discard;
        vec3 w = wispAt(vR, vD.y, wx, wy);
        vec2 q = vS + (w.rb - vec2(0.3, 0.2)) * (0.04 + fray * 0.08);
        vec3 b = blastAt(q, f0, dx, dy);
        // Only burning lobes play through the frames; smoke holds one and churns by its warp.
        if (heat > 0.0) b = mix(b, blastAt(q, min(f0 + 1.0, last), dx, dy), fract(f));
        float inner = smoothstep(0.55, 0.97, b.b);
        float rel = clamp(b.g - 0.46, -0.3, 0.35) * inner;
        float up = dot(vQ, vT.xy);

        // Fire: hotter toward the heart of the whole blast, cooling inward from the coolest folds.
        float tt = 0.0, burn = 0.0;
        if (heat > 0.0) {
          float heart = 1.0 - smoothstep(0.1, 1.6, length(vQ + vC.xy * 1.0));
          tt = b.r + rel * 0.3 + (w.r - 0.35) * 0.25 + (heat - 1.0) * 0.4 + (heart - 0.4) * 0.36 - (1.0 - b.b) * 0.16;
          tt *= step(0.01, b.r);
          burn = smoothstep(0.1, 0.5, tt);
        }

        // Smoke: a dense billow whose rim is torn, eaten away from outside as it ages.
        float plume = step(0.5, kind);
        float body = soft * 0.95 + b.b * 0.2 + (w.r - 0.3) * (0.9 + plume * 0.5 + fray * 1.0) + rel * 0.6 - fray * 0.62 - plume * 0.08;
        float e = smoothstep(0.2, 1.3 + plume * 0.35, body) * smoothstep(0.0, 0.45 + plume * 0.25, soft);
        float cut = 0.08 + age * 0.36 + (0.3 - w.b) * (0.15 + age * 0.6);
        float den = clamp((w.r - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
        den = max(den, w.b * (0.2 + age * 0.5) * (1.0 - age * 0.5));
        float wisp = (1.0 - exp(-den * 3.0)) * smoothstep(0.25, 0.9, fray) * smoothstep(0.0, 0.3, soft);
        float cov = max(e * 0.95, wisp * 0.85);
        cov = mix(cov, min(1.0, b.b * (0.7 + 0.5 * b.b)), burn);
        // Dense smoke thickens without hardening its edge.
        float a = mix(1.0 - exp(-cov * vCol.a * 1.45), min(1.0, cov * vCol.a), burn) * rim * smoothstep(0.0, 1.0, vH);
        if (a < 0.004) discard;

        // Light in the world: the side of each billow and of the whole cloud that faces the sun.
        vec3 nrm = normalize(vec3(vQ * 0.9, 0.75));
        float face = dot(nrm, vSun);
        float expo = vC.z;
        float det = rel * mix(1.4, 1.3, plume) + (w.g - 0.5) * (0.3 + fray * 0.4);
        float lit = clamp(0.5 + face * 0.35 + det, 0.0, 1.0);
        float sky = dot(nrm, vT.xyz);
        vec3 light = ambCol * (0.72 + sky * 0.22) * (0.6 + expo * 0.68) * (1.0 + det * 1.0) + sunCol * lit * (0.2 + expo * expo * 2.1);
        if (plume > 0.5) {
          // Soot stays dark: the exposure of the plain column, with deeper folds.
          light = ambCol * (0.8 + sky * 0.2) * (0.72 + expo * 0.45) * (1.0 + det * 0.8) + sunCol * lit * (0.45 + expo * 0.9);
        }
        light += sunCol * vAhead * (1.1 - cov * 0.8) * 0.5;
        vec3 col = vCol.rgb * max(light, vec3(0.0));
        if (vE.y > 0.0) {
          if (kind > 0.5) {
            float under = clamp(0.45 - up * 1.1 + rel * 2.0, 0.0, 1.2);
            col += vec3(1.0, 0.24, 0.035) * vE.y * under * under;
          } else {
            vec2 inward = -vC.xy / max(length(vC.xy), 0.3);
            float fc = clamp(0.55 + dot(vQ, inward) * 0.7 + rel * 1.6, 0.0, 1.4);
            col += vec3(1.0, 0.3, 0.06) * vE.y * fc * (0.3 + vCol.r * 3.0) * 0.3;
          }
        }
        if (heat > 0.0) {
          // Small on screen, the hottest folds would merge into white; hold them toward orange.
          vec3 fire = blackbody(tt * 0.92) * vec3(1.12, 0.86, 0.6);
          col = col * (1.0 - clamp(tt, 0.0, 1.0) * 0.75) + fire;
        }
        gl_FragColor = vec4(mix(col, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  const T = { fire: 1.1, smoke: 1.5, alpha: 1.5, hold: 0.9, fray: 2.6, keep: 0.4, span: 0.95, hot: 0.1, pull: 0.3, trail: 0.3, dirt: 0.6,
    cKeep: 0.6, cSize: 1.3, cAlpha: 2.1, cSpread: 0.1, cTone: 0.95, cFray: 0.5, cFray0: 0.2, glow: 0.12 };

  let count = 0;
  /** Mark a puff of wreck smoke, or of a cook-off. Draws no random numbers. */
  function mark(p, kind, x, z) {
    const sd = ((++count) * 0.6180339887 + Math.abs(x * 0.137 + z * 0.291)) % 1;
    p.air = { kind, sd, x, z, col: null, tick: 0, a: hash(sd, 3.91) * TAU, r: 0.3 + 0.7 * hash(sd, 9.17), pick: (count * 0.7548776662) % 1 };
    return p;
  }

  /** Whether this puff is drawn here. Strands, grit and fire trails keep their wisps. */
  const takes = (p) => !!p.air || (!!p.o && p.wispy && p.s1 > 1 && (p.lobe !== 0 || (!p.heat && p.fin < 0.5)));

  /** Squared distance to sort by: the hottest lobes show through those around them. */
  function key(p) {
    if (p.lobe > 0 && p.hub[4]) {
      const span = p.burn * p.hub[3] * T.span;
      if (p.age < span) {
        const d = Math.max(0, Math.sqrt(p.key) - p.hub[4] * 1.5 * (1 - p.age / span));
        return d * d;
      }
    }
    return p.key;
  }

  function write(A, m, x, y, z, r, g, b, a, size, turn, frame, ground, heat, glow, fray, ox, oy, oz, age, sd, kind) {
    const j = m * 4;
    A.iPos[m * 3] = x; A.iPos[m * 3 + 1] = y; A.iPos[m * 3 + 2] = z;
    A.iCol[j] = r; A.iCol[j + 1] = g; A.iCol[j + 2] = b; A.iCol[j + 3] = a;
    A.iA[j] = size; A.iA[j + 1] = turn; A.iA[j + 2] = frame; A.iA[j + 3] = 0;
    A.iB[j] = ground; A.iB[j + 1] = heat; A.iB[j + 2] = glow; A.iB[j + 3] = fray;
    A.iC[j] = ox; A.iC[j + 1] = oy; A.iC[j + 2] = oz; A.iC[j + 3] = age;
    A.iD[j] = -3; A.iD[j + 1] = Math.floor(sd * 640) % 64; A.iD[j + 2] = sd; A.iD[j + 3] = T.pull;
    A.iE[j] = kind; A.iE[j + 1] = 0; A.iE[j + 2] = 0; A.iE[j + 3] = 0;
    return true;
  }

  /** Write puff p as instance m. Returns false when it is left out. */
  function put(p, m, A) {
    const M = p.air, sd = M ? M.sd : p.seed, age = p.age, t = age / p.life;
    let a = p.a * Math.min(1, age / p.fin) * (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5);
    const grow = p.grow ? 0.55 * (1 - Math.exp(-age * p.grow)) + 0.45 * Math.pow(t, 0.7) : Math.pow(t, 0.6);
    const far = 1 + Math.min(0.6, Math.max(0, Math.sqrt(p.key) - 40) / 300);
    let size = (p.s0 + (p.s1 - p.s0) * grow) * 1.15 * far;
    const base = hash(sd, 7.31) < 0.5 ? 0 : 32;
    const bulge = 0.86 + hash(sd, 5.17) * 0.28;
    const c0 = p.c0, c1 = p.c1;
    let r = c0[0] + (c1[0] - c0[0]) * t, g = c0[1] + (c1[1] - c0[1]) * t, b = c0[2] + (c1[2] - c0[2]) * t;
    let x = p.x, y = p.y, z = p.z, heat = 0, glow = 0, frame, fray;
    const turn = p.rot - p.spin * age * 0.6;

    if (M && M.kind === 1) {
      // Wreck smoke: fewer, fuller billows that bulge out of the column to either side.
      const big = p.life > 6;
      if (big && M.pick > T.cKeep) return false;
      const ox = Math.cos(M.a) * M.r, oz = Math.sin(M.a) * M.r;
      const out = size * T.cSpread * smooth(0, 0.35, t);
      x += ox * out; z += oz * out; y += (hash(sd, 4.4) - 0.5) * out * 0.6;
      // Narrow and thin at the root, so the fire shows beneath.
      const root = big ? smooth(0.2, 2.2, age) : 1;
      size *= bulge * T.cSize * (big ? 0.8 + 0.2 * root : 0.95);
      a *= T.cAlpha * (big ? 0.7 + 0.3 * root : 0.9);
      if (big) y += 0.4;
      frame = base + 16 + Math.floor(hash(sd, 3.77) * 15);
      fray = T.cFray0 + T.cFray * smooth(0.15, 1, t);
      const tone = T.cTone * (0.9 + hash(sd, 6.1) * 0.2);
      r *= tone; g *= tone; b *= tone;
      if (p.lit) {
        const F = p.lit, k = clamp01(1 - (p.y - F.vents[0].at.y - 0.5) / 7);
        glow = T.glow * k * k * Math.min(1.6, F.light) * F.on;
      } else if (p.heat) glow = T.glow * 1.5 * clamp01(1 - age / 1.5);
      // Higher smoke sees more of the sky.
      return write(A, m, x, y, z, r, g, b, a, size, turn, frame, p.g, 0, glow, fray, ox, -0.1 + 0.6 * smooth(0, 0.6, t), oz, t, sd, 1);
    }
    if (M) {
      // A cook-off: a burst of fire that blackens into soot.
      const play = age / (p.burn * 1.5);
      const skip = 7 + hash(sd, 3.77) * 5;
      frame = base + skip + (30.99 - skip) * Math.min(1, play);
      if (play < 1.1) heat = Math.max(0.01, 1.15 + T.hot - smooth(0.7, 1.1, play) * 1.2);
      const ox = Math.cos(M.a) * 0.8, oz = Math.sin(M.a) * 0.8;
      const out = size * 0.25;
      x += ox * out; z += oz * out;
      size *= bulge * 1.7;
      fray = smooth(1, 3, age);
      return write(A, m, x, y, z, r, g, b, a, size, turn, frame, p.g, heat, 0.6 * clamp01(1 - age / 1.2), fray, ox, 0.2, oz, t, sd, 0);
    }

    const hold = T.hold * (0.6 + hash(sd, 11.3) * 0.8);
    if (p.lobe > 0) {
      const H = p.hub, span = p.burn * H[3] * T.span, play = age / span;
      const small = H[3] <= 1.1; // a shell burst
      const skip = Math.max(7, H[5]) + hash(sd, 3.77) * 5;
      frame = skip + (31 - skip) * Math.min(1, play);
      const w = smooth(0.6, 1.05, play);
      if (play < 1.1) heat = Math.max(0.01, p.heat - 0.2 + T.hot - smooth(0.75, 1.1, play) * 1.2);
      glow = p.glow * clamp01(1.1 - age / 1.4);
      const pullIn = H[2] * 0.6 * (1 - w);
      x += (H[0] - p.x) * pullIn;
      z += (H[1] - p.z) * pullIn;
      // The card is cropped to the part of the frame the simulation fills.
      const big = p.lobe * 0.8 * T.fire * (small ? 0.85 : 1) * (0.85 + 0.15 * Math.min(1, play * 4));
      size *= bulge * (big + (T.smoke * 1.1 - big) * smooth(0.6, 1.8, play));
      fray = small ? 0.25 * w + 0.75 * smooth(span * 0.8, span * 0.8 + T.fray * 0.7, age) : smooth(span * 0.8, span * 0.8 + T.fray, age);
      a *= 1 + (T.alpha - 1) * w;
    } else {
      if (p.lobe < 0) {
        if (hash(sd, 23.7) > T.keep) return false;
        const span = p.burn * p.hub[3] * T.span;
        const w = smooth(0.55, 1.0, age / span);
        if (w <= 0) return false;
        a *= w * 1.15;
        glow = p.glow * clamp01(1.1 - age / 1.4);
        fray = smooth(span * 0.8, span * 0.8 + T.fray, age);
      } else if (p.grav) {
        // Of the many puffs trailing thrown earth, draw fewer and fuller ones.
        if (hash(sd, 23.7) > T.trail) return false;
        size *= 1.3; a *= 1.3;
        fray = 0.15 + 0.85 * smooth(0.1, 1.1, age);
      } else {
        if (hash(sd, 23.7) > T.dirt) return false;
        fray = 0.15 + 0.85 * smooth(hold * 0.6, hold * 0.6 + T.fray, age);
      }
      frame = 16 + Math.floor(hash(sd, 3.77) * 15);
      size *= bulge * T.smoke;
      a *= T.alpha;
    }
    return write(A, m, x, y, z, r, g, b, a, size, turn, base + Math.min(30.99, frame), p.g, heat, glow, fray, p.o[0], p.o[1], p.o[2], t, sd, 0);
  }

  D.FPAirFire = { VERT, FRAG, mark, takes, key, put };
})(typeof window !== 'undefined' ? window : globalThis);
