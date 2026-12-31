/* global Dune2 */
/**
 * Battlefield effects: sun-lit dust and smoke, fire, thrown earth, muzzle
 * blasts, sparks, scorch marks and track marks. Everything is presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TAU = Math.PI * 2;
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  const rr = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const windV = { x: 0, z: 0 };
  // Gains applied while the view is far overhead: 1 in first person.
  const K = { air: null, on: false, thin: 0.75, smoke: 1, spark: 1, light: 1 };

  function fbm(x, y, n) {
    let s = 0, a = 0.5, t = 0;
    for (let i = 0; i < n; i++) {
      s += D.FPTerrain.noise(x, y) * a;
      t += a;
      const nx = x * 1.6 - y * 1.2 + 3.1;
      y = x * 1.2 + y * 1.6 + 7.7;
      x = nx;
      a *= 0.5;
    }
    return s / t;
  }

  function dataTex(THREE, data, w, h) {
    const t = new THREE.DataTexture(data, w, h);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  /**
   * Four billow sprites in a 2x2 atlas. R and G hold the surface normal so the
   * shader can light each puff from the sun, B holds fine detail, A density.
   */
  function cloudTexture(THREE) {
    const S = 160;
    const W = S * 2;
    const data = new Uint8Array(W * W * 4);
    const H = new Float32Array(S * S);
    let seed = 7;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 4; k++) {
      const lobes = [[0, 0, 0.62]];
      for (let i = 0; i < 16; i++) {
        const a = r() * TAU;
        const d = 0.15 + r() * 0.36;
        lobes.push([Math.cos(a) * d, Math.sin(a) * d, 0.18 + r() * 0.2]);
      }
      const o = k * 31.7;
      const det = new Float32Array(S * S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const px = ((x + 0.5) / S) * 2 - 1;
          const py = ((y + 0.5) / S) * 2 - 1;
          const wx = px + (fbm(px * 2 + o, py * 2, 3) - 0.5) * 0.3;
          const wy = py + (fbm(px * 2, py * 2 + o + 50, 3) - 0.5) * 0.3;
          let h = 0;
          for (const [lx, ly, lr] of lobes) {
            const q = 1 - ((wx - lx) ** 2 + (wy - ly) ** 2) / (lr * lr);
            if (q > 0) {
              const v = Math.sqrt(q) * lr * 1.6;
              // Smooth union keeps rounded cauliflower bumps.
              h = 0.5 * (h + v + Math.sqrt((h - v) * (h - v) + 0.01)) - 0.05;
            }
          }
          // Billow noise: rounded crests between creases.
          let b = 0, amp = 0.5, f = 4;
          for (let i = 0; i < 4; i++) {
            b += Math.abs(D.FPTerrain.noise(wx * f + o + i * 13, wy * f + i * 5) * 2 - 1) * amp;
            amp *= 0.55;
            f *= 2.1;
          }
          b /= 1.0;
          const i = y * S + x;
          H[i] = Math.max(0, h) * (0.65 + b * 0.8);
          det[i] = clamp01((fbm(wx * 5 + o, wy * 5 - o, 4) - 0.5) * 2.2 + 0.5 + (b - 0.45) * 0.6);
        }
      }
      const at = (x, y) => H[Math.max(0, Math.min(S - 1, y)) * S + Math.max(0, Math.min(S - 1, x))];
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x;
          const px = ((x + 0.5) / S) * 2 - 1;
          const py = ((y + 0.5) / S) * 2 - 1;
          const gx = ((at(x + 2, y) - at(x - 2, y)) * S) / 8;
          const gy = ((at(x, y + 2) - at(x, y - 2)) * S) / 8;
          let nx = -gx * 0.45 + px * 0.75;
          let ny = -gy * 0.45 + py * 0.75;
          const l = Math.hypot(nx, ny);
          if (l > 0.95) (nx *= 0.95 / l), (ny *= 0.95 / l);
          const edge = clamp01((0.97 - Math.hypot(px, py)) / 0.25);
          const a = clamp01(H[i] * 2.0) * edge;
          const j = ((k >> 1) * S + y) * W + (k & 1) * S + x;
          data[j * 4] = (nx * 0.5 + 0.5) * 255;
          data[j * 4 + 1] = (ny * 0.5 + 0.5) * 255;
          data[j * 4 + 2] = det[i] * 255;
          data[j * 4 + 3] = a * a * (3 - 2 * a) * 255;
        }
      }
    }
    return dataTex(THREE, data, W, W);
  }

  // Thrown earth seen from the tank: dense billows from the simulated explosion
  // (D.FPBlastFire's atlas, shading and coverage only) that fray into wisps.
  // iB: ground, firelight, -1 (marker), height. iE: frame, tilt, mirror, 0.
  const EARTH_VERT = `
      if (iB.z < 0.0) {
        vCol = iCol;
        float size = iA.x, c = cos(iA.y), s = sin(iA.y);
        vec4 mv = viewMatrix * vec4(iPos, 1.0);
        float d = max(0.1, -mv.z);
        vec2 ext = vec2(1.25 * iD.z, 1.25 * iB.w);
        vec2 off = position.xy * size * ext;
        mv.xy += off;
        vR = vec2(c * position.x + s * position.y, -s * position.x + c * position.y);
        vD = iD; vUv = vec2(0.0); vT = vec4(0.0);
        vec3 sv = mat3(viewMatrix) * sunDir;
        vSun = vec3(c * sv.x + s * sv.y, -s * sv.x + c * sv.y, sv.z);
        vQ = position.xy * 2.0;
        float tc = cos(iE.y), ts = sin(iE.y);
        vec2 q = vQ * 0.36;
        vS = vec2(tc * q.x + ts * q.y, -ts * q.x + tc * q.y) * vec2(iE.z, 1.0);
        vec3 ov = mat3(viewMatrix) * iC.xyz;
        float expo = clamp(0.5 + dot(iC.xyz, sunDir) * 0.6 + iC.y * 0.35, 0.0, 1.0);
        vC = vec4(ov.xy, expo, 1.0);
        vE = vec4(iE.x, iB.y, 0.0, 2.0);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float up = dot(off, camUp.xy);
        vUp = up / max(size, 0.01);
        vH = (iPos.y + up - iB.x) / max(0.4, size * 0.3);
        vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 6.0);
        vK = vec4(iA.w, 0.0, 0.5, 1.0 - exp(-fogDen * fogDen * d * d));
        vCol.a *= smoothstep(0.4 + size * 0.15, 2.0 + size * 0.6, d);
        gl_Position = projectionMatrix * mv;
        return;
      }`;
  const EARTH_FRAG = `
      if (vE.w > 1.5) {
        vec2 q = vR * 0.92;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        float f = vD.y, fr = fract(f);
        vec3 w = mix(wispAt(q, f, dx, dy), wispAt(q, f + 1.0, dx, dy), fr);
        float age = vK.x / 0.6;
        float cut = 0.06 + age * 0.38 + (0.3 - w.b) * (0.15 + age * 0.6);
        float den = clamp((w.r - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
        den = max(den, w.b * (0.2 + age * 0.55) * (1.0 - age * 0.5));
        float ground = smoothstep(0.0, 1.0, vH);
        float expo = vC.z;
        vec3 sky = ambCol * (0.7 + vUp * 0.4) * (0.7 + expo * 0.55);
        vec3 sunL = sunCol * (0.25 + expo * expo * 1.9);
        vec2 inward = -vC.xy / max(length(vC.xy), 0.3);
        float face = clamp(0.6 + dot(vQ, inward) * 0.6, 0.0, 1.3);
        vec3 warm = vec3(1.0, 0.42, 0.08) * vE.y * face * (vCol.rgb * 1.5 + 0.04);
        float a0 = 0.0; vec3 c0 = vec3(0.0);
        vec2 bx = dFdx(vS) / 8.0, by = dFdy(vS) / 8.0;
        if (vD.x < 0.99) {
          float f0 = floor(vE.x), last = vE.x < 32.0 ? 31.0 : 63.0;
          vec2 bs = vS + (w.rb - vec2(0.35, 0.3)) * 0.05;
          vec3 b = mix(blastAt(bs, f0, bx, by), blastAt(bs, min(f0 + 1.0, last), bx, by), fract(vE.x));
          float soft = blastAt(bs, f0, bx * 6.0 + vec2(0.004, 0.0), by * 6.0 + vec2(0.0, 0.004)).b;
          float rel = b.g - 0.5;
          // The rim is torn by the wisps and eaten away as the billow thins.
          float body = soft * 0.75 + b.b * 0.35 + (w.r - 0.3) * 1.0 + rel * 0.5 - vD.x * 0.55 - age * 0.25;
          float e = smoothstep(0.32, 1.05, body);
          e *= 1.0 - smoothstep(0.75, 1.0, length(vQ));
          a0 = e * min(1.0, vCol.a) * ground * (1.0 - vD.x * vD.x);
          float lit = clamp(0.5 + rel * 1.7 + vQ.y * 0.15 + (w.g - 0.5) * 0.3, 0.0, 1.0);
          vec3 light = sky * (1.0 + rel * 1.6) + sunL * lit * 1.1 + sunCol * vAhead * (1.0 - e * 0.7) * 0.4;
          c0 = vCol.rgb * light * (0.9 + w.g * 0.2) + warm * clamp(0.7 + rel * 2.0, 0.2, 1.4);
        }
        float a1 = 0.0; vec3 c1 = vec3(0.0);
        if (vD.x > 0.0) {
          a1 = min(1.0, (1.0 - exp(-den * 3.0)) * vCol.a * 1.1 * ground) * vD.x;
          float occ = wispAt(q + vSun.xy * 0.12, f, dx * 2.5, dy * 2.5).r;
          float lit = clamp(0.5 + (w.r - occ) * 1.2 + vSun.z * 0.25 + (w.g - 0.5) * 0.45, 0.0, 1.0);
          vec3 light = sky * (0.82 + w.g * 0.36) + sunL * lit + sunCol * vAhead * (1.2 - den * 0.8) * 0.4;
          c1 = vCol.rgb * light * (0.88 + w.g * 0.24) + warm * (0.5 + den);
        }
        a1 *= 1.0 - a0;
        float a = a0 + a1;
        if (a < 0.004) discard;
        gl_FragColor = vec4(mix((c0 * a0 + c1 * a1) / a, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  const FUEL = D.FPWreckFire && D.FPBlastFire && D.FPFuelFire ? D.FPFuelFire : null;
  const AIR = D.FPBlastFire && D.FPAirFire ? D.FPAirFire : null;
  const PLUME = FUEL && D.FPPlume ? D.FPPlume : null;
  const WAKE = PLUME && AIR && D.AirDust ? D.AirDust : null;
  const TRAIL = FUEL && D.FPDustTrail ? D.FPDustTrail : null;
  const STACK = PLUME && D.FPStacks ? D.FPStacks : null; // js/fp/stacks.js
  const COLUMN = FUEL && D.FPColumn ? D.FPColumn : null; // js/fp/column.js
  const SPICE = TRAIL && D.FPSpiceDust ? D.FPSpiceDust : null; // js/fp/spicedust.js
  const BURST = WAKE && D.FPAirBurst ? D.FPAirBurst : null; // js/fp/airburst.js
  const GUNSMOKE = WAKE && D.FPAirGunSmoke ? D.FPAirGunSmoke : null; // js/fp/airgunsmoke.js

  const CLOUD_VERT = `
    attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD;
    uniform vec3 sunDir; uniform float fogDen; uniform float pull; uniform float lift;
    varying vec4 vCol; varying vec2 vUv; varying vec3 vSun; varying float vUp; varying float vH;
    varying vec4 vK; varying float vAhead; varying vec2 vQ; varying vec4 vC; varying vec4 vT;
    varying vec4 vD; varying vec2 vR;${D.FPBlastFire ? D.FPBlastFire.DECL_V : ''}
    void main() {${SPICE && D.AirGather ? D.AirGather.VERT : ''}${GUNSMOKE ? GUNSMOKE.VERT : ''}${BURST ? BURST.VERT : ''}${SPICE ? SPICE.VERT : ''}${COLUMN ? COLUMN.VERT : ''}${STACK ? STACK.VERT : ''}${TRAIL ? TRAIL.VERT : ''}${WAKE ? WAKE.VERT : ''}${PLUME ? PLUME.VERT : ''}${AIR ? AIR.VERT : ''}${FUEL ? FUEL.VERT : ''}${D.FPWreckFire ? D.FPWreckFire.VERT : ''}${D.FPBlastFire ? D.FPBlastFire.VERT + EARTH_VERT : ''}
      vCol = iCol;
      float size = iA.x, c = cos(iA.y), s = sin(iA.y);
      vec4 mv = viewMatrix * vec4(iPos.x, iPos.y + lift, iPos.z, 1.0);
      if (iC.w < 0.0) {
        // A spray of loose grains, drawn out along its flight.
        float gd = max(0.1, -mv.z);
        vec2 gv = (mat3(viewMatrix) * iC.xyz).xy;
        float gs = length(gv);
        vec2 ax = gs > 0.05 ? gv / gs : vec2(0.0, 1.0);
        float len = size + gs * iA.y;
        vec2 go = ax * position.x * len + vec2(-ax.y, ax.x) * position.y * size;
        mv.xy += go;
        vD = vec4(0.0); vR = vec2(len, size); vUv = vec2(0.0); vT = vec4(0.0); vUp = 0.0;
        vQ = position.xy * 2.0;
        vC = vec4(0.0, 0.0, 0.0, iC.w);
        vSun = mat3(viewMatrix) * sunDir;
        vH = (iPos.y + go.y - iB.x) / 0.25;
        vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 6.0);
        vK = vec4(iA.w, 0.0, 1.0, 1.0 - exp(-fogDen * fogDen * gd * gd));
        vCol.a *= smoothstep(0.5, 2.2, gd);
        gl_Position = projectionMatrix * mv;
        return;
      }
      float d = max(0.1, -mv.z);
      vec2 off = position.xy * size;
      off.y *= iB.w;
      // iD: how far a blast puff has turned to wisps, its frame, its stretch and its seed.
      vD = iD; vR = vec2(0.0);
      if (iD.x > 0.0) {
        vR = vec2(c * position.x + s * position.y, -s * position.x + c * position.y);
        off *= 1.0 + iD.x * 0.25;
        off.x *= 1.0 + (iD.z - 1.0) * iD.x;
        off.y *= 1.0 - (iD.z - 1.0) * iD.x * 0.6;
      }
      mv.xy += off;
      mv.z += size * pull;
      vec2 t = vec2(c * position.x + s * position.y, -s * position.x + c * position.y);
      t = clamp(t, -0.48, 0.48) + 0.5;
      vUv = (t + vec2(mod(iA.z, 2.0), floor(iA.z / 2.0))) * 0.5;
      vQ = position.xy * 2.0;
      vec3 sv = mat3(viewMatrix) * sunDir;
      vSun = vec3(c * sv.x + s * sv.y, -s * sv.x + c * sv.y, sv.z);
      // Blast puffs know where they sit in the whole cloud.
      vC = vec4(0.0); vT = vec4(0.0);
      if (iC.w > 0.0) {
        vec3 ov = mat3(viewMatrix) * iC.xyz;
        float expo = clamp(0.5 + dot(iC.xyz, sunDir) * 0.6 + iC.y * 0.35, 0.0, 1.0);
        vC = vec4(ov.xy, expo, iC.w);
        float o2 = mod(iA.z + 1.0, 4.0);
        vT = vec4(position.x * 0.8 + 0.5 + 0.07 * sin(iC.w * 0.9), position.y * 0.8 + 0.5 + 0.07 * cos(iC.w * 0.7), mod(o2, 2.0), floor(o2 / 2.0));
      }
      vec3 camRight = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      float lift = dot(off, camRight.xy);
      vUp = lift / max(size, 0.01);
      vH = (iPos.y + lift - iB.x) / max(0.4, size * 0.3);
      vec3 toP = normalize(iPos - cameraPosition);
      vAhead = pow(max(dot(toP, sunDir), 0.0), 6.0);
      vK = vec4(iA.w, iB.y, iB.z, 1.0 - exp(-fogDen * fogDen * d * d));
      vCol.a *= smoothstep(0.4 + size * 0.15, 2.0 + size * 0.6, d);
      gl_Position = projectionMatrix * mv;
    }`;

  const CLOUD_FRAG = `
    uniform sampler2D map; uniform sampler2D wisps; uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vCol; varying vec2 vUv; varying vec3 vSun; varying float vUp; varying float vH;
    varying vec4 vK; varying float vAhead; varying vec2 vQ; varying vec4 vC; varying vec4 vT;
    varying vec4 vD; varying vec2 vR;
    vec3 wispAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(wisps, (clamp(q + 0.5, 0.02, 0.98) + cell) / 8.0, dx, dy).rgb;
    }
