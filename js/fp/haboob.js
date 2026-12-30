/* global Dune2 */
/**
 * Inside a sandstorm, seen from a tank: a deep body of dust with photographed masses, banks of
 * gusting dust rolling past in front of it, sand racing over the ground and grains
 * of every size. Other views keep the look in weather.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const tex = { body: null, flow: null };
  let asked = false;
  function load(THREE) {
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    for (const k of ['body', 'flow']) {
      new THREE.TextureLoader().loadAsync(new URL(`assets/fp/haboob_${k}.jpg`, document.baseURI).href).then((t) => {
        t.colorSpace = THREE.NoColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        if (k === 'flow') { t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        tex[k] = t;
      }, () => {}); // Without its textures the shared look stays.
    }
  }

  // Gain and contrast of the body, strength of the gust banks, strength of the driven sand.
  const TUNE = [0.99, 0.27, 1.0, 1.0];
  // Cover, brightness and gustiness of the dust around the tank.
  const HAZE = [1.0, 0.9, 1.0, 0];
  const TURN = 0.37;

  const COMMON = `uniform sampler2D flow; uniform vec3 fogCol; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK; uniform vec4 uTune;
    // Light that has crossed thick dust comes out deeper and warmer; thin dust is paler.
    vec3 dusty(float k){
      float t = clamp(0.5 + (k - 1.0) * 1.4, 0.0, 1.0);
      vec3 tint = mix(vec3(1.04, 0.9, 0.78), vec3(0.97, 1.03, 1.1), t);
      return fogCol * k * mix(vec3(1.0), tint, 0.45 + 0.55 * sunK);
    }
    float glare(vec3 d){ float s = max(dot(d, sunDir), 0.0); return (pow(s, 5.0) * 0.16 + pow(s, 24.0) * 0.42 + pow(s, 140.0) * 0.7) * sunK; }`;

  // ---------- the body of the storm and the banks rolling through it ----------
  const VEIL_VERT = `varying vec3 vD;
    void main(){ vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 150.0, 1.0); }`;
  // uK: storm, clock, ground, phase (-1 arriving .. 1 leaving). uW: wind xz, drift along the wind, turn of the body.
  const VEIL_FRAG = `${COMMON}
    uniform sampler2D body; uniform vec4 uK; uniform vec4 uW;
    varying vec3 vD;
    vec2 wind, across; vec3 wt;
    // Dust at a point of the world, carried along by the wind. x mass, y light, z streamers.
    vec3 gust(vec3 p, float size, float speed, float seed){
      vec3 c = vec3((dot(p.xz, wind) - uW.z * speed) / size, p.y / size - uK.y * 0.004, dot(p.xz, across) / size) + seed;
      vec3 o = vec3(0.0);
      if (wt.x > 0.0) o += wt.x * texture2D(flow, vec2(c.x, c.y * 1.2)).rgb;
      if (wt.y > 0.0) o += wt.y * texture2D(flow, vec2(c.z * 0.7 + 0.37, c.y * 1.2 + 0.21)).rgb;
      if (wt.z > 0.0) o += wt.z * texture2D(flow, vec2(c.x + 0.61, c.z * 1.2 + 0.43)).rgb;
      return (o - 0.5) / (0.18 * sqrt(dot(wt, wt)));
    }
    // How high a bank of dust stands over a point of the ground.
    float crestAt(vec2 p, float size, float speed, float seed){
      vec2 c = vec2((dot(p, wind) - uW.z * speed) / size, dot(p, across) / (size * 1.8)) + seed;
      return clamp((textureLod(flow, c, 5.0).r - 0.5) / 0.16, -1.8, 1.8);
    }
    void main(){
      vec3 d = normalize(vD);
      float hEye = max(cameraPosition.y - uK.z, 0.5);
      float reach = d.y < -1e-3 ? hEye / -d.y : 1e5;
      float cover = smoothstep(150.0, 260.0, reach);
      if (cover < 0.003) discard;
      wind = uW.xy; across = vec2(-wind.y, wind.x);
      wt = vec3(abs(dot(d.xz, across)), abs(dot(d.xz, wind)), abs(d.y));
      wt *= wt; wt *= wt; wt /= wt.x + wt.y + wt.z;
      float g = glare(d);
      float y = max(d.y, 0.0);
      float st = uK.x;
      // The storm closes in from upwind and leaves downwind.
      float lead = dot(d.xz, wind) * uK.w;

      float el = asin(min(y, 1.0)) / 1.5707963;
      float az = atan(d.z, d.x) / 6.2831853 + 0.5;
      vec3 F1 = gust(cameraPosition + d * 400.0, 600.0, 0.5, 0.0);
      vec3 F2 = gust(cameraPosition + d * 170.0, 260.0, 0.7, 0.47);
      vec2 churn = F1.xz * vec2(0.0012, 0.004);

      // The deep body of the storm.
      vec2 uv = vec2(az + uW.w, clamp(el, 0.003, 0.997)) + churn;
      // Airborne dust blurs fine detail, most of all overhead.
      float high = smoothstep(0.15, 0.6, y);
      vec3 B = (textureLod(body, uv, 0.8 + 1.5 * high).rgb - 0.5) / 0.19;
      B.x = mix(B.x, B.y, 0.1 + 0.3 * high);
      float con = uTune.y * mix(1.0, 0.75, high);
      float rise = mix(0.94, 1.1, smoothstep(0.0, 0.45, y));
      float k = exp(con * clamp(B.x + 0.4 * F1.y, -2.6, 2.6)) * rise * uTune.x;
      vec3 c = dusty(k);
      // The sun shows through the thin places.
      float thin = clamp(0.85 + 0.25 * B.y + 0.1 * (B.x - B.y), 0.45, 1.4);
      c += sunCol * g * thin;

      // Nearer banks roll across it, one behind another, their tops dissolving into the dust behind.
      vec2 dir2 = normalize(d.xz + 1e-4);
      float top = 0.24 + 0.08 * crestAt(cameraPosition.xz + dir2 * 300.0, 800.0, 0.6, 0.7);
      vec2 uv2 = vec2(az + 0.5 + uW.w + uK.y * 0.001, clamp(el * 1.1 + 0.03, 0.003, 0.997)) + F2.xz * vec2(0.0015, 0.005);
      float L2 = (textureLod(body, uv2, 1.0).b - 0.5) / 0.19;
      float e = (top - el) / 0.14 + 0.3 * L2 + 0.25 * F2.x;
      float a2 = smoothstep(-0.5, 1.0, e) * 0.8 * min(uTune.z, 1.2);
      float k2 = exp(con * 1.05 * clamp(L2, -2.6, 2.6)) * mix(1.1, 0.9, smoothstep(-0.1, 1.8, e)) * uTune.x;
      c = mix(c, dusty(k2) + sunCol * g * clamp(0.65 + 0.15 * L2, 0.4, 1.0), a2);

      float top3 = 0.09 + 0.035 * crestAt(cameraPosition.xz + dir2 * 160.0, 450.0, 0.7, 0.15);
      vec2 uv3 = vec2(0.23 - az + uK.y * 0.002, clamp(el * 1.4 + 0.1, 0.003, 0.997)) + F2.zx * vec2(0.003, 0.006);
      float L3 = (textureLod(body, uv3, 2.0).b - 0.5) / 0.19;
      float e3 = (top3 - el) / 0.07 + 0.4 * L3 + 0.3 * F2.x;
      float a3 = smoothstep(-0.6, 1.1, e3) * 0.55 * min(uTune.z, 1.2);
      float k3 = exp(con * 0.9 * clamp(L3 + 0.3 * F2.y, -2.6, 2.6)) * mix(1.12, 0.92, smoothstep(0.0, 1.6, e3)) * uTune.x;
      c = mix(c, dusty(k3) + sunCol * g * 0.55, a3);

      // Loose dust streaming past in front.
      float veilA = (0.04 + 0.28 * smoothstep(-0.5, 1.9, F2.x * 0.6 + F2.z * 0.8)) * uTune.z;
      c = mix(c, dusty((1.05 + 0.13 * clamp(F2.y, -2.0, 2.0)) * uTune.x) + sunCol * g * 0.6, veilA);
      // Settle into the haze lying on the far ground.
      c = mix(c, fogCol + sunCol * g * 0.4, (1.0 - smoothstep(-0.012, 0.02, d.y)) * 0.6);

      float a = 0.985;
      if (st < 0.999) {
        // Arriving, the dust swallows the front quickly; leaving, it thins out slowly.
        float q = uK.w < 0.0 ? 1.0 - (1.0 - st) * (1.0 - st) : st;
        float order = clamp(0.55 - lead * 0.45 - 0.2 * a2 + 0.1 * B.y - 0.08 * F1.x, 0.0, 1.0);
        float edge = smoothstep(0.0, 1.0, clamp(q * 2.0 - order, 0.0, 1.0));
        a *= mix(q, edge, 0.6) * smoothstep(0.01, 0.06, st);
      }
      gl_FragColor = vec4(c, a * cover);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // ---------- the dust the tank stands in ----------
  // Thin shells of dust, one inside another, so that cover builds up with distance and no single
  // shell is thick enough to show an edge where it crosses a hull. [radius, mean cover]
  const SHELLS = [[112, 0.8], [84, 0.29], [68, 0.25], [48, 0.18], [37, 0.16], [21, 0.12]];
  const HAZE_VERT = `attribute vec3 shell; uniform vec3 sunDir; uniform float sunK; varying vec3 vD; varying vec3 vS; varying float vGl;
    void main(){ vD = position; vS = shell;
      float s = max(dot(position, sunDir), 0.0); vGl = (pow(s, 5.0) * 0.16 + pow(s, 24.0) * 0.42) * sunK * 0.45;
      gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * shell.x, 1.0); }`;
  // uH: cover gain, brightness, gust strength.
  const HAZE_FRAG = `${COMMON}
    uniform vec4 uK; uniform vec4 uW; uniform vec4 uH;
    varying vec3 vD; varying vec3 vS; varying float vGl;
    void main(){
      vec3 d = normalize(vD);
      float r = vS.x;
      float hEye = max(cameraPosition.y - uK.z, 0.5);
      float reach = d.y < -1e-3 ? hEye / -d.y : 1e5;
      float cover = smoothstep(r * 0.9, r * 1.7, reach);
      if (cover < 0.003) discard;
      vec2 wind = uW.xy, across = vec2(-wind.y, wind.x);
      // Sampled a little beyond the shell, in one field shared by all shells so gusts hold together.
      float rs = r * 1.25;
      vec3 p = cameraPosition + d * rs;
      float h = max(p.y - uK.z, 0.0);
      float al = dot(p.xz, wind) - uW.z * 0.75, ac = dot(p.xz, across);
      // Broad gusts sweeping over the field, shared by every shell.
      vec3 A = (textureLod(flow, vec2((al - h * 0.6) / 130.0, (ac + h * 1.5) / 110.0), 4.0).rgb - 0.5) / 0.16;
      // The face of each gust, seen from the side or head on.
      float side = smoothstep(0.35, 0.85, abs(dot(normalize(d.xz + 1e-4), across)));
      vec3 B1 = vec3(0.5), B2 = vec3(0.5);
      if (side > 0.0) B1 = textureLod(flow, vec2(al / 90.0 + 0.4, h / 50.0 + ac * 0.006 + vS.z), 3.0).rgb;
      if (side < 1.0) B2 = textureLod(flow, vec2(ac / 90.0 + 0.2, h / 50.0 + al * 0.008 + vS.z), 3.0).rgb;
      vec3 B = (mix(B2, B1, side) - 0.5) / (0.17 * sqrt(side * side + (1.0 - side) * (1.0 - side)));
      float gustK = smoothstep(-1.2, 1.2, A.x * 0.5 + B.x * 0.85 + B.z * 0.2);
      float a = vS.y * uH.x * mix(1.0, 0.3 + 1.4 * gustK, uH.z * mix(1.0, 0.5, smoothstep(70.0, 110.0, r)));
      // Thinner overhead, where the deep body shows through.
      a *= 1.0 - smoothstep(0.02, 0.26, d.y);
      float lead = dot(d.xz, wind) * uK.w;
      a *= clamp(uK.x * 1.2 * (1.0 + 0.6 * lead * (1.0 - uK.x)), 0.0, 1.0) * smoothstep(0.01, 0.1, uK.x) * cover;
      if (a < 0.003) discard;
      float k = uH.y * (1.0 + 0.12 * clamp(A.y + 0.5 * B.y, -2.0, 2.0) + 0.2 * (gustK - 0.5)) * mix(0.84, 1.05, smoothstep(0.0, 14.0, h));
      vec3 c = dusty(k) + sunCol * vGl;
      gl_FragColor = vec4(c, min(a, 0.95));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function hazeGeometry(THREE) {
    // Only the band of each shell that shows.
    const sph = new THREE.SphereGeometry(1, 40, 8, 0, Math.PI * 2, Math.PI / 2 - 0.28, 0.28 + 0.6);
    const P = sph.attributes.position.array, I = sph.index.array, n = P.length / 3, S = SHELLS.length;
    const pos = new Float32Array(P.length * S), sh = new Float32Array(P.length * S), idx = [];
    SHELLS.forEach(([r, a], s) => {
      pos.set(P, s * P.length);
      for (let i = 0; i < n; i++) sh.set([r, a, s * 0.06], (s * n + i) * 3);
      for (let i = 0; i < I.length; i++) idx.push(I[i] + s * n);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('shell', new THREE.BufferAttribute(sh, 3));
    g.setIndex(idx);
    return g;
  }

  // A carpet of sand racing over the ground around the tank, in two thin layers.
  const DRIFT_VERT = `attribute float lay; varying vec3 vW; varying float vL;
    void main(){ vW = position; vL = lay; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
  const DRIFT_FRAG = `${COMMON}
    uniform vec4 uW; uniform float uShare;
    varying vec3 vW; varying float vL;
    void main(){
      vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
      float rr = length(vW.xz - cameraPosition.xz);
      float fade = (1.0 - smoothstep(30.0, 52.0, rr)) * mix(0.75, 1.0, smoothstep(5.0, 16.0, dist));
      if (fade < 0.003) discard;
      vec2 wind = uW.xy, across = vec2(-wind.y, wind.x);
      float al = dot(vW.xz, wind), ac = dot(vW.xz, across);
      float sp = 0.75 + 0.3 * vL;
      // Gusts sweep over the field in broad swathes.
      float G = (textureLod(flow, vec2((al - uW.z * 0.7) / 110.0, ac / 80.0) + 0.2, 3.5).r - 0.5) / 0.17;
      vec2 q = vec2((al - uW.z * sp) / 60.0, ac / 20.0) + vL * 0.37;
      vec3 F = (texture2D(flow, q).rgb - 0.5) / 0.18;
      float fine = (texture2D(flow, vec2((al - uW.z * sp * 1.25) / 34.0, ac / 10.0) + 0.61 + vL * 0.2).b - 0.5) / 0.18;
      float sw = smoothstep(-1.1, 1.3, G); float body = 0.45 + 1.0 * sw;
      float a = body * clamp(0.48 + 0.18 * F.z + 0.16 * fine + 0.14 * F.x, 0.0, 1.1);
      a *= (vL < 0.5 ? 0.55 : 0.4) * fade * uShare * uTune.w;
      if (a < 0.004) discard;
      vec3 c = dusty(0.63 + 0.2 * sw + 0.08 * F.z + 0.04 * fine) + sunCol * glare(V) * 0.6;
      gl_FragColor = vec4(c, min(a, 0.8));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function driftCarpet(THREE) {
    const N = 40, STEP = 2.8, n1 = (N + 1) * (N + 1);
    const pos = new Float32Array(n1 * 6), lay = new Float32Array(n1 * 2), idx = [];
    for (let l = 0; l < 2; l++) for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const k = l * n1 + j * (N + 1) + i; lay[k] = l;
      if (i < N && j < N) idx.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('lay', new THREE.BufferAttribute(lay, 1));
    geo.setIndex(idx);
    let cx = NaN, cz = NaN, on = null;
    return {
      geo,
      follow(terrain, x, z) {
        const gx = Math.round(x / STEP), gz = Math.round(z / STEP);
        if (gx === cx && gz === cz && on === terrain) return;
        cx = gx; cz = gz; on = terrain;
        for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
          const px = (gx + i - N / 2) * STEP, pz = (gz + j - N / 2) * STEP, h = terrain.heightAt(px, pz), o = (j * (N + 1) + i) * 3;
          pos[o] = pos[o + n1 * 3] = px; pos[o + 2] = pos[o + n1 * 3 + 2] = pz;
          pos[o + 1] = h + 0.3; pos[o + n1 * 3 + 1] = h + 0.75;
        }
        geo.attributes.position.needsUpdate = true;
      },
    };
  }

  // ---------- grains ----------
  const GRIT_VERT = `attribute vec4 seed; uniform vec4 uK; uniform vec4 uW; uniform float px; uniform vec3 sunDir; uniform float sunK;
    varying vec2 vUv; varying vec3 vA;
    vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
    void main(){
      float L = floor(seed.w), r = fract(seed.w);
      vec2 r2 = h2(seed.xy * 91.7 + r * 13.0), r3 = h2(seed.yz * 57.3 + 4.1);
      float size = r2.x * r2.x * r2.x;
      vec3 box = L < 0.5 ? vec3(10.0, 7.0, 10.0) : L < 1.5 ? vec3(26.0, 12.0, 26.0) : vec3(56.0, 18.0, 56.0);
      vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
      vec2 ahead = fwd.xz / max(length(fwd.xz), 0.3);
      vec3 mid = cameraPosition + vec3(ahead.x, 0.0, ahead.y) * box.x * 0.3;
      mid.y = uK.z + box.y * 0.5 - 0.5;
      vec2 wind = uW.xy, across = vec2(-wind.y, wind.x);
      // Fine grains ride the wind; heavy ones lag and stay low.
      float sp = (1.25 - 0.5 * size) * (0.85 + 0.3 * r3.x);
      float ph = uK.y * (1.5 + 2.5 * r3.y) + r * 40.0;
      // Grains travel in loose swarms.
      vec2 sw = h2(floor(seed.xy * 9.0) + L * 7.0 + 0.5);
      vec3 q3 = vec3(fract(sw.x + (seed.x - 0.5) * 0.22), seed.y, fract(sw.y + (seed.z - 0.5) * 0.22));
      if (r3.y > 0.7) q3.xz = seed.xz;
      q3.y = q3.y * q3.y;
      vec3 p0 = q3 * box;
      p0.xz += wind * uW.z * sp;
      vec3 q = mod(p0 - mid, box) - box * 0.5;
      q.y = (q3.y - 0.5) * box.y + sin(ph) * 0.25;
      vec3 p = mid + q;
      float along = dot(p.xz, wind) - uW.z * 0.8, acr = dot(p.xz, across);
      float wave = 0.5 + 0.5 * sin(along * 0.21 + 1.8 * sin(acr * 0.13 + 1.0));
      wave = smoothstep(0.15, 0.95, wave * 0.75 + 0.25 * (0.5 + 0.5 * sin(along * 0.53 + acr * 0.31)));
      // Each grain tumbles on its own course.
      vec3 v = vec3(wind.x, 0.0, wind.y) * 24.0 * sp + vec3(across.x, 0.0, across.y) * ((r3.y - 0.5) * 7.0 + sin(ph * 0.7) * 2.0) + vec3(0.0, cos(ph) * 3.0 + (r2.y - 0.5) * 4.0, 0.0);
      float sight = smoothstep(1.8, 4.0, projectionMatrix[1][1]);
      float expo = (0.004 + 0.02 * r3.x * r3.x + 0.006 * size) * (1.0 - 0.5 * sight);
      vec3 tail = p - v * expo;
      vec4 a = viewMatrix * vec4(p, 1.0), c = viewMatrix * vec4(tail, 1.0);
      vec4 b = mix(a, c, position.y + 0.5);
      vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
      ax = length(ax) > 1e-5 ? normalize(ax) : vec2(1.0, 0.0);
      float d = max(-b.z, 0.05);
      float pix = d * px / projectionMatrix[1][1];
      float real = 0.008 + 0.026 * size;
      float w = max(real, pix * (L < 0.5 ? 3.4 : 2.2));
      // Keep at least a dot when a grain flies straight at the eye.
      b.xy += vec2(-ax.y, ax.x) * position.x * w + ax * position.y * w;
      vec2 e = 0.5 - abs(q.xz / box.xz);
      float dist = length(p - cameraPosition);
      float A = smoothstep(0.0, 0.15, min(e.x, e.y)) * smoothstep(r - 0.1, r, uK.x * 1.1);
      A *= (0.45 + 0.8 * fract(r2.y * 7.0 + r)) * (1.0 - 0.45 * r3.x * r3.x) * (0.25 + 1.1 * wave) * (1.0 - smoothstep(0.6, 1.0, q3.y));
      A *= clamp(real / w * 3.0, 0.5, 1.0);
      if (L < 0.5) A *= 0.45 * smoothstep(0.8, 2.5, dist);
      else if (L < 1.5) A *= 0.8 * smoothstep(2.0, 5.0, dist);
      else A *= 0.5 * smoothstep(8.0, 16.0, dist);
      A *= (1.0 - 0.5 * sight);
      float s = pow(max(dot((p - cameraPosition) / max(dist, 0.1), sunDir), 0.0), 8.0) * sunK;
      // Most grains are pale; some are dark.
      float tone = r2.y < 0.4 ? 0.55 + r2.y * 0.6 : 1.25 + 0.55 * r3.y;
      vA = vec3(A, tone, s);
      vUv = position.xy + 0.5;
      gl_Position = A > 0.004 && c.z < -0.1 && a.z < -0.1 ? projectionMatrix * b : vec4(2.0, 2.0, 2.0, 1.0);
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

  /** -1 while the storm arrives, 1 while it leaves. */
  function phase(s) {
    if (s.hold) return 0;
    if (s.front < 1) return -1;
    return s.dur && s.fall && s.t > s.dur - s.fall ? 1 : 0;
  }
  /** How much of the old blowing dust this layer has taken over. */
  const share = (st) => smooth(0.02, 0.35, st || 0);
  /** Cover built up by the shells of dust in front of something `dist` metres away. */
  const coverAt = (dist) => 1 - SHELLS.reduce((t, [r, a]) => (r < dist ? t * (1 - a) : t), 1);

  /** Let ambient occlusion fade out where the dust has swallowed the ground, so far ridges leave no outlines. */
  function dustOcclusion(pass) {
    const m = pass && pass.gtaoMaterial, at = 'gl_FragColor = FRAGMENT_OUTPUT;';
    if (!m || !m.fragmentShader.includes(at)) return null;
    const u = { value: 0 };
    m.uniforms.uDustAO = u;
    m.fragmentShader = 'uniform float uDustAO;\n' + m.fragmentShader.replace(at, 'if (uDustAO > 0.0) ao = mix(ao, 1.0, uDustAO * smoothstep(90.0, 200.0, length(viewPos)));\n' + at);
    m.needsUpdate = true;
    return u;
  }

  function create(THREE, group, light) {
    const U = {
      body: { value: null }, flow: { value: null }, fogCol: { value: new THREE.Color() },
      sunDir: light.sunDir, sunCol: light.sunCol, sunK: light.sunK,
      uK: { value: new THREE.Vector4() }, uW: { value: new THREE.Vector4(1, 0, 0, 0) },
      uTune: { value: new THREE.Vector4(...TUNE) }, uH: { value: new THREE.Vector4(...HAZE) }, px: { value: 2 / 900 }, uShare: { value: 0 },
    };
    const make = (name, geo, vs, fs, order, side) => {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, side, forceSinglePass: true }));
      m.name = name; m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      group.add(m);
      return m;
    };
    const veil = make('haboob-veil', new THREE.SphereGeometry(1, 32, 16), VEIL_VERT, VEIL_FRAG, 1.5, THREE.BackSide);

    const carpet = driftCarpet(THREE);
    const driftM = make('haboob-drift', carpet.geo, DRIFT_VERT, DRIFT_FRAG, 1.8, THREE.DoubleSide);

    const quad = () => {
      const base = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
      geo.index = base.index; geo.setAttribute('position', base.attributes.position);
      return geo;
    };
    const R = rng(911);
    const sand = make('haboob-sand', hazeGeometry(THREE), HAZE_VERT, HAZE_FRAG, 1.6, THREE.BackSide);

    const G0 = 140, G1 = 1400, G2 = 1000, gg = quad(), gs = new Float32Array((G0 + G1 + G2) * 4);
    for (let i = 0; i < G0 + G1 + G2; i++) gs.set([R(), R(), R(), (i < G2 ? 2 : i < G2 + G1 ? 1 : 0) + R() * 0.999], i * 4);
    gg.setAttribute('seed', new THREE.InstancedBufferAttribute(gs, 4));
    gg.instanceCount = G0 + G1 + G2;
    const grit = make('haboob-grit', gg, GRIT_VERT, GRIT_FRAG, 3, THREE.DoubleSide);
    const buf = new THREE.Vector2();
    grit.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); U.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900); };

    let fadeIn = 1, late = false, occ = null;
    const api = {
      U, veil, sand, grit, drift: driftM,
      occlusion(pass) { occ = dustOcclusion(pass); },
      level: 0,
      off: false, // true hands the storm back to the shared look
      ready: () => !!(tex.body && tex.flow) && !api.off,
      /** Returns how much of the blowing dust this layer has taken over, or -1 when it stands aside. */
      update(s, cam, terrain, active, dt) {
        const st = s.storm || 0;
        if (active) load(THREE);
        if (active && !(tex.body && tex.flow) && st > 0.2) late = true;
        const fog = group.parent && group.parent.fog;
        if (!active || !api.ready() || st <= 0.01 || !fog) { api.hide(); return -1; }
        if (late) { late = false; fadeIn = 0; }
        fadeIn = Math.min(1, fadeIn + (dt || 0) / 1.5);
        veil.visible = sand.visible = grit.visible = driftM.visible = true;
        U.body.value = tex.body; U.flow.value = tex.flow;
        U.fogCol.value.copy(fog.color);
        const drift = s.travel.x * s.dir.x + s.travel.y * s.dir.y;
        api.level = fadeIn;
        U.uK.value.set(st * fadeIn, s.clock % 3000, terrain.heightAt(cam.x, cam.z), phase(s));
        U.uW.value.set(s.dir.x, s.dir.y, drift, (TURN + s.clock * 0.0012) % 1);
        const k = share(st) * fadeIn;
        if (occ) occ.value = smooth(0.15, 0.7, st) * fadeIn;
        U.uShare.value = k;
        carpet.follow(terrain, cam.x, cam.z);
        return k;
      },
      hide() { if (occ) occ.value = 0; api.level = 0; veil.visible = sand.visible = grit.visible = driftM.visible = false; },
    };
    return api;
  }

  /** The shared textures once both have loaded; `THREE` asks for them. */
  const textures = (THREE) => { if (THREE) load(THREE); return tex.body && tex.flow ? tex : null; };

  D.FPHaboob = { create, phase, share, coverAt, textures };
})(typeof window !== 'undefined' ? window : globalThis);
