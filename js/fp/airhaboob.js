/* global Dune2 */
/**
 * Inside a sandstorm, seen from the ornithopter. It shares the dust masses and the wind-torn flow of
 * the tank view (haboob.js). Here the dust is a body with a height: thick and heavy low over the
 * desert, thinner and brighter as the craft climbs, with broad gusts and streamers of sand sweeping
 * over the ground below and grains that streak past with the speed of flight.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // Gain and contrast of the deep body, strength of the rolling banks, strength of the driven sand.
  const TUNE = [0.99, 0.29, 1.0, 0.7];
  // Cover gain, brightness and gustiness of the dust around the craft, contrast of its forms.
  const HAZE = [1.0, 0.98, 1.0, 1.0];
  // Dust per metre at the ground, the share left high up, and the height over which it thins.
  const SIGMA = 0.0082, ALOFT = 0.2, FALL = 58, DEEP = 2.5;
  // Shells of dust around the eye, farthest first. Each gathers the dust between its radius and the next.
  const SHELLS = [250, 130, 70, 32];
  const TURN = 0.37;

  const COMMON = `uniform sampler2D flow; uniform sampler2D body; uniform vec3 fogCol; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK;
    uniform vec4 uTune; uniform vec4 uH; uniform vec4 uK; uniform vec4 uW; uniform vec4 uFly; uniform vec2 uOff; uniform vec4 uFold;
    // uK: storm, clock, ground, phase (-1 arriving .. 1 leaving). uW: wind xz, drift along the wind, turn of the body.
    // uFly: dip of the ranges' foot, height of the eye, push of the shells past the craft, share of the driven sand.
    // uOff: the eye from the middle of the map.
    // uFold: how far each nearer shell has handed its dust to the one outside it, once the craft flies high over open air.
    vec3 dusty(float k){
      float t = clamp(0.5 + (k - 1.0) * 1.4, 0.0, 1.0);
      vec3 tint = mix(vec3(1.05, 0.9, 0.78), vec3(0.97, 1.03, 1.1), t);
      return fogCol * k * mix(vec3(1.0), tint, 0.5 + 0.5 * sunK);
    }
    float glare(vec3 d){ float s = max(dot(d, sunDir), 0.0); return (pow(s, 5.0) * 0.16 + pow(s, 24.0) * 0.42 + pow(s, 140.0) * 0.7) * sunK; }
    vec2 windward(vec2 p){ return vec2(dot(p, uW.xy), dot(p, vec2(-uW.y, uW.x))); }
    vec3 tap(vec2 q, float lod){ return (textureLod(flow, q, lod).rgb - 0.5) / 0.17; }
    // Mean share of the dust along a stretch of ray between heights h0 and h1.
    float thick(float h0, float h1){
      h0 = max(h0, 0.0); h1 = max(h1, 0.0);
      float dh = h1 - h0, e0 = exp(-h0 / ${FALL}.0), e1 = exp(-h1 / ${FALL}.0);
      float m = abs(dh) > 0.5 ? ${FALL}.0 * (e0 - e1) / dh : e0;
      return ${ALOFT} + ${(1 - ALOFT).toFixed(3)} * m;
    }
    // Dust gathered between r0 and r1 along the ray.
    float gather(vec3 d, float r0, float r1){
      return r1 > r0 ? ${SIGMA} * uH.x * (r1 - r0) * thick(uFly.y + d.y * r0, uFly.y + d.y * r1) : 0.0;
    }
    // Dust handed outward by the folded shells.
    float folded(vec3 d, float reach, float upTo){
      float o = uFly.z, t = 0.0;
      if (uFold.z > 0.0) t += uFold.z * gather(d, ${SHELLS[3]}.0 + o, min(${SHELLS[2]}.0 + o, reach));
      if (upTo < 1.5 && uFold.y > 0.0) t += uFold.y * gather(d, ${SHELLS[2]}.0 + o, min(${SHELLS[1]}.0 + o, reach));
      if (upTo < 0.5 && uFold.x > 0.0) t += uFold.x * gather(d, ${SHELLS[1]}.0 + o, min(${SHELLS[0]}.0 + o, reach));
      return t;
    }
    // The storm closes in from upwind and leaves downwind.
    float arrive(vec3 d){ float st = uK.x; float lead = dot(d.xz, uW.xy) * uK.w;
      return clamp(st * 1.15 * (1.0 + 0.6 * lead * (1.0 - st)), 0.0, 1.0) * smoothstep(0.01, 0.08, st); }
    // Bearing and height in the photographed masses, which stand R metres off and shift as the craft flies past.
    // They reach below the horizon, so that the dust over the far desert carries on from the dust in the sky.
    vec2 pano(vec3 d, float R, float lift){
      vec2 q = d.xz * R + uOff * 0.6;
      float az = atan(q.y, q.x) / 6.2831853 + 0.5;
      float e = asin(clamp(d.y - uFly.x * 0.7, -1.0, 1.0)) / 1.5707963 + lift;
      float v = 0.2 + e * 1.25 + 0.5 * max(-e, 0.0);
      v = v < 0.05 ? 0.05 + (0.05 - v) * 0.8 : v;
      return vec2(az, min(v, 0.99));
    }
    // Dust at a point of the world, read from the side or from above as the ray runs. x mass, y light, z streamers.
    vec3 gust(vec3 p, vec3 d, float size, float speed, float seed, float lod){
      vec2 w = windward(p.xz), dw = windward(d.xz);
      float h = p.y - uK.z;
      vec3 c = vec3((w.x - uW.z * speed) / size, h / size, w.y / size) + seed;
      float up = smoothstep(0.16, 0.5, abs(d.y));
      vec3 o = vec3(0.0); float n2 = 0.0;
      if (up < 0.99) {
        float side = smoothstep(0.35, 0.65, abs(dw.y) / max(abs(dw.x) + abs(dw.y), 1e-3));
        float wa = (1.0 - up) * side, wb = (1.0 - up) * (1.0 - side);
        if (wa > 0.01) { o += wa * tap(vec2(c.x, c.y * 1.15 + c.z * 0.3), lod); n2 += wa * wa; }
        if (wb > 0.01) { o += wb * tap(vec2(c.z * 0.8 + 0.37, c.y * 1.15 + c.x * 0.3 + 0.21), lod); n2 += wb * wb; }
      }
      if (up > 0.01) { o += up * tap(vec2(c.x + 0.61, c.z * 1.1 + 0.43), lod); n2 += up * up; }
      return o / sqrt(max(n2, 1e-3));
    }`;

  // The shell is tested for depth a little nearer than where its dust begins, so that rises in the ground cut no edge.
  const VERT = `attribute vec3 shell; uniform vec4 uFly; uniform vec3 sunDir; uniform float sunK;
    varying vec3 vD; varying vec3 vS; varying float vGl;
    void main(){ vD = position; vS = vec3(shell.xy + uFly.z, shell.z);
      float s = max(dot(position, sunDir), 0.0); vGl = (pow(s, 5.0) * 0.16 + pow(s, 24.0) * 0.42) * sunK * 0.45;
      gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * max(vS.x * 0.85, min(vS.x, 27.0 + uFly.z)), 1.0); }`;

  // ---------- the deep body: masses on the horizon and a sea of dust over the desert ----------
  const BODY_FRAG = `${COMMON}
    varying vec3 vD; varying vec3 vS; varying float vGl;
    void main(){
      vec3 d = normalize(vD);
      float hEye = uFly.y;
      float reach = d.y < -1e-3 ? hEye / -d.y : 1e5;
      float L = max(reach - vS.x, 0.0);
      float inner = uFold.x > 0.0 ? uFold.x * folded(d, reach, 0.0) : 0.0;
      if (L < 0.5 && inner <= 0.0) discard;
      float g = glare(d);
      float st = uK.x;
      float lead = dot(d.xz, uW.xy) * uK.w;
      float climb = smoothstep(20.0, 240.0, hEye);
      float con = uTune.y;
      float gn = uTune.x;
      float hz = d.y - uFly.x;
      float down = 1.0 - smoothstep(-0.5, -0.16, hz);

      vec2 dir2 = normalize(d.xz + 1e-4);
      vec2 w1 = windward(cameraPosition.xz + dir2 * 600.0), w3 = windward(cameraPosition.xz + dir2 * 340.0);
      vec3 F1 = tap(vec2((w1.x - uW.z * 0.6) / 900.0, w1.y / 1100.0) + 0.3, 4.5);
      vec3 F2 = tap(vec2((w3.x - uW.z * 0.8) / 520.0, w3.y / 700.0) + 0.71, 4.5);

      // The sea of dust under the eye: rolling masses low over the desert and looser dust riding above them.
      vec3 G1 = vec3(0.0), G2 = vec3(0.0);
      if (down > 0.0) {
        float sl = max(-d.y, 0.06);
        float t1 = min(max(hEye - 20.0, 25.0) / sl, 1600.0), t2 = min(max(hEye * 0.55, 20.0) / sl, 1000.0);
        vec2 a1 = windward(cameraPosition.xz + d.xz * t1), a2 = windward(cameraPosition.xz + d.xz * t2);
        G1 = tap(vec2((a1.x - uW.z * 0.6) / 1000.0, a1.y / 1100.0) + 0.13, 1.5 + clamp(log2(t1 / 350.0), 0.0, 3.0));
        G2 = tap(vec2((a2.x - uW.z * 0.9) / 500.0, a2.y / 520.0) + 0.57, 2.0 + clamp(log2(t2 / 300.0), 0.0, 3.0));
      }

      vec3 c = vec3(0.0); float broad = 0.0, a2 = 0.0;
      if (down < 1.0) {
        vec2 uv = pano(d, 2600.0, 0.06 * climb);
        float high = smoothstep(0.2, 0.6, d.y);
        vec3 B = (textureLod(body, uv + vec2(uW.w, 0.0) + F1.xz * vec2(0.0012, 0.004), 0.8 + 1.5 * high + 1.5 * down).rgb - 0.5) / 0.19;
        B.x = mix(B.x, B.y, 0.25 + 0.25 * high);
        broad = B.y;
        float rise = mix(0.95, 1.08, smoothstep(-0.2, 0.4, hz)) * (1.0 + 0.03 * climb);
        float k = exp(con * mix(1.0, 0.75, high) * clamp(B.x, -2.6, 2.6)) * rise * gn;
        c = dusty(k) + sunCol * g * clamp(0.85 + 0.25 * B.y + 0.1 * (B.x - B.y), 0.45, 1.4);

        // Banks of dust roll across it. Their tops stand at a height in the world and sink as the craft climbs.
        float elr = asin(clamp(hz, -1.0, 1.0)) / 1.5707963;
        float top = atan(190.0 + 70.0 * clamp(F1.x, -1.8, 1.8) - hEye, 800.0) / 1.5707963 + 0.03;
        vec2 uv2 = pano(d, 1300.0, 0.1 * climb) + vec2(0.5 + uW.w + uK.y * 0.001, 0.0) + F2.xz * vec2(0.0015, 0.005);
        float L2 = (textureLod(body, uv2, 1.6 + 1.5 * down).b - 0.5) / 0.19;
        float e = (top - elr) / 0.12 + 0.35 * L2 + 0.25 * F2.x;
        a2 = smoothstep(-0.5, 1.0, e) * 0.75 * min(uTune.z, 1.2);
        float k2 = exp(con * 1.05 * clamp(L2, -2.6, 2.6)) * mix(1.1, 0.92, smoothstep(-0.1, 2.2, e)) * gn;
        c = mix(c, dusty(k2) + sunCol * g * clamp(0.65 + 0.15 * L2, 0.4, 1.0), a2);

        float top3 = atan(90.0 + 35.0 * clamp(F2.x, -1.8, 1.8) - hEye, 450.0) / 1.5707963 + 0.01;
        vec2 uv3 = pano(d, 900.0, 0.15 + 0.1 * climb);
        uv3 = vec2(0.23 - uv3.x + uK.y * 0.002, uv3.y) + F2.zx * vec2(0.003, 0.006);
        float L3 = (textureLod(body, uv3, 2.2 + 1.5 * down).b - 0.5) / 0.19;
        float e3 = (top3 - elr) / 0.08 + 0.4 * L3 + 0.3 * F2.x;
        float a3 = smoothstep(-0.6, 1.1, e3) * 0.5 * min(uTune.z, 1.2);
        float k3 = exp(con * 0.9 * clamp(L3, -2.6, 2.6)) * mix(1.1, 0.92, smoothstep(0.0, 1.8, e3)) * gn;
        c = mix(c, dusty(k3) + sunCol * g * 0.55, a3);
      }
      if (down < 1.0) {
        // Loose dust streaming past in front keeps the masses soft and dusty.
        vec3 Gv = tap(vec2(atan(d.z, d.x) / 6.2831853 * 3.0 + uK.y * 0.004, hz * 0.9 + 0.2), 2.2);
        c = mix(c, dusty((1.02 + 0.12 * clamp(Gv.y, -2.0, 2.0)) * gn) + sunCol * g * 0.6, (0.12 + 0.3 * smoothstep(-0.8, 1.6, Gv.x * 0.6 + Gv.z * 0.6)) * uTune.z);
      }
      if (down > 0.0) {
        // Seen from above, the crests of the rolling dust catch the light and the troughs lie deeper.
        float k1 = exp(con * 1.0 * clamp(G1.y * 0.85 + G1.x * 0.4, -2.3, 2.3)) * 0.98 * gn;
        vec3 sea = dusty(k1);
        float loose = smoothstep(-0.5, 1.8, G2.x * 0.8 + G2.z * 0.45) * 0.55 * uTune.z;
        sea = mix(sea, dusty(exp(con * 0.6 * clamp(G2.y, -2.0, 2.0)) * 1.1 * gn), loose);
        c = mix(c, sea + sunCol * g * 0.5, down);
      }

      float mass = mix(1.0, 0.25 + 1.4 * smoothstep(-1.2, 1.2, mix(F2.x, G1.x * 0.85 + G2.x * 0.5, down)), uH.z);
      float tau = ${DEEP.toFixed(2)} * gather(d, vS.x, min(reach, vS.x + 3000.0)) + inner;
      float a = min(0.985, 1.0 - exp(-tau * mass));
      a = max(a, 0.985 * smoothstep(650.0, 1500.0, reach));
      if (st < 0.999) {
        float q = uK.w < 0.0 ? 1.0 - (1.0 - st) * (1.0 - st) : st;
        float order = clamp(0.55 - lead * 0.45 - 0.2 * a2 + 0.1 * broad - 0.08 * F1.x, 0.0, 1.0);
        float edge = smoothstep(0.0, 1.0, clamp(q * 2.0 - order, 0.0, 1.0));
        a *= mix(q, edge, 0.6) * smoothstep(0.01, 0.06, st);
      }
      gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // ---------- the dust the craft flies through ----------
  const HAZE_FRAG = `${COMMON}
    varying vec3 vD; varying vec3 vS; varying float vGl;
    void main(){
      vec3 d = normalize(vD);
      float hEye = uFly.y;
      float reach = d.y < -1e-3 ? hEye / -d.y : 1e5;
      float r0 = vS.x, r1 = min(vS.y, reach);
      if (r1 - r0 < 0.3) discard;
      float mine = vS.z < 0.5 ? uFold.x : vS.z < 1.5 ? uFold.y : uFold.z;
      float tau = gather(d, r0, r1);
      if (vS.z < 1.5) tau += folded(d, reach, vS.z + 1.0);
      // Overhead the deep body shows through.
      float lid = (1.0 - 0.25 * smoothstep(-0.25, -0.02, d.y - uFly.x)) * (1.0 - smoothstep(0.0, 0.2, d.y - uFly.x));
      if (lid <= 0.0) discard;
      // One field shared by every shell, so that a gust holds together through them.
      float rs = mix(mix(r0, vS.y, 0.5), clamp(reach, 40.0, 360.0), 0.5);
      vec3 p = cameraPosition + d * rs;
      float h = max(p.y - uK.z, 0.0);
      float lod = clamp(log2(rs / 50.0), 0.0, 3.0) + 1.8;
      vec3 G = gust(p, d, 260.0, 0.8, 0.41, lod);
      // The same broad forms as the body behind, so that they hold through every shell.
      float down = 1.0 - smoothstep(-0.5, -0.16, d.y - uFly.x);
      float P = 0.0;
      if (down < 1.0) {
        vec2 uv = pano(d, 1300.0, 0.1 * smoothstep(20.0, 240.0, hEye)) + vec2(0.5 + uW.w + uK.y * 0.001, 0.0);
        P = (textureLod(body, uv, 2.5).b - 0.5) / 0.18 * (1.0 - down);
      }
      float gustK = smoothstep(-1.2, 1.2, G.x * 0.8 + G.z * 0.35 - P * 0.4);
      float mass = mix(1.0, 0.3 + 1.5 * gustK, uH.z);
      float a = (1.0 - exp(-tau * mass)) * lid;
      float form = clamp(G.y * 0.65 + P * 1.0 + (gustK - 0.5) * 0.5, -2.4, 2.4);
      float k = uH.y * exp(0.25 * uH.w * form) * mix(0.93, 1.06, smoothstep(0.0, 160.0, h));
      // Sand racing over the ground in long streamers, where this stretch of the ray meets it.
      if (reach < vS.y) {
        vec2 q = windward(cameraPosition.xz + d.xz * reach);
        float sw = smoothstep(-1.0, 1.3, G.x);
        vec3 F = (textureLod(flow, vec2((q.x - uW.z * 1.1) / 160.0, q.y / 150.0), clamp(log2(reach * reach / (hEye * 10.0)), 1.5, 7.0)).rgb - 0.5) / 0.18;
        float s = clamp(0.35 + 0.15 * F.z + 0.2 * F.x, 0.0, 1.0) * (0.3 + 1.0 * sw) * 0.5 * uTune.w * uFly.w;
        s *= smoothstep(${SHELLS[3]}.0, ${SHELLS[3] + 25}.0, reach - uFly.z) * (1.0 - smoothstep(140.0, 250.0, reach - uFly.z));
        s = min(s, 0.8);
        float a2 = a + s * (1.0 - a);
        k = mix(k, uH.y * (1.0 + 0.28 * sw + 0.07 * F.z), s * (1.0 - a) / max(a2, 1e-3));
        a = a2;
      }
      a *= arrive(d) * (1.0 - mine);
      if (a < 0.003) discard;
      gl_FragColor = vec4(dusty(k) + sunCol * vGl, min(a, 0.95));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function shellGeometry(THREE, list, from = 0) {
    const sph = new THREE.SphereGeometry(1, 32, from ? 12 : 16, 0, Math.PI * 2, from, Math.PI - from);
    const P = sph.attributes.position.array, I = sph.index.array, n = P.length / 3, S = list.length;
    const pos = new Float32Array(P.length * S), sh = new Float32Array(P.length * S), idx = [];
    list.forEach((v, s) => {
      pos.set(P, s * P.length);
      for (let i = 0; i < n; i++) sh.set(v, (s * n + i) * 3);
      for (let i = 0; i < I.length; i++) idx.push(I[i] + s * n);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('shell', new THREE.BufferAttribute(sh, 3));
    g.setIndex(idx);
    return g;
  }

  // ---------- grains ----------
  // uV: velocity of the eye (xyz) and share of the grains aloft (w).
  const GRIT_VERT = `attribute vec4 seed; uniform vec4 uK; uniform vec4 uW; uniform vec4 uV; uniform vec4 uFly; uniform float px; uniform vec3 sunDir; uniform float sunK;
    varying vec2 vUv; varying vec3 vA;
    vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
    void main(){
      float L = floor(seed.w), r = fract(seed.w);
      vec2 r2 = h2(seed.xy * 91.7 + r * 13.0), r3 = h2(seed.yz * 57.3 + 4.1);
      float size = r2.x * r2.x * r2.x;
      vec3 box = L < 0.5 ? vec3(24.0, 18.0, 24.0) : vec3(60.0, 40.0, 60.0);
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      vec3 mid = cameraPosition + fwd * box.x * 0.32;
      vec2 wind = uW.xy, across = vec2(-wind.y, wind.x);
      float sp = (1.25 - 0.5 * size) * (0.85 + 0.3 * r3.x);
      float ph = uK.y * (1.5 + 2.5 * r3.y) + r * 40.0;
      // Grains travel in loose swarms.
      vec2 sw = h2(floor(seed.xy * 8.0) + L * 7.0 + 0.5);
      vec3 q3 = vec3(fract(sw.x + (seed.x - 0.5) * 0.25), fract(sw.y * 3.7 + (seed.y - 0.5) * 0.3), fract(sw.y + (seed.z - 0.5) * 0.25));
      if (r3.y > 0.65) q3 = seed.xyz;
      vec3 p0 = q3 * box;
      p0.xz += wind * uW.z * sp;
      p0.y += sin(ph) * 0.4;
      vec3 q = mod(p0 - mid, box) - box * 0.5;
      vec3 p = mid + q;
      float along = dot(p.xz, wind) - uW.z * 0.8, acr = dot(p.xz, across);
      float wave = 0.5 + 0.5 * sin(along * 0.11 + 1.8 * sin(acr * 0.07 + p.y * 0.05));
      wave = smoothstep(0.15, 0.95, wave * 0.75 + 0.25 * (0.5 + 0.5 * sin(along * 0.31 + acr * 0.19)));
      // Each grain tumbles on its own course and streaks past with the speed of the craft.
      vec3 v = vec3(wind.x, 0.0, wind.y) * 24.0 * sp + vec3(across.x, 0.0, across.y) * ((r3.y - 0.5) * 8.0 + sin(ph * 0.7) * 2.0) + vec3(0.0, cos(ph) * 3.0 + (r2.y - 0.5) * 5.0, 0.0);
      v -= uV.xyz;
      float sight = smoothstep(1.8, 4.0, projectionMatrix[1][1]);
      float expo = (0.003 + 0.009 * r3.x * r3.x + 0.004 * size) * (1.0 - 0.6 * sight);
      vec3 tail = p - v * expo;
      vec4 a = viewMatrix * vec4(p, 1.0), c = viewMatrix * vec4(tail, 1.0);
      vec4 b = mix(a, c, position.y + 0.5);
      vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
      ax = length(ax) > 1e-5 ? normalize(ax) : vec2(1.0, 0.0);
      float dd = max(-b.z, 0.05);
      float pix = dd * px / projectionMatrix[1][1];
      float real = 0.012 + 0.03 * size;
      float w = max(real, pix * (L < 0.5 ? 3.2 : 2.6));
      b.xy += vec2(-ax.y, ax.x) * position.x * w + ax * position.y * w;
      vec3 e = 0.5 - abs(q / box);
      float dist = length(p - cameraPosition);
      float A = smoothstep(0.0, 0.15, min(min(e.x, e.y), e.z)) * smoothstep(r - 0.1, r, uK.x * uV.w * 1.1);
      A *= smoothstep(0.0, 1.5, p.y - uK.z);
      A *= (0.45 + 0.8 * fract(r2.y * 7.0 + r)) * (1.0 - 0.45 * r3.x * r3.x) * (0.3 + 1.0 * wave);
      A *= clamp(real / w * 4.0, 0.65, 1.0);
      if (L < 0.5) A *= 0.75 * smoothstep(2.0, 6.0, dist);
      else A *= 0.8 * smoothstep(8.0, 16.0, dist);
      A *= (1.0 - 0.5 * sight);
      float s = pow(max(dot((p - cameraPosition) / max(dist, 0.1), sunDir), 0.0), 8.0) * sunK;
      float tone = r2.y < 0.4 ? 0.55 + r2.y * 0.6 : 1.25 + 0.55 * r3.y;
      vA = vec3(A, tone, s);
      vUv = position.xy + 0.5;
      gl_Position = A > 0.004 && c.z < -0.5 && a.z < -0.5 ? projectionMatrix * b : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const GRIT_FRAG = `uniform vec3 fogCol; uniform vec3 sunCol; varying vec2 vUv; varying vec3 vA;
    void main(){
      float x = abs(vUv.x - 0.5) * 2.0;
      float ac = 1.0 - x * x; ac *= ac;
      float al = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
      gl_FragColor = vec4(fogCol * vA.y + sunCol * vA.z * 0.8, clamp(vA.x * ac * al, 0.0, 1.0));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function rng(s) { return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  /** Mean share of the dust along a stretch of ray between heights h0 and h1 over the ground. */
  function thick(h0, h1) {
    h0 = Math.max(h0, 0); h1 = Math.max(h1, 0);
    const dh = h1 - h0, e0 = Math.exp(-h0 / FALL), e1 = Math.exp(-h1 / FALL);
    return ALOFT + (1 - ALOFT) * (Math.abs(dh) > 0.5 ? (FALL * (e0 - e1)) / dh : e0);
  }
  /** Mean cover of something `dist` metres away and `h1` up, seen from `h0` metres over the ground. */
  function coverAt(dist, h0, h1 = h0) {
    const r0 = SHELLS[SHELLS.length - 1];
    if (dist <= r0) return 0;
    const at = (r) => h0 + ((h1 - h0) * r) / dist;
    const near = Math.min(dist, SHELLS[0]);
    let tau = SIGMA * (near - r0) * thick(at(r0), at(near));
    if (dist > SHELLS[0]) tau += DEEP * SIGMA * (dist - SHELLS[0]) * thick(at(SHELLS[0]), h1);
    return Math.min(0.985, 1 - Math.exp(-tau));
  }
  /**
   * How far each nearer shell, outermost first, has handed its dust outward. High over open air
   * nothing stands inside those shells, so one shell further out can carry their dust.
   */
  function fold(h) {
    const f = [0, 0, 0];
    for (let i = 2; i >= 0; i--) f[i] = smooth(SHELLS[i] + 10, SHELLS[i] + 60, h) * (i < 2 ? f[i + 1] : 1);
    return f;
  }
  /** How much of the old blowing dust this layer has taken over. */
  const share = (st) => smooth(0.02, 0.25, st || 0);
  /** Share of the grains still flying at this height. */
  const grains = (h) => 1 - 0.65 * smooth(30, 220, h);

  function create(THREE, group, light) {
    const H = D.FPHaboob;
    if (!H || !H.textures) return null;
    const U = {
      body: { value: null }, flow: { value: null }, fogCol: { value: new THREE.Color() },
      sunDir: light.sunDir, sunCol: light.sunCol, sunK: light.sunK,
      uK: { value: new THREE.Vector4() }, uW: { value: new THREE.Vector4(1, 0, 0, 0) },
      uFly: { value: new THREE.Vector4() }, uV: { value: new THREE.Vector4() }, uOff: { value: new THREE.Vector2() }, uFold: { value: new THREE.Vector4() },
      uTune: { value: new THREE.Vector4(...TUNE) }, uH: { value: new THREE.Vector4(...HAZE) }, px: { value: 2 / 900 },
    };
    const make = (name, geo, vs, fs, order, side) => {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, side, forceSinglePass: true }));
      m.name = name; m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      group.add(m);
      return m;
    };
    const veil = make('air-haboob-veil', shellGeometry(THREE, [[SHELLS[0], 4000, 0]]), VERT, BODY_FRAG, 1.5, THREE.BackSide);
    const haze = make('air-haboob-haze', shellGeometry(THREE, SHELLS.slice(1).map((r, i) => [r, SHELLS[i], i]), 1.2), VERT, HAZE_FRAG, 1.6, THREE.BackSide);

    const base = new THREE.PlaneGeometry(1, 1), gg = new THREE.InstancedBufferGeometry();
    gg.index = base.index; gg.setAttribute('position', base.attributes.position);
    const R = rng(1723), G0 = 500, G1 = 1300, gs = new Float32Array((G0 + G1) * 4);
    for (let i = 0; i < G0 + G1; i++) gs.set([R(), R(), R(), (i < G1 ? 1 : 0) + R() * 0.999], i * 4);
    gg.setAttribute('seed', new THREE.InstancedBufferAttribute(gs, 4));
    gg.instanceCount = G0 + G1;
    const grit = make('air-haboob-grit', gg, GRIT_VERT, GRIT_FRAG, 3, THREE.DoubleSide);
    const buf = new THREE.Vector2();
    grit.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); U.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900); };

    // The level of the desert around the craft, which does not jump at every rock and rim.
    const level = (terrain, x, z) => {
      let s = terrain.heightAt(x, z);
      for (let i = 0; i < 6; i++) { const a = i * 1.0472; s += terrain.heightAt(x + Math.cos(a) * 60, z + Math.sin(a) * 60); }
      return s / 7;
    };

    let S = null, fadeIn = 1, late = false, ground = 0, last = null;
    const vel = new THREE.Vector3(), prev = new THREE.Vector3();
    const api = {
      U, veil, haze, grit,
      level: 0,
      off: false, // true hands the storm back to the shared look
      ready: () => !!H.textures() && !api.off,
      /** Returns how much of the blowing dust this layer has taken over, or -1 when it stands aside. */
      update(s, cam, terrain, active, dt) {
        const st = s.storm || 0;
        if (!active) { if (api.level || last) api.hide(); return -1; }
        const tex = H.textures(THREE);
        if (!tex && st > 0.2) late = true;
        const fog = group.parent && group.parent.fog;
        if (!tex || api.off || st <= 0.01 || !fog) { api.hide(); return -1; }
        if (late) { late = false; fadeIn = 0; }
        dt = dt || 0;
        fadeIn = Math.min(1, fadeIn + dt / 1.5);
        veil.visible = haze.visible = grit.visible = true;
        U.body.value = tex.body; U.flow.value = tex.flow;
        U.fogCol.value.copy(fog.color);

        const g = level(terrain, cam.x, cam.z);
        const moved = last ? Math.hypot(cam.x - prev.x, cam.y - prev.y, cam.z - prev.z) : 0;
        if (!last || moved > 40) { ground = g; vel.set(0, 0, 0); last = true; }
        else if (dt > 0) {
          ground += (g - ground) * (1 - Math.exp(-dt * 1.5));
          const e = 1 - Math.exp(-dt * 8);
          vel.x += ((cam.x - prev.x) / dt - vel.x) * e; vel.y += ((cam.y - prev.y) / dt - vel.y) * e; vel.z += ((cam.z - prev.z) / dt - vel.z) * e;
        }
        prev.set(cam.x, cam.y, cam.z);
        const hEye = Math.max(cam.y - ground, 2);
        // With the chase camera drawn far back, the dust begins beyond the craft.
        if (!S && D.FP && D.FP.debug) S = D.FP.debug().state;
        const arm = S && S.flight && !S.cockpit && !S.zoomOn && !S.zoomHeld ? S.rayFrom || 0 : 0;
        const push = Math.max(0, arm - 24);

        const clock = s.clock || 0, drift = s.travel.x * s.dir.x + s.travel.y * s.dir.y;
        api.level = fadeIn;
        U.uK.value.set(st * fadeIn, clock % 3000, ground, H.phase(s));
        U.uW.value.set(s.dir.x, s.dir.y, drift, (TURN + clock * 0.0012) % 1);
        const k = share(st) * fadeIn;
        U.uFly.value.set(D.AirLand && D.AirLand.dip ? D.AirLand.dip(cam.y) : 0, hEye, push, k);
        const W = D.Flyover && D.Flyover.debug ? D.Flyover.debug().world : null;
        U.uOff.value.set(cam.x - (W && W.map ? W.map.width * 5 : 480), cam.z - (W && W.map ? W.map.height * 5 : 480));
        const f = fold(hEye - push);
        U.uFold.value.set(f[0], f[1], f[2], 0);
        const live = f.filter((v) => v < 1).length, per = haze.geometry.index.count / 3;
        haze.geometry.setDrawRange(0, per * live);
        haze.visible = live > 0;
        U.uV.value.set(vel.x, vel.y, vel.z, grains(hEye));
        return k;
      },
      hide() { api.level = 0; last = null; veil.visible = haze.visible = grit.visible = false; },
    };
    return api;
  }

  D.FPAirHaboob = { create, thick, coverAt, fold, share, grains, SHELLS };
})(typeof window !== 'undefined' ? window : globalThis);
