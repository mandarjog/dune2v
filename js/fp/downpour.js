/* global Dune2 */
/**
 * A downpour seen from a tank: rain with depth, from soft out-of-focus drops near the eye to a
 * fine far veil, swept along in sheets and lit by the storm cloud and lightning behind it.
 * Also the water that stands in the hollows of soaked sand and mirrors the sky (used by terrain.js).
 * Other views keep the rain and wet ground of rain.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // ---------- falling rain ----------
  // Volumes of drops, far to near: count, width and height of the box in meters, share of the box
  // set ahead of the eye, exposure in seconds, opacity, least width in pixels, distances over which it fades in.
  const LAYERS = [
    { n: 6000, box: [230, 64], ahead: 0.36, lift: 0.3, expo: 0.17, alpha: 0.17, px: 2.2, fade: [45, 80] },
    { n: 5500, box: [96, 40], ahead: 0.33, lift: 0.24, expo: 0.11, alpha: 0.3, px: 2.3, fade: [14, 28] },
    { n: 4200, box: [36, 24], ahead: 0.32, lift: 0.22, expo: 0.075, alpha: 0.6, px: 2.6, fade: [3, 7] },
    { n: 200, box: [11, 10], ahead: 0.3, lift: 0.08, expo: 0.1, alpha: 0.2, px: 5.0, fade: [1.4, 3.0] },
  ];
  const f = (v) => (+v).toFixed(4);
  const pick = (fn) => LAYERS.slice(0, -1).reduceRight((acc, L, i) => `(L < ${f(i + 0.5)} ? ${fn(L)} : ${acc})`, fn(LAYERS[LAYERS.length - 1]));

  const H2 = `vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }`;

  // uGust: wind direction (xy), how far the sheets have travelled, clock.
  // uBolt: way toward the strike (xy), its light, turn of the cloud deck. uAir: light of the haze.
  // uTune: opacity, exposure, strength of the sheets, defocus of near drops.
  // uTune2: weight of the farthest drops, weight of drops against the sky.
  const VERT = `attribute vec4 seed;
    uniform vec3 vel; uniform vec3 move; uniform vec3 fell; uniform vec4 uGust; uniform vec4 uBolt; uniform vec4 uTune; uniform vec2 uTune2;
    uniform float rain; uniform float px; uniform float hasDeck; uniform vec3 color; uniform vec3 uAir;
    uniform sampler2D noise; uniform sampler2D deck;
    varying vec2 vUv; varying vec4 vC; varying vec2 vS;
    ${H2}
    void main(){
      float L = floor(seed.w), r = fract(seed.w);
      vec3 box = ${pick((l) => `vec3(${f(l.box[0])}, ${f(l.box[1])}, ${f(l.box[0])})`)};
      vec2 place = ${pick((l) => `vec2(${f(l.ahead)}, ${f(l.lift)})`)};
      vec3 look = ${pick((l) => `vec3(${f(l.expo)}, ${f(l.alpha)}, ${f(l.px)})`)};
      vec2 fade = ${pick((l) => `vec2(${f(l.fade[0])}, ${f(l.fade[1])})`)};
      bool nearL = L > 2.5;
      vec2 r2 = h2(seed.xy * 91.7 + r * 13.0), r3 = h2(seed.yz * 57.3 + 4.1), r4 = h2(seed.zx * 73.1 + 9.7);
      float size = r2.x * r2.x;
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      vec2 ahead = fwd.xz / max(length(fwd.xz), 0.3);
      vec3 mid = cameraPosition + vec3(ahead.x, 0.0, ahead.y) * box.x * place.x + vec3(0.0, box.y * place.y, 0.0);
      float k = 0.8 + 0.4 * size + 0.12 * (r3.x - 0.5);
      vec3 lean = vec3(r3.x - 0.5, 0.0, r3.y - 0.5) * (0.7 + 1.3 * (1.0 - size));
      vec3 v = vel * k + lean;
      vec3 q = mod(seed.xyz * box + fell * k + lean * uGust.w - mid, box) - box * 0.5;
      vec3 p = mid + q;
      vec3 to = p - cameraPosition;
      float dist = length(to);
      vec3 dir = to / max(dist, 1e-3);
      vec3 e = 0.5 - abs(q / box);
      float A = smoothstep(0.0, 0.16, min(e.x, min(e.y, e.z))) * smoothstep(r - 0.1, r, rain * 1.1) * smoothstep(fade.x, fade.y, dist);
      vec4 a = viewMatrix * vec4(p, 1.0);
      if (A < 0.01 || a.z > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vUv = vec2(0.0); vC = vec4(0.0); vS = vec2(0.0); return; }

      // Sheets of heavier rain travel with the wind, leaning as they fall.
      vec2 w2 = uGust.xy;
      float along = dot(p.xz, w2) + p.y * 0.35 - uGust.z, across = dot(p.xz, vec2(-w2.y, w2.x));
      float s1 = textureLod(noise, vec2(along / 110.0, across / 160.0), 1.0).r;
      float s2 = textureLod(noise, vec2(along / 34.0 + 0.37, across / 44.0 + uGust.w * 0.004), 1.0).r;
      float sheet = smoothstep(0.36, 0.66, s1 * 0.55 + s2 * 0.45);
      float thick = mix(1.0, 0.35 + 1.2 * sheet, uTune.z);
      // In the lulls between sheets fewer drops fall.
      A *= smoothstep(r4.x - 0.2, r4.x, thick * 0.8 + 0.15);
      vec3 sway = vec3(w2.x, 0.0, w2.y) * (sheet - 0.45) * 2.2;

      float sight = smoothstep(1.8, 4.0, projectionMatrix[1][1]);
      float expo = look.x * uTune.y * (0.6 + 1.0 * r4.y + 0.3 * size) * (1.0 - 0.4 * sight) * (1.0 - 0.3 * smoothstep(4.0, 6.4, projectionMatrix[1][1]));
      vec3 tail = p - (v + sway - move) * expo;
      vec4 c = viewMatrix * vec4(tail, 1.0);
      vec4 b = mix(a, c, position.y + 0.5);
      vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
      ax = length(ax) > 1e-5 ? normalize(ax) : vec2(0.0, 1.0);
      float d = max(-b.z, 0.05);
      float pix = d * px / projectionMatrix[1][1];
      // Keep the same weight on dense screens.
      float res = mix(1.0, clamp(0.00222 / px, 1.0, 2.5), 0.75);
      float real = 0.006 * (0.6 + 1.4 * size);
      float wpx = look.z * res * (0.9 + 0.4 * size);
      // Drops close to the lens fall out of focus.
      float blur = nearL ? (1.0 - smoothstep(2.0, 9.0, dist)) : 0.0;
      wpx += blur * 14.0 * res * uTune.w * (0.6 + 0.8 * r3.y);
      float w = max(real, pix * wpx);
      b.xy += vec2(-ax.y, ax.x) * position.x * w;

      // Most drops are faint; a few catch the light.
      float glint = nearL ? 0.6 + 0.6 * r2.y : 0.28 + 1.9 * r2.y * r2.y * r2.y + 0.4 * size;
      A *= look.y * uTune.x * glint * thick * mix(1.0, 0.75, blur);
      if (L < 0.5) A *= uTune2.x;

      // A drop gathers light from the whole sky around it, most from the cloud behind.
      float y = max(dir.y, 0.12);
      float L1 = 1.0;
      if (hasDeck > 0.5) {
        vec2 uv = vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5 + uBolt.w, asin(min(y, 1.0)) / 1.5707963);
        L1 = clamp(textureLod(deck, uv, 6.0).r * 4.0, 0.5, 1.8);
      }
      float up = smoothstep(0.02, 0.3, dir.y);
      vec3 col = color * mix(1.0, 0.75 + 0.3 * L1, 0.8);
      // Far drops sink into the haze; against bright cloud drops lose contrast.
      col = mix(col, uAir * 1.4 + color * 0.3, (1.0 - step(1.5, L)) * (L < 0.5 ? 0.6 : 0.25));
      A *= mix(1.0, uTune2.y * mix(1.25, 0.6, smoothstep(0.7, 1.5, L1)), up);
      A *= 1.0 - (nearL ? 1.0 : 0.15) * sight;
      A *= mix(0.6, 1.0, smoothstep(0.1, 0.8, rain));
      // Even the brightest drop stays see-through.
      float cap = nearL ? 0.2 : 0.62;
      A = cap * (1.0 - exp(-A / cap * 1.15));
      if (uBolt.z > 0.001) {
        // Lightning shines through the drops in front of it.
        float toB = max(dot(normalize(dir.xz + 1e-4), uBolt.xy), 0.0);
        float thru = toB * toB * toB;
        col += vec3(0.62, 0.68, 1.0) * uBolt.z * (0.3 + 0.7 * thru) * (0.6 + 0.8 * r2.y);
        if (!nearL) A *= 1.0 + uBolt.z * 0.3 * thru;
      }
      vC = vec4(col, A);
      vS = vec2(blur, r3.x * 40.0 + r4.y * 7.0);
      vUv = position.xy + 0.5;
      gl_Position = A > 0.004 && c.z < -0.1 && a.z < -0.1 ? projectionMatrix * b : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const FRAG = `varying vec2 vUv; varying vec4 vC; varying vec2 vS;
    void main(){
      float x = (vUv.x - 0.5) * 2.0;
      float across = exp(-x * x * mix(3.6, 5.0, vS.x)) * (1.0 - x * x);
      // The smear of a falling drop over one exposure: long soft ends, a little heavier at the head.
      float ramp = mix(0.32, 0.62, vS.x);
      float along = smoothstep(0.0, ramp * 0.8, vUv.y) * (1.0 - smoothstep(max(0.2, 1.0 - ramp * 1.5), 1.0, vUv.y));
      along *= mix(1.1, 0.75, vUv.y);
      // Drops wobble as they fall, which beads the streak.
      float bead = 1.0 - (1.0 - vS.x) * 0.22 * (0.5 + 0.5 * sin(vUv.y * (9.0 + fract(vS.y) * 12.0) + vS.y));
      gl_FragColor = vec4(vC.rgb, clamp(vC.a * across * along * bead * 1.15, 0.0, 1.0));
    }`;

  function seeds() {
    const n = LAYERS.reduce((s, l) => s + l.n, 0), out = new Float32Array(n * 4);
    let sd = 9173, i = 0;
    const rnd = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
    LAYERS.forEach((l, L) => { for (let j = 0; j < l.n; j++, i += 4) { out[i] = rnd(); out[i + 1] = rnd(); out[i + 2] = rnd(); out[i + 3] = L + rnd() * 0.999; } });
    return out;
  }

  // ---------- soaked ground ----------
  // uSoak: on, strength of the sheen, how far the water reaches, balance of brightness.
  // uSoak2: contrast of the mirrored cloud, damp sheen over all soaked sand, darkening under water, flattening of ripples.
  const SOAK_U = { uSoak: { value: new Float32Array([1, 1.3, 0.05, 0.0]) }, uSoak2: { value: new Float32Array([1.3, 0.1, 0.3, 0.3]) } };
  const SOAK_HEAD = `
    uniform vec4 uSoak; uniform vec4 uSoak2;
    float soakOn = 0.0, soakFilm = 0.0, soakDeep = 0.0, soakSand = 0.0, soakFar = 0.0;
    // The storm deck seen in standing water, near 1 on average. blur softens it.
    float soakCloud(vec3 R, vec2 at, float blur) {
      vec2 q = R.xz / (max(R.y, 0.0) + 0.22) + at * 0.004;
      float c = pn(q * 1.3 + 400.0) * 0.62 + pn(q * 3.4 + 170.0) * 0.38;
      c = clamp((c - 0.5) * 3.8 * uSoak2.x, -1.0, 1.0);
      // Low over the horizon the ranges and the haze close in.
      return mix(0.95, 1.08 + c * mix(0.6, 0.35, blur), smoothstep(0.02, 0.16, R.y));
    }
    // Light of the sky in direction R, with the flash lying along the water under the strike.
    vec3 soakSky(vec3 R, float cl, float blur) {
      vec3 sky = uWetSky.rgb * cl * mix(vec3(0.92, 0.98, 1.1), vec3(1.05, 1.01, 0.96), smoothstep(0.6, 1.5, cl));
      if (uWet.w > 0.001) {
        vec2 b = normalize(uWetBolt.xy + 1e-4), rh = normalize(R.xz + 1e-4);
        float near = max(dot(rh, b), 0.0);
        float streak = pow(near, mix(40.0, 10.0, blur)) * (1.0 - smoothstep(0.2, 0.7, R.y));
        sky += vec3(0.62, 0.7, 1.0) * uWet.w * (0.08 + 0.3 * pow(near, 6.0) * cl + 0.9 * streak);
      }
      return sky;
    }
    float soakF(vec3 V, vec3 N, float lo, float hi) {
      float m = 1.0 - clamp(dot(N, V), 0.0, 1.0), m2 = m * m;
      return mix(lo, hi, m2 * m2 * mix(m, 1.0, 0.5));
    }`;
  // Inside the wet block of the terrain shader, after the shared wet look is worked out.
  // Only the tank view's own frame is drawn with gSun.w set.
  const SOAK_BODY = `
    #if defined( USE_FOG ) && defined( FOG_EXP2 )
    if (gSun.w > 0.0 && uSoak.x > 0.0) {
      soakOn = 1.0;
      soakSand = (1.0 - hard) * (1.0 - 0.75 * wSp) * (1.0 - apronK) * (1.0 - pit);
      float foot = max(length(gWx), length(gWy));
      soakFar = smoothstep(0.05, 0.4, foot);
      if (soakSand > 0.0) {
        float rise = smoothstep(0.3, 1.0, wet), on = soakSand * smoothstep(0.0, 0.25, rise);
        float hold = 1.0 - smoothstep(0.03, 0.14, slope);
        // Water gathers in the troughs between swells and in smaller hollows.
        float dip = pn(wp * 0.16 + 613.0) - 0.5;
        float hollow = 0.3 - (basin * 0.6 + 0.1 + (pA - 0.5) * 0.5 + dip * 0.75 + (mottle - 0.5) * 0.45) + uSoak.z;
        float lvl = clamp(hollow * 2.0 + 0.4, 0.0, 1.0) * hold;
        lvl = lvl * rise - (1.0 - rise) * 0.3;
        float rip = clamp(sH, -2.0, 2.0) * (1.0 - soakFar);
        // It fills the troughs of the ripples first and drowns their crests last.
        float depth = lvl * 2.6 - 1.75 - rip * 0.95;
        float edgeW = mix(0.55, 1.3, soakFar);
        soakFilm = smoothstep(-edgeW, edgeW, depth) * on;
        soakDeep = smoothstep(0.4, 1.5, depth) * on;
        float margin = smoothstep(-1.6, -0.2, depth) * on;
        // Soaked sand loses some of its dry warmth; under standing water it is darker still.
        float l0 = dot(col, vec3(0.3, 0.55, 0.15));
        vec3 c1 = mix(col, vec3(l0), 0.1 + 0.1 * soakFilm) * (1.0 + uSoak.w) * (1.0 - uSoak2.z * (0.25 * margin + 0.8 * soakFilm));
        col = mix(col, c1, wet * soakSand);
        gNrm = normalize(mix(gNrm, vec3(0.0, 0.0, 1.0), soakDeep * uSoak2.w));
        if (dist < 24.0 && uWet.y > 0.0 && soakDeep > 0.05) {
          wetRing = (wetRings(wp, 0.7, 0.0) + wetRings(wp, 1.0, 3.3)) * (1.0 - smoothstep(10.0, 24.0, dist));
        }
      }
    }
    #endif`;
  const SOAK_LIGHT = `
    if (soakOn > 0.0) {
      vec3 ring = uWetSky.rgb * wetRing * (1.0 + uWet.w * 2.0);
      vec3 sandAdd = vec3(0.0), hardAdd = vec3(0.0);
      if (soakSand > 0.0) {
        // The film follows the swells and a little of the ripples.
        vec3 Nf = normalize(mix(normalize(vWNrm), soakN, mix(0.7, 0.2, max(soakFar, soakDeep * 0.6))));
        Nf = normalize(mix(Nf, vec3(0.0, 1.0, 0.0), 0.5 * soakDeep));
        vec3 R = reflect(-V, Nf); R.y = abs(R.y);
        float blur = mix(1.0, mix(0.7, 0.2, soakDeep), soakFilm);
        vec3 sky = soakSky(R, soakFilm > 0.0 ? mix(1.0, soakCloud(R, vWPos.xz, blur), min(1.0, soakFilm * 3.0)) : 1.0, blur);
        // Once the storm has passed the brighter sky is held back.
        sky *= mix(0.7, 1.0, smoothstep(0.0, 0.6, uWet.y));
        float F = mix(soakF(V, Nf, 0.02, 0.5) * uSoak2.y * uWet.x, soakF(V, Nf, 0.05, 0.58) * uSoak.y * mix(0.9, 1.1, soakDeep), soakFilm);
        // Thin water over sand takes a little of its color.
        sky *= mix(vec3(1.1, 1.0, 0.88), vec3(1.03, 1.0, 0.96), soakDeep);
        sandAdd = sky * F + ring * soakDeep * 0.4;
      }
      if (soakSand < 1.0) {
        hardAdd = film * (0.8 + 0.5 * smoothstep(0.3, 0.7, pA));
        if (wetPool > 0.001) {
          vec3 Np = normalize(mix(wetN, vec3(0.0, 1.0, 0.0), 0.5));
          vec3 R = reflect(-V, Np); R.y = abs(R.y);
          float blur = 0.1 + 0.4 * soakFar;
          vec3 pool2 = soakSky(R, soakCloud(R, vWPos.xz, blur), blur) * soakF(V, Np, 0.1, 0.95) * 1.15 + uWetSky.rgb * 0.1 + ring * 0.5;
          hardAdd = mix(hardAdd, pool2, wetPool);
        }
      }
      add = mix(hardAdd, sandAdd, soakSand);
    }`;

  // three.js draws on Math.random for its ids. Building this layer leaves that stream alone,
  // so the dust laid out after it stays where it was.
  function create(THREE, group, noise, aim) {
    const shared = Math.random;
    let sd = 77;
    Math.random = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
    try { return build(THREE, group, noise, aim); } finally { Math.random = shared; }
  }

  function build(THREE, group, noise, aim) {
    const base = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const sd = seeds();
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(sd, 4));
    geo.instanceCount = sd.length / 4;
    const U = {
      vel: { value: new THREE.Vector3(0, -11, 0) }, move: { value: new THREE.Vector3() }, fell: { value: new THREE.Vector3() },
      uGust: { value: new THREE.Vector4(1, 0, 0, 0) }, uBolt: { value: new THREE.Vector4(1, 0, 0, 0) },
      uTune: { value: new THREE.Vector4(1.15, 1, 1, 1) }, uTune2: { value: new THREE.Vector2(1, 0.52) },
      rain: { value: 0 }, px: { value: 2 / 900 }, hasDeck: { value: 0 },
      color: { value: new THREE.Color(0.42, 0.46, 0.54) }, uAir: { value: new THREE.Color(...((D.FPRain && D.FPRain.GLOOM) || [0.13, 0.145, 0.17])) },
      noise: { value: noise }, deck: { value: noise },
    };
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
    mesh.name = 'downpour';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = false;
    const buf = new THREE.Vector2();
    mesh.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); U.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900); };
    group.add(mesh);
    const last = new THREE.Vector3(), v = new THREE.Vector3();
    let had = false;

    const api = {
      U, mesh, soak: SOAK_U,
      off: false, // true hands rain and wet ground back to the shared look
      /** Returns true when this layer draws the falling rain. */
      update(s, cam, on, dt) {
        SOAK_U.uSoak.value[0] = api.off ? 0 : 1;
        const r = s.rain || 0;
        mesh.visible = on && !api.off && r > 0.01;
        if (!mesh.visible) { had = false; return false; }
        dt = dt || 0;
        const wind = 2.5 + 1.5 * r;
        U.vel.value.set(s.dir.x * wind, -11, s.dir.y * wind);
        U.fell.value.addScaledVector(U.vel.value, dt);
        const g = U.uGust.value;
        g.set(s.dir.x, s.dir.y, g.z + dt * 7, g.w + dt);
        U.rain.value = r;
        if (had && dt > 0) {
          v.subVectors(cam, last).divideScalar(dt);
          if (v.length() < 200) U.move.value.lerp(v, 1 - Math.exp(-dt * 6));
        } else if (!had) U.move.value.set(0, 0, 0);
        if (dt > 0 || !had) last.set(cam.x, cam.y, cam.z), (had = true);
        const deck = D.FPThunder && D.FPThunder.deck ? D.FPThunder.deck() : null;
        U.deck.value = deck || noise;
        U.hasDeck.value = deck ? 1 : 0;
        U.uBolt.value.set(aim.x, aim.z, s.flash || 0, ((s.clock || 0) * 0.0008) % 1);
        return true;
      },
      hide() { mesh.visible = false; had = false; },
    };
    return api;
  }

  D.FPDownpour = { create, LAYERS, seeds, soakU: SOAK_U, soakHead: SOAK_HEAD, soakBody: SOAK_BODY, soakLight: SOAK_LIGHT };
})(typeof window !== 'undefined' ? window : globalThis);
