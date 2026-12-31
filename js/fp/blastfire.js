/* global Dune2 */
/**
 * Fireballs seen from the tank. While a blast burns, some of its puffs play a
 * simulated explosion (assets/fp/blast_fire.jpg: R temperature, G smoke shading,
 * B coverage; two 32-frame variants in an 8x8 atlas). The fire is coloured by
 * Planck's law, and the cooled lobes hand over to the usual wispy smoke.
 * Spliced into the cloud shader of js/fp/effects.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const DECL_V = 'attribute vec4 iE; varying vec4 vE; varying vec2 vS;';
  // iE: frame, tilt, light from the heart of the blast, size of the lobe (0: not one).
  const VERT = `
      vE = vec4(0.0); vS = vec2(0.0);
      if (iE.w != 0.0) {
        vCol = iCol;
        float size = iA.x, c = cos(iA.y), s = sin(iA.y), big = abs(iE.w);
        vec4 mv = viewMatrix * vec4(iPos, 1.0);
        float d = max(0.1, -mv.z);
        // The quad holds both the lobe and the wisps it turns into.
        vec2 wq = vec2(1.25 * iD.z, 1.25 * (1.0 - (iD.z - 1.0) * 0.6));
        vec2 ext = max(vec2(big), iD.x > 0.0 ? wq : vec2(0.0));
        vec2 off = position.xy * size * ext;
        mv.xy += off;
        vec2 wp = position.xy * ext / wq;
        vR = vec2(c * wp.x + s * wp.y, -s * wp.x + c * wp.y);
        vD = iD; vUv = vec2(0.0); vT = vec4(0.0);
        vec3 sv = mat3(viewMatrix) * sunDir;
        vSun = vec3(c * sv.x + s * sv.y, -s * sv.x + c * sv.y, sv.z);
        vQ = position.xy * 2.0 * ext / big;
        // The simulation is lit from the upper left. A negative size turns that side to the right.
        float flip = sign(iE.w);
        float tc = cos(iE.y), ts = sin(iE.y);
        vec2 q = vQ * 0.5;
        vS = vec2(tc * q.x + ts * q.y, -ts * q.x + tc * q.y) * vec2(flip, 1.0);
        vec3 ov = mat3(viewMatrix) * iC.xyz;
        float expo = clamp(0.5 + dot(iC.xyz, sunDir) * 0.6 + iC.y * 0.35, 0.0, 1.0);
        vC = vec4(ov.xy, expo, 1.0);
        vE = vec4(iE.x, iE.z, iB.y, 1.0);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float up = dot(off, camUp.xy);
        vUp = up / max(size, 0.01);
        vH = (iPos.y + up - iB.x) / max(0.4, size * 0.3);
        vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 6.0);
        vK = vec4(iA.w, 0.0, iB.z, 1.0 - exp(-fogDen * fogDen * d * d));
        vCol.a *= smoothstep(0.4 + size * 0.15, 2.0 + size * 0.6, d);
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const PARS = `
    uniform sampler2D blast; varying vec4 vE; varying vec2 vS;
    vec3 blastAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(blast, (clamp(q + 0.5, 0.01, 0.99) + cell) / 8.0, dx, dy).rgb;
    }
    /**
     * Light of a black body. t is log radiance over 6.5 stops. Hue follows Planck's law
     * at 610, 550 and 465 nm; brightness is compressed to keep bloom in check.
     */
    vec3 blackbody(float t) {
      float k = clamp(t, 0.0, 1.1);
      float T = mix(1100.0, 2500.0, pow(min(k, 1.0), 2.0));
      vec3 l = vec3(0.61, 0.55, 0.465);
      vec3 e = -14388.0 / (l * T);
      vec3 hue = pow(0.61 / l, vec3(5.0)) * exp(e - e.x);
      return hue * 2.6 * exp2((k - 1.0) * 3.8) * smoothstep(0.08, 0.35, k);
    }`;

  const FRAG = `
      if (vE.w > 0.5) {
        float f0 = floor(vE.x), last = vE.x < 32.0 ? 31.0 : 63.0;
        // The first frames of the simulation are nearly perfect discs.
        float early = 1.0 - smoothstep(5.0, 12.0, mod(f0, 32.0));
        float ang = atan(vS.y, vS.x), seed = vD.w * 6.28318;
        float lump = sin(ang * 2.7 + seed) * 0.5 + sin(ang * 6.1 + seed * 2.4) * 0.32 + sin(ang * 11.0 - seed) * 0.18;
        vec2 q = vS + vS / max(length(vS), 0.02) * lump * early * 0.04;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        vec3 b = mix(blastAt(q, f0, dx, dy), blastAt(q, min(f0 + 1.0, last), dx, dy), fract(vE.x));
        if (max(abs(vS.x), abs(vS.y)) > 0.5) b = vec3(0.0, 0.5, 0.0);
        // Bite and feather only the rim, so the opening is not a hard circle.
        float cov = b.b;
        float fringe = smoothstep(0.92, 0.4, cov);
        cov *= mix(1.0, smoothstep(-0.25, 0.65, lump), fringe * early);
        cov *= mix(1.0, smoothstep(0.0, 0.38, b.b), early);
        float a0 = min(1.0, cov * (0.6 + 0.5 * cov) * vCol.a) * smoothstep(0.0, 1.0, vH) * (1.0 - vD.x);
        vec4 ws = vec4(0.0);
        if (vD.x > 0.0) {
          ws = wispSmoke();
          if (max(abs(vR.x), abs(vR.y)) > 0.52) ws.a = 0.0;
        }
        float a1 = ws.a * vD.x, a = a0 + a1;
        if (a < 0.004) discard;
        float expo = vC.z, rel = b.g - 0.5;
        // Same exposure as the wisps that follow, with the simulation's own self-shadowing.
        float lit = clamp(0.5 + rel * 1.5 + vQ.y * 0.12, 0.0, 1.0);
        vec3 light = ambCol * (0.7 + vUp * 0.4) * (0.7 + expo * 0.55) * (1.0 + rel * 1.3) + sunCol * lit * (0.25 + expo * expo * 1.9);
        light += sunCol * vAhead * (1.2 - b.b * 0.8) * vK.z * 0.8;
        vec3 col = vCol.rgb * light;
        // Fire inside the blast lights the soot facing it.
        vec2 inward = -vC.xy / max(length(vC.xy), 0.3);
        float face = clamp(0.55 + dot(vQ, inward) * 0.7 + rel * 1.6, 0.0, 1.4);
        col += vec3(1.0, 0.3, 0.06) * vE.y * face * (0.3 + vCol.r * 3.0) * 0.3;
        // Hotter toward the heart of the whole blast.
        float heart = 1.0 - smoothstep(0.1, 1.5, length(vQ + vC.xy * 1.1));
        // Early frames are almost one temperature. Shading cuts folds into that white disc.
        float tt = b.r + rel * (0.05 + early * 0.75) + (vE.z - 1.0) * mix(0.4, 0.14, early) + (heart - 0.4) * 0.3 - (1.0 - cov) * (0.12 + early * 0.22);
        col = col * (1.0 - clamp(tt, 0.0, 1.0) * 0.7) + blackbody(tt * step(0.01, b.r));
        col = (col * a0 + ws.rgb * a1) / a;
        gl_FragColor = vec4(mix(col, fogCol, vK.w), min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  let tex = null, asked = false;
  /** Until the atlas arrives, and if it never does, blasts keep their old look. */
  function load(THREE, tries = 0) {
    if ((asked && !tries) || typeof document === 'undefined') return;
    asked = true;
    new THREE.TextureLoader().load('assets/fp/blast_fire.jpg', (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      tex = t;
    }, undefined, () => { if (tries < 5) setTimeout(() => load(THREE, tries + 1), 300 * (tries + 1)); });
  }

  /**
   * Choose which of the burning puffs from `first` on carry a lobe. `at` is [x, z, pull, span, front, skip]:
   * how far lobes are drawn in toward the hub, how long they play, how far forward
   * they sort and how many frames they skip. Draws no random numbers.
   */
  function cast(list, first, every, scale, glow, at) {
    let n = 0;
    for (let i = first; i < list.length; i++) {
      const p = list[i];
      if (!p.o || !p.heat || !p.wispy) continue;
      p.lobe = n % every === 0 ? scale : -1;
      p.glow = glow;
      p.hub = at || null;
      n++;
    }
  }

  D.FPBlastFire = { DECL_V, VERT, PARS, FRAG, load, cast, get asked() { return asked; }, get tex() { return tex; } };
})(typeof window !== 'undefined' ? window : globalThis);