${D.FPWreckFire ? D.FPWreckFire.PARS : ''}${D.FPBlastFire ? D.FPBlastFire.PARS : ''}${FUEL ? FUEL.PARS : ''}${PLUME ? PLUME.PARS : ''}${WAKE ? WAKE.PARS : ''}${TRAIL ? TRAIL.PARS : ''}${SPICE ? SPICE.PARS : ''}
    /** Cooled blast smoke: torn, drifting wisps that fray further as they age. */
    vec4 wispSmoke() {
      vec2 q = vR * 0.92;
      vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
      float f = vD.y, fr = fract(f);
      vec3 w = mix(wispAt(q, f, dx, dy), wispAt(q, f + 1.0, dx, dy), fr);
      float body = w.r;
      float age = vK.x / 0.6;
      // Density thins from the fringe inward, leaving strands behind.
      float cut = 0.06 + age * 0.38 + (0.3 - w.b) * (0.15 + age * 0.6);
      float den = clamp((body - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
      den = max(den, w.b * (0.2 + age * 0.55) * (1.0 - age * 0.5));
      float a = (1.0 - exp(-den * 3.0)) * vCol.a * smoothstep(0.0, 1.0, vH);
      if (a < 0.004) return vec4(0.0);
      // Smoke lying toward the sun shades what is behind it.
      float occ = wispAt(q + vSun.xy * 0.12, f, dx * 2.5, dy * 2.5).r;
      float lit = clamp(0.5 + (body - occ) * 1.2 + vSun.z * 0.25 + (w.g - 0.5) * 0.45, 0.0, 1.0);
      float expo = vC.w > 0.5 ? vC.z : 0.5;
      vec3 light = ambCol * (0.7 + vUp * 0.4) * (0.7 + expo * 0.55) * (0.82 + w.g * 0.36) + sunCol * lit * (0.25 + expo * expo * 1.9);
      light += sunCol * vAhead * (1.2 - den * 0.8) * vK.z * 0.8;
      vec3 col = vCol.rgb * light * (0.88 + w.g * 0.24);
      if (vK.y > 0.0) col += vec3(0.9, 0.16, 0.02) * smoothstep(0.15, 0.6, vK.y * (0.4 + den)) * 0.7;
      return vec4(col, min(a, 1.0));
    }
    void main() {${SPICE && D.AirGather ? D.AirGather.FRAG : ''}${GUNSMOKE ? GUNSMOKE.FRAG : ''}${BURST ? BURST.FRAG : ''}${SPICE ? SPICE.FRAG : ''}${COLUMN ? COLUMN.FRAG : ''}${STACK ? STACK.FRAG : ''}${TRAIL ? TRAIL.FRAG : ''}${WAKE ? WAKE.FRAG : ''}${PLUME ? PLUME.FRAG : ''}${AIR ? AIR.FRAG : ''}${FUEL ? FUEL.FRAG : ''}${D.FPWreckFire ? D.FPWreckFire.FRAG : ''}${D.FPBlastFire ? EARTH_FRAG + D.FPBlastFire.FRAG : ''}
      if (vC.w < 0.0) {
        float r2 = dot(vQ, vQ);
        if (r2 >= 1.0) discard;
        float body = (1.0 - r2) * (1.0 - r2);
        float sd = -vC.w * 97.0;
        // Grains on a grid fixed in meters, each drawn out a little by its motion.
        vec2 gp = vQ * 0.5 * vR / vec2(0.07, 0.04);
        vec2 fw = fwidth(gp);
        float px = max(fw.x, fw.y);
        gp.x += fract(sin(floor(gp.y) * 91.7 + sd) * 4375.85) * 7.0;
        vec2 cell = floor(gp);
        vec3 h = fract(sin(vec3(dot(cell, vec2(12.9898, 78.233)), dot(cell, vec2(39.346, 11.135)), dot(cell, vec2(73.156, 52.235))) + sd) * 43758.5453);
        vec2 o = fract(gp) - (0.28 + h.xy * 0.44);
        float rad = 0.13 + h.y * 0.13;
        float speck = (1.0 - smoothstep(rad * 0.5, rad + min(fw.y, 0.3), length(o))) * step(h.z, 0.1 + body * 0.5);
        // Too small to resolve, the grains merge into a veil.
        float far = smoothstep(0.35, 0.9, px);
        float veil = texture2D(map, (vec2(fract(sd), fract(sd * 3.1)) * 0.3 + 0.1 + vQ * 0.08) * 0.5).b;
        float haze = body * (0.35 + 0.6 * veil) * (0.9 - vK.x * 0.6);
        float a = max(haze, mix(speck * 0.8, body * 0.3, far) * smoothstep(0.0, 0.4, body)) * vCol.a * smoothstep(0.0, 1.0, vH);
        if (a < 0.006) discard;
        vec3 light = ambCol * 0.95 + sunCol * (0.55 + 0.35 * h.x * (1.0 - far) + vAhead * 0.8);
        gl_FragColor = vec4(mix(vCol.rgb * light, fogCol, vK.w), min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }
      vec4 ws = vec4(0.0);
      if (vD.x > 0.0) {
        ws = wispSmoke();
        if (vD.x > 0.99) {
          if (ws.a < 0.004) discard;
          gl_FragColor = vec4(mix(ws.rgb, fogCol, vK.w), ws.a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb *= gl_FragColor.a;
          return;
        }
      }
      float rim = 1.0 - smoothstep(0.8, 1.0, length(vQ));
      if (rim <= 0.0 && vD.x <= 0.0) discard;
      vec4 t = texture2D(map, vUv);
      t.a *= rim;
      if (vC.w > 0.5) {
        // Blast smoke and fire: denser billows, deeper shading, a held-back fire ramp.
        float d2 = texture2D(map, (clamp(vT.xy, 0.02, 0.98) + floor(vT.zw + 0.5)) * 0.5).b;
        float det = clamp((mix(t.b, d2, 0.4) - 0.5) * 1.45 + 0.5, 0.0, 1.0);
        float wear = vK.x * (0.75 - det * 0.45);
        float a = clamp((t.a - wear) / max(0.45, 1.0 - wear), 0.0, 1.0);
        a = a * (0.8 + det * 0.3) * vCol.a * smoothstep(0.0, 1.0, vH);
        if (a < 0.006 && ws.a < 0.004) discard;
        // Softer normals keep the billows from looking embossed.
        vec4 soft = texture2D(map, vUv, 2.0);
        vec2 n2 = mix(soft.rg, t.rg, 0.3) * 2.0 - 1.0;
        vec3 n = normalize(vec3(n2 * 1.3, sqrt(max(0.05, 1.0 - dot(n2, n2)))));
        float diff = smoothstep(-0.45, 1.0, dot(n, vSun));
        float expo = vC.z;
        vec3 light = ambCol * (0.45 + vUp * 0.45) * (0.4 + expo * 0.75) + sunCol * diff * (0.05 + expo * expo * 2.8);
        light += sunCol * vAhead * (1.2 - t.a * 0.8) * vK.z * 0.8;
        vec3 col = vCol.rgb * light * (0.8 + clamp((soft.b - 0.5) * 1.6 + 0.5, 0.0, 1.0) * 0.4);
        if (vK.y > 0.0) {
          // Hottest toward the heart of the blast, sooty toward its skin.
          vec2 q = vQ + vC.xy * 0.55;
          float core = 1.0 - smoothstep(0.1, 1.15, length(q));
          float h = vK.y * (0.45 + core * 0.75) + (det - 0.5) * 0.7 * min(1.0, vK.y * 2.0) - (1.0 - t.a) * 0.35;
          vec3 fire = vec3(0.55, 0.07, 0.01) * smoothstep(0.15, 0.45, h);
          fire = mix(fire, vec3(1.7, 0.5, 0.06), smoothstep(0.4, 0.8, h));
          fire = mix(fire, vec3(2.7, 1.35, 0.32), smoothstep(0.8, 1.15, h));
          fire = mix(fire, vec3(3.4, 2.3, 1.0), smoothstep(1.2, 1.6, h));
          col = col * (1.0 - smoothstep(0.1, 0.5, h) * 0.85) + fire;
        }
        if (vD.x > 0.0) {
          // The fireball frays into wisps as it cools.
          float a0 = min(a, 1.0) * (1.0 - vD.x), a1 = ws.a * vD.x;
          a = a0 + a1;
          col = (col * a0 + ws.rgb * a1) / max(a, 1e-4);
        }
        gl_FragColor = vec4(mix(col, fogCol, vK.w), min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }
      // Thin away from the wispy edges inward as the puff ages.
      float wear = vK.x * (0.75 - t.b * 0.5);
      float a = clamp((t.a - wear) / max(0.35, 1.0 - wear), 0.0, 1.0);
      a = mix(a, a * (0.55 + t.b * 0.9), 0.5) * vCol.a * smoothstep(0.0, 1.0, vH);
      if (a < 0.006) discard;
      vec2 n2 = t.rg * 2.0 - 1.0;
      vec3 n = normalize(vec3(n2, sqrt(max(0.05, 1.0 - dot(n2, n2)))));
      float diff = clamp(dot(n, vSun) * 0.65 + 0.4, 0.0, 1.0);
      float body = 0.82 + t.b * 0.36;
      vec3 light = ambCol * (0.85 + vUp * 0.5) + sunCol * diff;
      // Sunlight glowing through thin edges when backlit.
      light += sunCol * vAhead * (1.3 - t.a * 0.9) * vK.z;
      vec3 col = vCol.rgb * light * body;
      if (vK.y > 0.0) {
        float h = clamp(vK.y * (0.25 + t.b * 1.1 + t.a * 0.25) - (1.0 - t.a) * 0.5, 0.0, 2.0);
        vec3 fire = vec3(1.0, 0.12, 0.01) * smoothstep(0.2, 0.7, h) * 1.5
                  + vec3(1.0, 0.4, 0.06) * smoothstep(0.6, 1.3, h) * 2.0
                  + vec3(1.0, 0.75, 0.4) * smoothstep(1.4, 2.2, h) * 1.0;
        col = col * (1.0 - smoothstep(0.1, 0.8, h) * 0.7) + fire;
      } else if (vK.y < 0.0) {
        // Fire below lights the underside of the soot rising from it.
        float under = clamp(0.45 - vQ.y * 0.75 + (t.b - 0.5) * 1.6, 0.0, 1.3);
        col += vec3(1.0, 0.25, 0.035) * -vK.y * under * under * (0.4 + t.a * 0.6);
      }
      gl_FragColor = vec4(mix(col, fogCol, vK.w), min(a, 1.0));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;

  const SPARK_VERT = `
    attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iA; attribute float iStretch;
    uniform float scale;
    varying vec4 vCol; varying vec2 vUv;
    void main() {
      vCol = iCol; vUv = position.xy * 2.0;
      vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
      float d = max(0.1, -mv.z);
      // Keep distant sparks at least a pixel wide, dimming them instead.
      float w = max(iA.x * 0.5, 0.9 * d / scale);
      vCol.a *= (iA.x * 0.5) / w * smoothstep(0.3, 1.5, d);
      vec3 v = mat3(viewMatrix) * iA.yzw;
      float sp = length(v.xy);
      vec2 ax = sp > 1e-3 ? v.xy / sp : vec2(1.0, 0.0);
      float len = w + sp * iStretch * 0.5;
      mv.xy += ax * (position.x * 2.0) * len + vec2(-ax.y, ax.x) * position.y * 2.0 * w;
      gl_Position = projectionMatrix * mv;
    }`;
  const SPARK_FRAG = `
    varying vec4 vCol; varying vec2 vUv;
    void main() {
      float r = clamp(1.0 - dot(vUv, vUv), 0.0, 1.0);
      gl_FragColor = vec4(vCol.rgb, r * r * vCol.a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function quadGeo(THREE, attrs, max) {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const arr = {};
    for (const k in attrs) {
      arr[k] = new Float32Array(max * attrs[k]);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], attrs[k]).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const send = (n) => {
      geo.instanceCount = n;
      if (!n) return;
      for (const k in attrs) {
        const a = geo.attributes[k];
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * attrs[k]);
        a.needsUpdate = true;
      }
    };
    return { geo, arr, send };
  }

  function meshOf(THREE, group, geo, mat, order) {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    group.add(m);
    return m;
  }

  /**
   * Every puff in one fixed layout. Emitters describe puffs with many different
   * object literals, and reading those in the per-frame loops is slow.
   */
  class Puff {
    constructor(p) {
      this.x = p.x; this.y = p.y; this.z = p.z;
      this.vx = p.vx; this.vy = p.vy; this.vz = p.vz;
      this.age = p.age; this.life = p.life;
      this.rot = p.rot; this.spin = p.spin; this.tex = p.tex; this.key = p.key;
      this.drag = p.drag || 0; this.grav = p.grav || 0; this.rise = p.rise || 0;
      this.g = p.g;
      this.blow = p.grav ? 0.12 : p.blow != null ? p.blow : 0.45;
      this.wispy = p.seed != null;
      this.seed = this.wispy ? p.seed : 0;
      this.drift = p.drift || 0;
      this.lean = p.lean || null;
      this.c0 = p.c0; this.c1 = p.c1 || p.c0;
      this.fin = p.fin || Math.min(0.4, p.life * 0.12);
      this.a = p.a;
      this.grow = p.grow || 0;
      this.s0 = p.s0; this.s1 = p.s1;
      this.o = p.o || null;
      this.heat = p.heat || 0;
      this.burn = p.burn === undefined ? NaN : p.burn;
      this.wide = p.wide || 0.85 + ((this.seed * 31.7) % 1) * 0.4;
      this.gain = p.gain || 0.25;
      this.spray = p.spray || 0;
      this.back = p.solid ? 0.3 : 1;
      this.tall = p.tall || 1;
      this.lobe = 0; this.glow = 0; this.hub = null; this.side = 0; // see D.FPBlastFire
      this.lit = null; this.only = 0; // the wreck fire lighting it from below; hidden in the tank view
      this.air = null; // see D.FPAirFire
      this.lane = p.lane || 0; // 1: only for the inset, 2: only seen from the tank (D.FPGunfire)
      this.earth = p.earth || null; // [seconds held dense, seconds to fray, firelight]
      this.settle = null; // see D.FPSettle
    }
  }

  /**
   * Stable order of up to `max` keys, farthest first, ties in their given order.
   * A radix sort over the bits of the keys; they are squared distances, never negative.
   */
  function depthSort(max) {
    const keys = new Float64Array(max), bits = new Uint32Array(keys.buffer);
    const lo = new Uint32Array(max), hi = new Uint32Array(max);
    let from = new Uint16Array(max), to = new Uint16Array(max);
    const count = new Uint16Array(2048);
    const pass = (word, shift, n) => {
      count.fill(0);
      for (let i = 0; i < n; i++) count[(word[i] >>> shift) & 2047]++;
      if (count[(word[0] >>> shift) & 2047] === n) return;
      let at = 0;
      for (let d = 0; d < 2048; d++) { const c = count[d]; count[d] = at; at += c; }
      for (let i = 0; i < n; i++) { const j = from[i]; to[count[(word[j] >>> shift) & 2047]++] = j; }
      const t = from; from = to; to = t;
    };
    return {
      keys,
      sort(n) {
        for (let i = 0; i < n; i++) {
          // Inverted so that the largest key comes first; -0 and +0 are one key.
          const z = keys[i] === 0;
          lo[i] = z ? 0xffffffff : ~bits[i * 2];
          hi[i] = z ? 0xffffffff : ~bits[i * 2 + 1];
          from[i] = i;
        }
        pass(lo, 0, n); pass(lo, 11, n); pass(lo, 22, n);
        pass(hi, 0, n); pass(hi, 11, n); pass(hi, 22, n);
        return from;
      },
    };
  }

  function cloudPool(THREE, group, max) {
    const { geo, arr, send } = quadGeo(THREE, { iPos: 3, iCol: 4, iA: 4, iB: 4, iC: 4, iD: 4, iE: 4 }, max);
    const U = {
      map: { value: cloudTexture(THREE) },
      wisps: { value: (D.FPAssets && D.FPAssets.tex.smoke_wisps) || null },
      flames: { value: (D.FPAssets && D.FPAssets.tex.fire_flames) || null },
      fogCol: { value: new THREE.Color() },
      fogDen: { value: 0 },
      pull: { value: 0 },
      lift: { value: 0 },
      sunDir: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() },
      sunCol: { value: new THREE.Vector3(0.6, 0.5, 0.4) },
      ambCol: { value: new THREE.Vector3(0.55, 0.58, 0.62) },
      blast: { value: null },
      blastOn: { value: 1 },
      fuelOn: { value: 1 },
      airOn: { value: 1 },
      plumeTex: { value: null }, plumeFire: { value: null }, dustTex: { value: null }, trailTex: { value: null },
    };
    meshOf(THREE, group, geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }), 2);
    const list = [];
    const order = [];
    const depth = depthSort(max);
    return {
      U,
      list,
      flames: [],
      near: false, // the ground view is looking
      extra: 0, gun: false, settle: null,
      spawn(p) {
        if (list.length >= max) return p;
        p.age = -(p.wait || 0);
        if (p.lane === 2) {
          // Its own dice, so that the effects kept for the inset fall as before.
          const R = D.FPGunfire.rand;
          p.rot = R() * TAU;
          p.spin = (R() - 0.5) * 2 * (p.spin != null ? p.spin : 0.5);
          p.tex = Math.floor(R() * 4);
        } else {
        p.rot = Math.random() * TAU;
        p.spin = rnd(p.spin != null ? p.spin : 0.5);
        p.tex = Math.floor(Math.random() * 4);
        }
        p.key = 0;
        if (U.wisps.value && (p.o || p.wisp)) p.seed = Math.abs(p.rot * 13.37 + p.x * 0.618 + p.z * 0.382) % 1;
        const q = new Puff(p);
        list.push(q);
        if (q.lane === 2) this.extra++;
        return q;
      },
      update(dt, cam) {
        let n = 0;
        this.extra = 0;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          p.age += dt;
          if (p.age >= p.life) continue;
          list[n++] = p;
          if (p.lane === 2) this.extra++;
          if (p.age < 0) continue;
          const drag = Math.exp(-p.drag * dt);
          p.vx *= drag;
          p.vy = p.vy * drag - p.grav * dt + p.rise * dt;
          p.vz *= drag;
          // Smoke takes a moment to be caught by the wind; wind is stronger higher up.
          const up = clamp01((p.y - p.g) / 12);
          const blow = p.blow * (0.25 + 0.75 * Math.min(1, p.age / 1.2)) * (0.6 + up * 0.7);
          p.x += (p.vx + windV.x * blow) * dt;
          p.y += p.vy * dt;
          p.z += (p.vz + windV.z * blow) * dt;
          if (p.wispy && p.drift) {
            // Cooled smoke wanders apart on slow eddies.
            const e = p.drift * Math.min(1, p.age / 1.5), ph = p.seed * 40 + p.age * 0.7;
            p.x += Math.sin(ph) * e * dt;
            p.z += Math.cos(ph * 1.3) * e * dt;
            p.y += Math.sin(ph * 0.8 + 2) * e * 0.5 * dt;
            if (p.lean && p.age > 0.6) {
              const l = Math.min(1, (p.age - 0.6) * 1.2) * dt;
              p.x += p.lean[0] * l;
              p.y += p.lean[1] * l;
              p.z += p.lean[2] * l;
            }
          }
          p.rot += p.spin * dt;
          p.key = (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
        }
        list.length = n;
        const keys = depth.keys;
        let shown = 0;
        const front = this.near && !K.on && !K.air && !!U.blast.value && U.blastOn.value > 0;
        const aloft = !!AIR && !!K.air && !K.on && !!U.blast.value && !!U.wisps.value && U.airOn.value > 0;
        const settle = front && this.settle && !D.FPSettle.plain && !D.FPSettle.off ? this.settle : null;
        for (let i = 0; i < n; i++) if (list[i].age >= 0) {
          const p = list[i];
          if (p.lane && p.lane !== (this.gun && (this.near || K.air) && !K.on ? 2 : 1) && !(p.tank && this.oldTank) && !(p.woke && this.oldWake) && !(p.vented && this.oldVent)) continue;
          order[shown] = p; keys[shown] = aloft ? AIR.key(p) : p.key;
          if (settle && p.settle && p.settle.on && (keys[shown] = settle.key(p.settle, cam)) < 0) continue;
          // The hottest lobes show through the ones around them.
          if (front && p.lobe > 0 && p.hub[4] && p.age < p.burn * p.hub[3]) {
            const d = Math.max(0, Math.sqrt(p.key) - p.hub[4] * (1 - p.age / (p.burn * p.hub[3])));
            keys[shown] = d * d;
          }
          shown++;
        }
        const puffs = shown, flames = this.flames;
        const rich = front && !!FUEL && U.fuelOn.value > 0;
        for (let i = 0; i < flames.length && shown < max; i++) if (!flames[i].fuel === !rich || (flames[i].aloft && this.gun && K.air && !K.on)) (order[shown] = flames[i]), (keys[shown++] = flames[i].key);
        const rank = depth.sort(shown);
        const { iPos, iCol, iA, iB, iC, iD, iE } = arr;
        if (!U.blast.value && D.FPBlastFire) U.blast.value = D.FPBlastFire.tex;
        const lobes = this.near && !K.on && !K.air && !!U.blast.value && U.blastOn.value > 0;
        let m = 0;
        for (let i = 0; i < shown; i++) {
          const r = rank[i];
          if (r >= puffs) {
            const p = order[r];
            if (p.gunSmoke) { GUNSMOKE.put(p, m++, arr); continue; }
            if (p.airBurst) { BURST.put(p, m++, arr); continue; }
            if (p.column) { COLUMN.put(p, m++, arr); continue; }
            if (p.spice) { (p.airGather ? D.AirGather : SPICE).put(p, m++, arr); continue; }
            if (p.stack) { STACK.put(p, m++, arr); continue; }
            if (p.trail) { TRAIL.put(p, m++, arr); continue; }
            if (p.dust) { WAKE.put(p, m++, arr); continue; }
            if (p.plume) { PLUME.put(p, m++, arr); continue; }
            if (p.fuel) { FUEL.put(p, m++, arr); continue; }
            const j = m * 4;
            iPos[m * 3] = p.x; iPos[m * 3 + 1] = p.y; iPos[m * 3 + 2] = p.z;
            iA[j] = p.w; iA[j + 1] = p.f; iA[j + 2] = p.kind; iA[j + 3] = p.h;
            iB[j] = p.lx; iB[j + 1] = p.lz; iB[j + 2] = p.str; iB[j + 3] = p.veil;
            iCol[j] = p.heat; iCol[j + 1] = p.cover; iCol[j + 2] = p.seed; iCol[j + 3] = p.a;
            iC[j] = p.pull; iC[j + 1] = p.vf; iC[j + 3] = 0;
            iD[j] = -1; iE[j + 3] = 0;
            m++;
            continue;
          }
          const p = order[r];
          if (aloft && AIR.takes(p)) { if ((p.air && p.air.put ? p.air.put : AIR.put)(p, m, arr)) m++; continue; }
          if (p.only && rich && !(p.only === 2 && COLUMN.plain) && !(p.only === 3 && D.FPEjecta.plain)) continue;
          const t = p.age / p.life;
          // How far a burning lobe has played out; it hands over to wisps near the end.
          let play = 2;
          if (lobes && p.lobe) {
            play = p.age / (p.burn * p.hub[3]);
            if (p.lobe < 0 && play < 0.62) continue;
          }
          iE[m * 4 + 3] = 0;
          const c0 = p.c0, c1 = p.c1;
          iPos[m * 3] = p.x;
          iPos[m * 3 + 1] = p.y;
          iPos[m * 3 + 2] = p.z;
          iCol[m * 4] = c0[0] + (c1[0] - c0[0]) * t;
          iCol[m * 4 + 1] = c0[1] + (c1[1] - c0[1]) * t;
          iCol[m * 4 + 2] = c0[2] + (c1[2] - c0[2]) * t;
          const fin = Math.min(1, p.age / p.fin);
          iCol[m * 4 + 3] = p.a * fin * (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5) * (K.on ? (K.thin) : 1);
          const grow = p.grow ? 0.55 * (1 - Math.exp(-p.age * p.grow)) + 0.45 * Math.pow(t, 0.7) : Math.pow(t, 0.6);
          iA[m * 4] = (p.s0 + (p.s1 - p.s0) * grow) * 1.15 * (K.air ? 1 + Math.min(0.6, Math.max(0, Math.sqrt(p.key) - 40) / 300) : K.smoke);
          iA[m * 4 + 1] = p.rot;
          iA[m * 4 + 2] = p.tex;
          iA[m * 4 + 3] = t * 0.6;
          iB[m * 4] = p.g;
          if (p.o) {
            // Blast puffs hold their heat, then cool from the outside in.
            const k = p.heat ? Math.max(0, 1 - p.age / p.burn) : 0;
            iB[m * 4 + 1] = k > 0 ? p.heat * Math.pow(k, 0.8) : 0;
            iC[m * 4] = p.o[0];
            iC[m * 4 + 1] = p.o[1];
            iC[m * 4 + 2] = p.o[2];
            iC[m * 4 + 3] = 1 + p.age + p.tex * 1.7;
          } else {
            iB[m * 4 + 1] = p.heat ? p.heat * Math.max(0, 1 - p.age / p.burn) ** 1.5 : 0;
            if (p.lit && rich) {
              const F = p.lit, up = p.y - F.vents[0].at.y, k = clamp01(1 - (up - 0.5) / 5.5);
              iB[m * 4 + 1] = -0.07 * k * k * Math.min(1.6, F.light) * F.on;
            }
            iC[m * 4 + 3] = 0;
          }
          if (p.wispy) {
            // Hold the fireball whole while it burns, then let it fray.
            const hot = p.heat ? Math.max(0, 1 - p.age / p.burn) : 0;
            const k = p.heat ? clamp01((0.62 - hot) / 0.45) : 1;
            iD[m * 4] = k * k * (3 - 2 * k);
            iD[m * 4 + 1] = (p.seed * 640 + p.age * 7) % 64;
            iD[m * 4 + 2] = p.earth && !lobes ? Math.min(1.6, 1 + (p.wide - p.tall) * 0.6) : p.wide;
            iD[m * 4 + 3] = p.seed;
            iCol[m * 4 + 3] *= 1 + p.gain * iD[m * 4];
          } else iD[m * 4] = 0;
          if (play < 1) {
            const k = clamp01((play - 0.62) / 0.38), w = k * k * (3 - 2 * k);
            const a = p.a * fin * (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5);
            if (p.lobe < 0) {
              iD[m * 4] = 1; iB[m * 4 + 1] = 0;
              iCol[m * 4 + 3] = a * (1 + p.gain) * w;
            } else {
              iD[m * 4] = w;
              iCol[m * 4 + 3] = a * (1 + p.gain * w);
              iB[m * 4 + 1] = p.heat - 0.2;
              const v = (p.seed * 7.31) % 1;
              const skip = p.hub[5] + ((p.seed * 3.77) % 1) * 5;
              iE[m * 4] = (v < 0.5 ? 0 : 32) + skip + play * (31 - skip);
              const pullIn = p.hub[2] * (1 - w);
              iPos[m * 3] += (p.hub[0] - p.x) * pullIn;
              iPos[m * 3 + 2] += (p.hub[1] - p.z) * pullIn;
              iE[m * 4 + 1] = (((p.seed * 17.9) % 1) - 0.5) * 1.6 + p.spin * p.age * 0.25;
              iE[m * 4 + 2] = p.glow * clamp01(1.1 - p.age / 1.4);
              if (!p.side) {
                // Fixed on first sight, so a lobe never flips while the camera turns.
                const sd = U.sunDir.value, right = (p.x - cam.x) * sd.z - (p.z - cam.z) * sd.x;
                p.side = right > 0 ? -1 : 1;
              }
              const bulge = 0.88 + ((p.seed * 5.17) % 1) * 0.24;
              iE[m * 4 + 3] = p.side * p.lobe * bulge * (0.74 + 0.26 * Math.min(1, play * 4));
            }
          }
          if (p.earth && lobes && p.wispy) {
            const E = p.earth, k = clamp01((p.age - E[0]) / E[1]);
            iD[m * 4] = k * k * (3 - 2 * k);
            iCol[m * 4 + 3] /= 1 + p.gain;
            iB[m * 4 + 1] = E[2] ? E[2] * Math.max(0, 1 - (p.age + E[3]) / 0.55) ** 1.5 : 0;
            if (!p.side) {
              const sd = U.sunDir.value;
              p.side = (p.x - cam.x) * sd.z - (p.z - cam.z) * sd.x > 0 ? -1 : 1;
            }
            const skip = 10 + ((p.seed * 3.77) % 1) * 8;
            iE[m * 4] = ((p.seed * 7.31) % 1 < 0.5 ? 0 : 32) + skip + (31 - skip) * Math.min(1, p.age / (E[0] + E[1]));
            iE[m * 4 + 1] = (((p.seed * 17.9) % 1) - 0.5) * 2.4 + p.spin * p.age * 0.4;
            iE[m * 4 + 2] = p.side;
            iB[m * 4 + 2] = -1;
            iB[m * 4 + 3] = p.tall;
            if (settle && p.settle) settle.put(p.settle, m, arr, cam);
            m++;
            continue;
          }
          if (p.spray) {
            iA[m * 4 + 1] = p.spray;
            iC[m * 4] = p.vx; iC[m * 4 + 1] = p.vy; iC[m * 4 + 2] = p.vz; iC[m * 4 + 3] = -1 - p.rot / TAU;
          }
          iB[m * 4 + 2] = p.back;
          iB[m * 4 + 3] = p.earth ? 1 : p.tall;
          if (settle && p.settle) settle.put(p.settle, m, arr, cam);
          m++;
        }
        send(m);
      },
      clear() {
        list.length = 0;
        this.extra = 0;
        order.length = 0;
        send(0);
      },
    };
  }

  /** Additive sparks and flashes, stretched along their motion. `now` items last one frame. */
  function sparkPool(THREE, group, max) {
    const { geo, arr, send } = quadGeo(THREE, { iPos: 3, iCol: 4, iA: 4, iStretch: 1 }, max);
    const U = { scale: { value: 600 } };
    meshOf(THREE, group, geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }), 3);
    const list = [], own = []; // own: sparks for the tank view alone, hidden from the inset
    let m = 0;
    const put = (x, y, z, r, g, b, a, s, vx, vy, vz, st) => {
      if (m >= max) return;
      if (K.on) { s *= K.spark; st *= 2.2; }
      else if (K.air) {
        // Gunfire holds up a little better with distance from the air.
        const far = Math.max(0, Math.min(1, (Math.sqrt((x - K.air.x) ** 2 + (y - K.air.y) ** 2 + (z - K.air.z) ** 2) - 30) / 300));
        s *= 1.2 + far * 3.2; st *= 1.1 + far * 0.9;
      }
      arr.iPos[m * 3] = x;
      arr.iPos[m * 3 + 1] = y;
      arr.iPos[m * 3 + 2] = z;
      arr.iCol[m * 4] = r;
      arr.iCol[m * 4 + 1] = g;
      arr.iCol[m * 4 + 2] = b;
      arr.iCol[m * 4 + 3] = a;
      arr.iA[m * 4] = s;
      arr.iA[m * 4 + 1] = vx;
      arr.iA[m * 4 + 2] = vy;
      arr.iA[m * 4 + 3] = vz;
      arr.iStretch[m] = st;
      m++;
    };
    return {
      U,
      put,
      /** Add sparks to the frame already drawn up; returns how many there were. */
      lend(fill, k, s) {
        const was = geo.instanceCount;
        m = was;
        for (let i = 0; i < own.length; i += 2) arr.iA[own[i] * 4] = 0;
        fill((x, y, z, r, g, b, a, w, vx, vy, vz, st) => put(x, y, z, r, g, b, a, w * k, vx, vy, vz, st * s));
        send(m);
        m = 0;
        return was;
      },
      trim(n) {
        geo.instanceCount = n;
        if (own.length) { for (let i = 0; i < own.length; i += 2) arr.iA[own[i] * 4] = own[i + 1]; send(n); }
      },
      hide: false,
      /** Sparks kept back from the tank view, for the inset. */
      kept(emit) {
        if (!this.hide) return;
        for (const p of list) if (p.lane && p.lane !== 2) {
          const t = p.age / p.life, c0 = p.c0, c1 = p.c1 || c0;
          emit(p.x, p.y, p.z, c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, p.a * (1 - t), p.s0 + (p.s1 - p.s0) * t, p.vx, p.vy, p.vz, p.st != null ? p.st : 0.03);
        }
      },
      /** Resize this frame's sparks. */
      scale(k, s) {
        const n = geo.instanceCount;
        if (!n) return;
        for (let i = 0; i < n; i++) (arr.iA[i * 4] *= k), (arr.iStretch[i] *= s);
        send(n);
      },
      /** Enlarge what was emitted this frame by k, or undo it. */
      scale(k, s) {
        const n = geo.instanceCount;
        for (let i = 0; i < n; i++) (arr.iA[i * 4] *= k), (arr.iStretch[i] *= s);
        send(n);
      },
      spawn(p) {
        if (list.length >= max - 300) return;
        p.age = 0;
        list.push(p);
      },
      update(dt) {
        let n = 0;
        own.length = 0;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          p.age += dt;
          if (p.age >= p.life) continue;
          list[n++] = p;
          const drag = Math.exp(-(p.drag || 0) * dt);
          p.vx *= drag;
          p.vy = p.vy * drag - (p.grav || 0) * dt;
          p.vz *= drag;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          if (p.lane && (p.lane === 2) !== this.hide) continue;
          if (p.lane === 2 && m < max) own.push(m, (p.s0 + (p.s1 - p.s0) * (p.age / p.life)) * (K.on ? K.spark : 1));
          const t = p.age / p.life;
          const c0 = p.c0, c1 = p.c1 || c0;
          if (p.ember != null) {
            // Embers swirl in the draught and wink as they tumble.
            const e = p.ember + p.age * 3;
            p.vx += (Math.sin(e) * 3 + (windV.x * 0.6 - p.vx) * 0.5) * dt;
            p.vz += (Math.cos(e * 1.3) * 3 + (windV.z * 0.6 - p.vz) * 0.5) * dt;
            p.vy *= Math.exp(-0.5 * dt);
            const wink = 0.65 + 0.35 * Math.sin(e * 4.1);
            put(p.x, p.y, p.z, c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, p.a * wink * Math.min(1, (1 - t) * 1.8), p.s0 + (p.s1 - p.s0) * t, p.vx, p.vy, p.vz, p.st);
            continue;
          }
          put(p.x, p.y, p.z, c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, p.a * (1 - t), p.s0 + (p.s1 - p.s0) * t, p.vx, p.vy, p.vz, p.st != null ? p.st : 0.03);
        }
        list.length = n;
        send(m);
        m = 0;
      },
      clear() {
        list.length = 0;
        own.length = 0;
        m = 0;
        send(0);
      },
    };
  }

  function scorchTexture(THREE) {
    const S = 128;
    const data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const px = ((x + 0.5) / S) * 2 - 1, py = ((y + 0.5) / S) * 2 - 1;
        const r = Math.hypot(px, py);
        const ang = Math.atan2(py, px);
        const rays = fbm(Math.cos(ang) * 4 + 9, Math.sin(ang) * 4 + 9, 3);
        const n = fbm(px * 6 + 3, py * 6, 4);
        const reach = 0.35 + rays * 0.75;
        const a = clamp01((1.1 - r / reach) * 2.5 + (n - 0.5) * 1.0) * clamp01((1 - r) * 4);
        const i = (y * S + x) * 4;
        const v = (0.3 + n) * 60;
        data[i] = v;
        data[i + 1] = v * 0.85;
        data[i + 2] = v * 0.7;
        data[i + 3] = a * 230;
      }
    }
    const t = dataTex(THREE, data, S, S);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /**
   * Four shell marks in a 2x2 atlas: two craters in sand, a rougher one in gravel and
   * a spalled scar on rock. The first map holds slopes, height and soot; the second
   * holds fresh ejecta, a breakup noise and how much sky the hollow hides.
   * Yields every few rows, so the work can be spread out.
   */
  function* craterTextures(THREE) {
    const S = 256, W = S * 2;
    let seed = 19;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
    // A lattice of random values, read smoothly, keeps the baking quick.
    const L = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) L[i] = r();
    const N = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ix & 63, b = (ix + 1) & 63, c = (iy & 63) << 6, d = ((iy + 1) & 63) << 6;
      const p = L[c + a] + (L[c + b] - L[c + a]) * u, q = L[d + a] + (L[d + b] - L[d + a]) * u;
      return p + (q - p) * v;
    };
    // Layered noise over 32 cells, worked out once and read back.
    const T = new Float32Array(256 * 256);
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const x = i / 8, y = j / 8;
      T[j * 256 + i] = (N(x, y) * 0.55 + N(x * 2 + 17, y * 2 + 5) * 0.3 + N(x * 4 + 3, y * 4 + 29) * 0.15 - 0.5) * 2.6;
    }
    const F = (x, y) => {
      const u = x * 8 + 4096, v = y * 8 + 4096, i = u | 0, j = v | 0, fu = u - i, fv = v - j;
      const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const p = T[c + a] + (T[c + b] - T[c + a]) * fu, q = T[d + a] + (T[d + b] - T[d + a]) * fu;
      return p + (q - p) * fv;
    };
    const map = new Uint8Array(W * W * 4), map2 = new Uint8Array(W * W * 4);
    const H = new Float32Array(S * S), clod = new Float32Array(S * S), crack = new Float32Array(S * S);
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / 1.6) * 127)));
    const byte = (v) => Math.round(clamp01(v) * 255);
    for (let k = 0; k < 4; k++) {
      const rock = k === 3, stony = k === 2, o = k * 13.3 + 40;
      const R = rock ? 0.26 : stony ? 0.42 : 0.46;   // rim, in half-widths of the mark
      const deep = rock ? 0.04 : stony ? 0.17 : 0.23, lip = rock ? 0.012 : stony ? 0.06 : 0.08;
      const ph = [r() * TAU, r() * TAU, r() * TAU];
      clod.fill(0); crack.fill(0);
      // Lumps thrown out over the lip and beyond.
      const lumps = rock ? 60 : stony ? 260 : 70;
      for (let i = 0; i < lumps; i++) {
        const a = r() * TAU, d = R * (0.75 + r() * r() * 1.3) * (i % 6 === 0 ? 0.5 : 1);
        const rad = (stony || rock ? 0.012 + r() * r() * 0.03 : 0.04 + r() * 0.07), ht = rad * (stony || rock ? 0.45 : 0.2);
        const cx = (Math.cos(a) * d * 0.5 + 0.5) * S, cy = (Math.sin(a) * d * 0.5 + 0.5) * S, n = Math.ceil((rad * S) / 2), el = 0.75 + r() * 0.5;
        for (let j = -n; j <= n; j++) for (let m = -n; m <= n; m++) {
          const x = Math.round(cx) + m, y = Math.round(cy) + j;
          if (x < 0 || y < 0 || x >= S || y >= S) continue;
          const q = 1 - ((m * 2) / S / (rad * el)) ** 2 - ((j * 2) / S / rad) ** 2;
          if (q > 0) clod[y * S + x] = Math.max(clod[y * S + x], ht * (stony || rock ? Math.sqrt(q) : q * q));
        }
      }
      if (rock) {
        for (let i = 0; i < 7; i++) {
          let a = (i / 7) * TAU + r() * 0.5, x = Math.cos(a) * 0.08, y = Math.sin(a) * 0.08;
          const len = 0.25 + r() * 0.35;
          for (let t = 0; t < len; t += 0.004) {
            a += (r() - 0.5) * 0.3; x += Math.cos(a) * 0.004; y += Math.sin(a) * 0.004;
            const px = Math.floor((x * 0.5 + 0.5) * S), py = Math.floor((y * 0.5 + 0.5) * S), w = 1 - t / len;
            for (let j = -1; j <= 1; j++) for (let m = -1; m <= 1; m++) {
              const at = (py + j) * S + px + m;
              if (at >= 0 && at < S * S) crack[at] = Math.max(crack[at], (0.35 + 0.65 * w) * (j || m ? 0.45 : 1));
            }
          }
        }
      }
      const at0 = (i, j) => (((k >> 1) * S + j) * W + (k & 1) * S + i) * 4;
      // What depends on bearing alone.
      const A = 720, lobe = new Float32Array(A + 1), heaps = new Float32Array(A + 1);
      for (let i = 0; i <= A; i++) {
        const ang = (i / A) * TAU - Math.PI;
        lobe[i] = 1 + 0.07 * Math.sin(ang * 2 + ph[0]) + 0.05 * Math.sin(ang * 3 + ph[1]) + 0.03 * Math.sin(ang * 5 + ph[2]);
        heaps[i] = 0.55 + 0.6 * clamp01(0.5 + F(Math.cos(ang) * 1.3 + o, Math.sin(ang) * 1.3 + 50));
      }
      for (let y = 0; y < S; y++) { if (y % 48 === 47) yield; for (let x = 0; x < S; x++) {
        const i = y * S + x, px = ((x + 0.5) / S) * 2 - 1, py = ((y + 0.5) / S) * 2 - 1;
        const d = Math.sqrt(px * px + py * py), j = at0(x, y);
        if (d >= 0.96) { H[i] = 0; map[j + 2] = 191; map2[j + 1] = 128; map2[j + 3] = 255; continue; }
        const ai = (((Math.atan2(py, px) + Math.PI) / TAU) * A) | 0, ca = px / d, sa = py / d;
        const edge = sm(0.96, 0.78, d);
        const n1 = F(px * 3 + o, py * 3 + o), n2 = F(px * 9 + o, py * 9 + 20), n3 = N(px * 40 + o, py * 40 + 9) - 0.5;
        const wob = lobe[ai] + n1 * (rock ? 0.3 : 0.12);
        const e = d / (R * wob);
        // Rays of thrown material, stretched outward.
        const ray = F(ca * 3.2 + d * 1.2 + o, sa * 3.2 - d * 1.2 + 30) + (N(ca * 11 + d * 2 + o, sa * 11 + 11) - 0.5) * 1.2;
        const reach = 1.75 + ray * 0.55 + n1 * 0.2;
        const thrown = sm(reach, 1.0, e + n2 * 0.18);
        const heap = heaps[ai];
        let h, soot, fresh, hide;
        if (rock) {
          const spall = sm(1.05, 0.85, e + n2 * 0.35);
          h = -deep * spall + n2 * 0.01 * spall + clod[i] * 0.8 - crack[i] * 0.01;
          fresh = clamp01(spall * (0.75 + n2 * 0.4 + n3 * 0.5) + clod[i] * 25);
          soot = clamp01(sm(reach * 1.5, 1.1, e + n2 * 0.3) * (0.85 + ray * 0.6) * (1 - spall * 0.85) + sm(0.55, 0.1, e + n2 * 0.3) * 0.5);
          soot = Math.max(soot, crack[i] * 0.5);
          hide = spall * 0.1;
        } else {
          const bowl = e < 1 ? -Math.pow(1 - e * e, 1.1) : 0;
          const rq = (e - 1.05) / (e < 1.05 ? 0.28 : 0.4), rim = Math.exp(-rq * rq) * heap;
          const rough = (stony ? 0.014 : 0.012) * (n2 + n3 * (stony ? 0.8 : 0.6)) * Math.max(thrown, sm(1.2, 0.9, e));
          h = deep * bowl + lip * rim + rough + clod[i] + ray * 0.01 * thrown * sm(1.05, 1.4, e);
          hide = sm(1.1, 0.3, e);
          const w = sm(0.9, 1.5, e), mixRay = clamp01(0.3 + (n1 * (1 - w) + ray * w) * 0.8);
          soot = clamp01(sm(1.0, 0.1, e + n2 * 0.25 + n1 * 0.2) * 0.75 + sm(reach * 1.1, 0.9, e + n2 * 0.2) * mixRay * 0.7);
          fresh = thrown * sm(0.8, 1.15, e) * clamp01(0.7 + n2 * 0.5);
        }
        H[i] = h * edge;
        map[j + 2] = byte(0.75 + (H[i] / 0.3) * 0.75);
        map[j + 3] = byte(soot * edge);
        map2[j] = byte(fresh * edge);
        map2[j + 1] = byte(0.5 + F(px * 5 + 7, py * 5 + o) * 0.8);
        map2[j + 2] = byte(hide * edge);
        map2[j + 3] = 255;
      } }
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x, j = at0(x, y);
        const gx = x > 0 && x < S - 1 ? ((H[i + 1] - H[i - 1]) * S) / 4 : 0, gy = y > 0 && y < S - 1 ? ((H[i + S] - H[i - S]) * S) / 4 : 0;
        map[j] = enc(gx); map[j + 1] = enc(gy);
      }
      yield;
    }
    return [map, map2].map((m) => { const t = dataTex(THREE, m, W, W); t.anisotropy = 8; return t; });
  }

  /** Shell craters seen from the ground, all in one mesh draped over the terrain. */
  function craterMarks(THREE, group, shared) {
    const MAX = 48, LIFE = 120, G = 8, V = (G + 1) * (G + 1), I = G * G * 6;
    const pos = new Float32Array(MAX * V * 3), mark = new Float32Array(MAX * V * 4), turn = new Float32Array(MAX * V * 4);
    const idx = new Uint16Array(MAX * I);
    for (let n = 0, q = 0; n < MAX; n++) for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const o = n * V + j * (G + 1) + i;
      idx.set([o, o + 1, o + G + 1, o + G + 1, o + 1, o + G + 2], q); q += 6;
    }
    const geo = new THREE.BufferGeometry();
    const attrs = [['position', pos, 3], ['mark', mark, 4], ['turn', turn, 4]].map(([k, a, n]) => {
      const at = new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(k, at);
      return at;
    });
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const U = { relief: { value: null }, info: { value: null }, time: { value: 0 }, laid: { value: 0 }, sunK: shared.sunK, fogDen: shared.fogDen, sunDir: shared.sunDir, overhead: shared.overhead };
    const mesh = meshOf(THREE, group, geo, new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: `attribute vec4 mark; attribute vec4 turn; uniform float time; uniform float laid; uniform float fogDen; uniform vec3 sunDir; uniform float overhead;
        varying vec4 vM; varying vec3 vSun; varying vec2 vCell;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(-mv.z, 0.0);
          mat2 toMark = mat2(turn.x, -turn.y, turn.y, turn.x);
          vSun = vec3(toMark * sunDir.xz, sunDir.y);
          float since = time - mark.z;
          float age = clamp(since / ${LIFE}.0, 0.0, 1.0);
          float crowd = 1.0 - smoothstep(0.0, 12.0, ${MAX}.0 - (laid - turn.z));
          float vis = (overhead > 0.5 ? 1.0 : 1.0 - smoothstep(150.0, 260.0, d)) * exp(-fogDen * fogDen * d * d) * smoothstep(0.0, 0.25, since);
          float cell = floor(mark.w + 0.01);
          vCell = vec2(mod(cell, 2.0), floor(cell / 2.0));
          vM = vec4(mark.xy, max(age, crowd), vis * turn.w);
          gl_Position = vM.z < 1.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `uniform sampler2D relief; uniform sampler2D info; uniform float sunK; varying vec4 vM; varying vec3 vSun; varying vec2 vCell;
        vec2 at(vec2 q){ return (clamp(q, -0.98, 0.98) * 0.5 + 0.5 + vCell) * 0.5; }
        float high(float b){ return (b - 0.75) / 2.5; }
        void main(){
          vec2 q = vM.xy;
          if (dot(q, q) > 0.96) discard;
          vec2 dx = dFdx(q) * 0.25, dy = dFdy(q) * 0.25;
          float age = vM.z;
          float left = (1.0 - smoothstep(0.35, 1.0, age)) * vM.w;
          vec4 m = textureGrad(relief, at(q), dx, dy), n = textureGrad(info, at(q), dx, dy);
          float worn = clamp(left * 1.25 - (n.g - 0.3) * 0.5 * (1.0 - left) , 0.0, 1.0) * smoothstep(0.0, 0.3, left);
          if (worn < 0.004) discard;
          vec2 s = (m.xy - 128.0 / 255.0) * (1.6 * 255.0 / 127.0) * worn;
          float flatL = max(length(vSun.xy), 0.01);
          vec2 toSun = vSun.xy / flatL;
          float rise = clamp(vSun.z / flatL, 0.5, 1.1);
          vec3 L = normalize(vec3(toSun, rise));
          float sun = max(dot(normalize(vec3(-s * 1.25, 1.0)), L), 0.0) / L.z;
          // The rim toward the sun throws its shadow across the floor.
          float h = high(m.b), shade = 0.0;
          for (int i = 1; i <= 4; i++) {
            float t = float(i) * 0.08;
            float over = high(textureGrad(relief, at(q + toSun * t), dx * 3.0, dy * 3.0).b) - h - t * rise * 0.75;
            shade = max(shade, smoothstep(-0.06, 0.1, over + 0.01));
          }
          sun *= 1.0 - 0.6 * shade * worn * smoothstep(0.0, 0.3, n.b + 0.1);
          if (sun > 1.0) sun = 1.0 + 1.5 * ((sun - 1.0) / (sun + 0.3));
          float sky = mix(0.52, 0.42, sunK);
          float k = sky * (1.0 - 0.4 * n.b * worn) + (1.0 - sky) * sun;
          bool rock = vCell.x > 0.5 && vCell.y > 0.5;
          // Freshly turned ground and crushed stone are paler; burnt ground is dark and grey.
          float fresh = n.r * worn;
          k *= 1.0 + fresh * (rock ? 0.7 : 0.16);
          float soot = m.a * worn * (1.0 - 0.4 * age);
          k *= 1.0 - soot * (rock ? 0.78 : 0.6) - n.b * worn * (0.16 - 0.08 * sunK);
          vec3 c = k * mix(vec3(1.0), vec3(0.95, 0.99, 1.08), clamp((1.0 - k) * 1.8, 0.0, 1.0));
          if (rock) c *= mix(vec3(1.0), vec3(0.97, 1.0, 1.06), fresh);
          gl_FragColor = vec4(clamp(c, 0.22, 1.9) * 0.5, 1.0);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), 1);
    mesh.visible = false;
    // Baked a few rows at a time between frames once the ground view opens; finished at once if a shell lands sooner.
    const baking = craterTextures(THREE);
    const bake = (all) => {
      while (!U.relief.value) {
        const r = baking.next();
        if (r.done) [U.relief.value, U.info.value] = r.value;
        else if (!all) return setTimeout(bake, 20);
      }
    };
    let laid = 0, last = -1e9;
    const spots = [], pits = D.FPTerrain && D.FPTerrain.pits;
    /** Tell the terrain where ripples are wiped out: the nearest craters in sand. */
    function wipe(cam) {
      if (!pits) return;
      const A = pits.uPits.value, B = pits.uPitBox.value;
      A.fill(0); B.set([1, 1, 0, 0]);
      if (!mesh.visible) return;
      const now = U.time.value, near = [];
      for (const c of spots) {
        if (!c) continue;
        const age = Math.max((now - c.t) / LIFE, 1 - (MAX - (laid - c.n)) / 12), d = Math.hypot(c.x - cam.x, c.z - cam.z);
        if (age >= 1 || d > 160) continue;
        const f = clamp01((age - 0.35) / 0.65);
        c.k = (1 - f * f * (3 - 2 * f)) * clamp01((now - c.t) / 0.25) * clamp01((160 - d) / 40) * turn[(c.n % MAX) * V * 4 + 3];
        if (c.k <= 0) continue;
        c.d = d;
        near.push(c);
      }
      if (near.length > A.length / 4) {
        near.sort((p, q) => p.d - q.d);
        const cut = near[A.length / 4].d;
        near.length = A.length / 4;
        for (const c of near) c.k *= clamp01((cut - c.d) / 8);
      }
      if (!near.length) return;
      B.set([1e9, 1e9, -1e9, -1e9]);
      near.forEach((c, i) => {
        A.set([c.x, c.z, c.r, c.k], i * 4);
        B[0] = Math.min(B[0], c.x - c.r); B[1] = Math.min(B[1], c.z - c.r); B[2] = Math.max(B[2], c.x + c.r); B[3] = Math.max(B[3], c.z + c.r);
      });
    }
    let begun = false;
    const going = []; // craters filling in under quicksand: [slot, number laid, strength left to reach]
    return {
      /** Fill in the craters within r of (x, z) for good. */
      erase(x, z, r) {
        for (let n = 0; n < Math.min(MAX, laid); n++) {
          const c = (n * V + (V >> 1)) * 3, t = n * V * 4;
          if (turn[t + 3] <= 0 || U.time.value - mark[t + 2] > LIFE) continue;
          const d = Math.hypot(pos[c] - x, pos[c + 2] - z);
          if (d > r) continue;
          const keep = clamp01((d - r * 0.75) / (r * 0.25));
          const g = going.find((e) => e[0] === n);
          if (g) g[2] = Math.min(g[2], keep);
          else if (keep < turn[t + 3]) going.push([n, turn[t + 2], keep]);
        }
      },
      prepare() { if (!begun) { begun = true; setTimeout(bake, 100); } },
      add(x, z, r, cell, ground) {
        bake(true);
        const n = laid % MAX, a = Math.random() * TAU, c = Math.cos(a), s = Math.sin(a);
        for (let j = 0, v = n * V; j <= G; j++) for (let i = 0; i <= G; i++, v++) {
          const u = (i / G) * 2 - 1, w = (j / G) * 2 - 1;
          const px = x + (u * c - w * s) * r, pz = z + (u * s + w * c) * r;
          pos[v * 3] = px; pos[v * 3 + 1] = ground(px, pz) + 0.06; pos[v * 3 + 2] = pz;
          mark[v * 4] = u; mark[v * 4 + 1] = w; mark[v * 4 + 2] = U.time.value; mark[v * 4 + 3] = cell;
          turn[v * 4] = c; turn[v * 4 + 1] = s; turn[v * 4 + 2] = laid; turn[v * 4 + 3] = 1;
        }
        for (const at of attrs) { at.addUpdateRange(n * V * at.itemSize, V * at.itemSize); at.needsUpdate = true; }
        spots[n] = cell < 2 ? { x, z, r: r * 0.68, t: U.time.value, n: laid, k: 0, d: 0 } : null;
        laid++;
        last = U.time.value;
        U.laid.value = laid;
        geo.setDrawRange(0, Math.min(MAX, laid) * I);
        mesh.visible = true;
      },
      update(dt, cam) {
        U.time.value += dt;
        for (let i = going.length - 1; i >= 0; i--) {
          const [n, id, keep] = going[i], t = n * V * 4;
          if (turn[t + 2] !== id) { going.splice(i, 1); continue; }
          const k = Math.max(keep, turn[t + 3] - dt / 0.5);
          for (let v = 0; v < V; v++) turn[t + v * 4 + 3] = k;
          attrs[2].addUpdateRange(t, V * 4); attrs[2].needsUpdate = true;
          if (k <= keep) going.splice(i, 1);
        }
        const was = mesh.visible;
        mesh.visible = laid > 0 && U.time.value - last < LIFE;
        if (was || mesh.visible) wipe(cam);
      },
      clear() {
        laid = 0; U.laid.value = 0; spots.length = 0; going.length = 0;
        geo.setDrawRange(0, 0);
        mesh.visible = false;
        wipe(null);
      },
    };
  }

  /** Smooth noise that tiles over (px, py) cells. */
  function tileNoise(seed) {
    return (x, y, px, py) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      const h = (i, j) => {
        let n = Math.imul(((i % px) + px) % px, 374761393) + Math.imul(((j % py) + py) % py, 668265263) + seed * 144269;
        n = Math.imul(n ^ (n >>> 13), 1274126177);
        return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
      };
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * ux, b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * ux;
      return a + (b - a) * uy;
    };
  }

  // Shape of a rut, measured in half-widths of the tread.
  const RUT = 2.6;      // how far the ribbon reaches, to hold the sand pushed aside
  const PRINTS = 16;    // tread prints along one tile
  const PRINT = 0.85;   // length of one print
  const RUT_TILE = PRINTS * PRINT;

  /**
   * Relief a tread presses into dry sand. The first map holds slopes: of the rut and
   * its banks in R and G, of the prints in B and A. The second holds depth, stirred
   * sand and two noises that break it up.
   */
  function rutTextures(THREE) {
    const W = 128, T = 768;
    const N1 = tileNoise(11), N2 = tileNoise(23), N3 = tileNoise(37);
    const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
    const tile = (N, x, y, s, o) => { const p = Math.max(1, Math.round(RUT_TILE / s)); return N((x * p) / RUT_TILE + o, (y / RUT_TILE) * p, 4096, p); };
    const f3 = (N, x, y, s, o) => tile(N, x, y, s, o) * 0.5 + tile(N, x, y, s / 2, o + 31) * 0.3 + tile(N, x, y, s / 4, o + 67) * 0.2;
    const wav = (N, x, y, s, o) => (f3(N, x, y, s, o) - 0.5) * 2.4;

    const body = new Float32Array(W * T), fine = new Float32Array(W * T);
    const map = new Uint8Array(W * T * 4), map2 = new Uint8Array(W * T * 4);
    let seed = 5;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const prints = [];
    for (let i = 0; i < PRINTS; i++) prints.push({ k: 0.6 + r() * 0.6, wide: 0.85 + r() * 0.3 });

    // Soft heaps of crumbled sand, thickest along the banks.
    const clods = new Float32Array(W * T);
    const cu = (2 * RUT) / W, cv = RUT_TILE / T;
    for (let i = 0; i < 170; i++) {
      const bank = i < 130, sd = r() < 0.5 ? -1 : 1;
      const x = sd * (bank ? 0.95 + r() * 0.5 + r() * r() * 1.0 : r() * 0.9), y = r() * RUT_TILE;
      const rad = bank ? 0.16 + r() * r() * 0.2 : 0.12 + r() * 0.08, ht = rad * (bank ? 0.14 + r() * 0.1 : 0.1), el = 0.8 + r() * 0.6;
      const ru = Math.ceil((rad * el) / cu), rv = Math.ceil(rad / cv), cx = Math.round((x + RUT) / cu), cy = Math.round(y / cv);
      for (let j = -rv; j <= rv; j++) for (let k = -ru; k <= ru; k++) {
        const px = cx + k;
        if (px < 0 || px >= W) continue;
        const q = 1 - ((k * cu) / (rad * el)) ** 2 - ((j * cv) / rad) ** 2;
        if (q <= 0) continue;
        const at = ((cy + j + T) % T) * W + px;
        clods[at] = Math.max(clods[at], ht * q * q);
      }
    }

    for (let y = 0; y < T; y++) {
      const v = ((y + 0.5) / T) * RUT_TILE;
      const sink = 1 + wav(N2, 7, v, 4.5, 0) * 0.25;
      const S = [0, 100].map((o) => ({ wander: wav(N1, 3, v, 3.4, o) * 0.16 + (tile(N1, 9, v, 1.0, o + 50) - 0.5) * 0.12, heap: 0.5 + clamp01(0.5 + wav(N1, 5, v, 1.7, o + 200)) }));
      for (let x = 0; x < W; x++) {
        const i = y * W + x, u = (((x + 0.5) / W) * 2 - 1) * RUT, E = S[u < 0 ? 0 : 1];
        const e = Math.abs(u) + E.wander;
        const bed = 1 - sm(0.62, 1.38, e); // sand slumps to a gentle wall
        const bank = Math.exp(-(((e - 1.5) / (e < 1.5 ? 0.3 : 0.42)) ** 2)) * E.heap;
        const edge = sm(RUT, RUT - 0.6, Math.abs(u));
        const grain = (tile(N3, u + 10, v, 0.45, 90) - 0.5) * 1.6;
        const stir = Math.max(bed, sm(2.45, 1.4, e));
        const lump = (tile(N3, u + 10, v, 0.8, 0) + tile(N3, u + 10, v, 0.4, 40) * 0.5 - 0.75) * 0.09 * sm(0.7, 1.3, e) * sm(2.4, 1.6, e);
        body[i] = (-0.36 * bed * sink + 0.17 * bank * sink + lump) * edge;

        // A crumbled ridge of sand is left between each pair of track shoes.
        const q = v / PRINT + (tile(N2, u + 20, v, 0.7, 300) - 0.5) * 0.14;
        const P = prints[(Math.floor(q) + PRINTS) % PRINTS], f = q - Math.floor(q);
        const ridge = Math.exp(-(((f - 0.42) / ((f < 0.42 ? 0.15 : 0.24) * P.wide)) ** 2));
        const whole = 0.35 + 0.65 * sm(0.3, 0.65, f3(N2, u + 20, v, 0.9, 500));
        fine[i] = (ridge * 0.08 * P.k * whole * (1 - sm(0.55, 0.95, e)) + clods[i] * stir + grain * 0.008 * stir) * edge;
        map2[i * 4] = bed * edge * Math.min(1, 0.9 * sink) * 255;
        map2[i * 4 + 1] = clamp01(Math.max(stir * 0.6, bank * 0.8) + grain * 0.3 * stir) * edge * 255;
        const a = x / W, b = y / T;
        map2[i * 4 + 2] = clamp01(0.5 + (N1(a * 8, b * 32, 8, 32) * 0.6 + N1(a * 24, b * 96, 24, 96) * 0.4 - 0.5) * 1.8) * 255;
        map2[i * 4 + 3] = clamp01(0.5 + (N2(a * 3, b * 10, 3, 10) * 0.7 + N2(a * 9, b * 30, 9, 30) * 0.3 - 0.5) * 1.8) * 255;
      }
    }
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / 1.6) * 127)));
    const put = (H, c) => {
      for (let y = 0; y < T; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4 + c, l = Math.max(0, x - 1), rt = Math.min(W - 1, x + 1);
        map[i] = enc((H[y * W + rt] - H[y * W + l]) / ((rt - l) * cu));
        map[i + 1] = enc((H[((y + 1) % T) * W + x] - H[((y + T - 1) % T) * W + x]) / (2 * cv));
      }
    };
    put(body, 0);
    put(fine, 2);
    return [map, map2].map((m) => {
      const t = dataTex(THREE, m, W, T);
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    });
  }

  // Track marks seen from the ground. The sand's own wind ripples are taken back out
  // under the tread, so the rut reads as pressed flat; the layout mirrors terrain.js.
  const RUT_PARS = `#include <packing>
        uniform float close; uniform sampler2D tSand, nSand, shade0, shade1; uniform mat4 shadeM0, shadeM1;
        uniform vec3 sunW, sunC, ambC; uniform vec4 shadeK; uniform vec4 uPits[16]; uniform vec4 uPitBox;
        varying vec4 vX; varying vec3 vW;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
        float depthAt(sampler2D t, vec2 q, float z){ float d = unpackRGBAToDepth(textureLod(t, q, 0.0)); return step(z, d); }
        float litIn(sampler2D t, vec4 c, float bias, float r){
          vec2 o = vec2(r, r * 0.4); float z = c.z + bias;
          return 0.25 * (depthAt(t, c.xy + o, z) + depthAt(t, c.xy - o, z) + depthAt(t, c.xy + vec2(-o.y, o.x), z) + depthAt(t, c.xy + vec2(o.y, -o.x), z)); }
        float sunlit(vec3 w){
          vec4 p = vec4(w + vec3(0.0, 0.05, 0.0), 1.0);
          if (shadeK.y > 0.0) { vec4 c = shadeM1 * p; vec2 e = abs(c.xy - 0.5) * 2.0;
            if (max(e.x, e.y) < 0.85 && c.z > 0.0 && c.z < 1.0) return litIn(shade1, c, shadeK.w, 2.0 / 2048.0); }
          if (shadeK.x > 0.0) { vec4 c = shadeM0 * p;
            if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) return litIn(shade0, c, shadeK.z, 1.0 / 2048.0); }
          return 1.0; }
        vec3 unripple(vec2 wp, vec2 gx, vec2 gy, vec3 wn, float lit){
          const mat2 MS = mat2(0.94, -0.34, 0.34, 0.94);
          float t = smoothstep(0.4, 0.6, vn(wp * 0.025));
          vec2 a = wp / 24.0, b = MS * wp / 29.0 + 0.41;
          vec3 alb = vec3(0.0), avg = vec3(0.0), n = vec3(0.0);
          if (t < 1.0) { alb += (1.0 - t) * textureGrad(tSand, a, gx / 24.0, gy / 24.0).rgb; avg += (1.0 - t) * textureLod(tSand, a, 6.5).rgb; n += (1.0 - t) * textureGrad(nSand, a, gx / 24.0, gy / 24.0).rgb; }
          if (t > 0.0) { alb += t * textureGrad(tSand, b, MS * gx / 29.0, MS * gy / 29.0).rgb; avg += t * textureLod(tSand, b, 6.5).rgb; n += t * textureGrad(nSand, b, MS * gx / 29.0, MS * gy / 29.0).rgb; }
          const vec3 mid = vec3(0.5, 0.41, 0.27);
          float la = dot(max(vec3(0.0), mid + (alb - mid) * 1.25), vec3(0.333)), lb = dot(mid + (avg - mid) * 1.25, vec3(0.333));
          n = n * 2.0 - 1.0; n = normalize(vec3(n.xy * 0.5, n.z));
          float lean = 1.0 + 1.2 * (1.0 - smoothstep(0.06, 0.2, 1.0 - wn.y));
          wn = normalize(vec3(wn.x * lean, wn.y, wn.z * lean));
          vec3 tX = normalize(cross(wn, vec3(0.0, 0.0, 1.0))), tZ = cross(tX, wn);
          vec3 pn = normalize(wn + (tX * n.x + tZ * n.y) * 0.9);
          vec3 L = sunC * lit;
          vec3 r = (ambC + L * max(dot(wn, sunW), 0.0)) / max(ambC + L * max(dot(pn, sunW), 0.0), vec3(1e-3));
          return clamp(r * clamp(lb / max(la, 0.05), 0.7, 1.4), 0.6, 1.6); }
        `;

  const AMB = 0.45; // sky light from the surroundings, per unit of their strength

  /** One ribbon mesh holding every track mark, reused in a ring. */
  function trackMarks(THREE, group) {
    const MAX = 12000;
    const LIFE = 200;
    const [relief, info] = rutTextures(THREE);
    const pos = new Float32Array(MAX * 12);
    const uv = new Float32Array(MAX * 16);   // across -1..1, along in tiles, time born, strength
    const side = new Float32Array(MAX * 16); // direction across, order laid, and a per-rut offset
    const more = new Float32Array(MAX * 16); // ground view only: scrub, share of ripples pressed out, lean of the ground
    const idx = new Uint32Array(MAX * 6);
    for (let i = 0; i < MAX; i++) {
      const o = i * 4;
      idx.set([o, o + 1, o + 2, o + 2, o + 1, o + 3], i * 6);
    }
    const geo = new THREE.BufferGeometry();
    const attrs = [['position', pos, 3], ['mark', uv, 4], ['across', side, 4], ['more', more, 4]].map(([k, a, n]) => {
      const at2 = new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(k, at2);
      return at2;
    });
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const U = { relief: { value: relief }, info: { value: info }, time: { value: 0 }, laid: { value: 0 }, sunK: { value: 1 }, fogDen: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, overhead: { value: 0 },
      close: { value: 0 }, tSand: { value: null }, nSand: { value: null }, shade0: { value: null }, shade1: { value: null },
      shadeM0: { value: new THREE.Matrix4() }, shadeM1: { value: new THREE.Matrix4() }, shadeK: { value: new THREE.Vector4() },
      sunW: { value: new THREE.Vector3(0, 1, 0) }, sunC: { value: new THREE.Vector3(1, 1, 1) }, ambC: { value: new THREE.Vector3(1, 1, 1) },
      uPits: (D.FPTerrain && D.FPTerrain.pits && D.FPTerrain.pits.uPits) || { value: new Float32Array(64) },
      uPitBox: (D.FPTerrain && D.FPTerrain.pits && D.FPTerrain.pits.uPitBox) || { value: new Float32Array([1, 1, 0, 0]) } };
    const mesh = meshOf(THREE, group, geo, new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: `attribute vec4 mark; attribute vec4 across; uniform float time; uniform float laid; uniform float fogDen; uniform vec3 sunDir; uniform float overhead;
        varying vec4 vM; varying vec3 vSun; varying float vFar; varying float vWho;
        attribute vec4 more; uniform float close; varying vec4 vX; varying vec3 vW;
        void main(){ vec4 mv = viewMatrix * vec4(position, 1.0); float d = max(-mv.z, 0.0);
          vX = more; vW = position;
          vec2 along = vec2(across.y, -across.x);
          vSun = vec3(dot(sunDir.xz, across.xy), dot(sunDir.xz, along), sunDir.y);
          float age = clamp((time - mark.z) / ${LIFE}.0, 0.0, 1.0);
          // The oldest marks also give way gradually before their place is reused.
          float crowd = 1.0 - smoothstep(0.0, ${MAX / 4}.0, ${MAX}.0 - (laid - across.z));
          float vis = (overhead > 1.5 ? 1.0 - smoothstep(260.0, 450.0, d) : overhead > 0.5 ? 1.0 : 1.0 - smoothstep(90.0, 170.0, d)) * exp(-fogDen * fogDen * d * d);
          vWho = across.w;
          vM = vec4(mark.x, mark.y, max(age, crowd), mark.w * vis);
          vFar = overhead > 1.5 ? 0.6 * smoothstep(60.0, 200.0, d) : overhead;
          gl_Position = projectionMatrix * mv;
          if (close > 0.5 && overhead < 0.5) {
            // Lie on the ground itself, drawn nearer along the line of sight to stay clear of it.
            vec3 to = cameraPosition - position; float l = max(length(to), 1e-3);
            float pull = min(min((more.x > 1.5 ? 0.2 : 0.07) / max(to.y / l, 0.05), more.x > 1.5 ? 2.5 : 1.2), l * 0.5);
            gl_Position = projectionMatrix * viewMatrix * vec4(position + to / l * pull, 1.0);
          } }`,
      fragmentShader: `uniform sampler2D relief; uniform sampler2D info; uniform float sunK; varying vec4 vM; varying vec3 vSun; varying float vFar; varying float vWho; uniform float overhead;
        ${RUT_PARS}
        void main(){
          vec2 gx = dFdx(vW.xz), gy = dFdy(vW.xz); float fw = fwidth(vM.y) * ${PRINTS}.0;
          if (close > 0.5 && vX.x > 1.5) {
            // Ground churned round where a track twisted on the spot.
            if (overhead > 0.5) discard;
            vec2 q = vM.xy; float r = length(q);
            vec4 n = texture2D(info, q * vec2(0.35, 0.14) + vWho);
            vec4 n2 = texture2D(info, vec2(r * 0.5 + vWho, (q.x + q.y) * 0.05 + vWho));
            float age = vM.z;
            float left = pow(1.0 - age, 1.35) * (1.0 - smoothstep(0.8, 1.0, age)) * smoothstep(0.0, 0.006, age) * vM.w;
            float body = (1.0 - smoothstep(0.3, 0.85, r + (n.a - 0.5) * 0.45 + (n.b - 0.5) * 0.15)) * (1.0 - smoothstep(0.85, 1.0, r)) * min(1.0, left * 1.4);
            if (body < 0.004) discard;
            float lit = sunlit(vW);
            float rq = (r - 0.72 + (n.a - 0.5) * 0.2) / 0.12, rim = exp(-rq * rq);
            vec2 dir = q / max(r, 1e-3);
            float face = dot(dir, normalize(vSun.xy + 1e-4));
            float k = 1.0 - (0.1 + 0.06 * (1.0 - sunK * lit)) * body * (0.7 + 0.6 * n.b) * left;
            k *= 1.0 + (n2.b - 0.5) * 0.16 * body * left - rim * face * 0.16 * left * mix(0.3, 1.0, lit * sunK);
            vec3 c = vec3(k);
            float press = vX.y * body * (1.0 - smoothstep(45.0, 90.0, distance(vW, cameraPosition)));
            if (press > 0.01) c *= mix(vec3(1.0), unripple(vW.xz, gx, gy, vec3(vX.z, sqrt(max(1.0 - dot(vX.zw, vX.zw), 0.01)), vX.w), lit), (0.55 + 0.3 * n.b) * press);
            gl_FragColor = vec4(clamp(c, 0.3, 1.9) * 0.5, 1.0);
            return;
          }
          vec2 st = vec2(vM.x * 0.5 + 0.5, vM.y);
          // Coarser noise that repeats far less often, so stretches differ.
          vec2 wide = texture2D(info, vec2(vM.x * 0.11 + vWho, st.y * 0.137)).ag;
          vec4 m = texture2D(info, st);
          // Wind fills the rut steadily from the start, softening it and covering some patches sooner.
          float age = vM.z;
          vec4 g = (texture2D(relief, st, age * 4.0) - 128.0 / 255.0) * (1.6 * 255.0 / 127.0);
          // Distant prints would shimmer at a low angle.
          float crisp = 1.0 - smoothstep(0.12, 0.5, fwidth(vM.y) * ${PRINTS}.0);
          float worn = clamp(age + (m.a * 0.4 + wide.x * 0.6 - 0.5) * 0.4 * smoothstep(0.0, 0.3, age), 0.0, 1.0);
          float left = pow(1.0 - worn, 1.35) * (1.0 - smoothstep(0.8, 1.0, age)) * vM.w;
          if (left < 0.004) discard;
          float soft = 0.75 + 0.45 * wide.y;
          // Prints crumble sooner than the rut fills.
          vec2 s = (g.xy * soft * (1.0 + vFar * 0.4) + g.zw * (1.0 - worn * 0.7) * (0.65 + 0.7 * wide.x) * crisp) * left;
          // Light on the pressed sand relative to the flat ground around it.
          // Contrast is held in a useful range whether the sun is low or high.
          float flatL = length(vSun.xy);
          float rise = clamp(vSun.z / max(flatL, 0.01), 0.45, 1.1);
          vec3 L = normalize(vec3(vSun.xy / max(flatL, 0.01), rise));
          float sky = mix(0.55, 0.42, sunK);
          float sun = max(dot(normalize(vec3(-s, 1.0)), L), 0.0) / L.z;
          // The wall facing away from the sun shades the near side of the floor.
          float e = vM.x * ${RUT.toFixed(2)};
          float reach = 1.25 - min(1.6, 0.4 * left * abs(L.x) / L.z);
          sun *= 1.0 - 0.45 * left * m.r * smoothstep(reach - 0.3, reach + 0.25, e * sign(L.x));
          if (sun > 1.0) sun = 1.0 + 0.9 * ((sun - 1.0) / (sun - 0.1));
          float k = sky + (1.0 - sky) * sun;
          // Stirred, packed sand is a shade darker than undisturbed ground.
          k *= 1.0 - (m.r * (0.2 - 0.1 * sunK + 0.1 * vFar) + m.g * (0.03 + 0.06 * m.b)) * left * soft;
          vec3 c = k * mix(vec3(1.0), vec3(0.96, 0.98, 1.04), clamp((1.0 - k) * 2.5, 0.0, 1.0));
          if (close > 0.5 && overhead < 0.5) {
            float scrub = vX.x, lit = sunlit(vW);
            float sharp = 1.0 - smoothstep(0.15, 0.55, fw);
            float ae = abs(e) + (m.b - 0.5) * 0.35;
            float floorK = 1.0 - smoothstep(0.6, 1.0, ae);
            // Each shoe presses a flat pad and squeezes a low ridge of sand up behind it.
            vec2 crumb = texture2D(info, vec2(vM.x * 1.7 + 0.3, vM.y * 2.3)).ba;
            float q = vM.y * ${PRINTS}.0 + (m.a - 0.5) * 0.2 + (crumb.x - 0.5) * 0.12;
            float f = fract(q) - 0.5, aa = 0.1 + fw * 0.8;
            float ridge = smoothstep(-0.22 - aa, -0.12 + aa * 0.5, f) * (1.0 - smoothstep(0.0 - aa * 0.5, 0.16 + aa, f));
            float ds = (smoothstep(-0.3 - aa, -0.17, f) - smoothstep(-0.17, -0.06 + aa, f)) - 0.75 * (smoothstep(-0.06 - aa, 0.08, f) - smoothstep(0.08, 0.24 + aa, f));
            float own = fract(sin(floor(q) * 12.9898 + vWho * 78.2) * 4375.85);
            float hold = (0.45 + 0.55 * own) * (0.25 + 1.0 * smoothstep(0.25, 0.7, crumb.y * 0.5 + m.b * 0.5)) * (0.6 + 0.7 * wide.x) * (1.0 - worn * 0.75) * (1.0 - scrub) * sharp * floorK;
            // Where the track slid round, the sand is dragged into streaks along the sweep.
            vec2 dq = vec2(vM.x * 0.6 + vWho + (m.a - 0.5) * 0.15, vM.y * 0.22);
            float st2 = texture2D(info, dq).b - 0.5;
            float st3 = texture2D(info, dq + vec2(0.04, 0.0)).b - 0.5;
            float drag = scrub * (1.0 - smoothstep(0.8, 1.9, ae)) * smoothstep(0.2, 0.7, crumb.y + 0.15);
            vec2 s2 = (g.xy * soft * (1.0 - 0.7 * scrub) + g.zw * (0.35 + 0.5 * (1.0 - floorK)) * crisp * (1.0 - worn * 0.7) * (1.0 - 0.6 * scrub)
              + vec2((st3 - st2) * 0.9 * drag * (1.0 - smoothstep(0.3, 1.0, fw)), ds * (0.45 - 0.15 * abs(L.y)) * hold)) * left;
            float sun2 = max(dot(normalize(vec3(-s2, 1.0)), L), 0.0) / L.z;
            sun2 *= 1.0 - 0.3 * left * m.r * (1.0 - 0.6 * scrub) * smoothstep(reach - 0.3, reach + 0.25, e * sign(L.x));
            if (sun2 > 1.0) sun2 = 1.0 + 0.9 * ((sun2 - 1.0) / (sun2 - 0.1));
            float sky2 = mix(0.8, sky, lit);
            float k2 = sky2 + (1.0 - sky2) * sun2;
            // With the sun along the rut its walls cast little, so the hollow itself carries it.
            float dull = max(1.0 - abs(L.x) * 1.3, 1.0 - lit * sunK);
            k2 *= 1.0 - (m.r * (0.1 + 0.07 * dull) * (1.0 - 0.35 * scrub) + m.g * (0.03 + 0.06 * m.b)) * left * soft;
            k2 *= 1.0 + (ridge - 0.4) * 0.13 * hold * left + st2 * 0.14 * drag * left;
            c = k2 * mix(vec3(1.0), vec3(0.96, 0.98, 1.04), clamp((1.0 - k2) * 2.5, 0.0, 1.0));
            float press = vX.y * (1.0 - smoothstep(0.95 + 0.3 * scrub, 1.75 + 0.4 * scrub, ae)) * min(1.0, left * 1.5) * (1.0 - smoothstep(45.0, 90.0, distance(vW, cameraPosition)));
            if (press > 0.01) {
              if (vW.x > uPitBox.x && vW.z > uPitBox.y && vW.x < uPitBox.z && vW.z < uPitBox.w) for (int i = 0; i < 16; i++) {
                vec4 P = uPits[i]; vec2 o = vW.xz - P.xy; float dd = dot(o, o) / max(P.z * P.z, 1e-3);
                if (dd < 1.0) press *= 1.0 - P.w * (1.0 - smoothstep(0.45, 1.0, dd));
              }
              vec3 wn = vec3(vX.z, sqrt(max(1.0 - dot(vX.zw, vX.zw), 0.01)), vX.w);
              c *= mix(vec3(1.0), unripple(vW.xz, gx, gy, wn, lit), 0.85 * press);
            }
          }
          gl_FragColor = vec4(clamp(c, 0.3, 1.9) * 0.5, 1.0);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      // Scales the sand beneath, which darkens or lightens it and keeps its grain.
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), 0);
    const deep = D.FPRuts && D.FPRuts.attach(THREE, group, U, MAX);
    if (deep) attrs.push(geo.attributes.rutx);
    let laid = 0, dirty = [];
    geo.setDrawRange(0, 0);
    let lamps = null, field = null, fading = [];
    const goal = new Float32Array(MAX * 2).fill(9); // strength each end is fading toward under quicksand
    const touch = (head) => {
      const last = dirty[dirty.length - 1];
      if (last && last[1] === head) last[1]++;
      else dirty.push([head, head + 1]);
    };
    /** Read the light and shadows of the frame being drawn, to undo the ripples under ruts. */
    mesh.onBeforeRender = (r, scene) => {
      if (!U.close.value) return;
      if (!lamps) {
        lamps = {};
        for (const o of scene.children) {
          if (o.isHemisphereLight) lamps.hemi = o;
          else if (o.isDirectionalLight && o.castShadow) lamps[o.name === 'nearShadow' ? 'near' : 'sun'] = o;
        }
      }
      const { sun, near, hemi } = lamps, K4 = U.shadeK.value.set(0, 0, 0, 0);
      if (!sun || !hemi) return;
      U.sunW.value.subVectors(sun.position, sun.target.position).normalize();
      U.sunC.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity);
      const sky = hemi.intensity * 0.8 + (scene.environmentIntensity || 0) * AMB;
      U.ambC.value.set(hemi.color.r, hemi.color.g, hemi.color.b).multiplyScalar(sky);
      const on = r.shadowMap.enabled;
      if (on && sun.shadow.map) { U.shade0.value = sun.shadow.map.texture; U.shadeM0.value = sun.shadow.matrix; K4.x = 1; K4.z = sun.shadow.bias; }
      if (on && near && near.visible && near.shadow.map) { U.shade1.value = near.shadow.map.texture; U.shadeM1.value = near.shadow.matrix; K4.y = 1; K4.w = near.shadow.bias; }
    };
    /** How much of the plain rippled sand shows at a point, and the lean of the ground there. */
    function sandAt(x, z, out) {
      out.k = 1; out.nx = out.nz = 0;
      if (!field || !field.parent || !field.parent.parent) {
        const scene = group.parent, t = scene && scene.getObjectByName('terrain');
        field = t && t.geometry && t.geometry.attributes.apron && t.geometry.parameters ? t : null;
        if (!field) return out;
      }
      const G = field.geometry, nx = G.parameters.widthSegments + 1, nz = G.parameters.heightSegments + 1, cell = G.parameters.width / (nx - 1);
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(nz - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = j * nx + i;
      const at = (A, n, c) => { const a = A[o * n + c], b = A[(o + 1) * n + c], d = A[(o + nx) * n + c], e = A[(o + nx + 1) * n + c]; return (a + (b - a) * u) * (1 - v) + (d + (e - d) * u) * v; };
      const L = G.attributes.layers.array, P = G.attributes.apron.array, N = G.attributes.normal.array;
      out.k = clamp01(1 - (at(L, 4, 0) - 0.05) * 4) * clamp01(1 - at(L, 4, 1) * 8) * clamp01(1 - at(P, 3, 0) * 4) * (1 - 0.6 * clamp01(at(L, 4, 2)));
      out.nx = at(N, 3, 0); out.nz = at(N, 3, 2);
      return out;
    }
    return {
      U,
      deep,
      sandAt,
      /** Draw ruts for the eye on the ground, or as before. */
      close(on) {
        const T = D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.dsand;
        U.close.value = on && T && T.diff && T.nor ? 1 : 0;
        if (U.close.value) { U.tSand.value = T.diff; U.nSand.value = T.nor; }
        else { U.shade0.value = U.shade1.value = null; U.shadeK.value.set(0, 0, 0, 0); }
        field = lamps = null;
        if (deep && U.close.value) deep.prepare(); else if (deep) deep.mask.off();
        return !!U.close.value;
      },
      /** Lay one stretch on the ground between ends whose corners `c` are already placed. */
      drape(a, b, who) {
        const head = laid % MAX;
        for (let j = 0; j < 2; j++) {
          const e = j ? b : a;
          for (let s = 0; s < 2; s++) {
            const i = head * 4 + j * 2 + s, c = e.c[s];
            pos[i * 3] = c.x; pos[i * 3 + 1] = c.y; pos[i * 3 + 2] = c.z;
            side[i * 4] = e.rx; side[i * 4 + 1] = e.rz; side[i * 4 + 2] = laid; side[i * 4 + 3] = who;
            uv[i * 4] = c.u; uv[i * 4 + 1] = e.v; uv[i * 4 + 2] = e.t; uv[i * 4 + 3] = e.k;
            more[i * 4] = e.scrub; more[i * 4 + 1] = e.press; more[i * 4 + 2] = e.nx; more[i * 4 + 3] = e.nz;
          }
        }
        goal[head * 2] = goal[head * 2 + 1] = 9;
        if (deep) deep.put(laid, a, b);
        touch(head);
        return laid++;
      },
      /** Over the next moment, wear down the joint that ends stretch n and begins stretch `next`. */
      wear(n, next, keep, k) {
        for (const [m, end] of [[n, 1], [next, 0]]) {
          if (m == null || m < 0 || laid - m > MAX) continue;
          const i = ((m % MAX) * 4 + end * 2) * 4;
          fading.push({ m, i, dp: more[i + 1] * (1 - keep), dk: Math.max(0, uv[i + 3] - k), left: 1 });
        }
      },
      get laid() { return laid; },
      /**
       * Wipe out for good the marks within r of (x, z), laid from stretch `from` on.
       * They fade quickly, with a soft edge. Returns how many ends were touched.
       */
      erase(x, z, r, from) {
        const r2 = r * r, inner = r * 0.72, now = U.time.value;
        let hit = 0;
        for (let m = Math.max(from || 0, laid - MAX); m < laid; m++) {
          const head = m % MAX, p = head * 12;
          const ax = pos[p] - x, az = pos[p + 2] - z;
          if (ax > r + 8 || ax < -r - 8 || az > r + 8 || az < -r - 8) continue;
          for (let e = 0; e < 2; e++) {
            const i = head * 16 + e * 8, c = p + e * 6;
            const have = Math.min(uv[i + 3], goal[head * 2 + e]);
            if (have <= 0 || now - uv[i + 2] > LIFE) continue;
            const dx = (pos[c] + pos[c + 3]) * 0.5 - x, dz = (pos[c + 2] + pos[c + 5]) * 0.5 - z, d2 = dx * dx + dz * dz;
            if (d2 >= r2) continue;
            const t = clamp01((Math.sqrt(d2) - inner) / (r - inner)), keep = t * t * (3 - 2 * t);
            if (keep >= have - (keep > 0 ? 0.04 : 0)) continue;
            goal[head * 2 + e] = keep;
            fading.push({ m, i, dp: more[i + 1] * (1 - keep / Math.max(have, 1e-3)), dk: have - keep, left: 1, fast: 2, end: keep <= 0 });
            hit++;
          }
        }
        return hit;
      },
      /** How strongly a stretch laid earlier still shows. */
      shows(n) {
        if (n < 0 || laid - n > MAX) return 0;
        const i = (n % MAX) * 16 + 8;
        return uv[i + 3] * clamp01(1 - (U.time.value - uv[i + 2]) / LIFE);
      },
      /** Lay one stretch between ends { x, z, rx, rz, v, t, k }. Returns its number. */
      add(a, b, half, ground, who) {
        const head = laid % MAX;
        [a, b].forEach((e, j) => {
          for (let s = 0; s < 2; s++) {
            const k = (s ? 1 : -1) * half * RUT;
            const x = e.x + e.rx * k, z = e.z + e.rz * k;
            const i = head * 4 + j * 2 + s;
            pos[i * 3] = x;
            pos[i * 3 + 1] = ground(x, z) + (K.on ? 0.15 : K.air ? 0.1 : 0.05);
            pos[i * 3 + 2] = z;
            side[i * 4] = e.rx; side[i * 4 + 1] = e.rz; side[i * 4 + 2] = laid; side[i * 4 + 3] = who;
            uv[i * 4] = s ? 1 : -1; uv[i * 4 + 1] = e.v; uv[i * 4 + 2] = e.t; uv[i * 4 + 3] = e.k;
            more.fill(0, i * 4, i * 4 + 4);
          }
        });
        goal[head * 2] = goal[head * 2 + 1] = 9;
        if (deep) deep.none(laid);
        const last = dirty[dirty.length - 1];
        if (last && last[1] === head) last[1]++;
        else dirty.push([head, head + 1]);
        return laid++;
      },
      /** Weaken one end of a stretch laid earlier. */
      ease(n, end, k) {
        if (n < 0 || laid - n > MAX) return;
        const head = n % MAX, i = head * 4 + end * 2;
        uv[i * 4 + 3] = Math.min(uv[i * 4 + 3], k);
        uv[i * 4 + 7] = uv[i * 4 + 3];
        dirty.push([head, head + 1]);
      },
      update(dt, erode) {
        // While many tanks churn the sand, ruts wear faster so that few are cut short.
        const back = MAX / 2;
        const rush = laid > back ? 1 + 5 * clamp01(1 - (U.time.value - uv[((laid - back) % MAX) * 16 + 2]) / (LIFE * 0.6)) : 1;
        U.time.value += dt * erode * rush;
        if (deep && U.close.value) deep.tick();
        if (fading.length) {
          const go = dt / 0.8;
          let w = 0;
          for (const f of fading) {
            if (laid - f.m > MAX) continue;
            const q = Math.min(f.fast ? go * f.fast : go, f.left), i = f.i;
            more[i + 1] = more[i + 5] = Math.max(0, more[i + 1] - f.dp * q);
            uv[i + 3] = uv[i + 7] = Math.max(0, uv[i + 3] - f.dk * q);
            touch(f.m % MAX);
            if ((f.left -= q) > 1e-4) fading[w++] = f;
            else if (f.end) uv[i + 3] = uv[i + 7] = more[i + 1] = more[i + 5] = 0;
          }
          fading.length = w;
        }
        if (dirty.length) {
          for (const a of attrs) {
            if (a.updateRanges.length + dirty.length >= 100) a.addUpdateRange(0, a.array.length);
            else for (const [i, j] of dirty) a.addUpdateRange(i * 4 * a.itemSize, (j - i) * 4 * a.itemSize);
            a.needsUpdate = true;
          }
          dirty = [];
          geo.setDrawRange(0, Math.min(MAX, laid) * 6);
          U.laid.value = laid;
        }
        mesh.visible = laid > 0;
      },
      clear() {
        laid = 0;
        dirty = [];
        fading = [];
        geo.setDrawRange(0, 0);
        mesh.visible = false;
        if (deep) deep.mask.off();
      },
    };
  }

  const FIRE = [5, 2.4, 0.8];
  const HOT = [7, 4.5, 2.2];
  const EMBER = [1.2, 0.2, 0.03];
  const SOOT = [0.035, 0.031, 0.028];
  const SOOT2 = [0.17, 0.165, 0.16];
  const CHAR = [0.07, 0.062, 0.056];
  const FRAY = [0.19, 0.178, 0.168];
  const GREY = [0.3, 0.29, 0.28];
  const GREY2 = [0.42, 0.4, 0.38];
  const CORDITE = [0.5, 0.47, 0.44];
  const FUME = [0.1, 0.095, 0.09];
  const PITCH = [0.11, 0.105, 0.1];
const FUME2 = [0.2, 0.19, 0.18];
const DUST = [0.75, 0.52, 0.32];
  // Dust-derived colors that follow the mood.
  const SHADE = { dust2: [0.86, 0.9, 0.95], clump: [0.62, 0.6, 0.6], earth: [0.2, 0.2, 0.2], burnt: [0.42, 0.46, 0.52], bright: [1.12, 1.12, 1.12], grain: [0.8, 0.8, 0.8], dark: [0.5, 0.5, 0.52] };
  const C = {};
  // What each kind of ground gives off under a track, as a tint on plain sand dust.
  const GROUNDS = {
    sand: { dust: [1, 1, 1], grain: [0.88, 0.85, 0.83] },
    spice: { dust: [0.98, 0.56, 0.42], grain: [0.95, 0.4, 0.26] },
    soil: { dust: [0.72, 0.6, 0.5], grain: [0.6, 0.46, 0.36] },
    pebbles: { dust: [0.84, 0.8, 0.76], grain: [0.75, 0.68, 0.62] },
    bedrock: { dust: [0.82, 0.88, 1.0], grain: [0.75, 0.8, 0.9] },
  };
  const GC = {};
  function tone() {
    for (const k in SHADE) C[k] = DUST.map((v, i) => v * SHADE[k][i]);
    for (const k in GROUNDS) {
      const tint = (c, t) => c.map((v, i) => v * t[i]);
      const G = GROUNDS[k];
      GC[k] = { bright: tint(C.bright, G.dust), dust: tint(DUST, G.dust), dust2: tint(C.dust2, G.dust), grain: tint(DUST, G.grain) };
    }
  }
  const groundCol = (kind) => GC[kind] || GC.sand;
  tone();

  D.FPEffects = {
    create(THREE, scene) {
      const group = new THREE.Group();
      group.name = 'effects';
      scene.add(group);
      const smoke = cloudPool(THREE, group, 2600);
      const glow = sparkPool(THREE, group, 1400);
      const marks = trackMarks(THREE, group);
      const dug = (D.FPCraters && D.FPCraters.create(THREE, group, marks.U, () => under)) || craterMarks(THREE, group, marks.U);
      const craters = D.FPBurnGround ? D.FPBurnGround.host(THREE, group, marks.U, dug) : dug;
      if (D.FPCraterRide) D.FPCraterRide.attach(craters, group, THREE);
      let under = null; // what the ground is made of, known only in the ground view
      const rounds = D.FPRounds ? D.FPRounds.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), windV) : null;
      const closeUp = () => !!rounds && !!under && !K.on && !K.air;
      const lobes = (first, every, scale, glow, at) => { if (D.FPBlastFire) D.FPBlastFire.cast(smoke.list, first, every, scale, glow, at); };
      let cam = { x: 0, y: 0, z: 0 };
      let ground = null;
      const groundAt = (x, z, fb) => (ground ? ground(x, z) : fb);
      /** Thin out effects when the battlefield is already crowded. */
      const budget = () => Math.max(0.2, Math.min(1, 1.5 - (smoke.list.length - smoke.extra) / 1100));
      const count = (n) => Math.max(1, Math.round(n * budget()));
      const distTo = (x, z) => (K.on ? 60 : Math.hypot(x - cam.x, z - cam.z) * (K.air ? 0.6 : 1));

      let lane = 0; // see Puff.lane
      const puff = (P, x, y, z, o) => {
        o.x = x;
        o.y = y;
        o.z = z;
        o.vx = o.vx || 0;
        o.vy = o.vy || 0;
        o.vz = o.vz || 0;
        if (o.a == null) o.a = 0.6;
        if (!o.c0) o.c0 = DUST;
        if (lane) o.lane = lane;
        if (o.g == null && P === smoke) o.g = groundAt(x, z, y - o.s1);
        return P.spawn(o) || o;
      };
      const cloud = (x, y, z, o) => puff(smoke, x, y, z, o);
      const spark = (x, y, z, o) => puff(glow, x, y, z, Object.assign({ c0: FIRE, c1: EMBER, a: 1 }, o));

      const fuel = FUEL ? FUEL.create({ wind: windV, budget }) : null;
      if (fuel) fuel.on = () => !!under && !K.on && !K.air && !!D.FPBlastFire.tex && smoke.U.blastOn.value > 0;
      const fires = D.FPWreckFire && smoke.U.flames.value && smoke.U.wisps.value ? D.FPWreckFire.create(THREE, { spark, wind: windV, K, budget, fuel }) : null;
      if (fires) smoke.flames = fires.items;
      const gunfire = D.FPGunfire && D.FPBlastFire && smoke.U.wisps.value ? D.FPGunfire.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), {
        cloud: (x, y, z, o) => { if (smoke.list.length > 2300) return o; o.lane = 2; return cloud(x, y, z, o); },
        budget, groundAt, dust: (x, z) => { const k = under(x, z); return groundCol(k === 'paved' ? 'bedrock' : k); },
      }) : null;
      const gunOn = () => !!gunfire && closeUp() && !!D.FPBlastFire.tex && !!D.FPGunfire.tex;
      /** Run the older effect for the inset alone. */
      const forInset = (fn) => { lane = 1; try { fn(); } finally { lane = 0; } };
      let breach = null; // js/fp/breach.js, made below
      const arms = D.FPSmallArms && gunfire ? D.FPSmallArms.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), {
        cloud: (x, y, z, o) => { if (smoke.list.length > 2300) return o; o.lane = 2; return cloud(x, y, z, o); },
        budget, groundAt, bed: (x, z) => under(x, z), dust: (x, z) => { const k = under(x, z); return groundCol(k === 'paved' ? 'bedrock' : k); },
      }) : null;
      const armsOn = () => !!arms && gunOn();
      // js/fp/sparks.js: finer sparks off armor in the tank view.
      if (D.FPSparks && gunfire) try { D.FPSparks.attach(gunfire, arms, { shown: closeUp, budget, look: () => (eye && eye.matrixWorld ? eye.matrixWorld.elements : null) }); } catch (e) { try { D.FPSparks.drop(e); } catch (e2) { /* sparks stay as they were */ } }
      // js/fp/ejecta.js: earth thrown out by shells bursting in the ground.
      const ejecta = D.FPEjecta && gunfire && fuel ? D.FPEjecta.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), { budget, wind: windV, cloud: (x, y, z, o) => { if (smoke.list.length > 2300) return o; o.lane = 2; return cloud(x, y, z, o); }, shown: () => !K.on && !K.air }) : null;
      // js/fp/settle.js: how the dust and smoke of a fight age once their first moment is over.
      const settle = D.FPSettle && D.FPBlastFire ? (smoke.settle = D.FPSettle.create({ wind: windV, ground: groundAt })) : null;
      const settleOn = () => !!settle && !D.FPSettle.off && !lane && closeUp() && !!D.FPBlastFire.tex;
      if (settle && gunfire) {
        const shot = gunfire.muzzle, struck = gunfire.hit;
        gunfire.muzzle = (p, dir, eye) => { const n = smoke.list.length, r = shot(p, dir, eye); if (settleOn()) settle.take(smoke.list, n, smoke.list.length, 'gun', p.x, groundAt(p.x, p.z, p.y - 2), p.z, 0.7); return r; };
        gunfire.hit = (h, s, eye) => { const n = smoke.list.length, r = struck(h, s, eye); if (settleOn()) settle.take(smoke.list, n, smoke.list.length, 'hit', h.x, groundAt(h.x, h.z, h.y - 1.4), h.z, s); return r; };
      }
      if (D.FPArmorBurst && gunfire && fires && fuel) D.FPArmorBurst.create({ smoke, guns: gunfire, fires, wind: windV, budget, groundAt, shown: () => gunOn() && fuel.on() && smoke.U.fuelOn.value > 0 }); // js/fp/armorburst.js
      // js/fp/airguns.js: cannon fire and hits on armor seen from the ornithopter.
      const airGuns = D.FPAirGuns && AIR && gunfire ? D.FPAirGuns.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), {
        cloud: (x, y, z, o) => { if (smoke.list.length > 2300) return o; o.lane = 2; return cloud(x, y, z, o); },
        budget, groundAt, dust: () => GC.sand, material: gunfire.mesh.material,
      }) : null;
      const airGunOn = () => !!airGuns && !!K.air && !K.on && !D.FPAirGuns.off && !!D.FPBlastFire.tex && !!D.FPGunfire.tex;
      // js/fp/airrounds.js: rounds in flight and small-arms fire seen from the ornithopter.
      const airRounds = D.FPAirRounds && airGuns ? D.FPAirRounds.create(THREE, group, Object.assign({ scale: glow.U.scale }, smoke.U), { budget, groundAt, dust: () => DUST, guns: airGuns, wind: windV, burst: () => !!airBurst && !BURST.off && !!WAKE.tex && smoke.U.airOn.value > 0,
        // A round striking the ground raises the usual spurt of earth, where that round came down.
        kick: (x, g, z, vx, vy, vz, s, a, life) => {
          if (smoke.list.length > 2300) return;
          cloud(x, g + 0.2, z, { lane: 2, vx, vy, vz, drag: 3, life, s0: 0.25 * s, s1: 1.3 * s, a: 0.5 * a, c0: C.grain, c1: DUST, tall: 1.5, g });
          cloud(x, g + 0.2, z, { lane: 2, vx: vx * 1.5, vy: vy * 1.1, vz: vz * 1.5, grav: 12, life: 0.6, s0: 0.15, s1: 0.3, a: 0.8, c0: C.earth, g });
        } }) : null;
      const airRoundOn = () => !!airRounds && !D.FPAirRounds.off && airGunOn();
      const airBurst = BURST && airGuns && fires ? BURST.create({ wind: windV, budget, dust: DUST, groundAt, sunDir: smoke.U.sunDir.value, sun: smoke.U.sunCol.value, guns: airGuns }) : null; // js/fp/airburst.js
      const gunSmoke = GUNSMOKE && airGuns && fires ? GUNSMOKE.create({ smoke, wind: windV, groundAt, sun: smoke.U.sunCol.value }) : null; // js/fp/airgunsmoke.js
      if (gunSmoke) airGuns.sorted = gunSmoke;
      if (D.AirSparks && airGuns) try { D.AirSparks.attach(airGuns, airRounds, { shown: airGunOn, budget }); } catch (e) { try { D.AirSparks.drop(e); } catch (e2) { /* sparks stay as they were */ } } // js/fp/airsparks.js
      const airCook = D.AirCookOff && airGuns && fires ? D.AirCookOff.create({ smoke, glow, guns: airGuns, fires, wind: windV, budget, groundAt, shown: () => airGunOn() && smoke.U.airOn.value > 0, plain: (x, y, z) => api.cookOff(x, y, z) }) : null; // js/fp/aircookoff.js
      const breachOn = () => !!breach && gunOn() && fuel.on() && smoke.U.fuelOn.value > 0;
      // js/fp/plume.js: smoke and fire from damaged tanks.
      const plume = PLUME && gunfire && fires ? PLUME.create({ wind: windV, budget, out: smoke.flames }) : null;
      let airPlume = null; // js/fp/airhurt.js
      let airDust = null; // js/fp/airdust.js
      let airBase = null; // js/fp/airbase.js
      const plumeOn = () => !!plume && !PLUME.off && !!PLUME.tex && breachOn();
      const stacks = plume && D.FPStacks ? D.FPStacks.create({ wind: windV, budget, out: smoke.flames, sun: smoke.U.sunCol.value, shown: () => closeUp() && smoke.gun && !!smoke.U.wisps.value, redraw: () => smoke.update(0, cam) }) : null; // js/fp/stacks.js
      if (stacks && D.FPChimney) try { D.FPChimney.watch(group.children.find((o) => o.material && o.material.uniforms === smoke.U)); } catch (e) { try { D.FPChimney.drop(e); } catch (e2) { /* the old plumes stay */ } }
      let engine = null; // js/fp/exhaust.js
      let airEngine = null; // js/fp/airexhaust.js
      if (D.FPExhaust && STACK && plume) try { engine = D.FPExhaust.create({ wind: windV, budget, out: smoke.flames, puffs: smoke.list, shown: () => breachOn() && smoke.gun && !!smoke.U.wisps.value, groundAt: (x, z, y) => groundAt(x, z, y), look: () => (engineEye ? engineEye.matrixWorld.elements : null), sun: smoke.U.sunCol.value, redraw: () => smoke.update(0, cam) }); } catch (e) { try { D.FPExhaust.drop(e); } catch (e2) { /* exhaust stays as it was */ } }
      const columns = COLUMN && fires ? COLUMN.create({ wind: windV, budget, out: smoke.flames, clock: () => clock }) : null; // js/fp/column.js
      const columnOn = () => !!columns && !COLUMN.off && closeUp() && fuel.on() && smoke.U.fuelOn.value > 0;
      // js/fp/dusttrail.js: dust behind moving tanks.
      let eye = null, engineEye = null;
      const trail = TRAIL && gunfire && fires ? TRAIL.create({ wind: windV, budget, out: smoke.flames, groundAt: (x, z) => groundAt(x, z, 0), kindAt: (x, z) => under(x, z), tint: groundCol, look: () => eye && eye.matrixWorld.elements }) : null;
      const trailOn = () => !!trail && !TRAIL.off && !!TRAIL.tex && breachOn();
      const spiceDust = SPICE && trail ? SPICE.create({ wind: windV, budget, out: smoke.flames, groundAt: (x, z) => groundAt(x, z, 0), kindAt: (x, z) => under(x, z), tint: groundCol, sun: smoke.U.sunCol.value, sunDir: smoke.U.sunDir.value }) : null; // js/fp/spicedust.js
      /** Keep the older dust for the inset; grains thrown with it stay in view. */
      const oldDust = (fn) => { const n0 = smoke.list.length; forInset(fn); for (let i = n0; i < smoke.list.length; i++) { const p = smoke.list[i]; if (p.spray) p.lane = 0; else p.woke = true; } };

      // ---------- lights ----------
      const lights = [];
      for (let i = 0; i < 4; i++) {
        const l = new THREE.PointLight(0xffa050, 0, 45, 2);
        scene.add(l);
        lights.push({ l, life: 0, max: 1, peak: 0, glow: 0, span: 1, power: 0, y: 0, up: 0, now: 0 });
      }
      const tankCook = D.FPTankCookOff && gunfire && fires && fuel ? D.FPTankCookOff.create({ smoke, glow, guns: gunfire, fires, fuel, wind: windV, budget, groundAt, lights, shown: () => gunOn() && fuel.on() && smoke.U.fuelOn.value > 0, plain: (x, y, z) => api.cookOff(x, y, z) }) : null; // js/fp/tankcookoff.js
      function flash(x, y, z, peak, life) {
        if (distTo(x, z) > 120) return;
        if (tankCook) tankCook.liftAll();
        let s = lights[0];
        for (const o of lights) if (o.peak * (o.life / o.max) < s.peak * (s.life / s.max)) s = o;
        // A muzzle flash leaves a burning blast its lamp while another is free.
        if (s.glow > 0) for (const o of lights) if (!o.glow && !o.life && !o.hold) { s = o; break; }
        if (s.glow > 0) unlit(s);
        s.l.position.set(x, Math.max(y, groundAt(x, z, y) + 3), z);
        s.life = s.max = life;
        s.peak = peak * K.light;
        s.hold = false; s.tslugN = (s.tslugN || 0) + 1;
        if (tankCook) tankCook.lamp(s);
        return s;
      }

      /**
       * In the ground view the same lamp burns on with the fire of a blast: brightest
       * at the flash, reddening and dying as the smoke cools. life, max and peak keep
       * the plain flash, which is what the tactical inset is shown.
       */
      const LAMP_HOT = new THREE.Color(1.0, 0.34, 0.08), LAMP_COOL = new THREE.Color(1.0, 0.2, 0.04);
      function unlit(s) {
        s.glow = s.now = 0;
        s.l.position.y = s.y;
        s.l.color.setHex(0xffa050);
        s.l.decay = 2;
        s.l.distance = K.on ? 80 : K.air ? 60 : 45;
      }
      function blaze(x, y, z, peak, life, power, span, up, reach) {
        if (!under || K.on || K.air) return flash(x, y, z, peak, life);
        if (distTo(x, z) > 120) return;
        // The last lamp belongs to wreck fires.
        let s = lights[0], crowd = 0;
        for (let i = 0; i < 3; i++) {
          const o = lights[i];
          if (o.glow > 0) crowd += o.glow / o.span;
          if ((o.glow ? o.now : o.peak * (o.life / o.max)) < (s.glow ? s.now : s.peak * (s.life / s.max))) s = o;
        }
        if (s.glow > 0 && s.now > power) return;
        if (tankCook) tankCook.liftAll();
        s.y = Math.max(y, groundAt(x, z, y) + 3);
        s.up = groundAt(x, z, y) + up;
        s.l.position.set(x, s.up, z);
        s.life = s.max = life;
        s.peak = peak * K.light;
        s.hold = false; s.tslugN = (s.tslugN || 0) + 1;
        s.glow = s.span = span;
        // Blasts on top of one another share the light instead of washing out.
        s.power = (power * (0.8 + 0.3 * marks.U.sunK.value)) / (1 + 0.45 * crowd);
        s.now = s.power;
        s.l.decay = 1.3;
        s.l.distance = reach;
        s.l.color.copy(LAMP_HOT);
        if (tankCook) tankCook.lamp(s);
      }

      // ---------- scorch marks draped over the ground ----------
      const scorchTex = scorchTexture(THREE);
      const scorches = [];
      function scorch(x, z, r, life) {
        if (!ground) return;
        let m = scorches.length >= 28 ? scorches.shift() : null;
        if (!m) {
          const g = new THREE.PlaneGeometry(1, 1, 6, 6);
          m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
          m.frustumCulled = false;
          group.add(m);
        }
        const uv = m.geometry.attributes.uv, P = m.geometry.attributes.position;
        const a = Math.random() * TAU, c = Math.cos(a), s = Math.sin(a);
        for (let i = 0; i < P.count; i++) {
          const u = (uv.getX(i) - 0.5) * 2 * r, v = (uv.getY(i) - 0.5) * 2 * r;
          const px = x + u * c - v * s, pz = z + u * s + v * c;
          P.setXYZ(i, px, ground(px, pz) + (K.on ? 0.2 : K.air ? 0.12 : 0.06), pz);
        }
        P.needsUpdate = true;
        m.userData.life = life || 40;
        m.userData.x = x; m.userData.z = z; m.userData.gone = false;
        m.visible = true;
        scorches.push(m);
      }

      // ---------- thrown debris ----------
      const BITS = 360;
      const bits = [];
      const bitGeo = new THREE.DodecahedronGeometry(1, 0);
      const bitMesh = new THREE.InstancedMesh(bitGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), BITS);
      bitMesh.frustumCulled = false;
      bitMesh.count = 0;
      bitMesh.name = 'pebbles';
      const pc = new THREE.Color();
      bitMesh.setColorAt(0, pc);
      scene.add(bitMesh);
      const pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pe = new THREE.Euler(), pp = new THREE.Vector3(), ps = new THREE.Vector3();
      if (D.FPBreach && gunfire && fires && fuel) breach = D.FPBreach.create(THREE, scene, {
        cloud: (x, y, z, o) => { if (smoke.list.length > 2300) return o; o.lane = 2; return cloud(x, y, z, o); },
        budget, groundAt, dust: () => GC.bedrock, wind: windV, gun: gunfire.list, flames: smoke.flames, material: bitMesh.material,
      });
      const airWall = D.AirWallHit && airBurst && breach ? D.AirWallHit.create(THREE, { smoke, glow, guns: airGuns, burst: airBurst, debris: breach.mesh, bits, bitMesh, wind: windV, budget, dust: DUST, groundAt, sun: smoke.U.sunCol.value,
        shown: () => airGunOn() && !BURST.off && !!WAKE.tex && !!smoke.U.wisps.value && smoke.U.airOn.value > 0, tex: () => { smoke.U.dustTex.value = WAKE.tex; }, plain: (p, n, h, s) => plain.wallHit(p, n, h, s),
        bitAt: (i, on) => { const b = bits[i], sc = on ? b.s * Math.min(1, b.life * 4) : 0; pq.setFromEuler(pe.set(b.rot, b.rot * 0.7, 0)); bitMesh.setMatrixAt(i, pm.compose(pp.set(b.x, b.y, b.z), pq, ps.set(sc, sc * b.flat, sc))); } }) : null; // js/fp/airwallhit.js
      const airSlug = D.AirSlug && airBurst ? D.AirSlug.attach({ burst: airBurst, guns: airGuns, rounds: airRounds, wind: windV, budget, dust: DUST, groundAt, sunDir: smoke.U.sunDir.value, sun: smoke.U.sunCol.value, lights, bits, bitMesh, scorches, shown: () => airGunOn() && !BURST.off && !!WAKE.tex && !!smoke.U.wisps.value && smoke.U.airOn.value > 0, bitAt: (i, on) => { const b = bits[i], sc = on ? b.s * Math.min(1, b.life * 4) : 0; pq.setFromEuler(pe.set(b.rot, b.rot * 0.7, 0)); bitMesh.setMatrixAt(i, pm.compose(pp.set(b.x, b.y, b.z), pq, ps.set(sc, sc * b.flat, sc))); } }) : null; // js/fp/airslug.js
      function bit(b, r, g, bl) {
        if (bits.length >= BITS) bits.shift();
        b.rot = Math.random() * 6;
        b.r = r;
        b.gg = g;
        b.b = bl;
        b.flat = b.flat || 1;
        if (lane) b.s = 0; // kept only for its dice; js/fp/breach.js throws its own
        if (K.on) b.s *= 3;
        else if (K.air) b.s *= 1.8;
        bits.push(b);
        return b;
      }

      /** Loose grains flung in an arc. They spread apart and thin out as they fall. */
      function spray(x, y, z, vx, vz, n, top, k, G) {
        for (let i = 0; i < n; i++) {
          const f = rr(0.6, 1.3), up = top * rr(0.6, 1.05);
          cloud(x + rnd(0.25), y + 0.25, z + rnd(0.25), {
            vx: vx * f + rnd(0.8), vy: up, vz: vz * f + rnd(0.8), drag: 0.6, grav: 11, life: (up / 11) * 1.9 + 0.1,
            s0: 0.22, s1: rr(0.55, 0.8) * k, a: 0.9 * k, c0: G.grain, c1: G.dust, spray: 0.09, fin: 0.04, g: y - 0.05,
          });
        }
      }

      const tracers = [];
      const later = [];
      const trails = [];
      const tankSlug = D.FPTankSlug && gunfire && ejecta && D.FPTankSlug.create({ smoke, glow, guns: gunfire, ejecta, wind: windV, budget, groundAt, bed: (x, z) => (under ? under(x, z) : 'sand'), tint: groundCol, lights, bits, bitMesh, craters, group, trails, Puff, eye: () => cam, shown: () => !lane && breachOn() && !D.FPEjecta.off && !D.FPEjecta.plain, zoom: () => (engineEye && engineEye.projectionMatrix ? engineEye.projectionMatrix.elements[5] * Math.tan((35 * Math.PI) / 180) : 1), bitAt: (i, on) => { const b = bits[i], sc = on && !(b.thrown && !D.FPEjecta.plain && !D.FPEjecta.off && closeUp()) ? b.s * Math.min(1, b.life * 4) : 0; pq.setFromEuler(pe.set(b.rot, b.rot * 0.7, 0)); bitMesh.setMatrixAt(i, pm.compose(pp.set(b.x, b.y, b.z), pq, ps.set(sc, sc * b.flat, sc))); } }); // js/fp/tankslug.js
      let smog = 0;
      let clock = 0;

      /** Loose strands of smoke torn off a blast and carried away. */
      function strands(x, y, z, g, n, reach, s, c0, c1, wait) {
        if (!smoke.U.wisps.value) return;
        for (let i = 0, m = count(n); i < m; i++) {
          const a = Math.random() * TAU, ox = Math.cos(a), oz = Math.sin(a), v = rr(2, 6) * reach;
          cloud(x + ox * s, y + rr(0, 2.5) * s, z + oz * s, {
            vx: ox * v, vy: rr(1.5, 6) * reach, vz: oz * v, drag: 1.6, rise: rr(0.6, 1.8), life: rr(3, 5.5), s0: 1.2 * s, s1: rr(3, 5.5) * s, grow: 2,
            a: rr(0.3, 0.5), c0, c1, o: [ox, rr(-0.3, 0.8), oz], fin: 0.5, wait: wait + Math.random() * 0.4, drift: 1.6, blow: rr(0.5, 0.8), wide: rr(0.7, 1.5), spin: 0.5, g,
          });
        }
      }

      // How each kind of ground answers a shell: jets of earth and their reach, the
      // openness of the flash, dust, and the stones or clods thrown clear.
      const BEDS = {
        sand: { jets: 5, out: 1.15, up: 1, trail: 0.9, wide: 1.1, heat: 1.2, burn: 0.95, col: 1, dust: 1.2, fall: 8, bits: 0, cell: 0, size: 4.6, dark: 0.23 },
        soil: { jets: 5, out: 1, up: 1, trail: 1, wide: 1.05, heat: 1.25, burn: 1, col: 1, dust: 1, fall: 6, bits: 22, stone: [0.17, 0.1, 0.05], chip: [0.05, 0.12], soft: true, cell: 2, size: 4.4, dark: 0.24 },
        pebbles: { jets: 3, out: 1.8, up: 0.7, trail: 0.7, wide: 1.0, heat: 1.4, burn: 1.15, col: 0.6, dust: 0.9, fall: 5, bits: 64, stone: [0.2, 0.14, 0.09], chip: [0.07, 0.19], sparks: 8, cell: 2, size: 4.2, dark: 0.26 },
        bedrock: { jets: 3, out: 2, up: 0.6, trail: 0, wide: 1.2, heat: 1.6, burn: 1.4, col: 0.8, dust: 1, fall: 0, bits: 32, stone: [0.34, 0.29, 0.24], chip: [0.08, 0.22], flat: 0.5, sparks: 26, cell: 3, size: 4.2, dark: 0.55, hard: true },
      };
      BEDS.spice = BEDS.sand;
      BEDS.paved = BEDS.bedrock;

      /** A shell bursting in the ground, seen from near it. */
      function groundBurst(x, g, z, s, under) {
        s *= 0.95;
        const B = BEDS[under] || BEDS.sand, G = groundCol(under === 'paved' ? 'bedrock' : under);
        const y = g + 0.2, lift = 0.6 + s * 0.5, far = distTo(x, z);
        const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
        const soil = G.dust.map((v) => v * B.dark), soil2 = mixc(G.dust2, C.burnt, B.hard ? 0.4 : 0.65);
        const fl = count(B.hard ? 8 : 6), fl0 = smoke.list.length, bits0 = bits.length ? bits[bits.length - 1] : null;
        for (let i = 0; i < fl; i++) {
          const a = (i / fl) * TAU + rnd(0.4), r = i < 2 ? 0.2 : rr(0.6, 1);
          const ox = Math.cos(a) * r, oz = Math.sin(a) * r, oy = i < 2 ? 0 : rr(-0.2, 0.9), sp = (B.hard ? 9 : 6) * s;
          cloud(x + ox * 0.5 * s, y + 0.9 * s + oy * 0.4, z + oz * 0.5 * s, {
            vx: ox * sp, vy: (rr(4, 8) + oy * 5) * lift, vz: oz * sp, drag: 4, rise: 1.5, life: rr(1.8, 3), s0: 1.0 * s, s1: rr(3, 4.2) * s, grow: 9, a: 0.9,
            c0: CHAR, c1: B.hard ? FRAY : C.burnt, o: [ox, oy, oz], heat: B.heat * (1.15 - r * 0.4), burn: rr(0.35, 0.55) * B.burn, fin: 0.015, spin: 1.5, drift: 1, g,
          });
        }
        lobes(fl0, 2, 1.9, 0.5, [x, z, 0.45, 0.95, 1.5 * s, 6]);
        // The simulated lobes carry the fire. A full-size flash on top of them reads as a white disc.
        const live = !!(D.FPBlastFire && D.FPBlastFire.tex);
        spark(x, y + 1.2, z, { life: (B.hard ? 0.12 : 0.09) * (live ? 0.65 : 1), s0: (B.hard ? 3.2 : 2.2) * s * (live ? 0.42 : 1), s1: (B.hard ? 4.2 : 3) * s * (live ? 0.42 : 1), a: (B.hard ? 0.4 : 0.3) * (live ? 0.5 : 1), st: 0 });
        if (live && smoke.U.wisps.value) {
          // Earth thrown up in an uneven fan. Each throw is a few billows that part
          // from one another, and the heaviest of it falls back.
          const col0 = B.hard ? FUME : mixc(soil, G.dust, 0.08), col1 = B.hard ? mixc(GREY, G.dust, 0.5) : mixc(soil2, G.grain, 0.35);
          const lean = Math.random() * TAU, lx = Math.cos(lean), lz = Math.sin(lean);
          const jets = count(B.jets * 0.6 * s + 1), a0 = Math.random() * TAU;
          for (let i = 0; i < jets; i++) {
            const a = a0 + ((i + rnd(0.3)) / jets) * TAU, ox = Math.cos(a), oz = Math.sin(a);
            const tilt = i === 0 ? 0.1 : i === 1 ? 0.4 : rr(0.6, 1), out = (3 + tilt * 9) * lift * B.out, up = (22 - tilt * 12) * rr(0.8, 1.15) * lift * B.up;
            const shade = rr(0.9, 1.4), c0 = soil.map((v) => v * shade);
            for (let j = 0, m = budget() > 0.5 && !B.hard ? 2 : 1; j < m; j++) {
              const f = j ? rr(0.5, 0.65) : 1, wait = 0.03 + Math.random() * 0.07;
              cloud(x + ox * 0.6 * s, y + 0.6 * s, z + oz * 0.6 * s, {
                vx: ox * out * f + lx * 1.5, vy: up * f, vz: oz * out * f + lz * 1.5, drag: 3, rise: rr(0.2, 1.2), life: rr(2.4, 3.6), s0: 0.9 * s, s1: rr(2.7, 3.8) * s * (j ? 0.85 : 1), grow: 4, a: 0.68,
                c0, c1: col1, o: [ox, j ? -0.2 : rr(0.2, 0.7), oz], solid: true, fin: 0.08, wait, spin: 0.9, drift: 1.6, lean: [ox * 1.2 + lx * 0.8, rnd(0.6), oz * 1.2 + lz * 0.8],
                wide: rr(0.8, 1.05), tall: rr(1.05, 1.35), g, earth: [rr(0.3, 0.5), rr(0.6, 1.0), j ? 1.2 : 0.7, wait],
              });
            }
            // The heavy core of the throw arcs over and rains back down.
            if (B.fall && far < 70 && budget() > 0.6) {
              const grain = G.grain.map((v) => v * 0.4), grain2 = G.grain.map((v) => v * 0.75);
              for (let j = 0; j < 2; j++) {
                const o2 = (2.5 + tilt * 6 + j * 2) * lift * B.out, u2 = rr(9, 14) * (1.1 - tilt * 0.3) * lift * B.up, life = (u2 / 12) * 1.8;
                const vx = ox * o2 + rnd(1.2), vz = oz * o2 + rnd(1.2);
                cloud(x, y + 0.5, z, { vx: vx * 1.15, vy: u2 * 1.05, vz: vz * 1.15, drag: 0.15, grav: 12, life, s0: 0.8 * s, s1: rr(2.2, 3.2) * s, a: 1, c0: grain, c1: grain2, spray: 0.14, fin: 0.05, g });
              }
            }
          }
        // A scatter of dark grit that still reads from farther off.
        if (B.bits && !B.soft) for (let i = 0, n = count(14 * s); i < n; i++) {
          const a = Math.random() * TAU, sp = rr(4, 12) * lift, up = rr(7, 15) * lift;
          cloud(x, y + 0.4, z, { vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp, grav: 13, drag: 0.2, life: (up / 13) * 1.8, s0: rr(0.16, 0.3) * s, s1: rr(0.2, 0.32) * s, a: 1, c0: C.earth, c1: C.earth, solid: true, fin: 0.02, g });
        }
          // What is left of the column: loose clumps at different heights that drift apart.
          for (let i = 0, n = count(3 * s * B.col); i < n; i++) {
            const a = a0 + i * 2.4 + rnd(0.5), h = (i + Math.random()) / n, r = rr(0.6, 1), ox = Math.cos(a) * r, oz = Math.sin(a) * r, sp = (B.hard ? 6 : 4.5) * s * (0.4 + h);
            const wait = 0.14 + i * 0.05;
            cloud(x + ox, y + 0.5 + h * 2.0 * s * B.up, z + oz, {
              vx: ox * sp + lx * 1.2, vy: (0.8 + h * 10 * Math.max(0.8, B.up)) * lift * rr(0.8, 1.2), vz: oz * sp + lz * 1.2, drag: 2, rise: rr(0.4, 1.4), life: rr(3.2, 5.2), s0: 1.2 * s, s1: rr(3.2, 4.8) * s, grow: 3, a: 0.52,
              c0: col0.map((v) => v * rr(0.85, 1.3)), c1: col1, o: [ox, h * 1.4 - 0.6, oz], wait, fin: 0.25, spin: 0.6, drift: 1.8, lean: [ox * 1.3 + lx * 0.8, h - 0.4, oz * 1.3 + lz * 0.8],
              wide: rr(0.9, 1.25), tall: rr(0.85, 1.1), g: g - 0.6, earth: [rr(0.2, 0.45), rr(0.7, 1.1), 0.5, wait],
            });
          }
          strands(x, y + 0.5, z, g - 0.8, 2.5 * s, lift, s * 0.75, B.hard ? SOOT2 : mixc(soil, G.dust, 0.3), col1, 0.25);
          // A surge of dust racing out along the ground, rolling over as it slows.
          // Its front is ragged: some sectors run farther and carry more.
          const ph = Math.random() * TAU, ph2 = Math.random() * TAU, n = count(11 * s);
          const sandy = B.hard ? G.dust : G.dust.map((v, k) => v * [1.05, 0.95, 0.8][k]);
          const ring0 = mixc(sandy, soil, B.hard ? 0.2 : 0.4), ring1 = sandy;
          for (let i = 0; i < n; i++) {
            const a = ((i + rnd(0.4)) / n) * TAU, ox = Math.cos(a), oz = Math.sin(a);
            const w = 1 + 0.25 * Math.sin(a * 2 + ph) + 0.2 * Math.sin(a * 3 + ph2) + rnd(0.15);
            const sp = 16 * w * (0.5 + 0.5 * s) * (B.hard ? 1.2 : 1), wait = 0.02 + Math.random() * 0.06;
            const p = cloud(x + ox * 1.2 * s, g + 0.4 * s, z + oz * 1.2 * s, {
              vx: ox * sp, vy: rr(0.3, 1.4) * w, vz: oz * sp, drag: 3.2, rise: rr(0.1, 0.6), life: rr(2.2, 3.6), s0: 1.1 * s, s1: rr(2.8, 3.8) * s * (0.65 + 0.35 * w), grow: 3.4, a: 0.5 * Math.min(1.1, B.dust) * Math.min(1.2, 0.6 + 0.4 * w),
              c0: ring0.map((v) => v * rr(0.85, 1.15)), c1: ring1, o: [ox * 0.9, rr(-0.1, 0.4), oz * 0.9], fin: 0.1, wait, spin: 1.2, drift: 1.0, blow: 0.35,
              wide: rr(1.25, 1.55), tall: rr(0.7, 0.9), g: g - 0.4, earth: [rr(0.35, 0.6), rr(0.8, 1.2), 1.0, wait],
            });
            p.spin = (i % 2 ? 1 : -1) * rr(0.6, 1.2);
          }
          // Dust left hanging over the crater behind the surge.
          for (let i = 0, m = count(3 * s); i < m; i++) {
            const a = ((i + Math.random()) / m) * TAU, ox = Math.cos(a), oz = Math.sin(a), sp = rr(4, 8) * (0.5 + 0.5 * s);
            cloud(x + ox, g + 0.6 * s, z + oz, {
              vx: ox * sp, vy: rr(0.5, 1.5), vz: oz * sp, drag: 2.6, rise: 0.4, life: rr(2.4, 3.6), s0: 1.2 * s, s1: rr(3, 4) * s, grow: 3, a: 0.45,
              c0: mixc(ring0, soil, 0.3), c1: ring1, o: [ox * 0.6, 0, oz * 0.6], fin: 0.15, wait: 0.12, drift: 0.8, wide: 1.4, tall: 0.85, g: g - 0.5, earth: [0.3, 0.9, 0.8, 0.12],
            });
          }
          // A lower, faster skirt ahead of it.
          for (let i = 0, m = count(5 * s); i < m; i++) {
            const a = ((i + Math.random()) / m) * TAU, ox = Math.cos(a), oz = Math.sin(a), sp = rr(20, 28) * (0.5 + 0.5 * s);
            cloud(x + ox, g + 0.4, z + oz, {
              vx: ox * sp, vy: rr(0.2, 0.8), vz: oz * sp, drag: 3.4, life: rr(1.6, 2.6), s0: 1.2 * s, s1: rr(3, 4.2) * s, grow: 3.5, a: 0.28 * B.dust,
              c0: mixc(sandy, soil, 0.2), c1: sandy, fin: 0.12, wait: 0.08, g: g - 0.6, wisp: true, wide: 1.8, drift: 0.8,
            });
          }
          // Grit skimming out with the surge.
          if (B.fall && far < 60 && budget() > 0.6) {
            const grain = G.grain.map((v) => v * 0.45);
            for (let i = 0, m = count(6 * s); i < m; i++) {
              const a = ((i + Math.random()) / m) * TAU, sp = rr(10, 17) * lift, up = rr(2.5, 5) * lift;
              cloud(x, y + 0.3, z, { vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp, drag: 0.8, grav: 11, life: (up / 11) * 1.8 + 0.1, s0: 0.7 * s, s1: rr(1.8, 2.6) * s, a: 0.9, c0: grain, c1: G.grain, spray: 0.1, fin: 0.04, g });
            }
          }
        } else {
        const jets = count(B.jets * s);
        for (let i = 0; i < jets; i++) {
          const a = (i / jets) * TAU + rnd(0.7);
          const out = (B.out > 1.5 ? rr(4, 7.5) : rr(1.5, 7.5)) * lift * B.out, up = rr(10, 20) * lift * B.up;
          const ox = Math.cos(a), oz = Math.sin(a), vx = ox * out, vz = oz * out;
          if (B.trail && trails.length < 40 * budget()) trails.push({ x: x + vx * 0.02, y: y + 0.3, z: z + vz * 0.02, vx, vy: up, vz, g, life: rr(0.7, 1.1) * B.trail, acc: 0, s: s * rr(0.55, 0.95) * B.wide, fire: false, c0: soil, c1: soil2 });
          const k = Math.min(1, out / (8 * lift));
          cloud(x + ox * 0.4, y + 0.8, z + oz * 0.4, {
            vx: vx * 1.1, vy: up * 1.15, vz: vz * 1.1, drag: 3.2, rise: 1.0, life: rr(2.8, 4.5), s0: 1.0 * s, s1: rr(4, 6) * s, grow: 5, a: 0.62,
            c0: soil, c1: soil2, o: [ox * k, rr(0, 0.8), oz * k], solid: true, fin: 0.05, wait: 0.03 + i * 0.012, spin: 0.8, drift: 0.8, wide: rr(0.75, 1.0), g,
          });
          if (smoke.U.wisps.value && budget() > 0.5 && !B.hard) {
            cloud(x + ox * 0.3, y + 0.5, z + oz * 0.3, {
              vx: vx * 0.6, vy: up * 0.6, vz: vz * 0.6, drag: 3.2, rise: 0.6, life: rr(2.2, 3.6), s0: 0.9 * s, s1: rr(3.2, 4.6) * s, grow: 5, a: 0.55,
              c0: soil, c1: soil2, o: [ox * k, -0.3, oz * k], solid: true, fin: 0.05, wait: 0.03, spin: 0.5, wide: 0.8, g,
            });
          }
        }
        // Loose grains thrown up in a broad fan, which arc over and rain back down.
        if (B.fall && far < 100 && budget() > 0.6) {
          const grain = G.grain.map((v) => v * 0.42), grain2 = G.grain.map((v) => v * 0.8);
          for (let i = 0, n = count(B.fall * s); i < n; i++) {
            const a = (i / n) * TAU + rnd(0.4), out = rr(3, 8) * lift * B.out, up = rr(8, 15) * lift * B.up, life = (up / 12) * 1.9;
            const vx = Math.cos(a) * out, vz = Math.sin(a) * out;
            cloud(x + Math.cos(a) * 0.5, y + 0.4, z + Math.sin(a) * 0.5, {
              vx, vy: up, vz, drag: 0.15, grav: 12, life, s0: 0.6 * s, s1: rr(2.4, 3.4) * s, a: 0.6, c0: grain, c1: grain2, wisp: true, wide: 0.7, gain: 0.5, fin: 0.05, g: g - 0.3,
            });
            if (far < 45 && i % 2 === 0) cloud(x, y + 0.4, z, { vx: vx * 1.1, vy: up * 0.95, vz: vz * 1.1, drag: 0.15, grav: 12, life, s0: 0.8 * s, s1: rr(2.6, 3.4) * s, a: 1, c0: grain, c1: grain2, spray: 0.12, fin: 0.05, g });
          }
        }
        // A scatter of dark grit that still reads from farther off.
        if (B.bits && !B.soft) for (let i = 0, n = count(14 * s); i < n; i++) {
          const a = Math.random() * TAU, sp = rr(4, 12) * lift, up = rr(7, 15) * lift;
          cloud(x, y + 0.4, z, { vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp, grav: 13, drag: 0.2, life: (up / 13) * 1.8, s0: rr(0.16, 0.3) * s, s1: rr(0.2, 0.32) * s, a: 1, c0: C.earth, c1: C.earth, solid: true, fin: 0.02, g });
        }
        const col0 = B.hard ? FUME : mixc(soil, G.dust, 0.1), col1 = B.hard ? mixc(GREY, G.dust, 0.5) : soil2;
        for (let i = 0, n = count(6 * s * B.col); i < n; i++) {
          const a = Math.random() * TAU, h = i / n, r = rr(0.4, 1), ox = Math.cos(a) * r, oz = Math.sin(a) * r, sp = (B.hard ? 5 : 3.2) * s;
          cloud(x + ox * 0.8, y + 0.6 + h * 2.5 * s * B.up, z + oz * 0.8, {
            vx: ox * sp, vy: (1.5 + h * 10 * Math.max(0.8, B.up)) * lift * rr(0.8, 1.2), vz: oz * sp, drag: 2, rise: rr(0.8, 2), life: rr(3.5, 6.5), s0: 1.6 * s, s1: rr(4.2, 7.5) * s, grow: 3, a: 0.55,
            c0: col0, c1: col1, o: [ox, h * 1.6 - 0.7, oz], wait: 0.08 + i * 0.03, fin: 0.2, spin: 0.5, drift: 1.2, g: g - 0.8,
          });
        }
        strands(x, y + 0.5, z, g - 0.8, 4 * s, lift, s * 0.9, B.hard ? SOOT2 : mixc(soil, G.dust, 0.3), col1, 0.2);
        for (let i = 0, n = count(8 * s); i < n; i++) {
          const a = (i / n) * TAU + rnd(0.3), sp = rr(6, 11) * s * (B.hard ? 1.3 : 1);
          cloud(x + Math.cos(a), g + 0.6, z + Math.sin(a), {
            vx: Math.cos(a) * sp, vy: rr(0.3, 1.2), vz: Math.sin(a) * sp, drag: 2.2, life: rr(2.5, 4.5), s0: 1.5 * s, s1: rr(4, 6) * s, a: 0.36 * B.dust,
            c0: G.dust2, c1: G.dust, fin: 0.06, g: g - 0.6, wisp: true, wide: 1.5,
          });
        }
        }
        if (B.sparks) api.sparks(x, y + 0.4, z, Math.round(B.sparks * s * budget()), 13);
        if (B.bits && far < 140) {
          const n = B.bits * s * Math.max(0.35, budget()) * (far > 70 ? 0.5 : 1);
          for (let i = 0; i < n; i++) {
            const a = Math.random() * TAU, sp = rr(3, 11) * lift, k = rr(0.6, 1.3), q = Math.random();
            bit({ x: x + rnd(0.4), y: y + 0.4, z: z + rnd(0.4), vx: Math.cos(a) * sp, vy: rr(6, 17) * lift, vz: Math.sin(a) * sp, s: (B.chip[0] + (B.chip[1] - B.chip[0]) * q * q) * (0.7 + 0.3 * s), flat: B.flat, soft: B.soft, life: rr(3, 5), ground: g },
              B.stone[0] * k, B.stone[1] * k, B.stone[2] * k);
          }
        }
        blaze(x, y + 2, z, (B.hard ? 150 : 110) * s, 0.25, (B.hard ? 165 : 160) * (0.4 + 0.6 * s), 0.75 * B.burn, 3.0 + 1.0 * s, 24 + 8 * s);
        const fl1 = smoke.list.length, took = ejecta && !lane && live && !D.FPEjecta.off && breachOn() && smoke.list.length < 2250 ? ejecta.burst(x, g, z, s, under, G, cam) : 0;
        if (took) {
          // The plain earth and grains stay for the inset.
          for (let i = fl0; i < fl1; i++) if (D.FPEjecta.replaces(smoke.list[i], took)) ejecta.hide(smoke.list[i]);
          for (let i = bits.length - 1; i >= 0 && bits[i] !== bits0; i--) bits[i].thrown = true;
        }
        if (settleOn()) settle.take(smoke.list, fl0, smoke.list.length, 'burst', x, g, z, s);
        if (ground) craters.add(x, z, B.size * s, B.cell === 0 ? (Math.random() < 0.5 ? 0 : 1) : B.cell, ground);
        smog = Math.min(1, smog + 0.015 * s);
      }

      function tankSlugTrail(t, q) { if (t.tslugOld && tankSlug) tankSlug.hideTrail(q); }
      /** Dirt and earth thrown into the air by a shell. */
      function burst(x, g, z, s, onHull) {
        if (under && !onHull && !K.on && !K.air) return groundBurst(x, g, z, s, under(x, z));
        s *= 0.95;
        const up0 = onHull ? 1.3 : 0.2;
        const y = g + up0;
        const lift = 0.6 + s * 0.5;
        // A short, contained flash: high explosive buried in sand glows only briefly.
        const fl = count(onHull ? 9 : 6), fl0 = smoke.list.length;
        for (let i = 0; i < fl; i++) {
          const a = (i / fl) * TAU + rnd(0.4), r = i < 2 ? 0.2 : rr(0.6, 1);
          const ox = Math.cos(a) * r, oz = Math.sin(a) * r, oy = i < 2 ? 0 : rr(-0.2, 0.9);
          cloud(x + ox * 0.5 * s, y + 0.9 * s + oy * 0.4, z + oz * 0.5 * s, {
            vx: ox * 6 * s, vy: (rr(4, 8) + oy * 5) * lift, vz: oz * 6 * s, drag: 4, rise: 1.5, life: rr(1.8, 3), s0: 1.0 * s, s1: rr(3, 4.2) * s, grow: 9, a: 0.9,
            c0: CHAR, c1: C.burnt, o: [ox, oy, oz], heat: (onHull ? 1.4 : 1.25) * (1.15 - r * 0.4), burn: rr(0.35, 0.55) * (onHull ? 1.4 : 1), fin: 0.015, spin: 1.5, drift: 1, g,
          });
        }
        lobes(fl0, 2, 1.9, 0.5, [x, z, 0.45, 1.1, 1.5 * s, 6]);
        spark(x, y + 1.2, z, { life: 0.09, s0: (2.2 * s) / (K.on ? 2.5 : 1), s1: (3 * s) / (K.on ? 2.5 : 1), a: 0.3, st: 0 });
        // Fountain of earth: fans of dark clods and the dirt they trail.
        const jets = onHull ? count(3) : count(5 * s);
        for (let i = 0; i < jets; i++) {
          const a = (i / jets) * TAU + rnd(0.5);
          const out = rr(1.5, 7.5) * lift, up = rr(10, 20) * lift;
          const ox = Math.cos(a), oz = Math.sin(a);
          const vx = ox * out, vz = oz * out;
          if (trails.length < 40 * budget()) trails.push({ lane, x: x + vx * 0.02, y: y + 0.3, z: z + vz * 0.02, vx, vy: up, vz, g, life: rr(0.7, 1.1), acc: 0, s: s * rr(0.55, 0.95), fire: false });
          // A plume of earth that shoots up and hangs, then settles.
          const k = out / (8 * lift);
          cloud(x + ox * 0.4, y + 0.8, z + oz * 0.4, {
            vx: vx * 1.1, vy: up * 1.15, vz: vz * 1.1, drag: 3.2, rise: 1.2, life: rr(2.8, 4.5), s0: 0.9 * s, s1: rr(3.8, 5.8) * s, grow: 5, a: 0.62,
            c0: K.on ? C.dark : C.earth, c1: C.burnt, o: [ox * k, rr(0, 0.8), oz * k], solid: true, fin: 0.05, wait: 0.03 + i * 0.012, spin: 0.8, drift: 0.8, wide: rr(0.7, 0.95), g,
          });
          if (smoke.U.wisps.value && budget() > 0.5) {
            // The stem of each jet, so the earth hangs in a streak from the crater.
            cloud(x + ox * 0.3, y + 0.5, z + oz * 0.3, {
              vx: vx * 0.6, vy: up * 0.6, vz: vz * 0.6, drag: 3.2, rise: 0.8, life: rr(2.2, 3.6), s0: 0.8 * s, s1: rr(3, 4.4) * s, grow: 5, a: 0.55,
              c0: K.on ? C.dark : C.earth, c1: C.burnt, o: [ox * k, -0.3, oz * k], solid: true, fin: 0.05, wait: 0.03, spin: 0.5, wide: 0.75, g,
            });
          }
          if (!onHull) {
            for (let j = 0, m = count(3); j < m; j++) {
              const f = rr(0.6, 1.1);
              cloud(x, y + 0.4, z, {
                vx: vx * f + rnd(1.5), vy: up * f, vz: vz * f + rnd(1.5), grav: 13, drag: 0.2, life: rr(1.0, 1.5), s0: rr(0.16, 0.26) * s, s1: rr(0.2, 0.3) * s, a: 1,
                c0: C.earth, c1: C.earth, solid: true, fin: 0.02, g,
              });
            }
          }
        }
        // Column of dirty smoke.
        for (let i = 0, n = count(onHull ? 9 : 6 * s); i < n; i++) {
          const a = Math.random() * TAU, h = i / n, r = rr(0.4, 1);
          const ox = Math.cos(a) * r, oz = Math.sin(a) * r;
          cloud(x + ox * 0.8, y + 0.6 + h * 2.5 * s, z + oz * 0.8, {
            vx: ox * (onHull ? 4.5 : 3.2) * s, vy: (1.5 + h * (onHull ? 7 : 10)) * lift * rr(0.8, 1.2), vz: oz * (onHull ? 4.5 : 3.2) * s, drag: 2, rise: rr(0.8, 2), life: rr(3.5, 6.5), s0: 1.6 * s, s1: rr(4.2, 7.5) * s, grow: 3, a: 0.55,
            c0: onHull ? CHAR : C.dark.map((v) => v * (K.on ? 0.9 : 0.6)), c1: C.burnt, o: [ox, h * 1.6 - 0.7, oz], wait: 0.08 + i * 0.03, fin: 0.2, spin: 0.5, drift: 1.2, g: g - 0.8,
          });
        }
        strands(x, y + 0.5, z, g - 0.8, 4 * s, lift, s * 0.9, onHull ? CHAR : C.dark, C.burnt, 0.2);
        // Dust surge rolling out along the ground.
        for (let i = 0, n = count(8 * s); i < n; i++) {
          const a = (i / n) * TAU + rnd(0.3), sp = rr(6, 11) * s;
          cloud(x + Math.cos(a), g + 0.6, z + Math.sin(a), {
            vx: Math.cos(a) * sp, vy: rr(0.3, 1.2), vz: Math.sin(a) * sp, drag: 2.2, life: rr(2.5, 4.5), s0: 1.5 * s, s1: rr(4, 6) * s, a: 0.36,
            c0: C.dust2, c1: DUST, fin: 0.06, g: g - 0.6, wisp: true, wide: 1.5,
          });
        }
        if (distTo(x, z) < 140) {
          for (let i = 0; i < (onHull ? 6 : 26) * s; i++) {
            const a = Math.random() * TAU, sp = rr(2, 7) * s, k = rr(0.6, 1.3);
            bit({ x, y: y + 0.4, z, vx: Math.cos(a) * sp, vy: rr(7, 18), vz: Math.sin(a) * sp, s: rr(0.04, 0.09) * s, life: 2.8, ground: g }, 0.16 * k, 0.11 * k, 0.07 * k);
          }
        }
        if (settleOn()) settle.take(smoke.list, fl0, smoke.list.length, 'hit', x, g, z, s);
        blaze(x, y + 2, z, 110 * s, 0.25, 120 * (0.4 + 0.6 * s), 0.9, 4.2, 30 + 8 * s);
        if (!onHull) scorch(x, z, 3.6 * s);
        smog = Math.min(1, smog + 0.015 * s);
      }

      /** Fuel and ammunition going up inside a hull. */
      function fireball(x, g, z, s) {
        const y = g + 1.2 + 0.8 * s;
        const fk = K.on ? 0.4 : K.air ? 0.7 : 1;
        const live = !!under && !K.on && !K.air && !!(D.FPBlastFire && D.FPBlastFire.tex);
        spark(x, y + 0.5, z, { life: live ? 0.05 : 0.1, s0: (live ? 1.3 : 3) * s * fk, s1: (live ? 1.7 : 4) * s * fk, a: live ? 0.14 : 0.3, c0: FIRE, c1: EMBER, st: 0 });
        const sp = 0.5 + s * 0.5;
        const first = smoke.list.length;
        // Hot heart of the fireball, the last part to cool.
        for (let i = 0, n = count(5 * s); i < n; i++) {
          const ox = rnd(0.45), oy = rnd(0.4), oz = rnd(0.45);
          cloud(x + ox * s, y + oy * s, z + oz * s, {
            vx: ox * 6 * sp, vy: (rr(4.5, 7) + oy * 4) * sp, vz: oz * 6 * sp, drag: 2.6, rise: 2.6,
            life: rr(4, 6), s0: 1.8 * s, s1: rr(4.8, 6) * s, grow: 7, a: 0.95, c0: CHAR, c1: FRAY,
            o: [ox, oy, oz], heat: rr(1.25, 1.45), burn: rr(1.3, 1.8), fin: 0.02, spin: 1.2, drift: 1.2, g,
          });
        }
        const hub = [x, z, 0.15, 1.3, 0, 7];
        lobes(first, 4, 2.2, 1, [x, z, 0.25, 1.25, 3 * s, 6]);
        const mid = smoke.list.length;
        // Rolling lobes around it that blacken into billowing smoke.
        for (let i = 0, n = count(14 * s); i < n; i++) {
          const a = i * 2.4 + rnd(0.4), oy = -0.5 + (1.5 * (i + Math.random())) / n;
          const w = Math.sqrt(Math.max(0, 1 - oy * oy)) * rr(0.75, 1.15);
          const ox = Math.cos(a) * w, oz = Math.sin(a) * w, v = rr(7, 12.5) * sp;
          const p = cloud(x + ox * 0.8 * s, y + oy * 0.6 * s, z + oz * 0.8 * s, {
            vx: ox * v, vy: (5.5 + oy * 6) * sp + rnd(2), vz: oz * v, drag: 3, rise: rr(2.4, 3.8),
            life: rr(4, 7), s0: rr(1.3, 2) * s, s1: rr(3.8, 5.8) * s, grow: 6, a: 0.9, c0: CHAR, c1: FRAY,
            drift: 1.4,
            o: [ox, oy, oz], heat: rr(0.8, 1.2), burn: rr(0.7, 1.4), fin: 0.03, wait: Math.random() * 0.12 * s, g,
          });
          p.spin = (i % 2 ? 1 : -1) * rr(0.4, 0.9);
        }
        lobes(mid, 4, 2.1, 1, hub);
        const out = smoke.list.length;
        // One or two tongues of burning fuel thrown clear of the ball.
        for (let i = 0, n = count(3); i < n; i++) {
          const a = Math.random() * TAU, ox = Math.cos(a) * 0.8, oz = Math.sin(a) * 0.8, oy = rr(0.4, 1);
          cloud(x + ox * s, y + oy * s, z + oz * s, {
            vx: ox * 14 * sp, vy: (7 + oy * 10) * sp, vz: oz * 14 * sp, drag: 3.4, rise: 3,
            life: rr(3.5, 5.5), s0: 1.2 * s, s1: rr(3, 4.2) * s, grow: 6, a: 0.9, c0: CHAR, c1: FRAY, drift: 1.5,
            o: [ox, oy, oz], heat: 1.1, burn: rr(0.8, 1.2), fin: 0.03, spin: 1, wait: 0.05 + i * 0.06, g,
          });
        }
        lobes(out, 2, 1.8, 0.6, [x, z, 0.1, 1.2, 0, 6]);
        const stem = smoke.list.length;
        // A stem of smoke drawn up after the rising ball.
        for (let i = 0, n = count(7 * s); i < n; i++) {
          const a = Math.random() * TAU, ox = Math.cos(a) * 0.7, oz = Math.sin(a) * 0.7;
          cloud(x + ox * 1.3 * s, g + 0.8 + 0.4 * s, z + oz * 1.3 * s, {
            vx: ox * 2, vy: rr(1, 4) * sp, vz: oz * 2, drag: 1.2, rise: 1.1,
            life: rr(3.5, 5.5), s0: 1.6 * s, s1: rr(3.6, 5) * s, grow: 3, a: 0.8, c0: CHAR, c1: FRAY, wide: 0.8,
            o: [ox, -0.5, oz], heat: 0.95, burn: rr(0.8, 1.3), fin: 0.15, wait: 0.05 + (i / n) * 1.1, g: g - 0.8,
          });
        }
        lobes(stem, 4, 1.8, 0.6, [x, z, 0.2, 1.2, 0, 5]);
        for (let i = 0, n = count(10); i < n; i++) {
          const a = (i / n) * TAU, v = rr(7, 12) * s;
          cloud(x + Math.cos(a) * 1.5, g + 0.5, z + Math.sin(a) * 1.5, {
            vx: Math.cos(a) * v, vy: 0.6, vz: Math.sin(a) * v, drag: 2.4, life: rr(2.5, 4), s0: 1.8 * s, s1: 6.5 * s, a: 0.26, c1: DUST, c0: C.dust2, g: g - 0.8, wisp: true, wide: 1.5,
          });
        }
        for (let i = 0; i < 2; i++) if (trails.length < 60) trails.push({ x, y, z, vx: rnd(9), vy: rr(8, 13), vz: rnd(9), g, life: 1.3, acc: 0, s: 0.6, fire: true });
        api.sparks(x, y + 0.5, z, 30 * s, 14);
        if (distTo(x, z) < 140) {
          for (let i = 0; i < 10 * s; i++) {
            bit({ x, y: y + 0.6, z, vx: rnd(9), vy: rr(6, 14), vz: rnd(9), s: rr(0.06, 0.2), flat: 0.25, life: rr(5, 9), ground: g }, 0.04, 0.035, 0.03);
          }
        }
        // Once the fire is out each blast leans its own way and its lobes part.
        const la = Math.random() * TAU, lx = Math.cos(la) * 1.2, lz = Math.sin(la) * 1.2;
        for (let i = first; i < smoke.list.length; i++) {
          const p = smoke.list[i];
          if (!p.drift) continue;
          p.lean = [lx + p.o[0] * 1.1, p.o[1] * 1.5 - 0.5 + rnd(0.7), lz + p.o[2] * 1.1];
          p.drift *= rr(0.6, 1.4);
        }
        strands(x, y + 1.5 * s, z, g - 0.8, 7 * s, 1.3 * sp, s, CHAR, FRAY, 0.5);
        if (settleOn()) settle.take(smoke.list, first, smoke.list.length, 'blast', x, g, z, s);
        blaze(x, y + 2.5, z, 220 * s, 0.7, 190 * (0.5 + 0.6 * Math.min(s, 2)), 1.8, 4 + 1.5 * s, 40 + 12 * Math.min(s, 2));
        if (craters.burnt && under && !K.on && !K.air && craters.burnt(x, z, s, ground, under)) Math.random(); // keeps the old mark's draw
        else scorch(x, z, 5 * s, 60);
        smog = Math.min(1, smog + 0.12 * s);
      }

      // ---------- ruts in the ground view ----------
      const ruts = { on: false, cells: new Map(), ids: 0, at: { k: 1, nx: 0, nz: 0 } };
      const cellOf = (x, z) => Math.floor(x / 2) * 4096 + Math.floor(z / 2);
      /**
       * Hand the pressing-out of ripples over from earlier passes to the one now laid, so
       * that no spot is undone twice. A sliding track also wears their ruts down.
       */
      function trodden(x, z, R, reach, wear) {
        let had = 0;
        const cx = Math.floor(x / 2), cz = Math.floor(z / 2), span = 1;
        for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) {
          const list = ruts.cells.get((cx + i) * 4096 + cz + j);
          if (!list) continue;
          for (const o of list) {
            if (R && o.id === R.id && R.on - o.on < 4) continue;
            const d = Math.hypot(o.x - x, o.z - z);
            if (o.disc) {
              // A patch keeps its hold; ruts crossing it add none.
              if (d < o.r) had = Math.max(had, clamp01((o.r - d) / (o.r * 0.4)) * Math.min(1, marks.shows(o.n) * 1.5));
              continue;
            }
            const r = reach + o.r * 0.5;
            if (d > r) continue;
            const near = clamp01((r - d) / (r * 0.5));
            let keep = 1, k = 2;
            if (o.keep > 0.05 && 1 - near < o.keep - 0.05) { keep = (1 - near) / o.keep; o.keep = 1 - near; }
            if (wear > 0 && 1 - wear * near < o.k - 0.03) k = o.k = 1 - wear * near;
            if (keep < 1 || k < 2) marks.wear(o.n, o.next, keep, k);
          }
        }
        return had;
      }
      function remember(o) {
        const key = cellOf(o.x, o.z);
        let list = ruts.cells.get(key);
        if (!list) {
          if (ruts.cells.size > (ruts.cap || 16000)) { ruts.cap = ruts.cells.size + 8000; for (const [k, l] of ruts.cells) if (!l.some((e) => marks.shows(e.n) > 0)) ruts.cells.delete(k); ruts.cap = Math.max(16000, ruts.cells.size + 8000); }
          ruts.cells.set(key, (list = []));
        }
        o.keep = 1; o.k = 1;
        list.push(o);
        if (list.length > 20) list.shift();
      }
      /** A round patch of churned sand where tracks twisted on the spot. */
      function scuff(x, z, r, now) {
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
          const list = ruts.cells.get(cellOf(x + i * 2, z + j * 2));
          if (list && list.some((o) => o.disc && now - o.t < 120 && Math.hypot(o.x - x, o.z - z) < (o.r + r) * 0.8)) return;
        }
        const S = marks.sandAt(x, z, ruts.at);
        trodden(x, z, null, Math.min(1.8, r * 0.9), 0.6);
        const end = (v) => ({ v, t: now, k: 1, scrub: 2, press: S.k, nx: S.nx, nz: S.nz, rx: 1, rz: 0,
          c: [-1, 1].map((u) => ({ x: x + u * r, z: z - v * r, y: ground(x + u * r, z - v * r), u })) });
        const n = marks.drape(end(-1), end(1), rr(0.15, 0.85));
        remember({ x, z, id: 0, on: 0, n, r: r * 0.95, press: S.k, disc: true, t: now });
      }
      /** Place both edges of a cross-section, never letting the inside of a bend fold back. */
      function edges(E, A, half, radius, bend, mx, mz) {
        const W = half * RUT * (1 + 0.7 * E.scrub);
        E.c = [];
        for (let s = 0; s < 2; s++) {
          const sg = s ? 1 : -1;
          let r = W;
          if (bend * sg > 0) r = Math.min(r, Math.max(half * 0.6, radius * 0.9));
          if (A) r = Math.min(r, A.c[s].r + 0.5 * Math.hypot(E.x - A.x, E.z - A.z) + 0.05);
          let x = E.x + E.rx * r * sg, z = E.z + E.rz * r * sg;
          if (A && bend) {
            const p = A.c[s];
            if ((x - p.x) * mx + (z - p.z) * mz < 0) {
              const back = ((p.x - E.x) * E.rx + (p.z - E.z) * E.rz) * sg;
              if (back > 0 && back < W * 1.3) { x = p.x; z = p.z; r = back; }
            }
          }
          E.c.push({ x, z, y: ground(x, z), r, u: (sg * r) / W });
        }
        return E;
      }
      /**
       * Ruts for the ground view. They follow the arc each track swept, also when the hull
       * turns on the spot, and widen into churned sand where the tracks slide round.
       */
      function layRuts(a, b, gauge, width, run) {
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const a0 = Math.atan2(a.d.z, a.d.x);
        const turn = Math.atan2(a.d.x * b.d.z - a.d.z * b.d.x, a.d.x * b.d.x + a.d.z * b.d.z);
        const n = Math.max(1, Math.min(24, Math.ceil(Math.max(len / 0.8, Math.abs(turn) / 0.07))));
        const half = Math.max(0.15, width / 2), tile = RUT_TILE * Math.max(0.24, Math.min(0.5, half));
        const now = marks.U.time.value;
        // Bow the chord out into an arc.
        const bow = (len * Math.tan(Math.max(-1, Math.min(1, turn)) / 4)) / 2;
        const cx = (b.x - a.x) / (len || 1), cz = (b.z - a.z) / (len || 1);
        const pose = (k, s) => {
          const h = a0 + turn * k, dx = Math.cos(h), dz = Math.sin(h), o = 4 * k * (1 - k) * bow;
          return { x: a.x + (b.x - a.x) * k + cz * o - dz * gauge * s, z: a.z + (b.z - a.z) * k - cx * o + dx * gauge * s, rx: -dz, rz: dx, h };
        };
        // Turning tighter than about ten meters drags the ends of the tracks sideways.
        const bendK = Math.abs(turn) / Math.max(len, 0.02);
        const want = clamp01((bendK - 0.08) / 0.3);
        // On the spot, the whole length of both tracks sweeps the ground round.
        if (bendK * gauge > 0.6 && Math.abs(turn) > 0.02) {
          run.spun = (run.spun || 0) + Math.abs(turn);
          if (run.spun > 0.5) { run.spun = 0; scuff(b.x, b.z, Math.min(2.2, gauge * 1.8), now); }
        } else run.spun = 0;
        const begin = (E, taper) => {
          Object.assign(E, { v: rr(0, 8), t: now, k: 0, scrub: want, press: 0 });
          const S = marks.sandAt(E.x, E.z, ruts.at);
          E.nx = S.nx; E.nz = S.nz;
          return { id: ++ruts.ids, end: edges(E, null, half, 0, 0, 0, 0), who: rr(0.15, 0.85), on: 0, taper, tail: [], scrub: want };
        };
        for (let j = 0; j < 2; j++) {
          const s = j ? 1 : -1;
          let R = run[j];
          if (!R || !R.end.c) R = run[j] = begin(pose(0, s), Math.max(1.2, width * 3));
          if (now - R.end.t > 3) R.end.t = now;
          for (let i = 1; i <= n; i++) {
            const A = R.end, B = pose(i / n, s);
            const ex = B.x - A.x, ez = B.z - A.z, step = Math.hypot(ex, ez);
            const dt = Math.atan2(Math.sin(B.h - A.h), Math.cos(B.h - A.h));
            const fwd = ex * B.rz - ez * B.rx, way = fwd < 0 ? -1 : 1;
            // Twisting on the spot: close this rut and open another.
            if ((Math.abs(dt) > 0.12 && step < Math.abs(dt) * half * 2.2)) {
              const one = [R, null];
              api.endTracks(one);
              if (Math.abs(dt) > 0.12) scuff(B.x, B.z, Math.min(1.8, half * 5), now);
              R = run[j] = begin(B, Math.max(0.8, width * 2));
              continue;
            }
            // A track that hardly moves lays nothing until it has.
            if (step < 0.3) continue;
            R.on += step;
            R.scrub += (want - R.scrub) * Math.min(1, step / (want > R.scrub ? 0.6 : 1.5));
            B.scrub = R.scrub;
            B.v = A.v + fwd / tile;
            B.t = now;
            B.k = clamp01(R.on / R.taper);
            const S = marks.sandAt(B.x, B.z, ruts.at);
            B.nx = S.nx; B.nz = S.nz;
            const reach = half * (1.5 + 1.0 * B.scrub);
            const wear = B.scrub > 0.3 ? 0.5 * B.scrub : 0.2;
            B.press = S.k * (1 - trodden(B.x, B.z, R, reach, marks.deep ? marks.deep.cross(ruts.cells, B.x, B.z, R, reach, wear, marks.shows, B, half) : wear));
            if (marks.deep) marks.deep.end(R, A, B, half);
            // The inside of the bend lies to the right when turning right going forward.
            const bend = Math.abs(dt) > 0.01 ? Math.sign(dt) * way : 0;
            edges(B, A, half, bend ? step / Math.abs(dt) : 0, bend, ex / step, ez / step);
            const id = marks.drape(A, B, R.who);
            if (R.last) R.last.next = id;
            remember((R.last = { x: B.x, z: B.z, id: R.id, on: R.on, n: id, r: reach }));
            R.tail.push({ n: id, step });
            if (R.tail.length > 10) R.tail.shift();
            R.end = B;
          }
        }
      }

      const wiped = new WeakMap();
      /** Ruts wiped out no longer hold the ripples down for those laid later. */
      function forget(x, z, r) {
        const drop = (list, key) => {
          let w = 0;
          for (const o of list) if (Math.hypot(o.x - x, o.z - z) >= r) list[w++] = o;
          if (!w) ruts.cells.delete(key); else list.length = w;
        };
        const n = Math.ceil(r / 2);
        if ((2 * n + 1) ** 2 > ruts.cells.size) {
          for (const [key, list] of ruts.cells) if (list.length && Math.abs(list[0].x - x) < r + 4 && Math.abs(list[0].z - z) < r + 4) drop(list, key);
          return;
        }
        const cx = Math.floor(x / 2), cz = Math.floor(z / 2);
        for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
          const key = (cx + i) * 4096 + cz + j, list = ruts.cells.get(key);
          if (list) drop(list, key);
        }
      }

      const api = {
        group,

        resize(h, fov) {
          glow.U.scale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
        },

        /** Enlarge effects so they read from the command camera. */
        setOverhead(on) {
          if (tankCook && on) tankCook.restore(); if (on && D.FPArmorBurst) D.FPArmorBurst.leave();
          K.on = !!on;
          K.smoke = on ? 1.45 : 1;
          K.spark = on ? 5.5 : 1;
          K.light = on ? 3 : 1;
          marks.U.overhead.value = on ? 1 : 0;
          smoke.U.pull.value = on ? 0.5 : 0;
          for (const o of lights) if (o.glow > 0) (unlit(o), (o.l.intensity = o.peak * (o.life / o.max)));
          for (const o of lights) o.l.distance = on ? 80 : 45;
        },

        /**
         * Dress this frame's effects for a look from overhead without advancing them.
         * `decals` is false when ground marks were laid on another terrain.
         * Returns the function that puts them back.
         */
        overheadLook(eye, fog, lift, decals, h, fov) {
          const U = smoke.U;
          const was = { K: Object.assign({}, K), over: marks.U.overhead.value, sunK: marks.U.sunK.value, pull: U.pull.value, fog: U.fogDen.value, scale: glow.U.scale.value, dir: U.sunDir.value.clone(), sun: U.sunCol.value.clone(), amb: U.ambCol.value.clone() };
          const flat = [];
          if (!decals) for (const o of group.children) if (o.visible && o.material.polygonOffset) (o.visible = false), flat.push(o);
          if (tankCook) tankCook.inset(true);
          // The inset sees the plain flash.
          const lit = [];
          for (const o of lights) if (o.glow > 0) {
            lit.push([o, o.l.color.clone()]);
            o.l.position.y = o.y; o.l.intensity = o.peak * (o.life / o.max); o.l.color.setHex(0xffa050);
          }
          K.on = true; K.air = null; K.smoke = 1.45;
          marks.U.overhead.value = 1;
          if (marks.deep) marks.deep.mask.hold(true);
          U.pull.value = 0.5;
          U.fogDen.value = marks.U.fogDen.value = fog;
          U.lift.value = lift;
          api.resize(h, fov);
          const spark = was.K.air ? [3, 1.5] : [5.5, 2.2];
          glow.scale(spark[0], spark[1]);
          const lent = rounds ? glow.lend(gunfire ? (emit) => { rounds.legacy(emit); glow.kept(was.K.air && airGuns ? D.FPAirGuns.kept(emit, was.K.air) : emit); if (was.K.air && airRounds) airRounds.legacy(D.FPAirGuns.kept(emit, was.K.air)); } : rounds.legacy, spark[0], spark[1]) : 0;
          if (rounds) rounds.mesh.visible = false;
          if (gunfire) gunfire.mesh.visible = false;
          if (arms) arms.mesh.visible = false;
          if (airGuns) airGuns.mesh.visible = false;
          if (airRounds) airRounds.mesh.visible = false;
          if (airWall) airWall.inset(true); if (airSlug) airSlug.inset(true);
          if (airCook) airCook.inset(true);
          group.position.y = lift;
          return {
            ready() { smoke.update(0, eye.position); },
            done() {
              Object.assign(K, was.K);
              for (const [o, col] of lit) { o.l.position.y = o.up; o.l.intensity = o.now; o.l.color.copy(col); }
              if (rounds) { glow.trim(lent); rounds.mesh.visible = true; }
              if (gunfire) gunfire.mesh.visible = true;
              if (arms) arms.mesh.visible = true;
              if (airGuns) airGuns.mesh.visible = true;
              if (airRounds) airRounds.mesh.visible = true;
              if (airCook) airCook.inset(false);
              if (tankCook) tankCook.inset(false);
              if (airWall) airWall.inset(false); if (airSlug) airSlug.inset(false);
              glow.scale(1 / spark[0], 1 / spark[1]);
              glow.U.scale.value = was.scale;
              marks.U.overhead.value = was.over; marks.U.sunK.value = was.sunK;
              if (marks.deep) marks.deep.mask.hold(false);
              U.pull.value = was.pull;
              U.fogDen.value = marks.U.fogDen.value = was.fog;
              U.lift.value = 0;
              U.sunDir.value.copy(was.dir); marks.U.sunDir.value.copy(was.dir);
              U.sunCol.value.copy(was.sun); U.ambCol.value.copy(was.amb);
              group.position.y = 0;
              for (const o of flat) o.visible = true;
              smoke.update(0, cam);
            },
          };
        },

        /** Effects seen from the ornithopter grow gently with distance. */
        setAir(on) {
          if (tankCook && on) tankCook.restore(); if (on && D.FPArmorBurst) D.FPArmorBurst.leave();
          if (!on && airEngine) { try { airEngine.restore(); } catch (e) { /* landing goes on */ } airEngine = null; }
          K.air = on ? cam : null;
          if (on && AIR) D.FPBlastFire.load(THREE);
          if (airWall && !on) airWall.restore();
          if (airCook && !on) airCook.restore();
          if (airRounds && !on) airRounds.clear();
          if (airBurst) { if (on) WAKE.load(THREE); else airBurst.clear(); }
          if (gunSmoke) { if (on) WAKE.load(THREE); else gunSmoke.clear(); }
          if (!on && airGuns && D.AirSparks) try { D.AirSparks.land(airGuns.mesh); } catch (e) { /* landing goes on */ }
          if (airGuns && on) D.FPGunfire.load(THREE);
          else if (airGuns && (airGuns.used || smoke.gun)) {
            // Landing hands back the plain effects.
            airGuns.used = false; airGuns.clear(); smoke.gun = glow.hide = false;
            let n = 0;
            for (const q of smoke.list) if (q.lane !== 2) (q.lane = 0), (smoke.list[n++] = q);
            smoke.list.length = n; smoke.extra = 0;
            for (const t of trails) t.lane = 0;
          }
          K.light = on ? 1.5 : 1;
          marks.U.overhead.value = on ? 2 : 0;
          smoke.U.pull.value = on ? 0.15 : 0;
          for (const o of lights) if (o.glow > 0) (unlit(o), (o.l.intensity = o.peak * (o.life / o.max)));
          for (const o of lights) o.l.distance = on ? 60 : 45;
        },

        /** Where to look from and what lies below. */
        setView(camera, heightAt, surface) {
          cam = camera.position;
          ground = heightAt;
          under = surface || null;
          if (under) craters.prepare();
          smoke.near = !!under;
          engineEye = under ? camera : null;
          if (under && D.FPBlastFire) D.FPBlastFire.load(THREE);
          if (under && gunfire) D.FPGunfire.load(THREE);
          if (under && plume) PLUME.load(THREE);
          if (under && trail) { TRAIL.load(THREE); eye = camera; }
          ruts.on = marks.close(!!under);
        },

        /** Sun (unit vector toward it) and its strength for lighting smoke. */
        setLight(dir, sun, power, sky) {
          const U = smoke.U;
          U.sunDir.value.copy(dir);
          marks.U.sunDir.value.copy(dir);
          const k = Math.min(1, power / 3.4);
          marks.U.sunK.value = k;
          const direct = 0.12 + 0.5 * k;
          U.sunCol.value.set(sun[0] * direct * 1.1, sun[1] * direct * 1.1, sun[2] * direct * 1.1);
          const amb = 0.82 - 0.3 * k;
          U.ambCol.value.set(sky[0] * amb * 1.15 + 0.08, sky[1] * amb * 1.12 + 0.07, sky[2] * amb * 1.08 + 0.07);
        },

        /** How thick the air has grown with battle smoke, 0 to 1. */
        get smog() {
          return smog;
        },

        dust(x, y, z, strength) {
          cloud(x + rnd(1), y + 0.7, z + rnd(1), {
            vx: rnd(0.8), vy: rr(0.4, 1.2), vz: rnd(0.8),
            drag: 1.0, life: rr(2.2, 3.6), s0: 1.4, s1: 4.5 + strength * 3, a: 0.22 * strength, c1: C.dust2, g: y - 0.3,
          });
        },

        /**
         * Dust rolling off both tracks of a moving tank. (dx, dz) is its direction of
         * travel; (x, z) the hull centre.
         */
        wake(x, y, z, dx, dz, len, half, speed, k, under) {
          if (trail && !lane && trailOn()) { oldDust(() => plain.wake(x, y, z, dx, dz, len, half, speed, k, under)); return; }
          if (airDust && !lane && api.airDust()) { const n0 = smoke.list.length; forInset(() => plain.wake(x, y, z, dx, dz, len, half, speed, k, under)); for (let i = n0; i < smoke.list.length; i++) smoke.list[i].woke = true; return; }
          if (Math.random() > budget()) return;
          const side = Math.random() < 0.5 ? -1 : 1;
          const rx = -dz, rz = dx; // right of travel
          const back = len * rr(0.15, 0.5);
          const px = x - dx * back + rx * side * half, pz = z - dz * back + rz * side * half;
          const g = groundAt(px, pz, y);
          const carry = Math.min(4, speed * 0.35);
          cloud(px, g + 0.6, pz, {
            vx: dx * carry + rx * side * rr(0.5, 1.5) + rnd(0.5), vy: rr(0.5, 1.4), vz: dz * carry + rz * side * rr(0.5, 1.5) + rnd(0.5),
            drag: 0.9, rise: 0.15, life: rr(3.5, 6.5), s0: 1.4 + len * 0.15, s1: (4 + len * 0.7) * rr(0.8, 1.3), a: 0.3 * k + 0.05,
            c0: under ? groundCol(under).dust : DUST, c1: under ? groundCol(under).dust2 : C.dust2, fin: 0.25, spin: 0.35, g,
          });
          smog = Math.min(1, smog + 0.0008 * k);
        },

        /** Lay track marks between two hull poses { x, z, d }. `run` carries each rut on from call to call. */
        tracks(a, b, gauge, width, run) {
          if (!ground) return;
          if (ruts.on && !K.on && !K.air) return layRuts(a, b, gauge, width, run);
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          const n = Math.max(1, Math.ceil(len / (K.on ? 3 : 0.9)));
          const half = Math.max(0.15, width / 2), tile = RUT_TILE * Math.max(0.24, Math.min(0.5, half));
          const now = marks.U.time.value;
          const pose = (k, s) => {
            let dx = a.d.x + (b.d.x - a.d.x) * k, dz = a.d.z + (b.d.z - a.d.z) * k;
            const l = Math.hypot(dx, dz) || 1;
            dx /= l;
            dz /= l;
            return { x: a.x + (b.x - a.x) * k - dz * gauge * s, z: a.z + (b.z - a.z) * k + dx * gauge * s, rx: -dz, rz: dx };
          };
          [-1, 1].forEach((s, j) => {
            let R = run[j];
            if (!R) R = run[j] = { end: Object.assign(pose(0, s), { v: rr(0, 8), t: now, k: 0 }), who: rr(0.15, 0.85), on: 0, taper: Math.max(K.on ? 4 : 1.2, width * 3), tail: [] };
            // After a halt the ages either side of the joint should not smear.
            if (now - R.end.t > 3) R.end.t = now;
            for (let i = 1; i <= n; i++) {
              const A = R.end, B = pose(i / n, s);
              const ex = B.x - A.x, ez = B.z - A.z, step = Math.hypot(ex, ez);
              R.on += step;
              B.v = A.v + (ex * B.rz - ez * B.rx) / tile;
              B.t = now;
              B.k = clamp01(R.on / R.taper);
              R.tail.push({ n: marks.add(A, B, half, ground, R.who), step });
              if (R.tail.length > 6) R.tail.shift();
              R.end = B;
            }
          });
        },

        /** Finish a pair of ruts where the sand runs out, thinning them away. */
        endTracks(run) {
          for (let j = 0; j < 2; j++) {
            const R = run[j];
            if (!R) continue;
            let back = 0;
            for (let i = R.tail.length - 1; i >= 0 && back < R.taper; i--) {
              marks.ease(R.tail[i].n, 1, back / R.taper);
              back += R.tail[i].step;
              marks.ease(R.tail[i].n, 0, back / R.taper);
            }
            run[j] = null;
          }
        },

        /** Thick black smoke pouring from a crippled tank. */
        billow(x, y, z) {
          const g = groundAt(x, z, y - 2.5);
          if (Math.random() < budget() + 0.15) {
            cloud(x + rnd(0.5), y + 0.4, z + rnd(0.5), {
              vx: rnd(1.3), vy: rr(3.5, 5), vz: rnd(1.3), drag: 0.3, rise: 1.5,
              life: rr(7, 10), s0: rr(1.8, 2.6), s1: rr(13, 19), a: 0.8,
              c0: SOOT, c1: PITCH, heat: 0.5, burn: 0.5, spin: 0.35, fin: 0.2, g,
            });
          }
          if (distTo(x, z) < 120) {
            cloud(x + rnd(0.6), y, z + rnd(0.6), { vy: rr(2, 3), life: rr(0.4, 0.7), s0: rr(0.9, 1.5), s1: 0.8, a: 0.7, c0: SOOT, heat: rr(1.0, 1.4), burn: 0.7, tall: 1.4, fin: 0.08, spin: 1.5, g });
          }
          smog = Math.min(1, smog + 0.001);
        },

        /** Keep a damaged tank's plume going in js/fp/plume.js. */
        plume(W, v, k) { return plumeOn() && plume.feed(W, v, k); },
        stacks(game, views, dt) { return !!stacks && !D.FPStacks.off && plumeOn() && stacks.sync(game, views, dt, cam); },
        spiceDust(game, views, dt, me) { return !!spiceDust && !SPICE.off && trailOn() && spiceDust.sync(game, views, dt, cam, me); },
        /** Keep a moving tank's dust trail going in js/fp/dusttrail.js. */
        dustTrail(v, x, y, z, dx, dz, speed, speed01, isMe) { return trailOn() && trail.feed(v, x, y, z, dx, dz, speed, speed01, isMe); },
        /** js/fp/airdust.js: dust trails seen from the ornithopter, drawn among the smoke. */
        airDust(host) {
          if (host === undefined) return !!airDust && airGunOn() && airDust.on();
          if (!WAKE || !plume || !airGuns) return false;
          airDust = host;
          if (host) { host.wind = windV; host.budget = budget; }
          return true;
        },
        /** js/fp/airbase.js: chimney smoke and harvester dust seen from the ornithopter. */
        airBase(host) {
          if (host === undefined) return !!airBase && airGunOn() && airBase.on();
          if (!STACK || !WAKE || !plume || !airGuns) return false;
          airBase = host;
          smoke.oldVent = false;
          if (host) host.redraw = (list) => { if (airBase !== host || !K.air || K.on || !api.airBase()) return; let n = 0; for (const f of smoke.flames) if (!(f.aloft && f.stack && !f.airExhaust)) smoke.flames[n++] = f; smoke.flames.length = n; for (const f of list) if (f.stack) smoke.flames.push(f); smoke.update(0, cam); };
          if (host) { host.wind = windV; host.budget = budget; host.sun = smoke.U.sunCol.value; }
          else { let n = 0; for (const f of smoke.flames) if (!f.stack && !f.dust && !f.airGather) smoke.flames[n++] = f; smoke.flames.length = n; }
          return true;
        },
        /** js/fp/airhurt.js: plumes seen from the ornithopter, drawn among the smoke. */
        airPlume(host) {
          if (host === undefined) return !!plume && airGunOn() && !!PLUME.tex;
          if (!plume || !airGuns) return false;
          airPlume = host;
          if (host) { PLUME.load(THREE); host.wind = windV; host.budget = budget; }
          return true;
        },
        /** Smoke from a damaged tank still in action: k 0 a thin grey wisp, 1 a thick black plume. (ox, oz) pushes it off a flank. */
        fume(x, y, z, k, ox, oz) {
          if (!lane && plumeOn()) { forInset(() => plain.fume(x, y, z, k, ox, oz)); return; }
          if (Math.random() > budget() * 1.2 + 0.1) return;
          const g = groundAt(x, z, y - 2.5), flank = ox || oz ? 0.55 : 1;
          const c = 0.16 - 0.125 * k, e = 0.3 - 0.16 * k;
          cloud(x + rnd(0.15 + 0.25 * k), y + 0.1, z + rnd(0.15 + 0.25 * k), {
            vx: rnd(0.5 + 0.6 * k) + (ox || 0) * 0.8 + Math.sin(clock * 0.7) * 0.4, vy: rr(1.8, 2.8) * (0.8 + k * 0.7), vz: rnd(0.5 + 0.6 * k) + (oz || 0) * 0.8, drag: 0.35, rise: 0.5 + 0.9 * k,
            life: (rr(2.6, 3.4) + k * 2.6) * (flank < 1 ? 0.6 : 1), s0: (0.6 + k * 0.8) * flank, s1: (3.4 + k * k * 8.5) * rr(0.85, 1.2) * flank, a: (0.38 + 0.2 * k) * (flank < 1 ? 0.8 : 1),
            c0: [c, c * 0.95, c * 0.9], c1: [e, e * 0.97, e * 0.94], heat: k > 0.7 ? 0.35 : 0, burn: 0.6, spin: 0.3, fin: 0.3, g,
          });
          if (k > 0.75 && flank === 1 && distTo(x, z) < 140 && Math.random() < 0.6) {
            cloud(x + rnd(0.35), y - 0.35, z + rnd(0.35), { vx: rnd(0.3), vy: rr(1.5, 2.5), vz: rnd(0.3), drag: 0.5, life: rr(0.35, 0.6), s0: rr(0.6, 1.0), s1: 0.5, a: 0.7, c0: SOOT, heat: rr(1.0, 1.4), burn: 0.9, tall: 1.4, fin: 0.08, spin: 1.5, g });
          }
          smog = Math.min(1, smog + 0.0004 * k);
        },

        engine(v, mps, sign, s01, isMe, dt, chasing, zoom) { return !!engine && engine.feed(v, mps, sign, s01, isMe, dt, chasing, zoom); },
        /** js/fp/airexhaust.js: engine exhaust seen from the ornithopter. */
        airEngine(host) {
          if (host === undefined) return STACK && plume && airGuns ? { wind: windV, budget, out: smoke.flames, puffs: smoke.list, fume: FUME, sun: smoke.U.sunCol.value, shown: () => airGunOn() && !!smoke.U.wisps.value, redraw: () => smoke.update(0, cam) } : null;
          airEngine = host;
        },
        /** Sooty fumes from an early petrol engine. */
        exhaust(x, y, z, vx, vz, k) {
          const p = cloud(x, y, z, {
            vx: vx * 0.5 + rnd(0.3), vy: rr(1, 1.8), vz: vz * 0.5 + rnd(0.3), drag: 1.2, rise: 0.5,
            life: rr(1.4, 2.6), s0: 0.25, s1: rr(1.6, 2.6) * (0.7 + k * 0.6), a: 0.12 + 0.25 * k * Math.random(), c0: FUME, c1: FUME2, fin: 0.1, g: y - 3,
          });
          if (engine && !lane && closeUp()) engine.keep(p);
          if (airEngine && !lane) airEngine.keep(p);
        },

        /** The same, seen in flight alone. */
        airExhaust(x, y, z, vx, vz, k) {
          if (smoke.list.length > 2300) return;
          cloud(x, y, z, {
            vx: vx * 0.3 + rnd(0.3), vy: rr(1.2, 2), vz: vz * 0.3 + rnd(0.3), drag: 1.2, rise: 0.5,
            life: rr(1.2, 2.2), s0: 0.6, s1: rr(2, 3) * (0.7 + k * 0.6), a: 0.25 + 0.2 * k, c0: FUME, c1: FUME2, fin: 0.1, g: y - 3, lane: 2,
          });
        },

        /** Thin works smoke from a chimney. */
        vent(x, y, z, k) {
          if (airBase && !lane && api.airBase()) { const n0 = smoke.list.length; forInset(() => api.vent(x, y, z, k)); for (let i = n0; i < smoke.list.length; i++) smoke.list[i].vented = true; return; }
          if (Math.random() > budget()) return;
          cloud(x + rnd(0.4), y, z + rnd(0.4), { vx: rnd(0.5), vy: rr(2, 3), vz: rnd(0.5), drag: 0.4, rise: 0.6, life: rr(4, 6), s0: 1.5, s1: 7 * k, a: 0.2, c0: GREY, c1: GREY2, fin: 0.5, g: y - 8 });
        },
        /**
         * Quicksand wipes out for good the track marks, craters and scorch marks under
         * each patch { x, z, erase } of `list`. Marks laid after it has gone stay.
         */
        churn(list) {
          for (const P of list) {
            const r = P.erase != null ? P.erase : P.r * 1.8 * Math.min(1, (P.churn || 0) * 1.5);
            if (!(r > 1)) continue;
            let W = wiped.get(P);
            const now = marks.U.time.value, laid = marks.laid;
            if (!W || laid < W.laid) wiped.set(P, (W = { x: 1e9, z: 0, r: 0, laid: 0, at: -1 }));
            // Look over every mark only once the patch has moved on or grown; otherwise just the new ones.
            const all = Math.hypot(P.x - W.x, P.z - W.z) > 1.5 || Math.abs(r - W.r) > 1 || now - W.at > 1;
            if (all) {
              marks.erase(P.x, P.z, r, 0);
              craters.erase(P.x, P.z, r);
              for (const m of scorches) if (Math.hypot(m.userData.x - P.x, m.userData.z - P.z) < r * 0.9) m.userData.gone = true;
              if (ruts.cells.size) forget(P.x, P.z, r * 0.8);
              W.x = P.x; W.z = P.z; W.r = r; W.at = now;
            } else if (laid > W.laid) marks.erase(P.x, P.z, r, W.laid);
            W.laid = laid;
          }
        },
        /** Low dust carried along (vx, vz) over running quicksand. `size` scales the puff. */
        swirl(x, y, z, vx, vz, s, size) {
          if (Math.random() > budget() + 0.3) return;
          const k = size || 1, f = rr(0.7, 1.2);
          cloud(x + rnd(1), y + 0.8 * k, z + rnd(1), {
            vx: vx * f, vy: rr(0.6, 2.4) * (0.5 + s), vz: vz * f, drag: 1.1, life: rr(1.4, 2.4), s0: 2.2 * k, s1: rr(5, 7.5) * k * (0.7 + s * 0.5),
            a: 0.14 + 0.24 * s, c0: DUST, c1: C.dust2, g: y - 1.5, fin: 0.3, blow: 0.15, spin: 0.6,
          });
        },
        /** Grains skipping and sliding over running quicksand. */
        sift(x, y, z, vx, vz, s) {
          if (Math.random() > budget() + 0.3) return;
          const G = groundCol('sand'), up = rr(1.5, 3.5);
          cloud(x + rnd(1.5), y + 0.3, z + rnd(1.5), {
            vx: vx * rr(0.7, 1.2), vy: up, vz: vz * rr(0.7, 1.2), drag: 0.5, grav: 7, life: (up / 7) * 2 + 0.25,
            s0: 0.5, s1: rr(1.3, 2.2), a: 0.8 * s, c0: G.grain, c1: G.dust, spray: 0.09, fin: 0.06, g: y - 1,
          });
        },

        /** Sand heaved up around a worm seen from overhead. `spray` adds thrown clods. */
        heave(x, y, z, ox, oz, s, spray) {
          if (Math.random() < budget() + 0.3) {
            const sp = rr(6, 13) * (0.4 + s * 0.8);
            cloud(x, y + 1.5, z, { vx: ox * sp, vy: rr(1, 5) * s, vz: oz * sp, drag: 1.6, life: rr(1.6, 3), s0: 3, s1: rr(7, 10) * (0.6 + s * 0.6), a: 0.22 + 0.25 * s, c0: DUST, c1: C.dust2, g: y - 2, fin: 0.15 });
          }
          if (!spray) return;
          const sp = rr(5, 12) * s + 2, up = rr(9, 18) * (0.5 + s * 0.5);
          cloud(x, y + 1, z, { vx: ox * sp, vy: up, vz: oz * sp, grav: 22, life: (2 * up) / 22, s0: 1.6, s1: 3.4 * (0.5 + s * 0.5), a: 0.65, c0: C.grain, c1: DUST, g: y - 3 });
          for (let i = 0; i < 3; i++) {
            const u2 = up * rr(0.8, 1.25);
            cloud(x, y + 1, z, { vx: ox * sp + rnd(4), vy: u2, vz: oz * sp + rnd(4), grav: 22, life: (2 * u2) / 22, s0: 0.75, s1: 0.6, a: 0.9, c0: C.clump, g: y - 3 });
          }
        },

        footstep(x, y, z) {
          cloud(x + rnd(0.3), y + 0.15, z + rnd(0.3), { vx: rnd(0.3), vy: 0.3, vz: rnd(0.3), drag: 1, life: 1.2, s0: 0.25, s1: 0.9, a: 0.22, g: y - 0.1 });
        },

        /**
         * Dust thrown up where a track leaves the ground. (bx, bz) points back along the
         * way the hull came, (ox, oz) away from its side; `speed` is the track's pace.
         */
        tread(x, y, z, bx, bz, ox, oz, speed, k, w, under) {
          if (trail && !lane && trailOn()) { oldDust(() => plain.tread(x, y, z, bx, bz, ox, oz, speed, k, w, under)); trail.kick(x, y, z, bx * 2 + ox * 0.6, bz * 2 + oz * 0.6, k, under, false); return; }
          if (Math.random() > budget() + 0.4) return;
          const G = groundCol(under);
          const s = Math.min(1, 0.35 + k), size = 0.7 + w;
          const back = Math.min(4, 0.8 + speed * 0.3) * rr(0.6, 1.3), out = rr(0.2, 1.1);
          // A rolling puff that lifts off the end of the track and is left behind.
          cloud(x, y + 0.3, z, {
            vx: bx * back + ox * out, vy: rr(1.2, 2.8) * (0.5 + s * 0.7), vz: bz * back + oz * out,
            drag: 1.8, rise: 0.25, life: rr(1.2, 2.4), s0: rr(0.5, 0.8) * size, s1: rr(2.4, 3.8) * size * (0.7 + s * 0.4),
            a: 0.2 + 0.3 * Math.min(1, k * 1.3), c0: G.bright, c1: G.dust2, fin: 0.12, spin: 0.9, g: y - 0.4,
          });
          if (under && under !== 'sand' && under !== 'spice') return;
          if (k < 0.45) return;
          // Heavier sand flung off the links falls back sooner.
          const fling = Math.min(5, 1.5 + speed * 0.35) * rr(0.7, 1.3);
          cloud(x, y + 0.2, z, {
            vx: bx * fling + ox * rr(-0.3, 0.8), vy: rr(2.5, 4.5) * (0.5 + s * 0.6), vz: bz * fling + oz * rr(-0.3, 0.8),
            drag: 0.9, grav: 6, life: rr(0.6, 1.0), s0: 0.4 * size, s1: rr(1.1, 1.7) * size, a: 0.45 * s, c0: G.grain, c1: G.dust, fin: 0.06, g: y - 0.4,
          });
          spray(x, y, z, bx * fling + ox * 0.4, bz * fling + oz * 0.4, 2, 4.5, 0.8, G);
        },

        /** An occasional heavier spray of sand, or of spice, from behind a track. */
        sandKick(x, y, z, vx, vz, k, under) {
          if (trail && !lane && trailOn()) { oldDust(() => plain.sandKick(x, y, z, vx, vz, k, under)); trail.kick(x, y, z, vx, vz, k, under, true); return; }
          const G = groundCol(under);
          const n = 3 + Math.floor(Math.random() * 2 * k + 1);
          for (let i = 0; i < n; i++) {
            cloud(x + rnd(0.25), y + 0.3, z + rnd(0.25), {
              vx: vx + rnd(1), vy: 3 + Math.random() * 3 * k, vz: vz + rnd(1),
              drag: 1.0, grav: 5, life: 0.9 + Math.random() * 0.6, s0: 0.6, s1: 2.2 + k, a: 0.4, c0: G.bright, c1: G.dust, fin: 0.08, g: y - 0.3,
            });
          }
          spray(x, y, z, vx, vz, 6, 4 + 2.5 * k, 1, G);
        },

        /** Crumbs of packed earth shaken off a track, with a little brown dust. */
        dirt(x, y, z, vx, vz, k) {
          if (trail && !lane && trailOn()) { oldDust(() => plain.dirt(x, y, z, vx, vz, k)); trail.kick(x, y, z, vx, vz, k * 0.6, 'soil', true); return; }
          const G = GC.soil;
          cloud(x, y + 0.35, z, { vx, vy: 2.2, vz, drag: 1.2, life: 1.3, s0: 0.5, s1: 1.8 + k * 0.6, a: 0.35, c0: G.bright, c1: G.dust2, g: y - 0.2 });
          spray(x, y, z, vx, vz, 2, 3.5, 0.8, G);
          for (let i = 0, n = 2 + Math.floor(Math.random() * 3 * k + 1); i < n; i++) {
            const l = rr(0.8, 1.15);
            bit({
              x: x + rnd(0.25), y: y + 0.25, z: z + rnd(0.25),
              vx: vx * 0.8 + rnd(1), vy: 2.2 + Math.random() * 2.5 * k, vz: vz * 0.8 + rnd(1),
              s: rr(0.014, 0.03), life: 0.9, ground: y, soft: true,
            }, 0.24 * l, 0.13 * l, 0.05 * l);
          }
        },

        /**
         * Pebbles thrown from a track. Some arc back onto the hull and bounce off it;
         * onHit is called when one strikes the vehicle.
         */
        pebbles(x, y, z, vx, vz, k, hull, onHit) {
          const n = 3 + Math.floor(Math.random() * 5 * k + 1);
          for (let i = 0; i < n; i++) {
            const l = rr(0.7, 1.3);
            const b = bit({
              x: x + rnd(0.3), y: y + 0.3, z: z + rnd(0.3),
              vx: vx + rnd(1.5), vy: 3 + Math.random() * 4 * k, vz: vz + rnd(1.5),
              s: 0.018 + Math.random() * 0.022, life: 1.2, ground: y,
            }, 0.3 * l, 0.19 * l, 0.1 * l);
            if (hull && i < 2 && Math.random() < (i ? 0.12 : 0.5)) {
              // Flicked up off the track against the end of the hull.
              const t = rr(0.12, 0.25);
              const tx = hull.x + rnd(0.4) + hull.vx * t, tz = hull.z + rnd(0.4) + hull.vz * t, ty = hull.y + rr(0.7, 1.3);
              b.vx = (tx - b.x) / t;
              b.vz = (tz - b.z) / t;
              b.vy = (ty - b.y) / t + 0.5 * 14 * t;
              b.hitAt = t;
              b.onHit = onHit;
            }
          }
          const p = cloud(x, y + 0.4, z, { vx, vy: 2.5, vz, drag: 1, life: 0.8, s0: 0.5, s1: 1.6, a: 0.25, c0: GC.pebbles.dust, g: y - 0.2 });
          if (trail && !lane && trailOn()) { p.lane = 1; p.woke = true; }
        },

        sparks(x, y, z, n, sp) {
          for (let i = 0; i < n; i++) spark(x, y, z, { vx: rnd(sp), vy: rr(0.2, 1.1) * sp, vz: rnd(sp), grav: 12, drag: 0.8, life: rr(0.3, 1.1), s0: rr(0.06, 0.14), s1: 0.04 });
        },

        muzzle(p, dir, kind, small) {
          if (kind === 'shell' && !lane && gunOn()) {
            forInset(() => plain.muzzle(p, dir, kind, small));
            gunfire.muzzle(p, dir, cam);
            return;
          }
          if (kind === 'shell' && !lane && airGunOn()) {
            forInset(() => plain.muzzle(p, dir, kind, small));
            airGuns.used = true; airGuns.muzzle(p, dir, cam);
            return;
          }
          if (kind === 'bullet' && !lane && armsOn()) {
            forInset(() => plain.muzzle(p, dir, kind, small));
            if (small && D.FPTrigger && D.FPTrigger.flash(p, dir, kind)) return;
            arms.muzzle(p, dir, small, cam);
            return;
          }
          if (kind === 'rocket' && small && !lane && armsOn() && D.FPTrigger && D.FPTrigger.flash(p, dir, kind)) {
            forInset(() => plain.muzzle(p, dir, kind, small));
            return;
          }
          if ((kind === 'bullet' || kind === 'rocket') && !lane && airRoundOn()) {
            forInset(() => plain.muzzle(p, dir, kind, small));
            airGuns.used = true; airRounds.muzzle(p, dir, kind, small, cam);
            return;
          }
          const big = kind === 'shell';
          const g = groundAt(p.x, p.z, p.y - 2);
          if (!big) {
            const k = kind === 'rocket' ? 2 : small ? 0.7 : 1;
            spark(p.x + dir.x * 0.2, p.y, p.z + dir.z * 0.2, { vx: dir.x * 10, vy: dir.y * 10, vz: dir.z * 10, life: 0.07, s0: 0.28 * k, s1: 0.12 * k, st: 0.06, c0: HOT, c1: FIRE, drag: 2 });
            if (Math.random() < budget()) cloud(p.x, p.y, p.z, { vx: dir.x * 2.5, vy: 0.4, vz: dir.z * 2.5, drag: 2.5, life: rr(0.8, 1.4), s0: 0.15, s1: 1.1 * k, a: 0.16 * Math.min(1.5, k), c0: CORDITE, g });
            return;
          }
          // Smaller and dimmer when seen from right behind the gun.
          const own = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) < 6 ? 0.4 : 1;
          // A tongue of flame in front of the barrel, over in a few frames.
          for (let i = 0; i < 7; i++) {
            const f = i / 7, sp = 8 + f * 26;
            spark(p.x + dir.x * f * 1.8, p.y + dir.y * f * 1.8, p.z + dir.z * f * 1.8, {
              vx: dir.x * sp + rnd(4), vy: dir.y * sp + rnd(4), vz: dir.z * sp + rnd(4), drag: 8, life: rr(0.07, 0.13), s0: (1.3 - f * 0.5) * own, s1: 0.5 * own, a: 0.9 * (0.4 + own * 0.6), st: 0.05, c0: i < 3 ? HOT : FIRE,
            });
          }
          spark(p.x + dir.x, p.y, p.z + dir.z, { life: 0.09, s0: 4 * own, s1: 2.5 * own, a: 0.5, st: 0 });
          for (let i = 0; i < 5; i++) {
            const f = own < 1 ? 0.8 + i * 0.5 : i * 0.45;
            cloud(p.x + dir.x * f, p.y + dir.y * f, p.z + dir.z * f, {
              vx: dir.x * 12 + rnd(6 * own), vy: rnd(6 * own), vz: dir.z * 12 + rnd(6 * own), drag: 8, life: 0.1, s0: (1.4 - i * 0.12) * own, s1: 1.7 * own, a: 0.9 * (0.5 + own * 0.5), c0: GREY, heat: 2.4 - i * 0.15, burn: 0.2, fin: 0.01, g,
            });
          }
          for (let i = 0, n = count(10); i < n; i++) {
            const sp = rr(2, 22);
            cloud(p.x + dir.x * 0.3, p.y, p.z + dir.z * 0.3, {
              vx: dir.x * sp + rnd(1.8), vy: rr(0, 1.5), vz: dir.z * sp + rnd(1.8), drag: 3.2, rise: 1.2,
              life: rr(2.2, 4), s0: 0.6, s1: rr(3.5, 5.5), a: 0.14 + 0.08 * own, c0: GREY2, c1: CORDITE, fin: 0.05, heat: i < 3 ? 1.5 * own : 0, burn: 0.14, g,
            });
          }
          // The blast lifts dust off the ground under the muzzle.
          const h = K.on ? 2 : p.y - g;
          if (h < 4) {
            const k = 1 - Math.max(0, h - 1) / 4;
            for (let i = 0, n = count(7); i < n; i++) {
              const f = rr(0.5, 5), side = rnd(5);
              const x = p.x + dir.x * f - dir.z * side * 0.3, z = p.z + dir.z * f + dir.x * side * 0.3;
              const gg = groundAt(x, z, g);
              cloud(x, gg + 0.5, z, { vx: dir.x * rr(2, 8) - dir.z * side, vy: rr(0.8, 2), vz: dir.z * rr(2, 8) + dir.x * side, drag: 2.2, life: rr(1.8, 3.2), s0: 1, s1: rr(3, 5), a: 0.3 * k, g: gg });
            }
          }
          flash(p.x + dir.x * 2, p.y + 0.3, p.z + dir.z * 2, 60 * own, 0.12);
        },

        /** A round in flight. Most small-arms rounds are invisible; now and then one is a tracer. */
        tracer(a, b, kind, hit, on) {
          const dist = a.distanceTo(b);
          if (dist < 0.5) return;
          const heavy = kind === 'rocket';
          const dur = Math.max(0.05, dist / ((heavy ? 220 : 320) * (K.on ? 0.7 : 1)));
          const n = heavy ? 1 : 3;
          const lit = heavy || Math.random() < (K.on ? 0.85 : K.air ? 0.65 : 0.45);
          const trig = D.FPTrigger && !lane && armsOn() ? D.FPTrigger.take(a, b, kind, hit, on) : null;
          if (trig) { trigTracer(trig, a, b, kind, hit, on, dur, n, heavy, lit); return; }
          for (let i = 0; i < n; i++) {
            const end = { x: b.x + (heavy ? 0 : rnd(0.7)), y: b.y + (heavy ? 0 : Math.abs(rnd(0.6)) - 0.3), z: b.z + (heavy ? 0 : rnd(0.7)) };
            const close = lit && i === 0 && closeUp();
            if (!close && lit && i === 0) tracers.push({ a: a.clone(), b: end, t: 0, dur, heavy });
            if (on) end.on = on;
            if (heavy && hit === 'armor' && airGunOn()) airGuns.round(end, a);
            if (kind === 'bullet' && armsOn()) arms.round(end, a, b, i, on);
            if (airRoundOn()) airRounds.round(end, a, b, kind, hit, i, dur, lit, cam);
            if (close) { const to = D.FPShotLine && gunOn() ? D.FPShotLine.tracerEnd(end, kind, hit, groundAt) : null; rounds.tracer(a, to || end, dur, heavy, to ? end : null); if (tankSlug) tankSlug.note(end, a, kind, hit, null, null, to); } else if (tankSlug && !lane) tankSlug.note(end, a, kind, hit);
            later.push({ t: dur + i * 0.08, f: () => api.impact(end, kind, false, hit) });
          }
        },

        /** hit: 'armor', 'ground' or 'soft'. */
        impact(p, kind, heavy, hit, on) {
          on = on || p.on;
          if (on && !lane && hit === 'armor' && (kind === 'shell' || kind === 'rocket') && gunOn()) {
            if (tankSlug && kind === 'rocket') tankSlug.hullLamp(() => forInset(() => plain.impact(p, kind, heavy, hit))); else forInset(() => plain.impact(p, kind, heavy, hit));
            gunfire.hit(on, kind === 'rocket' ? 0.5 : heavy ? 1.35 : 1, cam);
            return;
          }
          const struck = !lane && hit === 'armor' && (kind === 'shell' || kind === 'rocket') && airGunOn() ? (airRoundOn() && airRounds.strike(p, kind, heavy)) || airGuns.aim(p, kind, heavy) : null;
          if (struck) {
            forInset(() => plain.impact(p, kind, heavy, hit));
            airGuns.used = true; if (!(p.air && airRounds && airRounds.defer && airRounds.defer(p, struck, kind === 'rocket' ? 0.55 : heavy ? 1.25 : 1))) airGuns.hit(struck, kind === 'rocket' ? 0.55 : heavy ? 1.25 : 1, cam);
            return;
          }
          if (kind === 'bullet' && !lane && armsOn()) {
            forInset(() => plain.impact(p, kind, heavy, hit));
            arms.hit(p, hit, cam);
            return;
          }
          if (kind === 'bullet' && !lane && p.air && airRoundOn() && airRounds.takes(p)) {
            forInset(() => plain.impact(p, kind, heavy, hit));
            airGuns.used = true; airRounds.hit(p, hit, cam);
            return;
          }
          const g = groundAt(p.x, p.z, p.y - 0.6);
          if (kind === 'rocket' && p.air && airRounds && airRounds.defer && airBurst && !lane && hit !== 'armor' && !BURST.off && airGunOn() && WAKE.tex && smoke.U.airOn.value > 0 && airRounds.defer(p, null, () => airBurst.burst(p.x, g, p.z, 0.55, cam))) { forInset(() => plain.impact(p, kind, heavy, hit)); airGuns.used = true; return; }
          if (airBurst && !lane && kind !== 'bullet' && hit !== 'armor' && !BURST.off && airGunOn() && WAKE.tex && smoke.U.airOn.value > 0 && airBurst.burst(p.x, g, p.z, kind === 'rocket' ? 0.55 : heavy ? 1.5 : 1, cam)) { forInset(() => plain.impact(p, kind, heavy, hit)); airGuns.used = true; return; }
          if (kind === 'bullet') {
            if (hit === 'armor') {
              api.sparks(p.x, p.y, p.z, 5, 6);
              spark(p.x, p.y, p.z, { life: 0.06, s0: 0.5, s1: 0.3, st: 0 });
              cloud(p.x, p.y, p.z, { vy: 0.6, life: 0.6, s0: 0.2, s1: 0.8, a: 0.25, c0: GREY, g });
              return;
            }
            if (hit === 'soft' && Math.random() < 0.3) return;
            if (Math.random() > budget()) return;
            const x = p.x + rnd(1.2), z = p.z + rnd(1.2), gg = groundAt(x, z, g);
            cloud(x, gg + 0.2, z, { vx: rnd(0.6), vy: rr(3, 5), vz: rnd(0.6), drag: 3, life: rr(0.9, 1.5), s0: 0.25, s1: 1.3, a: 0.45, c0: C.grain, c1: DUST, tall: 1.5, g: gg });
            cloud(x, gg + 0.2, z, { vx: rnd(1), vy: rr(3, 5), vz: rnd(1), grav: 12, life: 0.6, s0: 0.15, s1: 0.3, a: 0.8, c0: C.earth, g: gg });
            return;
          }
          if (kind === 'rocket') {
            // An anti-tank round striking plate.
            if (hit === 'armor') {
              const struck = () => {
              api.sparks(p.x, p.y, p.z, 16, 10);
              for (let i = 0; i < 3; i++) cloud(p.x, p.y, p.z, { vx: rnd(1.5), vy: rr(1, 3), vz: rnd(1.5), drag: 2, life: rr(1.2, 2), s0: 0.6, s1: 2.6, a: 0.6, c0: SOOT2, c1: GREY, heat: 1.7, burn: 0.35, fin: 0.02, g });
              flash(p.x, p.y, p.z, 40, 0.15);
              };
              if (tankSlug && !lane) tankSlug.bare(p, struck); else struck();
              return;
            }
            if (tankSlug && !lane) tankSlug.inGround(p, g, () => burst(p.x, g, p.z, 0.55, false)); else burst(p.x, g, p.z, 0.55, false);
            return;
          }
          burst(p.x, g, p.z, heavy ? 1.5 : 1, hit === 'armor');
          if (hit === 'armor') api.sparks(p.x, g + 1.6, p.z, 20, 12);
        },

        /** A shell bursting against a building. `n` points out of the wall. */
        wallHit(p, n, heavy, stone) {
          if (!lane && breachOn()) {
            forInset(() => plain.wallHit(p, n, heavy, stone));
            breach.hit(p, n, heavy, stone, cam);
            return;
          }
          if (airWall && !lane && K.air && airWall.hit(p, n, heavy, stone, cam)) return;
          const s = heavy ? 1.4 : 1, g = groundAt(p.x, p.z, p.y - 3);
          const { x, y, z } = p;
          const grit = stone ? [0.42, 0.37, 0.31] : [0.2, 0.18, 0.16];
          spark(x, y, z, { life: 0.1, s0: 3 * s, s1: 4 * s, a: 0.35, st: 0 });
          for (let i = 0, m = count(8 * s); i < m; i++) {
            const ox = n.x * 0.7 + rnd(0.7), oy = n.y * 0.7 + rnd(0.7), oz = n.z * 0.7 + rnd(0.7), v = rr(4, 9) * s;
            cloud(x + ox * 0.4, y + oy * 0.4, z + oz * 0.4, {
              vx: ox * v, vy: oy * v + 1, vz: oz * v, drag: 4, rise: 1.5, life: rr(1.8, 3), s0: 1 * s, s1: rr(3, 4.2) * s, grow: 9, a: 0.9,
              c0: CHAR, c1: grit, o: [ox, oy, oz], heat: 1.4, burn: rr(0.4, 0.7), fin: 0.015, spin: 1.5, drift: 1, g,
            });
          }
          // Pulverized masonry rolling off the wall and sinking.
          for (let i = 0, m = count(7 * s); i < m; i++) {
            const ox = n.x + rnd(0.8), oy = n.y + rnd(0.6), oz = n.z + rnd(0.8), v = rr(2, 6) * s;
            cloud(x, y, z, {
              vx: ox * v, vy: oy * v, vz: oz * v, drag: 2, rise: -0.2, life: rr(3, 5.5), s0: 1.4 * s, s1: rr(4.5, 7) * s, grow: 3, a: 0.55,
              c0: grit, c1: C.dust2, o: [ox, oy, oz], wait: 0.06 + i * 0.03, fin: 0.15, spin: 0.5, drift: 1, g: g - 0.8,
            });
          }
          api.sparks(x, y, z, stone ? 8 : 20, 11);
          if (distTo(x, z) < 140) {
            for (let i = 0; i < (stone ? 16 : 8) * s; i++) {
              const v = rr(2, 8), l = rr(0.7, 1.2) * (stone ? 1 : 0.3);
              bit({ x, y, z, vx: (n.x + rnd(0.8)) * v, vy: (n.y + rr(-0.2, 1)) * v, vz: (n.z + rnd(0.8)) * v, s: rr(0.04, 0.13), life: 3, ground: g }, 0.28 * l, 0.25 * l, 0.21 * l);
            }
          }
          blaze(x + n.x * 2, y, z + n.z * 2, 110 * s, 0.25, 110 * (0.4 + 0.6 * s), 0.8, Math.max(2.5, y - g), 30 + 8 * s);
          smog = Math.min(1, smog + 0.015 * s);
        },

        /** Keep a building's fire going in js/fp/breach.js; with `p`, leave the older smoke to the inset. */
        breach(v, p, k) {
          if (p) { forInset(() => plain.burn(p.x, p.y, p.z, k)); return true; }
          return breachOn() && breach.feed(v);
        },

        /** A shell bursting in the open air: a flash inside a knot of black smoke. */
        flak(p, s, struck) {
          const { x, y, z } = p, g = groundAt(x, z, y - 20);
          const first = smoke.list.length;
          for (let i = 0, n = Math.max(4, count(7 * s)); i < n; i++) {
            const a = i * 2.4 + rnd(0.5), oy = -0.8 + (1.6 * (i + Math.random())) / n;
            const w = Math.sqrt(Math.max(0, 1 - oy * oy)), ox = Math.cos(a) * w, oz = Math.sin(a) * w, v = rr(3, 6) * s;
            cloud(x + ox * 0.4 * s, y + oy * 0.4 * s, z + oz * 0.4 * s, {
              vx: ox * v, vy: oy * v, vz: oz * v, drag: 4, rise: 0.5, life: rr(1.6, 2.6), s0: 0.8 * s, s1: rr(2.2, 3.2) * s, grow: 8, a: 0.75,
              c0: SOOT, c1: PITCH, o: [ox, oy, oz], heat: struck ? 1.5 : 1.3, burn: rr(0.3, 0.5) * (struck ? 1.4 : 1), fin: 0.015, spin: 1.2, drift: 1, g,
            });
          }
          lobes(first, 2, 1.4, 0.5, [x, z, 0.3, 1, 1.2 * s, 6]);
          spark(x, y, z, { life: 0.09, s0: 2.4 * s, s1: 3.2 * s, a: 0.35, st: 0 });
          api.sparks(x, y, z, Math.round((struck ? 22 : 10) * s), 10 * s);
          flash(x, y, z, 90 * s, 0.18);
        },

        /** Bullets striking an airframe. */
        ping(p) {
          api.sparks(p.x, p.y, p.z, 8, 8);
          spark(p.x, p.y, p.z, { life: 0.07, s0: 0.9, s1: 0.5, a: 0.8, st: 0 });
          cloud(p.x, p.y, p.z, { vy: 0.5, life: 0.7, s0: 0.3, s1: 1.2, a: 0.3, c0: GREY });
        },

        /** One puff of the smoke a damaged aircraft trails. k 0 a grey wisp, 1 burning. */
        skyTrail(x, y, z, k) {
          const c = 0.12 - 0.09 * k, e = 0.2 - 0.08 * k;
          const p = cloud(x + rnd(0.2), y + rnd(0.2), z + rnd(0.2), {
            vx: rnd(0.6), vy: rr(1, 2), vz: rnd(0.6), drag: 0.6, rise: 0.6,
            life: rr(1.4, 2) + k * 1.4, s0: 0.6 + k * 0.5, s1: (2 + k * 2.6) * rr(0.85, 1.2), a: 0.35 + 0.3 * k,
            c0: [c, c * 0.95, c * 0.9], c1: [e, e * 0.97, e * 0.94], heat: k > 0.7 ? 0.9 : 0, burn: 0.35, spin: 0.5, fin: 0.08,
          });
          if (k > 0.7 && AIR && K.air && !K.on) AIR.mark(p, 1, x, z);
          if (k > 0.7) cloud(x, y, z, { vx: rnd(0.4), vy: rr(0.5, 1.5), vz: rnd(0.4), drag: 0.5, life: rr(0.2, 0.35), s0: rr(0.9, 1.3), s1: 0.5, a: 0.8, c0: SOOT, heat: rr(1.2, 1.6), burn: 0.9, fin: 0.04, spin: 1.5 });
        },

        /** Something destroyed in an explosion. */
        explode(p, s) {
          fireball(p.x, groundAt(p.x, p.z, p.y - 0.6), p.z, s);
          if (s >= 2.5) {
            for (let i = 0; i < 4; i++) later.push({ t: 0.3 + i * 0.35, f: () => {
              const x = p.x + rnd(7), z = p.z + rnd(7);
              fireball(x, groundAt(x, z, p.y), z, 1.3);
            } });
          }
        },

        /** A little dust stirred up where a building is going up. */
        work(x, y, z, g, k) {
          if (Math.random() > budget() + 0.3) return;
          cloud(x + rnd(0.6), y, z + rnd(0.6), { vx: rnd(0.9), vy: rr(0.4, 1.0), vz: rnd(0.9), drag: 1.2, rise: 0.2, life: rr(2.6, 4), s0: 1.2 * k, s1: rr(3.6, 5.2) * k, a: 0.34, c0: GC.bedrock.bright, c1: C.dust2, fin: 0.4, spin: 0.5, g });
        },

        /** A building giving way: fire bursts from its walls and dust rolls out from its foot. */
        collapse(x, y, z, hx, hz, top, dur) {
          const g = groundAt(x, z, y), k = Math.min(1.3, Math.max(0.6, (hx + hz) / 20));
          const grit = [0.27, 0.23, 0.19];
          const edge = (a, f) => { const c = Math.cos(a), s = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(s)); return [(c / m) * hx * f, (s / m) * hz * f, c, s]; };
          // Fire forced out through the walls and roof.
          for (let i = 0, n = count(12 * k); i < n; i++) {
            const [ex, ez, c, s] = edge(Math.random() * TAU, 0.7), h = rr(0.3, 0.8) * Math.min(top, 10), v = rr(3, 7);
            cloud(x + ex, y + h, z + ez, {
              vx: c * v, vy: rr(2, 6), vz: s * v, drag: 3, rise: 2, life: rr(2.2, 3.6), s0: 1.6 * k, s1: rr(4, 6) * k, grow: 7, a: 0.9,
              c0: CHAR, c1: FRAY, o: [c, 0.4, s], heat: 1.3, burn: rr(0.6, 1.1), fin: 0.03, spin: 1.2, drift: 1.2, wait: Math.random() * 0.5, g,
            });
          }
          // Crushed masonry driven out along the ground as the mass comes down.
          for (let i = 0, n = count(14 * k); i < n; i++) {
            const [ex, ez, c, s] = edge((i / n) * TAU + rnd(0.2), rr(0.6, 0.95)), v = rr(4, 9) * k;
            cloud(x + ex, g + rr(0.8, 2.2), z + ez, {
              vx: c * v, vy: rr(0.5, 2.5), vz: s * v, drag: 1.5, rise: 0.5, life: rr(3.5, 6), s0: 2.2 * k, s1: rr(5, 8) * k, grow: 2.5, a: 0.36,
              c0: grit, c1: C.earth, o: [c, 0.1, s], wait: dur * rr(0.3, 1), fin: 0.3, spin: 0.4, drift: 1.2, wide: 1.3, g: g - 0.8,
            });
          }
          if (distTo(x, z) < 140) {
            for (let i = 0; i < 40 * k; i++) {
              const [ex, ez, c, s] = edge(Math.random() * TAU, 0.75), v = rr(3, 10), l = rr(0.6, 1.2);
              bit({ x: x + ex, y: y + rr(0.3, 0.9) * Math.min(top, 10), z: z + ez, vx: c * v + rnd(2), vy: rr(2, 9), vz: s * v + rnd(2), s: rr(0.12, 0.34), flat: 0.6, life: rr(5, 9), ground: g }, 0.24 * l, 0.2 * l, 0.16 * l);
            }
          }
        },

        /**
         * A building coming down, seen from the command camera. The blast breaks out
         * on the side that fails first and leaves the rest of the fall in view; dust
         * then rolls out from under it. `crowd` counts others already falling.
         */
        caveIn(x, y, z, hx, hz, top, dur, bx, bz, crowd) {
          const g = groundAt(x, z, y), k = Math.min(1.35, Math.max(0.6, (hx + hz) / 20));
          const share = crowd < 2 ? 1 : crowd < 4 ? 0.6 : 0.35;
          const ox = x + bx * 0.8, oz = z + bz * 0.8;
          fireball(ox, groundAt(ox, oz, g), oz, (1.05 + 0.6 * k) * (crowd < 3 ? 1 : 0.8));
          scorch(x, z, Math.max(hx, hz) * 1.5, 60);
          if (crowd < 3 && hx + hz > 12) {
            later.push({ t: dur * 0.45, f: () => {
              const px = x - bx * 0.6 + rnd(2), pz = z - bz * 0.6 + rnd(2);
              fireball(px, groundAt(px, pz, g), pz, 0.95);
            } });
          }
          const edge = (a, f) => { const c = Math.cos(a), s = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(s)); return [(c / m) * hx * f, (s / m) * hz * f, c, s]; };
          const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
          const grit = mixc(C.dust2, [0.4, 0.35, 0.3], 0.6), pale = mixc(C.bright, [0.7, 0.63, 0.55], 0.5);
          // Fire forced out through the walls.
          for (let i = 0, n = count(7 * k * share); i < n; i++) {
            const [ex, ez, c, s] = edge(Math.random() * TAU, 0.8), v = rr(4, 8);
            cloud(x + ex, y + rr(0.3, 0.7) * Math.min(top, 10), z + ez, {
              vx: c * v, vy: rr(2, 5), vz: s * v, drag: 3, rise: 2, life: rr(2, 3.2), s0: 1.6 * k, s1: rr(3.5, 5) * k, grow: 7, a: 0.9,
              c0: CHAR, c1: FRAY, o: [c, 0.4, s], heat: 1.3, burn: rr(0.5, 1), fin: 0.03, spin: 1.2, drift: 1.2, wait: Math.random() * 0.8, g,
            });
          }
          // Crushed masonry driven out along the ground in uneven surges.
          const surge = Math.random() * TAU;
          for (let i = 0, n = count(26 * k * share); i < n; i++) {
            const a = (i / n) * TAU + rnd(0.35), push = 0.7 + 0.4 * Math.sin(a * 2 + surge) + 0.3 * Math.sin(a * 5 - surge);
            const [ex, ez, c, s] = edge(a, rr(0.45, 1.0)), v = rr(5, 12) * k * Math.max(0.35, push);
            cloud(x + ex, g + rr(1, 2.5), z + ez, {
              vx: c * v, vy: rr(0.5, 2.5), vz: s * v, drag: 1.4, rise: rr(0.3, 1), life: rr(3.5, 6.5), s0: 2.8 * k, s1: rr(6, 11) * k, grow: 2.2, a: rr(0.55, 0.85),
              c0: i % 2 ? grit : pale, c1: C.dust2, wait: dur * rr(0.15, 1.0), fin: 0.3, spin: 0.4, drift: 1.4, blow: 0.6, wisp: true, wide: rr(0.9, 1.6), gain: 0.8, g: g - 0.8,
            });
          }
          // A lower veil hanging over the heap as it settles.
          for (let i = 0, n = count(6 * k * share); i < n; i++) {
            cloud(x + rnd(hx * 0.6), g + rr(1.5, 3.5), z + rnd(hz * 0.6), {
              vx: rnd(2), vy: rr(1, 2.5), vz: rnd(2), drag: 1, rise: 0.6, life: rr(3, 5), s0: 3 * k, s1: rr(6, 9) * k, grow: 1.5, a: 0.4,
              c0: grit, c1: C.dust2, wait: dur * rr(0.6, 1.1), fin: 0.6, spin: 0.3, drift: 1.2, wisp: true, wide: 1.3, g: g - 0.8,
            });
          }
          for (let i = 0; i < 26 * k * share; i++) {
            const [ex, ez, c, s] = edge(Math.random() * TAU, 0.7), v = rr(5, 14), l = rr(0.7, 1.4);
            bit({ x: x + ex, y: y + rr(0.3, 0.9) * Math.min(top, 10), z: z + ez, vx: c * v + rnd(3), vy: rr(4, 11), vz: s * v + rnd(3), s: rr(0.1, 0.24), flat: 0.6, life: rr(4, 7), ground: g }, 0.3 * l, 0.26 * l, 0.21 * l);
          }
        },

        /** Rounds cooking off inside a burning wreck. */
        cookOff(x, y, z) {
          if (airCook && !lane && K.air && airCook.cook(x, y, z, cam)) return;
          if (tankCook && !lane && !K.air && !K.on && tankCook.cook(x, y, z, cam)) return;
          api.sparks(x, y, z, 14, 8);
          const rich = fires && fires.flare(x, z);
          for (let i = 0; i < 4; i++) {
            const p = cloud(x, y, z, { vx: rnd(2), vy: rr(3, 6), vz: rnd(2), drag: 2, rise: 2, life: 3, s0: 1.2, s1: 5, a: 0.8, c0: SOOT, c1: SOOT2, heat: 1.8, burn: 0.7, fin: 0.03 });
            p.only = rich ? 1 : 0;
            if (AIR && K.air && !K.on) AIR.mark(p, 2, x, z);
          }
          flash(x, y + 1, z, 120, 0.4);
        },

        sandPlume(x, y, z, ox, oz, s) {
          cloud(x, y + 1.5, z, {
            vx: ox * (3 + Math.random() * 4) * s + 1.5, vy: (3 + Math.random() * 6) * s, vz: oz * (3 + Math.random() * 4) * s,
            drag: 1.1, life: 2.2 + Math.random() * 1.8, s0: 3, s1: 10 + 8 * s, a: 0.34 * s + 0.08, c0: DUST, c1: C.dust2, g: y,
          });
          if (Math.random() < 0.5) {
            cloud(x, y + 0.8, z, { vx: ox * 6 + rnd(3), vy: 8 + Math.random() * 8 * s, vz: oz * 6 + rnd(3), grav: 16, life: 1.2, s0: 0.8, s1: 1.6, a: 0.6, c0: C.clump, g: y - 1 });
          }
        },

        sandBurst(x, y, z, s) {
          for (let i = 0; i < 50; i++) {
            const a = Math.random() * TAU, sp = 6 + Math.random() * 14 * s;
            cloud(x + Math.cos(a) * 5, y + 2, z + Math.sin(a) * 5, {
              vx: Math.cos(a) * sp, vy: 6 + Math.random() * 16 * s, vz: Math.sin(a) * sp,
              drag: 1.4, life: 2.5 + Math.random() * 2.5, s0: 4, s1: 16 + Math.random() * 10, a: 0.42, c0: DUST, c1: C.dust2, g: y,
            });
          }
          for (let i = 0; i < 40; i++) {
            cloud(x, y + 2, z, { vx: rnd(14), vy: 14 + Math.random() * 14, vz: rnd(14), grav: 18, life: 1.8, s0: 1.2, s1: 2.5, a: 0.7, c0: C.clump, g: y - 1 });
          }
        },

        /** Clumps of sand shedding from a worm's hide. */
        sandFall(x, y, z, vx, vz, s) {
          const g = groundAt(x, z, y - 40);
          cloud(x, y, z, { vx: vx + rnd(1), vy: -1, vz: vz + rnd(1), grav: 14, life: 1.6, s0: 1.5, s1: 4.5, a: 0.34 * s, c0: DUST, c1: C.dust2, g });
          cloud(x + rnd(1), y, z + rnd(1), { vx: vx + rnd(2), vy: 0, vz: vz + rnd(2), grav: 16, life: 1.7, s0: rr(0.5, 1.1), s1: 0.8, a: 0.9 * s, c0: C.dark, g: g - 1 });
        },

        /**
         * One emission from a fire. k near 1 is a wreck fully ablaze; smaller values
         * are a damaged engine smoking.
         */
        burn(x, y, z, k, wreck) {
          if (wreck === airPlume && airPlume && !lane) { if (api.airPlume()) { const n0 = smoke.list.length; forInset(() => plain.burn(x, y, z, k)); for (let i = n0; i < smoke.list.length; i++) smoke.list[i].tank = true; return; } wreck = undefined; }
          k = k == null ? 0.4 : k;
          // A wreck's fire burns out of its own openings; its smoke column is unchanged.
          const fire = wreck && fires && distTo(x, z) < 160 ? fires.feed(wreck, k) : null;
          if (fire) (x = fire.src.x), (y = fire.src.y), (z = fire.src.z);
          const g = groundAt(x, z, y - 2);
          const far = distTo(x, z);
          const joined = wreck && !lane && columnOn() && columns.feed(wreck, x, y, z, k, g, far, fire);
          if (Math.random() < budget() * 1.2 + 0.1) {
            const big = k > 0.5;
            const col = cloud(x + rnd(0.5 * k + 0.2), y + (big ? (fire ? 1.15 : 0.9) : 0), z + rnd(0.5 * k + 0.2), {
              vx: rnd(1.1) + Math.sin(clock * 0.7) * 0.6, vy: rr(2.5, 4) * (0.7 + k * 0.6), vz: rnd(1.1) + Math.cos(clock * 0.5) * 0.6, drag: 0.3, rise: 0.6 + 0.9 * k,
              life: big ? rr(7, 10) : rr(3.5, 5), s0: 0.9 + k * 0.9, s1: (4 + k * 13) * rr(0.8, 1.25), a: 0.36 + 0.3 * k,
              c0: big ? SOOT : [0.09, 0.085, 0.08], c1: big ? SOOT2 : GREY, heat: big ? (fire ? 0.5 : 0.75) : 0, burn: fire ? 0.8 : 0.9, spin: 0.3, fin: big ? 0.45 : 0.35, g,
            });
            if (fire && big) col.lit = fire;
            if (joined) col.only = 2;
            else if (!wreck && !lane && closeUp() && D.FPSmokeShade) D.FPSmokeShade.puff(col, x, y, z);
            if (AIR && K.air && !K.on && (big || fire)) AIR.mark(col, 1, x, z);
          }
          if (fire) {
            // Soot curling straight out of the openings ties the column to the hull.
            const V = fire.vents[Math.random() < 0.6 ? 0 : 1 + Math.floor(Math.random() * 3)];
            if (!K.on && far < 70 && V.now > 0.2 && Math.random() < budget()) {
              const S = V;
              const curl = cloud(S.at.x + S.nx * 0.35 + rnd(0.3), S.at.y + (S.v.side ? 0.7 : 1.0), S.at.z + S.nz * 0.35 + rnd(0.3), {
                vx: S.nx * 0.8 + rnd(0.4), vy: rr(2.2, 3.2), vz: S.nz * 0.8 + rnd(0.4), drag: 0.6, rise: 1.6, life: rr(1.3, 2), s0: 0.7, s1: rr(2.6, 3.6), a: 0.5,
                c0: SOOT, c1: SOOT, heat: 0.45, burn: 0.5, spin: 0.6, fin: 0.3, g,
              });
              curl.lit = fire;
            }
          } else if (k > 0.42 && far < 160) {
            for (let i = 0; i < (k > 0.5 ? 2 : 1); i++) {
              cloud(x + rnd(1.1 * k + 0.2), y + rnd(0.2), z + rnd(1.1 * k + 0.2), {
                vx: rnd(0.4), vy: rr(2, 3.5), vz: rnd(0.4), drag: 0.5, life: rr(0.5, 0.9), s0: rr(1.1, 1.9) * (0.5 + k * 0.7), s1: 0.8 + k * 0.7,
                a: 0.75, c0: SOOT, heat: rr(1.1, 1.5), burn: 0.9, tall: 1.4, fin: 0.08, spin: 1.5, g,
              });
            }
            if (Math.random() < 0.3 * k) spark(x, y + 0.5, z, { vx: rnd(1) + windV.x * 0.5, vy: rr(3, 6), vz: rnd(1) + windV.z * 0.5, life: rr(0.8, 1.8), s0: 0.07, s1: 0.04, st: 0.02 });
          }
          smog = Math.min(1, smog + 0.001 * k);
        },

        /** Flickering firelight from the nearest blaze. */
        firelight(x, y, z, k) {
          const s = lights[3];
          if (s.life > 0.05 && !s.hold && s.peak > 50) return;
          if (tankCook) tankCook.liftAll();
          s.l.position.set(x, y, z);
          s.peak = (K.on ? 150 : 22) * k * (0.8 + 0.12 * Math.sin(clock * 11) + 0.08 * Math.sin(clock * 17.3 + 1));
          const fire = fires && !K.on && fires.glowAt(x, z);
          if (fire) s.peak = 26 * k * (0.45 + 0.4 * Math.min(1.8, fire.light)) * (0.93 + 0.07 * Math.sin(clock * 9.1));
          s.life = s.max = 0.2;
          s.hold = true;
          if (tankCook) tankCook.relay();
        },

        /** Whether rounds in flight are drawn close up, on paths from D.FPRounds. */
        get closeRounds() { return closeUp(); },
        airGuns,
        airRounds,

        shell(id, p, heavy, flight) {
          if (flight && closeUp()) return rounds.shell(id, flight);
          if (airGuns && K.air && !K.on) airGuns.shell(id, p);
          if (airRoundOn()) airRounds.shell(id, p, heavy, cam);
          let s = shells.get(id);
          if (!s) shells.set(id, (s = { x: p.x, y: p.y, z: p.z, vx: 0, vy: 0, vz: 0 }));
          s.nx = p.x;
          s.ny = p.y;
          s.nz = p.z;
          s.seen = true;
          s.heavy = heavy;
        },

        endShells() {
          if (rounds) rounds.endShells();
          if (airGuns && K.air) airGuns.endShells();
          if (airRounds && K.air) airRounds.endShells();
          for (const [id, s] of shells) {
            if (!s.seen) shells.delete(id);
            else s.seen = false;
          }
        },

        clearTracks() {
          marks.clear();
          ruts.cells.clear();
        },

        setWind(x, z) {
          windV.x = x;
          windV.z = z;
        },

        dustColor: DUST,

        setDust(c) {
          DUST[0] = c[0] * 1.05;
          DUST[1] = c[1] * 1.05;
          DUST[2] = c[2] * 1.05;
          tone();
        },

        update(dt) {
          if (tankCook) tankCook.liftAll(true);
          if (scene.fog) {
            smoke.U.fogCol.value.copy(scene.fog.color);
            smoke.U.fogDen.value = marks.U.fogDen.value = scene.fog.density;
          }
          smog = Math.max(0, smog - dt * 0.012);
          clock += dt;
          marks.update(dt, 1 + Math.max(0, Math.hypot(windV.x, windV.z) - 4) * 0.08);
          craters.update(dt, cam);
          if (D.FPTrigger) D.FPTrigger.update(dt, armsOn());
          for (let i = later.length - 1; i >= 0; i--) {
            if ((later[i].t -= dt) <= 0) {
              const f = later[i].f;
              later.splice(i, 1);
              f();
            }
          }
          for (let i = trails.length - 1; i >= 0; i--) {
            const t = trails[i];
            t.life -= dt;
            t.vy -= 13 * dt;
            t.x += t.vx * dt;
            t.y += t.vy * dt;
            t.z += t.vz * dt;
            t.acc += dt;
            const every = 0.025 / Math.max(0.4, budget());
            while (t.acc > every) {
              t.acc -= every;
              if (t.fire) cloud(t.x, t.y, t.z, { life: 1.1, s0: 0.3, s1: 1.3, a: 0.25, c0: SOOT2, c1: SOOT2, heat: 0.9, burn: 0.2, o: [0, 0.3, 0], g: t.g, fin: 0.02 });
              else tankSlugTrail(t, cloud(t.x - t.vx * t.acc + rnd(0.25), t.y - t.vy * t.acc, t.z - t.vz * t.acc + rnd(0.25), {
                vx: t.vx * 0.25, vy: t.vy * 0.25, vz: t.vz * 0.25, drag: 2.5, grav: 2, life: rr(0.7, 1.3), s0: rr(0.7, 1.1) * t.s, s1: rr(1.6, 2.6) * t.s, a: 0.5 * Math.min(1, t.life * 3), tall: t.c0 ? 1.4 : 1.6, c0: t.c0 || (K.on ? C.dark : C.earth), c1: t.c1 || C.burnt, o: [t.vx * 0.08, 0.2, t.vz * 0.08], solid: true, fin: 0.03, g: t.g, lane: t.lane || 0,
              }));
            }
            if (t.fire) glow.put(t.x, t.y, t.z, 5, 2, 0.5, 1, 0.25, t.vx, t.vy, t.vz, 0.04);
            if (t.life <= 0 || t.y < t.g) trails.splice(i, 1);
          }
          const flying = airRoundOn();
          if (airRounds) airRounds.begin();
          const streak = flying ? airRounds.keep : glow.put;
          for (let i = tracers.length - 1; i >= 0; i--) {
            const tr = tracers[i];
            tr.t += dt;
            const k = tr.t / tr.dur;
            if (k >= 1.2) {
              tracers.splice(i, 1);
              continue;
            }
            const q = Math.min(1, Math.max(0.15, k));
            const vx = (tr.b.x - tr.a.x) / tr.dur, vy = (tr.b.y - tr.a.y) / tr.dur, vz = (tr.b.z - tr.a.z) / tr.dur;
            streak(tr.a.x + vx * tr.dur * q, tr.a.y + vy * tr.dur * q, tr.a.z + vz * tr.dur * q, 5, 1.7, 0.5, 0.9, tr.heavy ? 0.14 : 0.07, vx, vy, vz, 0.018);
          }
          for (const s of shells.values()) {
            if (dt > 0 && (s.nx !== s.x || s.nz !== s.z)) (s.vx = (s.nx - s.x) / dt), (s.vy = (s.ny - s.y) / dt), (s.vz = (s.nz - s.z) / dt);
            s.x = s.nx;
            s.y = s.ny;
            s.z = s.nz;
            streak(s.x, s.y, s.z, 4, 1.8, 0.6, 0.8, (K.on ? 1.8 : K.air ? 1.4 : 1) * (s.heavy ? 0.28 : 0.16), s.vx, s.vy, s.vz, 0.04);
            if ((s.heavy || K.on) && Math.random() < dt * (K.on ? 40 : 25)) cloud(s.x, s.y, s.z, { life: 1, s0: 0.3, s1: 1.3, a: 0.18, c0: GREY2, g: -1e4, lane: flying ? 1 : 0 });
          }
          if (rounds && closeUp()) rounds.update(dt, budget());
          if (arms) { if (armsOn()) arms.update(dt, cam); else if (arms.busy) arms.clear(); }
          if (tankCook) tankCook.before(dt, cam);
          if (gunfire) {
            smoke.gun = glow.hide = gunOn();
            if (smoke.gun) gunfire.update(dt, cam); else if (gunfire.list.length) gunfire.clear();
          }
          if (airWall) airWall.before();
          if (airCook) airCook.before(dt, cam);
          if (airGuns && K.air) {
            smoke.gun = glow.hide = airGunOn();
            if (gunSmoke) gunSmoke.begin(smoke.gun && !K.on && !GUNSMOKE.off && !!WAKE.tex && !!smoke.U.wisps.value && smoke.U.airOn.value > 0);
            if (smoke.gun) airGuns.update(dt, cam); else if (airGuns.list.length) airGuns.clear();
          } else if (gunSmoke && gunSmoke.on) gunSmoke.clear();
          if (airRounds) { if (flying) airRounds.update(dt, cam); else if (airRounds.busy) airRounds.clear(); }
          if (fires) fires.update(dt, cam);
          if (airCook) airCook.update(dt, cam);
          if (tankCook) tankCook.update(dt, cam);
          if (breach) { if (breachOn()) breach.update(dt, cam); else if (breach.busy) breach.clear(); }
          if (plume) { if (plumeOn()) { smoke.U.plumeTex.value = PLUME.tex; smoke.U.plumeFire.value = PLUME.fireTex; if (plume.busy) plume.update(dt, cam); } else if (plume.busy) plume.clear(); }
          if (columns && columns.busy) { if (columnOn()) columns.update(dt, cam); else columns.clear(); }
          if (stacks && stacks.busy) { if (plumeOn() && !D.FPStacks.off) stacks.update(dt, cam); else stacks.clear(); }
          if (engine && engine.busy) engine.update(dt, cam);
          if (airPlume && K.air && !K.on && api.airPlume()) { smoke.U.plumeTex.value = PLUME.tex; smoke.U.plumeFire.value = PLUME.fireTex; smoke.oldTank = !!airPlume.old; airPlume.update(dt, cam, smoke.flames); }
          if (airBase && K.air && !K.on && api.airBase()) { smoke.U.dustTex.value = WAKE.tex; if (SPICE && D.AirGather && TRAIL.tex) smoke.U.trailTex.value = TRAIL.tex; airBase.update(dt, cam, smoke.flames); smoke.oldVent = !!airBase.old; }
          if (airDust && K.air && !K.on && api.airDust()) { smoke.U.dustTex.value = WAKE.tex; airDust.update(dt, cam, smoke.flames); smoke.oldWake = !!airDust.old; }
          if (airBurst && airBurst.busy && smoke.gun && K.air && !K.on) { smoke.U.dustTex.value = WAKE.tex; airBurst.update(dt, cam, smoke.flames); }
          if (gunSmoke && gunSmoke.on) { smoke.U.dustTex.value = WAKE.tex; gunSmoke.update(dt, cam, smoke.flames); }
          if (airWall) airWall.update(dt, cam);
          if (airEngine) airEngine.update(dt, cam);
          if (trail) { if (trailOn()) { smoke.U.trailTex.value = TRAIL.tex; smoke.oldWake = !!TRAIL.plain; if (trail.busy) trail.update(dt, cam); if (TRAIL.plain) { let n = 0; for (const f of smoke.flames) if (!f.trail) smoke.flames[n++] = f; smoke.flames.length = n; } } else if (trail.busy) trail.clear(); }
          if (spiceDust && spiceDust.busy) { if (trailOn() && !SPICE.off) spiceDust.update(dt, cam); else spiceDust.clear(); }
          if (ejecta && ejecta.held) { if (breachOn() && !D.FPEjecta.off) ejecta.update(dt, cam); else ejecta.drop(); }
          if (settle) { if (!settleOn()) settle.clear(); else if (settle.busy) settle.update(dt, cam); }
          smoke.update(dt, cam);
          if (K.air && D.AirSmokeShade) D.AirSmokeShade.update(dt);
          glow.update(dt);

          let pn = 0;
          for (let i = 0; i < bits.length; i++) {
            const b = bits[i];
            b.life -= dt;
            if (b.life <= 0) continue;
            if (b.hitAt != null) {
              b.hitAt -= dt;
              if (b.hitAt <= 0) {
                b.hitAt = null;
                b.vx = -b.vx * 0.3 + rnd(2);
                b.vz = -b.vz * 0.3 + rnd(2);
                b.vy = rr(2, 4);
                if (b.onHit) b.onHit(b);
              }
            }
            if (!b.rest) {
              b.vy -= 14 * dt;
              b.x += b.vx * dt;
              b.y += b.vy * dt;
              b.z += b.vz * dt;
              if (b.vy < 0 && b.y < b.ground + 1.5) b.ground = groundAt(b.x, b.z, b.ground);
              b.rot += dt * 12;
              if (b.y < b.ground) {
                b.y = b.ground;
                b.vy *= b.soft ? 0 : -0.3;
                b.vx *= 0.5;
                b.vz *= 0.5;
                if (b.vy < 1.2) b.rest = true;
              }
            }
            pq.setFromEuler(pe.set(b.rot, b.rot * 0.7, 0));
            const sc = b.airWall || b.airSlug || b.tslugOld || (b.thrown && !D.FPEjecta.plain && !D.FPEjecta.off && closeUp()) ? 0 : b.s * Math.min(1, b.life * 4);
            pm.compose(pp.set(b.x, b.y, b.z), pq, ps.set(sc, sc * b.flat, sc));
            bitMesh.setMatrixAt(pn, pm);
            bitMesh.setColorAt(pn, pc.setRGB(b.r, b.gg, b.b));
            bits[pn++] = b;
          }
          bits.length = pn;
          bitMesh.count = pn;
          if (pn) bitMesh.instanceMatrix.needsUpdate = bitMesh.instanceColor.needsUpdate = true;

          for (const m of scorches) {
            m.userData.life -= dt;
            if (m.userData.gone) m.userData.life = Math.min(m.userData.life, 8) - dt * 16;
            m.material.opacity = 0.85 * clamp01(m.userData.life / 8);
            m.visible = m.userData.life > 0;
          }
          for (const s of lights) {
            s.life = Math.max(0, s.life - dt);
            if (s.glow > 0) {
              s.glow = Math.max(0, s.glow - dt);
              if (s.glow > 0) {
                const t = 1 - s.glow / s.span, left = 1 - t;
                s.now = s.l.intensity = s.power * Math.pow(left, 1.6) * (0.75 + 0.25 * Math.exp(-t * 10));
                s.l.color.lerpColors(LAMP_HOT, LAMP_COOL, Math.min(1, t * 1.8));
                continue;
              }
              unlit(s);
            }
            s.l.intensity = s.peak * (s.hold ? (s.life > 0 ? 1 : 0) : s.life / s.max);
            if (!s.life) s.hold = false;
          }
          if (tankCook) tankCook.after();
          if (airSlug) airSlug.tend();
        },

        clear() {
          if (tankCook) tankCook.clear();
          if (D.FPTrigger) D.FPTrigger.clear();
          if (fires) fires.clear();
          smoke.clear();
          glow.clear();
          if (settle) settle.clear();
                    bits.length = trails.length = tracers.length = later.length = 0;
          bitMesh.count = 0;
          shells.clear();
          if (rounds) rounds.clear();
          if (gunfire) gunfire.clear();
          if (breach) breach.clear();
          if (plume) plume.clear();
          if (stacks) stacks.clear();
          if (engine) engine.clear();
          if (airEngine) airEngine.clear();
          if (columns) columns.clear();
          if (D.FPSmokeShade) D.FPSmokeShade.clear();
          if (D.AirSmokeShade) D.AirSmokeShade.clear();
          if (trail) trail.clear();
          if (spiceDust) spiceDust.clear();
          if (airPlume) airPlume.clear();
          if (airDust) airDust.clear();
          if (airBase) airBase.clear();
          if (arms) arms.clear();
          if (ejecta) ejecta.clear();
          if (airGuns) airGuns.clear();
          if (airBurst) airBurst.clear();
          if (airWall) airWall.clear();
          if (airCook) airCook.clear();
          if (gunSmoke) gunSmoke.clear();
          if (airRounds) airRounds.clear();
          smog = 0;
          for (const s of lights) { if (s.glow > 0) unlit(s); s.l.intensity = s.life = 0; }
          for (const m of scorches) {
            group.remove(m);
            m.geometry.dispose();
            m.material.dispose();
          }
          scorches.length = 0;
          craters.clear();
        },
      };
      const shells = new Map();
      const plain = { muzzle: api.muzzle, impact: api.impact };
      if (airSlug) airSlug.watch(api);
      if (tankSlug) tankSlug.watch(api);
      // A squad's round, drawn from the man who can fire it (js/fp/trigger.js). The inset keeps the older one.
      function trigTracer(trig, a, b, kind, hit, on, dur, n, heavy, lit) {
        const ends = [];
        let to = null;
        for (let i = 0; i < n; i++) {
          const end = { x: b.x + (heavy ? 0 : rnd(0.7)), y: b.y + (heavy ? 0 : Math.abs(rnd(0.6)) - 0.3), z: b.z + (heavy ? 0 : rnd(0.7)) };
          const mine = Object.assign({}, end);
          if (on) { end.on = on; mine.on = trig.on; }
          if (kind === 'bullet') arms.round(mine, a, b, i, trig.on);
          if (i === 0) {
            to = D.FPShotLine ? D.FPShotLine.tracerEnd(mine, kind, hit, groundAt) : null;
            if (lit) rounds.tracer(a, end, dur, heavy, null, 1);
          }
          ends.push(mine);
          if (tankSlug) tankSlug.note(end, a, kind, hit, trig, mine, to);
          later.push({ t: dur + i * 0.08, f: trig.split ? (tankSlug && kind === 'rocket' ? () => tankSlug.hullLamp(() => forInset(() => plain.impact(end, kind, false, hit))) : () => forInset(() => plain.impact(end, kind, false, hit))) : () => api.impact(end, kind, false, hit) });
        }
        D.FPTrigger.drew(trig, ends, lit, to, dur);
      }
      if (D.FPTrigger) D.FPTrigger.bind({
        tracer: (a, b, dur, heavy) => rounds.tracer(a, b, dur, heavy, null, 2),
        flash(p, dir, kind) {
          if (kind === 'bullet') { arms.muzzle(p, dir, true, cam); return; }
          spark(p.x + dir.x * 0.2, p.y, p.z + dir.z * 0.2, { lane: 2, vx: dir.x * 10, vy: dir.y * 10, vz: dir.z * 10, life: 0.07, s0: 0.56, s1: 0.24, st: 0.06, c0: HOT, c1: FIRE, drag: 2 });
          const R = D.FPGunfire.rand;
          if (R() < budget()) cloud(p.x, p.y, p.z, { lane: 2, vx: dir.x * 2.5, vy: 0.4, vz: dir.z * 2.5, drag: 2.5, life: 0.8 + R() * 0.6, s0: 0.15, s1: 2.2, a: 0.24, c0: CORDITE, g: groundAt(p.x, p.z, p.y - 2) });
        },
        strike: (p, kind, hit, t) => later.push({ t, f: () => {
          if (!armsOn()) return;
          if (kind === 'bullet') arms.hit(p, hit, cam);
          else gunfire.hit(p.on, 0.5, cam);
        } }),
      });
      plain.wallHit = api.wallHit; plain.burn = api.burn; plain.fume = api.fume; plain.wake = api.wake; plain.tread = api.tread; plain.sandKick = api.sandKick; plain.dirt = api.dirt;
      if (D.FPSmokeShade) D.FPSmokeShade.lend({ columns, on: closeUp });
      if (D.AirSmokeShade) D.AirSmokeShade.lend(smoke, windV, () => !!K.air && !K.on);
      if (D.FPAftermath) api.kept = D.FPAftermath.lend(api, { THREE, craters, BEDS, smoke, fires, fuel, columns, columnOn, wind: windV, marks, ruts, layRuts, view: () => ({ cam, ground, under: !K.on && !K.air ? under : null }) });
      return api;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
