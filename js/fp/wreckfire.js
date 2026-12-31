/* global Dune2 */
/**
 * Fire inside a knocked-out tank. Flames lick out of the deck, hatches and gun
 * ports of the hull, surge and die back, throw embers and light the burnt plate.
 * js/fp/effects.js owns the simulation and draws the flames among its smoke.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  const rr = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

  // ---------- drawing, spliced into the smoke shaders ----------
  // iPos root; iA width, frame, kind, height; iB lean x, lean z, strength, veil;
  // iCol heat, cover, seed, fade; iC.x pull toward the eye. iD.x < 0 marks a flame.
  const VERT = `
      if (iD.x < 0.0) {
        vec3 root = vec3(iPos.x, iPos.y + lift, iPos.z);
        vec3 toCam = cameraPosition - root;
        vec3 vd = normalize(toCam);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 right = normalize(vec3(camR.x, 0.0, camR.z) + 1e-5);
        // Upright from the ground; tipped back toward an eye high overhead.
        float steep = smoothstep(0.4, 0.95, vd.y);
        bool puff = mod(iA.z, 4.0) > 1.5;
        vec3 up = puff ? camU : normalize(mix(vec3(0.0, 1.0, 0.0), camU, steep));
        if (puff) right = camR;
        float y = position.y + 0.5;
        vec3 p = root + right * position.x * iA.x + up * (puff ? position.y : y - 0.1) * iA.w;
        if (!puff) p.xz += iB.xy * y * y * iA.w;
        vec4 fm = viewMatrix * vec4(p, 1.0);
        float fd = max(0.1, -fm.z);
        // Pull toward the eye along the sight line so the hull does not slice the flame.
        fm.xyz *= max(0.2, 1.0 - (iC.x + iA.x * pull) / fd);
        vD = vec4(-1.0, iA.y, iA.z, iB.w);
        vR = vec2(iA.z > 3.5 ? 0.5 - position.x : position.x + 0.5, y);
        vCol = vec4(iCol.rgb, iCol.a * smoothstep(0.8, 3.0, fd));
        vC = vec4(iB.z, iC.y, 0.0, 0.0);
        vT = vec4(0.0); vQ = vec2(0.0); vUv = vec2(0.0); vSun = vec3(0.0); vUp = 0.0; vH = 1.0; vAhead = 0.0;
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * fd * fd));
        gl_Position = projectionMatrix * fm;
        return;
      }`;

  const PARS = `
    uniform sampler2D flames;
    vec3 flameAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 16.0), 3.0 - floor(f / 16.0));
      return textureGrad(flames, (clamp(q, 0.01, 0.99) + cell) / vec2(16.0, 4.0), dx, dy).rgb;
    }`;

  const FRAG = `
      if (vD.x < 0.0) {
        vec2 dx = dFdx(vR) / vec2(16.0, 4.0), dy = dFdy(vR) / vec2(16.0, 4.0);
        float kind = mod(floor(vD.z + 0.5), 4.0);
        vec3 pickF = vec3(equal(vec3(kind), vec3(0.0, 1.0, 2.0)));
        float f = vD.y;
        float t0 = dot(mix(flameAt(vR, f, dx, dy), flameAt(vR, f + 1.0, dx, dy), fract(f)), pickF);
        if (t0 < 0.03) discard;
        float y = vR.y;
        // Soot rolling through the fire swallows parts of it, most of all toward the top.
        float vf = vC.y;
        vec2 vq = (vR - 0.5) * vec2(0.55, 0.7) + vec2(vCol.z - 0.5, 0.0) * 0.2;
        vec2 wdx = dFdx(vq) / 8.0, wdy = dFdy(vq) / 8.0;
        vec3 w = mix(wispAt(vq, vf, wdx, wdy), wispAt(vq, vf + 1.0, wdx, wdy), fract(vf));
        float soot = smoothstep(0.3, 0.9, w.r * 0.8 + w.b * 0.6) * vD.w * (kind > 1.5 ? 1.0 : 0.15 + y * 1.2);
        // Roots narrow into the opening and fade out, so no straight edge shows.
        float xr = abs(vR.x - 0.5) * 2.0;
        float root = kind > 1.5 ? 1.0 : smoothstep(0.04, 0.3, y - xr * xr * 0.25 + (w.b - 0.3) * 0.12);
        float temp = t0 * vCol.x * (1.0 - soot * 0.6);
        float a = smoothstep(0.08, 0.52, t0) * root * (1.0 - clamp(soot, 0.0, 0.92)) * vCol.a * vC.x * (1.0 - vK.w);
        if (a < 0.004) discard;
        vec3 col = vec3(0.5, 0.05, 0.006) * smoothstep(0.05, 0.3, temp);
        col = mix(col, vec3(1.6, 0.32, 0.03), smoothstep(0.25, 0.55, temp));
        col = mix(col, vec3(2.6, 0.85, 0.12), smoothstep(0.55, 0.95, temp));
        col = mix(col, vec3(3.2, 1.7, 0.55), smoothstep(0.95, 1.4, temp));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Mostly added light, with some cover so it holds against bright sand.
        gl_FragColor = vec4(gl_FragColor.rgb * a, min(1.0, a * vCol.y));
        return;
      }`;

  // ---------- where fire gets out ----------
  const plans = new Map();

  /** Upward-facing plate of a hull, for finding the deck under a point. */
  function deckOf(geo) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, S = geo.attributes.surf.array;
    const tris = [];
    for (let i = 0; i < P.length / 3; i += 3) {
      if (S[i * 4] > 1.5 || N[i * 3 + 1] < 0.5) continue;
      tris.push(i * 3);
    }
    return (x, z) => {
      let top = -1;
      for (const o of tris) {
        const ax = P[o], az = P[o + 2], bx = P[o + 3] - ax, bz = P[o + 5] - az, cx = P[o + 6] - ax, cz = P[o + 8] - az;
        const d = bx * cz - cx * bz;
        if (Math.abs(d) < 1e-6) continue;
        const u = ((x - ax) * cz - cx * (z - az)) / d, v = (bx * (z - az) - (x - ax) * bz) / d;
        if (u < 0 || v < 0 || u + v > 1) continue;
        top = Math.max(top, P[o + 1] + u * (P[o + 4] - P[o + 1]) + v * (P[o + 7] - P[o + 1]));
      }
      return top;
    };
  }

  /** The openings of one model that fire escapes through, in the model's own meters. */
  function plan(obj) {
    const U = obj.userData, key = U.nation + ':' + U.model;
    if (plans.has(key)) return plans.get(key);
    let geo = null;
    if (obj.crowd && obj.crowd.K) geo = (obj.crowd.K.airTank || obj.crowd.K).parts[0].geo;
    else if (obj.children[0] && obj.children[0].isLOD) geo = obj.children[0].levels[obj.children[0].levels.length - 1].object.geometry;
    if (geo && D.FPTankKit) geo = D.FPTankKit.plain(geo) || geo;
    const deck = geo && geo.attributes.surf ? deckOf(geo) : () => -1;
    const L = U.len || 6, H = U.height || 2.5, half = U.half || 1.5;
    const on = (x, z) => { const y = deck(x, z); return [x, y > 0.3 ? y : H * 0.7, z]; };
    const open = U.vents || [];
    const mounts = D.FPWW1.mounts(obj);
    const turret = mounts.find((m) => !m.arc);
    const vents = [];
    // The main fire comes up through the deck over the engine.
    let mz = L * 0.14;
    if (turret && Math.abs(turret.t.position.z - mz) < 1.1) mz = turret.t.position.z + 1.2;
    const main = on(0, mz);
    vents.push({ at: main, n: [0, 0], k: 1, size: 1, n3: 6, spread: Math.min(0.9, half * 0.45) });
    // A second through a cupola, the loosened turret ring or further along the deck.
    const cup = open.filter((o) => o.top).sort((a, b) => Math.abs(b.at[2] - mz) - Math.abs(a.at[2] - mz))[0];
    let second;
    if (turret) second = { at: [turret.t.position.x, turret.t.position.y + 0.1, turret.t.position.z], spread: 0.8 };
    else if (cup && Math.abs(cup.at[2] - mz) > 1.2) second = { at: cup.at, spread: 0.3 };
    else second = { at: on(half * 0.15, -L * 0.16), spread: 0.35 };
    vents.push({ at: second.at, n: [0, 0], k: 0.75, size: 0.72, n3: 3, spread: second.spread });
    // Hatches, louvres and gun ports in the sides, one to each flank.
    const sides = open.filter((o) => !o.top && o.at[1] > 0.6).map((o) => ({ at: [o.at[0], o.at[1] + o.h * 0.1, o.at[2]], n: o.n, w: o.w, rank: o.w * o.h }));
    for (const m of mounts) {
      if (!m.arc) continue;
      const c = m.arc[0];
      sides.push({ at: [m.t.position.x, m.t.position.y + 0.15, m.t.position.z], n: [-Math.sin(c), -Math.cos(c)], w: 0.4, rank: 0.15 });
    }
    sides.sort((a, b) => b.rank - a.rank);
    for (const s of [-1, 1]) {
      let o = sides.find((q) => q.n[0] * s > 0.4) || (s > 0 ? sides.find((q) => Math.abs(q.n[0]) <= 0.4) : null);
      if (!o) {
        // No opening on this flank: fire spills over the edge of the deck.
        const e = on(s * half * 0.45, mz - L * 0.12 * s);
        o = { at: e, n: [s * 0.5, 0], w: 0.5 };
      }
      vents.push({ at: o.at, n: o.n, k: 0.6, size: 0.32 + Math.min(0.08, o.w * 0.1), n3: 2, spread: 0.12, side: true });
    }
    const P = { vents, scale: Math.max(0.7, Math.min(1.25, 0.55 + L * 0.07)) };
    plans.set(key, P);
    return P;
  }

  /** Slow, uneven surging of a fire. */
  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);

  /**
   * host: { spark(x, y, z, o), wind, K, budget }.
   */
  function create(THREE, host) {
    const fires = new Map();
    const items = [];
    let clock = 0;
    // Seen from the tank, fuel burns as D.FPFuelFire draws it. The plain flames are kept for the inset.
    const fuel = host.fuel || null;

    const tongue = (v, i) => {
      const a = Math.random() * TAU, r = i ? rr(0.4, 1) * v.spread : 0;
      return {
        flame: true, ox: Math.cos(a) * r, oz: Math.sin(a) * r * 1.5, s: i ? rr(0.55, 0.95) : 1.15,
        f: Math.random() * 64, fps: rr(20, 30), kind: (i % 2) + (Math.random() < 0.5 ? 4 : 0),
        ph: Math.random() * 50, seed: Math.random(), wide: rr(0.8, 1.1), bias: rr(-0.3, 1.4),
      };
    };

    function start(r) {
      const obj = r.v.obj, P = plan(obj);
      const F = { r, obj, P, k: 1, on: 0, fed: 0, flare: 0, ph: Math.random() * 50, puffs: [], puffIn: 0, emberIn: 0, burst: 0, light: 0, mat: obj.charred || null };
      F.vents = P.vents.map((v, i) => ({
        v, at: new THREE.Vector3(), nx: 0, nz: 0, ph: Math.random() * 50, now: 0,
        // Lesser openings go out first.
        dies: i === 0 ? 0.36 : i === 1 ? 0.48 : rr(0.5, 0.6),
        tongues: Array.from({ length: v.n3 }, (_, j) => tongue(v, j)),
      }));
      fires.set(r, F);
      return F;
    }

    function place(F) {
      const m = F.obj.matrixWorld, e = m.elements;
      for (const V of F.vents) {
        V.at.fromArray(V.v.at).applyMatrix4(m);
        V.nx = e[0] * V.v.n[0] + e[8] * V.v.n[1];
        V.nz = e[2] * V.v.n[0] + e[10] * V.v.n[1];
        const l = Math.hypot(V.nx, V.nz);
        if (l > 1e-4) (V.nx /= l), (V.nz /= l);
      }
    }

    function drop(F) {
      fires.delete(F.r);
      if (F.mat && F.obj.charred === F.mat) F.mat.userData.char.vents.forEach((u) => (u.w = 0));
    }

    return {
      items,
      /** Keep a wreck's fire going. Returns the fire, whose `src` is where its smoke should leave. */
      feed(r, k) {
        const F = fires.get(r) || start(r);
        F.k = k;
        F.fed = 1.2;
        F.obj.updateMatrixWorld();
        place(F);
        F.src = F.vents[Math.random() < 0.7 ? 0 : 1].at;
        return F;
      },
      flare(x, z) {
        let lit = false;
        for (const F of fires.values()) {
          const p = F.obj.position;
          if (Math.hypot(p.x - x, p.z - z) < 5) { F.flare = 1; F.burst = 1; if (fuel && fuel.on() && fuel.flare(F)) lit = true; }
        }
        return lit;
      },
      /** How strongly the fire nearest (x, z) burns just now. */
      glowAt(x, z) {
        let best = null, bd = 8;
        for (const F of fires.values()) {
          const d = Math.hypot(F.obj.position.x - x, F.obj.position.z - z);
          if (d < bd) (bd = d), (best = F);
        }
        return best;
      },

      update(dt, cam) {
        clock += dt;
        items.length = 0;
        const K = host.K, W = host.wind;
        const rich = !!fuel && fuel.on();
        if (fuel) fuel.begin(dt);
        const ws = Math.hypot(W.x, W.z), lean = Math.min(0.35, ws * 0.045) / Math.max(ws, 0.01);
        for (const F of fires.values()) {
          F.fed -= dt;
          const alive = F.fed > 0 && !F.r.out;
          F.on = clamp01(F.on + (alive ? dt * 1.5 : -dt * 1.2));
          if (!alive && F.on <= 0) { drop(F); continue; }
          F.flare = Math.max(0, F.flare - dt * 1.3);
          place(F);
          const p = F.obj.position, d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
          const sc = F.obj.scale.x;
          const gain = K.on ? 1.25 : K.air ? 1.1 + Math.min(0.8, Math.max(0, d - 40) / 250) : 1;
          const size = 4.4 * F.P.scale * (K.on ? 1.3 : sc) * gain;
          const whole = surge(clock * 0.6, F.ph);
          const detail = K.on ? 0 : clamp01((70 - d) / 25);
          let total = 0;
          F.vents.forEach((V, i) => {
            const life = smooth(V.dies, V.dies + 0.2, F.k);
            const s = surge(clock, V.ph);
            // Side openings gutter: they flare up and sink back to a glow.
            const amt = V.v.side ? 0.2 + smooth(0.35, 0.7, s) * 0.9 : 0.6 + 0.6 * s * (0.6 + whole * 0.8);
            V.now = life * F.on * Math.min(1.5, amt + F.flare * 0.7) * (0.6 + 0.4 * F.k);
            total += V.now * V.v.k;
            if (F.mat) F.mat.userData.char.vents[i].set(V.at.x + V.nx * 0.35, V.at.y + (V.v.side ? 0.25 : 0.7), V.at.z + V.nz * 0.35, V.now * (0.5 + 0.5 * V.v.k));
            if (V.now < 0.03) return;
            // Flames from the far flank stay behind the hull.
            const facing = V.v.side && !K.on ? smooth(-0.45, 0.05, (V.nx * (cam.x - V.at.x) + V.nz * (cam.z - V.at.z)) / Math.max(1, Math.hypot(cam.x - V.at.x, cam.z - V.at.z))) : 1;
            if (facing <= 0) return;
            const n = K.on ? (i < 2 ? 2 : 0) : V.tongues.length;
            for (let j = 0; j < n; j++) {
              const T = V.tongues[j];
              const show = j < 1 || (j < 2 && i === 0) || K.on ? 1 : detail;
              if (show <= 0) continue;
              const flick = 0.75 + 0.5 * surge(clock * 1.7, T.ph);
              T.f = (T.f + dt * T.fps) % 64;
              const h = size * V.v.size * T.s * (0.45 + 0.55 * V.now) * flick;
              if (V.v.side) {
                // Hug the plate, so the flame licks up out of the opening.
                T.x = V.at.x + V.nx * 0.25 - V.nz * T.oz;
                T.z = V.at.z + V.nz * 0.25 + V.nx * T.oz;
              } else {
                T.x = V.at.x + T.ox * sc;
                T.z = V.at.z + T.oz * sc;
              }
              T.y = V.at.y - (V.v.side ? 0.15 : 0.3);
              T.h = h;
              T.w = h * T.wide * (i === 0 ? 1.0 : V.v.side ? 0.75 : 0.9);
              T.lx = W.x * lean + V.nx * 0.12;
              T.lz = W.z * lean + V.nz * 0.12;
              T.a = clamp01(V.now * 2.2) * show * facing;
              T.str = V.v.side ? 0.75 : 0.85;
              T.heat = (V.v.side ? 0.9 : 0.98) + 0.25 * Math.min(1.2, V.now) + F.flare * 0.2;
              // Enough cover that overlapping tongues keep their color instead of piling up to white.
              T.cover = 0.7;
              T.veil = K.on ? 0.3 : V.v.side ? 0.9 : 0.8;
              T.pull = V.v.side ? 0.6 : 0.8;
              T.vf = (T.seed * 64 + clock * 14) % 64;
              items.push(T);
            }
          });
          F.light = total;
          if (F.mat) F.mat.userData.char.time.value = clock;

          // Tongues torn loose that roll up into the smoke.
          const M = F.vents[0];
          if (dt > 0 && alive && M.now > 0.15) {
            F.puffIn -= dt * (0.4 + M.now);
            if (F.puffIn <= 0) {
              F.puffIn = rr(0.1, 0.3) / Math.max(0.5, host.budget());
              const V = Math.random() < 0.7 || F.vents[1].now < 0.2 ? M : F.vents[1];
              F.puffs.push({ flame: true, x: V.at.x + rnd(0.5), y: V.at.y + size * 0.32 * V.v.size, z: V.at.z + rnd(0.5), vx: rnd(0.6), vy: rr(2.4, 3.6), vz: rnd(0.6), age: 0, life: rr(0.5, 0.95), s: size * rr(0.5, 0.8) * V.v.size, f: Math.random() * 64, kind: 2 + (Math.random() < 0.5 ? 4 : 0), seed: Math.random(), lx: 0, lz: 0, cover: 0.5, veil: 0.7, pull: 0.3, bias: rr(-0.3, 1.2) });
            }
            // Embers carried up the draught, in ones and in flurries.
            if (!K.on && d < 80) {
              F.emberIn -= dt * total;
              if (Math.random() < dt * 0.25 * total) F.burst = Math.max(F.burst, 0.5);
              F.burst = Math.max(0, F.burst - dt * 1.5);
              if (F.burst > 0) F.emberIn -= dt * 16 * F.burst;
              while (F.emberIn <= 0) {
                F.emberIn += rr(0.25, 0.8);
                const V = F.vents[Math.random() < 0.75 ? 0 : 1 + Math.floor(Math.random() * 3)];
                const S = V.now > 0.2 ? V : M;
                host.spark(S.at.x + rnd(0.6), S.at.y + rr(0.3, 1.5), S.at.z + rnd(0.6), {
                  vx: rnd(1.2) + S.nx + W.x * 0.4, vy: rr(2.5, 5.5), vz: rnd(1.2) + S.nz + W.z * 0.4, life: rr(1.2, 2.8), s0: rr(0.03, 0.06), s1: 0.02, st: 0.02,
                  c0: [4, rr(1.0, 1.6), 0.2], c1: [1.4, 0.2, 0.02], ember: Math.random() * 100,
                });
              }
            }
          }
          for (let i = F.puffs.length - 1; i >= 0; i--) {
            const q = F.puffs[i];
            q.age += dt;
            if (q.age >= q.life) { F.puffs.splice(i, 1); continue; }
            const t = q.age / q.life;
            q.x += (q.vx + W.x * 0.3) * dt; q.y += q.vy * dt; q.z += (q.vz + W.z * 0.3) * dt;
            q.f = (q.f + dt * 30) % 64;
            q.h = q.s * (0.8 + t * 0.5); q.w = q.h * 0.85;
            q.a = Math.sin(Math.PI * t) * 0.9 * F.on;
            q.str = 1; q.heat = 1.15 - t * 0.5;
            q.vf = (q.seed * 64 + clock * 14) % 64;
            items.push(q);
          }
          if (rich) fuel.draw(F, dt, cam, size, lean, detail, items);
        }
        if (fuel) fuel.end(cam, items);
        for (const T of items) {
          if (T.fuel) continue;
          // Sorted among the smoke, some in front of it and some behind.
          const y = T.y + ((T.kind & 3) === 2 ? 0 : T.h * 0.3);
          const d = Math.max(0, Math.sqrt((T.x - cam.x) ** 2 + (y - cam.y) ** 2 + (T.z - cam.z) ** 2) - 1.2 - T.bias);
          T.key = d * d;
        }
      },
      clear() {
        for (const F of [...fires.values()]) drop(F);
        items.length = 0;
        if (fuel) fuel.clear();
      },
    };
  }

  D.FPWreckFire = { VERT, PARS, FRAG, create, plan };
})(typeof window !== 'undefined' ? window : globalThis);
