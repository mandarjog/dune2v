/* global Dune2 */
/**
 * Machine-gun and rifle fire, and where its rounds strike, seen from the tank.
 * A gun gives a short, narrow tongue of flame rooted at the muzzle, one for each
 * round of a burst, and a thin wisp of smoke. Rounds land on the plate they
 * strike and glance off it in a spray of sparks; in sand they kick up a cloud
 * of dust that loosens and settles; on rock and concrete they knock out chips
 * and a puff of dust. Flashes, sparks, spurts and chips share one instanced
 * mesh; lingering dust and smoke go to the pool of js/fp/effects.js, which keeps
 * the older effects for the other views. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 6132;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const fin = (v) => Number.isFinite(v);
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

  const SPARK = 0, TONGUE = 1, BLOOM = 2, SPURT = 3, CHIP = 4;
  const GAP = 0.08; // seconds between the rounds of one burst, as in effects.js
  const MAX = 1200;

  // iA: place, half width. iB: axis or velocity, length. iC: kind, age 0..1, seed, gain.
  // iD: heat or density, pull toward the eye, cover or shade, ground. iE: colour.
  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD; attribute vec3 iE;
    uniform float scale; uniform float fogDen; uniform vec3 sunDir;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec3 vE;
    void main() {
      float kind = iC.x;
      vec3 c = (viewMatrix * vec4(iA.xyz, 1.0)).xyz;
      vec3 ax = mat3(viewMatrix) * iB.xyz;
      float d = max(0.1, -c.z);
      float px = d / scale;
      vec2 q = position.xy * 2.0;
      float al = length(ax);
      vec3 an = al > 1e-4 ? ax / al : vec3(1.0, 0.0, 0.0);
      vec3 toC = c / max(length(c), 1e-3);
      vec3 s3 = cross(an, toC);
      float across = length(s3);
      s3 = across > 1e-3 ? s3 / across : vec3(1.0, 0.0, 0.0);
      vec3 sv = mat3(viewMatrix) * sunDir;
      float gain = iC.w, w = iA.w, face = 1.0;
      vec3 p = c;
      vec2 uv = q;
      vL = vec4(0.0, 0.0, 0.0, 0.0);
      float ahead = pow(max(dot(toC, sv), 0.0), 5.0);
      if (kind < 0.5 || kind > 3.5) {
        // A streak: its head where it is, its tail back along the way it came.
        vec3 tail = c - ax * iB.w;
        // Sparks stay short however fast they fly.
        if (kind < 0.5) tail = c - ax * min(iB.w, 0.75 / max(al, 1.0));
        tail.z = min(tail.z, -0.3);
        float core = max(w, (kind < 0.5 ? 0.85 : 0.85) * px);
        gain *= mix(kind < 0.5 ? 0.7 : 0.45, 1.0, w / core);
        vec2 dv = c.xy / d - tail.xy / -tail.z;
        float L = length(dv);
        vec2 dir = L > 1e-6 ? dv / L : vec2(1.0, 0.0);
        float e = position.x + 0.5;
        float R = kind < 0.5 ? 3.0 : 1.6;
        p = mix(tail, c, e);
        p.xy += (dir * q.x + vec2(-dir.y, dir.x) * q.y) * core * R;
        face = min(L * d / core, 400.0);
        uv = vec2(e * face + q.x * R, q.y * R);
        vL.x = dot(sv.xy, vec2(-dir.y, dir.x));
      } else if (kind < 1.5) {
        float e = position.x + 0.5;
        float ww = max(w, 2.2 * px);
        gain *= mix(0.7, 1.0, w / ww);
        p = c + an * e * max(iB.w, 7.0 * px) + s3 * q.y * ww;
        uv = vec2(e, iC.z < 0.5 ? q.y : -q.y);
        gain *= smoothstep(0.2, 0.6, across);
      } else if (kind < 2.5) {
        vec2 dir = vec2(cos(iC.z * 6.283), sin(iC.z * 6.283));
        float ww = max(w, 3.0 * px);
        gain *= mix(0.7, 1.0, w / ww) * mix(1.0, 1.0 - smoothstep(0.35, 0.75, across), iB.w);
        p.xy += (dir * q.x + vec2(-dir.y, dir.x) * q.y) * ww;
      } else {
        // A part of a cloud of thrown dust, drawn out along its throw at first.
        vec2 flat2 = an.xy;
        float fl = length(flat2);
        vec2 up = fl > 0.05 ? flat2 / fl : vec2(0.0, 1.0);
        vec2 side = vec2(up.y, -up.x);
        float st = 1.0 + (iB.w - 1.0) * smoothstep(0.2, 0.8, across);
        vec2 off = up * q.y * w * st + side * q.x * w;
        p.xy += off;
        face = st;
        vL = vec4(dot(sv.xy, side), dot(sv.xy, up), (iA.y + off.y - iD.w) / max(0.12, w * 0.5), ahead);
      }
      float pd = max(0.1, -p.z);
      p *= max(0.3, 1.0 - iD.y / pd);
      float fog = 1.0 - exp(-fogDen * fogDen * d * d);
      vP = vec4(uv, face, kind);
      vQ = vec4(iC.y, iC.z, gain * smoothstep(0.3, 1.0, d), iD.z);
      vR = vec4(iD.x, fog, 0.0, 0.0);
      vE = iE;
      gl_Position = c.z > -0.3 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform sampler2D noise; uniform sampler2D flash; uniform sampler2D wisps; uniform sampler2D blast;
    uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR; varying vec4 vL; varying vec3 vE;
    vec3 flashAt(vec2 q, float f) {
      vec2 cell = vec2(mod(f, 4.0), 1.0 - floor(f / 4.0));
      vec2 dx = dFdx(q) / vec2(4.0, 2.0), dy = dFdy(q) / vec2(4.0, 2.0);
      return textureGrad(flash, (clamp(q, 0.005, 0.995) + cell) / vec2(4.0, 2.0), dx, dy).rgb;
    }
    vec3 wispAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(wisps, (clamp(q, 0.02, 0.98) + cell) / 8.0, dx, dy).rgb;
    }
    vec3 blastAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(blast, (clamp(q + 0.5, 0.01, 0.99) + cell) / 8.0, dx, dy).rgb;
    }
    vec3 burn(float t) {
      t = clamp(t, 0.0, 1.4);
      vec3 c = vec3(1.0, 0.16, 0.02) * smoothstep(0.0, 0.3, t);
      c = mix(c, vec3(2.6, 0.75, 0.1), smoothstep(0.25, 0.6, t));
      c = mix(c, vec3(4.4, 2.2, 0.65), smoothstep(0.55, 0.95, t));
      return mix(c, vec3(6.5, 5.0, 3.2), smoothstep(0.95, 1.35, t));
    }
    void main() {
      float kind = floor(vP.w + 0.5), age = vQ.x, seed = vQ.y, gain = vQ.z, cover = vQ.w, fog = vR.y;
      vec3 col = vec3(0.0); float a = 0.0;
      if (kind < 0.5) {
        float len = vP.z, u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y));
        if (r > 3.0) discard;
        float k = len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0;
        float core = exp(-r * r * 1.3), halo = exp(-r * 1.3) * (1.0 - smoothstep(1.6, 3.0, r));
        float fade = mix(0.4, 1.0, k * k) * smoothstep(0.0, 0.25, k + step(len, 0.5));
        float g = gain * (1.0 - fog * 0.85);
        col = (burn(vR.x * mix(0.7, 1.0, k)) * core * 1.4 + vec3(1.6, 0.5, 0.1) * halo * 0.35) * fade * g;
        a = core * fade * cover * min(g, 1.0);
      } else if (kind < 1.5) {
        // A tongue of flame: pinched at the muzzle, fullest a third of the way out, ragged at the tip.
        float e = vP.x, y = vP.y;
        vec3 b = flashAt(vec2(e, y * 0.5 + 0.5), mod(floor(seed * 97.0), 4.0));
        float n = texture2D(noise, vec2(e * 0.5 + seed * 7.0, y * 0.6 + seed * 3.0)).g;
        float prof = (0.12 + 0.5 * sin(3.14159 * pow(clamp(e, 0.0, 1.0), 0.7))) * (0.6 + 0.8 * n);
        float body = clamp(1.0 - abs(y) / max(prof, 0.02), 0.0, 1.0) * (1.0 - smoothstep(0.4, 0.95, e + (n - 0.5) * 0.6));
        float gone = smoothstep(0.4, 1.0, age);
        float t = clamp(max(body, b.r * 1.05 * (1.0 - smoothstep(0.75, 1.0, abs(y)))) - gone * 0.7 * (1.2 - b.g), 0.0, 1.0);
        t *= (1.0 - smoothstep(0.85, 1.0, e));
        float den = smoothstep(0.08, 0.35, t);
        float g = gain * (1.0 - fog * 0.85);
        col = burn((0.35 + t * t * 0.95) * vR.x) * den * g;
        a = den * cover * min(g, 1.0);
      } else if (kind < 2.5) {
        // The flash seen end-on, or the glint of a strike: a tight hot heart in a ragged fringe.
        float r = length(vP.xy);
        if (r > 1.0) discard;
        vec3 b = flashAt(vP.xy * 0.5 + 0.5, 4.0 + mod(floor(seed * 97.0), 2.0));
        float gone = smoothstep(0.35, 1.0, age);
        float heart = exp(-r * r * 14.0);
        float t = clamp(max(heart, b.r * (1.0 - smoothstep(0.3, 0.9, r)) * 0.9) - gone * 0.5, 0.0, 1.0);
        float den = smoothstep(0.05, 0.45, t);
        float g = gain * (1.0 - fog * 0.85);
        col = (burn((0.3 + t) * vR.x) * den + vec3(1.4, 0.55, 0.14) * exp(-r * r * 5.0) * (1.0 - r) * 0.25) * g;
        a = den * cover * min(g, 1.0);
      } else if (kind < 3.5) {
        vec2 q = vP.xy;
        float r = length(q);
        vec2 o = vec2(seed * 13.1, seed * 7.7);
        float loose = smoothstep(0.1, 0.9, age);
        vec2 nc = q * 0.28 + o + vec2(0.0, -age * 0.12);
        vec4 n1 = texture2D(noise, nc);
        vec4 n2 = texture2D(noise, nc * 1.9 + 0.41);
        // A simulated billow, warped so that no two share an outline.
        float ang = seed * 40.0 + age * 0.5;
        mat2 R = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
        vec2 bq = R * q * 0.42 + (vec2(n1.r, n2.r) - 0.5) * 0.16;
        float fr = (fract(seed * 17.0) < 0.5 ? 0.0 : 32.0) + 10.0 + fract(seed * 7.0) * 8.0 + age * 12.0;
        float f0 = floor(fr);
        vec2 dx = dFdx(bq) / 8.0, dy = dFdy(bq) / 8.0;
        vec3 b = mix(blastAt(bq, f0, dx, dy), blastAt(bq, f0 + 1.0, dx, dy), fract(fr));
        float soft = blastAt(bq, f0, dx * 4.0 + vec2(0.006, 0.0), dy * 4.0 + vec2(0.0, 0.006)).b;
        vec2 wq = R * q * 0.4 + 0.5;
        vec3 w = wispAt(wq, seed * 64.0 + age * 6.0, dFdx(wq) / 8.0, dFdy(wq) / 8.0);
        float rel = clamp(b.g - 0.5, -0.3, 0.3);
        float body = soft * 0.85 + b.b * 0.3 + (n1.r - 0.5) * 1.1 + (n2.g - 0.5) * 0.35 + (w.r - 0.35) * mix(0.4, 0.9, loose);
        float den = smoothstep(0.2 + loose * 0.3, 1.15, body) * (1.0 - smoothstep(0.65, 1.0, r));
        den = min(1.0, den * vR.x);
        float al = clamp(den * gain * smoothstep(0.0, 1.0, vL.z), 0.0, 1.0);
        if (al < 0.004) discard;
        float occ = texture2D(noise, nc + vL.xy * 0.07).r;
        float lit = clamp(0.55 + dot(q, vL.xy) * 0.4 + rel * 1.3 + (n1.r - occ) * 1.6, 0.1, 1.2);
        // Under a grey sky the dust keeps the warmth of the ground it came from.
        float grey = 1.0 - smoothstep(0.3, 0.5, sunCol.r);
        vec3 amb = mix(ambCol, vec3(dot(ambCol, vec3(0.333))) * vec3(1.1, 0.92, 0.72), grey * 0.85);
        vec3 light = amb * (0.72 + 0.3 * lit) + sunCol * (0.25 + lit * 0.85) + sunCol * vL.w * (1.0 - den * 0.6) * 0.4;
        vec3 c = vE * light * cover;
        col = mix(c, fogCol, fog);
        a = al;
        gl_FragColor = vec4(clamp(col, 0.0, 8.0), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      } else {
        float len = vP.z, u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y * (0.8 + 0.5 * seed)));
        float al = (1.0 - smoothstep(0.6, 1.3, r)) * gain;
        if (al < 0.01) discard;
        vec3 light = ambCol * 0.8 + sunCol * clamp(0.6 + vP.y * vL.x * 0.8, 0.1, 1.3);
        gl_FragColor = vec4(clamp(mix(vE * light, fogCol, fog), 0.0, 8.0), clamp(al, 0.0, 1.0));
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
  /** Tileable noise: R soft billows, G sharper streaks, B fine grain. */
  function noise(THREE) {
    if (noiseTex) return noiseTex;
    const N = 128, data = new Uint8Array(N * N * 4);
    let s = 99;
    const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const layer = (n) => { const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = R(); return (x, y) => {
      const fx = (x / N) * n, fy = (y / N) * n, ix = Math.floor(fx), iy = Math.floor(fy);
      let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const a = g[(iy % n) * n + (ix % n)], b = g[(iy % n) * n + ((ix + 1) % n)], c = g[((iy + 1) % n) * n + (ix % n)], d = g[((iy + 1) % n) * n + ((ix + 1) % n)];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }; };
    const A = [layer(4), layer(8), layer(16), layer(32)], B = [layer(16), layer(32), layer(64)], C = layer(64);
    const put = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const r = A[0](x, y) * 0.45 + A[1](x, y) * 0.28 + A[2](x, y) * 0.17 + A[3](x, y) * 0.1;
      const g = B[0](x, y) * 0.5 + B[1](x, y) * 0.3 + B[2](x, y) * 0.2;
      data[i] = put((r - 0.5) * 2.2 + 0.5); data[i + 1] = put((g - 0.5) * 2.4 + 0.5); data[i + 2] = put(C(x, y)); data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    return (noiseTex = t);
  }

  // ---------- where a round meets a hull ----------
  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]];
  const CELL = 0.25;
  const skins = new Map();

  /** The outermost plate of a hull seen from each side, on a coarse grid, from its simplest model. */
  function skinOf(obj) {
    const U = obj.userData || {};
    if (!U.key) return null;
    if (skins.has(U.key)) return skins.get(U.key);
    let K = null;
    const lod = obj.children && obj.children[0];
    if (lod && lod.isLOD && lod.levels.length) {
      const parts = [[lod, 0, 0, 0]];
      for (const t of obj.children) {
        if (t.name !== 'turret') continue;
        const l = t.children.find((c) => c.isLOD);
        if (l) parts.push([l, t.position.x, t.position.y, t.position.z]);
      }
      const ext = Math.max(U.len || 6, (U.half || 2) * 2) * 0.5 + 1.5, nu = Math.ceil((ext * 2) / CELL), nv = Math.ceil(((U.height || 3) + 1) / CELL);
      const G = SIDES.map(() => new Float32Array(nu * nv).fill(-1e9));
      let any = false;
      for (const [l, ox, oy, oz] of parts) {
        const g0 = l.levels[l.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g && g.attributes;
        if (!A || !A.position || g.index) continue;
        const P = A.position.array, S = A.surf && A.surf.array;
        for (let i = 0; i + 8 < P.length; i += 9) {
          if (S) { const kd = Math.round(S[(i / 3) * 4]); if (kd === 2 || kd === 5 || kd === 6 || kd === 8) continue; }
          const a = [P[i] + ox, P[i + 1] + oy, P[i + 2] + oz], b = [P[i + 3] + ox, P[i + 4] + oy, P[i + 5] + oz], c = [P[i + 6] + ox, P[i + 7] + oy, P[i + 8] + oz];
          for (let s = 0; s < 4; s++) {
            const ax = s < 2 ? 0 : 2, ua = 2 - ax, sg = SIDES[s][0] + SIDES[s][1];
            const au = (a[ua] + ext) / CELL, av = a[1] / CELL, bu = (b[ua] + ext) / CELL, bv = b[1] / CELL, cu = (c[ua] + ext) / CELL, cv = c[1] / CELL;
            const det = (bu - au) * (cv - av) - (cu - au) * (bv - av);
            if (Math.abs(det) < 1e-3) continue;
            const u0 = Math.max(0, Math.floor(Math.min(au, bu, cu))), u1 = Math.min(nu - 1, Math.floor(Math.max(au, bu, cu)));
            const v0 = Math.max(0, Math.floor(Math.min(av, bv, cv))), v1 = Math.min(nv - 1, Math.floor(Math.max(av, bv, cv)));
            for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
              const x = u + 0.5 - au, y = v + 0.5 - av;
              const wb = (x * (cv - av) - (cu - au) * y) / det, wc = ((bu - au) * y - x * (bv - av)) / det, wa = 1 - wb - wc;
              if (wa < 0 || wb < 0 || wc < 0) continue;
              const d = (a[ax] * wa + b[ax] * wb + c[ax] * wc) * sg, j = v * nu + u;
              if (d > G[s][j]) { G[s][j] = d; any = true; }
            }
          }
        }
      }
      if (any) {
        // Cells with plate all round them, clear of the outline.
        const good = G.map((g) => {
          const L = [];
          for (let v = 2; v < nv - 1; v++) for (let u = 1; u < nu - 1; u++) {
            const j = v * nu + u;
            if (g[j] > -1e8 && g[j - 1] > -1e8 && g[j + 1] > -1e8 && g[j - nu] > -1e8 && g[j + nu] > -1e8) L.push(j);
          }
          return L;
        });
        K = { G, good, nu, nv, ext };
      }
    }
    skins.set(U.key, K);
    return K;
  }

  /** Up to `n` spots on the side of hull view `v` that faces `from`, walked across it as a burst walks. */
  function plate(v, from, n) {
    const o = v.obj.position, U = v.obj.userData || {}, I = v.info || U;
    const len = I.len || (I.radius || 2.5) * 1.8, half = I.half || I.tread || (I.radius || 2.5) * 0.6, top = I.height || 2.6;
    const r = v.obj.rotation.y, c = Math.cos(r), s = Math.sin(r);
    let fx = (from.x - o.x) * c - (from.z - o.z) * s, fz = (from.x - o.x) * s + (from.z - o.z) * c;
    const fl = Math.hypot(fx, fz);
    if (!(fl > 0.5) || !fin(fl + o.y)) return null;
    fx /= fl; fz /= fl;
    // Mostly the face turned most toward the gun; now and then the other one in view.
    const wx = Math.abs(fx) ** 3 * 1.4, wz = Math.abs(fz) ** 3;
    const flank = rand() < wx / (wx + wz + 1e-9);
    const side = flank ? (fx > 0 ? 0 : 1) : fz < 0 ? 2 : 3;
    const [sx, sz] = SIDES[side];
    const out = [], walk = (rand() < 0.5 ? -1 : 1) * rr(0.3, 0.7), climb = rnd(0.25);
    const K = skinOf(v.obj);
    const toW = (lx, ly, lz) => {
      // Out of the plate, leaning a little back toward the gun.
      let nx = sx * 0.8 + fx * 0.2, nz = sz * 0.8 + fz * 0.2;
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      out.push({ x: o.x + lx * c + lz * s, y: o.y + ly, z: o.z - lx * s + lz * c, nx: nx * c + nz * s, ny: 0.12, nz: -nx * s + nz * c });
    };
    if (K && K.good[side].length > 6) {
      const L = K.good[side], g = K.G[side], nu = K.nu;
      let j = L[Math.floor(rand() * L.length)];
      // Prefer the body of the hull over its edges.
      for (let k = 0; k < 2; k++) {
        const q = L[Math.floor(rand() * L.length)];
        const off = (m) => Math.abs(((m % nu) + 0.5) * CELL - K.ext) * 0.5 + Math.abs((Math.floor(m / nu) + 0.5) * CELL - top * 0.5) * 1.5;
        if (off(q) < off(j)) j = q;
      }
      const u0 = j % nu, v0 = Math.floor(j / nu), sg = sx + sz;
      for (let i = 0; i < n; i++) {
        let u = u0 + Math.round((walk * i) / CELL), w = v0 + Math.round((climb * i + rnd(0.12)) / CELL);
        if (u < 0 || w < 1 || u >= nu || w >= K.nv || g[w * nu + u] < -1e8) { u = u0; w = v0; }
        const d = g[w * nu + u] * sg + sg * 0.08, al = (u + 0.5) * CELL - K.ext + rnd(0.1), y = (w + 0.5) * CELL + rnd(0.1);
        if (side < 2) toW(d, y, al); else toW(al, y, d);
      }
      return out;
    }
    const reach = flank ? len * 0.3 : half * 0.6, a0 = rnd(reach) * 0.7 + (flank ? fz : fx) * reach * 0.4, y0 = Math.max(0.7, top * rr(0.35, 0.6));
    for (let i = 0; i < n; i++) {
      const al = Math.max(-reach, Math.min(reach, a0 + walk * i * 0.7)), y = Math.max(0.6, Math.min(top * 0.75, y0 + climb * i));
      let lx = flank ? sx * half * 0.9 : al, lz = flank ? al : sz * len * 0.45;
      if (D.FPWW1 && D.FPWW1.partAt && v.u && U.nation) {
        const ro = flank ? [sx * 12, y, al] : [al, y, sz * 12], d = [-sx, 0, -sz];
        const h = D.FPWW1.partAt(v.obj, v.u.type, ro, d);
        if (h && h.t > 0) { lx = ro[0] + d[0] * h.t + sx * 0.1; lz = ro[2] + d[2] * h.t + sz * 0.1; }
      }
      toW(lx, y, lz);
    }
    return out;
  }

  /**
   * For js/fp/view.js: what a burst `f` fired from `a` to `b` strikes. `mark` is the spot
   * on building view `wall` chosen by D.FPScars. Returns null when nothing more is known.
   */
  function aim(f, a, b, hit, mark, wall, units, wrecks, me) {
    const src = units.get(f.src), light = !!(src && src.info && src.info.infantry);
    // A vehicle's flash stays on the end of its barrel as it recoils and drives on.
    let gun = null;
    if (!light && src && src.parts && src.parts.muzzle && src.obj && src.obj.visible && !(src.parts.fixed && !src.onTarget)) gun = src.parts.muzzle;
    if (hit !== 'armor') return D.FPShotLine ? D.FPShotLine.aim({ light, gun, spots: null }, f, a, b, hit, null, units) : { light, gun, spots: null };
    let spots = null, own = false, onWall = false, hull = null;
    if (mark && wall) {
      onWall = true;
      const o = wall.obj.position, n = mark.n, p = mark.p;
      const spot = (h) => ({ x: o.x + h.p[0], y: o.y + h.p[1], z: o.z + h.p[2], nx: h.n[0], ny: h.n[1], nz: h.n[2], stone: h.kind === 0 });
      let first = spot(mark);
      const roof = Math.abs(n[1]) > 0.7, tl = Math.hypot(n[0], n[2]) || 1;
      const tx = roof ? 1 : -n[2] / tl, tz = roof ? 0 : n[0] / tl;
      const cast = (t, u) => D.FPScars && D.FPScars.aim(wall, { x: o.x + p[0] + n[0] * 1.5 + tx * t, y: o.y + p[1] + n[1] * 1.5 + (roof ? 0 : u), z: o.z + p[2] + n[2] * 1.5 + tz * t + (roof ? u : 0) }, { x: -n[0], y: -n[1], z: -n[2] });
      if (!first.stone && mark.kind > 1) { const q = cast(0.5, 0.3); if (q && q.t < 4) first.stone = q.kind === 0; }
      spots = [first];
      const walk = (rand() < 0.5 ? -1 : 1) * rr(0.4, 0.9), climb = rnd(0.35);
      for (let i = 1; i < 3; i++) {
        const q = cast(walk * i, climb * i + rnd(0.15));
        spots.push(q && Math.abs(q.t - 1.5) < 0.8 ? spot(q) : { x: first.x + tx * walk * i * 0.4, y: first.y + (roof ? 0 : climb * i * 0.4), z: first.z + tz * walk * i * 0.4, nx: n[0], ny: n[1], nz: n[2], stone: first.stone });
      }
    } else {
      let v = null;
      for (const w of units.values()) if (Math.abs(w.u.x - f.x1) < 0.25 && Math.abs(w.u.y - f.y1) < 0.25) { v = w; break; }
      if (!v) for (const w of wrecks || []) if (Math.abs(w.u.x - f.x1) < 0.25 && Math.abs(w.u.y - f.y1) < 0.25) { v = w; break; }
      if (v && v.drive && v.obj && v.obj.visible) { spots = plate(v, a, 3); own = v.u.id === me; hull = v; }
    }
    return D.FPShotLine ? D.FPShotLine.aim({ light, gun, spots, own, wall: onWall }, f, a, b, hit, hull, units) : { light, gun, spots, own, wall: onWall };
  }

  const GAS = [0.7, 0.54, 0.38], GAS2 = [0.76, 0.6, 0.44];
  const FUME = [0.36, 0.34, 0.32];
  const CEMENT = [0.42, 0.36, 0.28], CEMENT2 = [0.37, 0.32, 0.25];
  // How each ground answers: height and spread of the spurt, dust, chips, sparks.
  const BEDS = {
    sand: { up: 1, spread: 0.4, dust: 1, chips: 5, chip: 0.6, sparks: 0 },
    spice: { up: 1, spread: 0.4, dust: 1, chips: 5, chip: 0.6, sparks: 0 },
    soil: { up: 0.95, spread: 0.45, dust: 0.9, chips: 7, chip: 0.55, sparks: 0 },
    pebbles: { up: 0.8, spread: 0.7, dust: 0.8, chips: 9, chip: 0.6, sparks: 2 },
    bedrock: { up: 0.65, spread: 0.9, dust: 0.8, chips: 8, chip: 0.65, sparks: 4, hard: true },
  };
  BEDS.paved = BEDS.bedrock;

  /** host: { cloud(x, y, z, o), budget, groundAt, dust(x, z), bed(x, z) }. */
  function create(THREE, group, shared, host) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const spec = { iA: 4, iB: 4, iC: 4, iD: 4, iE: 3 }, arr = {};
    for (const k in spec) {
      arr[k] = new Float32Array(MAX * spec[k]);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], spec[k]).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, sunDir: shared.sunDir, wisps: shared.wisps, flash: { value: null }, blast: { value: null }, noise: { value: noise(THREE) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'smallarms';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);

    const list = [], queue = [];
    let cam = { x: 0, y: 0, z: 0 }, last = null, burst = null, load = 0;
    const NONE = [0, 0, 0];
    const add = (kind, x, y, z, o) => {
      if (list.length >= MAX || !fin(x + y + z)) return null;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        pull: 0, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, col: NONE, rate: 0, on: null, off: 0, ox: 0, oy: 0, oz: 0, reach: 0, sink: 0, key: 0 }, o);
      list.push(p);
      return p;
    };
    const cloud = (x, y, z, o) => host.cloud(x, y, z, o);
    const spark = (x, y, z, vx, vy, vz, life, w, g, k, tail) => add(SPARK, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.6, l0: tail || rr(0.024, 0.034), life, gain: k * rr(0.85, 1.2), heat: rr(1.1, 1.3), cool: 0.5, drag: rr(1.8, 3), grav: 11, g, cover: 0.6, hold: 0.55 });
    const chip = (x, y, z, vx, vy, vz, w, col, g) => add(CHIP, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.8, l0: 0.018, life: rr(0.5, 0.9), gain: 0.95, drag: 0.4, grav: 13, g, col, hold: 0.7 });
    /** How much of an effect to spend, by distance and by how busy the fight is. */
    const share = (far) => (far > 160 ? 0.3 : far > 90 ? 0.55 : 1) * (0.45 + 0.55 * host.budget()) * clamp01(1.3 - load / 60 + 0.3);
    const dist = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z);

    // ---------- firing ----------
    const tip = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
    /** The end of a vehicle's barrel and the way it points. */
    function bore(gun) {
      gun.updateWorldMatrix(true, false);
      const m = gun.matrixWorld.elements, l = Math.hypot(m[8], m[9], m[10]) || 1;
      tip.dx = -m[8] / l; tip.dy = -m[9] / l; tip.dz = -m[10] / l;
      tip.x = m[12] - tip.dx * 0.1; tip.y = m[13] - tip.dy * 0.1; tip.z = m[14] - tip.dz * 0.1;
      return tip;
    }

    function flash(x, y, z, dx, dy, dz, k, gain, own, light, far, gun) {
      if (gun) { const b = bore(gun); x = b.x; y = b.y; z = b.z; dx = b.dx; dy = b.dy; dz = b.dz; }
      const L = (light ? rr(0.55, 0.72) : rr(0.8, 1.1)) * k, W = L * rr(0.27, 0.34), life = light ? 0.085 : 0.078;
      const g = gain * rr(0.92, 1.08), pull = own ? 0.1 : 0.4;
      add(TONGUE, x, y, z, { ax: dx, ay: dy, az: dz, s0: W, s1: W * 1.1, l0: L, l1: L * 1.08, life, gain: g * 0.85, heat: 1.1, cool: 0.3, cover: 0.85, pull, hold: 0.65, on: gun });
      // A narrow, hotter core.
      add(TONGUE, x, y, z, { ax: dx, ay: dy, az: dz, s0: W * 0.45, s1: W * 0.5, l0: L * 0.6, l1: L * 0.65, life, gain: g * 0.5, heat: 1.3, cool: 0.3, cover: 0.3, pull, hold: 0.55, on: gun });
      // From behind one's own gun the flash is set a little out, where it clears the edge of the view.
      const f = own ? 0.7 : L * 0.25, R = own ? 0.26 : L * 0.45;
      add(BLOOM, x + dx * f, y + dy * f, z + dz * f, { ax: dx, ay: dy, az: dz, s0: R, s1: R * 1.1, l0: own ? 0 : 1, l1: own ? 0 : 1, life, gain: g * (own ? 0.6 : 0.9), heat: 1.1, cool: 0.3, cover: 0.8, pull: own ? 0.3 : 0.6, hold: 0.55, on: gun, off: f });
      if (far < 70 && !own) for (let i = 0, n = light ? 1 : 3; i < n; i++) {
        const sp = rr(14, 30);
        spark(x, y, z, dx * sp + rnd(3), dy * sp + rnd(3), dz * sp + rnd(3), rr(0.05, 0.12), 0.012, -1e9, 0.8, 0.02);
      }
    }

    /** A gun firing from p along dir. `light` for a rifle. */
    function muzzle(p, dir, light, eye) {
      cam = eye;
      let dx = dir.x, dy = dir.y || 0, dz = dir.z, gun = null;
      // Along the line the rounds actually fly.
      if (last && Math.abs(last.x - p.x) + Math.abs(last.y - p.y) + Math.abs(last.z - p.z) < 0.05) {
        if (last.dx * dx + last.dz * dz > 0.7) { dx = last.dx; dy = last.dy; dz = last.dz; }
        if (!light && last.gun && last.gun.matrixWorld && dist(p.x, p.y, p.z) >= 6) {
          const b = bore(last.gun);
          if (b.dx * dx + b.dz * dz > 0.8) gun = last.gun;
        }
      }
      last = null;
      const dl = Math.hypot(dx, dy, dz);
      if (!(dl > 1e-3) || !fin(dl + p.x + p.y + p.z)) return;
      dx /= dl; dy /= dl; dz /= dl;
      const far = dist(p.x, p.y, p.z), own = far < 6 && !light;
      const k = own ? 0.95 : 1 + Math.min(0.6, Math.max(0, far - 35) / 120), gain = own ? 0.85 : 1;
      const { x, y, z } = p;
      flash(x, y, z, dx, dy, dz, k, gain, own, light, far, gun);
      const sh = share(far);
      load += 1;
      // The later rounds of the burst, in step with their strikes.
      if (!light && queue.length < 200) for (let i = 1; i < 3; i++) queue.push({ t: i * GAP, f: () => flash(x, y, z, dx, dy, dz, k, gain, own, false, far, gun) });

      if (far > 140 || rand() > sh + 0.15) return;
      const g = host.groundAt(x, z, y - 1.5);
      // A few uneven scraps of smoke that stall close to the muzzle and lift away.
      const n = light ? 3 : 4, s = light ? 0.8 : 1, G = host.dust(x, z);
      const c0 = mixc(GAS, G.dust, 0.2), c1 = mixc(GAS2, G.dust, 0.3);
      for (let i = 0; i < n; i++) {
        const f = rand(), sp = rr(1, 4.5) * s, o = (0.1 + f * 0.5) * s;
        cloud(x + dx * o + rnd(0.08), y + dy * o + rnd(0.08), z + dz * o + rnd(0.08), {
          vx: dx * sp + rnd(1.6), vy: dy * sp + rr(0.5, 2.2), vz: dz * sp + rnd(1.6), drag: 5, rise: rr(2.5, 4.5),
          life: rr(0.8, 1.3), s0: 0.2 * s, s1: rr(0.7, 1.2) * s, grow: 6, a: own ? 0.1 : rr(0.2, 0.32), c0, c1,
          wisp: true, fin: 0.08, wait: (light ? 0.02 : (i % 3) * GAP) + rand() * 0.08, spin: 1.5, drift: 1.2, wide: rr(0.9, 1.15), g: g - 0.3,
        });
      }
    }

    // ---------- strikes ----------
    /** Remember how round `i` of a burst came to `end`. */
    function round(end, a, b, i, on) {
      let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      if (i === 0) {
        last = { x: a.x, y: a.y, z: a.z, dx, dy, dz, gun: on && on.gun };
        // Uneven spacing: two rounds often land close together and one apart.
        const s1 = rr(0.3, 1.0), s2 = s1 + (s1 < 0.65 ? rr(0.7, 1.3) : rr(0.3, 0.7)), lead = Math.floor(rand() * 3);
        burst = { x: b.x, y: b.y, z: b.z, dx, dy, dz, on: on || null, side: rnd(0.8), off: rr(-0.6, 0.6), swerve: rnd(0.5),
          steps: [0, s1, s2], sides: [rnd(0.3), rnd(0.5), rnd(0.5)], sizes: [0, 1, 2].map((j) => (j === lead ? rr(1.1, 1.25) : rr(0.75, 1.0))) };
      }
      if (burst) end.arms = { B: burst, i };
    }

    /**
     * One part of a cloud of thrown dust. It leaves (x, y, z) along the axis, drawn out
     * at first, and opens into a soft, uneven body `R` across its half.
     */
    function spurt(x, y, z, ax, ay, az, reach, R, life, a, col, o) {
      const l = Math.hypot(ax, ay, az) || 1;
      return add(SPURT, x, y, z, { ox: x, oy: y, oz: z, ax: ax / l, ay: ay / l, az: az / l, reach, s0: R * 0.4, s1: R, l0: o.st || 1.6, l1: 1, life, gain: a,
        heat: o.den || 1, cool: 0, cover: o.shade || 1, g: o.g, col, pull: o.pull || 0.4, rate: o.rate || 11, sink: o.sink || 0, hold: o.hold || 0.3, age: -(o.wait || 0) });
    }

    /** A round glancing off plate. */
    function glance(h, B, k, own) {
      const { x, y, z } = h;
      let nx = h.nx, ny = h.ny, nz = h.nz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const far = dist(x, y, z), near = own || far < 7, sh = share(far);
      const g = host.groundAt(x, z, y - 1.4);
      const big = near ? 0.6 : 1 + Math.min(0.25, Math.max(0, far - 40) / 200), gain = near ? 0.6 : 1;
      const px = x + nx * 0.1, py = y + ny * 0.1, pz = z + nz * 0.1;
      // The way off the plate: the round's path mirrored, kicked up and aside.
      const dn = B.dx * nx + B.dy * ny + B.dz * nz;
      let rx = B.dx - 2 * dn * nx, ry = B.dy - 2 * dn * ny, rz = B.dz - 2 * dn * nz;
      let tx = -nz, tz = nx; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const kick = rnd(0.9);
      rx = rx * 0.6 + nx * 0.5 + tx * kick; ry = ry * 0.5 + rr(0.2, 1.0); rz = rz * 0.6 + nz * 0.5 + tz * kick;
      const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;

      if (own) {
        // On the player's own hull: a few short sparks that stay out of the sight.
        for (let i = 0; i < 3; i++) {
          const sp = rr(4, 8), t = rnd(1);
          spark(px, py, pz, (nx + tx * t) * sp, rr(0.1, 0.5) * sp, (nz + tz * t) * sp, rr(0.08, 0.16), 0.01, g, 0.6, 0.015);
        }
        return;
      }
      add(BLOOM, px, py, pz, { s0: 0.3 * k * big, s1: 0.38 * k * big, l0: 0, l1: 0, life: 0.075, gain: 1.0 * gain, heat: 1.2, cool: 0.5, cover: 0.75, pull: 0.8, hold: 0.5 });
      const n = Math.max(2, Math.round(10 * k * sh * (near ? 0.6 : 1)));
      for (let i = 0; i < n; i++) {
        const slow = i % 4 === 3, wide = i % 3 === 2;
        let vx, vy, vz;
        if (wide || slow) { const a = rand() * TAU, o = rr(0.2, 0.9); vx = tx * Math.cos(a) + nx * o; vy = Math.sin(a) * 0.8 + 0.3 + ny * o; vz = tz * Math.cos(a) + nz * o; }
        else { vx = rx + rnd(0.4); vy = ry + rnd(0.4); vz = rz + rnd(0.4); }
        const out = vx * nx + vy * ny + vz * nz;
        if (out < 0.1) { vx += nx * (0.15 - out); vy += ny * (0.15 - out); vz += nz * (0.15 - out); }
        const sp = (slow ? rr(3, 6) : rr(10, 20)) / (Math.hypot(vx, vy, vz) || 1);
        spark(px, py, pz, vx * sp, vy * sp, vz * sp, slow ? rr(0.3, 0.55) : rr(0.14, 0.28), (slow ? 0.018 : 0.021) * big, g, 1.2 * gain);
      }
      // Rarely the round itself glances off.
      if (rand() < 0.08 * sh && !near && far < 70) spark(px, py, pz, rx * 28, ry * 28, rz * 28, rr(0.08, 0.12), 0.015, g, 0.7, 0.02);
      if (far < 90 && rand() < sh) {
        const sp = rr(1.5, 3);
        cloud(x + nx * 0.3, y + ny * 0.3, z + nz * 0.3, { vx: (nx + rx * 0.5) * sp, vy: rr(0.4, 1.2), vz: (nz + rz * 0.5) * sp, drag: 4, rise: 0.8, life: rr(0.5, 0.8), s0: 0.25, s1: rr(0.8, 1.1) * k, grow: 8, a: 0.32 * gain, c0: FUME, c1: GAS, wisp: true, fin: 0.03, g: g - 0.3 });
      }
    }

    /** A round knocking chips and dust out of concrete. */
    function masonry(h, B, k) {
      const { x, y, z } = h;
      let nx = h.nx, ny = h.ny, nz = h.nz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const far = dist(x, y, z), sh = share(far), g = host.groundAt(x, z, y - 3);
      const big = 1 + Math.min(0.3, Math.max(0, far - 40) / 150);
      let tx = -nz, tz = nx; const tl = Math.hypot(tx, tz);
      if (tl < 0.1) { tx = 1; tz = 0; } else { tx /= tl; tz /= tl; }
      const G = host.dust(x, z), pale = mixc(CEMENT, G.dust, 0.55), mid = mixc(CEMENT2, G.dust, 0.55);
      const s = k * big * rr(0.8, 1.15), x0 = x + nx * 0.2, y0 = y + ny * 0.2, z0 = z + nz * 0.2;
      spurt(x0, y0, z0, nx, ny + 0.1, nz, 0.25 * s, 0.42 * s, rr(0.5, 0.65), 0.8, mid, { st: 1.3, den: 1.2, shade: 0.9, g: g - 1, pull: 1.0, sink: 0.3 });
      for (let i = 0, n = sh > 0.5 ? 3 : 2; i < n; i++) {
        const t = rnd(0.9), u = rr(-0.6, 0.8);
        spurt(x0, y0, z0, nx * 0.9 + tx * t, ny * 0.9 + u, nz * 0.9 + tz * t, rr(0.35, 0.7) * s, rr(0.4, 0.6) * s, rr(0.7, 1.0), rr(0.48, 0.6), mulc(pale, rr(0.95, 1.08)),
          { st: 1.4, den: 1.0, shade: 1 + u * 0.1, g: g - 1, pull: 1.0, rate: rr(7, 11), sink: rr(0.4, 0.8), wait: i * 0.015 });
      }
      if (far < 80) for (let i = 0, n = Math.round(5 * k * sh); i < n; i++) {
        const o = rr(1.5, 5), sd = rnd(3), up = rr(-0.5, 3.5);
        chip(x + nx * 0.1, y + ny * 0.1, z + nz * 0.1, nx * o + tx * sd, ny * o + up, nz * o + tz * sd, rr(0.016, 0.03), mulc(i % 3 ? mid : [0.22, 0.2, 0.18], rr(0.7, 1.1)), g);
      }
      if (rand() < sh) {
        const sp = rr(1.5, 3);
        cloud(x + nx * 0.5, y + ny * 0.5, z + nz * 0.5, { vx: nx * sp + tx * rnd(0.8), vy: ny * sp + rnd(0.5), vz: nz * sp + tz * rnd(0.8), drag: 4, rise: -2.5, life: rr(0.9, 1.3), s0: 0.4, s1: rr(1.0, 1.3) * s, grow: 6,
          a: 0.3, c0: pale, c1: mid, o: [nx, 0.3, nz], fin: 0.12, wait: 0.1, spin: 0.8, drift: 0.5, wide: 1.05, g: g - 0.5, earth: [0.5, 1.0, 0, 0] });
      }
    }

    /** A round striking the ground. */
    function earth(x, z, B, k) {
      const g = host.groundAt(x, z, B.y - 0.2);
      const far = dist(x, g, z), sh = share(far);
      const kind = host.bed(x, z), S = BEDS[kind] || BEDS.sand, G = host.dust(x, z);
      const big = 1 + Math.min(0.35, Math.max(0, far - 35) / 150);
      let fx = B.dx, fz = B.dz; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const tx = -fz, tz = fx;
      // Thrown up and on along the line of fire, each kick leaning its own way.
      const lean = rr(0.1, 0.9) * (S.hard ? 1.4 : 1), side = rnd(0.6);
      const ax = fx * lean + tx * side, ay = 1, az = fz * lean + tz * side;
      const s = k * big * rr(0.9, 1.15), H = rr(1.0, 1.4) * S.up * s;
      const grain = G.grain || G.dust, tone = rr(0.95, 1.05);
      const body = mulc(S.hard ? mixc(G.dust, CEMENT, 0.3) : [grain[0] * 0.92, grain[1] * 0.86, grain[2] * 0.78], tone);
      const y = g + 0.05, fl0 = g - 0.12, a = S.dust;
      // The dense, darker root.
      spurt(x, y, z, ax, ay, az, H * 0.28, 0.5 * s, rr(0.5, 0.65), 0.95 * a, body, { st: 1.7, den: 1.4, shade: 0.7, g: fl0, rate: 13, sink: 0.1 });
      // The head of the throw, which opens at once into dust.
      spurt(x, y + 0.1, z, ax, ay, az, H * 0.8, rr(0.62, 0.78) * s, rr(0.75, 1.0), 0.8 * a, body, { st: 2.3, den: 1.2, shade: 1.04, g: fl0, rate: rr(9, 13), sink: rr(0.15, 0.35) });
      for (let i = 0, n = sh > 0.6 ? 2 : sh > 0.4 ? 1 : 0; i < n; i++) {
        const an = rand() * TAU, o = rr(0.6, 1.2) * (0.7 + S.spread);
        spurt(x, y + 0.05, z, ax + Math.cos(an) * o + fx * 0.3, rr(0.25, 1.0), az + Math.sin(an) * o + fz * 0.3, H * rr(0.45, 0.8), rr(0.42, 0.62) * s, rr(0.6, 0.9), 0.7 * a, body,
          { st: 1.6, den: 1.15, shade: rr(0.88, 1.02), g: fl0, rate: rr(7, 12), sink: 0.2, wait: rr(0, 0.04) });
      }
      if (far < 60) for (let i = 0, n = Math.round(S.chips * Math.min(1, k + 0.2) * sh); i < n; i++) {
        const sp = rr(3, 5.5) * (0.5 + 0.5 * s) * (0.7 + 0.3 * S.up), o = S.spread + 0.3;
        chip(x, g + 0.1, z, (ax * 0.7 + rnd(o)) * sp, (ay + rnd(0.2)) * sp, (az * 0.7 + rnd(o)) * sp, rr(0.015, 0.026), mulc(grain, S.chip * rr(0.8, 1.2)), g);
      }
      if (S.sparks) {
        if (S.hard) add(BLOOM, x, g + 0.15, z, { s0: 0.2 * big, s1: 0.26 * big, l0: 0, l1: 0, life: 0.06, gain: 0.8, heat: 1.15, cover: 0.6, pull: 0.5 });
        for (let i = 0, n = Math.round(S.sparks * sh); i < n; i++) {
          const sp = rr(6, 13);
          spark(x, g + 0.1, z, (fx * 0.8 + rnd(0.5)) * sp, rr(0.15, 0.6) * sp, (fz * 0.8 + rnd(0.5)) * sp, rr(0.1, 0.2), 0.02 * big, g, 1.1);
        }
      }
      if (rand() > sh + 0.2) return;
      // What is left hanging drifts off and settles.
      const sp = rr(1.2, 2.4) * S.up * s;
      cloud(x + ax * 0.3 * s, g + H * 0.5, z + az * 0.3 * s, { vx: ax * sp, vy: sp * 0.6, vz: az * sp, drag: 4, rise: -0.6, life: rr(0.9, 1.3), s0: 0.6 * s, s1: rr(1.4, 1.8) * s, grow: 5,
        a: 0.34 * a, c0: body, c1: mixc(body, G.dust, 0.4), o: [ax * 0.5, 0.5, az * 0.5], fin: 0.18, wait: 0.15, spin: 0.6, drift: 0.5, wide: rr(1.1, 1.4), tall: rr(0.8, 1.0), g: g - 0.25, earth: [0.5, 1.0, 0, 0] });
    }

    /** Round `p` arrives. hit: 'armor', 'ground' or 'soft'. */
    function hit(p, what, eye) {
      cam = eye;
      if (!fin(p.x + p.y + p.z)) return;
      let B, i;
      if (p.arms) { B = p.arms.B; i = p.arms.i; }
      else {
        let dx = p.x - cam.x, dz = p.z - cam.z; const l = Math.hypot(dx, dz) || 1;
        B = { x: p.x, y: p.y, z: p.z, dx: dx / l, dy: 0, dz: dz / l, on: null, side: 0, off: 0, swerve: 0, steps: [0], sides: [0], sizes: [1] }; i = 0;
      }
      const on = B.on, light = !!(on && on.light), k = light ? 0.8 : 1;
      // A rifle's shot reads as one or two strikes, a machine gun's as three.
      if (light && i === 2) return;
      const far = dist(B.x, B.y, B.z);
      if (far > 260) return;
      load += 0.5;
      if (load > 90 && i > 0) return;
      if (what === 'armor') {
        const h = on && on.spots ? on.spots[i] || on.spots[0] : { x: p.x, y: p.y, z: p.z, nx: -B.dx, ny: 0.1, nz: -B.dz };
        if (!fin(h.x + h.y + h.z + h.nx + h.ny + h.nz)) return;
        if (h.stone) masonry(h, B, k); else glance(h, B, k, !!(on && on.own));
        return;
      }
      let fx = B.dx, fz = B.dz; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const set = p.arms && D.FPShotLine && D.FPShotLine.kick(B, i, what);
      if (set) {
        if (what === 'soft' && i === 1 && !light) return;
        earth(set.x, set.z, B, (what === 'soft' ? k * 0.6 : k) * B.sizes[i]);
        return;
      }
      let along = B.off + B.steps[i], side = B.side + i * B.swerve + B.sides[i];
      if (what === 'soft') {
        // Rounds that miss kick up the ground around the men, never on them.
        if (i === 1 && !light) return;
        const sg = B.side < 0 ? -1 : 1;
        side = sg * (i ? -1 : 1) * rr(1.0, 1.7);
        along = i ? rr(0.3, 1.6) : rr(-1.4, 0.6);
      }
      earth(B.x + fx * along - fz * side, B.z + fz * along + fx * side, B, (what === 'soft' ? k * 0.6 : k) * B.sizes[i]);
    }

    function update(dt, eye) {
      cam = eye;
      U.flash.value = D.FPGunfire ? D.FPGunfire.tex : null;
      U.blast.value = D.FPBlastFire ? D.FPBlastFire.tex : null;
      load *= Math.exp(-dt * 1.5);
      for (let i = queue.length - 1; i >= 0; i--) if ((queue[i].t -= dt) <= 0) { const f = queue[i].f; queue.splice(i, 1); f(); }
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        if (p.kind === SPURT) {
          const t = Math.max(0, p.age), e = p.reach * (0.85 * (1 - Math.exp(-t * p.rate)) + 0.25 * t);
          p.x = p.ox + p.ax * e; p.y = Math.max(p.g, p.oy + p.ay * e - p.sink * t * t * 1.5); p.z = p.oz + p.az * e;
        } else if (p.on) {
          const b = bore(p.on);
          p.ax = b.dx; p.ay = b.dy; p.az = b.dz;
          p.x = b.x + b.dx * p.off; p.y = b.y + b.dy * p.off; p.z = b.z + b.dz * p.off;
        } else if (p.drag || p.grav) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < p.g) {
            if (p.kind === CHIP) continue;
            p.y = p.g; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5;
          }
        }
        p.key = (p.kind >= SPURT ? 1e7 : 0) + (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
        list[n++] = p;
      }
      list.length = n;
      if (n > 1) list.sort((a, b) => b.key - a.key);
      const { iA, iB, iC, iD, iE } = arr;
      for (let i = 0; i < n; i++) {
        const p = list[i], j = i * 4, t = clamp01(p.age / p.life);
        const e = p.rate ? 0.6 * (1 - Math.exp(-Math.max(0, p.age) * p.rate)) + 0.4 * t : 1 - (1 - t) * (1 - t);
        let fade = t < p.hold ? 1 : clamp01(1 - (t - p.hold) / (1 - p.hold));
        if (p.kind === SPURT) fade = p.age < 0 ? 0 : fade * fade * (3 - 2 * fade) * clamp01(0.4 + p.age / 0.03);
        iA[j] = p.x; iA[j + 1] = p.y; iA[j + 2] = p.z; iA[j + 3] = p.s0 + (p.s1 - p.s0) * e;
        if (p.kind === SPARK || p.kind === CHIP) { iB[j] = p.vx; iB[j + 1] = p.vy; iB[j + 2] = p.vz; iB[j + 3] = Math.min(p.l0, p.age + 0.008); }
        else { const q = p.kind === SPURT ? 1 - Math.exp(-Math.max(0, p.age) * 12) : e; iB[j] = p.ax; iB[j + 1] = p.ay; iB[j + 2] = p.az; iB[j + 3] = p.l0 + (p.l1 - p.l0) * q; }
        iC[j] = p.kind; iC[j + 1] = t; iC[j + 2] = p.seed; iC[j + 3] = p.gain * fade;
        iD[j] = p.heat * (1 - p.cool * t); iD[j + 1] = p.pull; iD[j + 2] = p.cover; iD[j + 3] = Math.max(-1e5, p.g);
        iE[i * 3] = p.col[0]; iE[i * 3 + 1] = p.col[1]; iE[i * 3 + 2] = p.col[2];
      }
      geo.instanceCount = n;
      if (n) for (const k in spec) { const a = geo.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, n * spec[k]); a.needsUpdate = true; }
    }

    return {
      mesh, muzzle, round, hit, update, list,
      get busy() { return list.length + queue.length > 0; },
      clear() { list.length = queue.length = 0; geo.instanceCount = 0; last = burst = null; load = 0; },
    };
  }

  D.FPSmallArms = { create, aim, plate, skinOf, SPARK, TONGUE, BLOOM, SPURT, CHIP, reseed: (n) => { dice = n || 6132; } };
})(typeof window !== 'undefined' ? window : globalThis);
