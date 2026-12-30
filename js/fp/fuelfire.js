/* global Dune2 */
/**
 * Burning fuel inside a wreck, seen from the tank. Tongues of flame with a
 * white-hot heart and deep red fringes come up out of the openings; above them
 * pockets of burning vapour roll upward and blacken into the soot of the column
 * (lobes from D.FPBlastFire's atlas). The fire lights the underside of the smoke.
 * D.FPWreckFire drives it; js/fp/effects.js draws it among its smoke.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 12345;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

  // iPos root of a tongue or middle of a lobe; iA width, height, frame, mode (0, 1 tongues; 2 torn lick; 3 lobe);
  // iB lean x, lean z, tilt, mirror; iCol heat, cover, seed, fade; iC pull, wisp frame, age, firelight;
  // iD -2, soot, veil, fray.
  const VERT = `
      if (iD.x < -1.5) {
        vec3 toCam = cameraPosition - iPos;
        vec3 vd = normalize(toCam);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        bool lobe = iA.w > 1.5;
        vec3 right = lobe ? camR : normalize(vec3(camR.x, 0.0, camR.z) + 1e-5);
        vec3 up = lobe ? camU : normalize(mix(vec3(0.0, 1.0, 0.0), camU, smoothstep(0.4, 0.95, vd.y)));
        // The simulated frames leave a margin; trim the quad to what they fill.
        vec2 pc = lobe ? position.xy * 0.8 : vec2(position.x * 0.9, position.y);
        float y = pc.y + 0.5;
        vec3 p = iPos + right * pc.x * iA.x + up * (lobe ? pc.y : y - 0.12) * iA.y;
        if (!lobe) p.xz += iB.xy * y * y * iA.y;
        vec4 fm = viewMatrix * vec4(p, 1.0);
        float fd = max(0.1, -fm.z);
        fm.xyz *= max(0.2, 1.0 - iC.x / fd);
        vR = vec2(pc.x * iB.w + 0.5, y);
        vQ = pc * 2.0;
        float tc = cos(iB.z), ts = sin(iB.z);
        vS = vec2(tc * pc.x + ts * pc.y, -ts * pc.x + tc * pc.y) * vec2(iB.w, 1.0);
        vD = vec4(-2.0, iA.z, iA.w, iD.z);
        vCol = vec4(iCol.rgb, iCol.a * smoothstep(0.8, 3.0, fd));
        vC = vec4(iC.y, iC.z, iC.w, 0.0);
        vE = vec4(iD.y, iD.w, 0.0, 0.0);
        vT = vec4(0.0); vUv = vec2(0.0); vSun = mat3(viewMatrix) * sunDir; vUp = 0.0; vH = 1.0; vAhead = 0.0;
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * fd * fd));
        gl_Position = projectionMatrix * fm;
        return;
      }`;

  const PARS = `
    /** Light of burning fuel: dull red, through orange, to a pale yellow heart. */
    vec3 fuelLight(float t) {
      float k = clamp(t, 0.0, 1.3);
      vec3 c = vec3(0.4, 0.035, 0.004) * smoothstep(0.05, 0.32, k);
      c = mix(c, vec3(1.3, 0.2, 0.015), smoothstep(0.28, 0.58, k));
      c = mix(c, vec3(2.3, 0.66, 0.08), smoothstep(0.55, 0.9, k));
      return mix(c, vec3(3.3, 1.9, 0.7), smoothstep(0.9, 1.3, k));
    }`;

  const FRAG = `
      if (vD.x < -1.5) {
        float mode = floor(vD.z + 0.5), f = vD.y, vf = vC.x, seed = vCol.z;
        float fade = vCol.a * (1.0 - vK.w);
        vec3 rgb; float a;
        if (mode < 2.5) {
          vec2 dx = dFdx(vR) / vec2(16.0, 4.0), dy = dFdy(vR) / vec2(16.0, 4.0);
          vec3 pickF = vec3(equal(vec3(mode), vec3(0.0, 1.0, 2.0)));
          // Drawn in at the foot, where the flame leaves its opening.
          float pinch = mode > 1.5 ? 1.0 : 1.0 + 0.5 * (1.0 - smoothstep(0.08, 0.4, vR.y));
          vec2 fq = vec2(0.5 + (vR.x - 0.5) * pinch, vR.y);
          float t0 = dot(mix(flameAt(fq, f, dx, dy), flameAt(fq, f + 1.0, dx, dy), fract(f)), pickF);
          vec2 vq = (vR - 0.5) * vec2(0.6, 0.75) + vec2(seed - 0.5, fract(seed * 7.0) - 0.5) * 0.15;
          vec2 wdx = dFdx(vq) / 8.0, wdy = dFdy(vq) / 8.0;
          if (t0 < 0.03) discard;
          // The broad body of the flame, to pick out its folds.
          float broad = dot(flameAt(fq, f, vec2(0.0045, 0.0) + dx, vec2(0.0, 0.009) + dy), pickF);
          vec3 w = mix(wispAt(vq, vf, wdx, wdy), wispAt(vq, vf + 1.0, wdx, wdy), fract(vf));
          float y = vR.y, xr = abs(vR.x - 0.5) * 2.0;
          float fold = t0 - broad;
          // Soot eats into the upper flame.
          float soot = smoothstep(0.25, 0.85, w.r * 0.8 + w.b * 0.6) * vD.w * (mode > 1.5 ? 1.0 : smoothstep(0.25, 0.85, y));
          // The root comes raggedly out of the opening.
          float root = mode > 1.5 ? 1.0 : smoothstep(0.12, 0.34, y - xr * xr * 0.45 + (w.r - 0.35) * 0.4 + fold * 0.4);
          float temp = (t0 * 0.85 + fold * 1.1 + broad * 0.4) * vCol.x;
          temp *= mode > 1.5 ? 1.0 : mix(1.0, 0.68, smoothstep(0.3, 0.9, y));
          temp *= (1.0 - soot * 0.55) * mix(0.5, 1.0, root);
          a = smoothstep(0.06, 0.42, t0) * root * (1.0 - clamp(soot, 0.0, 0.9)) * fade;
          if (a < 0.004) discard;
          rgb = fuelLight(temp) * a;
          a *= vCol.y;
        } else {
          float f0 = floor(f), last = f < 32.0 ? 31.0 : 63.0;
          vec2 dx = dFdx(vS) / 8.0, dy = dFdy(vS) / 8.0;
          float soft = blastAt(vS, f0, dx * 5.0 + vec2(0.005, 0.0), dy * 5.0 + vec2(0.0, 0.005)).b;
          if (soft < 0.01) discard;
          vec3 w = wispAt(vS * 0.85, vf, dx * 0.85, dy * 0.85);
          vec2 q = vS + (w.rb - vec2(0.35, 0.3)) * 0.05;
          vec3 b = mix(blastAt(q, f0, dx, dy), blastAt(q, min(f0 + 1.0, last), dx, dy), fract(f));
          // The rim of the simulated frames is unreliable; only the inside burns.
          float inner = smoothstep(0.75, 0.98, b.b);
          float rel = clamp(b.g - 0.47, -0.3, 0.3) * inner;
          float rb = blastAt(q, f0, dx * 2.0 + vec2(0.0015, 0.0), dy * 2.0 + vec2(0.0, 0.0015)).r;
          // Hotter below, where the fuel comes from. Cooling eats inward from the coolest folds.
          float tt = (b.r * 0.85 + rb * 0.3) + (vCol.x - 1.0) + (rel * 0.35 - vQ.y * 0.3) * smoothstep(0.0, 0.3, rb);
          tt = (tt - (1.0 - smoothstep(0.5, 0.95, soft)) * 0.6) * step(0.02, rb);
          float burn = smoothstep(0.12, 0.55, tt);
          // Cooled soot frays at the rim and thins into the column.
          float body = soft * 0.85 + (w.r - 0.3) * (0.8 + vE.y) + rel * 0.5 - vE.y * 0.6;
          float e = smoothstep(0.3, 1.15, body) * smoothstep(0.0, 0.3, soft);
          float cov = mix(e * vE.x * smoothstep(0.0, 0.5, vC.y), min(1.0, soft * 1.1) * 0.92, burn);
          a = min(1.0, cov) * fade;
          if (a < 0.004) discard;
          float lit = clamp(0.5 + rel * 1.5 + vQ.y * 0.15, 0.0, 1.0);
          vec3 col = vec3(0.036, 0.032, 0.029) * (ambCol * (0.85 + vQ.y * 0.25) * (1.0 + rel * 1.2) + sunCol * lit * 0.8);
          float under = clamp(0.4 - vQ.y * 1.2 + rel * 2.0, 0.0, 1.2);
          col += vec3(1.0, 0.24, 0.035) * vC.z * under * under * 0.16;
          col = col * (1.0 - burn * 0.8) + fuelLight(tt) * smoothstep(0.08, 0.4, tt);
          rgb = col * a;
          a *= mix(1.0, vCol.y, burn);
        }
        gl_FragColor = vec4(rgb / max(a, 1e-3), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * max(a, 1e-3), min(a, 1.0));
        return;
      }`;

  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);

  function item(o) {
    return Object.assign({ fuel: true, x: 0, y: 0, z: 0, w: 1, h: 1, f: 0, mode: 0, lx: 0, lz: 0, tilt: 0, flip: 1, heat: 1, cover: 0.8, seed: rand(), a: 1, pull: 0.6, vf: 0, age: 0, glow: 0, soot: 0.5, veil: 0.6, fray: 0, bias: 0, key: 0 }, o);
  }

  /** host: { wind, budget }. */
  function create(host) {
    const state = new Map();
    let clock = 0, tick = 0;

    function start(F) {
      const S = { vents: [], lobes: [], bang: 0, seen: tick };
      F.vents.forEach((V, i) => {
        const v = V.v, n = 2;
        const tongues = [];
        const a0 = rand() * TAU;
        for (let j = 0; j < n; j++) {
          const a = a0 + (j / n) * TAU * 1.3, r = j ? rr(0.5, 0.95) * v.spread : 0;
          tongues.push(item({
            ox: Math.cos(a) * r, oz: Math.sin(a) * r * 1.5, s: j ? rr(0.7, 0.9) : 1.1, wide: rr(0.75, 0.9),
            f: rand() * 64, fps: rr(22, 30), mode: v.side ? 0 : j % 2 ? 1 : 0, flip: rand() < 0.5 ? -1 : 1,
            ph: rand() * 50, bias: rr(0.2, 1.5), drop: rr(-0.15, 0.15),
          }));
        }
        S.vents.push({ tongues, next: rand() * 0.2 });
      });
      state.set(F, S);
      return S;
    }

    function lobe(S, V, size, k, o) {
      const a = rand() * TAU, r = rr(0.1, 0.9) * V.v.spread;
      const v1 = rand() < 0.5;
      S.lobes.push(item(Object.assign({
        mode: 3, x: V.at.x + Math.cos(a) * r, y: V.at.y + size * rr(0.1, 0.24), z: V.at.z + Math.sin(a) * r,
        vx: Math.cos(a) * rr(0.1, 0.6), vy: rr(1.4, 2.6) * (0.5 + 0.5 * k), vz: Math.sin(a) * rr(0.1, 0.6),
        t: 0, life: rr(1.3, 1.8), burn: rr(0.8, 1.15), s0: size * rr(0.72, 0.95) * k, s1: size * rr(1.25, 1.6) * k, tall: rr(1.05, 1.25),
        f0: (v1 ? 32 : 0), skip: rr(5, 10), tilt: rnd(0.9), spin: rnd(0.5), flip: rand() < 0.5 ? -1 : 1,
        hot: rr(1.0, 1.12), cover: 0.85, soot: 0.6, pull: Math.min(1.0, size * 0.22), bias: rr(-0.4, 1.6), drag: 0.4,
      }, o)));
    }

    return {
      /** Add this frame's flames of fire F to `out`. */
      draw(F, dt, cam, size, lean, detail, out) {
        const S = state.get(F) || start(F);
        S.seen = tick;
        const W = host.wind, sc = F.obj.scale.x;
        const alive = F.fed > 0 && !F.r.out;
        const room = Math.max(0.3, host.budget());
        F.vents.forEach((V, i) => {
          const G = S.vents[i], v = V.v;
          if (V.now < 0.03) return;
          const facing = v.side ? smooth(-0.45, 0.05, (V.nx * (cam.x - V.at.x) + V.nz * (cam.z - V.at.z)) / Math.max(1, Math.hypot(cam.x - V.at.x, cam.z - V.at.z))) : 1;
          if (facing <= 0) return;
          G.tongues.forEach((T, j) => {
            const show = j < 1 || (j < 2 && i === 0) ? 1 : detail;
            if (show <= 0) return;
            const flick = 0.72 + 0.56 * surge(clock * 1.7, T.ph);
            T.f = (T.f + dt * T.fps) % 64;
            const h = size * v.size * T.s * (0.45 + 0.55 * V.now) * flick * (v.side ? 0.95 : 1.15);
            if (v.side) {
              T.x = V.at.x + V.nx * 0.25 - V.nz * T.oz * 1.5;
              T.z = V.at.z + V.nz * 0.25 + V.nx * T.oz * 1.5;
            } else {
              T.x = V.at.x + T.ox * sc;
              T.z = V.at.z + T.oz * sc;
            }
            T.y = V.at.y - (v.side ? 0.2 : 0.3 + T.drop);
            T.h = h;
            T.w = h * T.wide * (v.side ? 0.85 : 1.05);
            T.lx = W.x * lean + V.nx * 0.12;
            T.lz = W.z * lean + V.nz * 0.12;
            T.a = clamp01(V.now * 2.2) * show * facing * (v.side ? 0.8 : 1);
            T.heat = (v.side ? 1.0 : 1.1) + 0.2 * Math.min(1.2, V.now) + F.flare * 0.08;
            T.cover = 0.8;
            T.veil = v.side ? 0.7 : 0.75;
            T.pull = v.side ? 0.6 : Math.min(1.4, size * 0.3);
            T.vf = (T.seed * 64 + clock * 12) % 64;
            out.push(T);
          });
          // Pockets of burning vapour rolling up out of the fire.
          if (dt > 0 && alive && !v.side && V.now > 0.2) {
            G.next -= dt * (0.5 + V.now * 0.7);
            if (G.next <= 0) {
              G.next = (i === 0 ? rr(0.08, 0.17) : rr(0.2, 0.4)) / room / (0.5 + 0.5 * detail);
              const sz = size * v.size, k = 0.4 + 0.6 * Math.min(1.2, V.now);
              if (rand() < 0.85) lobe(S, V, sz, k);
              else lobe(S, V, sz, k, { mode: 2, f: rand() * 64, y: V.at.y + sz * rr(0.3, 0.45), vy: rr(2.6, 3.8), life: rr(0.5, 0.85), s0: sz * rr(0.5, 0.7) * k, s1: sz * rr(0.7, 0.95) * k, hot: 1.25, bias: rr(0.3, 1.5) });
            }
          }
        });
        if (S.bang) {
          S.bang = 0;
          const M = F.vents[0];
          for (let i = 0; i < 4; i++) {
            const a = (i / 4) * TAU + rnd(0.5), sp = i ? rr(1.8, 3.5) : 0;
            lobe(S, M, size, i ? 1.4 : 1.7, { y: M.at.y + size * 0.3, vx: Math.cos(a) * sp * 1.5, vz: Math.sin(a) * sp * 1.5, vy: rr(4, 7), drag: 2.8, life: rr(1.8, 2.4), burn: rr(0.9, 1.3), skip: rr(7, 10), hot: 1.0, soot: 0.65, bias: 2, wait: i * 0.04, quick: 1, tall: 1.05 });
          }
        }
        const fire = Math.min(1.5, F.light);
        for (let i = S.lobes.length - 1; i >= 0; i--) {
          const q = S.lobes[i];
          if (q.wait > 0) { q.wait -= dt; continue; }
          q.t += dt;
          if (q.t >= q.life) { S.lobes.splice(i, 1); continue; }
          const t = q.t / q.life, b = Math.min(1, q.t / q.burn);
          const dr = Math.exp(-q.drag * dt);
          q.vx *= dr; q.vz *= dr; q.vy = q.vy * dr + 2.2 * dt;
          q.x += (q.vx + W.x * 0.25 * (0.4 + t)) * dt; q.y += q.vy * dt; q.z += (q.vz + W.z * 0.25 * (0.4 + t)) * dt;
          q.tilt += q.spin * dt;
          if (q.mode === 2) {
            q.f = (q.f + dt * 28) % 64;
            q.h = q.s0 + (q.s1 - q.s0) * t; q.w = q.h * 0.75;
            q.a = Math.sin(Math.PI * Math.min(1, t * 1.0)) * F.on;
            q.heat = q.hot * (1.2 - 0.7 * t); q.veil = 0.3 + t * 0.9;
            q.vf = (q.seed * 64 + clock * 12) % 64;
            out.push(q);
            continue;
          }
          q.f = q.f0 + Math.min(30.99, q.skip + ((q.quick ? 30 : 24) - q.skip) * b + (q.quick ? 0 : 6 * t));
          const g = q.quick ? 1 - Math.exp(-q.t * 5) * 0.8 - 0.2 * (1 - t) : 1 - (1 - t) * (1 - t);
          q.w = q.s0 + (q.s1 - q.s0) * g; q.h = q.w * q.tall;
          q.heat = q.hot - 0.1 * b - smooth(0.6, 1, b) * 0.8;
          q.a = (q.quick ? 0.6 + 0.4 * smooth(0, 0.04, t) : smooth(0, 0.1, t)) * (1 - smooth(0.55, 1, t)) * F.on;
          q.fray = smooth(0.3, 1, t) * 0.8; q.age = q.quick ? 1 : t * 1.5;
          q.glow = fire * (1 - t) * 1.2;
          q.vf = Math.floor(q.seed * 64);
          out.push(q);
        }
      },
      flare(F) { const S = state.get(F); if (S) S.bang = 1; return !!S; },
      begin(dt) { clock += dt; tick++; },
      end(cam, out) {
        for (const [F, S] of state) if (S.seen !== tick) state.delete(F);
        for (let i = 0; i < out.length; i++) {
          const T = out[i];
          if (!T.fuel) continue;
          const y = T.y + (T.mode > 1.5 ? 0 : T.h * 0.3);
          const d = Math.max(0, Math.sqrt((T.x - cam.x) ** 2 + (y - cam.y) ** 2 + (T.z - cam.z) ** 2) - 1.2 - T.bias);
          T.key = d * d;
        }
      },
      clear() { state.clear(); },
    };
  }

  /** Write one item into the instance arrays of the smoke pool. */
  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.w; A.iA[j + 1] = p.h; A.iA[j + 2] = p.f; A.iA[j + 3] = p.mode;
    A.iB[j] = p.lx; A.iB[j + 1] = p.lz; A.iB[j + 2] = p.tilt; A.iB[j + 3] = p.flip;
    A.iCol[j] = p.heat; A.iCol[j + 1] = p.cover; A.iCol[j + 2] = p.seed; A.iCol[j + 3] = p.a;
    A.iC[j] = p.pull; A.iC[j + 1] = p.vf; A.iC[j + 2] = p.age; A.iC[j + 3] = p.glow;
    A.iD[j] = -2; A.iD[j + 1] = p.soot; A.iD[j + 2] = p.veil; A.iD[j + 3] = p.fray;
    A.iE[j + 3] = 0;
  }

  D.FPFuelFire = { VERT, PARS, FRAG, create, put };
})(typeof window !== 'undefined' ? window : globalThis);
