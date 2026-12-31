/* global Dune2 */
/**
 * The world as seen from the ornithopter: the command view's own terrain, armies
 * and sandworms, dressed for a free camera that skims the dunes or climbs to 260 m.
 * Everything here is swapped in for the flight and undone on landing, so the
 * command view and the vehicle view are left exactly as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const T = 10;
  const REACH = 3000; // meters of desert beyond the map
  const SHADOW_R = 230;
  const FAR_UNITS = 700, FAR_BUILT = 1100;

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => {
    const t = sat((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  // Presentation randomness stays out of the game's stream while preparing.
  let seed = 0x2468ace;
  const prand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = prand;
    try { return fn(); } finally { Math.random = r; }
  }

  // ---------- aerial perspective, shared by ground, sky and mountains ----------
  const AIR_GLSL = `
    uniform vec3 uAir; uniform vec3 uAirGlow; uniform vec3 uAirSun; uniform vec4 uAirK; // x: exp2 density, y: linear density, z: glow, w: full haze distance
    vec3 airGlow(vec3 d){
      float s = max(dot(d, uAirSun), 0.0);
      vec2 h = normalize(d.xz + 1e-5), hs = normalize(uAirSun.xz + 1e-5);
      float w = max(dot(h, hs), 0.0);
      return uAirGlow * uAirK.z * (pow(w, 3.0) * 0.35 + pow(s, 8.0) * 0.5);
    }
    uniform vec4 uFar; // x: share of the far air cleared in fair weather, y: where the ranges stand, z: how much the air thins with height
    float airDepth(float d){
      float k = uAirK.x * d;
      return 1.0 - exp(-(k * k + uAirK.y * d));
    }`;

  const FIELD_GLSL = `
    uniform sampler2D tOut; uniform vec4 uOut; uniform vec2 uEdge;
    vec4 outAt(vec2 p){ return textureLod(tOut, (p - uOut.xy) * uOut.zw, 0.0); }
    // How far the ground beyond the map has given way to the outer desert.
    float giveWay(vec2 p){
      vec2 o = max(-p, p - uEdge);
      float e = max(o.x, o.y);
      if (e < 18.0) return 0.0;
      float n = textureLod(tN, p / 310.0, 0.0).r - 0.5;
      return smoothstep(32.0, 90.0, e + n * 50.0 * (1.0 - smoothstep(70.0, 96.0, e)) * smoothstep(18.0, 40.0, e));
    }`;

  const HEAD = AIR_GLSL + FIELD_GLSL + `
    uniform sampler2D tVeil; uniform float uVeil; uniform float uClock;
    const vec2 OWD = vec2(0.86, 0.51);
    float gFoot; vec2 odx, ody;
    vec4 tap(float L, vec2 uv, vec2 dx, vec2 dy){ return textureGrad(tA, vec3(uv, L), dx, dy); }
    vec2 tapN(float L, vec2 uv, vec2 dx, vec2 dy){ return textureGrad(tB, vec3(uv, L), dx, dy).xy * 2.0 - 1.0; }
    // Rock face projected from both sides, so walls seen side-on keep their grain.
    void face(vec3 w, vec3 n, vec3 ddx, vec3 ddy, float sc, out vec4 a, out vec3 dn){
      vec2 k = pow(abs(n.xz) + 1e-3, vec2(4.0)); k /= k.x + k.y;
      vec2 ux = w.zy / sc, uz = w.xy / sc;
      vec4 ax = tap(4.0, ux, ddx.zy / sc, ddy.zy / sc), az = tap(4.0, uz, ddx.xy / sc, ddy.xy / sc);
      vec2 nx = tapN(4.0, ux, ddx.zy / sc, ddy.zy / sc), nz = tapN(4.0, uz, ddx.xy / sc, ddy.xy / sc);
      a = ax * k.x + az * k.y;
      dn = vec3(0.0, nx.y, nx.x) * k.x + vec3(nz.x, nz.y, 0.0) * k.y;
    }
    // Photographed wind ripples laid across the prevailing wind. xy: normal offset, z: tone.
    vec3 ripples(vec2 p, vec2 wp, vec4 n1, vec4 n2, float crest){
      const mat2 M = mat2(0.9511, 0.3089, -0.3089, 0.9511);
      vec2 perp = vec2(-OWD.y, OWD.x);
      vec2 a = vec2(dot(odx, OWD), dot(odx, perp)), b = vec2(dot(ody, OWD), dot(ody, perp));
      const vec2 C = vec2(220.0, 300.0);
      float wide = textureGrad(tN, wp / C + 0.1, a / C, b / C).g;
      float amp = (0.35 + 0.65 * smoothstep(0.35, 0.65, wide)) * (1.0 - crest * 0.5);
      vec3 o = vec3(0.0);
      if (gFoot < 1.2) {
        // Two unrelated patches of the same photograph, so no repeat shows.
        vec2 uv = M * p / 40.0, dx = M * odx / 36.0, dy = M * ody / 36.0;
        float t = smoothstep(0.42, 0.58, n2.r * 0.6 + n1.r * 0.4);
        vec2 n = vec2(0.0); float v = 0.0;
        if (t < 1.0) { n = tapN(0.0, uv, dx, dy) * (1.0 - t); v = (tap(0.0, uv, dx, dy).r - 0.5) * (1.0 - t); }
        if (t > 0.0) { n += tapN(0.0, uv + 0.43, dx, dy) * t; v += (tap(0.0, uv + 0.43, dx, dy).r - 0.5) * t; }
        float fade = 1.0 - smoothstep(0.5, 1.2, gFoot);
        o = vec3(transpose(M) * vec2(n.x, -n.y) * 0.55, v * 0.25) * amp * fade;
      }
      // Broader swells combed by the same wind carry the form out where ripples vanish.
      float far = smoothstep(0.1, 1.5, gFoot);
      if (far > 0.0) {
        vec2 suv = M * p / 380.0;
        vec2 sn = tapN(0.0, suv + n1.rg * 0.02, M * odx / 300.0, M * ody / 300.0);
        o.xy += transpose(M) * vec2(sn.x, -sn.y) * 0.14 * far * (0.5 + wide);
      }
      return o;
    }
    vec3 cliffTone(float y, vec4 n1, vec4 n2, float foot){
      float strata = mix(sin(y * 1.7 + n2.r * 6.0) * 0.5 + 0.5, 0.5, smoothstep(0.4, 1.4, foot));
      return mix(vec3(0.13, 0.085, 0.06), vec3(0.25, 0.16, 0.105), strata * 0.6 + n1.r * 0.4);
    }`;

  // The desert past the map. Ground near the seam and far away share this one surface.
  const OUTER = `
    void outerSurf(vec3 w, vec3 n, float rock, vec3 ddx, vec3 ddy, out vec3 col, out vec3 N, out float rough){
      vec2 p = w.xz;
      vec4 n1 = textureGrad(tN, p / 410.0, odx / 410.0, ody / 410.0);
      vec4 n2 = textureGrad(tN, p / 97.0 + 0.37, odx / 97.0, ody / 97.0);
      vec4 nb = textureGrad(tN, p / 2300.0 + 0.11, odx / 2300.0, ody / 2300.0);
      const mat2 R = mat2(0.8628, 0.5055, -0.5055, 0.8628);
      vec2 wp = vec2(dot(p, OWD), dot(p, vec2(-OWD.y, OWD.x)));
      vec3 rp = ripples(p, wp, n1, n2, 0.0);
      vec2 dn = rp.xy;
      col = uSand * (0.88 + 0.24 * n1.r) * (0.95 + 0.1 * n2.g);
      col = mix(col, col * vec3(1.06, 0.97, 0.9), smoothstep(0.4, 0.7, n1.g));
      float streak = textureGrad(tN, vec2(wp.x / 900.0, wp.y / 420.0) + 0.2, vec2(dot(odx, OWD), dot(odx, vec2(-OWD.y, OWD.x))) / vec2(900.0, 420.0), vec2(dot(ody, OWD), dot(ody, vec2(-OWD.y, OWD.x))) / vec2(900.0, 420.0)).r;
      col *= (1.0 + rp.z) * 0.97 * (0.94 + 0.12 * smoothstep(0.3, 0.7, streak));
      col = mix(col, col * vec3(1.04, 0.95, 0.88), smoothstep(0.45, 0.7, nb.r) * 0.6);
      N = n + vec3(dn.x, 0.0, dn.y);
      rough = 1.0;
      float m = rock + (n2.r - 0.5) * 0.5 + (n1.g - 0.5) * 0.4;
      if (m > 0.15) {
        float up = smoothstep(0.72, 0.95, n.y);
        vec4 a = vec4(0.5); vec3 fn = vec3(0.0);
        if (up < 0.99) face(w, n, ddx, ddy, 24.0, a, fn);
        vec2 ruv = R * p / 26.0, rx = R * odx / 26.0, ry = R * ody / 26.0;
        // A second, broader scale hides repeats across the wide plateaus.
        vec2 buv = p.yx / 137.0;
        vec4 broad = tap(1.0, buv, odx.yx / 137.0, ody.yx / 137.0);
        vec2 bn2 = tapN(1.0, buv, odx.yx / 137.0, ody.yx / 137.0);
        vec4 top = mix(tap(2.0, ruv, rx, ry), broad, 0.4);
        vec2 tn = transpose(R) * (tapN(2.0, ruv, rx, ry) * vec2(1.0, -1.0)) + vec2(-bn2.y, bn2.x) * 0.8;
        a = mix(a, top, up);
        // Bedding runs level through every butte.
        float bed = textureGrad(tN, vec2(w.y / 70.0 + n1.g * 0.08, p.x / 1500.0), vec2(ddx.y / 70.0, 0.0), vec2(ddy.y / 70.0, 0.001)).r;
        vec3 cc = cliffTone(w.y, n1, n2, gFoot * 1.5) * mix(0.65 + 0.8 * bed, 0.85 + 0.3 * broad.r, up);
        cc *= clamp(1.0 + (a.r - 0.5) * 1.6, 0.4, 1.8);
        cc = mix(cc, uSand * 0.62, up * (0.15 + 0.45 * smoothstep(0.4, 0.65, n1.r * 0.6 + n2.g * 0.4)));
        float cm = smoothstep(0.4, 0.52 + gFoot * 0.05, m + (a.g - 0.5) * 0.5);
        col = mix(col, mix(col, cc * 1.1, 0.35), smoothstep(0.1, 0.45, m) * 0.7);
        col = mix(col, cc, cm);
        N = mix(N, n + mix(fn, vec3(tn.x, 0.0, tn.y), up) * 1.4, cm);
        rough = mix(rough, 0.93, cm);
      }
    }`;

  const TAIL = `{
      vec3 c = gl_FragColor.rgb;
      if (uVeil > 0.0) {
        // Unscouted country lies under a dull veil of drifting dust.
        vec2 p = vW.xz;
        float haze = texture2D(tN, p / 520.0 + vec2(uClock * 0.004, uClock * 0.002)).r;
        float v = texture2D(tVeil, (p + (haze - 0.5) * 50.0) / uMap).r * uVeil;
        float l = dot(c, vec3(0.3, 0.55, 0.15));
        vec3 dull = mix(vec3(l), c, 0.6) * vec3(0.74, 0.74, 0.78);
        dull = mix(dull, uAir * (0.55 + haze * 0.4), 0.2);
        c = mix(c, dull, v);
      }
      vec3 ray = vW - cameraPosition;
      float d = length(ray); ray /= max(d, 1e-3);
      float edge = max(max(-vW.x, vW.x - uMap.x), max(-vW.z, vW.z - uMap.y));
      // The air thins with height, so a high view stays clear.
      float thinAir = mix(1.0, 0.6, smoothstep(40.0, 260.0, cameraPosition.y) * (1.0 - smoothstep(0.0012, 0.003, uAirK.x)));
      float dd = d * mix(thinAir, 1.0, smoothstep(300.0, 1500.0, d));
      vec3 fs;
      if (edge > 0.0) {
        // Beyond the field the far air stays clearer, so the country keeps its form out to the ranges.
        // The field itself, where the armies are, keeps the air it had.
        float out_ = smoothstep(0.0, 500.0, edge) * uFar.x;
        // Dust lies low.
        float f = airDepth(dd * (1.0 - out_ * 0.36) * (1.0 - uFar.z * out_ * smoothstep(15.0, 160.0, vW.y)));
        // What the cleared air no longer brightens, the sunlit country gives back.
        c *= 1.0 + out_ * (0.03 + 0.42 * f);
        float end = smoothstep(uFar.y * 0.6, uFar.y * 0.97, length(vW.xz - cameraPosition.xz));
        f = 1.0 - (1.0 - f) * (1.0 - max(end * end, smoothstep(uAirK.w * 0.8, uAirK.w, edge)));
        // Air scatters blue more than red on the way out.
        fs = f * mix(vec3(1.0), vec3(0.92, 1.0, 1.08), out_ * (1.0 - f));
      } else fs = vec3(airDepth(dd));
      gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);
    }`;

  function sub(src, pairs) {
    for (const [a, b] of pairs) {
      if (!src.includes(a)) console.warn('flyover: shader anchor missing', a);
      src = src.replace(a, b);
    }
    return src;
  }

  /** Dress a patched terrain material: soft shadow border and the shared veil. */
  function finish(m) {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      prev(sh);
      if (D.AirSmokeShade) sh.fragmentShader = D.AirSmokeShade.land(m.customProgramCacheKey(), sh.fragmentShader);
      let L = D.FP.debug().THREE.ShaderChunk.lights_fragment_begin;
      L = L.replace(/directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \][^\n]*) : 1\.0;/,
        `if ( directLight.visible && receiveShadow ) {
          vec2 se = abs(vDirectionalShadowCoord[ i ].xy / vDirectionalShadowCoord[ i ].w - 0.5) * 2.0;
          float sm = max(se.x, se.y);
          if (sm < 1.0) directLight.color *= mix($1, 1.0, smoothstep(0.75, 0.98, sm));
        }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', L)
        // Dry sand and stone throw little glare at a low camera.
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.45;');
    };
    return m;
  }

  const LIFT_V = FIELD_GLSL.replace('uniform vec2 uEdge;', 'uniform vec2 uEdge; uniform sampler2D tN;') + (D.AirLand && D.AirRim ? D.AirRim.TAME_V : D.AirLand ? D.AirLand.TAME_V : 'vec3 dropAt(vec2 p){ return vec3(0.0); } float held(vec2 p, float y){ return y; }') + `
    float gWay = 0.0; varying float vWay;`;
  const GROUND_V = `
    transformed.y = held(position.xz, transformed.y);
    gWay = giveWay(position.xz); vWay = gWay;
    if (gWay > 0.0) transformed.y = mix(transformed.y, outAt(position.xz).r, gWay);`;
  const STONE_V = `
    ${D.AirLand && D.AirRim ? D.AirRim.STONE_V : 'if (dropAt(position.xz).z > 0.01) transformed.y = -60.0;'}
    gWay = giveWay(position.xz); vWay = gWay;
    if (gWay > 0.0) {
      float under = textureLod(tRel0, churnUv(position.xz, uField), 0.0).r;
      float bury = smoothstep(0.3, 1.0, gWay + (textureLod(tN, position.xz / 120.0, 0.0).g - 0.5) * 0.8);
      transformed.y += (outAt(position.xz).r - under) * gWay - bury * 9.0;
    }`;

  function materials(THREE, U) {
    const S = D.CmdTerrain.shader;
    const make = (key, vh, vb, fh, fb, lift) => finish(S.patch(new THREE.MeshStandardMaterial({ roughness: 1 }), key, U, vh, vb, fh, fb, lift || '', TAIL));

    const setup = `vec3 wdx = dFdx(vW), wdy = dFdy(vW);
    odx = wdx.xz; ody = wdy.xz;
    gFoot = max(length(odx), length(ody));
    float soft = smoothstep(0.4, 3.0, gFoot);`;

    // ---- the map's own ground ----
    const gh = sub(S.groundHead, [
      ['if (f > 0.2) {', 'if (f > 0.2 && gFoot < 1.6) {'],
      ['float t = smoothstep(0.25, 0.85, f + (a2.r - a.r) * 0.25);', 'float t = smoothstep(0.25, 0.85, f + (a2.r - a.r) * 0.25) * (1.0 - smoothstep(1.0, 1.6, gFoot));'],
    ]);
    const gb = sub(S.groundBody, [
      ['vec2 p = vW.xz;', 'vec2 p = vW.xz;\n' + setup],
      ['gdx = dFdx(p); gdy = dFdy(p);', 'gdx = odx * 1.25; gdy = ody * 1.25;'],
      // Sandstone walls break up the stretched top-down projection.
      ['rn = bnn * 1.15;', `rn = bnn * 1.15 * (1.0 - soft * 0.5);
      float stw = (1.0 - smoothstep(0.55, 0.85, base.y));
      if (stw > 0.02 && gFoot < 3.0) {
        vec4 fa; vec3 fn; face(vW, base, wdx, wdy, 9.0, fa, fn);
        vec3 fc = rc * clamp(1.0 + (fa.r - 0.5) * 1.2, 0.4, 1.7) * mix(0.7, 1.05, smoothstep(0.1, 0.8, fa.g)) * (0.8 + 0.4 * n2.g);
        rcol = mix(rcol, fc, stw);
        rn = mix(rn, fn.xz, stw); wallY = fn.y * stw;
      }`],
      ['float rh = 0.0; float rmask = 0.0;', 'float rh = 0.0; float rmask = 0.0; float wallY = 0.0;'],
      ['rmask = smoothstep(-0.04, 0.04,', 'rmask = smoothstep(-0.04 - soft * 0.25, 0.04 + soft * 0.25,'],
      ['gmask = smoothstep(-0.08, 0.12,', 'gmask = smoothstep(-0.08 - soft * 0.25, 0.12 + soft * 0.25,'],
      ['gnn2 = gq * 1.4;', 'gnn2 = gq * 1.4 * (1.0 - soft * 0.6);'],
      ['surf(0.0, p, 30.0, 0.53, k + 2.0, sa, sn);', '// sand ripples come from ripples()'],
      ['float ph = wp.x / 2.4 + n1.g * 6.0 + n2.r * 1.6 + n3.r * 0.35;', 'vec3 rp = ripples(p, wp, n1, n2, crest);'],
      ['float rip = sin(ph * 6.2832);', 'float rip = rp.z * 8.0;'],
      ['float rk = (0.15 + 0.45 * smoothstep(0.35, 0.7, n1.g * 0.6 + n2.g * 0.5)) * (1.0 - crest * 0.7);', 'float rk = 0.0;'],
      ['vec2 ripp = WD * cos(ph * 6.2832 + 0.6) * 0.2 * rk;', 'vec2 ripp = rp.xy;'],
      ['sc *= 1.0 + (sa.r - 0.5) * 0.45 + rip * 0.025 * rk;', 'sc *= 1.0 + rp.z;\n      sc *= 0.94 + 0.12 * smoothstep(0.3, 0.7, texture2D(tN, vec2(wp.x / 900.0, wp.y / 420.0) + 0.2).r);'],
      ['col = sc; dn = sn * 0.7 +', 'col = sc; dn = 1.0 *'],
      ['sc *= 0.94 + crest * 0.14;', 'sc *= 0.9 + crest * 0.24;'],
      ['gR = mix(0.95, 0.78, rmask);', 'gR = mix(1.0, 0.95, rmask);'],
      ['vec3 spc = mix(thin, deep, thick);', 'vec3 spc = mix(thin, deep, thick);\n        spc = mix(vec3(dot(spc, vec3(0.33))), spc, 0.8) * 0.85;'],
      ['gR = mix(gR, 0.85, cm);', 'gR = mix(gR, 0.93, cm);'],
      ['float cover = smoothstep(0.22, 0.42, dep);', 'float cover = smoothstep(0.22 - soft * 0.12, 0.42 + soft * 0.12, dep);'],
      ['dn = mix(dn, vec2(cn.x, -cn.y) * 1.2 + ripp,', 'dn = mix(dn, vec2(cn.x, -cn.y) * 1.2 * (1.0 - soft * 0.6) + ripp,'],
      ['float gl = step(0.93, texture2D(tN, p / 53.0).b) * cover;', 'float gl = smoothstep(0.9, 0.96, texture2D(tN, p / 53.0).b) * cover * (1.0 - smoothstep(0.08, 0.25, gFoot));'],
      ['float strata = sin(vW.y * 1.7 + n2.r * 6.0) * 0.5 + 0.5;', 'float strata = mix(sin(vW.y * 1.7 + n2.r * 6.0) * 0.5 + 0.5, 0.5, smoothstep(0.4, 1.4, gFoot));'],
      ['vec4 cx = texture(tA, vec3(q.z, q.y * 1.0 - q.x * 0.2, 4.0));', 'vec3 qx = wdx / 20.0, qy = wdy / 20.0;\n      vec4 cx = tap(4.0, vec2(q.z, q.y - q.x * 0.2), qx.zy, qy.zy);'],
      ['vec4 cz = texture(tA, vec3(q.x, q.y - q.z * 0.2, 4.0));', 'vec4 cz = tap(4.0, vec2(q.x, q.y - q.z * 0.2), qx.xy, qy.xy);'],
      ['vec2 nx = texture(tB, vec3(q.z, q.y, 4.0)).xy * 2.0 - 1.0, nz = texture(tB, vec3(q.x, q.y, 4.0)).xy * 2.0 - 1.0;', 'vec2 nx = tapN(4.0, q.zy, qx.zy, qy.zy), nz = tapN(4.0, q.xy, qx.xy, qy.xy);'],
      ['vec2 cn = cny * w3.y + vec2(nx.y, nx.x) * w3.x + nz * w3.z;', 'vec2 cn = cny * w3.y + vec2(0.0, nx.x) * w3.x + vec2(nz.x, 0.0) * w3.z;'],
      ['float cm = smoothstep(0.3, 0.42,', 'float cm = smoothstep(0.3 - soft * 0.15, 0.42 + soft * 0.15,'],
      ['dn = mix(dn, cn * 1.5, cm);', 'dn = mix(dn, cn * 1.5, cm); wallY = mix(wallY, (nx.y * w3.x + nz.y * w3.z) * 1.3, cm);'],
      ['\n    }\n    if (uPits > 0.5 && G.a > 0.004) {', `
      // Beyond the shadow map, let the relief shade itself further out.
      if (cliff > 0.01) {
        float far1 = 1.0;
        for (int i = 1; i <= 4; i++) {
          float t = 10.0 + float(i) * 8.0;
          float hs = textureLod(tRel0, fu + dirT * t, 0.0).r;
          far1 = min(far1, clamp(1.0 - (hs - RL.r - rise * t) * (1.2 / sqrt(t)), 0.0, 1.0));
        }
        shadowT = min(shadowT, far1);
      }
    }
    if (uPits > 0.5 && G.a > 0.004) {`],
      ['gN = normalize(base + vec3(dn.x, 0.0, dn.y));', `gN = normalize(base + vec3(dn.x, wallY, dn.y));
    if (vWay > 0.0) {
      vec4 O = texture(tOut, (p - uOut.xy) * uOut.zw);
      vec3 oc, on; float orr;
      outerSurf(vW, normalize(vec3(O.b, sqrt(max(0.05, 1.0 - dot(O.ba, O.ba))), O.a)), O.g, wdx, wdy, oc, on, orr);
      float k = smoothstep(0.0, 0.8, vWay);
      diffuseColor.rgb = mix(diffuseColor.rgb, oc, k);
      gN = normalize(mix(gN, normalize(on), k));
      gR = mix(gR, orr, k);
      gSh = mix(gSh, 1.0, k);
      gE *= 1.0 - k;
    }`],
    ]);

    const ground = make('fly-ground', LIFT_V, '', HEAD + OUTER + gh + 'uniform sampler2D tRel0; varying float vWay;', gb, S.groundLift + GROUND_V);
    if (D.AirSpice) D.AirSpice.dress(ground);
    if (D.AirRuts) D.AirRuts.dress(ground);
    if (D.AirSink) D.AirSink.dress(ground);

    // ---- broken stone ----
    const sb = sub(S.stoneBody, [
      ['vec3 q = vW;', setup + '\n    vec3 q = vW;'],
      ['vec2 su = vec2((q.x + q.z * 0.7) / 14.0, -q.y / 10.0);', 'vec4 sideA; vec3 sideN; face(q, n, wdx, wdy, 12.0, sideA, sideN);'],
      ['vec4 a = mix(texture(tA, vec3(tu, L)), texture(tA, vec3(su, 4.0)), steep);', `const mat2 SR = mat2(0.877, 0.479, -0.479, 0.877);
    vec4 a = mix(tap(L, tu, SR * odx / 15.0, SR * ody / 15.0), sideA, steep);`],
      ['(texture(tB, vec3(tu, L)).xy * 2.0 - 1.0)', '(tapN(L, tu, SR * odx / 15.0, SR * ody / 15.0))'],
      ['vec2 nz = texture(tB, vec3(su, 4.0)).xy * 2.0 - 1.0;', ''],
      ['rc *= 1.0 + sin(q.y * 6.0 + a.g * 4.0) * 0.1 * steep;', 'rc *= 1.0 + sin(q.y * 2.5 + a.g * 4.0) * 0.1 * steep * (1.0 - smoothstep(0.2, 0.8, gFoot));'],
      ['gR = 0.82;', 'gR = 0.95;'],
      ['vec3(nz.x, nz.y, -nz.x) * steep * 0.8);', 'sideN * steep * 1.1);\n    gN = normalize(mix(normalize(gN), n, soft * 0.6));'],
    ]);
    const stone = make('fly-stone', 'attribute vec4 st; varying vec4 vSt;' + LIFT_V + 'uniform sampler2D tRel0;', 'vSt = st;', HEAD + S.stoneHead + 'varying float vWay;', sb, S.stoneLift + STONE_V);
    const sunk = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    sunk.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + S.churnHead + LIFT_V).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + S.groundLift + GROUND_V);
    };
    sunk.customProgramCacheKey = () => 'fly-sunk';
    const sunkStone = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    sunkStone.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>attribute vec4 st;' + S.churnHead + LIFT_V + 'uniform sampler2D tRel0;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' + STONE_V);
    };
    sunkStone.customProgramCacheKey = () => 'fly-sunk-stone';

    // ---- the desert beyond ----
    const outer = make('fly-outer', D.AirLand ? D.AirLand.SINK_V : '', '', HEAD + OUTER, setup + `
    vec4 O = texture2D(tOut, (vW.xz - uOut.xy) * uOut.zw);
    vec3 on = normalize(vec3(O.b, sqrt(max(0.05, 1.0 - dot(O.ba, O.ba))), O.a));
    vec3 oc; outerSurf(vW, on, O.g, wdx, wdy, oc, gN, gR);
    diffuseColor.rgb = oc; gE = vec3(0.0);`, D.AirLand ? D.AirLand.SINK : '');
    const loose = make('fly-loose', 'attribute vec4 st; varying vec4 vSt;', 'vSt = st;', HEAD + S.stoneHead, sb, '');
    const land = (key, vh, vb, fh, fb) => make(key, vh, vb, AIR_GLSL + 'uniform sampler2D tVeil; uniform float uVeil; uniform float uClock;' + fh, fb);
    const all = D.FPAirRain ? D.FPAirRain.dress({ ground, stone, loose, sunk, sunkStone, outer, land }, () => new THREE.MeshStandardMaterial({ roughness: 1 })) : { ground, stone, loose, sunk, sunkStone, outer, land };
    return D.AirYard ? D.AirYard.twins(all, () => new THREE.MeshStandardMaterial({ roughness: 1 })) : all;
  }

  // ---------- the desert beyond the map ----------
  function* outerWorld(THREE, ground, map, mat, loose, land) {
    const { gn, fbm, blur, WX, WZ } = D.CmdTerrain.util;
    const kit = ground.kit;
    const W = map.width * T, H = map.height * T;
    const span = Math.max(W, H) + REACH * 2;
    const N = 640, cell = span / N;
    const ox = W / 2 - span / 2, oz = H / 2 - span / 2;
    const HGT = new Float32Array(N * N), ROCK = new Float32Array(N * N);
    const dune = (ph, c) => {
      const f = ph - Math.floor(ph);
      return f < c ? Math.pow(f / c, 1.5) : 1 - (f - c) / (1 - c);
    };
    // Smoothed share of cliff along the border, so corners do not leave straight creases.
    const rim = (() => {
      const rw = Math.ceil(W / 20) + 1, rh = Math.ceil(H / 20) + 1, g = new Float32Array(rw * rh);
      for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) g[j * rw + i] = kit.cliffDist(Math.min(W - 8, Math.max(8, i * 20)), Math.min(H - 8, Math.max(8, j * 20))) > -5 ? 1 : 0;
      const b = blur(blur(g, rw, rh, 3), rw, rh, 3);
      return (x, z) => Math.min(1, b[Math.round(z / 20) * rw + Math.round(x / 20)] * 1.25);
    })();
    const fill = (j) => {
      const z = oz + (j + 0.5) * cell;
      for (let i = 0; i < N; i++) {
        const x = ox + (i + 0.5) * cell;
        const cx = x < 0 ? 0 : x > W ? W : x, cz = z < 0 ? 0 : z > H ? H : z;
        const o = Math.hypot(x - cx, z - cz);
        if (o <= 0) continue;
        const along = x * WX + z * WZ, across = z * WX - x * WZ;
        const grow = sstep(60, 700, o), end = 1 - sstep(REACH * 0.6, REACH * 0.95, o);
        const wa = fbm(x / 420 + 3, z / 420, 2), wb = gn(x / 150 + 40, z / 150);
        // Broad transverse dunes, spaced wider the further out they lie.
        const d1 = dune(along / 130 + wa * 1.8 + wb * 0.4 + Math.sin(across / 110 + wa * 3) * 0.15, 0.68);
        const d2 = dune((along * 0.9 + across * 0.44) / 430 + wa * 1.2 + 7.3, 0.72);
        const field = sstep(-0.35, 0.3, fbm(x / 900 + 21, z / 900, 2));
        let sand = (fbm(x / 1300 + 9, z / 1300, 2) * 16 + d1 * mix(2.5, 7, grow) * (0.4 + field) + d2 * 16 * grow * (0.3 + field * 0.9)) * mix(0.35, 1, sstep(40, 400, o));
        sand = sand * end + 1;

        // Wherever cliffs bound the map, broken highland runs on behind them.
        let rock = -50;
        const cl = o < 1500 ? rim(cx, cz) : 0;
        if (cl > 0.02) {
          const qx = x + gn(x / 110, z / 110 + 5) * 45 + gn(x / 35, z / 35) * 10, qz = z + gn(x / 110 + 31, z / 110) * 45 + gn(x / 35 + 9, z / 35) * 10;
          const big = fbm(qx / 380 + 70, qz / 380, 3);
          // Solid at the rim, then cut by wadis until only outliers remain.
          let m = 0.62 - o / 700 + big * 1.7 * sstep(5, 130, o) + (cl - 1) * 1.2;
          if (ground.rimOuter) m = ground.rimOuter(x, z, o, m);
          if (m > -0.25) {
            const rise = sstep(40, 700, o);
            const tall = 8 + rise * (14 + 50 * sat(0.45 + gn(x / 500 + 3, z / 500) * 2.5)) * (land ? 0.25 : 1);
            const t1 = sstep(0.0, 0.1, m), t2 = sstep(0.28, 0.4, m);
            // Gullies cut back into the edge.
            const gully = 1 - Math.min(1, Math.abs(gn(qx / 70 + 5, qz / 70)) * 4);
            const body = (t1 * 0.6 + t2 * 0.4) * tall * (1 - gully * 0.35 * (1 - t2 * 0.5)) + t1 * (2 + gn(x / 40, z / 40) * 3 + wb * 3);
            rock = mix(-6, body, sstep(-0.02, 0.03, m));
            sand += sstep(-0.25, 0.03, m) * (3 + tall * 0.15);
          }
        }
        // Mesas and buttes stand out in the open desert only where the layered ranges are missing.
        const away = land ? 0 : sstep(500, 1000, o);
        if (away > 0) {
          const wx = x + gn(x / 200, z / 200 + 5) * 90 + gn(x / 50, z / 50) * 16, wz = z + gn(x / 200 + 31, z / 200) * 90 + gn(x / 50 + 9, z / 50) * 16;
          const m = fbm(wx / 700 + 50, wz / 480 + 13, 3) - 0.36 + (away - 1) * 0.5;
          if (m > -0.2) {
            const tall = 26 + 50 * sat(0.5 + gn(x / 800 + 17, z / 800) * 2.2);
            const lower = sstep(0.0, 0.05, m), upper = sstep(0.1, 0.15, m);
            const body = (lower * 0.55 + upper * 0.45) * tall + lower * 4 + (gn(x / 45, z / 45 + 3) * 2);
            sand += sstep(-0.2, 0.02, m) * tall * 0.2 * end;
            rock = Math.max(rock, mix(-20, sand * 0.5 + body, sstep(-0.02, 0.01, m)) * end);
          }
        }

        const k = j * N + i;
        HGT[k] = Math.max(sand, rock);
        ROCK[k] = sstep(-4, 4, rock - sand) * mix(1, 0.6 + 0.4 * sstep(-0.3, 0.1, wb + gn(along / 80, across / 30) * 0.6), sstep(40, 140, o));
      }
    };
    for (let j = 0; j < N; j++) { fill(j); if ((j & 7) === 7) yield; }
    const soft = blur(HGT, N, N, 1);
    const data = new Uint16Array(N * N * 4);
    const half = THREE.DataUtils.toHalfFloat;
    const Q = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const h = mix(HGT[k], soft[k], 0.6 * (1 - ROCK[k]));
      Q[k] = h;
    }
    const Hs = blur(Q, N, N, 1);
    const pack = (j) => { for (let i = 0; i < N; i++) {
      const k = j * N + i, F = ROCK[k] > 0.3 ? Q : Hs;
      const l = F[i > 0 ? k - 1 : k], r = F[i < N - 1 ? k + 1 : k], u = F[j > 0 ? k - N : k], d = F[j < N - 1 ? k + N : k];
      const ex = mix(1.25, 1.1, ROCK[k]);
      let nx = (-(r - l) / (2 * cell)) * ex, nz = (-(d - u) / (2 * cell)) * ex;
      const len = Math.hypot(nx, nz, 1);
      data[k * 4] = half(Q[k]);
      Q[k] = THREE.DataUtils.fromHalfFloat(data[k * 4]);
      data[k * 4 + 1] = half(ROCK[k]);
      data[k * 4 + 2] = half(nx / len);
      data[k * 4 + 3] = half(nz / len);
    } };
    for (let j = 0; j < N; j++) { pack(j); if ((j & 63) === 63) yield; }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const heightAt = (x, z) => {
      const fx = Math.max(0, Math.min(N - 1.001, (x - ox) / cell - 0.5)), fz = Math.max(0, Math.min(N - 1.001, (z - oz) / cell - 0.5));
      const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, k = j * N + i;
      return (Q[k] * (1 - a) + Q[k + 1] * a) * (1 - b) + (Q[k + N] * (1 - a) + Q[k + N + 1] * a) * b;
    };

    // A grid fitted to the edge of the mapped ground, coarser as it runs out.
    const STEP = 10, GAP = 5;
    const axis = (len) => {
      const a = -kit.pad - GAP, b = len + kit.pad + GAP, mid = [], out = [];
      const n = Math.round((b - a) / STEP);
      for (let i = 0; i <= n; i++) mid.push(a + ((b - a) * i) / n);
      let s = STEP, o = 0;
      while (o < REACH - kit.pad) {
        o += s; out.push(o);
        if (o > 150) s = Math.min(90, s * 1.035);
      }
      return { v: out.map((q) => a - q).reverse().concat(mid, out.map((q) => b + q)), i0: out.length, i1: out.length + n };
    };
    const X = axis(W), Z = axis(H);
    const group = new THREE.Group();
    group.name = 'fly-outer';
    const strip = (i0, i1, j0, j1) => {
      // Split long strips so that pieces behind the camera can be skipped.
      const nx = i1 - i0, nz = j1 - j0;
      const pos = new Float32Array((nx + 1) * (nz + 1) * 3), nor = new Float32Array(pos.length), idx = [];
      for (let b = 0; b <= nz; b++) for (let a = 0; a <= nx; a++) {
        const x = X.v[i0 + a], z = Z.v[j0 + b], o = (b * (nx + 1) + a) * 3;
        pos[o] = x; pos[o + 1] = heightAt(x, z); pos[o + 2] = z;
        nor[o + 1] = 1;
        if (a < nx && b < nz) {
          const i = o / 3;
          idx.push(i, i + nx + 1, i + 1, i + 1, i + nx + 1, i + nx + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      group.add(m);
    };
    const xl = X.v.length - 1, zl = Z.v.length - 1;
    for (const [i0, i1] of [[0, X.i0], [X.i0, X.i1], [X.i1, xl]]) for (const [j0, j1] of [[0, Z.i0], [Z.i0, Z.i1], [Z.i1, zl]]) {
      if (i0 === X.i0 && j0 === Z.i0) continue;
      strip(i0, i1, j0, j1);
      yield;
    }
    // Stitch every vertex along the edge of the mapped ground to the coarser grid.
    {
      const pos = [], idx = [];
      const side = (A, fixed, sign, alongX) => {
        const put = (t, off) => {
          const x = alongX ? t : fixed + off * sign, z = alongX ? fixed + off * sign : t;
          pos.push(x, heightAt(x, z), z);
          return pos.length / 3 - 1;
        };
        const len = alongX ? W : H, n = Math.round((len + 2 * kit.pad) / kit.mesh);
        const fine = [], coarse = [];
        for (let i = 0; i <= n; i++) fine.push([i * kit.mesh - kit.pad, put(i * kit.mesh - kit.pad, 0)]);
        for (let i = A.i0; i <= A.i1; i++) coarse.push([A.v[i], put(A.v[i], GAP)]);
        const up = alongX ? sign > 0 : sign < 0;
        const tri = (a, b, c) => (up ? idx.push(a, c, b) : idx.push(a, b, c));
        let i = 0, j = 0;
        while (i < fine.length - 1 || j < coarse.length - 1) {
          if (j === coarse.length - 1 || (i < fine.length - 1 && fine[i + 1][0] <= coarse[j + 1][0] + 2.5)) (tri(fine[i][1], fine[i + 1][1], coarse[j][1]), i++);
          else (tri(fine[i][1], coarse[j + 1][1], coarse[j][1]), j++);
        }
      };
      side(X, -kit.pad, -1, true); side(X, H + kit.pad, 1, true);
      side(Z, -kit.pad, -1, false); side(Z, W + kit.pad, 1, false);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      group.add(m);
    }
    group.add(boulders(THREE, loose, heightAt, (x, z) => ROCK[Math.min(N - 1, Math.max(0, ((z - oz) / cell) | 0)) * N + Math.min(N - 1, Math.max(0, ((x - ox) / cell) | 0))], W, H));
    return { group, tex, rect: new THREE.Vector4(ox, oz, 1 / span, 1 / span), heightAt };
  }

  /** Fallen blocks strewn over the rock just beyond the map. */
  function boulders(THREE, mat, heightAt, rockAt, W, H) {
    const { rng, gn, chunk } = D.CmdTerrain.util;
    const r = rng(4711);
    const shapes = Array.from({ length: 6 }, (_, i) => chunk(r, 5 + (i % 2), 0.2, 0.3));
    const P = [], Nn = [], A = [];
    const G = 13;
    for (let z = -420; z < H + 420; z += G) for (let x = -420; x < W + 420; x += G) {
      const e = Math.max(-x, x - W, -z, z - H);
      if (e < 62) continue;
      const px = x + r() * G, pz = z + r() * G, q = r(), s0 = r(), tone = r(), yaw = r() * 6.28;
      const rk = Math.max(rockAt(px, pz), rockAt(px + 14, pz) * 0.8, rockAt(px, pz + 14) * 0.8, rockAt(px - 14, pz) * 0.8, rockAt(px, pz - 14) * 0.8);
      if (rk < 0.3 || q > (0.35 + gn(px / 50, pz / 50) * 1.5) * (1 - sstep(150, 420, e))) continue;
      const s = 1.6 + s0 * s0 * 4.5, sy = s * (0.4 + tone * 0.5);
      const y = Math.min(heightAt(px, pz), heightAt(px + s, pz + s), heightAt(px - s, pz - s)) - sy * 0.25;
      const c = Math.cos(yaw), n = Math.sin(yaw), sh = shapes[(q * 97 | 0) % 6];
      for (let t = 0; t < sh.length; t += 3) {
        const v = [0, 1, 2].map((i) => { const [a, b, d] = sh[t + i]; return [px + (a * c - d * n) * s * 1.2, y + b * sy, pz + (a * n + d * c) * s * 1.2]; });
        const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2], vx = v[2][0] - v[0][0], vy = v[2][1] - v[0][1], vz = v[2][2] - v[0][2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
        for (let i = 0; i < 3; i++) {
          P.push(v[i][0], v[i][1], v[i][2]); Nn.push(nx / l, ny / l + 0.25, nz / l);
          A.push(tone, sat(sh[t + i][1] * 1.3 + 0.1), 0.3, 2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
    g.setAttribute('st', new THREE.Float32BufferAttribute(A, 4));
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  }

  // ---------- sky and mountains that share the same air ----------
  // The tank view's 360 degree skies and their gathering overcast (gClouds in mood.js), seen from aloft.
  // Spliced into the flight's copy of the sky shader. Until the panoramas arrive, and in a full
  // sandstorm or thunderstorm, the shared sky shows as before.
  const SKY_GLSL = `
    uniform vec4 uSky; // x: dip of the ranges' foot (sine), y: share of the panoramas shown
    vec3 flySky(vec3 d){
      vec3 air = uAir + airGlow(d);
      float h = d.y - uSky.x; // height above the foot of the ranges
      float s = max(dot(d, sunDir), 0.0);
      vec2 hz = normalize(d.xz + 1e-5);
      float w = max(dot(hz, normalize(sunDir.xz + 1e-5)), 0.0);
      float kSun = glowK * (1.0 - storm);
      float f = w * glowK;
      // The air lies along the foot of the ranges and sinks with it as the craft climbs.
      // Seen from high up, more of that air stands behind the peaks.
      float v = 1.0 - smoothstep(0.0, 0.13 + 0.03 * f * f - 0.5 * uSky.x, h);
      v *= v;
      vec3 c = air;
      if (v < 1.0) {
        // The low sky comes down with the ranges; higher up the clouds stay where the tank view has them.
        float y = clamp(d.y - uSky.x * (1.0 - smoothstep(uSky.x, 0.32, d.y)), 0.0, 1.0);
        vec3 q = vec3(hz.x, 0.0, hz.y) * sqrt(1.0 - y * y) + vec3(0.0, y, 0.0);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(y) / 3.1415927 + 0.5);
        vec3 k = gClouds(q, uv);
        // From aloft the eye rests on the lowest sky, which the panoramas hold darker than the shared one.
        float low = 1.0 - smoothstep(0.04, 0.2, y);
        k *= mix(vec3(1.0), mix(vec3(1.26, 1.28, 1.24), vec3(1.24, 1.18, 1.12), blend), low) * mix(vec3(1.03), vec3(1.14, 1.08, 1.02), blend);
        if (kSun > 0.0) {
          // The tank view's small warm sun and its glare, a little stronger against the brighter flight exposure.
          float a2 = max(1.0 - s, 0.0);
          float gap = smoothstep(0.05, 0.55, dot(k, vec3(0.2126, 0.7152, 0.0722)));
          k *= mix(vec3(1.0), vec3(1.12, 1.04, 0.92), exp(-a2 * 6.0) * kSun);
          k += mix(glow, vec3(1.0, 0.95, 0.82), 0.6) * exp(-a2 * 9000.0) * (1.6 + 1.2 * gap) * kSun;
          k += mix(gHazeGlow.rgb, glow, 0.55) * exp(-a2 * 480.0) * 1.0 * kSun;
          k += glow * (exp(-a2 * 42.0) * 0.2 + exp(-a2 * 6.0) * 0.08) * kSun;
          k += gHazeGlow.rgb * (exp(-a2 * 9.0) * 0.08 + w * w * w * exp(-max(h, 0.0) * 5.0) * 0.16) * kSun;
        }
        c = mix(k, air, v);
      }
      if (storm > 0.0) {
        c = mix(c, air * (1.0 + max(d.y, 0.0) * 0.25), storm * 0.92);
        c += glow * glowK * smoothstep(0.3, 1.0, storm) * (pow(s, 4.0) * 0.15 + pow(s, 20.0) * 0.2) * smoothstep(0.0, 0.15, d.y);
      }
      if (rain > 0.005) c = mix(c, thunderhead(d, air), rain);
      return c;
    }`;
  let sky = null;
  function backdropFor(THREE, B, air) {
    if (sky) return sky;
    const copy = (src, frag, key) => {
      const o = src.material;
      const m = new THREE.ShaderMaterial({ uniforms: Object.assign({}, o.uniforms, air), vertexShader: o.vertexShader, fragmentShader: AIR_GLSL + frag, side: o.side, depthWrite: o.depthWrite, depthTest: o.depthTest, transparent: o.transparent });
      m.name = key;
      return m;
    };
    sky = {
      sky0: B.sky.material, hor0: B.horizon.material,
      sky: copy(B.sky, sub(B.sky.material.fragmentShader, [
        ['c = mix(c, fogCol, (1.0 - smoothstep(-0.02, 0.06, d.y)) * 0.85);', 'vec3 air = uAir + airGlow(d);\n      c = mix(c, air, 1.0 - smoothstep(-0.01, 0.12, d.y));'],
        ['fogCol * (1.0 + max(d.y, 0.0) * 0.25)', 'air * (1.0 + max(d.y, 0.0) * 0.25)'],
        ['thunderhead(d, fogCol)', 'thunderhead(d, air)'],
      ]), 'fly-sky'),
      hor: copy(B.horizon, sub(B.horizon.material.fragmentShader, [
        ['float base = 1.0 - smoothstep(0.30, 0.48, vUv.y);', 'float base = 1.0 - smoothstep(0.31, 0.46, vUv.y);\n      a = max(a, 1.0 - smoothstep(0.2, 0.33, vUv.y));'],
        ['col = mix(col, fogCol,', 'col = mix(col, uAir + airGlow(d),'],
      ]), 'fly-horizon'),
    };
    if (sky.sky.uniforms.gPanoK && sky.sky.fragmentShader.includes('vec3 gClouds(')) {
      sky.sky.uniforms.uSky = { value: new THREE.Vector4() };
      sky.sky.fragmentShader = sub(sky.sky.fragmentShader, [
        ['void main(){', SKY_GLSL + '\n    void plainSky(){'],
      ]) + `
    void main(){
      float k = uSky.y * (1.0 - smoothstep(0.5, 0.95, max(storm, rain)));
      if (k < 1.0) plainSky();
      if (k > 0.0) {
        vec4 was = gl_FragColor;
        gl_FragColor = vec4(flySky(normalize(vDir)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if (k < 1.0) gl_FragColor = mix(was, gl_FragColor, k);
      }
    }`;
    }
    sky.hor.uniforms.haze = { value: 0.4 };
    if (D.AirLand) {
      sky.hor.uniforms.uRange = { value: new THREE.Vector4(0, 0, 0, 1) };
      sky.hor.fragmentShader = sub(sky.hor.fragmentShader, [
        // The layered ranges take the place of the single band.
        ['void main(){', D.AirLand.RANGE_GLSL + 'void main(){\n      gl_FragColor = rRange(normalize(vW - cameraPosition));\n      #include <tonemapping_fragment>\n      #include <colorspace_fragment>\n    }\n    void band(){'],
      ]);
    }
    return sky;
  }

  // ---------- preparation ----------
  let THREE = null, air = null, world = null, ready = false, loading = null, failed = false;
  let S = null, saved = null, game = null, layer = null;
  let dir = null;

  function airUniforms() {
    return air || (air = { uAir: { value: new THREE.Vector3() }, uAirGlow: { value: new THREE.Vector3() }, uAirSun: { value: new THREE.Vector3(0, 1, 0) }, uAirK: { value: new THREE.Vector4(0.0006, 0.0002, 0.2, REACH) }, uFar: { value: new THREE.Vector4(1, D.AirLand ? D.AirLand.FOOT : 3400, 0.15, 0) } });
  }

  function mipped(src) {
    const t = new THREE.DataTexture(src.image.data, src.image.width, src.image.height, THREE.RGBAFormat, src.type);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  }

  function drop() {
    if (!world) return;
    world.outer.group.traverse((o) => o.geometry && o.geometry.dispose());
    world.outer.tex.dispose();
    if (world.rock) D.AirRock.dispose(world.rock);
    if (world.scrub) D.AirScrub.dispose(world.scrub);
    for (const m of Object.values(world.mats)) if (m.dispose) m.dispose();
    for (const t of world.tex) t.dispose();
    world = null;
  }

  // The flight world being built a little each frame while the command view runs.
  let making = null, idling = null;
  const MAKE_MS = 3;

  function worldFor(ground, map) {
    if (world && world.ground === ground && !making) return world;
    if (!making || making.ground !== ground) making = { ground, job: makeWorld(ground, map), ms: 0 };
    advance(Infinity);
    return world;
  }
  /** Carry on building the world for about `ms` milliseconds. True once it stands. */
  function advance(ms) {
    const J = making, t0 = performance.now();
    try {
      for (;;) {
        const s = J.job.next(), t = performance.now() - t0;
        if (s.done) { making = null; s.value.ms = J.ms + t; return true; }
        if (t > ms || (s.value && ms < Infinity)) { J.ms += t; return false; }
      }
    } catch (e) { making = null; throw e; }
  }
  function* makeWorld(ground, map) {
    drop();
    THREE = D.FP.debug().THREE;
    const t0 = performance.now();
    const G = ground.U;
    const veil = new Uint8Array(map.width * map.height * 4);
    const tVeil = new THREE.DataTexture(veil, map.width, map.height);
    tVeil.magFilter = tVeil.minFilter = THREE.LinearFilter;
    tVeil.needsUpdate = true;
    const halfMips = D.FP.debug().renderer.extensions.has('EXT_color_buffer_float');
    let tamed = D.AirLand ? D.AirLand.tame(THREE, ground, D.CmdTerrain.util) : null;
    if (D.AirLand && D.AirRim && D.AirRim.prepare) while (!D.AirRim.prepare(THREE, ground, map, D.CmdTerrain.util, tamed, 0)) yield;
    if (D.AirLand && D.AirRim) tamed = D.AirRim.wear(THREE, ground, map, D.CmdTerrain.util, tamed);
    const rel = tamed ? tamed.rel : G.tRel.value;
    const tF = mipped((tamed && tamed.f) || G.tF.value), tG = mipped((tamed && tamed.g) || G.tG.value), tRel = halfMips || tamed ? mipped(rel) : G.tRel.value;
    if (tamed && !halfMips) { tRel.generateMipmaps = false; tRel.minFilter = THREE.LinearFilter; }
    const U = Object.assign({}, G, airUniforms(), {
      tF: { value: tF }, tG: { value: tG }, tRel: { value: tRel }, tRel0: tamed ? { value: tRel } : G.tRel,
      tDrop: { value: tamed ? tamed.drop : null }, uDrop: (tamed && tamed.mode) || { value: tamed ? 1 : 0 },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uOut: { value: new THREE.Vector4() }, tOut: { value: null }, uEdge: G.uMap,
      tVeil: { value: tVeil }, uVeil: { value: 0 }, uClock: { value: 0 },
    });
    const mats = materials(THREE, U);
    yield;
    const outer = yield* outerWorld(THREE, tamed ? Object.assign({}, ground, { heightAt: tamed.heightAt, rimOuter: tamed.outer }) : ground, map, mats.outer, mats.loose, D.AirLand ? mats.land : null);
    U.tOut.value = outer.tex;
    U.uOut.value.copy(outer.rect);
    const parts = ground.group.children.filter((o) => o !== ground.kit.far).map((o) => {
      o.geometry.computeBoundingBox();
      return { o, box: o.geometry.boundingBox.clone(), mat: o.material, depth: o.customDepthMaterial, cast: o.castShadow, stone: o.material === ground.kit.stone };
    });
    world = { ground, map, U, mats, outer, parts, veil, tamed, veilNow: new Float32Array(map.width * map.height), tex: [tVeil, tF, tG].concat(tRel !== G.tRel.value ? [tRel] : [], tamed ? [tamed.drop] : []), ms: performance.now() - t0 };
    yield true;
    if (D.AirRock) world.rock = D.AirRock.steps ? yield* D.AirRock.steps(THREE, world) : D.AirRock.build(THREE, world);
    yield true;
    if (tamed && tamed.seat) tamed.seat(world.rock);
    yield true;
    if (D.AirScrub) world.scrub = D.AirScrub.build(THREE, world);
    return world;
  }

  // ---------- owning the scene ----------
  let frustum, m4, sphere, look, sr, su, sv, up;
  let fogIn = 0, cullIn = 0, sunX = 0, sunZ = 0;
  const sunC = [0, 0, 0];

  function seen(x, z, m, far) {
    const c = S.camera.position;
    const dx = x - c.x, dz = z - c.z;
    if (dx * dx + dz * dz > (far + m) * (far + m)) return false;
    sphere.center.set(x, 2, z);
    sphere.radius = m;
    return frustum.intersectsSphere(sphere);
  }

  const owner = {
    air: true,
    inView: (x, z, m) => seen(x, z, m, FAR_UNITS),
    inViewBuilt: (x, z, m) => seen(x, z, m, FAR_BUILT),
    /** Effect detail by distance, keeping some life in far-off fighting. */
    detail(x, z, man) {
      const c = S.camera.position;
      const d = Math.hypot(x - c.x, z - c.z) + Math.max(0, c.y - 60) * 0.5;
      if (man) return d < 420 ? 50 : 1e5;
      return d < 220 ? 62 : d < 450 ? 120 : 200;
    },
    sees(x, z) {
      const c = S.camera.position;
      return Math.hypot(x - c.x, z - c.z) < 560;
    },
    gone(v) { if (D.AirPivot) D.AirPivot.gone(v); if (D.AirRollout) D.AirRollout.gone(v); if (!(D.AirSink && D.AirSink.swallow(game, v))) D.CmdWorms.swallow(game, v); },
    fall: (v) => { if (D.AirEase) D.AirEase.drop(v); if (D.AirPivot) D.AirPivot.gone(v); if (D.AirRollout) D.AirRollout.fall(v); if (D.AirMachinery) D.AirMachinery.fall(v); const down = (D.AirUnload && D.AirUnload.fall(v), D.AirSite && v.airSite !== undefined ? D.AirSite.fall(v, (w) => !!D.AirWreck && D.AirWreck.fall(w)) : !!D.AirWreck && D.AirWreck.fall(v)); if (D.AirRollout) D.AirRollout.fell(v, down); if (D.AirMachinery) D.AirMachinery.fell(v, down); return down; },
    blast: (e) => !!D.AirWreck && D.AirWreck.blast(e),
    pace: () => 1,
    building(b, v, d) {
      const c = S.camera.position, p = v.obj.position;
      if (D.AirSite) D.AirSite.sync(b, v, d);
      if (D.AirEase) D.AirEase.before(b, v);
      if (D.AirRoofs) D.AirRoofs.sync(THREE, b, v, game);
      if (D.AirUnload) D.AirUnload.fit(b, v);
      if (D.AirWreck) D.AirWreck.sync(THREE, b, v);
      if (D.AirMachinery) D.AirMachinery.sync(b, v, d);
      if (D.AirEase) D.AirEase.after(b, v);
      if (Math.abs(p.x - c.x) + Math.abs(p.z - c.z) < 600) (D.AirWreck || D.Command).smoke(game, S.fx, b, v, d);
    },
    light(s) {
      const { mood: m, sunDir, k } = D.FP.command.mood();
      const L = (a, b) => a + (b - a) * k;
      // Keep the bearing of the sun in the sky, raised enough to model the ground.
      const el = (L(18, 40) * Math.PI) / 180, az = Math.atan2(sunDir.z, sunDir.x);
      dir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
      const st = s.storm, smog = S.fx.smog;
      sunC[0] = L(1, 0.9); sunC[1] = L(0.72, 0.92); sunC[2] = L(0.48, 0.97);
      S.sun.color.setRGB(sunC[0], sunC[1], sunC[2]);
      S.sun.intensity = L(4.2, 2.0) * (1 - st * 0.7) * (1 - smog * 0.1);
      S.hemi.color.setRGB(...m.hemiSky);
      S.hemi.intensity = L(0.7, 1.0) * (1 + st * 0.2);
      S.scene.environmentIntensity = L(0.75, 0.95) * (1 - st * 0.3);
      S.renderer.toneMappingExposure = L(1.05, 1.15);

      const haze = Math.min(1, st + s.wind * 0.1 + smog * 0.12), d = m.dust;
      const base = [L(0.47, 0.34), L(0.375, 0.35), L(0.31, 0.37)];
      const storm = [d[0] * 0.62, d[1] * 0.55, d[2] * 0.5];
      S.scene.fog.color.setRGB(mix(base[0], storm[0], haze), mix(base[1], storm[1], haze), mix(base[2], storm[2], haze));
      if (st > 0) S.hemi.color.lerp(S.scene.fog.color, 0.6 * st);
      const wet = s.rain || 0;
      D.FPRain.shade(s, S.lit || (S.lit = D.FPRain.lights(S.THREE, S.sun, S.hemi, S.scene)), 1);
      if (D.FPAirRain) D.FPAirRain.tend(world, S);
      if (D.AirYard) D.AirYard.wear();
      const more = 1 + s.wind * 0.45 + smog * 0.7;
      const exp2 = mix(L(0.00048, 0.0007) * more + wet * 0.0009, 0.004, st);
      // Units and smoke use the plain curve, matched to the terrain's across their range.
      const thinAir = mix(1, 0.6, sstep(40, 260, S.camera.position.y));
      S.scene.fog.density = mix(exp2 * 1.35 * thinAir, exp2, st);
      S.backdrop.weather(m, S.scene.fog.color, Math.min(1, st + s.wind * 0.08 + smog * 0.1));
      air.uAir.value.set(S.scene.fog.color.r, S.scene.fog.color.g, S.scene.fog.color.b);
      air.uAirGlow.value.fromArray(m.glow);
      air.uAirSun.value.copy(sunDir);
      air.uAirK.value.set(exp2, L(0.0002, 0.00032) * more, m.glowStrength * 0.2 * (1 - st) * (1 - wet), REACH * 0.95);
      sky.hor.uniforms.haze.value = mix(L(0.42, 0.55), 1, Math.min(1, st + s.wind * 0.08 + smog * 0.1 + wet * 0.6));
      S.fx.setLight(dir, sunC, S.sun.intensity, m.hemiSky);
      S.weather.setLight(dir, m.glowStrength * (1 - st * 0.7), S.sun.color, m.glowStrength);
      world.U.uSun.value.copy(dir);
      const veil = Math.min(1, st + s.wind * 0.08 + smog * 0.1 + wet * 0.6);
      air.uFar.value.x = 1 - Math.min(1, st * 1.5 + wet * 0.6);
      if (sky.hor.uniforms.uRange) { const R = sky.hor.uniforms.uRange.value; R.y = veil; R.z = k; }
      if (world.rock) D.AirRock.light(k, st + wet);
      if (D.AirShade) D.AirShade.light(k, st + wet);
      if (D.AirSmokeShade) D.AirSmokeShade.light(k, st + wet, S.sun);
      if (sky.sky.uniforms.uSky) {
        // Panoramas that arrive in mid-flight fade in.
        const U = sky.sky.uniforms, now = performance.now();
        const on = U.gPano.value && U.gPano2.value ? 1 : 0;
        U.uSky.value.y = sky.seen ? Math.min(on, U.uSky.value.y + Math.min(0.1, (now - sky.seen) / 1000) / 1.5) : on;
        sky.seen = now || 1;
      }
    },
    placeSun() {
      const c = S.camera.position;
      S.camera.getWorldDirection(look);
      const l = Math.hypot(look.x, look.z) || 1;
      const ahead = Math.max(60, Math.min(SHADOW_R * 0.75, (c.y / Math.max(0.25, -look.y)) * l * 1.2));
      sunX = c.x + (look.x / l) * ahead; sunZ = c.z + (look.z / l) * ahead;
      // Snap to shadow texels in the light's own frame.
      const texel = (SHADOW_R * 2) / S.sun.shadow.mapSize.x;
      sr.crossVectors(up, dir).normalize();
      su.crossVectors(dir, sr);
      sv.set(sunX, 0, sunZ);
      const a = sv.dot(sr), b = sv.dot(su);
      sv.addScaledVector(sr, Math.round(a / texel) * texel - a).addScaledVector(su, Math.round(b / texel) * texel - b);
      S.sun.target.position.copy(sv);
      S.sun.position.copy(sv).addScaledVector(dir, 900);
      // The mountains stand at the rim of the outer desert whichever way the craft has flown.
      const hor = S.backdrop.horizon;
      hor.position.set(mix(world.map.width * 5, c.x, 0.5), c.y * 0.75 - 40, mix(world.map.height * 5, c.z, 0.5));
      if (sky.hor.uniforms.uRange) {
        // The ranges stand where the desert ends, so they sink below the eye as the craft climbs.
        const dip = D.AirLand.dip(c.y), R = sky.hor.uniforms.uRange.value;
        R.x = dip;
        if (sky.sky.uniforms.uSky) sky.sky.uniforms.uSky.value.x = dip;
        R.w = 1 + 4.5 * -dip;
        hor.position.y = c.y + dip * 3750 - 60;
      }
    },
  };

  function shadowSize(n) {
    if (S.sun.shadow.mapSize.x === n) return;
    S.sun.shadow.mapSize.set(n, n);
    if (S.sun.shadow.map) (S.sun.shadow.map.dispose(), (S.sun.shadow.map = null));
  }

  function veilStep(dt, first) {
    const fog = D.Map.fogVisible(game) && game.fog && game.fog[D.Game.me(game)];
    world.U.uVeil.value = fog ? 1 : 0;
    if (!fog) return;
    fogIn -= dt;
    if (fogIn > 0 && !first) return;
    fogIn = 0.1;
    const { width: w, height: h } = game.map, n = w * h;
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = !fog.explored[i] ? 1 : !fog.visible[i] ? 0.45 : 0;
    const blur = D.CmdTerrain.util.blur;
    const b = blur(blur(a, w, h, 2), w, h, 1);
    const now = world.veilNow, k = first ? 1 : 0.2;
    let moved = first;
    for (let i = 0; i < n; i++) {
      const d = b[i] - now[i];
      if (Math.abs(d) > 0.004) (now[i] += d * k), (moved = true);
      world.veil[i * 4] = now[i] * 255;
    }
    if (moved) world.U.tVeil.value.needsUpdate = true;
  }

  const cube = (box, x, y, z) => Math.hypot(Math.max(box.min.x - x, 0, x - box.max.x), Math.max(0, y - box.max.y), Math.max(box.min.z - z, 0, z - box.max.z));
  function cull() {
    const c = S.camera.position, reach = SHADOW_R * 1.3;
    for (const P of world.parts) {
      if (P.stone && !P.cast) P.o.visible = cube(P.box, c.x, c.y, c.z) < 260;
      else if (P.cast) P.o.castShadow = cube(P.box, sunX, 0, sunZ) < reach;
    }
  }

  function setup(three) {
    if (layer) return;
    THREE = three;
    dir = new THREE.Vector3(0, 1, 0);
    frustum = new THREE.Frustum(); m4 = new THREE.Matrix4(); sphere = new THREE.Sphere();
    look = new THREE.Vector3(); sr = new THREE.Vector3(); su = new THREE.Vector3(); sv = new THREE.Vector3(); up = new THREE.Vector3(0, 1, 0);
    layer = new THREE.Group();
    layer.name = 'fly-layer';
  }

  function warmNow(handles, g, ground, later) {
    own(() => {
      setup(handles.THREE);
      const W = worldFor(ground, g.map);
      const B = backdropFor(THREE, handles.backdrop, airUniforms());
      const probe = new THREE.Group();
      const add = (geo, m) => { const o = new THREE.Mesh(geo, m); o.receiveShadow = true; probe.add(o); };
      add(W.parts.find((P) => !P.stone).o.geometry, W.mats.ground);
      if (D.FPAirRain) D.FPAirRain.probe(W).forEach(([g, m]) => add(g, m));
      if (D.AirYard) D.AirYard.probe(W).forEach(([g, m]) => add(g, m));
      const st = W.parts.find((P) => P.stone);
      if (st) add(st.o.geometry, W.mats.stone);
      if (W.rock) D.AirRock.probe(W.rock).forEach(([g, m]) => add(g, m));
      if (W.scrub) D.AirScrub.probe(W.scrub).forEach(([g, m]) => add(g, m));
      for (const o of [W.outer.group.children[0], W.outer.group.children[W.outer.group.children.length - 1]]) add(o.geometry, o.material);
      add(handles.backdrop.sky.geometry, B.sky);
      add(handles.backdrop.horizon.geometry, B.hor);
      if (D.AirGust) probe.add(D.AirGust.probe(THREE));
      if (D.FPCraft) probe.add(D.FPCraft.get(THREE, D.Game.me(g)).clone());
      const r = handles.renderer, prev = r.getRenderTarget();
      r.setRenderTarget(handles.composer.readBuffer);
      try { r.compileAsync(probe, handles.camera, handles.scene).catch(() => {}); } finally { r.setRenderTarget(prev); }
      const tex = W.tex.concat(W.outer.tex);
      if (later) later.push(...tex.map((t) => () => r.initTexture(t)));
      else for (const t of tex) r.initTexture(t);
    });
  }

  D.Flyover = {
    /** True once the textures the terrain needs are in hand. */
    loaded: () => ready,
    usable: () => !failed && !!D.Command && !!D.Command.lend && !!D.CmdWorms,
    load() {
      if (!loading) loading = Promise.all([D.FP.command.load(), D.CmdTerrain.preload()]).then(() => (ready = true), (e) => ((failed = true), console.warn('flyover terrain unavailable', e), false));
      return loading;
    },

    /** Get the flight's materials ready in the background while the command view runs. */
    warm(handles, g) {
      idling = null;
      if (!handles || !D.Pilot.available(g) || failed) return;
      ready = true;
      idling = { handles, g };
      try {
        const ground = D.Command.lend(g.map);
        if (world && world.ground === ground && !making) return;
        if (!making || making.ground !== ground) making = { ground, job: makeWorld(ground, g.map), ms: 0 };
        idling.ground = ground;
        // The craft's model is made here, as it always was.
        if (D.FPCraft) own(() => D.FPCraft.get(handles.THREE, D.Game.me(g)));
      } catch (e) {
        failed = true;
        console.warn('flyover terrain unavailable', e);
      }
    },

    /** A few milliseconds of preparation for the next flight, once a frame of the command view. */
    tend(handles, g) {
      if (!idling || idling.g !== g || failed || S) return;
      handles = idling.handles;
      try {
        const I = idling;
        if (I.ground) {
          const C = D.Command.debug && D.Command.debug();
          if (!C || C.ground !== I.ground || !making || making.ground !== I.ground) { I.ground = null; return; }
          if (own(() => { setup(handles.THREE); return advance(MAKE_MS); })) {
            const ground = I.ground;
            I.ground = null;
            I.later = [() => warmNow(handles, g, ground, I.later)];
          }
          return;
        }
        if (I.later && I.later.length) { own(I.later.shift()); return; }
      } catch (e) {
        failed = true;
        console.warn('flyover terrain unavailable', e);
        return;
      }
      if (D.AirAhead && D.AirAhead.prepareBefore) D.AirAhead.prepareBefore(handles.THREE, idling.ctx || (idling.ctx = { game: g, units: handles.units, buildings: handles.buildings, world: making ? null : world, view: handles }));
    },
    /** Take over the scene for a flight. Returns the handle or null to fall back. */
    enter(g) {
      if (!ready || !D.Flyover.usable()) return null;
      game = g;
      idling = null;
      if (D.AirAhead && D.AirAhead.settle) D.AirAhead.settle();
      try {
        D.FP.command.init();
        const ground = D.Command.lend(g.map);
        setup(D.FP.debug().THREE);
        worldFor(ground, g.map);
        const ride = Object.assign({}, ground, { heightAt: world.tamed ? world.tamed.rideAt : ground.rideAt });
        S = D.FP.command.take(owner, ride);
      } catch (e) {
        failed = true;
        S = null;
        console.warn('flyover terrain unavailable', e);
        return null;
      }
      const W = world, K = W.ground.kit, sc = S.sun.shadow.camera;
      saved = { ao: S.ao.enabled, bias: S.sun.shadow.bias, nb: S.sun.shadow.normalBias, size: S.sun.shadow.mapSize.x, fog: W.ground.U.uFogOn.value, near: S.camera.near, far: S.camera.far };
      own(() => D.CmdUnits.init(THREE, S.scene));
      if (D.AirPaint) D.AirPaint.enter(THREE, S.renderer);
      D.CmdUnits.setAir(S.camera.position);
      D.CmdUnits.group().visible = true;
      D.CmdWorms.init(THREE, layer);
      W.ground.U.uFogOn.value = 0;
      for (const P of W.parts) {
        P.o.material = P.stone ? W.mats.stone : W.mats.ground;
        if (P.cast) P.o.customDepthMaterial = P.stone ? W.mats.sunkStone : W.mats.sunk;
      }
      K.far.visible = false;
      S.scene.add(W.ground.group, W.outer.group, layer);
      if (W.rock) D.AirRock.enter(W.rock, S.scene, S.camera);
      const B = backdropFor(THREE, S.backdrop, airUniforms());
      S.backdrop.sky.material = B.sky;
      B.seen = 0;
      S.backdrop.horizon.material = B.hor;
      S.backdrop.horizon.scale.setScalar(1.25);
      if (B.hor.uniforms.uRange) S.backdrop.horizon.scale.y = 1.8;
      S.fx.setView(S.camera, W.ground.heightAt);
      S.fx.setAir(true);
      S.ao.enabled = false;
      shadowSize(4096);
      sc.left = sc.bottom = -SHADOW_R; sc.right = sc.top = SHADOW_R; sc.near = 10; sc.far = 1800;
      sc.updateProjectionMatrix();
      S.sun.shadow.bias = -0.0003;
      S.sun.shadow.normalBias = 0.25;
      S.camera.near = 1;
      S.camera.far = 7000;
      S.camera.updateProjectionMatrix();
      veilStep(0, true);
      owner.light(D.Weather.forGame(game));
      cullIn = 0;
      if (D.AirWorks) D.AirWorks.enter(THREE, S.scene, game);
      if (D.AirSite) D.AirSite.enter(THREE, { game, scene: S.scene, camera: S.camera, state: S.state, views: S.buildings });
      if (D.AirWreck) D.AirWreck.enter(THREE, { game, scene: S.scene, camera: S.camera, ground: W.ground.heightAt, fx: S.fx, sun: S.sun, hemi: S.hemi, dir });
      if (D.AirField) D.AirField.enter(THREE, { game, scene: S.scene, camera: S.camera, terrain: W.ground, fx: S.fx, sun: S.sun, dir, units: S.units, remains: D.FP.command.handles().remains });
      if (D.AirHurt) D.AirHurt.enter(THREE, { game, scene: S.scene, camera: S.camera, fx: S.fx, sun: S.sun, dir, units: S.units });
      if (D.AirDust) D.AirDust.enter(THREE, { game, camera: S.camera, terrain: W.ground, fx: S.fx, dir });
      if (D.AirExhaust) D.AirExhaust.enter({ camera: S.camera, terrain: W.ground, fx: S.fx });
      if (D.AirBase) D.AirBase.enter(THREE, { game, camera: S.camera, terrain: W.ground, fx: S.fx, dir, units: S.units, buildings: S.buildings });
      if (D.AirMachinery) D.AirMachinery.enter(THREE, { game, state: S.state, units: S.units, buildings: S.buildings });
      if (D.AirSteady) D.AirSteady.enter(THREE, { scene: S.scene, camera: S.camera, renderer: S.renderer, composer: S.composer, units: D.CmdUnits.group() });
      if (D.AirEase) D.AirEase.enter(THREE, { scene: S.scene });
      if (D.AirGather) D.AirGather.enter(THREE, { game, camera: S.camera, scene: S.scene, renderer: S.renderer, composer: S.composer, units: S.units });
      if (D.AirUnload) D.AirUnload.enter(THREE, { game, camera: S.camera, units: S.units, buildings: S.buildings });
      if (D.AirPivot) D.AirPivot.enter();
      if (D.AirRollout) D.AirRollout.enter(THREE, { game, camera: S.camera, units: S.units, buildings: S.buildings, ground: world.tamed ? world.tamed.rideAt : W.ground.rideAt, fx: S.fx, breeze: S.breeze, sees: (x, z, m) => seen(x, z, m, FAR_UNITS), dress: (b, v) => owner.building(b, v, 0) });
      if (D.AirRuts) D.AirRuts.enter(THREE, { game, scene: S.scene, camera: S.camera, renderer: S.renderer, terrain: W.ground, fx: S.fx, sun: S.sun, units: S.units, breeze: S.breeze });
      if (D.AirSink) D.AirSink.enter(THREE, { scene: S.scene, camera: S.camera, ground: W.ground, U: W.U, sun: S.sun, hemi: S.hemi, dir, units: S.units, breeze: S.breeze });
      if (D.AirYard) D.AirYard.enter(THREE, { game, views: S.buildings, world: W, renderer: S.renderer, camera: S.camera, scene: S.scene, composer: S.composer });
      if (D.AirGust) D.AirGust.enter(THREE, { game, world: W, scene: S.scene, camera: S.camera, weather: S.weather, sun: S.sun, hemi: S.hemi });
      if (W.scrub) D.AirScrub.enter(THREE, { game, world: W, scene: S.scene, camera: S.camera, renderer: S.renderer, composer: S.composer, fx: S.fx, sun: S.sun, units: S.units, remains: D.FP.command.handles().remains });
      if (D.AirShade) D.AirShade.enter(THREE, { game, world: W, scene: S.scene, camera: S.camera, renderer: S.renderer, composer: S.composer, k: D.FP.command.mood().k });
      if (D.AirSmokeShade) D.AirSmokeShade.enter(THREE, { world: W, scene: S.scene, camera: S.camera, renderer: S.renderer, composer: S.composer, ao: S.ao, dir, k: D.FP.command.mood().k });
      if (D.AirSlabs) D.AirSlabs.enter(W);
      if (D.AirUsed) D.AirUsed.enter(game);
      if (D.AirGates) D.AirGates.enter(game, W);
      if (D.AirAhead) D.AirAhead.enter(THREE, { game, camera: S.camera, units: S.units, buildings: S.buildings, view: S });
      return owner;
    },

    /** Open a frame, once the camera is placed. */
    begin(dt) {
      const cam = S.camera;
      cam.updateMatrixWorld();
      frustum.setFromProjectionMatrix(m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      world.U.uClock.value = (world.U.uClock.value + dt) % 2000;
      if (D.AirEase) D.AirEase.begin();
      if (D.AirShade) D.AirShade.begin();
      if (D.AirRollout) D.AirRollout.begin(dt);
      if (D.AirSite) D.AirSite.begin(dt);
      if (D.AirMen) D.AirMen.begin(THREE, D.CmdUnits.group(), cam, world.ground.heightAt);
      veilStep(dt, false);
    },
    worms(dt) {
      const c = S.camera.position;
      D.CmdWorms.sync({ game, ground: world.ground, fx: S.fx, inView: (x, z, m) => Math.hypot(x - c.x, z - c.z) < 650 + m, seen: () => true }, dt);
      if (D.AirSink) D.AirSink.update(dt);
    },
    end(dt) {
      D.CmdUnits.end(dt);
      if (D.AirUnload) D.AirUnload.update(dt);
      if (D.AirRoofs) D.AirRoofs.tend(THREE, game, S.buildings);
      if (D.AirMachinery) D.AirMachinery.update(dt);
      if (D.AirWorks) D.AirWorks.update(S.buildings, S.camera, dt);
      if (D.AirWreck) D.AirWreck.update(dt);
      if (D.AirField) D.AirField.update(dt);
      if (D.AirHurt) D.AirHurt.update(dt);
      if (D.AirSteady) D.AirSteady.update(dt);
      if (D.AirEase) D.AirEase.update(dt);
      if (D.AirRuts) D.AirRuts.update(dt);
      if (D.AirYard) D.AirYard.update(dt);
      if ((cullIn -= dt) <= 0) (cullIn = 0.25), cull();
      if (world.rock) D.AirRock.update(dt, sunX, sunZ);
      if (world.scrub) D.AirScrub.update(dt);
      if (D.AirShade) D.AirShade.update(dt);
      if (D.AirAhead) D.AirAhead.prepare();
    },

    /** Undress the ground for a moment so the command camera can look at it. Call the result to dress it again. */
    undress() {
      if (!S) return null;
      const W = world;
      const was = W.parts.map((P) => {
        const o = P.o, s = [o.material, o.customDepthMaterial, o.castShadow, o.visible];
        o.material = P.mat; o.customDepthMaterial = P.depth; o.castShadow = P.cast; o.visible = true;
        return s;
      });
      W.ground.kit.far.visible = true;
      if (D.AirSmokeShade) D.AirSmokeShade.undress(true);
      return {
        worms: layer,
        done() {
          W.parts.forEach((P, i) => ([P.o.material, P.o.customDepthMaterial, P.o.castShadow, P.o.visible] = was[i]));
          W.ground.kit.far.visible = false;
          if (D.AirSmokeShade) D.AirSmokeShade.undress(false);
        },
      };
    },
    flying: () => !!S,

    leave() {
      if (!S) return;
      const W = world;
      D.CmdWorms.clear(W.ground);
      D.Command.reclaim();
      S.scene.remove(W.ground.group, W.outer.group, layer);
      for (const P of W.parts) {
        P.o.material = P.mat;
        P.o.customDepthMaterial = P.depth;
        P.o.castShadow = P.cast;
        P.o.visible = true;
      }
      W.ground.kit.far.visible = true;
      W.ground.U.uFogOn.value = saved.fog;
      D.CmdUnits.end(0);
      if (D.AirEase) D.AirEase.leave();
      if (D.AirAhead) D.AirAhead.leave();
      if (D.AirShade) D.AirShade.leave();
      if (D.AirSmokeShade) D.AirSmokeShade.leave();
      if (W.scrub) D.AirScrub.leave();
      if (D.AirGust) D.AirGust.leave();
      if (W.rock) D.AirRock.leave();
      if (D.AirSink) D.AirSink.leave();
      if (D.AirMen) D.AirMen.leave();
      if (D.AirMachinery) D.AirMachinery.leave();
      if (D.AirWreck) D.AirWreck.leave();
      if (D.AirPivot) D.AirPivot.leave();
      if (D.AirRollout) D.AirRollout.leave();
      if (D.AirUnload) D.AirUnload.leave();
      if (D.AirSteady) D.AirSteady.leave();
      if (D.AirHurt) D.AirHurt.leave();
      if (D.AirDust) D.AirDust.leave();
      if (D.AirExhaust) D.AirExhaust.leave();
      if (D.AirBase) D.AirBase.leave();
      if (D.AirGather) D.AirGather.leave();
      if (D.AirRuts) D.AirRuts.leave();
      if (D.AirYard) D.AirYard.leave();
      if (D.AirField) D.AirField.leave();
      if (D.AirSite) D.AirSite.leave();
      if (D.AirRoofs) D.AirRoofs.leave();
      if (D.AirWorks) D.AirWorks.leave();
      D.CmdUnits.setAir(null);
      if (D.AirPaint) D.AirPaint.leave();
      D.CmdUnits.group().visible = false;
      S.fx.setAir(false);
      S.fx.setOverhead(false);
      S.ao.enabled = saved.ao;
      const sc = S.sun.shadow.camera;
      sc.left = sc.bottom = -80; sc.right = sc.top = 80; sc.near = 10; sc.far = 500;
      sc.updateProjectionMatrix();
      S.sun.shadow.bias = saved.bias;
      S.sun.shadow.normalBias = saved.nb;
      shadowSize(saved.size);
      S.backdrop.sky.material = sky.sky0;
      S.backdrop.horizon.material = sky.hor0;
      S.backdrop.horizon.scale.setScalar(1);
      S.camera.near = saved.near;
      S.camera.far = saved.far;
      S.camera.updateProjectionMatrix();
      D.FP.command.drop();
      S = null;
    },
    debug: () => ({ on: !!S, world, owner }),
  };
})(typeof window !== 'undefined' ? window : globalThis);
