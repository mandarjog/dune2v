/* global Dune2 */
/**
 * The quicksand whirlpool seen from the ornithopter. D.CmdWorms still moves and
 * shapes the funnel; this module only dresses it for the flight:
 *  - the running sand is shaded inside the flight's own ground material (no new
 *    sampler, and only within the block that already runs under an open funnel):
 *    avalanches with lobed fronts, cascading rills, tumbling clods, slumped scarps
 *    at the lip and a deep, lightless throat;
 *  - dust is torn off the walls and carried round, in sheets lying on the sand and
 *    low, broken curtains rooted in it, leaving the middle of the funnel in view;
 *  - caught hulls are dragged along on the wall and swallowed ones lurch under
 *    while sand pours over them.
 * Everything lives in a group of its own that the tactical inset never draws.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const SINK = 2.3; // seconds a swallowed hull takes to go under
  const HULLS = 3; // hulls whose going under stirs the sand and dust
  const MOST = 10; // swallowed hulls drawn at once

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

  // ---------- the running sand ----------
  const HEAD = `
    uniform vec4 uAqK; // on, greyness of the sky
    uniform vec4 uAqH[${HULLS}]; // hull x, z, size, strength
    // Nearly straight down the upper wall, curling in toward the throat.
    float aqWind(float q){ return 0.22 * log(q + 0.1) - 0.035 / (q + 0.18); }
    float aqWindD(float q){ float s = q + 0.18; return 0.22 / (q + 0.1) + 0.035 / (s * s); }
    float aqGo(float q){ float s = q + 0.25; return s * sqrt(s) * 1.25; }
    float aqGoD(float q){ return 1.875 * sqrt(q + 0.25); }
    // o: offset in radii. Returns tone, shade of hollows, share of running sand, and lean of the normal.
    vec3 aqFlow(vec2 o, vec2 gx, vec2 gy, float clk, float sd, float flow, out vec2 lean){
      float q = max(length(o), 2e-3);
      vec2 rd = o / q, tg = vec2(-rd.y, rd.x);
      float a = atan(o.y, o.x + 1e-5) / 6.2831853;
      float dW = aqWindD(q), dG = aqGoD(q);
      vec2 across = normalize(tg + rd * (6.2831853 * dW * q));
      vec2 along = vec2(across.y, -across.x); // down the path
      float r1 = dot(gx, rd), r2 = dot(gy, rd);
      vec2 g1 = vec2(dot(gx, tg) / (6.2831853 * q) + dW * r1, dG * r1);
      vec2 g2 = vec2(dot(gy, tg) / (6.2831853 * q) + dW * r2, dG * r2);
      vec4 wob = textureGrad(tQS, o * 0.45 + sd, gx * 0.45, gy * 0.45);
      vec2 uv = vec2(a + aqWind(q) + (wob.a - 0.5) * 0.08 + sd, aqGo(q) + clk * 1.2);

      // Whole avalanches, each sliding at its own time.
      vec2 s0 = vec2(2.0, 0.9);
      vec4 M = textureGrad(tQS, uv * s0 + vec2(0.17, 0.4), g1 * s0, g2 * s0);
      vec2 s1 = vec2(3.0, 1.2);
      vec4 A = textureGrad(tQS, uv * s1 + vec2(0.0, clk * 0.3), g1 * s1, g2 * s1);
      vec2 s2 = vec2(7.0, 2.6);
      vec4 B = textureGrad(tQS, uv * s2 + vec2(0.37, clk * 1.2), g1 * s2, g2 * s2);
      float mass = (M.a - 0.5) * 3.0 + (M.r - 0.5) * 2.0 + (A.r - 0.5) * 1.2;
      float run = smoothstep(-0.8, 0.8, mass);

      // Lobed fronts of sliding sheets: a steep leading edge and a long tail.
      float fph = fract(uv.y * 2.6 + M.a * 2.5 + (A.r - 0.5) * 1.2 + (B.r - 0.5) * 0.4);
      float fw = clamp(length(vec2(g1.y, g2.y)) * 2.6 * 1.5, 0.04, 0.3);
      float front = smoothstep(0.0, fw + 0.08, fph) * (1.0 - smoothstep(fw + 0.08, 0.6, fph));
      float toe = smoothstep(0.75, 1.0 - fw * 0.5, fph) * (1.0 - smoothstep(1.0 - fw * 0.5, 1.0, fph));
      float fk = smoothstep(0.3, 0.9, run) * (1.0 - smoothstep(0.12, 0.3, fw)) * smoothstep(0.2, 0.45, q);

      // Clods of broken crust tumbled round, in two crossfaded phases.
      float ph0 = fract(clk * 1.1 + wob.a * 0.9), ph1 = fract(ph0 + 0.5), bl = abs(ph0 * 2.0 - 1.0);
      vec2 mv = vec2(-(0.015 + 0.03 / (q + 0.3)), 0.4 / (q + 0.5)) * (0.3 + 0.7 * flow);
      vec2 s4 = vec2(12.0, 1.9);
      vec2 h1 = vec2(dot(gx, tg) / (6.2831853 * q), r1) * s4, h2 = vec2(dot(gy, tg) / (6.2831853 * q), r2) * s4;
      vec2 c0 = (vec2(a + sd, q) + mv * (ph0 - 0.5)) * s4, c1 = (vec2(a + sd, q) + mv * (ph1 - 0.5)) * s4 + 0.43;
      vec4 C = mix(textureGrad(tA, vec3(c0, 3.0), h1, h2), textureGrad(tA, vec3(c1, 3.0), h1, h2), bl);
      vec2 cn = mix(textureGrad(tB, vec3(c0, 3.0), h1, h2).xy, textureGrad(tB, vec3(c1, 3.0), h1, h2).xy, bl) * 2.0 - 1.0;
      float clod = (1.0 - run * 0.7) * smoothstep(0.2, 0.6, q) * 0.8;

      vec2 sl = (A.gb - 0.5) * 1.25 + (B.gb - 0.5) * 0.9 + (M.gb - 0.5) * 1.3;
      lean = across * sl.x + rd * sl.y + along * front * fk * 0.4 + (tg * cn.x + rd * cn.y) * clod * 0.9;
      float tone = (A.r - 0.5) * 0.6 + (B.r - 0.5) * 0.4 + (M.r - 0.5) * 0.3 + (run - 0.5) * 0.16 + (C.r - 0.5) * 0.4 * clod + front * fk * 0.07;
      float hollow = 0.5 - (A.r - 0.5) * 0.8 - (M.r - 0.5) * 1.4;
      hollow = clamp(hollow + toe * fk * 0.3 + (0.5 - C.g) * clod * 0.9, 0.0, 1.0);
      return vec3(tone, hollow, run);
    }`;

  const A_START = 'float inside = 1.0 - smoothstep(0.92, 1.22, q + (n3.r - 0.5) * 0.12);';
  const A_END = 'base = normalize(mix(base, vec3(0.0, 1.0, 0.0), amt * 0.8) + vec3(-sl.x, 0.0, -sl.y) * 1.5);';

  const BODY = `
        float aqOpen = smoothstep(1.5, 9.0, B.x) * softM;
        float aqGrey = uAqK.y;
        vec4 aqN = textureGrad(tQS, on * 0.5 + sd * 1.3, gdx / R * 0.5, gdy / R * 0.5);
        float aqWob = (aqN.a - 0.5) * 0.3 + (aqN.r - 0.5) * 0.15;
        float inside = 1.0 - smoothstep(0.88, 1.15, q + aqWob * 0.6);
        float aqHollow = 0.5, aqRun = 0.5, aqTone = 0.0;
        vec2 aqLean = vec2(0.0);
        if (q < 1.35) {
          vec3 fl = aqFlow(on, gdx / R, gdy / R, clk, sd, E.y, aqLean);
          float k = inside * (0.15 + 0.85 * E.y) * smoothstep(0.0, 0.1, qr);
          aqHollow = mix(0.5, fl.y, k); aqRun = mix(0.5, fl.z, k); aqTone = fl.x * k;
          lc *= max(0.5, 1.0 + aqTone * mix(0.9, 0.75, aqGrey));
          // Damp, darker sand lies between the paler running streams.
          lc *= mix(vec3(1.0), vec3(0.94, 0.9, 0.87), (1.0 - aqRun) * k);
          ln = mix(ln, aqLean * mix(0.8, 0.85, aqGrey), k);
        }
        // Broken, lumpy sand round the lip.
        float aqLip = smoothstep(0.85, 1.05, q) * (1.0 - smoothstep(1.2, 1.6, q + aqWob)) * E.x;
        if (aqLip > 0.01) {
          vec4 lc2 = textureGrad(tA, vec3(p / 16.0, 3.0), gdx / 16.0, gdy / 16.0);
          vec2 lcn = textureGrad(tB, vec3(p / 16.0, 3.0), gdx / 16.0, gdy / 16.0).xy * 2.0 - 1.0;
          lc *= 1.0 + (lc2.r - 0.5) * 0.18 * aqLip;
          ln += vec2(lcn.x, -lcn.y) * 0.5 * aqLip;
        }
        // Scarps where blocks of the lip have broken away and slid down the wall.
        if (q > 0.5 && q < 1.6 && aqOpen > 0.0) {
          float sect = textureLod(tQS, rd * 0.2 + sd * 0.71 + 0.3, 1.5).a;
          float sect2 = textureLod(tQS, rd * 0.45 + sd * 0.37, 1.5).r;
          float where = smoothstep(0.45, 0.65, sect + (sect2 - 0.5) * 0.5);
          float fw = clamp(gFoot / R * 6.0, 0.05, 0.3);
          float qq = q * 4.5 + aqWob * 4.0 + (sect2 - 0.5) * 1.5;
          float ph = fract(qq + clk * 0.3);
          float face = smoothstep(0.0, fw + 0.05, ph) * (1.0 - smoothstep(fw + 0.05, fw + 0.3, ph));
          float tread = smoothstep(fw + 0.15, 0.6, ph) * (1.0 - smoothstep(0.7, 1.0, ph));
          float band = smoothstep(0.55, 0.85, q) * (1.0 - smoothstep(1.0, 1.25, q + aqWob)) * where * B.y * aqOpen;
          band *= (1.0 - smoothstep(0.15, 0.3, fw) * 0.7) * mix(0.5, 1.0, smoothstep(0.6, 1.0, q));
          ln += rd * (tread * 0.2 - face * 0.6) * band;
          lc *= 1.0 - face * 0.12 * band + tread * 0.04 * band;
          amt = max(amt, band * 0.8 * loose * E.x);
        }
        col = mix(col, lc, amt);
        dn = mix(dn, ln, amt);
        gE *= 1.0 - amt;
        // Tremors shiver outward through the sand.
        if (E.z > 0.0) {
          float tw = E.z * loose * (1.0 - smoothstep(0.9, 2.4, q)) * smoothstep(0.25, 0.7, n2.g + n3.r * 0.4 - 0.15);
          float wv = sin(qr * 12.0 - E.w * 10.0 + n2.r * 8.0 + n3.g * 3.0);
          dn += rd * wv * 0.22 * tw;
          col *= 1.0 + wv * 0.045 * tw;
        }
        // Sand heaps against the uphill side of a sinking hull and pours away below it.
        for (int j = 0; j < ${HULLS}; j++) {
          vec4 Hh = uAqH[j];
          if (Hh.w <= 0.0) continue;
          vec2 ho = p - Hh.xy;
          float hd = length(ho) / Hh.z;
          if (hd > 2.2) continue;
          vec2 hn = ho / max(hd * Hh.z, 0.01);
          float ring = exp(-(hd - 0.9) * (hd - 0.9) * 5.0) * Hh.w * (1.0 - smoothstep(1.6, 2.2, hd));
          float up = dot(hn, rd);
          float nz = textureGrad(tQS, ho / Hh.z * 0.5 + vec2(0.0, clk), gdx / Hh.z * 0.5, gdy / Hh.z * 0.5).r - 0.5;
          dn += hn * ring * (0.5 + nz * 2.0);
          col *= 1.0 - ring * (0.25 - up * 0.15) + nz * ring * 0.6;
          col *= 1.0 - (1.0 - smoothstep(0.3, 1.1, hd)) * 0.35 * Hh.w;
        }
        // Less and less sky reaches down the walls; the throat is nearly lightless.
        float deep = clamp(-h0 / max(3.0, B.x), 0.0, 1.0) * smoothstep(1.0, 7.0, B.x);
        float dq = clamp(deep + aqTone * 0.15 + (aqHollow - 0.5) * 0.1 * deep, 0.0, 1.0);
        float occK = dq * (0.45 + 0.55 * dq);
        col *= mix(vec3(1.0), mix(vec3(0.56, 0.48, 0.42), vec3(0.55, 0.48, 0.43), aqGrey), occK * 0.9);
        float throat = (1.0 - smoothstep(0.0, 0.62, qr + aqTone * 0.3 + aqWob * 0.4)) * B.y * smoothstep(2.0, 8.0, B.x) * softM;
        col *= mix(vec3(1.0), vec3(0.32, 0.27, 0.24), throat * throat * 0.95);
        col *= 1.0 - (aqHollow - 0.5) * mix(0.2, 0.16, aqGrey) * inside;
        // Shadow cast by the far side of the hollow.
        if (h0 < -0.2) {
          vec2 sd2 = normalize(uSun.xz + 1e-4);
          float rs = uSun.y / max(0.2, length(uSun.xz)), sh = 1.0;
          for (int j = 1; j <= 5; j++) {
            float t = R * (0.1 + float(j) * float(j) * 0.055);
            float hs = churnH(i, o + sd2 * t) * softM;
            sh = min(sh, clamp(1.0 - (hs - h0 - rs * t) / (0.7 + t * 0.13), 0.0, 1.0));
          }
          shadowT = min(shadowT, sh);
        }
        // Under a grey sky the walls facing the bright side still stand apart.
        vec2 aqS = normalize(uSun.xz + 1e-4);
        col *= 1.0 + clamp(-dot(sl, aqS), -1.0, 1.0) * 0.45 * aqGrey * aqOpen;
        base = normalize(mix(base, vec3(0.0, 1.0, 0.0), amt * 0.8) + vec3(-sl.x, 0.0, -sl.y) * 1.7);`;

  /** Splice the flight's running sand into a flight ground fragment shader. Null if an anchor is missing. */
  function splice(src) {
    const a = src.indexOf(A_START), b = src.indexOf(A_END, a);
    if (a < 0 || b < 0 || !src.includes('void main()') || !src.includes('uniform sampler2D tQS;') || !src.includes('float gFoot;')) return null;
    const e = b + A_END.length;
    const old = src.slice(a, e);
    return (src.slice(0, a) + 'if (uAqK.x > 0.5) {' + BODY + '\n        } else {\n        ' + old + '\n        }' + src.slice(e)).replace('void main()', () => HEAD + '\nvoid main()');
  }

  const GK = { value: [1, 0, 0, 0] };
  const GH = { value: new Float32Array(HULLS * 4) };
  function dress(mat) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      const out = splice(sh.fragmentShader);
      if (!out) { api.broken = true; console.warn('airsink: shader anchor missing'); return; }
      sh.uniforms.uAqK = GK; sh.uniforms.uAqH = GH;
      sh.fragmentShader = out;
    };
    mat.customProgramCacheKey = () => key.call(mat) + '-airsink';
    return mat;
  }

  // ---------- dust ----------
  let flowTex = null, asked = false;
  function load(THREE) {
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    // The tileable wind-torn dust of the sandstorm: R masses, G light, B streamers.
    new THREE.TextureLoader().loadAsync(new URL('assets/fp/haboob_flow.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.anisotropy = 4;
      flowTex = t;
    }, () => {});
  }

  // [kind, r0, r1, height]: kind 0 lies on the sand, kind 1 stands up from it.
  const LAYERS = [
    [0, 1.65, 0.5, 0.9],
    [1, 0.8, 1.0, 8],
    [0, 1.8, 0.6, 3.0],
    [1, 1.0, 1.3, 13],
    [1, 1.25, 1.6, 7],
  ];
  const T = { gain: 1.0, dense: 1.0, tall: 1.0, amb: 0.42 };

  const PARS = `
    uniform sampler2D tD; uniform sampler2D tRel0; uniform sampler2D tG; uniform vec4 uField;
    uniform vec4 uA, uB, uC; uniform vec2 uK;
    uniform vec4 uM; // strength, clock, height, time
    uniform vec4 uL; // lean x, lean z, drive, openness
    uniform vec4 uT; // density, gain, greyness, how far it has yet to rise
    uniform vec3 alb, sunDir, sunCol, ambCol, fogCol; uniform float fogDen;
    uniform vec4 uH0[${HULLS}]; uniform vec4 uH1[${HULLS}]; // x, y, z, age | way x, way z, size, strength
    vec2 aqUv(vec2 p){ return ((p / uField.z + uField.w) * 8.0) / uField.xy; }`;

  const vert = (S) => `${PARS}
    ${S.SHAPE_GLSL}
    attribute vec4 aqV; // turn, t, layer, kind
    varying vec4 vQ; varying vec4 vS; varying vec3 vP; varying vec3 vO;
    void main(){
      float kind = aqV.w, t = aqV.y, lay = aqV.z;
      vQ = aqV; vS = vec4(0.0); vP = vec3(0.0); vO = vec3(0.0);
      if (kind > 1.5) {
        int s = int(lay + 0.5);
        vec4 h0 = uH0[s], h1 = uH1[s];
        if (h1.w < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 toEye = normalize(cameraPosition - h0.xyz);
        vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), toEye) + vec3(1e-4, 0.0, 0.0)), up = cross(toEye, rt);
        float k = h1.z, fore = position.z;
        vec2 c = vec2(aqV.x * 2.0 - 1.0, t * 2.0 - 1.0);
        vec3 mid = h0.xyz + vec3(0.0, 2.5 * k, 0.0) + toEye * fore * 3.5 * k;
        vec3 wp = mid + (rt * c.x * 11.0 + up * c.y * 9.0) * k;
        vO = vec3(c, fore);
        vS = vec4(wp.y - h0.y, h0.w, h1.w, dot(h1.xy, rt.xz));
        vP = wp;
        vec3 ray = normalize(cameraPosition - wp);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp + ray * (fore > 0.0 ? 8.0 : 1.5) * k, 1.0);
        return;
      }
      if (uM.x < 0.005) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float R = uA.z;
      vec2 o = position.xz * R;
      vec2 xz = uA.xy + o;
      vec2 fu = aqUv(xz);
      float soft = smoothstep(0.0, 1.0, textureLod(tG, fu, 0.0).a);
      float g = qsHeight(uA, uB, uC, uK, o) * soft;
      float y0 = textureLod(tRel0, fu, 0.0).r + g;
      float lift = kind > 0.5 ? t : 0.25 + lay * 0.15;
      float up = kind > 0.5 ? mix(-2.5, position.y * uM.z, t) : position.y * (0.6 + 0.4 * uM.z);
      // Sheets bridge the throat rather than plunge into it.
      if (kind < 0.5) up -= g * 0.12 * lay;
      vec3 wp = vec3(xz.x + uL.x * lift * lift, y0 + up, xz.y + uL.y * lift * lift);
      vec3 toEye = cameraPosition - wp; float dist = length(toEye); toEye /= max(dist, 1e-3);
      vec2 rd = normalize(position.xz);
      vec2 fl = normalize(uA.xy - cameraPosition.xz + 1e-3);
      float far = dot(rd, fl); // 1 on the far side
      float steep = smoothstep(0.5, 0.9, toEye.y);
      float seen = kind > 0.5
        ? smoothstep(0.15, 0.8, abs(dot(rd, normalize(toEye.xz + 1e-4)))) * mix(smoothstep(-0.5, 0.5, far), 1.0, steep * 0.7) * (1.0 - 0.45 * steep)
        : smoothstep(0.05, 0.3, toEye.y) * mix(mix(0.0, 1.0, smoothstep(-0.3, 0.6, far)), 0.8, steep);
      float low = clamp(-g / max(uB.x, 3.0), 0.0, 1.0);
      // Sun reaches the far wall; the near wall under the sun lies in shade.
      float shade = clamp(0.5 - dot(rd, normalize(sunDir.xz + 1e-4)) * 0.9, 0.0, 1.0);
      float lit = mix(1.0, shade, smoothstep(0.05, 0.5, low) * (1.0 - t * step(0.5, kind) * 0.8));
      vS = vec4(seen * smoothstep(8.0, 30.0, dist) * smoothstep(0.05, 0.6, soft), length(position.xz), lit, low);
      vO = vec3(o / R, up);
      vP = wp;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }`;

  const FRAG = `${PARS}
    varying vec4 vQ; varying vec4 vS; varying vec3 vP; varying vec3 vO;
    vec3 nz(vec2 uv, vec2 dx, vec2 dy){ return (textureGrad(tD, uv, dx, dy).rgb - 0.5) / 0.18; }
    vec3 shine(float lit, float core, float rel, float ahead){
      core *= 1.0 - 0.5 * uT.z;
      vec3 a = alb * mix(vec3(1.0, 0.99, 0.98), vec3(0.86, 0.81, 0.77), core) * exp(clamp(rel, -2.0, 2.0) * mix(0.14, 0.1, uT.z));
      lit = mix(lit, 0.35 + lit * 0.65, uT.z);
      return a * (ambCol * (1.0 - 0.2 * core + rel * 0.05) + sunCol * (0.15 + lit * 0.85 + ahead * 0.35 * (1.0 - core * 0.6))) * uT.y;
    }
    void main(){
      vec3 rd = vP - cameraPosition; float dist = length(rd); rd /= dist;
      float ahead = pow(max(dot(rd, sunDir), 0.0), 5.0);
      float fogK = 1.0 - exp(-fogDen * fogDen * dist * dist);
      float kind = vQ.w, clk = uM.y, sd = uA.w;
      vec3 col; float alpha;
      if (kind > 1.5) {
        float age = vS.y, fore = vO.z;
        vec2 c = vO.xy;
        float grow = 1.0 - exp(-age * 2.5);
        vec2 q = c / (0.55 + 0.45 * grow);
        vec2 uv = c * vec2(0.35, 0.3) + vec2(vQ.z * 0.37 + fore * 0.21 - age * 0.12 * sign(vS.w + 1e-3), -age * 0.1);
        vec2 dx = dFdx(uv) * 2.0, dy = dFdy(uv) * 2.0;
        vec3 A = nz(uv, dx, dy), B = nz(uv * 2.1 + 0.3 - vec2(0.0, age * 0.1), dx * 2.0, dy * 2.0);
        float body = 1.0 - length(q * vec2(1.0, 1.15));
        float d = smoothstep(-0.2, 0.8, body * 1.5 + A.x * 0.35 + B.z * 0.2);
        d *= smoothstep(-6.0, 0.0, vS.x + A.x * 2.0) * (1.0 - smoothstep(0.75, 1.0, max(abs(c.x), abs(c.y))));
        // The near layer closes over the hull only as it goes under.
        d *= fore > 0.0 ? 0.2 * smoothstep(0.1, 0.6, age) * smoothstep(-0.1, -0.6, c.y) + smoothstep(1.3, 2.0, age) * 0.55 : 0.9;
        alpha = d * vS.z * smoothstep(8.0, 25.0, dist);
        col = shine(clamp(0.6 + c.y * 0.4 + A.y * 0.25, 0.0, 1.2), clamp(body, 0.0, 1.0) * 0.6, A.y + B.z * 0.5, ahead) * 0.95;
      } else {
        float t = vQ.y, lay = vQ.z, young = uT.w;
        vec2 o = vO.xy;
        float q = max(length(o), 1e-3);
        vec2 rn = o / q, tg = vec2(-rn.y, rn.x);
        vec2 gx = dFdx(o), gy = dFdy(o);
        float a = atan(o.y, o.x + 1e-5) / 6.2831853;
        float r1 = dot(gx, rn), r2 = dot(gy, rn), a1 = dot(gx, tg) / (6.2831853 * q), a2 = dot(gy, tg) / (6.2831853 * q);
        // Where round the funnel dust is being torn up: a few uneven reaches that travel round.
        float turn = clk * 0.3 + sd;
        vec2 rr = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * rn;
        float reach = (textureLod(tD, rr * 0.12 + vec2(sd, 0.2 + clk * 0.01 + lay * 0.02), 6.0).r - 0.5) / 0.1;
        reach += 0.6 * sin(a * 6.2831853 - turn * 1.3 + sd * 2.0) + 0.6 * sin(a * 12.566 - turn * 1.7 + sd) + 0.35 * sin(a * 31.4 - turn * 2.3 + lay);
        // A moving funnel throws its dust back over the trail.
        float back = dot(rn, uC.xy) * uL.z;
        float gate = smoothstep(-0.7, 1.1, reach + back * 1.8);
        float d, core, rel, lit = vS.z;
        if (kind < 0.5) {
          // Streams drawn round and inward along the walls.
          float w = 0.3 * log(q + 0.15), dw = 0.3 / (q + 0.15);
          vec2 uv = vec2(a + w - clk * 0.06, q * 0.8 + clk * 0.25);
          vec2 g1 = vec2(a1 + dw * r1, r1 * 0.8), g2 = vec2(a2 + dw * r2, r2 * 0.8);
          vec2 s1 = vec2(0.8, 2.0), s2 = vec2(1.5, 4.0);
          vec3 A = nz(uv.yx * s1 + lay * 0.31 + sd, g1.yx * s1 * 1.5, g2.yx * s1 * 1.5);
          vec3 B = nz(uv.yx * s2 + vec2(clk * 0.15, lay * 0.7), g1.yx * s2 * 1.5, g2.yx * s2 * 1.5);
          float band = smoothstep(0.62 + lay * 0.08, 1.0 + lay * 0.06, q + A.x * 0.1) * (1.0 - smoothstep(1.15, 1.6 + back * 0.2, q + A.x * 0.12));
          band *= smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.75, 1.0, t));
          float n = A.x * 0.7 + B.z * 0.45 + B.x * 0.3;
          float body = band * (0.3 + 1.0 * gate) * 1.6 - 0.8;
          d = smoothstep(-0.1, 1.4, body + n * 0.5) * smoothstep(0.0, 0.3, band);
          d *= lay > 1.0 ? 0.5 : 0.75;
          core = clamp(body + 0.3, 0.0, 1.0) * (lay > 1.0 ? 0.3 : 0.7);
          rel = A.y * 0.8 + B.z * 0.5;
          lit *= clamp(0.7 + A.y * 0.3, 0.2, 1.15);
        } else {
          // Curtains rising off the sand, leaning into the turn.
          float pace = 1.5 - lay * 0.18;
          vec2 uv = vec2(a - clk * 0.08 * pace + t * 0.05, t * 0.22 - clk * 0.1);
          float dt1 = dFdx(t) * 0.22, dt2 = dFdy(t) * 0.22;
          vec2 g1 = vec2(a1, dt1), g2 = vec2(a2, dt2);
          vec2 s1 = vec2(3.0, 1.0), s2 = vec2(5.0, 1.8);
          vec3 A = nz(uv * s1 + lay * 0.23 + sd, g1 * s1 * 2.0, g2 * s1 * 2.0);
          vec3 B = nz(uv * s2 + vec2(-clk * 0.15, lay * 0.5), g1 * s2 * 2.0, g2 * s2 * 2.0);
          float top = 0.15 + 0.5 * gate + clamp(reach, -1.0, 1.5) * 0.15 + A.x * 0.12;
          float body = (top - t) * 2.4 - (1.0 - gate) * 1.2;
          float n = A.x * 0.6 + B.z * 0.55 + B.x * 0.35;
          d = smoothstep(-0.3, 1.3, min(body, 1.2) + n * 0.6);
          // No hard foot: it thickens out of the sand over a broken band.
          d *= smoothstep(-1.0, 3.5 + young * 5.0, vO.z + A.x * 1.5 + B.z * 0.8) * (1.0 - smoothstep(0.65, 1.0, t));
          d *= 1.0;
          core = clamp(body, 0.0, 1.0) * (1.0 - smoothstep(0.1, 0.6, t)) * (1.0 - young * 0.6);
          rel = A.y * 0.8 + B.z * 0.5;
          lit *= clamp(0.45 + t * 0.7 + A.y * 0.3, 0.1, 1.15);
        }
        alpha = (1.0 - exp(-d * 1.5 * uT.x * uM.y)) * vS.x;
        col = shine(lit, core, rel, ahead) * (1.0 - 0.3 * vS.w * (kind > 0.5 ? 1.0 - t : 1.0));
      }
      if (alpha < 0.004) discard;
      gl_FragColor = vec4(mix(col, fogCol, fogK), min(alpha, 0.9));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;

  let THREE = null, geo = null, group = null, C = null;
  const spare = [];
  let TQ, TQ2, TV;

  function geometry() {
    if (geo) return geo;
    const pos = [], info = [], idx = [];
    let n = 0;
    const grid = (nu, nv, fn) => {
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) fn(i / nu, j / nv);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const k = n + j * (nu + 1) + i;
        idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1);
      }
      n += (nu + 1) * (nv + 1);
    };
    LAYERS.forEach(([kind, r0, r1, h], l) => grid(64, kind ? 6 : 12, (u, t) => {
      const a = u * TAU, r = mix(r0, r1, kind ? t * t * 0.5 + t * 0.5 : t);
      pos.push(Math.cos(a) * r, h, Math.sin(a) * r);
      info.push(u, t, l, kind);
    }));
    for (const fore of [-1, 1]) for (let s = 0; s < HULLS; s++) grid(1, 1, (u, t) => { pos.push(0, 0, fore); info.push(u, t, s, 2); });
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aqV', new THREE.Float32BufferAttribute(info, 4));
    geo.setIndex(idx);
    return geo;
  }

  function kit() {
    let K = spare.pop();
    if (!K) {
      const V4 = () => ({ value: new THREE.Vector4() }), V3 = () => ({ value: new THREE.Vector3() });
      const U = {
        tD: { value: flowTex || D.FPQuicksand.texture(THREE) }, tRel0: { value: null }, tG: { value: null }, uField: { value: new THREE.Vector4(1, 1, 10, 10) },
        uA: { value: new THREE.Vector4(0, 0, 20, 0) }, uB: V4(), uC: V4(), uK: { value: new THREE.Vector2() },
        uM: V4(), uL: V4(), uT: V4(), alb: V3(), sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: V3(), ambCol: V3(), fogCol: V3(), fogDen: { value: 0 },
        uH0: { value: Array.from({ length: HULLS }, () => new THREE.Vector4()) }, uH1: { value: Array.from({ length: HULLS }, () => new THREE.Vector4()) },
      };
      const mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: vert(D.FPQuicksand), fragmentShader: FRAG, transparent: true, depthWrite: false,
        premultipliedAlpha: true, side: THREE.DoubleSide, forceSinglePass: true });
      const m = new THREE.Mesh(geometry(), mat);
      m.name = 'air-sink-dust';
      m.frustumCulled = false;
      m.renderOrder = 1.2;
      K = { m, U };
      // Drawn once with nothing to show, so that the first funnel compiles no shader.
      m.onAfterRender = (r, sc) => {
        if (!K.probe || (D.FPPrelink && D.FPPrelink.walking) || (sc && sc.overrideMaterial)) return;
        K.probe = false;
        if (!K.v) m.visible = false;
      };
    }
    const G = C.U;
    K.U.tRel0.value = G.tRel0.value; K.U.tG.value = G.tG.value; K.U.uField.value = G.uField.value;
    K.v = null; K.grow = 0; K.lx = K.lz = 0; K.spice = 0; K.met = false; K.clock = 0;
    K.U.uM.value.x = 0;
    for (const h of K.U.uH1.value) h.w = 0;
    if (!K.m.parent) group.add(K.m);
    return K;
  }
  function free(K) {
    K.v = null; K.probe = false; K.m.visible = false;
    K.U.uM.value.x = 0;
    for (const h of K.U.uH1.value) h.w = 0;
    spare.push(K);
  }

  // ---------- hulls ----------
  const floorAt = (x, z) => C.ground.heightAt(x, z) + C.ground.churnAt(x, z);
  const tall = (v) => (v.info && v.info.height) || 4;
  function tipTo(out, q0, dx, dz, ang, turn, roll) {
    out.copy(q0);
    if (roll) out.multiply(TQ2.setFromAxisAngle(TV.set(0, 0, 1), roll));
    if (turn) out.premultiply(TQ2.setFromAxisAngle(TV.set(0, 1, 0), -turn));
    if (ang) out.premultiply(TQ.setFromAxisAngle(TV.set(dz, 0, -dx), ang));
    return out;
  }

  /** How far out on the wall a caught hull is held, t seconds after it was caught. */
  const holdR = (r0, R, t) => mix(Math.max(r0, R * 0.62), R * 0.55, sstep(0, 1.2, t));

  /**
   * Where a swallowed hull is t seconds on. It sticks, lurches free in two heaves,
   * is dragged round and down the wall, and at last tips nose first under.
   */
  function drag(f, t, out) {
    const q = sat(t / SINK);
    // Two heaves: the ground gives, holds, and gives again.
    const heave = 0.5 * sstep(0.0, 0.42, q) + 0.5 * sstep(0.38, 1.0, q);
    const go = 0.55 * heave + 0.45 * q * q * (1.6 - 0.6 * q);
    const turn = (0.35 + 0.75 * go) * go;
    const r = mix(f.r0, Math.min(f.r0, f.R * 0.3), go);
    const a = f.a0 + turn;
    out.x = Math.cos(a) * r; out.z = Math.sin(a) * r;
    out.under = mix(f.under || 0, 2.0, 0.08 * sstep(0, 0.3, q) + 0.92 * Math.pow(sstep(0.25, 1, q), 1.9));
    out.turn = turn * 0.9;
    out.tilt = mix(f.tilt || 0, 1.0, sstep(0, 0.75, q));
    out.lurch = Math.sin(t * 6.5) * 0.14 * (1 - q) * sstep(0, 0.15, t);
    out.roll = (f.side || 1) * (0.15 + 0.55 * sstep(0.05, 0.8, q));
    out.dx = -Math.cos(a); out.dz = -Math.sin(a);
    return out;
  }
  const G3 = {};

  /** After D.CmdWorms.carry: hold a caught hull on the wall, where it can be seen going. */
  function carry(v, dt) {
    if (!C || api.off || !v.shift || !v.u) return;
    const H = v.held, o = v.obj;
    if (!H || !H.w || !(o.crowd && o.crowd.K)) return;
    if (C.units && C.units.get(v.u.id) !== v) return; // the inset's own stand-ins
    const P = H.w.pit, p = o.position;
    let S = v.airHeld;
    if (!S || S.H !== H) {
      let dx = p.x - P.x, dz = p.z - P.z;
      const d = Math.hypot(dx, dz);
      // Caught right over the middle: left trailing behind the way the funnel came.
      if (d < 3) (dx = P.tx), (dz = P.tz);
      S = v.airHeld = { H, a: Math.atan2(dz, dx), r0: d, t: 0, q: new THREE.Quaternion(), side: (v.u.id | 0) % 2 ? 1 : -1 };
    }
    S.t += Math.max(0, dt || 0);
    if (v.u.hp > 0) S.hp = v.u.hp;
    const e = sstep(0, 1, H.k), k = e * sstep(0, 0.35, S.t);
    const a = S.a + S.t * 0.5, r = holdR(S.r0, P.r, S.t);
    const ox = p.x + v.shift[0], oz = p.z + v.shift[2];
    const x = mix(ox, P.x + Math.cos(a) * r, k), z = mix(oz, P.z + Math.sin(a) * r, k);
    const under = H.under * mix(1, 0.8, k), ht = tall(v);
    const y = mix(p.y + v.shift[1], floorAt(x, z) - under * ht, k);
    S.under = under;
    S.tilt = Math.max(H.tilt, 0.5 * k);
    S.turn = H.turn + S.t * 0.4 * k;
    S.roll = S.side * (0.12 + 0.03 * k);
    const lurch = Math.sin(S.t * 9) * 0.05 * k;
    v.shift = [x - p.x, y - p.y, z - p.z];
    v.tip = tipTo(S.q, o.quaternion, -Math.cos(a), -Math.sin(a), S.tilt + lurch, S.turn, S.roll);
  }

  /** Take over a swallowed hull. False leaves it to D.CmdWorms. */
  function swallow(game, v) {
    if (!C || api.off) return false;
    const u = v.u, Q = D.FPQuicksand, o = v.obj;
    if (!o || !o.visible || !(o.crowd && o.crowd.K) || C.falls.length >= MOST || !Q.swallowed(game, u)) return false;
    const H = v.held, S = v.airHeld && v.airHeld.H === H ? v.airHeld : null;
    let w = H && H.w && !H.w.done ? H.w : null;
    if (!w) {
      let bd = 42;
      for (const c of D.CmdWorms.debug()) {
        const d = Math.hypot(o.position.x - c.pit.x, o.position.z - c.pit.z);
        if (c.shown && c.rose && d < bd) (bd = d), (w = c);
      }
    }
    if (!w || !w.shown) return false;
    const s = v.shift || [0, 0, 0], P = w.pit;
    const x = o.position.x + s[0], y = o.position.y + s[1], z = o.position.z + s[2];
    const ht = tall(v), under = S ? S.under : H ? H.under : 0;
    v.shift = null; v.tip = null; v.airHeld = null;
    // It goes under whole, wearing the damage it had, not the scorch of a burnt-out hull.
    v.u = Object.assign({}, u, { hp: Math.max(1, S && S.hp ? S.hp : (u.hpMax || 1) * 0.7) });
    w.gulpT = 0;
    const r0 = Math.hypot(x - P.x, z - P.z);
    C.falls.push({ v, w, t: 0, cx: P.x, cz: P.z, r0, R: P.r, a0: r0 > 0.5 ? Math.atan2(z - P.z, x - P.x) : Math.atan2(P.tz, P.tx), H: ht, under,
      dy: y + under * ht - floorAt(x, z), tilt: S ? S.tilt : H ? H.tilt : 0.1, turn: S ? S.turn : H ? H.turn : 0,
      side: (u.id | 0) % 2 ? 1 : -1, q0: o.quaternion.clone(), size: Math.max(3, ((v.info && v.info.len) || 7) * 0.55 * (o.scale ? o.scale.x : 1)), x, y: floorAt(x, z), z, dx: 1, dz: 0 });
    return true;
  }

  function tend(dt) {
    const F = C.falls;
    let n = 0;
    for (let i = F.length - 1; i >= 0; i--) {
      const f = F[i], w = f.w;
      f.t += dt;
      if (f.t >= SINK + 1.0 || w.done || !w.shown) { F.splice(i, 1); continue; }
      if (f.t >= SINK) continue;
      const g = drag(f, f.t, G3), o = f.v.obj;
      f.cx += (w.pit.x - f.cx) * ease(4, dt); f.cz += (w.pit.z - f.cz) * ease(4, dt);
      const x = f.cx + g.x, z = f.cz + g.z, fl = floorAt(x, z);
      f.x = x; f.y = fl; f.z = z;
      const l = Math.hypot(g.dx - g.dz, g.dz + g.dx);
      f.dx = (g.dx - g.dz) / l; f.dz = (g.dz + g.dx) / l;
      o.position.set(x, fl + f.dy * (1 - sstep(0, 0.3, f.t)) - g.under * f.H, z);
      tipTo(o.quaternion, f.q0, g.dx, g.dz, g.tilt + g.lurch, f.turn + g.turn, g.roll + g.lurch * 0.6);
      f.v.flag = null;
      f.v.aloft = f.v.fallen = true;
      D.CmdUnits.draw(f.v, dt);
    }
    for (const f of F) {
      if (n >= HULLS) break;
      const k = sstep(0, 0.3, f.t) * (1 - sstep(SINK * 0.8, SINK + 0.8, f.t));
      GH.value.set([f.x, f.z, f.size, k], n++ * 4);
    }
    for (; n < HULLS; n++) GH.value[n * 4 + 3] = 0;
  }

  // ---------- each frame ----------
  /** How much dust a visit throws up, 0 to 1. */
  function goal(v) {
    if (v.mode === 'rumble') return 0.35 * sstep(0.2, 1, v.ph);
    return v.mode === 'up' ? 1 : 0;
  }
  const ending = (v) => (v.mode === 'down' ? 1 - sstep(1.0, v.rose ? 3.2 : 1.4, v.down) : 1);

  function spiceAt(x, z) {
    const m = C.ground.U && C.ground.U.tMap && C.ground.U.tMap.value && C.ground.U.tMap.value.image;
    if (!m || !m.data) return 0;
    const i = Math.floor(x / 10), j = Math.floor(z / 10);
    return i < 0 || j < 0 || i >= m.width || j >= m.height ? 0 : m.data[(j * m.width + i) * 4] / 255;
  }

  function light(K, grey) {
    const U = K.U, sun = C.sun, hemi = C.hemi, sand = C.U.uSand.value;
    const soak = D.FPRain && D.FPRain.wetU ? D.FPRain.wetU.uWet.value[0] : 0;
    const wet = 1 - 0.45 * soak, sp = K.spice * 0.55;
    // The albedo of the sand it is torn from, lit as the ground is lit.
    // Under a grey sky the ground reads a little greyer than its albedo.
    U.alb.value.set(sand.x * wet * mix(1, 1.05, sp) * mix(1, 0.95, grey), sand.y * wet * mix(1, 0.55, sp), sand.z * wet * mix(1, 0.4, sp) * mix(1, 1.12, grey));
    U.sunDir.value.copy(C.dir);
    const ks = (sun.intensity / Math.PI) * mix(0.55, 0.6, grey);
    U.sunCol.value.set(sun.color.r * ks, sun.color.g * ks, sun.color.b * ks);
    const ka = (T.amb + hemi.intensity / Math.PI) * mix(1, 1.1, grey);
    const h = hemi.color, l = (h.r + h.g + h.b) / 3;
    const nt = mix(0.6, 0.25, grey);
    U.ambCol.value.set(mix(h.r, l, nt) * ka, mix(h.g, l, nt) * ka, mix(h.b, l, nt) * ka);
    const fog = C.scene.fog;
    if (fog) (U.fogCol.value.set(fog.color.r, fog.color.g, fog.color.b)), (U.fogDen.value = fog.density || 0);
  }

  function hideVeil(r, sc) { if (C && !api.off && sc === C.scene) this.geometry.setDrawRange(0, 0); }
  function showVeil() { this.geometry.setDrawRange(0, Infinity); }

  function step(K, v, dt, grey) {
    const P = v.pit, U = K.U, want = goal(v);
    if (!K.met) (K.met = true), (K.grow = v.mode === 'up' && v.age > 0.8 ? 1 : 0), (K.spice = spiceAt(P.x, P.z));
    K.grow += (want - K.grow) * ease(want > K.grow ? 2.8 : 1.2, dt);
    K.spice += (spiceAt(P.x, P.z) - K.spice) * ease(2, dt);
    K.clock += dt * (0.4 + 0.6 * K.grow + 0.3 * v.gulp);
    const end = ending(v), soak = D.FPRain && D.FPRain.wetU ? D.FPRain.wetU.uWet.value[0] : 0;
    const eye = C.camera.position, far = Math.hypot(P.x - eye.x, P.z - eye.z);
    const k = sstep(0.02, 0.6, K.grow) * end * sstep(2, 10, C.ground.roomAt(P.x, P.z)) * (1 - 0.65 * soak) * (1 - sstep(520, 680, far));
    const br = C.breeze || { x: 0, z: 0 };
    let lx = -v.vx * 0.45 + br.x * 1.5, lz = -v.vz * 0.45 + br.z * 1.5;
    const ll = Math.hypot(lx, lz);
    if (ll > 16) (lx *= 16 / ll), (lz *= 16 / ll);
    K.lx += (lx - K.lx) * ease(2, dt); K.lz += (lz - K.lz) * ease(2, dt);
    let n = 0;
    for (const f of C.falls) {
      if (f.w !== v || n >= HULLS) continue;
      const s = sstep(0, 0.25, f.t) * (1 - sstep(SINK * 0.75, SINK + 1.0, f.t)) * (1 - 0.6 * soak);
      U.uH0.value[n].set(f.x, f.y, f.z, f.t);
      U.uH1.value[n++].set(f.dx, f.dz, Math.max(0.6, Math.min(1.2, f.size / 5.2)), s);
    }
    for (let i = n; i < HULLS; i++) U.uH1.value[i].w = 0;
    K.m.visible = !api.off && (k > 0.01 || n > 0);
    if (!K.m.visible) return;
    if (flowTex) U.tD.value = flowTex;
    U.uA.value.set(P.x, P.z, P.r, P.seed);
    U.uB.value.set(P.depth, P.cone, P.rim, P.bank);
    U.uC.value.set(P.tx, P.tz, P.wake, 0);
    U.uK.value.set(P.bx, P.bz);
    U.uM.value.set(k, K.clock, (0.35 + 0.65 * K.grow) * T.tall * (1 + 0.25 * v.drive), v.t);
    U.uL.value.set(K.lx, K.lz, v.drive, v.open);
    U.uT.value.set(T.dense * (1 + 0.3 * sstep(80, 250, far)) * (1 - 0.2 * grey), T.gain, grey, v.mode === 'down' ? 0 : 1 - sstep(0.3, 0.9, K.grow));
    light(K, grey);
  }

  function clear() {
    for (const K of C.live.values()) free(K);
    C.live.clear();
    C.falls.length = 0;
    GH.value.fill(0);
  }

  const api = {
    off: false, broken: false, T, SINK, HULLS, MOST, dress, splice, load, drag, holdR, goal, ending, carry, swallow,

    /** The stand-in of the first frame of a flight, made ahead of it. */
    probeAhead(three, U) {
      if (C || !D.FPQuicksand || !D.CmdWorms || !U || !U.tRel0) return null;
      THREE = THREE || three;
      if (!group) {
        group = new THREE.Group(); group.name = 'air-sink';
        TQ = new THREE.Quaternion(); TQ2 = new THREE.Quaternion(); TV = new THREE.Vector3();
      }
      C = { U };
      try { const K = kit(); free(K); return K.m; } finally { C = null; }
    },
    /** ctx: { scene, camera, ground, U, sun, hemi, dir, units, breeze }. */
    enter(three, ctx) {
      if (C) api.leave();
      if (!D.FPQuicksand || !D.CmdWorms || !ctx.U || !ctx.U.tRel0) return;
      THREE = three;
      if (!group) {
        group = new THREE.Group(); group.name = 'air-sink';
        TQ = new THREE.Quaternion(); TQ2 = new THREE.Quaternion(); TV = new THREE.Vector3();
      }
      C = Object.assign({ live: new Map(), falls: [], veils: new Set() }, ctx);
      load(THREE);
      GK.value[0] = api.off ? 0 : 1;
      GH.value.fill(0);
      D.CmdWorms.air = api;
      ctx.scene.add(group);
      const K = kit();
      K.probe = true; K.m.visible = true;
      spare.push(K);
    },

    /** Once a frame, after D.CmdWorms.sync. */
    update(dt) {
      if (!C) return;
      const on = C.ground.U.uPits.value > 0;
      if (!on && !C.live.size && !C.falls.length) return;
      dt = Math.max(0, dt || 0);
      const md = D.FP && D.FP.command && D.FP.command.mood ? D.FP.command.mood() : null;
      const grey = md ? sat(md.k || 0) : 0;
      GK.value[1] = grey;
      tend(dt);
      for (const K of C.live.values()) K.seen = false;
      if (on) for (const v of D.CmdWorms.debug()) {
        if (!v.shown) continue;
        if (v.b && v.b.o.onBeforeRender !== hideVeil) {
          v.b.o.onBeforeRender = hideVeil; v.b.o.onAfterRender = showVeil;
          C.veils.add(v.b.o);
        }
        let K = C.live.get(v);
        if (!K) {
          if (ending(v) <= 0.01) continue;
          K = kit(); K.v = v; K.probe = false;
          C.live.set(v, K);
        }
        K.seen = true;
        step(K, v, dt, grey);
      }
      for (const [v, K] of C.live) if (!K.seen) (C.live.delete(v), free(K));
    },

    leave() {
      if (!C) return;
      clear();
      for (const o of C.veils) { delete o.onBeforeRender; delete o.onAfterRender; o.geometry.setDrawRange(0, Infinity); }
      for (const K of spare) { K.probe = false; K.m.visible = false; K.U.tRel0.value = K.U.tG.value = null; }
      if (D.CmdWorms.air === api) D.CmdWorms.air = null;
      group.removeFromParent();
      C = null;
    },

    /** For side-by-side measurement: off shows the shared look. */
    toggle(on) {
      api.off = !on;
      GK.value[0] = on ? 1 : 0;
      if (C && !on) for (const K of C.live.values()) K.m.visible = false;
    },
    stats: () => (C ? { funnels: C.live.size, falling: C.falls.length, drawn: [...C.live.values()].filter((K) => K.m.visible).length, tex: !!flowTex, broken: api.broken } : null),
    debug: () => C,
  };
  D.AirSink = api;
})(typeof window !== 'undefined' ? window : globalThis);
