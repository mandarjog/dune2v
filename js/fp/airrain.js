/* global Dune2 */
/**
 * Rainfall and rain-soaked ground seen from the ornithopter.
 * Drops fall in nested volumes swept along in sheets; in fast flight their streaks lean into the
 * airstream, thin out and soften. Water gathers in the hollows between dunes and mirrors the storm
 * deck and lightning, more strongly toward grazing angles.
 * The ground code lives only in twins of the flight's own terrain materials (flyover.js), worn while the ground is wet.
 * Other views keep the rain and wet ground of rain.js and downpour.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

  // ---------- falling rain ----------
  // Volumes of drops, far to near: count, width and height of the box in meters, share of the box set
  // ahead of the eye, exposure in seconds, opacity, least width in pixels, distances over which it fades in.
  const LAYERS = [
    { n: 2000, box: [220, 110], ahead: 0.36, expo: 0.16, alpha: 0.09, px: 2.4, fade: [45, 80] },
    { n: 2200, box: [96, 60], ahead: 0.33, expo: 0.1, alpha: 0.18, px: 2.6, fade: [16, 30] },
    { n: 1200, box: [40, 30], ahead: 0.32, expo: 0.065, alpha: 0.32, px: 2.9, fade: [5, 10] },
    { n: 60, box: [14, 12], ahead: 0.3, expo: 0.07, alpha: 0.12, px: 5.0, fade: [2.0, 4.0] },
  ];
  const f = (v) => (+v).toFixed(4);
  const pick = (fn) => LAYERS.slice(0, -1).reduceRight((acc, L, i) => `(L < ${f(i + 0.5)} ? ${fn(L)} : ${acc})`, fn(LAYERS[LAYERS.length - 1]));
  const H2 = `vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }`;

  /**
   * How flight at `speed` m/s shapes the streaks. rush: the share of the craft's motion that draws
   * them out, eased off so a boost does not turn rain into a tunnel of lines. keep: share of drops
   * shown. expo: exposure scale. soft: how much streaks spread and fade.
   */
  function flight(speed) {
    const s = Math.max(0, speed || 0), k = sstep(8, 90, s);
    const rush = 44 * (1 - Math.exp(-s / 55));
    return { rush, keep: 1 - 0.3 * k * k, expo: 1 - 0.05 * k, soft: k };
  }

  // uGust: wind direction (xy), how far the sheets have travelled, clock.
  // uBolt: way toward the strike (xy), its light, turn of the cloud deck.
  // uFly: share of drops kept, exposure scale, softness at speed, height of the ground below.
  // uTune: opacity, exposure, strength of the sheets, weight of drops against the sky.
  const VERT = `attribute vec4 seed;
    uniform vec3 vel; uniform vec3 move; uniform vec3 fell; uniform vec4 uGust; uniform vec4 uBolt; uniform vec4 uTune; uniform vec4 uFly;
    uniform float rain; uniform float px; uniform float hasDeck; uniform vec3 color; uniform vec3 uHaze;
    uniform sampler2D noise; uniform sampler2D deck;
    varying vec2 vUv; varying vec4 vC; varying vec2 vS;
    ${H2}
    void main(){
      float L = floor(seed.w), r = fract(seed.w);
      vec3 box = ${pick((l) => `vec3(${f(l.box[0])}, ${f(l.box[1])}, ${f(l.box[0])})`)};
      float fore = ${pick((l) => f(l.ahead))};
      vec3 look = ${pick((l) => `vec3(${f(l.expo)}, ${f(l.alpha)}, ${f(l.px)})`)};
      vec2 fade = ${pick((l) => `vec2(${f(l.fade[0])}, ${f(l.fade[1])})`)};
      bool nearL = L > 2.5;
      vec2 r2 = h2(seed.xy * 91.7 + r * 13.0), r3 = h2(seed.yz * 57.3 + 4.1), r4 = h2(seed.zx * 73.1 + 9.7);
      float size = r2.x * r2.x;
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      vec3 mid = cameraPosition + fwd * vec3(box.x, box.y, box.x) * fore;
      float k = 0.8 + 0.4 * size + 0.12 * (r3.x - 0.5);
      vec3 lean = vec3(r3.x - 0.5, 0.0, r3.y - 0.5) * (0.8 + 1.4 * (1.0 - size));
      vec3 q = mod(seed.xyz * box + fell * k + lean * uGust.w - mid, box) - box * 0.5;
      vec3 p = mid + q;
      vec3 to = p - cameraPosition;
      float dist = length(to);
      vec3 dir = to / max(dist, 1e-3);
      vec3 e = 0.5 - abs(q / box);
      float A = smoothstep(0.0, 0.16, min(e.x, min(e.y, e.z))) * smoothstep(r - 0.1, r, rain * uFly.x * 1.1) * smoothstep(fade.x, fade.y, dist);
      A *= smoothstep(uFly.w - 6.0, uFly.w + 1.0, p.y);
      vec4 a = viewMatrix * vec4(p, 1.0);
      if (A < 0.01 || a.z > 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vUv = vec2(0.0); vC = vec4(0.0); vS = vec2(0.0); return; }

      // Sheets of heavier rain travel with the wind, leaning as they fall.
      vec2 w2 = uGust.xy;
      float along = dot(p.xz, w2) + p.y * 0.35 - uGust.z, across = dot(p.xz, vec2(-w2.y, w2.x));
      float s1 = textureLod(noise, vec2(along / 180.0, across / 240.0), 1.0).r;
      float s2 = textureLod(noise, vec2(along / 50.0 + 0.37, across / 64.0 + uGust.w * 0.004), 1.0).r;
      float sheet = smoothstep(0.36, 0.66, s1 * 0.55 + s2 * 0.45);
      float thick = mix(1.0, 0.35 + 1.2 * sheet, uTune.z);
      A *= smoothstep(r4.x - 0.2, r4.x, thick * 0.85 + 0.1);
      vec3 sway = vec3(w2.x, 0.0, w2.y) * (sheet - 0.45) * 2.6;

      float sight = smoothstep(2.0, 4.0, projectionMatrix[1][1]);
      float expo = look.x * uTune.y * uFly.y * (0.65 + 0.8 * r4.y * r4.y + 0.3 * size) * (1.0 - 0.5 * sight);
      // One airstream carries every drop, so neighbouring streaks agree. In still air they differ a little.
      float loose = 1.0 - smoothstep(0.0, 0.4, uFly.z);
      vec3 rel = vel * mix(1.0, k, loose) + (lean + sway) * mix(0.15, 0.6, loose) - move;
      vec3 seg = rel * expo;
      // Seen end-on a streak would shrink to a dash; keep it long enough to read as rain.
      vec3 side = seg - dir * dot(seg, dir);
      float pix0 = dist * px / projectionMatrix[1][1];
      float res = mix(1.0, clamp(0.00222 / px, 1.0, 2.5), 0.75);
      float want = pix0 * res * (L < 0.5 ? 12.0 : 20.0) * (0.75 + 0.6 * r4.y) * (1.0 + 1.8 * uFly.z);
      float have = length(side);
      seg *= clamp(want / max(have, 1e-4), 1.0, 3.2);
      // Close to the point the rain streams from, streaks seen end-on fade away.
      A *= smoothstep(0.06, 0.22, have / max(length(rel) * expo, 1e-4));
      // Nor longer than a smear the eye would follow.
      seg *= min(1.0, pix0 * res * (110.0 + 30.0 * uFly.z) / max(length(seg - dir * dot(seg, dir)), 1e-4));
      vec4 c = viewMatrix * vec4(p - seg, 1.0);
      vec4 b = mix(a, c, position.y + 0.5);
      vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
      ax = length(ax) > 1e-5 ? normalize(ax) : vec2(0.0, 1.0);
      float d = max(-b.z, 0.05);
      float pix = d * px / projectionMatrix[1][1];
      float wpx = look.z * res * (0.9 + 0.4 * size) * (1.0 + 0.35 * uFly.z);
      float blur = nearL ? (1.0 - smoothstep(3.0, 12.0, dist)) : 0.0;
      wpx += blur * 12.0 * res * (0.5 + 0.6 * r3.y);
      float w = max(0.008 * (0.6 + 1.4 * size), pix * wpx);
      b.xy += vec2(-ax.y, ax.x) * position.x * w;

      // Most drops are faint; a few catch the light.
      float glint = nearL ? 0.6 + 0.6 * r2.y : 0.3 + 2.4 * pow(r2.y, 7.0) + 0.2 * size;
      A *= look.y * uTune.x * glint * thick * mix(1.0, 0.75, blur) * (1.0 + 0.9 * sqrt(uFly.z));

      float y = max(dir.y, 0.12), L1 = 1.0;
      if (hasDeck > 0.5) {
        vec2 uv = vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5 + uBolt.w, asin(min(y, 1.0)) / 1.5707963);
        L1 = clamp(textureLod(deck, uv, 6.0).r * 4.0, 0.5, 1.8);
      }
      float up = smoothstep(-0.12, 0.12, dir.y);
      vec3 col = color * mix(1.0, 0.75 + 0.3 * L1, 0.8);
      col = mix(col, uHaze * 1.4 + color * 0.3, (1.0 - step(1.5, L)) * (L < 0.5 ? 0.5 : 0.2));
      A *= mix(1.0, uTune.w * mix(1.25, 0.6, smoothstep(0.7, 1.5, L1)), up);
      A *= 1.0 - (nearL ? 1.0 : 0.3) * sight;
      A *= mix(0.6, 1.0, smoothstep(0.1, 0.8, rain));
      float cap = nearL ? 0.12 : 0.45;
      A = cap * (1.0 - exp(-A / cap * 1.15));
      if (uBolt.z > 0.001) {
        float toB = max(dot(normalize(dir.xz + 1e-4), uBolt.xy), 0.0);
        float thru = toB * toB * toB;
        col += vec3(0.62, 0.68, 1.0) * uBolt.z * (0.3 + 0.7 * thru) * (0.6 + 0.8 * r2.y);
        if (!nearL) A *= 1.0 + uBolt.z * 0.25 * thru;
      }
      vC = vec4(col, A);
      vS = vec2(max(blur, uFly.z * 0.5), r3.x * 40.0 + r4.y * 7.0);
      vUv = position.xy + 0.5;
      gl_Position = A > 0.004 && c.z < -0.2 && a.z < -0.2 ? projectionMatrix * b : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const FRAG = `varying vec2 vUv; varying vec4 vC; varying vec2 vS;
    void main(){
      float x = (vUv.x - 0.5) * 2.0;
      float across = exp(-x * x * mix(3.0, 4.5, vS.x)) * (1.0 - x * x);
      float ramp = mix(0.45, 0.65, vS.x);
      float along = smoothstep(0.0, ramp * 0.75, vUv.y) * (1.0 - smoothstep(max(0.15, 0.95 - ramp * 1.3), 1.0, vUv.y));
      along *= along * (1.5 - 0.5 * along);
      along *= mix(1.1, 0.75, vUv.y);
      float bead = 1.0 - (1.0 - vS.x) * 0.2 * (0.5 + 0.5 * sin(vUv.y * (9.0 + fract(vS.y) * 12.0) + vS.y));
      gl_FragColor = vec4(vC.rgb, clamp(vC.a * across * along * bead * 1.15, 0.0, 1.0));
    }`;

  function seeds() {
    const n = LAYERS.reduce((s, l) => s + l.n, 0), out = new Float32Array(n * 4);
    let sd = 5113, i = 0;
    const rnd = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
    LAYERS.forEach((l, L) => { for (let j = 0; j < l.n; j++, i += 4) { out[i] = rnd(); out[i + 1] = rnd(); out[i + 2] = rnd(); out[i + 3] = L + rnd() * 0.999; } });
    return out;
  }

  // ---------- soaked ground ----------
  // uAR: on, strength of the mirror, how far the water reaches, balance of brightness.
  // uAR2: contrast of the mirrored cloud, damp sheen over all soaked sand, darkening under water, lift of the mirror seen from above.
  // uAR3: meters of hollow that count as full, scale of the dune crests, lightning in the water, weight of the ripple troughs.
  const TUNE = { uAR: [1, 1.0, 0.14, 0.0], uAR2: [1.4, 0.16, 0.45, 0.11], uAR3: [0.3, 0.12, 1.1, 0.6] };
  const U = {};
  for (const k in TUNE) U[k] = { value: new Float32Array(TUNE[k]) };
  // uARBolt: foot of the strike (xyz) and the height of its root above it (w).
  U.uARBolt = { value: new Float32Array([0, 0, 0, 200]) };

  const HEAD = `
    uniform vec4 uAR; uniform vec4 uAR2; uniform vec4 uAR3; uniform vec4 uARBolt;
    float arFilm = 0.0, arDeep = 0.0, arSand = 0.0, arDamp = 0.0, arFar = 0.0, arRip = 0.0, arGust = 0.0;
    // The storm deck seen in standing water, near 1 on average.
    float arCloud(vec3 R, vec2 at, float blur) {
      vec2 q = R.xz / (max(R.y, 0.0) + 0.25) + at * 0.0025;
      float lod = 1.0 + blur * 3.0;
      vec2 cn = textureLod(tN, q * 0.26 + 0.13, lod).rg;
      float c = clamp((cn.r * 0.7 + cn.g * 0.3 - 0.5) * 2.8 * uAR2.x, -1.0, 1.0);
      // One quarter of the sky, where the sun hides, is brighter than the rest.
      float side = dot(normalize(R.xz + 1e-4), normalize(uSun.xz + 1e-4));
      return mix(1.0, 1.1 + c * mix(0.6, 0.35, blur), smoothstep(0.02, 0.12, R.y)) * (1.0 + 0.22 * side);
    }
    float arF(vec3 V, vec3 N, float lo, float hi) {
      float m = 1.0 - clamp(dot(N, V), 0.0, 1.0), m2 = m * m;
      return mix(lo, hi, m2 * m2 * mix(m, 1.0, 0.8));
    }
    vec3 arSky(vec3 R, float cl, float blur) {
      vec3 sky = uWetSky.rgb * 1.55 * cl * mix(vec3(0.93, 0.98, 1.08), vec3(1.05, 1.01, 0.96), smoothstep(0.6, 1.5, cl));
      // Once the storm has passed the brighter sky is held back.
      sky *= mix(0.6, 1.0, smoothstep(0.0, 0.6, uWet.y));
      if (uWet.w > 0.001) {
        // The channel stands in the world; its image lies along the water beneath it.
        vec2 to = uARBolt.xz - vW.xz; float dist = max(length(to), 1.0);
        vec2 rh = normalize(R.xz + 1e-4);
        float off = abs(rh.x * to.y - rh.y * to.x) / dist * step(0.0, dot(rh, to)) + step(dot(rh, to), 0.0);
        float el = R.y / max(length(R.xz), 1e-3), top = (uARBolt.y + uARBolt.w - vW.y) / dist;
        float reach = 1.0 - smoothstep(top * 0.8, top * 3.0 + 0.25, el);
        float w = mix(0.05, 0.16, blur);
        float streak = exp(-off * off / (w * w)) * reach;
        float glow = exp(-off * off / 0.2) * (1.0 - smoothstep(0.4, 1.0, R.y));
        sky += vec3(0.62, 0.7, 1.0) * uWet.w * uAR3.z * (0.08 + 0.35 * glow * cl * cl + 1.9 * streak);
      }
      return sky;
    }
    // lvl: how readily water stands here, about 1 in the bottom of a hollow. rip: ripple height, -1..1.
    void arSoak(float lvl, float sand, float rip, float wet, inout vec3 col) {
      float rise = smoothstep(0.3, 1.0, wet), on = sand * smoothstep(0.0, 0.25, rise);
      lvl = lvl * (0.55 + 0.45 * rise) - (1.0 - rise) * 0.35;
      float fine = 1.0 - arFar;
      float depth = lvl - 0.5 - rip * 0.22 * uAR3.w * fine * (1.0 - smoothstep(0.1, 0.5, lvl - 0.5) * 0.7);
      float e = 0.035 + arFar * 0.1 + min(gFoot, 6.0) * 0.025;
      arFilm = smoothstep(-e, e, depth) * on;
      arDeep = smoothstep(0.0, 0.6, depth) * on;
      arDamp = smoothstep(-0.3, -0.02, depth) * on;
      float l0 = dot(col, vec3(0.3, 0.55, 0.15));
      // Soaked sand loses a little of its dry warmth; under standing water it is darker still.
      vec3 c1 = mix(col, vec3(l0), 0.04 + 0.08 * arDeep) * (1.0 + uAR.w) * (1.0 - uAR2.z * (0.45 * arDamp + 0.55 * arFilm * (0.5 + 0.5 * arDeep)));
      col = mix(col, c1, wet * sand);
    }`;

  // Inside the wet block of the map's ground, after the shared wet look.
  const BODY = `
      if (uAR.x > 0.0) {
        arFar = smoothstep(0.12, 1.0, gFoot);
        float edgeM = max(max(-p.x, p.x - uMap.x), max(-p.y, p.y - uMap.y));
        arSand = (1.0 - hard) * (1.0 - 0.6 * gmask) * (1.0 - smoothstep(0.0, 18.0, edgeM));
        float spiceK = smoothstep(0.08, 0.4, spice);
        if (uPits > 0.5) for (int i = 0; i < 4; i++) if (uPA[i].z > 0.0) arSand *= smoothstep(1.3, 2.2, length(p - uPA[i].xy) / uPA[i].z);
        if (arSand > 0.0) {
          // How far this spot lies below the ground around it.
          vec4 broad = textureLod(tRel, fu, 4.5);
          float open = smoothstep(-1.2, -1.95, broad.g);
          float dip = clamp((broad.r - RL.r) / uAR3.x, -1.5, 1.5) * open;
          float trough = (1.0 - smoothstep(0.0, uAR3.y, crest)) * 2.0 - 1.0;
          // Pools run along the troughs between dunes.
          const vec2 C = vec2(170.0, 260.0), PP = vec2(-OWD.y, OWD.x);
          vec4 ln = textureGrad(tN, wp / C + 0.23, vec2(dot(odx, OWD), dot(odx, PP)) / C, vec2(dot(ody, OWD), dot(ody, PP)) / C);
          float slope = 1.0 - base.y;
          float hold = 1.0 - smoothstep(0.004, 0.03, slope);
          float lvl = 0.02 + dip * 0.38 + trough * 0.12 + (ln.r - 0.5) * 1.5 + (n2.g - 0.5) * 0.7 + (n3.r - 0.5) * 0.4 * (1.0 - arFar * 0.6) + uAR.z;
          lvl += (n3.g - 0.5) * 0.2 * (1.0 - arFar);
          lvl -= (1.0 - hold) * 0.8 + spiceK * 0.7 + F.r * 0.3 + (1.0 - open) * 0.12;
          arRip = clamp(arRip, -1.5, 1.5);
          // Gusts ruffle the surface in drifting patches.
          arGust = ((ln.g - 0.5) * 1.6 + (n2.r - 0.5) * 1.2) * (0.6 + 0.4 * sin(uWet.z * 0.7 + ln.r * 9.0)) * (0.4 + 0.6 * uWet.y);
          arSoak(lvl, arSand, arRip, wet, col);
          arSand *= 1.0 - spiceK * 0.7;
          arShine(base, dn);
          dn *= 1.0 - arFilm * (0.2 + 0.6 * arDeep);
        }
      }`;
  // The desert beyond the map.
  const OUTER = `
    if (uWet.x > 0.0 && uAR.x > 0.0 && gFoot < 40.0) {
      arFar = smoothstep(0.12, 1.0, gFoot);
      arSand = (1.0 - smoothstep(0.05, 0.3, O.g)) * (1.0 - smoothstep(20.0, 40.0, gFoot));
      vec2 p = vW.xz;
      if (arSand > 0.0) {
        float around = (outAt(p + vec2(45.0, 0.0)).r + outAt(p - vec2(45.0, 0.0)).r + outAt(p + vec2(0.0, 45.0)).r + outAt(p - vec2(0.0, 45.0)).r) * 0.25;
        float dip = clamp((around - O.r) / (uAR3.x * 5.0), -1.5, 1.5);
        const vec2 C = vec2(260.0, 520.0), PP = vec2(-OWD.y, OWD.x);
        vec2 wp = vec2(dot(p, OWD), dot(p, PP));
        vec4 ln = textureGrad(tN, wp / C + 0.23, vec2(dot(odx, OWD), dot(odx, PP)) / C, vec2(dot(ody, OWD), dot(ody, PP)) / C);
        float n2g = textureGrad(tN, p / 160.0 + 0.37, odx / 160.0, ody / 160.0).g;
        float hold = 1.0 - smoothstep(0.004, 0.03, 1.0 - on.y);
        float lvl = 0.08 + dip * 0.45 + (ln.r - 0.5) * 1.5 + (n2g - 0.5) * 0.7 + uAR.z - (1.0 - hold) * 0.8;
        arGust = (ln.g - 0.5) * 1.5;
        arSoak(lvl, arSand, 0.0, uWet.x, diffuseColor.rgb);
        arShine(on, (gN - on).xz);
      }
    }`;
  // Light mirrored by soaked sand. Worked out with the surface, so little is carried through the lighting.
  const SHINE = `
    float arKeep = 1.0; vec3 arAdd = vec3(0.0);
    void arShine(vec3 base, vec2 dn) {
      vec3 V = normalize(cameraPosition - vW);
      // Damp sand: the sheen follows the swells of the dunes and a little of the ripples.
      vec2 dnf = dn * mix(0.9, 0.35, arFar);
      vec3 Nd = normalize(vec3(base.x * 2.2 + dnf.x, base.y, base.z * 2.2 + dnf.y));
      vec2 thin = base.xz * 0.5 + dnf * mix(0.4, 0.12, arDeep);
      vec3 Nf = normalize(mix(Nd, vec3(thin.x, 1.0, thin.y), arFilm));
      vec3 R = reflect(-V, Nf); R.y = abs(R.y);
      float blur = mix(1.0, clamp(mix(0.5, 0.1, arDeep) + arGust * 0.4, 0.0, 1.0), arFilm);
      float cl = 1.05;
      if (arFilm > 0.0) cl = mix(1.05, arCloud(R, vW.xz, blur), arFilm);
      vec3 sky = arSky(R, cl, blur);
      float dampF = arF(V, Nd, 0.02, 0.7) * uAR2.y * uWet.x * (1.0 + arDamp);
      // Seen steeply from above the bed shows through; toward grazing angles the sky takes over.
      float steep = smoothstep(0.25, 0.65, V.y);
      float filmF = arF(V, Nf, uAR2.w, 0.82) * uAR.y * mix(0.65, 1.1, arDeep) * (1.0 + 0.45 * arGust) * (1.0 - 0.3 * steep);
      // Seen from above, shallow water keeps the color of the silt in it.
      sky *= mix(vec3(1.16, 1.0, 0.82), vec3(1.04, 1.0, 0.95), arDeep * (1.0 - steep));
      float F = min(mix(dampF, filmF, arFilm), 0.8);
      // What the film mirrors it no longer lets through.
      arKeep = 1.0 - F * mix(0.4, 0.7, arFilm) * arSand;
      arAdd = sky * F * arSand;
      wetSheen *= 1.0 - arSand; wetPool *= 1.0 - arSand;
    }`;
  const LIGHT = `
    if (uAR.x > 0.0) {
      if (uWet.x > 0.0) {
        vec3 add = arAdd;
        if (wetSheen + wetPool > 0.0) {
          vec3 V = normalize(cameraPosition - vW);
          vec3 over = uWetSky.rgb + vec3(0.62, 0.7, 1.0) * uWet.w * 0.35;
          float tilt = clamp(0.6 + dot(wetN.xz, normalize(uSun.xz + 1e-4)) * 2.5, 0.0, 1.6);
          vec3 film = (wetSky(V, wetN, 0.6) * 1.2 + over * 0.07 * tilt) * wetSheen;
          add += wetPool > 0.0 ? mix(film, wetSky(V, wetN, 0.1) * 0.9 + over * 0.36, wetPool) : film;
        }
        reflectedLight.directDiffuse *= arKeep; reflectedLight.indirectDiffuse *= arKeep;
        reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * (1.0 - wetPool * 0.5) + add;
      }
    } else`;

  const A_BODY = 'gE *= 1.0 - wet * 0.6;';
  const A_RIP = 'float rip = rp.z * 8.0;';
  const A_LIGHT = 'if (uWet.x > 0.0) {\n      vec3 V = normalize(cameraPosition - vW);';
  const A_OTHER = 'if (uWet.x > 0.0) diffuseColor.rgb = wetAlbedo(diffuseColor.rgb, 0.64, uWet.x);';

  /** Splice the soaked look into a flight terrain fragment shader. Returns null if an anchor is missing. */
  function splice(src, outer) {
    const pairs = outer ? [[A_OTHER, A_OTHER + OUTER]] : [[A_RIP, A_RIP + ' arRip = rp.z * 20.0;'], [A_BODY, A_BODY + BODY]];
    pairs.push([A_LIGHT, LIGHT + ' ' + A_LIGHT]);
    if (!src.includes('void main()') || pairs.some(([a]) => !src.includes(a))) return null;
    for (const [a, b] of pairs) src = src.replace(a, () => b);
    return src.replace('void main()', () => HEAD + SHINE + '\nvoid main()');
  }

  /** A twin of a flight terrain material that carries the soaked look. */
  function twin(src, mat, outer) {
    const prev = src.onBeforeCompile, key = src.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      const out = splice(sh.fragmentShader, outer);
      if (!out) { console.warn('airrain: shader anchor missing'); return; }
      sh.fragmentShader = out;
      Object.assign(sh.uniforms, U);
    };
    mat.customProgramCacheKey = () => key.call(src) + '-airrain';
    return mat;
  }

  /** Dry ground keeps the flight's own materials, so it costs nothing; wet ground swaps in twins. */
  function dress(mats, blank) {
    if (!D.FPRain) return mats;
    mats.wetGround = twin(mats.ground, blank(), false);
    mats.wetOuter = twin(mats.outer, blank(), true);
    return mats;
  }

  const worn = new WeakMap();
  function wear(W) {
    let w = worn.get(W);
    if (!w) {
      const M = W.mats;
      w = { on: false, warm: false, list: W.parts.filter((P) => !P.stone).map((P) => [P.o, M.ground, M.wetGround]) };
      W.outer.group.traverse((o) => { if (o.material === M.outer) w.list.push([o, M.outer, M.wetOuter]); });
      worn.set(W, w);
    }
    return w;
  }

  /** Geometry and material pairs to compile ahead of the first rain. */
  function probe(W) {
    if (!W.mats.wetGround) return [];
    const w = wear(W), seen = new Set(), out = [];
    w.warm = true;
    for (const [o, , m] of w.list) if (!seen.has(m)) { seen.add(m); out.push([o.geometry, m]); }
    return out;
  }

  function warm(W, S) {
    const T = S.THREE, r = S.renderer, g = new T.Group();
    for (const [geo, m] of probe(W)) { const o = new T.Mesh(geo, m); o.receiveShadow = true; g.add(o); }
    const prev = r.getRenderTarget();
    r.setRenderTarget(S.composer.readBuffer);
    try { if (r.compileAsync) r.compileAsync(g, S.camera, S.scene).catch(() => {}); else r.compile(g, S.camera, S.scene); } catch (e) { /* compiled at first use instead */ } finally { r.setRenderTarget(prev); }
  }

  /** Each flight frame, once the wetness is set. */
  function tend(W, S) {
    if (!W.mats.wetGround) return;
    const w = wear(W);
    if (!w.warm && S && S.renderer && S.composer) own(() => warm(W, S));
    const on = U.uAR.value[0] > 0 && D.FPRain.wetU.uWet.value[0] > 0;
    // Entering a flight puts the dry materials back on.
    if (on === w.on && (!on || !w.list.length || w.list[0][0].material === w.list[0][2])) return;
    w.on = on;
    for (const [o, dry, wet] of w.list) o.material = on ? wet : dry;
  }

  // Leave the shared random stream alone, so what is laid out after this stays where it was.
  function own(fn) {
    const shared = Math.random;
    let sd = 91;
    Math.random = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
    try { return fn(); } finally { Math.random = shared; }
  }
  const create = (THREE, group, noise, aim, aloft) => own(() => build(THREE, group, noise, aim, aloft));

  function build(THREE, group, noise, aim, aloft) {
    const base = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const sd = seeds();
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(sd, 4));
    geo.instanceCount = sd.length / 4;
    const R = {
      vel: { value: new THREE.Vector3(0, -12, 0) }, move: { value: new THREE.Vector3() }, fell: { value: new THREE.Vector3() },
      uGust: { value: new THREE.Vector4(1, 0, 0, 0) }, uBolt: { value: new THREE.Vector4(1, 0, 0, 0) },
      uTune: { value: new THREE.Vector4(1.0, 1, 1, 0.24) }, uFly: { value: new THREE.Vector4(1, 1, 0, 0) },
      rain: { value: 0 }, px: { value: 2 / 900 }, hasDeck: { value: 0 },
      color: { value: new THREE.Color(0.42, 0.46, 0.54) }, uHaze: { value: new THREE.Color(...((D.FPRain && D.FPRain.GLOOM) || [0.13, 0.145, 0.17])) },
      noise: { value: noise }, deck: { value: noise },
    };
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: R, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
    mesh.name = 'air-rain';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = false;
    const buf = new THREE.Vector2();
    mesh.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); R.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900); };
    group.add(mesh);
    const last = new THREE.Vector3(), v = new THREE.Vector3(), vel = new THREE.Vector3();
    let had = false;

    const api = {
      U: R, mesh, ground: U,
      off: false, // true hands rain and wet ground back to the shared look
      /** Returns true when this layer draws the falling rain. */
      update(s, cam, terrain, on, dt) {
        U.uAR.value[0] = api.off ? 0 : 1;
        const r = s.rain || 0;
        mesh.visible = !!on && !api.off && r > 0.01 && (!D.Flyover || !D.Flyover.flying || D.Flyover.flying());
        if (!mesh.visible) { if (!api.off) had = false; return false; }
        dt = dt || 0;
        const wind = 3 + 2 * r;
        R.vel.value.set(s.dir.x * wind, -12, s.dir.y * wind);
        R.fell.value.addScaledVector(R.vel.value, dt);
        const g = R.uGust.value;
        g.set(s.dir.x, s.dir.y, g.z + dt * 9, g.w + dt);
        R.rain.value = r;
        if (had && dt > 0) {
          v.subVectors(cam, last).divideScalar(dt);
          if (v.length() < 200) vel.lerp(v, 1 - Math.exp(-dt * 6));
        } else if (!had) vel.set(0, 0, 0);
        if (dt > 0 || !had) last.set(cam.x, cam.y, cam.z), (had = true);
        const sp = vel.length(), F = flight(sp);
        R.move.value.copy(vel).multiplyScalar(sp > 1e-3 ? F.rush / sp : 0);
        // The camera bobbing over dunes should not swing the rain.
        R.move.value.y *= 0.5;
        R.uFly.value.set(F.keep, F.expo, F.soft, terrain.heightAt(cam.x, cam.z));
        const deck = D.FPThunder && D.FPThunder.deck ? D.FPThunder.deck() : null;
        R.deck.value = deck || noise;
        R.hasDeck.value = deck ? 1 : 0;
        return true;
      },
      /** Once the strike of this frame is placed. */
      aim(s, cam) {
        R.uBolt.value.set(aim.x, aim.z, s.flash || 0, ((s.clock || 0) * 0.0008) % 1);
        const B = U.uARBolt.value, T = aloft && aloft.U;
        if (s.flash > 0) {
          if (T && aloft.bolt && aloft.bolt.visible) {
            const at = T.uAt.value;
            B[0] = cam.x + at.x; B[1] = cam.y + at.y; B[2] = cam.z + at.z; B[3] = Math.max(80, T.uGlow.value.w * at.w);
          } else { B[0] = cam.x + aim.x * 900; B[1] = 0; B[2] = cam.z + aim.z * 900; B[3] = 300; }
        }
      },
      hide() { mesh.visible = false; had = false; },
    };
    return api;
  }

  D.FPAirRain = { create, dress, probe, tend, splice, flight, seeds, LAYERS, U, TUNE };
})(typeof window !== 'undefined' ? window : globalThis);
