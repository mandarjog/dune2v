/* global Dune2 */
/**
 * A gust of wind seen from a tank: soft veils of sand skimming the ground in travelling gusts,
 * thicker over crests and open sand and thinner over rock, low billows of dust lifted off the
 * strongest gusts that catch a low sun, and hopping grains near the eye. Other views and other weather keep weather.js.
 *
 * Off by default, because its broad veils looked too heavy for a gentle wind. ?gust=1 turns it on.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let sandTex = null, asked = false;
  function load(THREE) {
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    new THREE.TextureLoader().loadAsync(new URL('assets/fp/gust_sand.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      sandTex = t;
    }, () => {}); // Without its texture the shared look stays.
  }

  // Strength of the veils, brightness, sunlight thrown forward, strength of the lifted dust.
  const TUNE = [0.95, 1.0, 0.85, 1.0];
  // Strength of the grains, brightness of the lifted dust, brightness under grey sky.
  const TUNE2 = [1.0, 1.0, 1.0, 0];
  const N = 64, STEP = 3, REACH = 72, HULLS = 28;
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function rng(s) { return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  /** How strongly sand is driven. Only an ordinary gust counts; a storm keeps its own build-up. */
  function level(s) {
    if (!s || s.kind !== 'wind' || s.storm > 0 || s.rain > 0) return 0;
    return smooth(0.02, 0.8, s.wind || 0) * (1 - 0.7 * smooth(0.2, 0.8, s.wet || 0));
  }
  /** Share of loose sand a surface gives up to the wind. */
  const SUPPLY = { sand: 1, soil: 0.6, pebbles: 0.45, bedrock: 0.35 };
  const supply = (kind) => (SUPPLY[kind] != null ? SUPPLY[kind] : 1);
  /** Wind speeds up over crests and slackens in hollows. `rise` is metres above the ground around. */
  const crest = (rise) => Math.max(0.7, Math.min(1.45, 1 + rise * 0.9));

  // ---------- the ground around the eye ----------
  /** Height, supply and exposure of the ground, in a small wrapped texture. */
  function groundMap(THREE) {
    const data = new Float32Array(N * N * 4);
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.FloatType);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    let of = null, ci = 0, cj = 0;
    const put = (i, j) => {
      const x = i * STEP, z = j * STEP, o = ((j & (N - 1)) * N + (i & (N - 1))) * 4;
      const h = of.heightAt(x, z), r = 7.5;
      const hx = of.heightAt(x + r, z), lx = of.heightAt(x - r, z), hz = of.heightAt(x, z + r), lz = of.heightAt(x, z - r);
      data[o] = h;
      data[o + 1] = supply(of.surfaceAt ? of.surfaceAt(x, z) : 'sand');
      data[o + 2] = crest(h - (hx + lx + hz + lz) / 4);
      // Sand does not skim up cliffs.
      data[o + 3] = 1 - smooth(0.35, 0.8, Math.hypot(hx - lx, hz - lz) / (2 * r));
    };
    return {
      tex,
      follow(terrain, x, z) {
        const i0 = Math.floor(x / STEP) - N / 2, j0 = Math.floor(z / STEP) - N / 2;
        const all = terrain !== of || Math.abs(i0 - ci) >= N || Math.abs(j0 - cj) >= N;
        if (!all && i0 === ci && j0 === cj) return;
        of = terrain;
        for (let j = j0; j < j0 + N; j++) {
          if (all || j < cj || j >= cj + N) for (let i = i0; i < i0 + N; i++) put(i, j);
          else if (i0 > ci) for (let i = ci + N; i < i0 + N; i++) put(i, j);
          else for (let i = i0; i < ci; i++) put(i, j);
        }
        ci = i0; cj = j0;
        tex.needsUpdate = true;
      },
    };
  }

  // uK: level, clock. uW: wind xz, drift along the wind.
  const HEAD = `uniform sampler2D sand; uniform sampler2D flow; uniform vec4 uK; uniform vec4 uW; uniform vec4 uTune; uniform vec4 uTune2;
    uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK; uniform vec3 dust; uniform vec3 fogCol;
    // Travelling gusts, shared by every layer so that each holds together as it crosses the field.
    float gustAt(vec2 q){
      float a = textureLod(sand, vec2((q.x - uW.z * 0.7) / 72.0, q.y / 60.0), 3.0).b;
      float b = textureLod(sand, vec2((q.x - uW.z * 0.6) / 170.0, q.y / 140.0) + 0.37, 3.0).b;
      float g = (a * 0.85 + b * 0.15 - 0.5) / 0.16;
      // As the wind rises the strongest gusts carry sand first.
      float th = mix(1.7, 0.05, uK.x);
      return smoothstep(th - 0.6, th + 1.0, g);
    }
    vec2 windQ(vec2 p){ return vec2(dot(p, uW.xy), dot(p, vec2(-uW.y, uW.x))); }
    // Low sunlight thrown forward through airborne sand.
    float fore(vec3 d){
      float f = max(dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0);
      return (pow(f, 4.0) * 0.45 + pow(max(dot(d, sunDir), 0.0), 10.0) * 0.9) * sunK * uTune.z;
    }
    vec3 sandCol(){ return dust * mix(vec3(0.92, 0.9, 0.9) * uTune2.z, vec3(0.91, 0.815, 0.7), sunK) * uTune.y; }`;

  // Sunlight reaching a point, read from the scene's own shadow maps.
  const SHADE = `uniform highp sampler2D shN; uniform highp sampler2D shW; uniform mat4 shNM; uniform mat4 shWM; uniform vec2 shOn;
    float shD(highp sampler2D m, vec2 uv){ return dot(textureLod(m, uv, 0.0), vec4(1.0, 1.0 / 256.0, 1.0 / 65536.0, 1.0 / 16777216.0) * (255.0 / 256.0)); }
    float shTap(highp sampler2D m, vec3 c, float r){
      return 0.25 * (step(c.z, shD(m, c.xy + vec2(r, r * 0.4))) + step(c.z, shD(m, c.xy - vec2(r, r * 0.4))) + step(c.z, shD(m, c.xy + vec2(-r * 0.4, r))) + step(c.z, shD(m, c.xy + vec2(r * 0.4, -r))));
    }
    float sunlit(vec3 p){
      if (shOn.x > 0.5) {
        vec3 c = (shNM * vec4(p, 1.0)).xyz; vec2 e = abs(c.xy - 0.5) * 2.0;
        if (max(e.x, e.y) < 0.9) return shTap(shN, c - vec3(0.0, 0.0, 0.0006), 0.004);
      }
      if (shOn.y > 0.5) {
        vec3 c = (shWM * vec4(p, 1.0)).xyz; vec2 e = abs(c.xy - 0.5) * 2.0;
        if (max(e.x, e.y) < 0.98) return shTap(shW, c - vec3(0.0, 0.0, 0.0006), 0.0015);
      }
      return 1.0;
    }
    vec3 shaded(float lit){ return mix(mix(vec3(0.72, 0.72, 0.75), vec3(0.42, 0.43, 0.5), sunK), vec3(1.0), lit); }`;

  const GROUND = `uniform highp sampler2D ground; uniform vec4 hullA[${HULLS}]; uniform vec2 hullB[${HULLS}];
    vec4 gAt(ivec2 i){ return texelFetch(ground, i & ${N - 1}, 0); }
    vec4 groundAt(vec2 p){
      vec2 g = p / ${STEP.toFixed(2)}; ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
      return mix(mix(gAt(i), gAt(i + ivec2(1, 0)), f.x), mix(gAt(i + ivec2(0, 1)), gAt(i + ivec2(1, 1)), f.x), f.y);
    }
    // How much sand moves here: what the ground gives, what blows in from upwind, and exposure.
    float feed(vec2 p, vec4 G){
      float up = groundAt(p - uW.xy * 9.0).y;
      float s = max(G.y, mix(G.y, up, 0.45));
      return s * mix(1.0, G.z, 0.4 + 0.6 * s) * G.w;
    }
    // Sand parts around hulls instead of cutting through them.
    float clear(vec2 p, float soft){
      float k = 1.0;
      for (int i = 0; i < ${HULLS}; i++) {
        if (hullB[i].x <= 0.0) break;
        vec2 d = p - hullA[i].xy, f = hullA[i].zw;
        if (dot(d, d) > 200.0) continue;
        vec2 q = abs(vec2(dot(d, f), dot(d, vec2(-f.y, f.x)))) - hullB[i];
        k *= smoothstep(-0.3, soft, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0));
      }
      return k;
    }`;
  const OUT = `#include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a; gl_FragColor.rgb += glow;`;

  // ---------- veils of sand drifting over the ground ----------
  const CARPET_VERT = `${HEAD} ${GROUND}
    varying vec3 vW; varying vec4 vG; varying vec2 vS;
    void main(){
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      // The carpet is laid out ahead of the eye, on the grid of the ground map.
      vec2 c = cameraPosition.xz + fwd.xz / max(length(fwd.xz), 0.3) * 22.0;
      vec2 p = floor(c / ${STEP.toFixed(2)}) * ${STEP.toFixed(2)} + position.xz * ${STEP.toFixed(2)};
      vec4 G = groundAt(p);
      vec2 q = windQ(p);
      float rr = length(p - cameraPosition.xz);
      vW = vec3(p.x, G.x + 0.2, p.y);
      // Veils wander a little as they run.
      vS = vec2((textureLod(sand, vec2((q.x - uW.z * 0.3) / 90.0, q.y / 60.0) + 0.71, 4.0).b - 0.5) * 3.0, fore(normalize(vW - cameraPosition)));
      vG = vec4(gustAt(q) * feed(p, G), 0.0, mix(0.25, 1.0, clear(p, 2.5)) * (1.0 - smoothstep(40.0, 50.0, length(position.xz) * ${STEP.toFixed(2)})), rr);
      gl_Position = uK.x > 0.0 ? projectionMatrix * viewMatrix * vec4(vW, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const CARPET_FRAG = `${HEAD} ${SHADE}
    varying vec3 vW; varying vec4 vG; varying vec2 vS;
    void main(){
      float drive = vG.x;
      if (drive < 0.004) discard;
      vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
      float fade = (1.0 - smoothstep(40.0, ${REACH.toFixed(1)}, vG.w)) * mix(0.3, 1.0, smoothstep(9.0, 24.0, dist)) * vG.z;
      vec2 q = windQ(vW.xz);
      // A second, higher sheet is read where the line of sight crosses it, 0.4 m up.
      vec2 hi = q - windQ(V.xz) * (0.4 / max(-V.y, 0.12));
      float sway = vS.x;
      vec2 a1 = vec2((q.x - uW.z * 0.55) / 46.0, (q.y + sway) / 26.0);
      vec2 a2 = vec2((q.x - uW.z * 0.69) / 30.0, (q.y - sway * 0.6) / 17.0) + vec2(0.17, 0.63);
      vec2 a3 = vec2((hi.x - uW.z * 0.69) / 46.0, (hi.y + sway) / 26.0) + vec2(0.43, 0.29);
      vec2 t1 = texture2D(sand, a1).rg, t2 = texture2D(sand, a2).rg;
      float t3 = texture2D(sand, a3).r;
      float mid = (t1.y + t2.y - 1.0) / 0.3;
      // Weak drive leaves only the hearts of the veils; strong drive spreads them into sheets.
      float s = clamp((t1.x * 0.85 + t2.x * 0.55 - 0.25 + 0.45 * drive) * 1.6, 0.0, 1.1);
      float s2 = clamp((t3 * 0.85 + t2.x * 0.55 - 0.25 + 0.45 * drive) * 1.6, 0.0, 1.1);
      float tex = clamp(0.95 + 0.22 * mid, 0.4, 1.4) * smoothstep(0.0, 0.7, drive);
      float sheet = smoothstep(0.4, 1.2, drive) * clamp(0.14 + 0.1 * mid, 0.0, 0.35);
      float a1v = (s * tex + sheet) * 0.8, a2v = (s2 * tex + sheet) * 0.36;
      // Looking across a low layer at a grazing angle, the eye crosses more of it.
      float endOn = abs(dot(normalize(V.xz + 1e-4), uW.xy)); endOn *= endOn; endOn *= endOn;
      float g = mix(1.1, 0.9, smoothstep(0.08, 0.45, -V.y)) * (1.0 - 0.3 * endOn) * fade * smoothstep(0.0, 0.35, uK.x) * uTune.x;
      a1v = min(a1v * g, 0.56); a2v = min(a2v * g, 0.56);
      float a = 1.0 - (1.0 - a1v) * (1.0 - a2v);
      if (a < 0.004) discard;
      float lit = sunlit(vW);
      float up = a2v / max(a, 1e-3);
      a *= mix(0.55, 1.0, lit);
      float k = mix(0.9, 1.09, smoothstep(0.05, 0.8, mix(s, s2, up))) - 0.05 * (1.0 - smoothstep(10.0, 24.0, dist)) + 0.05 * clamp(mid, -2.0, 2.0) + 0.04 * up - 0.05 * endOn;
      vec3 c = sandCol() * k * shaded(lit);
      c = mix(c, fogCol, smoothstep(30.0, 90.0, dist) * 0.25);
      vec3 glow = sunCol * vS.y * a * (0.2 + 0.2 * up) * lit;
      gl_FragColor = vec4(c, a);
      ${OUT}
    }`;

  function carpet(THREE) {
    const M = 40, pos = new Float32Array((M + 1) * (M + 1) * 3), idx = [];
    for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) {
      const k = j * (M + 1) + i;
      pos[k * 3] = i - M / 2; pos[k * 3 + 2] = j - M / 2;
      if (i < M && j < M) idx.push(k, k + M + 1, k + 1, k + 1, k + M + 1, k + M + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  }

  // ---------- dust lifted off the strongest gusts ----------
  // Low arcs of air standing on the ground around the eye, one behind another. All of them cut
  // through one body of dust that drifts with the gusts, so a cloud has depth and no outline of its own.
  const ARCS = [74, 62, 52, 44, 37, 31, 26, 22], TALL = 6;
  const H2 = `vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }`;
  const ARC_VERT = `${HEAD} ${GROUND}
    varying vec3 vW; varying vec4 vU;
    void main(){
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      vec2 f = fwd.xz / max(length(fwd.xz), 1e-3);
      float ang = position.x * 1.25, r = position.z;
      vec2 d = vec2(f.x * cos(ang) - f.y * sin(ang), f.x * sin(ang) + f.y * cos(ang));
      vec2 p = cameraPosition.xz + d * r;
      vec4 G = groundAt(p);
      float drive = gustAt(windQ(p)) * feed(p, G);
      float A = smoothstep(0.35, 0.85, drive) * smoothstep(0.1, 0.6, uK.x) * uTune.w;
      A *= mix(0.7, 1.15, smoothstep(22.0, 32.0, r)) * (1.0 - 0.4 * smoothstep(50.0, 76.0, r));
      // Tanks stay readable: dust thins around them and along the line of sight to them.
      float open = 1.0;
      for (int i = 0; i < ${HULLS}; i++) {
        if (hullB[i].x <= 0.0) break;
        vec2 t = hullA[i].xy - cameraPosition.xz; float L = length(t);
        float along = dot(t, d), off = abs(t.x * d.y - t.y * d.x);
        float w = hullB[i].x * (0.4 + 0.6 * min(r / L, 1.0)) + r * 0.025;
        float hid = (1.0 - smoothstep(w, w * 1.5 + 2.0 + r * 0.08, off)) * (1.0 - smoothstep(L, L + 6.0, r)) * step(0.0, along);
        open = min(open, 1.0 - hid * 0.93);
      }
      float tall = A * mix(0.6, 1.0, open);
      A *= open;
      float h = position.y * ${TALL.toFixed(1)} - 0.4;
      // Each slice leans back, so that its foot meets the ground softly.
      vec2 pb = p + d * (h - 1.5) * 0.6;
      vW = vec3(pb.x, G.x + h, pb.y);
      vU = vec4(A, h, tall, r);
      gl_Position = uK.x > 0.0 ? projectionMatrix * viewMatrix * vec4(vW, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const ARC_FRAG = `${HEAD}
    varying vec3 vW; varying vec4 vU;
    vec3 nz(vec2 uv){ return (textureLod(flow, uv, 2.0).rgb - 0.5) / 0.18; }
    void main(){
      if (vU.x < 0.004) discard;
      vec2 q = windQ(vW.xz); float h = vU.y;
      float al = q.x - uW.z * 0.7;
      // How high the cloud stands here.
      float top = 1.5 + 2.6 * clamp(vU.z / max(uTune.w, 0.01), 0.0, 1.0) + 1.2 * clamp(nz(vec2(al / 50.0, q.y / 40.0) + 0.3).x, -1.5, 1.5);
      // Billows rolling forward as they go.
      float lean = al - h * 0.9;
      float u = lean + q.y * 0.8, v = q.y - lean * 0.6;
      vec3 A = nz(vec2(u / 40.0, h / 12.0 + v / 60.0 - uK.y * 0.012));
      vec3 B = nz(vec2((v - uW.z * 0.12) / 24.0 + 0.5, h / 8.0 - u / 40.0 - uK.y * 0.02));
      float n = A.x * 0.75 + B.x * 0.4 + A.z * 0.2;
      float e = 1.0 - max(h, 0.0) / max(top, 0.5);
      float dens = smoothstep(0.0, 0.9, e * 1.15 + n * 0.45 - 0.05) * smoothstep(-0.2, 1.5, h + n * 0.25) * smoothstep(-0.4, 0.3, h) * (1.0 - smoothstep(3.8, 5.5, h));
      float a = dens * vU.x * 0.7;
      if (a < 0.003) discard;
      vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
      // Lit from above, deeper toward the ground and inside the thick of it.
      float k = mix(0.82, 1.4, smoothstep(0.2, 3.0, h)) * exp(0.22 * clamp(A.y + 0.5 * B.y, -2.0, 2.0));
      vec3 c = sandCol() * k * uTune2.y;
      c = mix(c, fogCol, smoothstep(30.0, 90.0, dist) * 0.25);
      vec3 glow = sunCol * fore(V) * a * 0.6;
      gl_FragColor = vec4(c, min(a, 0.6));
      ${OUT}
    }`;

  function arcs(THREE) {
    const SEG = 64, pos = [], idx = [];
    for (const r of ARCS) {
      const o = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        const x = (i / SEG) * 2 - 1;
        pos.push(x, 0, r, x, 1, r);
        if (i < SEG) { const k = o + i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  }

  // ---------- grains ----------
  const GRIT_VERT = `${HEAD} ${GROUND} ${SHADE} ${H2}
    attribute vec4 seed; uniform float px; varying vec2 vUv; varying vec4 vA;
    void main(){
      vec2 r2 = h2(seed.xy * 91.7 + seed.w * 13.0), r3 = h2(seed.yz * 57.3 + 4.1);
      float size = r2.x * r2.x * r2.x;
      vec2 wind = uW.xy, across = vec2(-wind.y, wind.x);
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      float box = 30.0;
      vec2 mid = cameraPosition.xz + fwd.xz / max(length(fwd.xz), 0.3) * box * 0.36;
      // Grains run in loose swarms drawn out along the wind.
      vec2 sw = h2(floor(seed.xy * 8.0) + 0.5);
      float sp = (0.55 + 0.35 * h2(sw * 31.0).x) * (1.05 - 0.25 * size) + 0.04 * r3.x;
      vec2 off = wind * (seed.z - 0.5) * 7.0 + across * (r3.y - 0.5) * (0.8 + 1.6 * sw.x);
      if (seed.w > 0.8) off = (seed.zx - 0.5) * box;
      vec2 q = mod(sw * box + off + wind * uW.z * sp - mid, box) - box * 0.5;
      vec2 p2 = mid + q;
      vec4 G = groundAt(p2);
      float drive = gustAt(windQ(p2)) * feed(p2, G);
      float gate = fract(seed.w * 17.31);
      float A = (1.0 - smoothstep(box * 0.32, box * 0.5, length(q))) * smoothstep(gate * 0.8, gate * 0.8 + 0.3, drive * 1.1) * smoothstep(0.0, 0.3, uK.x);
      if (A <= 0.01) { vA = vec4(0.0); vUv = vec2(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      // Each grain hops: up steeply, down at a shallow angle.
      float hop = 0.8 + 2.6 * r3.x * r3.x + 0.6 * size;
      float u = fract((dot(p2, wind)) / (hop * 2.2) + r2.y * 7.0);
      float lift = (0.06 + 0.5 * pow(r3.y, 3.0) + (seed.w > 0.93 ? 1.2 * r2.y : 0.0)) * (1.0 - 0.5 * size);
      float y = lift * 4.0 * u * (1.0 - u) + 0.05;
      vec3 p = vec3(p2.x, G.x + y, p2.y);
      float vel = 12.0 * sp;
      vec3 v = vec3(wind.x, 0.0, wind.y) * vel + vec3(across.x, 0.0, across.y) * (fract(r2.y * 13.0) - 0.5) * 2.5;
      v.y = lift * 4.0 * (1.0 - 2.0 * u) / (hop * 2.2) * vel;
      float sight = smoothstep(1.8, 4.0, projectionMatrix[1][1]);
      float expo = (0.01 + 0.035 * r3.x * r3.x + 0.01 * size) * (1.0 - 0.5 * sight);
      float endOn = abs(dot(normalize(p.xz - cameraPosition.xz + 1e-4), wind));
      expo *= 1.0 - 0.6 * endOn * endOn;
      vec4 a = viewMatrix * vec4(p, 1.0), c = viewMatrix * vec4(p - v * expo, 1.0);
      vec4 b = mix(a, c, position.y + 0.5);
      vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
      ax = length(ax) > 1e-5 ? normalize(ax) : vec2(1.0, 0.0);
      float pix = max(-b.z, 0.05) * px / projectionMatrix[1][1];
      float real = 0.006 + 0.02 * size;
      float w = max(real, pix * (2.0 + 1.2 * size));
      b.xy += vec2(-ax.y, ax.x) * position.x * w + ax * position.y * w;
      float dist = length(p - cameraPosition);
      A *= smoothstep(1.5, 5.0, dist);
      A *= (0.45 + 0.75 * fract(r2.y * 7.0 + seed.w)) * (0.8 + 0.4 * size) * (1.0 - 0.35 * r3.x * r3.x) * (1.0 - 0.5 * sight) * uTune2.x;
      A *= smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.9, 1.0, u));
      if (A > 0.01) A *= clear(p2, 1.0);
      float tone = r2.y < 0.25 ? 0.6 + r2.y * 0.6 : 1.35 + 0.5 * r3.y;
      float lit = A > 0.01 ? sunlit(p) : 1.0;
      vA = vec4(A * mix(0.5, 1.0, lit), tone, fore((p - cameraPosition) / max(dist, 0.1)) * lit, lit);
      vUv = position.xy + 0.5;
      gl_Position = A > 0.01 && c.z < -0.1 && a.z < -0.1 ? projectionMatrix * b : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const GRIT_FRAG = `${HEAD} ${SHADE}
    varying vec2 vUv; varying vec4 vA;
    void main(){
      float x = abs(vUv.x - 0.5) * 2.0;
      float ac = 1.0 - x * x; ac *= ac;
      float al = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
      float a = clamp(vA.x * ac * al, 0.0, 0.9);
      vec3 glow = sunCol * vA.z * a;
      gl_FragColor = vec4(sandCol() * vA.y * shaded(vA.w), a);
      ${OUT}
    }`;

  function instances(THREE, n, R) {
    const geo = new THREE.InstancedBufferGeometry();
    const P = [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], I = [0, 1, 2, 2, 1, 3];
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setIndex(I);
    const s = new Float32Array(n * 4);
    for (let i = 0; i < s.length; i++) s[i] = R();
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(s, 4));
    geo.instanceCount = n;
    return geo;
  }

  function create(THREE, group, light) {
    const map = groundMap(THREE);
    const U = {
      sand: { value: null }, flow: { value: null }, ground: { value: map.tex },
      sunDir: light.sunDir, sunCol: light.sunCol, sunK: light.sunK,
      dust: { value: new THREE.Color() }, fogCol: { value: new THREE.Color() },
      uK: { value: new THREE.Vector4() }, uW: { value: new THREE.Vector4(1, 0, 0, 0) },
      uTune: { value: new THREE.Vector4(...TUNE) }, uTune2: { value: new THREE.Vector4(...TUNE2) }, px: { value: 2 / 900 },
      shN: { value: null }, shW: { value: null }, shNM: { value: new THREE.Matrix4() }, shWM: { value: new THREE.Matrix4() }, shOn: { value: new THREE.Vector2() },
      hullA: { value: Array.from({ length: HULLS }, () => new THREE.Vector4()) },
      hullB: { value: Array.from({ length: HULLS }, () => new THREE.Vector2()) },
    };
    const make = (name, geo, vs, fs, order) => {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }));
      m.name = name; m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      group.add(m);
      return m;
    };
    const R = rng(1407);
    const meshes = [
      make('gust-sand', carpet(THREE), CARPET_VERT, CARPET_FRAG, 1),
      make('gust-dust', arcs(THREE), ARC_VERT, ARC_FRAG, 1.1),
      make('gust-grit', instances(THREE, 1100, R), GRIT_VERT, GRIT_FRAG, 3),
    ];
    const buf = new THREE.Vector2();
    let warmed = false;
    let sunL = null, nearL = null;
    // The shadow maps are drawn before any of this, so their matrices hold for this frame.
    function shadows(renderer, scene) {
      const on = renderer.shadowMap && renderer.shadowMap.enabled && scene === group.parent;
      const n = on && nearL && nearL.visible && nearL.shadow.map, w = on && sunL && sunL.castShadow && sunL.shadow.map;
      U.shN.value = n ? n.texture : null; U.shW.value = w ? w.texture : null;
      if (n) U.shNM.value = nearL.shadow.matrix;
      if (w) U.shWM.value = sunL.shadow.matrix;
      U.shOn.value.set(n ? 1 : 0, w ? 1 : 0);
    }
    meshes[0].onBeforeRender = shadows;
    meshes[2].onBeforeRender = (renderer, scene) => {
      shadows(renderer, scene);
      const rt = renderer.getRenderTarget(); U.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900);
      if (!(D.FPPrelink && D.FPPrelink.walking)) warmed = true;
    };
    const show = (on) => { for (const m of meshes) m.visible = on; };

    const near = [];
    function hulls(cam) {
      near.length = 0;
      const kids = group.parent.children;
      for (let i = 0; i < kids.length; i++) {
        const o = kids[i], u = o.userData;
        if (o.isDirectionalLight) { if (o.name === 'nearShadow') nearL = o; else if (o.castShadow) sunL = o; continue; }
        if (!u || !u.nation || !u.half || !u.len) continue;
        const d = Math.hypot(o.position.x - cam.x, o.position.z - cam.z);
        if (d < 150) near.push(o);
      }
      if (near.length > HULLS) near.sort((a, b) => Math.hypot(a.position.x - cam.x, a.position.z - cam.z) - Math.hypot(b.position.x - cam.x, b.position.z - cam.z));
      for (let i = 0; i < HULLS; i++) {
        const o = near[i];
        if (!o) { U.hullB.value[i].x = 0; break; }
        const a = o.rotation.y;
        U.hullA.value[i].set(o.position.x, o.position.z, -Math.sin(a), -Math.cos(a));
        U.hullB.value[i].set(o.userData.len / 2, o.userData.half);
      }
    }

    let fadeIn = 1, late = false;
    const api = {
      U, meshes,
      off: false, // true hands gusts back to the shared look
      ready: () => !!(sandTex && D.FPHaboob && D.FPHaboob.textures()) && !api.off,
      /** Returns how much of the gust this layer has taken over: 0 when it stands aside. */
      update(s, cam, terrain, active, dt, dust) {
        if (active) load(THREE);
        const k = active ? level(s) : 0;
        const fog = group.parent && group.parent.fog;
        if (active && !sandTex && k > 0.2) late = true;
        if (k <= 0.002 || !fog || !terrain || !api.ready()) {
          api.hide();
          // Drawn once with nothing to show, so that the first gust compiles no shader.
          if (active && !warmed && !api.off) show(true);
          if (k <= 0.002) late = false;
          return 0;
        }
        if (late) { late = false; fadeIn = 0; }
        fadeIn = Math.min(1, fadeIn + (dt || 0) / 1.5);
        show(true);
        U.sand.value = sandTex; U.flow.value = D.FPHaboob.textures().flow;
        U.fogCol.value.copy(fog.color);
        if (dust) U.dust.value.copy(dust);
        U.uK.value.set(k * fadeIn, (s.clock || 0) % 3000, 0, 0);
        U.uW.value.set(s.dir.x, s.dir.y, s.travel.x * s.dir.x + s.travel.y * s.dir.y, 0);
        map.follow(terrain, cam.x, cam.z);
        hulls(cam);
        return fadeIn;
      },
      hide() { show(false); U.uK.value.x = 0; },
    };
    return api;
  }

  let on = false;
  try { on = new URLSearchParams(global.location.search).get('gust') === '1'; } catch (e) { on = false; }

  D.FPGust = { off: !on, create, level, supply, crest, REACH, ARCS };
})(typeof window !== 'undefined' ? window : globalThis);
