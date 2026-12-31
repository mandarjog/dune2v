/* global Dune2 */
/**
 * Modelling kit for riveted First World War armor. Every part of an assembly is
 * merged into one mesh on a shared weathered-steel material. Local -z is forward.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;

  const HALF = Math.PI / 2;
  /** Surface kinds understood by the shader. */
  const KIND = { plate: 0, paint: 1, steel: 2, track: 3, wood: 4, cloth: 5, void: 6, mark: 7, brass: 8 };

  const NOISE = `
    float kh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float kn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(kh(i), kh(i + vec3(1,0,0)), f.x), mix(kh(i + vec3(0,1,0)), kh(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(kh(i + vec3(0,0,1)), kh(i + vec3(1,0,1)), f.x), mix(kh(i + vec3(0,1,1)), kh(i + vec3(1,1,1)), f.x), f.y), f.z); }
    `;

  // ---------- running tracks ----------
  // Track links and wheels stay merged into the hull. The `run` attribute says how each
  // vertex moves: (z, y, s, 1) rides the track loop from s meters along it, and
  // (z, y, r, 2) turns about the axle at (z, y) with radius r. Outlines run
  // counter-clockwise in (z, y), so going forward runs the bottom links toward +z.
  const STEPS = 256, ROWS = 64;
  const known = new Map();
  let loops = null;

  /** Remember a closed (z, y) outline for links to run around. */
  function loop(pts) {
    const key = pts.join(';');
    if (known.has(key)) return known.get(key);
    if (!loops) loops = new THREE.DataTexture(new Float32Array(STEPS * ROWS * 4), STEPS, ROWS, THREE.RGBAFormat, THREE.FloatType);
    const row = known.size % ROWS;
    const seg = [];
    let total = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > 1e-6) seg.push({ p, q, l, at: total });
      total += l;
    });
    const at = (s) => {
      s = ((s % total) + total) % total;
      let i = 0;
      while (i < seg.length - 1 && seg[i + 1].at <= s) i++;
      const g = seg[i], t = (s - g.at) / g.l;
      return [g.p[0] + (g.q[0] - g.p[0]) * t, g.p[1] + (g.q[1] - g.p[1]) * t];
    };
    const d = loops.image.data;
    for (let i = 0; i < STEPS; i++) {
      const s = (i / STEPS) * total, c = at(s), a = at(s - 0.08), b = at(s + 0.08);
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      d.set([c[0], c[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l], (row * STEPS + i) * 4);
    }
    loops.needsUpdate = true;
    const get = (i) => d.subarray((row * STEPS + i) * 4, (row * STEPS + i) * 4 + 4);
    const L = {
      row, total,
      /** [z, y, dz, dy] as the shader sees it. */
      sample(s) {
        const f = ((((s % total) + total) % total) / total) * STEPS, i = Math.floor(f), t = f - i;
        const A = get(i % STEPS), B = get((i + 1) % STEPS);
        const r = [0, 1, 2, 3].map((k) => A[k] + (B[k] - A[k]) * t), l = Math.hypot(r[2], r[3]) || 1;
        return [r[0], r[1], r[2] / l, r[3] / l];
      },
    };
    known.set(key, L);
    return L;
  }

  const RUN_PARS = `
    attribute vec4 run; uniform highp sampler2D runPath; uniform vec4 runBy;
    vec4 runAt(float s) {
      float f = fract(s / runBy.z) * ${STEPS}.0;
      int i = int(f), r = int(runBy.w + 0.5);
      vec4 q = mix(texelFetch(runPath, ivec2(i % ${STEPS}, r), 0), texelFetch(runPath, ivec2((i + 1) % ${STEPS}, r), 0), fract(f));
      q.zw = normalize(q.zw);
      return q;
    }
    vec2 runTurn(vec2 p, vec2 c) { return vec2(p.x * c.x - p.y * c.y, p.x * c.y + p.y * c.x); }`;
  const RUN_BODY = `
    vec2 runTo = run.xy; vec2 runC = vec2(1.0, 0.0);
    if (run.w > 0.5) {
      float go = position.x < 0.0 ? runBy.x : runBy.y;
      if (run.w < 1.5) {
        vec4 a = runAt(run.z), b = runAt(run.z + go);
        runC = vec2(dot(a.zw, b.zw), a.z * b.w - a.w * b.z);
        runTo = b.xy;
      } else {
        float t = go / run.z;
        runC = vec2(cos(t), sin(t));
      }
    }`;

  // ---------- ground-view finish ----------
  // Tanks seen from the ground get a richer finish than the command view and the craft:
  // satin enamel over rolled plate, chipped edges, rust runs, burnished track links,
  // caked earth low down and a different weathering on every tank.
  const GROUND_PARS = `
          varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE;
          uniform sampler2D tOcc; uniform sampler2D tDet; uniform vec3 camoA; uniform vec3 camoB; uniform float camoK; uniform float camoLine; uniform vec4 vary;
          // tWear: flaking field, rust runs, mud field. tSkin, tMud: relief in rg, gloss or grain in b.
          uniform sampler2D tWear; uniform sampler2D tSkin; uniform sampler2D tMud;
          ${NOISE}
          float kR = 0.8; float kM = 0.0; float kN = 1.0; float kO = 1.0; vec2 kB = vec2(0.0); float kGl = 1.0;
          vec3 kBend = vec3(0.0); float kSpec = 1.0; float kFar = 0.0;
          // Slope of a gentle swell across rolled plate.
          vec2 kWave(vec2 p) {
            vec2 a = vec2(2.3, 1.1), b = vec2(-1.4, 3.1), c = vec2(4.7, -3.3), d = vec2(1.3, 6.1);
            float w = sin(dot(p, vec2(0.9, -1.3)));
            return (a * cos(dot(p, a) + w * 1.5) * 0.4 + b * cos(dot(p, b) + 1.7 - w) * 0.3 + c * cos(dot(p, c) + w * 2.0) * 0.1 + d * cos(dot(p, d) + 4.0) * 0.08);
          }`;
  let GROUND_BODY = `
          float kind = floor(vS.x + 0.5);
          vec3 col = diffuseColor.rgb;
          vec2 uv = vMapUv;
          vec3 N0 = normalize(vN);
          float height = vS.z;
          // vary: x, y shift the weathering; z is how worn this tank is; w how dusty.
          float age = vary.z, dirt = vary.w;
          vec2 sh = vary.xy;
          vec3 det = texture2D(tDet, uv * 1.7).rgb - 0.5;
          vec3 det2 = texture2D(tDet, uv.yx * 0.43 + 0.31 + sh).rgb - 0.5;
          float fine = texture2D(tDet, uv * 4.3 + 0.17).r - 0.5;
          // Broad blotches in model space, so they run on across parts.
          vec2 wp = vec2(vP.z + vP.x * 0.8, height + vP.x * 0.6) + sh * 7.0;
          float broad = textureLod(tDet, wp * 0.11, 4.5).r - 0.5;
          float mid = textureLod(tDet, wp * 0.31 + 0.5, 3.0).r - 0.5;
          float side = 1.0 - abs(N0.y);
          float up = smoothstep(0.3, 1.0, N0.y);
          bool known = kind == 3.0 && vE.w > 19.0;
          bool isLink = known || (kind == 3.0 && vS.y > 0.4);
          float edge = vE.x < -0.5 || isLink ? 9.0 : min(min(vE.x, vE.y), min(vE.z, vE.w));
          // Meters under one pixel: fine relief and crisp thresholds relax with distance.
          float px = length(fwidth(vP));
          kFar = smoothstep(0.012, 0.06, px);
          float near = 1.0 - smoothstep(0.004, 0.02, px);
          float aa = 0.02 + kFar * 0.12 + (1.0 - near) * 0.03;
          vec2 mu = uv * (kind < 0.5 ? 3.2 : 2.0); // meters
          vec3 wr = texture2D(tWear, mu * 0.62 + sh * 0.37).rgb;
          vec3 sk = texture2D(tSkin, mu * 0.9).rgb - 0.5;
          vec3 md = texture2D(tMud, mu * 0.8 + 0.21).rgb - 0.5;
          vec2 micro = texture2D(tSkin, mu.yx * 3.1 + 0.4).rg - 0.5;
          float dusty = 1.0, seam = 0.0, grit = 0.0, kS = 1.0;
          float n3 = det2.r * 2.5 + det.r * 1.5;

          // Which way each rim lies, in view space, and how far below the top rim this is.
          vec3 sdx = dFdx(-vViewPosition), sdy = dFdy(-vViewPosition);
          vec4 edx = dFdx(vE), edy = dFdy(vE);
          vec3 gN = normalize(vNormal);
          vec3 r1 = cross(sdy, gN), r2 = cross(gN, sdx);
          float rdet = dot(sdx, r1);
          float rinv = abs(rdet) > 1e-12 ? 1.0 / rdet : 0.0;
          vec3 upV = viewMatrix[1].xyz;
          float below = 9.0, above = 9.0;
          vec3 bend = vec3(0.0);
          // The commander's own gun and mount, seen from arm's length, carry a finer finish.
          bool own = kind < 1.5 && abs(vS.w) > 2.5;
          if (edge < 8.0 && kind < 1.5) {
            float bw = max(own ? 0.016 : 0.045, px * 2.5);
            for (int i = 0; i < 4; i++) {
              vec3 gr = (edx[i] * r1 + edy[i] * r2) * rinv;
              float gl = length(gr);
              if (gl < 0.3 || gl > 20.0) continue;
              vec3 gd = gr / gl; gl = max(gl, 0.5);
              float e = vE[i] / gl;
              float b = 1.0 - smoothstep(0.0, bw, vE[i]);
              bend -= gd * b * b;
              float dn = dot(gd, upV);
              if (dn < -0.6) below = min(below, e);
              if (dn > 0.6) above = min(above, e);
            }
            kBend = bend * 0.75 * (1.0 - kFar * 0.7);
          }
          if (kind < 1.5 || kind == 7.0) {
            bool plate = kind < 0.5, mark = kind > 6.5;
            vec3 tx = texture2D(map, uv).rgb;
            vec3 oc = plate ? texture2D(tOcc, uv).rgb : vec3(1.0, 0.62, 0.0);
            float pv = plate ? tx.r - 0.5 : det.r * 0.6;
            float grime = plate ? tx.g : clamp(det2.r * 1.6 + 0.1, 0.0, 1.0);
            float chip = plate ? tx.b : clamp((det.r + det2.r) * 2.2 - 0.4, 0.0, 1.0) * (mark ? 0.55 : 0.9);
            if (camoK > 0.0 && vS.w > 0.0) {
              vec3 q = vec3(vP.x + vP.z * 0.37 + sh.x * 9.0, height, vP.z - vP.x * 0.21 + sh.y * 9.0) * camoK;
              float brush = det2.r * 0.12 + det.r * 0.04;
              float n1 = kn(q) * 0.7 + kn(q * 2.6 + 4.0) * 0.3 + brush;
              float n2 = kn(q * 1.2 + 17.0) * 0.7 + kn(q * 3.0 + 9.0) * 0.3 - brush;
              float e = max(camoLine > 0.5 ? 0.006 : 0.025, min(px * camoK * 0.8, 0.08));
              float a1 = smoothstep(0.52 - e, 0.52 + e, n1);
              float a2 = smoothstep(0.56 - e, 0.56 + e, n2);
              vec3 base = col;
              col = mix(col, camoA, a1);
              col = mix(col, camoB, a2 * (1.0 - a1));
              col = max(base + (col - base) * 1.2, 0.0);
              float ln = max(1.0 - smoothstep(0.006, 0.014, abs(n1 - 0.52)), (1.0 - smoothstep(0.006, 0.014, abs(n2 - 0.56))) * (1.0 - a1));
              col *= 1.0 - ln * camoLine * 0.7;
            }
            float lum = dot(col, vec3(0.3, 0.6, 0.1));
            float fade = 0.5;
            if (!mark) {
              // Each tank left the works a slightly different shade.
              col = max(mix(vec3(lum), col, 1.2), 0.0);
              col *= mix(vec3(1.05, 1.0, 0.94), vec3(0.96, 1.0, 1.04), fract(sh.x * 3.7)) * (0.88 + 0.18 * fract(sh.y * 5.3));
              // Lightly sun-bleached patches, strongest on decks and high on the hull.
              fade = clamp(0.3 + broad * 4.0 + mid * 1.5 + up * 0.25 + (height - 1.6) * 0.1 + (age - 0.5) * 0.3, 0.0, 1.0);
              col *= mix(0.95, 1.17, fade);
            }
            col *= 1.0 + pv * 1.0 + det2.r * 0.4 + fine * 0.15 + sk.b * 0.25;
            // Rain streaks: soot and a little rust bleeding from the seams.
            float g = clamp(grime * (0.7 + age * 0.4), 0.0, 1.0) * (0.18 + side * 0.55);
            vec3 stain = mix(vec3(0.45, 0.42, 0.38), vec3(0.62, 0.45, 0.33), smoothstep(0.02, 0.1, mid));
            col = mix(col, col * stain, g * 0.75);
            // Rust runs bleeding down from seams and from the top rim of each plate.
            float runSrc = max(max(smoothstep(0.1, 0.5, grime), 1.0 - smoothstep(0.1, 0.9, below + mid * 3.0)), smoothstep(-0.02, 0.1, mid + (age - 0.5) * 0.08) * 0.55);
            float runs = clamp(wr.g * 1.6, 0.0, 1.0) * runSrc * smoothstep(0.4, 0.8, side) * (0.45 + age * 0.5) * (mark ? 0.4 : 1.0);
            runs = clamp(runs, 0.0, 1.0);
            col = mix(col, mix(col * vec3(0.7, 0.52, 0.42), vec3(0.09, 0.045, 0.026), 0.45), runs * 0.75);

            // Chipped paint: crisp flakes along seams and the rims of plates.
            float knock = smoothstep(-0.05, 0.07, texture2D(tDet, wp * 0.55 + 0.7).r - 0.5 + mid * 0.8 + (age - 0.5) * 0.04);
            float reach = (0.04 + 0.04 * age) * (0.15 + 0.85 * knock) * (own ? 0.5 : 1.0);
            float nearEdge = mark ? 0.0 : 1.0 - smoothstep(0.0, reach * 1.6, edge);
            float fl = clamp(0.5 + (texture2D(tWear, mu * 1.3 + 0.5 + sh).r * 0.55 + wr.r * 0.45 - 0.5) * 1.35, 0.0, 1.0);
            float field = fl * 0.75 + (plate ? chip * 0.45 : (det.r + det2.r) * 0.6) + nearEdge * 0.5 + (age - 0.5) * 0.08;
            if (own) {
              // Handled plate: scuffed paint, fine scratches and a few small flakes.
              float fl2 = texture2D(tWear, mu * 3.7 + 0.13).r;
              fl = mix(fl, fl2, 0.45);
              field = fl * 0.75 + (det.r + det2.r) * 0.6 + nearEdge * 0.55 + (age - 0.5) * 0.08 + 0.1;
            }
            if (vS.y > 0.0) field += vS.y * (vS.y > 0.9 ? mix(0.0, 0.5, knock) : 0.3);
            float th = mark ? 1.05 : 1.0;
            float wear = smoothstep(th - aa, th + aa, field);
            float primer = smoothstep(th - 0.07 - aa, th - 0.05 + aa, field) * (1.0 - wear);
            col = mix(col, mix(col * 0.6, vec3(0.07, 0.045, 0.035), 0.5), primer * 0.7);
            // Fresh knocks show bright steel; older flakes have gone to rust.
            float rusty = smoothstep(-0.14, 0.08, det2.r + mid * 1.2 - nearEdge * 0.06 + (age - 0.5) * 0.08);
            vec3 steelC = vec3(0.22, 0.21, 0.2) * (1.0 + md.b * 1.2);
            vec3 rustC = mix(vec3(0.055, 0.033, 0.022), vec3(0.12, 0.062, 0.035), clamp(0.5 + md.b * 2.5, 0.0, 1.0));
            col = mix(col, mix(steelC, rustC, rusty), wear);
            // Satin enamel, rubbed smoother in places and dulled where faded or stained.
            float paintR = 0.4 + (oc.g - 0.62) * 0.8 + sk.b * 0.45 + fade * 0.1 + g * 0.12 + runs * 0.25 + mid * 0.6;
            kR = mix(clamp(paintR, 0.28, 0.8), mix(0.36 + md.b * 0.3, 0.88, rusty), wear);
            kM = wear * (1.0 - rusty) * 0.9;
            kSpec = mix(1.5, 1.0, max(wear, runs));
            kO = oc.r;
            seam = 1.0 - oc.r;
            col *= mix(0.35, 1.0, oc.r);
            kN = plate ? 1.6 : 0.0;
            // Rolled plate is never quite flat; the skin of the paint and the pits in bare metal.
            kB = kWave(mu * 1.3) * (plate ? 0.05 : 0.035) + (sk.rg * 0.25 + micro.yx * 0.18 * near) * (mark ? 0.4 : 1.0);
            kB = mix(kB, md.rg * 0.6, wear * 0.7);
            if (own) {
              // The orange peel of brushed enamel and the hammer marks under it.
              vec3 sk2 = texture2D(tSkin, mu * 2.3 + 0.61).rgb - 0.5;
              kB = kWave(mu * 4.0) * 0.022 + (sk.rg * 0.4 + sk2.rg * 0.45 * near + md.rg * 0.12 * near) * (1.0 - kFar);
              kB = mix(kB, md.rg * 0.6, wear * 0.7);
              col *= 1.0 + (sk2.b * 0.3 + md.b * 0.15) * near;
              kR += sk2.b * 0.25 * near + 0.04;
              col *= 1.06;
              kSpec = mix(1.2, 1.0, max(wear, runs));
            }
            if (vS.y > 0.9) {
              kS = mix(0.6, 1.0, knock);
              dusty = 0.3;
            }
            if (vE.x < -0.5) {
              // The narrow top of a side plate: broken glints instead of one bright line.
              col *= mix(0.5, 0.85, knock);
              kR = mix(0.9, 0.55, knock);
              kS = mix(0.25, 0.7, knock);
              dusty = mix(0.1, 0.5, knock);
            }
            if (mark) { dusty = 0.6; kSpec = 1.0; kR = max(kR, 0.55); }
            if (vS.y < 0.0) { dusty = 0.5; col *= 0.72; kR = 0.6; kSpec = 1.0; }
          } else if (kind < 3.5) {
            float v = det.r + det2.r * 0.8;
            kN = 0.0;
            kB = sk.rg * 0.18 + micro.yx * 0.12 * near;
            vec3 rustC = mix(vec3(0.05, 0.032, 0.023), vec3(0.11, 0.06, 0.036), clamp(0.5 + md.b * 2.5, 0.0, 1.0));
            if (kind < 2.5) {
              // Gun steel and fittings: blued, oiled metal with patches of bloom.
              float rust = smoothstep(0.55, 1.1, wr.r * 0.7 + 0.15 - v * 0.8 + (age - 0.5) * 0.1) * 0.45;
              col = mix(col * vec3(2.2, 2.25, 2.4) * (1.0 + v * 1.0 + sk.b * 0.3), rustC, rust);
              kM = mix(0.85, 0.3, rust);
              kR = mix(0.4 + sk.b * 0.2 + det.r * 0.3, 0.8, rust);
              dusty = 0.35;
              if (vE.w > 39.0) {
                // The commander's own gun. vE: polish, crevice, how far it is turned work, 40 + heat.
                // uv runs along the barrel in u and around it in v.
                // Multisampling reads these past the edge of thin triangles; held in range, no pixel flares.
                vec3 gE = clamp(vE.xyz, 0.0, 1.0);
                float heat = clamp(vE.w - 40.0, 0.0, 1.0), turnedK = gE.z;
                vec3 g1 = texture2D(tSkin, mu * vec2(2.6, 1.3) + 0.27).rgb - 0.5;
                // Tool marks around the barrel and scuffs drawn along it.
                float ring = texture2D(tDet, vec2(mu.x * 7.0, mu.y * 0.6) + 0.4).r - 0.5;
                vec2 w2 = texture2D(tWear, vec2(mu.y * 4.0, mu.x * 0.7) + 0.2).rg;
                float scuff = w2.g, flake = clamp(w2.r * 0.6 + 0.2 + fine * 1.2, 0.0, 1.0);
                float grain = (g1.b * 0.5 + md.b * 0.2 + fine * 0.3 + ring * 0.75 * turnedK) * near;
                vec3 base = diffuseColor.rgb * vec3(2.2, 2.25, 2.4);
                vec3 c0 = base * max(0.5, 1.25 + v * 0.8 + sk.b * 0.25 + grain * 0.6);
                float rust2 = smoothstep(0.7, 1.15, wr.r * 0.45 + flake * 0.4 + 0.1 - v * 0.6 + gE.y * 0.35 + (age - 0.5) * 0.08) * 0.5;
                c0 = mix(c0, rustC, rust2);
                // Edges handled and rubbed bright, in broken stretches.
                float pol = gE.x * (0.55 + flake * 0.9) + scuff * 0.5 * turnedK * (0.4 + gE.x);
                pol = smoothstep(0.3 - aa, 0.75 + aa, pol) * (1.0 - gE.y);
                c0 = mix(c0, max(vec3(0.24, 0.24, 0.25), base * 1.2) * (1.0 + grain * 0.5), pol * 0.7);
                // Heat colours the chase toward the muzzle: straw, then violet, then soot.
                float hz = heat + (wr.r - 0.5) * 0.25 + v * 0.3;
                vec3 tintH = mix(vec3(1.0), vec3(1.25, 1.02, 0.78), smoothstep(0.15, 0.4, hz));
                tintH = mix(tintH, vec3(0.95, 0.9, 1.25), smoothstep(0.4, 0.6, hz));
                c0 *= tintH;
                float soot = smoothstep(0.72, 1.05, hz) * 0.45;
                c0 = mix(c0, vec3(0.035, 0.033, 0.032), soot);
                col = c0 * mix(1.0, 0.55, gE.y);
                kM = mix(mix(0.85, 0.3, rust2), 0.95, pol) * (1.0 - soot * 0.6);
                kR = mix(0.4 + sk.b * 0.15 + det.r * 0.2 + grain * 0.25, 0.8, rust2);
                kR = mix(mix(kR, 0.33 + grain * 0.15, pol), 0.85, soot) + gE.y * 0.2;
                kB = (sk.rg * 0.12 + g1.rg * 0.22 * near + md.rg * 0.2 * near * rust2 + vec2(ring * 0.15, 0.0) * turnedK * near) * (1.0 - kFar);
                kO = 1.0 - gE.y * 0.5;
                kS = 1.0 - gE.y * 0.6;
                dusty = 0.3 * (1.0 - pol * 0.7);
              }
            } else if (vS.y < 0.1) {
              // The shadowed frame inside the track: oily iron and packed dirt.
              vec3 it = texture2D(map, uv * 0.9).rgb;
              float fleck = smoothstep(-0.05, 0.18, det.r + fine * 0.6 + det2.r * 0.4);
              col = mix(vec3(0.035, 0.031, 0.028), vec3(0.085, 0.052, 0.034), clamp(fleck * 0.6 + it.b * 0.4, 0.0, 1.0)) * max(0.3, 0.5 + it.r + md.b * 1.5) * (1.0 - it.g * 0.4);
              // Shadowed where the links overhang the frame.
              float tuck = mix(0.4, 1.0, smoothstep(0.02, 0.16, edge)) * mix(0.5, 1.0, step(0.9, abs(N0.x)));
              col *= tuck;
              kM = 0.3; kR = 0.65 + sk.b * 0.8; dusty = 0.0; kS = tuck;
              grit = clamp((0.32 + 0.25 * (1.0 - smoothstep(0.2, 1.6, height)) + dirt * 0.1) * (0.8 + n3 * 1.1 + (wr.b - 0.5)), 0.0, 0.6) * tuck;
            } else if (isLink) {
              // Track links: dark oxidized plate, with the grousers and rims ground bright.
              // vE: across the link, along it, outward, and how worn this part of it is.
              float tint = clamp(col.r / 0.072, 0.3, 1.9);
              float ground = smoothstep(0.45, 1.0, known ? vE.w - 20.0 : vS.y);
              float ax = known ? abs(vE.x) : 0.5, al = known ? vE.y : 0.0;
              float rimL = known ? max(smoothstep(0.7, 1.0, ax), smoothstep(0.6, 1.0, abs(al))) : 0.3;
              float crown = known ? smoothstep(0.2, 1.0, vE.z) : 0.5;
              float shine = clamp(ground * (0.45 + tint * 0.3 + crown * 0.2) + v * 0.7 + (wr.r - 0.5) * 0.6 + (tint - 1.0) * 0.25 + rimL * 0.25 * (1.0 - ground), 0.0, 1.0);
              shine = smoothstep(0.3 - aa, 0.8 + aa, shine);
              float fleck = smoothstep(0.35, 0.85, 1.0 - wr.r - v * 0.5);
              vec3 iron = mix(vec3(0.045, 0.041, 0.038), rustC * 0.85, fleck * 0.7) * (0.8 + tint * 0.25);
              col = mix(iron, vec3(0.3, 0.3, 0.31) * (0.8 + tint * 0.2), shine) * max(0.4, 1.0 + det.r * 0.8 + md.b * 1.0);
              kM = mix(0.3, 0.7, shine);
              kR = mix(0.62, 0.36, shine) + sk.b * 0.4;
              kB = md.rg * mix(0.45, 0.15, shine) * (1.0 - kFar);
              dusty = 0.0;
              // Earth packed into the hollow of each link and between the grousers.
              float hollow = known ? (1.0 - smoothstep(0.1, 0.9, abs(al - 0.05))) * (1.0 - smoothstep(0.65, 1.05, ax)) : 0.5;
              float base = 0.16 + 0.2 * (1.0 - smoothstep(0.2, 1.6, height)) + dirt * 0.1;
              float packed = smoothstep(0.75 - aa * 2.0, 1.05 + aa * 2.0, wr.b * 0.8 + hollow * 0.4 + dirt * 0.2 - (tint - 1.0) * 0.25);
              grit = clamp(base * (0.8 + n3) + packed * 0.35, 0.0, 0.7) * (1.0 - shine * 0.85);
              // Seen edge-on, the link plates would merge into one bright strip.
              kS = mix(1.0, 0.6, up * (1.0 - ground * 0.5));
            } else {
              // Exhausts and other hot, rusted iron.
              float rust = smoothstep(0.25, 0.6, wr.r - v * 0.5);
              col = mix(col * 1.4, rustC, rust * 0.85) * (1.0 + v * 1.5);
              kM = mix(0.7, 0.1, rust); kR = mix(0.5, 0.9, rust); dusty = 0.4;
              kB = md.rg * 0.5 * rust;
            }
          } else if (kind < 4.5) {
            col *= 1.0 + det.g * 1.6 + det2.r * 0.5; kR = 0.8; kN = 0.0; kB = vec2(0.0, det.g * 0.8);
          } else if (kind < 5.5) {
            col *= 1.0 + det.b * 1.3 + det2.b * 0.8 + det2.r * 0.4; kR = 1.0; kN = 0.0; kS = 0.4; kB = md.rg * 0.3;
          } else if (kind < 6.5) {
            kR = 1.0; kN = 0.0; dusty = 0.0; kO = 0.2; kS = 0.3;
          } else {
            kM = 0.9; kR = 0.35 + sk.b * 0.4; kN = 0.0; dusty = 0.4;
          }
          // Caked mud low down with a ragged, spattered top; it clings in the hollows of the plate.
          float hollowK = clamp((1.0 - vOcc) * 2.5, 0.0, 1.0);
          float top = 0.75 + dirt * 0.4 + broad * 1.5;
          float h = height + det2.r * 0.5 + mid * 1.2;
          float load = (1.0 - smoothstep(top * 0.2, top * 1.45, h)) * 1.15 + (1.0 - smoothstep(0.0, 0.2, above)) * 0.2 * side * (1.0 - smoothstep(0.8, 1.6, height)) + seam * 0.3;
          float mw = 0.1 + aa * 1.5;
          float mudF = load + (wr.b - 0.5) * 0.9 * smoothstep(0.0, 0.3, load);
          float cake = smoothstep(1.0 - mw, 1.0 + mw, mudF);
          // A thin film of dust over everything low, and drifts on the decks, thickest in corners and seams.
          float film = (1.0 - smoothstep(0.3, 2.2, h)) * (0.06 + dirt * 0.1) * (0.5 + wr.b);
          float lie = 0.15 + dirt * 0.3 + broad * 3.0 + mid * 2.5 + hollowK * 0.45 + seam * 0.6;
          float drift = up * max(smoothstep(0.25, 0.8, lie + (wr.b - 0.5) * 0.6) * 0.7, clamp(lie - 0.05, 0.0, 0.6));
          drift = max(drift, up * 0.08 * (0.5 + wr.b));
          float under = 1.0 - smoothstep(0.2, 0.8, -N0.y) * 0.6;
          float solid = clamp(max(cake * 0.8, drift) * dusty * under + grit, 0.0, 0.9);
          float dust = clamp(max(solid, film * dusty * under), 0.0, 0.9);
          float dry = clamp(smoothstep(0.0, 1.0, h) * 0.7 + up * 0.5 + mid * 2.0, 0.0, 1.0);
          vec3 earth = mix(vec3(0.16, 0.11, 0.068), vec3(0.34, 0.25, 0.16), dry) * max(0.4, 1.0 + md.b * 1.5 + det.r * 0.4 + (wr.b - 0.5) * 0.4);
          if (grit > 0.0) earth *= 0.8;
          col = mix(col, earth, dust);
          kR = mix(kR, 0.95, dust);
          kM *= 1.0 - dust;
          kSpec = mix(kSpec, 0.6, dust);
          kN *= 1.0 - solid * 0.5;
          kB = mix(kB, md.rg * 1.2 * (1.0 - kFar * 0.8), solid);
          kBend *= 1.0 - solid * 0.5;
          kGl = kS;
          float ao = clamp(vOcc, 0.0, 1.0);
          kO *= ao;
          diffuseColor.rgb = max(col, 0.0) * mix(0.5, 1.0, ao);`;
  const GROUND_NORMAL = `vec3 mapN = texture2D(normalMap, vMapUv).xyz * 2.0 - 1.0;
           mapN.xy = mapN.xy * kN + kB;
           normal = normalize(tbn * mapN);`;
  const FINISH_NORMAL = `vec3 mapN = texture2D(normalMap, vMapUv).xyz * 2.0 - 1.0;
           mapN.xy = mapN.xy * kN + kB * clamp(kGl * 1.5, 0.0, 1.0);
           normal = normalize(tbn * mapN + kBend);`;
  // Reflections of a sky over a darker horizon, so that steel reads as steel.
  const FINISH_ENV = `
           #if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )
           {
             vec3 kRef = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
             float kW = 0.04 + material.roughness * 0.5;
             float kSky = smoothstep(-kW, kW + 0.08, kRef.y);
             float kAround = 0.85 + 0.3 * sin(atan(kRef.z, kRef.x) * 3.0 + kRef.y * 4.0);
             vec3 kShape = mix(vec3(0.7, 0.62, 0.55), vec3(1.3) * kAround, kSky);
             radiance *= mix(vec3(1.0), kShape, (1.0 - smoothstep(0.5, 0.9, material.roughness)) * (isLink ? 0.4 : 1.0));
           }
           #endif
`;

  /**
   * Distance in meters from each vertex to up to four rims of the flat face it lies on.
   * On faces with more rims, each triangle keeps the four nearest. -1 marks the top of a track frame.
   */
  function rims(pa, na, out, o, hullOnly, framed) {
    const cnt = pa.length / 3;
    // Corners that round to the same 2 mm cell share one number.
    const K = new Int32Array(cnt), ids = new Map();
    for (let i = 0; i < cnt; i++) {
      const key = cellKey(Math.round(pa[i * 3] * 500), Math.round(pa[i * 3 + 1] * 500), Math.round(pa[i * 3 + 2] * 500), 0);
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      K[i] = id;
    }
    const faces = new Map();
    for (let t = 0; t < cnt; t += 3) {
      const nx = na[t * 3], ny = na[t * 3 + 1], nz = na[t * 3 + 2];
      const d = nx * pa[t * 3] + ny * pa[t * 3 + 1] + nz * pa[t * 3 + 2];
      const f = cellKey(Math.round(nx * 20), Math.round(ny * 20), Math.round(nz * 20), Math.round(d * 100));
      let F = faces.get(f);
      if (!F) faces.set(f, (F = { n: [nx, ny, nz], tris: [], edges: new Map() }));
      F.tris.push(t);
      for (let k = 0; k < 3; k++) {
        const a = t + k, b = t + ((k + 1) % 3);
        const e = K[a] < K[b] ? K[a] * cnt + K[b] : K[b] * cnt + K[a];
        const had = F.edges.get(e);
        if (had) had.c++;
        else F.edges.set(e, { a, b, c: 1, t });
      }
    }
    const P = (i) => [pa[i * 3], pa[i * 3 + 1], pa[i * 3 + 2]];
    const dist = (L, p) => L.m[0] * p[0] + L.m[1] * p[1] + L.m[2] * p[2] + L.w;
    for (const F of faces.values()) {
      const lines = [];
      for (const e of F.edges.values()) {
        if (e.c > 1) continue;
        const A = P(e.a), B = P(e.b), n = F.n;
        const d0 = B[0] - A[0], d1 = B[1] - A[1], d2 = B[2] - A[2];
        let m0 = n[1] * d2 - n[2] * d1, m1 = n[2] * d0 - n[0] * d2, m2 = n[0] * d1 - n[1] * d0;
        const l = Math.hypot(m0, m1, m2);
        if (l < 1e-5) continue;
        m0 /= l; m1 /= l; m2 /= l;
        let w = -(m0 * A[0] + m1 * A[1] + m2 * A[2]);
        const c = (e.a === e.t ? e.t + 2 : e.b === e.t ? e.t + 1 : e.t) * 3;
        if (m0 * pa[c] + m1 * pa[c + 1] + m2 * pa[c + 2] + w < 0) (m0 = -m0), (m1 = -m1), (m2 = -m2), (w = -w);
        let L = null;
        for (const q of lines) if (q.m[0] * m0 + q.m[1] * m1 + q.m[2] * m2 > 0.999 && Math.abs(q.w - w) < 0.01) { L = q; break; }
        if (!L) lines.push((L = { m: [m0, m1, m2], w, segs: [] }));
        L.segs.push([A, B]);
      }
      if (!lines.length) continue;
      if (hullOnly) {
        // The longest rim facing each way.
        for (const L of lines) L.len = L.segs.reduce((s, [A, B]) => s + Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), 0);
        const pick = [];
        for (const L of lines.slice().sort((a, b) => b.len - a.len)) if (pick.length < 4 && pick.every((q) => q.m[0] * L.m[0] + q.m[1] * L.m[1] + q.m[2] * L.m[2] < 0.5)) pick.push(L);
        lines.length = 0;
        lines.push(...pick);
      }
      const whole = lines.length <= 4;
      // Narrow strips and small fittings wear less deeply.
      let span = 9;
      if (whole) for (const L of lines) {
        const m = L.m;
        let far = -Infinity;
        for (const t of F.tris) for (let k = t * 3; k < t * 3 + 9; k += 3) far = Math.max(far, m[0] * pa[k] + m[1] * pa[k + 1] + m[2] * pa[k + 2] + L.w);
        span = Math.min(span, far);
      }
      if (framed && F.n[1] > 0.3) {
        for (const t of F.tris) for (let k = 0; k < 3; k++) out[(o + t + k) * 4] = -1;
        continue;
      }
      const grow = hullOnly ? 1 : Math.max(1, 0.7 / Math.max(span, 0.05));
      for (const t of F.tris) {
        const V = [P(t), P(t + 1), P(t + 2)];
        let use = lines;
        if (!whole) {
          // Nearest rims whose line does not cut through this triangle.
          const c = [(V[0][0] + V[1][0] + V[2][0]) / 3, (V[0][1] + V[1][1] + V[2][1]) / 3, (V[0][2] + V[1][2] + V[2][2]) / 3];
          const near = [];
          let four = null;
          for (const L of lines) {
            const lo = Math.min(dist(L, V[0]), dist(L, V[1]), dist(L, V[2]));
            if (lo < -0.01 || lo > 0.2) continue;
            four = four || [c, V[0], V[1], V[2]];
            let best = 1e9;
            for (const [A, B] of L.segs) {
              const d0 = B[0] - A[0], d1 = B[1] - A[1], d2 = B[2] - A[2], ll = d0 * d0 + d1 * d1 + d2 * d2;
              for (const p of four) {
                const s = Math.max(0, Math.min(1, ((p[0] - A[0]) * d0 + (p[1] - A[1]) * d1 + (p[2] - A[2]) * d2) / ll));
                const ex = p[0] - A[0] - d0 * s, ey = p[1] - A[1] - d1 * s, ez = p[2] - A[2] - d2 * s;
                // Well beyond the nearest so far: no need to measure it exactly.
                if (ex * ex + ey * ey + ez * ez > best * best * 1.0001 + 1e-12) continue;
                best = Math.min(best, Math.hypot(ex, ey, ez));
              }
            }
            if (best < 0.15) near.push([best + Math.max(0, dist(L, c)) * 0.01, L]);
          }
          use = near.sort((a, b) => a[0] - b[0]).slice(0, 4).map((q) => q[1]);
        }
        for (let k = 0; k < 3; k++) for (let j = 0; j < use.length; j++) out[(o + t + k) * 4 + j] = Math.max(0, dist(use[j], V[k])) * grow;
      }
    }
  }
  /**
   * Where each vertex lies on its track link: across, along and outward, each -1..1, then
   * 20 plus the link's wear. Links are unbevelled boxes, so their `surf` wear is 0.
   */
  function linkFrame(pa, run, out, o, wear) {
    const cnt = pa.length / 3;
    if (!cnt) return;
    let cz = 0, cy = 0;
    for (let i = 0; i < cnt; i++) (cy += pa[i * 3 + 1]), (cz += pa[i * 3 + 2]);
    // The link sits just outside its point on the loop.
    let nz = cz / cnt - run[0], ny = cy / cnt - run[1];
    const l = Math.hypot(nz, ny);
    if (l < 1e-4) return;
    nz /= l; ny /= l;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], q = [0, 0, 0];
    const at = (i) => {
      const dz = pa[i * 3 + 2] - run[0], dy = pa[i * 3 + 1] - run[1];
      q[0] = pa[i * 3]; q[1] = dz * -ny + dy * nz; q[2] = dz * nz + dy * ny;
    };
    for (let i = 0; i < cnt; i++) { at(i); for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], q[k])), (hi[k] = Math.max(hi[k], q[k])); }
    for (let i = 0; i < cnt; i++) {
      at(i);
      for (let k = 0; k < 3; k++) out[(o + i) * 4 + k] = ((q[k] - lo[k]) / Math.max(hi[k] - lo[k], 1e-4)) * 2 - 1;
      out[(o + i) * 4 + 3] = 20 + wear;
    }
  }
  /** One key for four whole numbers: a number while they are small, text otherwise. */
  function cellKey(a, b, c, d) {
    if (a >= -4096 && a < 4096 && b >= -4096 && b < 4096 && c >= -4096 && c < 4096 && d >= -4096 && d < 4096) return (((a + 4096) * 8192 + b + 4096) * 8192 + c + 4096) * 8192 + d + 4096;
    return a + ',' + b + ',' + c + ',' + d;
  }

  // ---------- burnt-out hulls seen from the ground ----------
  const CHAR_PARS = `
          varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE; varying vec3 vWP; varying vec3 vWN;
          uniform sampler2D tOcc; uniform sampler2D tDet; uniform vec4 charVents[4]; uniform vec4 charSeed; uniform float charTime;
          ${NOISE}
          float kR = 0.9; float kM = 0.0; float kN = 1.0; float kO = 1.0; vec2 kB = vec2(0.0); float kGl = 0.5; vec3 kGlow = vec3(0.0);`;
  const CHAR_BODY = `
          float kind = floor(vS.x + 0.5);
          vec3 col = diffuseColor.rgb;
          vec2 uv = vMapUv;
          vec3 N0 = normalize(vN), WN = normalize(vWN);
          float height = vS.z;
          vec3 det = texture2D(tDet, uv * 1.7).rgb - 0.5;
          vec3 det2 = texture2D(tDet, uv.yx * 0.43 + 0.31 + charSeed.xy).rgb - 0.5;
          float fine = texture2D(tDet, uv * 4.3 + 0.17).r - 0.5;
          float side = 1.0 - abs(N0.y);
          float up = smoothstep(0.3, 1.0, N0.y);
          float edge = vE.x < -0.5 ? 9.0 : min(min(vE.x, vE.y), min(vE.z, vE.w));
          vec3 q = vec3(vP.x, height, vP.z) + charSeed.xyz * 40.0;
          float b1 = kn(q * 0.8) * 0.6 + kn(q * 2.3 + 5.0) * 0.28 + kn(q * 7.0) * 0.12;
          float b2 = kn(q * 1.5 + 21.0) * 0.6 + kn(q * 5.0 + 2.0) * 0.4;
          // Soot is drawn upward in streaks.
          float streak = kn(vec3(q.x * 2.2, height * 0.45, q.z * 2.2) + 9.0) * 0.65 + kn(vec3(q.x * 7.0, height * 1.6, q.z * 7.0)) * 0.35;
          float grain = max(0.2, 1.0 + det.r * 1.8 + det2.r * 0.9 + fine * 0.8);

          // How fiercely each part burned, and the light the fire throws on it now.
          float zone = 0.0, lit = 0.0, hot = 0.0;
          for (int i = 0; i < 4; i++) {
            vec4 F = charVents[i];
            vec3 dv = F.xyz - vWP;
            float d2 = dot(dv, dv);
            if (d2 > 60.0) continue;
            float reach = i == 0 ? 1.0 : 0.6;
            // The burn fans upward from each opening.
            vec3 fz = dv; fz.y = fz.y < 0.0 ? fz.y * 0.35 : fz.y * 0.9;
            zone = max(zone, reach * exp(-dot(fz, fz) / 3.2));
            float face = clamp(dot(WN, dv * inversesqrt(d2 + 0.01)) * 0.6 + 0.45, 0.0, 1.0);
            lit += F.w * face / (0.7 + d2 * 0.6);
            hot = max(hot, F.w * exp(-d2 / 1.1));
          }
          float burn = 0.46 + zone * 0.45 + smoothstep(0.3, 2.4, height) * 0.2 + up * 0.1 + (b1 - 0.5) * 0.8 + (streak - 0.5) * 0.45 * side + det2.r * 0.4;
          float soot = smoothstep(0.5, 0.95, burn + (streak - 0.5) * 0.35 + fine * 0.2) * 0.9;
          vec3 sootC = vec3(0.02, 0.019, 0.018) * max(0.4, 1.0 + det.r * 1.5 + det2.r);
          // Heat-scaled steel: grey oxide mottled with fresh red-brown rust.
          float rustK = smoothstep(0.35, 0.7, b2 + det.r * 0.5 + det2.r * 0.4);
          vec3 oxide = mix(vec3(0.06, 0.056, 0.053), mix(vec3(0.085, 0.05, 0.035), vec3(0.12, 0.07, 0.045), smoothstep(0.5, 0.75, b2 + fine)), rustK) * grain;
          float seam = 0.0, pv = det.r * 0.6;
          if (kind < 1.5 || kind == 7.0) {
            bool plate = kind < 0.5;
            vec3 tx = texture2D(map, uv).rgb;
            vec3 oc = plate ? texture2D(tOcc, uv).rgb : vec3(1.0, 0.7, 0.0);
            if (plate) pv = tx.r - 0.5;
            seam = 1.0 - oc.r;
            kO = oc.r; kN = plate ? 1.5 : 0.0;
            // Paint that survived is dulled and smoke-stained, browned and blistered at the burn's edge.
            float lum = dot(col, vec3(0.3, 0.6, 0.1));
            vec3 left = mix(vec3(lum), col, 0.5) * vec3(0.55, 0.51, 0.47) * (1.0 + pv + det2.r * 0.5);
            float singe = smoothstep(0.25, 0.45, burn);
            left = mix(left, vec3(0.06, 0.04, 0.028) * grain, singe * 0.75);
            float flake = smoothstep(0.4, 0.52, burn + (plate ? (tx.b - 0.3) * 0.12 : 0.0) + fine * 0.2 + det.r * 0.15);
            col = mix(left, oxide * (1.0 + pv * 0.8), flake);
            // Pale ash where the paint burned away completely.
            float ash = smoothstep(0.55, 0.75, b1 * 0.6 + b2 * 0.5 + det.r * 0.3) * flake * (1.0 - soot);
            col = mix(col, vec3(0.14, 0.133, 0.125) * grain, ash * 0.4);
            col = mix(col, sootC, soot);
            float rimK = (1.0 - smoothstep(0.0, 0.05, edge + fine * 0.1)) * smoothstep(-0.05, 0.1, det2.r);
            col = mix(col, vec3(0.12, 0.1, 0.09), rimK * 0.35 * (1.0 - soot * 0.6));
            col *= mix(0.35, 1.0, oc.r);
            kR = mix(0.72, 0.93, flake) + det.r * 0.2;
            kM = 0.12 * flake * (1.0 - rustK) * (1.0 - soot);
            kB = vec2(det.r, fine) * (0.25 + 0.5 * flake) + vec2(b2 - 0.5, b1 - 0.5) * 0.5;
            kGl = mix(0.7, 0.35, max(flake, soot));
          } else if (kind < 3.5) {
            // Running gear and fittings: dark iron gone to rust, with a dull sheen left on the links.
            float tint = clamp(col.r / 0.08, 0.4, 1.8);
            vec3 iron = mix(vec3(0.045, 0.043, 0.042), vec3(0.1, 0.06, 0.04), rustK * 0.7) * grain * (0.6 + tint * 0.4);
            col = mix(iron, sootC * 1.3, soot * 0.75);
            float sheen = smoothstep(0.4, 1.0, vS.y) * (1.0 - soot);
            kM = mix(0.35, 0.1, rustK) * (1.0 - soot);
            kR = mix(0.62, 0.9, rustK) - sheen * 0.15 + det.r * 0.3;
            kN = 0.0; kB = det.rr * 0.35; kGl = 0.6;
          } else if (kind < 5.5) {
            // Charred wood and cloth, still glowing in the cracks while the fire lasts.
            col = vec3(0.02, 0.019, 0.018) * grain;
            col = mix(col, vec3(0.13, 0.125, 0.12), up * smoothstep(0.0, 0.2, det2.r) * 0.6);
            kR = 1.0; kN = 0.0; kGl = 0.2;
            float crack = smoothstep(0.08, 0.22, (kind < 4.5 ? det.g : det.b) + det2.r * 0.6);
            float breathe = 0.6 + 0.4 * sin(charTime * 2.3 + b1 * 20.0);
            kGlow += vec3(2.2, 0.45, 0.05) * crack * breathe * clamp(lit * 2.5 + charVents[0].w * 0.25, 0.0, 1.0);
          } else if (kind < 6.5) {
            // Openings show the fire inside.
            col = vec3(0.01); kR = 1.0; kN = 0.0; kO = 0.2; kGl = 0.0;
            float inside = clamp(hot * 1.6, 0.0, 1.0) * (0.75 + 0.25 * sin(charTime * 7.0 + vP.z * 3.0 + vP.x * 2.0));
            kGlow += vec3(1.4, 0.36, 0.05) * inside * smoothstep(0.35, 0.65, b2);
          } else {
            col = vec3(0.05, 0.042, 0.035) * grain; kR = 0.8; kN = 0.0;
          }
          // Ash settled on the decks and a little earth thrown back over the lower hull.
          if (kind < 3.5 || kind > 6.5) {
            float dustA = up * smoothstep(0.45, 0.7, b2 + det2.r * 0.6 + fine * 0.4) * 0.4;
            col = mix(col, vec3(0.15, 0.14, 0.13) * grain, dustA);
            float earth = (1.0 - smoothstep(0.2, 0.9, height + det.r * 0.6 + (b1 - 0.5))) * 0.4;
            col = mix(col, vec3(0.16, 0.11, 0.07) * grain, earth);
          }
          float ao = clamp(vOcc, 0.0, 1.0);
          kO *= ao;
          col = max(col, 0.0) * mix(0.5, 1.0, ao);
          diffuseColor.rgb = col;
          // Firelight on the plate, and dull red heat in spots beside the openings.
          float flick = 0.85 + 0.15 * sin(charTime * 8.0 + vWP.x * 1.3) * sin(charTime * 5.3 + vWP.z);
          kGlow += (col * 2.5 + 0.02) * vec3(1.0, 0.42, 0.12) * min(lit, 2.0) * 1.9 * flick * mix(0.6, 1.0, ao);
          float embers = smoothstep(0.62, 0.8, b2 + det.r * 0.6 + fine * 0.4 + seam * 0.1);
          kGlow += vec3(0.9, 0.16, 0.015) * hot * embers * (0.7 + 0.3 * sin(charTime * 1.7 + b1 * 12.0));`;

  /** Follow which shader program a renderer has bound, without asking WebGL. */
  const boundBy = new WeakMap();
  function bound(renderer) {
    const state = renderer.state;
    let B = boundBy.get(state);
    if (!B) {
      B = { program: null, gl: renderer.getContext() };
      const use = state.useProgram, reset = state.reset;
      state.useProgram = (p) => { B.program = p; return use(p); };
      state.reset = () => { B.program = null; return reset(); };
      boundBy.set(state, B);
    }
    return B;
  }

  /**
   * Give one tank its own weathering, fixed by `id`.
   * Tanks of one livery share a material, and three.js uploads a standard material's
   * uniforms only when the material changes (`uniformsNeedUpdate` is for ShaderMaterial
   * alone). So each draw hands its own tank's value to the GPU; otherwise every tank
   * would wear the paint of whichever was drawn first, and that changes as the camera moves.
   */
  function vary(obj, id) {
    const r = (k) => Math.abs(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453) % 1;
    const v = new THREE.Vector4(r(1), r(2), r(3), r(4));
    const HF = D.FPHullForm;
    if (HF) HF.bind(obj, THREE);
    const FP = D.FPFieldPaint;
    if (FP) FP.bind(obj, id, THREE);
    const set = function (renderer, scene, camera, geo, m) {
      const u = m.userData.vary;
      if (!u) { if (FP && geo) FP.burnt(this, m, renderer, obj); return; }
      u.value.copy(v);
      const at = HF && geo ? HF.at(this) : null;
      const lay = FP && geo ? FP.at(this, m, renderer, obj) : null;
      if (!renderer || !renderer.state || (D.FPPrelink && D.FPPrelink.walking)) return;
      // With its program already bound, three.js may skip the upload: send this one value now.
      // Otherwise binding the program makes three.js upload everything itself.
      const B = bound(renderer), p = renderer.properties.get(m).currentProgram;
      if (p && p.program && B.program === p.program) { p.getUniforms().setValue(B.gl, 'vary', v); if (at) p.getUniforms().setValue(B.gl, 'hfAt', at); if (lay) { p.getUniforms().setValue(B.gl, 'fpL', lay); p.getUniforms().setValue(B.gl, 'fpOn', FP.U.fpOn.value); } }
    };
    obj.traverse((o) => {
      if (o.isMesh && o.geometry.attributes.rim) o.onBeforeRender = set;
    });
  }

  let shod = false, heaped = false;
  function material(scheme) {
    const T = D.FPAssets.tex.ww1;
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughness: 0.7,
      metalness: 0,
    });
    const c = (h) => ({ value: new THREE.Color(h) });
    // camo: [colorA, colorB, scale, style] style 0 none, 1 soft patches, 2 hard outlined patches.
    const U = {
      tOcc: { value: T.arm },
      tDet: { value: D.FPAssets.tex.ww1detail.nor },
      camoA: c(scheme.camo ? scheme.camo[0] : 0),
      camoB: c(scheme.camo ? scheme.camo[1] : 0),
      camoK: { value: scheme.camo ? scheme.camo[2] : 0 },
      camoLine: { value: scheme.camo && scheme.camo[3] ? 1 : 0 },
      burnt: { value: scheme.burnt ? 1 : 0 },
      // Command view only: side color and the band of hull where it is painted.
      sideCol: c(scheme.side ? scheme.side.col : 0),
      sideBand: { value: new THREE.Vector4(...(scheme.side ? scheme.side.band : [0, 0, 0, 0])) },
    };
    if (scheme.side) m.userData.sideBand = U.sideBand.value;
    // A tank whose tracks run gets its own copy: left and right travel, loop length, loop row.
    if (scheme.run) {
      U.runPath = { value: loops };
      U.runBy = m.userData.runBy = { value: new THREE.Vector4(0, 0, scheme.run.total, scheme.run.row) };
      if (scheme.ground && D.FPGather) D.FPGather.gearUniforms(U, m);
    }
    if (scheme.char) {
      // One per wreck: each burns through its own openings.
      U.charVents = { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -1e4, 0, 0)) };
      U.charSeed = { value: new THREE.Vector4(Math.random(), Math.random(), Math.random(), 0) };
      U.charTime = { value: 0 };
      m.userData.char = { vents: U.charVents.value, time: U.charTime, seed: U.charSeed.value };
      if (D.FPScorch && D.FPScorch.on) return D.FPScorch.dress(THREE, m, U, NOISE, FINISH_ENV);
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, U);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute float occ; attribute vec4 rim; varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE; varying vec3 vWP; varying vec3 vWN;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
           vS = surf; vOcc = occ; vP = position; vN = objectNormal; vE = rim;
           vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = mat3(modelMatrix) * objectNormal;`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>' + CHAR_PARS)
          .replace('#include <map_fragment>', '')
          .replace('#include <color_fragment>', '#include <color_fragment>' + CHAR_BODY)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(kR, 0.2, 1.0);')
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = kM;')
          .replace('#include <normal_fragment_maps>', GROUND_NORMAL)
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += kGlow;')
          .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= kO; reflectedLight.indirectSpecular *= kO * kGl; reflectedLight.directSpecular *= kGl;');
      };
      m.customProgramCacheKey = () => 'ww1-armor-char';
      return m;
    }
    const ground = !!scheme.ground;
    if (ground) {
      if (D.FPOwnHull && !shod) (GROUND_BODY = D.FPOwnHull.finish(GROUND_BODY)), (shod = true);
      if (D.FPGather && !heaped) (GROUND_BODY = D.FPGather.finish(GROUND_BODY)), (heaped = true);
      U.vary = m.userData.vary = { value: new THREE.Vector4(0, 0, 0.5, 0.5) };
      const W = D.FPAssets.tex.ww1wear || {}, M = D.FPAssets.tex.ww1mud || {};
      U.tWear = { value: W.arm || U.tDet.value };
      U.tSkin = { value: W.nor || U.tDet.value };
      U.tMud = { value: M.nor || U.tDet.value };
    }
    // Battle damage is part of every ground-view armor shader, so the first hit compiles nothing.
    const WD = ground && D.FPWounds;
    if (WD) m.userData.wounds = WD.uniforms(U, scheme.wounds);
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      if (scheme.run) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\n' + RUN_PARS + (U.runGear ? D.FPGather.RUN_PARS : ''))
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>' + RUN_BODY + (U.runGear ? D.FPGather.RUN_BODY : '') + '\nobjectNormal.zy = runTurn(objectNormal.zy, runC);')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.zy = runTo + runTurn(position.zy - run.xy, runC);');
      }
      if (ground) {
        if (WD && scheme.run) sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + WD.VPARS).replace('#include <project_vertex>', WD.VBODY + '\n#include <project_vertex>');
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute float occ; attribute vec4 rim; varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
           vS = surf; vOcc = occ; vP = position; vN = objectNormal; vE = rim;` + (scheme.run ? ' vS.z += transformed.y - position.y; if (run.w > 0.5 && run.w < 1.5) vOcc = mix(vOcc, 0.85, 0.75);' : ''));
        const hfLight = D.FPHullForm ? D.FPHullForm.dress(sh) : '';
        const fpBody = D.FPFieldPaint ? D.FPFieldPaint.dress(sh, GROUND_BODY, THREE) : GROUND_BODY;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>' + GROUND_PARS + (fpBody !== GROUND_BODY ? D.FPFieldPaint.pars() : '') + (WD ? WD.PARS : ''))
          .replace('#include <map_fragment>', '')
          .replace('#include <color_fragment>', '#include <color_fragment>' + (WD ? fpBody.replace('float ao = clamp(vOcc, 0.0, 1.0);', () => WD.BODY + '\nfloat ao = clamp(vOcc, 0.0, 1.0);') : fpBody))
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + (WD ? WD.GLOW : ''))
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(max(kR, 0.25 + kFar * 0.35), 0.2, 1.0);')
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = kM;')
          .replace('#include <normal_fragment_maps>', FINISH_NORMAL + (WD ? WD.NORMAL : ''))
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(kSpec, 1.0, metalnessFactor);')
          .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>' + FINISH_ENV)
          .replace('#include <aomap_fragment>', `float kFill = 1.0;
           #if NUM_DIR_LIGHTS > 0
           // Open up the shade under a grey sky, where the dark paint would otherwise sink.
           vec3 kSun = directionalLights[0].color;
           kFill = mix(1.0, 2.05 * ao, smoothstep(0.45, 1.0, kSun.b / max(kSun.r, 0.001)));
           #endif
           reflectedLight.indirectDiffuse *= kO * kFill;
           // Bare steel has no diffuse light to lift, so its reflections take that share.
           float kSpecO = mix(kO, computeSpecularOcclusion(saturate(dot(normal, geometryViewDir)), kO, material.roughness), 0.5);
           reflectedLight.indirectSpecular *= kSpecO * kGl * mix(1.0, max(kFill, 1.0), kM); reflectedLight.directSpecular *= kGl;
           #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
           // Dark paint takes up more of the light off the sand, most of it low on the hull.
           reflectedLight.indirectDiffuse += material.diffuseColor * RECIPROCAL_PI * sunBounce * kO * 1.1 * mix(1.35, 0.7, smoothstep(0.3, 2.8, height));
           #endif` + ((WD && WD.LIGHT) || '') + hfLight);
        if (D.FPDrench) D.FPDrench.armor(sh);
        return;
      }
      // Batched tanks of the command view carry their own weathering in the instance color.
      const far = !!scheme.side;
      const F = (a, b) => (far ? a : b);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute float occ; varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN;' + F(' varying vec3 vW;', ''))
        .replace('#include <color_vertex>', F('vColor = vec3(color.rgb); vW = instanceColor;', '#include <color_vertex>'))
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vS = surf; vOcc = occ; vP = position; vN = objectNormal;` + (scheme.run ? ' vS.z += transformed.y - position.y; if (run.w > 0.5 && run.w < 1.5) vOcc = mix(vOcc, 0.85, 0.75);' : '')
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN;
          uniform sampler2D tOcc; uniform sampler2D tDet; uniform vec3 camoA; uniform vec3 camoB; uniform float camoK; uniform float camoLine; uniform float burnt; uniform vec3 sideCol; uniform vec4 sideBand;
          ${NOISE}
          float kR = 0.8; float kM = 0.0; float kN = 1.0; float kO = 1.0;${F(' varying vec3 vW;', '')}`
        )
        .replace('#include <map_fragment>', '')
        .replace(
          '#include <color_fragment>',
          `${F('diffuseColor.rgb *= vColor.rgb;', '#include <color_fragment>')}
          float kind = floor(vS.x + 0.5);
          vec3 col = diffuseColor.rgb;
          vec2 uv = vMapUv;
          vec3 det = texture2D(tDet, uv * 1.7).rgb - 0.5;
          vec3 det2 = texture2D(tDet, uv.yx * 0.43 + 0.31${F(' + vW.xy', '')}).rgb - 0.5;
          vec3 N0 = normalize(vN);
          float height = vS.z;
          float wear = 0.0;
          float dusty = 1.0;
          ${F(`// vW: x shifts the weathering and sets the shade, y how dusty, z how worn.
          vec2 wp = vec2(vP.z + vP.x * 0.8, height + vP.x * 0.6) + vW.xy * 7.0;
          float broad = textureLod(tDet, wp * 0.09, 4.5).r - 0.5;
          float mid = textureLod(tDet, wp * 0.24 + 0.5, 3.5).r - 0.5;
          float mark = 0.0;`, '')}
          if (kind < 1.5 || kind == 7.0) {
            // Painted steel.
            vec3 tx = texture2D(map, uv).rgb;
            vec3 oc = kind < 0.5 ? texture2D(tOcc, uv).rgb : vec3(1.0, 0.62, 0.0);
            float pv = kind < 0.5 ? tx.r - 0.5 : det.r * 0.6;
            float grime = kind < 0.5 ? tx.g : clamp(det2.r * 1.6 + 0.1, 0.0, 1.0);
            float chip = kind < 0.5 ? tx.b : clamp((det.r + det2.r) * 2.2 - 0.25, 0.0, 1.0) * (kind == 7.0 ? 0.55 : 1.0);
            if (camoK > 0.0 && vS.w > 0.0) {
              vec3 q = vec3(vP.x + vP.z * 0.37, height, vP.z - vP.x * 0.21) * camoK${F(' + vW.xzy * 11.0', '')};
              float n1 = kn(q) * 0.7 + kn(q * 2.6 + 4.0) * 0.3;
              float n2 = kn(q * 1.2 + 17.0) * 0.7 + kn(q * 3.0 + 9.0) * 0.3;
              float e = camoLine > 0.5 ? 0.006 : 0.05;
              ${F('e = max(e, min(fwidth(n1), 0.12));', '')}
              float a1 = smoothstep(0.52 - e, 0.52 + e, n1);
              float a2 = smoothstep(0.56 - e, 0.56 + e, n2);
              col = mix(col, camoA, a1);
              col = mix(col, camoB, a2 * (1.0 - a1));
              float ln = max(1.0 - smoothstep(0.006, 0.014, abs(n1 - 0.52)), (1.0 - smoothstep(0.006, 0.014, abs(n2 - 0.56))) * (1.0 - a1));
              col *= 1.0 - ln * camoLine * ${F('0.7 * (1.0 - smoothstep(0.01, 0.06, fwidth(n1)))', '0.7')};
            }
            if (sideBand.w > 0.0) {
              // Recognition paint: a wash over the plate and a broad band across the deck.
              float lumC = dot(col, vec3(0.333));
              ${F(`// Each tank left the works its own shade and has faded in its own way.
              if (kind < 6.5) {
                col = max(mix(vec3(lumC), col, 1.15), 0.0);
                col *= mix(vec3(1.08, 1.0, 0.9), vec3(0.93, 1.0, 1.07), fract(vW.x * 7.3)) * (0.84 + 0.32 * vW.x);
                col *= mix(0.86, 1.14, clamp(0.5 + broad * 4.0 + mid * 2.0, 0.0, 1.0));
              }
              float lumW = dot(col, vec3(0.333));
              col = mix(col, sideCol * (0.4 + lumW * 3.4), sideBand.w * 0.95);
              float ragged = mid * 0.8 + det2.r * 0.4;
              float band = (1.0 - smoothstep(sideBand.y, sideBand.y + 0.1, abs(vP.z - sideBand.x) + ragged)) * smoothstep(-0.1, 0.5, N0.y + 0.15) * step(sideBand.z, height);
              // Brushed on over the plate, so its seams and shading show through.
              float cover = band * clamp(0.9 - vW.z * 0.12 + broad * 1.2, 0.7, 0.94);
              col = mix(col, sideCol * (0.95 + lumC * 2.0) * (1.0 + mid * 1.2), cover);
              mark = band;
              dusty = mix(0.6, 0.2, band);
              det2.r *= 1.0 - band * 0.4;`, `col = mix(col, sideCol * (0.5 + lumC * 2.5), sideBand.w);
              float band = (1.0 - smoothstep(sideBand.y, sideBand.y + 0.08, abs(vP.z - sideBand.x))) * smoothstep(-0.1, 0.5, N0.y + 0.15) * step(sideBand.z, height);
              col = mix(col, sideCol * 1.35, band * 0.85);
              dusty = 0.45 * (1.0 - band);
              det2.r *= 1.0 - band * 0.7;`)}
            }
            col *= 1.0 + pv * 1.1 + det2.r * 0.5;
            float side = 1.0 - abs(N0.y);
            col = mix(col, col * vec3(0.55, 0.5, 0.44), clamp(grime, 0.0, 1.0) * (0.25 + side * 0.4));
            wear = clamp(smoothstep(0.35, 0.7, chip) + vS.y * smoothstep(-0.12, 0.1, det.r + det2.r * 0.5), 0.0, 1.0);
            float rusty = smoothstep(-0.05, 0.15, det2.r);
            vec3 bare = mix(vec3(0.2, 0.19, 0.18), vec3(0.16, 0.075, 0.035), rusty * 0.8) * (1.0 + det.r * 1.5);
            col = mix(col, bare, wear * 0.85);
            kR = mix(clamp(oc.g + 0.08, 0.5, 0.95), mix(0.42, 0.9, rusty), wear);
            kM = wear * (1.0 - rusty) * 0.7;
            kO = oc.r;
            col *= mix(0.45, 1.0, oc.r);
            kN = kind < 0.5 ? 1.3 : 0.0;
            ${F('kM *= 0.5; kR = max(kR, 0.55);', '')}
          } else if (kind < 3.5) {
            // Bare steel and track links, part burnished and part rust.
            float v = det.r + det2.r * 0.8;
            float rust = smoothstep(-0.1, 0.25, -v + (kind > 2.5 ? 0.12 : -0.05));
            col = mix(col, vec3(0.13, 0.07, 0.04), rust * (kind > 2.5 ? 0.55 : 0.3)) * (1.0 + v * 2.0);
            kM = mix(0.75, 0.1, rust);
            kR = mix(0.45, 0.85, rust) + det.r * 0.5;
            kN = 0.0;
            if (kind > 2.5) dusty = 1.25;
            ${F(`// Dark running gear sets off the painted hull.
            if (kind > 2.5) { col = mix(col, vec3(dot(col, vec3(0.333))), 0.5) * 0.7; kM = 0.3; kR = 0.7; dusty = 0.6; }`, '')}
          } else if (kind < 4.5) {
            col *= 1.0 + det.g * 1.6 + det2.r * 0.5; kR = 0.85; kN = 0.0;
          } else if (kind < 5.5) {
            col *= 1.0 + det.b * 1.3 + det2.b * 0.8 + det2.r * 0.4; kR = 1.0; kN = 0.0;
          } else if (kind < 6.5) {
            kR = 1.0; kN = 0.0; dusty = 0.0; kO = 0.2;
          } else {
            kM = 0.9; kR = 0.35; kN = 0.0; dusty = 0.4;
          }
          // Caked earth low down and a film of dust on top.
          float n3 = det2.r * 2.5 + det.r * 1.5;
          float low = 1.0 - smoothstep(0.0, 1.7, height + n3 * 0.9);
          float up = smoothstep(0.3, 1.0, N0.y);
          ${F(`float cake = 1.0 - smoothstep(0.2, 1.0 + vW.y * 0.9, height + n3 * 0.6 + broad * 2.0);
          float drift = up * clamp(0.02 + vW.y * 0.3 + broad * 3.0 + mid * 2.0, 0.0, 0.6);
          float dust = clamp(max(cake * (0.4 + vW.y * 0.3), drift) * dusty, 0.0, 0.75);
          col = mix(col, mix(vec3(0.2, 0.14, 0.085), vec3(0.36, 0.26, 0.16), clamp(up + height * 0.3, 0.0, 1.0)) * (1.0 + det.r * 0.8), dust);`,
          `float dust = clamp((low * 0.62 + up * 0.26) * (0.75 + n3) * dusty, 0.0, 0.78);
          col = mix(col, vec3(0.36, 0.26, 0.16) * (1.0 + det.r * 0.8), dust);`)}
          kR = mix(kR, 1.0, dust);
          kM *= 1.0 - dust;
          if (burnt > 0.5) {
            // Scorched plate, soot and fresh rust.
            float b1 = kn(vP * 1.3 + 3.0) * 0.65 + kn(vP * 4.1) * 0.35;
            vec3 ch = mix(vec3(0.025, 0.022, 0.02), vec3(0.1, 0.055, 0.032), smoothstep(0.4, 0.8, b1 + det2.r * 0.6)) * (1.0 + det.r * 1.5);
            col = kind > 3.5 && kind < 6.5 ? vec3(0.015) : mix(ch, col * 0.5, smoothstep(0.68, 0.8, 1.0 - b1) * 0.7) * mix(0.6, 1.0, kO);
            kR = 0.85; kM = 0.15;
          }
          ${F(`float ao = clamp(vOcc, 0.0, 1.0);
          kO *= ao * ao;
          // Decks catch the sky and the lower hull sinks into shade, so the form reads from afar.
          // Seen from the air the paint is quieter and the form shading gentler.
          float near = 1.0 - smoothstep(0.15, 0.35, sideBand.w);
          float form = mix(mix(0.62, 0.8, near), 1.1, smoothstep(0.0, 2.6, height)) * mix(mix(0.86, 0.97, near), 1.1, smoothstep(-0.2, 0.9, N0.y));
          diffuseColor.rgb = max(col, 0.0) * mix(0.4, 1.0, ao) * mix(form, 1.0, mark * 0.5);`,
          `kO *= vOcc;
          diffuseColor.rgb = col * mix(0.55, 1.0, vOcc);`)}`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(kR, 0.2, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = kM;')
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 mapN = texture2D(normalMap, vMapUv).xyz * 2.0 - 1.0;
           mapN.xy *= kN;
           mapN.xy += det.rr * 0.35 * step(kN, 0.01) * step(0.5, dusty);
           normal = normalize(tbn * mapN);`
        )
        .replace(
          '#include <aomap_fragment>',
          `reflectedLight.indirectDiffuse *= kO;
           reflectedLight.indirectSpecular *= kO;` + F(`
           #if NUM_DIR_LIGHTS > 0
           vec3 kSun = directionalLights[0].color;
           reflectedLight.indirectDiffuse *= mix(1.0, 1.15, smoothstep(0.45, 1.0, kSun.b / max(kSun.r, 0.001)));
           #endif`, '')
        );
    };
    m.customProgramCacheKey = () => (scheme.run ? 'ww1-armor-run' : 'ww1-armor') + (ground ? '-ground' : '') + (scheme.side ? '-far' : '');
    if (ground && D.FPFieldPaint) D.FPFieldPaint.uniforms(U, m);
    return m;
  }

  const paint = (kind, color, o) => Object.assign({ kind: KIND[kind], c: new THREE.Color(color), camo: 0, wear: 0.3, scale: kind === 'plate' ? 3.2 : 2 }, o || {});

  // ---------- geometry helpers ----------

  /** Convex hull of 2D points, counter-clockwise. */
  function hull2(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => {
      const h = [];
      for (const q of list) {
        while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop();
        h.push(q);
      }
      h.pop();
      return h;
    };
    return half(p).concat(half(p.reverse()));
  }

  /** Outline wrapped around circles [z, y, r]. */
  function wrap(circles, grow) {
    const pts = [];
    for (const [z, y, r0] of circles) {
      const r = Math.max(0.01, r0 + (grow || 0));
      const n = r > 0.3 ? 20 : r > 0.1 ? 12 : 4;
      for (let i = 0; i < n; i++) pts.push([z + Math.cos((i / n) * 6.2832) * r, y + Math.sin((i / n) * 6.2832) * r]);
    }
    return hull2(pts);
  }

  /** Walk a closed outline in even steps: [{a, b, ang, len}]. */
  function walk(pts, step) {
    let total = 0;
    const seg = pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      total += l;
      return l;
    });
    const n = Math.max(1, Math.round(total / step));
    const len = total / n;
    const out = [];
    let i = 0;
    let acc = 0;
    for (let k = 0; k < n; k++) {
      const d = (k + 0.5) * len;
      while (acc + seg[i] < d && i < seg.length - 1) acc += seg[i++];
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const t = (d - acc) / (seg[i] || 1);
      out.push({ a: p[0] + (q[0] - p[0]) * t, b: p[1] + (q[1] - p[1]) * t, da: (q[0] - p[0]) / seg[i], db: (q[1] - p[1]) / seg[i], len, s: (k / n) * total });
    }
    out.total = total;
    return out;
  }

  /** Box with chamfered edges; edge vertices are tagged for wear. */
  function chamferBox(w, h, d, b) {
    // Track links and fittings repeat the same few sizes.
    const key = w + ',' + h + ',' + d + ',' + b;
    let made = boxes.get(key);
    if (!made) {
      if (boxes.size > 400) boxes.clear();
      boxes.set(key, (made = boxFaces(w, h, d, b)));
    }
    const g = part(made.pos.slice(), made.nor.slice());
    g.userData.wear = made.wear;
    return g;
  }
  const boxes = new Map();
  const part = (pos, nor) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  };
  function boxFaces(w, h, d, b) {
    const H = [w / 2, h / 2, d / 2];
    const count = b > 0 ? 132 : 36;
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), wear = new Array(count);
    let n = 0;
    // Point on the face of axis `ax`, pulled in by b along the other axes.
    const P = (sx, sy, sz, ax) => [sx * (ax === 0 ? H[0] : H[0] - b), sy * (ax === 1 ? H[1] : H[1] - b), sz * (ax === 2 ? H[2] : H[2] - b)];
    const put = (q, x, y, z, wv) => {
      pos[n * 3] = q[0]; pos[n * 3 + 1] = q[1]; pos[n * 3 + 2] = q[2];
      nor[n * 3] = x; nor[n * 3 + 1] = y; nor[n * 3 + 2] = z;
      wear[n++] = wv;
    };
    const tri = (A, B, C, wv) => {
      const u0 = B[0] - A[0], u1 = B[1] - A[1], u2 = B[2] - A[2];
      const v0 = C[0] - A[0], v1 = C[1] - A[1], v2 = C[2] - A[2];
      let x = u1 * v2 - u2 * v1, y = u2 * v0 - u0 * v2, z = u0 * v1 - u1 * v0;
      if (x * (A[0] + B[0] + C[0]) + y * (A[1] + B[1] + C[1]) + z * (A[2] + B[2] + C[2]) < 0) {
        const s = B; B = C; C = s;
        x = -x; y = -y; z = -z;
      }
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      put(A, x, y, z, wv); put(B, x, y, z, wv); put(C, x, y, z, wv);
    };
    const quad = (A, B, C, E, wv) => {
      tri(A, B, C, wv);
      tri(A, C, E, wv);
    };
    const S = [-1, 1];
    const v = [0, 0, 0];
    for (let ax = 0; ax < 3; ax++) {
      const i = (ax + 1) % 3;
      const j = (ax + 2) % 3;
      for (const s of S) {
        const c = (p, q, a) => {
          v[ax] = s;
          v[i] = p;
          v[j] = q;
          return P(v[0], v[1], v[2], a);
        };
        quad(c(-1, -1, ax), c(1, -1, ax), c(1, 1, ax), c(-1, 1, ax), 0);
        if (b > 0) {
          for (const t of S) {
            // Edge between this face and the face on axis i.
            quad(c(t, -1, ax), c(t, 1, ax), c(t, 1, i), c(t, -1, i), 1);
          }
        }
      }
    }
    if (b > 0) for (const x of S) for (const y of S) for (const z of S) tri(P(x, y, z, 0), P(x, y, z, 1), P(x, y, z, 2), 1);
    return { pos, nor, wear };
  }

  /**
   * Solid turned about the y axis from a profile [[r, y], ...], listed from the bottom
   * up the outside. Gentle bends in the profile are shaded smooth, sharp ones stay crisp.
   */
  function turned(pts, seg) {
    const pos = [], nor = [];
    const N = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dr = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dr, dy) || 1;
      N.push([dy / l, -dr / l]);
    }
    const soft = (i, j) => {
      const a = N[i], b = N[j];
      if (!b || a[0] * b[0] + a[1] * b[1] < 0.75) return a;
      const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y);
      return [x / l, y / l];
    };
    const C = [];
    for (let s = 0; s <= seg; s++) C.push([Math.sin((s / seg) * Math.PI * 2), Math.cos((s / seg) * Math.PI * 2)]);
    const V = (p, n, c) => {
      pos.push(p[0] * c[0], p[1], p[0] * c[1]);
      nor.push(n[0] * c[0], n[1], n[0] * c[1]);
    };
    for (let i = 0; i < N.length; i++) {
      const A = pts[i], B = pts[i + 1], na = soft(i, i - 1), nb = soft(i, i + 1);
      for (let s = 0; s < seg; s++) {
        const c = C[s], d = C[s + 1];
        if (A[0] > 0) V(A, na, c), V(A, na, d), V(B, nb, d);
        if (B[0] > 0) V(A, na, c), V(B, nb, d), V(B, nb, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return g;
  }

  /** Join several geometries into one non-indexed part. */
  function joined(list) {
    const pos = [], nor = [];
    for (let g of list) {
      if (g.index) g = g.toNonIndexed();
      for (const v of g.attributes.position.array) pos.push(v);
      for (const v of g.attributes.normal.array) nor.push(v);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return g;
  }

  let scratch = null;
  const rivetHeads = new Map();

  class Kit {
    /** lift: height of this assembly's origin above the ground. */
    constructor(mat, lift, low) {
      this.mat = mat;
      this.lift = lift || 0;
      this.low = !!low; // distant version: fine detail is skipped
      this.list = [];
    }

    add(mat, geo, x, y, z, rx, ry, rz, sx, sy, sz) {
      const wear = geo.userData.wear || null;
      const g = geo.index ? geo.toNonIndexed() : geo;
      const T = scratch || (scratch = { m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), e: new THREE.Euler(), s: new THREE.Vector3() });
      const m = T.m.compose(T.p.set(x || 0, y || 0, z || 0), T.q.setFromEuler(T.e.set(rx || 0, ry || 0, rz || 0)), T.s.set(sx || 1, sy || 1, sz || 1));
      g.applyMatrix4(m);
      this.list.push({ g, mat, wear, run: this.run, tint: this.tint, flat: !!wear || geo.userData.flat });
      return this;
    }
    addM(mat, geo, m) {
      const wear = geo.userData.wear || null;
      const g = geo.index ? geo.toNonIndexed() : geo;
      g.applyMatrix4(m);
      this.list.push({ g, mat, wear });
      return this;
    }
    seg(n) {
      return this.low ? Math.max(5, Math.round(n / 2.4)) : n;
    }
    box(mat, w, h, d, x, y, z, rx, ry, rz, bevel) {
      let b = Math.min(bevel != null ? bevel : 0.015, w / 4, h / 4, d / 4);
      if (this.low || Math.min(w, h, d) < 0.05) b = 0;
      return this.add(mat, chamferBox(w, h, d, b), x, y, z, rx, ry, rz);
    }
    /** Fine detail box, dropped at a distance. */
    bit(mat, w, h, d, x, y, z, rx, ry, rz) {
      if (!this.low) this.add(mat, chamferBox(w, h, d, 0), x, y, z, rx, ry, rz);
      return this;
    }
    cyl(mat, rt, rb, h, x, y, z, rx, ry, rz, seg) {
      return this.add(mat, new THREE.CylinderGeometry(rt, rb, h, this.seg(seg || 14)), x, y, z, rx, ry, rz);
    }
    /** Cylinder along z (r1 at the front). */
    tube(mat, r, len, x, y, z, seg, r2) {
      return this.add(mat, new THREE.CylinderGeometry(r2 != null ? r2 : r, r, len, this.seg(seg || 14)), x, y, z, HALF, 0, 0);
    }
    axle(mat, r, len, x, y, z, seg) {
      return this.add(mat, new THREE.CylinderGeometry(r, r, len, this.seg(seg || 14)), x, y, z, 0, 0, HALF);
    }
    ball(mat, r, x, y, z, sx, sy, sz) {
      return this.add(mat, new THREE.SphereGeometry(r, this.seg(14), this.seg(9)), x, y, z, 0, 0, 0, sx, sy, sz);
    }
    lathe(mat, pts, x, y, z, seg) {
      return this.add(mat, new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), this.seg(seg || 20)), x, y, z);
    }
    /** Turned solid about the y axis; see turned(). */
    spun(mat, pts, x, y, z, seg) {
      return this.add(mat, turned(pts, seg || 20), x, y, z);
    }
    /** Turned solid running forward (-z) from (x, y, z); the profile's second value is the distance ahead. */
    fore(mat, pts, x, y, z, seg) {
      return this.add(mat, turned(pts, seg || 20), x, y, z, -HALF, 0, 0);
    }
    /** Turned solid about the x axis; the profile's second value runs outward, toward `out` (+1 or -1). */
    disc(mat, pts, x, y, z, out, seg) {
      return this.add(mat, turned(pts, seg || 20), x, y, z, 0, 0, -out * HALF);
    }
    /**
     * `n` copies of a small turned stud, each facing outward along x, set around the
     * circle of radius `ring` about (x, y, z). All studs make one part.
     */
    studs(mat, pts, n, ring, x, y, z, out, seg, phase) {
      const list = [];
      for (let i = 0; i < n; i++) {
        const a = ((i + (phase || 0)) / n) * Math.PI * 2;
        list.push(turned(pts, seg || 6).rotateZ(-out * HALF).translate(0, Math.sin(a) * ring, Math.cos(a) * ring));
      }
      return this.add(mat, joined(list), x, y, z);
    }
    /**
     * Spokes around an x axle. Each runs from r0 to r1, w0 wide at the hub and w1 at the
     * rim, with its face `h` out from x and its flanks sloping back to `h0`.
     * `which(i)` picks the spokes this part holds.
     */
    spokes(mat, n, r0, r1, w0, w1, h, h0, x, y, z, out, which) {
      const pos = [], nor = [];
      const quad = (A, B, C, E, mid) => {
        const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        let m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = Math.hypot(...m) || 1;
        m = m.map((q) => q / l);
        if (m[0] * (A[0] - mid[0]) + m[1] * (A[1] - mid[1]) + m[2] * (A[2] - mid[2]) < 0) ([B, E] = [E, B]), (m = m.map((q) => -q));
        for (const q of [A, B, C, A, C, E]) pos.push(...q), nor.push(...m);
      };
      for (let i = 0; i < n; i++) {
        if (which && !which(i)) continue;
        const a = (i / n) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
        const P = (r, t, d) => [d * out, r * s + t * c, r * c - t * s];
        const mid = P((r0 + r1) / 2, 0, h0 - 0.01);
        const f = (r, w, k) => P(r, k * w * 0.32, h), b = (r, w, k) => P(r, k * w * 0.5, h0);
        quad(f(r0, w0, -1), f(r1, w1, -1), f(r1, w1, 1), f(r0, w0, 1), mid);
        for (const k of [-1, 1]) quad(f(r0, w0, k), f(r1, w1, k), b(r1, w1, k), b(r0, w0, k), mid);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return this.add(mat, g, x, y, z);
    }
    /** Cylinder from point a to point b. */
    rod(mat, r, a, b, seg, r2) {
      const A = new THREE.Vector3(...a);
      const B = new THREE.Vector3(...b);
      const dir = B.clone().sub(A);
      const g = new THREE.CylinderGeometry(r2 != null ? r2 : r, r, dir.length(), this.seg(seg || 8));
      const m = new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1));
      return this.addM(mat, g, m);
    }
    /** Side outline [[z, y]] extruded across x. */
    side(mat, pts, width, x, bevel) {
      return this.extrude(mat, pts, width, bevel, (g) => g.rotateY(-HALF), [x || 0, 0, 0], 0);
    }
    /** Top outline [[x, z]] extruded up from y; taper narrows the top. */
    top(mat, pts, height, y, bevel, taper) {
      return this.extrude(mat, pts.map((p) => [p[0], -p[1]]), height, bevel, (g) => {
        g.rotateX(-HALF);
        g.translate(0, height / 2, 0);
      }, [0, y, 0], 1, taper);
    }
    /** Front outline [[x, y]] extruded along z around zc. */
    front(mat, pts, depth, z, bevel) {
      return this.extrude(mat, pts, depth, bevel, () => {}, [0, 0, z || 0], 2);
    }
    extrude(mat, pts, depth, bevel, turn, at, axis, taper) {
      const b = this.low ? 0 : Math.min(bevel != null ? bevel : 0.02, depth / 4);
      const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
      const g = new THREE.ExtrudeGeometry(s, { depth: depth - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelOffset: -b, bevelThickness: b, bevelSegments: 1, curveSegments: 1 });
      g.translate(0, 0, -(depth - 2 * b) / 2);
      turn(g);
      const na = g.attributes.normal.array;
      const wear = [];
      for (let i = 0; i < na.length; i += 3) {
        const a = Math.abs(na[i + axis]);
        wear.push(a > 0.1 && a < 0.97 ? 1 : 0);
      }
      g.userData.wear = wear;
      if (taper) {
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const t = (p.getY(i) / depth);
          p.setX(i, p.getX(i) * (1 - taper * t));
          p.setZ(i, p.getZ(i) * (1 - taper * t * 0.6));
        }
        g.computeVertexNormals();
      }
      return this.add(mat, g, at[0], at[1], at[2]);
    }
    /**
     * A faceted solid from cross-sections along z. Each section is { z, pts: [[x, y], ...] }
     * with the same number of points, listed counter-clockwise when seen from +z.
     */
    loft(mat, secs, caps) {
      const pos = [];
      const n = secs[0].pts.length;
      const V = (i, k) => [secs[i].pts[k % n][0], secs[i].pts[k % n][1], secs[i].z];
      for (let i = 0; i < secs.length - 1; i++) {
        for (let k = 0; k < n; k++) {
          const A = V(i, k), B = V(i, k + 1), C = V(i + 1, k + 1), E = V(i + 1, k);
          if (secs[i + 1].z > secs[i].z) pos.push(...A, ...B, ...C, ...A, ...C, ...E);
          else pos.push(...A, ...C, ...B, ...A, ...E, ...C);
        }
      }
      if (caps !== false) {
        for (const i of [0, secs.length - 1]) {
          const other = secs[i ? i - 1 : 1].z;
          const facePlus = secs[i].z > other;
          for (let k = 1; k < n - 1; k++) {
            if (facePlus) pos.push(...V(i, 0), ...V(i, k), ...V(i, k + 1));
            else pos.push(...V(i, 0), ...V(i, k + 1), ...V(i, k));
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      g.userData.flat = true;
      return this.add(mat, g);
    }
    /**
     * Hull with sloped sides. stations: [[z, bottom, top, halfWidthLow, halfWidthHigh]] front to back.
     */
    hull(mat, st) {
      return this.loft(mat, st.map(([z, y0, y1, w0, w1]) => ({ z, pts: [[w0, y0], [w1 != null ? w1 : w0, y1], [-(w1 != null ? w1 : w0), y1], [-w0, y0]] })));
    }
    /** Row of raised rivet heads between two points. */
    rivets(mat, a, b, gap, r) {
      if (this.low) return this;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const n = Math.max(1, Math.round(L / (gap || 0.11)));
      let head = rivetHeads.get(r || 0.017);
      if (D.FPArmor.shared) D.FPArmor.shared('r' + (r || 0.017), !head);
      if (!head) {
        const o = new THREE.OctahedronGeometry(r || 0.017, 0);
        rivetHeads.set(r || 0.017, (head = [o.attributes.position.array, o.attributes.normal.array]));
      }
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const g = part(head[0].slice(), head[1].slice());
        this.add(mat, g, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
      }
      return this;
    }
    /** Merged copy of another kit's parts under a transform. */
    place(kit, x, y, z, ry, rx) {
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx || 0, ry || 0, 0, 'YXZ')).setPosition(x, y, z);
      if (kit.lazy) kit.list = kit.list.flatMap((e) => (e.make ? e.make() : [e]));
      for (const e of kit.list) this.list.push({ g: e.g.clone().applyMatrix4(m), mat: e.mat, wear: e.wear, flat: e.flat });
      return this;
    }

    build(name) {
      return finish(this.building(name));
    }
    /** build(), pausing now and then. */
    *building(name) {
      if (this.lazy) {
        const all = [];
        for (let i = 0; i < this.list.length; i++) {
          const e = this.list[i];
          if (!e.make) { all.push(e); continue; }
          if ((i & 31) === 0) yield;
          for (const q of e.make()) all.push(q);
        }
        this.list = all;
        this.lazy = false;
      }
      let n = 0;
      for (const e of this.list) n += e.g.attributes.position.count;
      const P = new Float32Array(n * 3);
      const N = new Float32Array(n * 3);
      const UV = new Float32Array(n * 2);
      const C = new Float32Array(n * 3);
      const S = new Float32Array(n * 4);
      let o = 0;
      let pi = 0;
      const R = this.list.some((e) => e.run) ? new Float32Array(n * 4) : null;
      const E = this.mat && this.mat.userData.vary ? new Float32Array(n * 4).fill(9) : null;
      for (const { g, mat, wear, run, tint, flat, shade, rim, uv } of this.list) {
        if ((++pi & 63) === 0) yield;
        // `rim` and `uv`: a part's own rim data and texture coordinates in meters.
        if (E && rim) E.set(rim, o * 4);
        else if (E && flat && (mat.kind < 2 || (mat.kind === 3 && mat.wear === 0))) rims(g.attributes.position.array, g.attributes.normal.array, E, o, mat.kind === 3, mat.framed);
        if (E && run && run[3] === 1 && mat.kind === 3 && mat.wear > 0.4) linkFrame(g.attributes.position.array, run, E, o, mat.wear);
        const r1 = Math.abs(Math.sin(pi * 12.9898 + this.lift) * 43758.5453) % 1;
        const r2 = Math.abs(Math.sin(pi * 78.233 + this.lift * 3) * 24634.6345) % 1;
        const pa = g.attributes.position.array;
        const na = g.attributes.normal.array;
        const cnt = g.attributes.position.count;
        P.set(pa, o * 3);
        N.set(na, o * 3);
        const sc = 1 / mat.scale;
        const tone = tint || (mat.kind === 7 || mat.kind === 6 ? 1 : 0.93 + r1 * 0.14);
        if (run) for (let i = o * 4, end = (o + cnt) * 4; i < end; i += 4) (R[i] = run[0]), (R[i + 1] = run[1]), (R[i + 2] = run[2]), (R[i + 3] = run[3]);
        const cr = mat.c.r, cg = mat.c.g, cb = mat.c.b, camo = mat.camo, lift = this.lift;
        const turnedWheel = E && run && run[3] === 2 && mat.kind < 2;
        // Flat faces share one projection per triangle to avoid smearing.
        for (let t = 0; t < cnt; t += 3) {
          let ax = 0, ay = 0, az = 0;
          for (let k = 0; k < 3; k++) {
            ax += Math.abs(na[(t + k) * 3]);
            ay += Math.abs(na[(t + k) * 3 + 1]);
            az += Math.abs(na[(t + k) * 3 + 2]);
          }
          for (let k = 0; k < 3; k++) {
            const i = t + k;
            const x = pa[i * 3], y = pa[i * 3 + 1], z = pa[i * 3 + 2];
            let u, v;
            if (ax >= ay && ax >= az) (u = na[i * 3] < 0 ? z : -z), (v = y);
            else if (ay >= az) (u = na[i * 3 + 1] < 0 ? -z : z), (v = x);
            else (u = na[i * 3 + 2] < 0 ? -x : x), (v = y);
            if (uv) (u = uv[i * 2]), (v = uv[i * 2 + 1]);
            const j = o + i;
            UV[j * 2] = u * sc + r1;
            UV[j * 2 + 1] = v * sc + r2;
            const tn = shade ? tone * shade[i] : tone; // `shade`: per-vertex shading, as in the folds of cloth
            C[j * 3] = cr * tn;
            C[j * 3 + 1] = cg * tn;
            C[j * 3 + 2] = cb * tn;
            S[j * 4] = mat.kind;
            S[j * 4 + 1] = turnedWheel ? -1 : wear ? wear[i] : mat.wear;
            S[j * 4 + 2] = y + lift;
            S[j * 4 + 3] = camo;
          }
        }
        o += cnt;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
      geo.setAttribute('surf', new THREE.BufferAttribute(S, 4));
      if (E) geo.setAttribute('rim', new THREE.BufferAttribute(E, 4));
      if (R) geo.setAttribute('run', new THREE.BufferAttribute(R, 4));
      geo.setAttribute('occ', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.mat);
      mesh.name = name || 'mesh';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }
  }

  /** A kit that only notes what is asked of it and makes the parts when it is built. */
  const Lazy = {};
  for (const name of ['box', 'bit', 'cyl', 'tube', 'axle', 'ball', 'lathe', 'spun', 'fore', 'disc', 'studs', 'spokes', 'rod', 'side', 'top', 'front', 'loft', 'hull', 'rivets', 'place']) {
    const now = Kit.prototype[name];
    Lazy[name] = function (...args) {
      const { run, tint } = this;
      this.list.push({ make: () => {
        const k = new Kit(this.mat, this.lift, this.low);
        k.run = run; k.tint = tint;
        return now.apply(k, args).list;
      } });
      return this;
    };
  }
  function lazyKit(mat, lift, low) {
    const k = Object.assign(new Kit(mat, lift, low), Lazy);
    k.lazy = true;
    return k;
  }

  /**
   * Bake ambient occlusion into the `occ` attribute of meshes placed in one model.
   * Surfaces are voxelised and each vertex probes a few directions.
   */
  function bakeOcclusion(root) {
    finish(baking(root));
  }
  /** Run a job that may pause straight through to its end. */
  function finish(job) {
    let s;
    do s = job.next(); while (!s.done);
    return s.value;
  }
  function* baking(root) {
    root.updateMatrixWorld(true);
    const meshes = [];
    root.traverse((o) => o.isMesh && o.geometry.attributes.occ && meshes.push(o));
    const box = new THREE.Box3().setFromObject(root).expandByScalar(0.5);
    const cell = 0.12;
    const nx = Math.ceil((box.max.x - box.min.x) / cell) + 1;
    const ny = Math.ceil((box.max.y - box.min.y) / cell) + 1;
    const nz = Math.ceil((box.max.z - box.min.z) / cell) + 1;
    const grid = new Uint8Array(nx * ny * nz);
    const x0 = box.min.x, y0 = box.min.y, z0 = box.min.z;
    const off = new THREE.Vector3();
    const worlds = meshes.map((m) => {
      m.getWorldPosition(off);
      const p = new Float32Array(m.geometry.attributes.position.array), ox = off.x, oy = off.y, oz = off.z;
      for (let i = 0; i < p.length; i += 3) (p[i] += ox), (p[i + 1] += oy), (p[i + 2] += oz);
      return p;
    });
    const G = { grid, nx, ny, nz, x0, y0, z0, cell };
    for (const p of worlds) for (let i = 0; i < p.length; i += 18000) { fill(G, p, i, Math.min(p.length, i + 18000)); yield; }
    const dirs = new Float64Array(42), reach = new Float64Array(14 * 12);
    const steps = [0.2, 0.4, 0.7, 1.1], fade = steps.map((_, s) => 1 - s * 0.18);
    for (let i = 0; i < 14; i++) {
      const y = 1 - (2 * (i + 0.5)) / 14;
      const r = Math.sqrt(1 - y * y);
      dirs.set([Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r], i * 3);
      for (let s = 0; s < 4; s++) for (let k = 0; k < 3; k++) reach[i * 12 + s * 3 + k] = dirs[i * 3 + k] * steps[s];
    }
    Object.assign(G, { dirs, reach, fade });
    for (let mi = 0; mi < meshes.length; mi++) {
      const A = meshes[mi].geometry.attributes, cache = new Map();
      for (let i = 0; i < A.occ.count; i += 2048) { probe(G, worlds[mi], A.normal.array, A.occ.array, cache, i, Math.min(A.occ.count, i + 2048)); yield; }
    }
  }
  function fill(G, p, from, to) {
    const { grid, nx, ny, x0, y0, z0, cell } = G;
    for (let i = from; i < to; i += 9) {
      const px = p[i], py = p[i + 1], pz = p[i + 2];
      const ux = p[i + 3] - px, uy = p[i + 4] - py, uz = p[i + 5] - pz;
      const vx = p[i + 6] - px, vy = p[i + 7] - py, vz = p[i + 8] - pz;
      const guess = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz)) / (cell * 0.8);
      // Only measure exactly near a whole number of steps.
      const s = Math.max(1, Math.ceil(Math.abs(guess - Math.round(guess)) > 1e-6 ? guess : Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz)) / (cell * 0.8)));
      for (let a = 0; a <= s; a++) {
        const ax = ux * a, ay = uy * a, az = uz * a;
        for (let b = 0; b <= s - a; b++) {
          const x = px + (ax + vx * b) / s, y = py + (ay + vy * b) / s, z = pz + (az + vz * b) / s;
          grid[(Math.floor((z - z0) / cell) * ny + Math.floor((y - y0) / cell)) * nx + Math.floor((x - x0) / cell)] = 1;
        }
      }
    }
  }
  function probe(G, p, n, occ, cache, from, to) {
    const { grid, nx, ny, nz, x0, y0, z0, cell, dirs, reach, fade } = G;
    let last = NaN, v = 1;
    for (let i = from; i < to; i++) {
      const k = i * 3, qx = n[k], qy = n[k + 1], qz = n[k + 2];
      const key = cellKey((p[k] * 8) | 0, (p[k + 1] * 8) | 0, (p[k + 2] * 8) | 0, Math.round(qx) * 9 + Math.round(qy) * 3 + Math.round(qz));
      if (key === last) { occ[i] = v; continue; }
      last = key;
      v = cache.get(key);
      if (v === undefined) {
        const ox = p[k] + qx * 0.2, oy = p[k + 1] + qy * 0.2, oz = p[k + 2] + qz * 0.2;
        let tot = 0, hit = 0;
        for (let d = 0; d < 14; d++) {
          const w = dirs[d * 3] * qx + dirs[d * 3 + 1] * qy + dirs[d * 3 + 2] * qz;
          if (w < 0.15) continue;
          tot += w;
          for (let s = 0, r = d * 12; s < 4; s++, r += 3) {
            const y = oy + reach[r + 1];
            let solid = y < 0;
            if (!solid) {
              const x = ox + reach[r], z = oz + reach[r + 2];
              if (!(x < x0 || y < y0 || z < z0)) {
                const ci = ((x - x0) / cell) | 0, cj = ((y - y0) / cell) | 0, ck = ((z - z0) / cell) | 0;
                solid = ci < nx && cj < ny && ck < nz && grid[(ck * ny + cj) * nx + ci] !== 0;
              }
            }
            if (solid) {
              hit += w * fade[s];
              break;
            }
          }
        }
        v = 1 - 0.85 * (tot ? hit / tot : 0);
        cache.set(key, v);
      }
      occ[i] = v;
    }
  }

  D.FPArmor = {
    init(three) {
      THREE = three;
    },
    material,
    vary,
    /** Send one uniform of a draw now, where three.js would keep that of the draw before. */
    send(renderer, m, name, value) {
      if (!renderer || !renderer.state || (D.FPPrelink && D.FPPrelink.walking)) return;
      const B = bound(renderer), p = renderer.properties.get(m).currentProgram;
      if (p && p.program && B.program === p.program) p.getUniforms().setValue(B.gl, name, value);
    },
    paint,
    wrap,
    walk,
    loop,
    kit: (mat, lift, low) => new Kit(mat, lift, low),
    lazyKit,
    bakeOcclusion,
    baking,
    finish,
  };
})(typeof window !== 'undefined' ? window : globalThis);
