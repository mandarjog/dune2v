/* global Dune2 */
/**
 * What an open funnel of quicksand throws into the air, seen from a tank (D.FPWorm):
 * a heavy, turning mass of dust that leans back over its trail and can be made out
 * from afar, and the dust thrown up where a hull goes under.
 * Everything here lives under the funnel's own group and ends with it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SLABS = 6; // depth layers the mass is drawn in, each hiding behind what stands before it
  const LAYERS = [1.2, 0.7, -0.9]; // depths of the layers of a burst, back to front
  const BURSTS = 3;
  const TALL = 36; // meters the mass stands over a fully open funnel

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sstep = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

  let flow = null, asked = false, slabGeo = null, burstGeo = null;
  function load(THREE) {
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    // The tileable wind-torn dust of the sandstorm: R masses, G light, B streamers.
    new THREE.TextureLoader().loadAsync(new URL('assets/fp/haboob_flow.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      flow = t;
    }, () => {});
  }

  const PARS = `
    uniform sampler2D tF; uniform vec4 uC; // centre x, ground y, z, radius
    uniform vec4 uM; // height, strength, clock, seed
    uniform vec4 uL; // lean x, lean z, clearing of the near side, height of the far bank
    uniform vec4 uE; // way from the eye to the centre (x, z), distance, reach of the layers
    uniform vec4 uT; // density, shade at the foot, relief, sunlight
    uniform vec4 uV; // turns the eye has made round the funnel, greyness of the sky, how far it has yet to rise
    uniform vec3 tint, sunDir, sunCol, ambCol, fogCol; uniform float fogDen;`;

  // The mass is drawn as a few upright layers through its depth, back to front. Each
  // bends round the funnel and stands on the sand beneath it. Those before the axis
  // run one way and those behind it the other, so the whole is seen to turn.
  const slabVert = (S) => `${PARS}
    uniform vec4 uA, uB, uW; uniform vec2 uK;
    ${S.SHAPE_GLSL}
    varying vec3 vP; varying vec4 vS;
    void main(){
      vec2 f = uE.xy, r = vec2(-f.y, f.x);
      float R = uC.w, H = uM.x;
      float s = mix(1.0, -0.85, position.z / ${SLABS - 1}.0);
      float lx = dot(uL.xy, r), lf = dot(uL.xy, f);
      float x = position.x * (R * 2.3 + abs(lx) * 0.8) + lx * 0.8;
      float t = position.y * position.y * 0.6 + position.y * 0.4;
      float y = mix(-11.0, H * 1.45, t);
      float hc = max(y / H, 0.0), bend = hc * (0.25 + 0.75 * hc);
      // Bent round the funnel, so that the flanks come forward along the rim.
      float xr = x / (R * 1.5);
      float dep = s * R * (1.0 - 0.45 * min(xr * xr, 1.0));
      vec2 o = f * dep + r * x;
      float g = qsHeight(uA, uB, uW, uK, o);
      vec2 xz = uC.xz + o + f * lf * bend;
      vP = vec3(xz.x, uC.y + y, xz.y); vS = vec4(x, y, s, g);
      gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      // Layers cleared away altogether up close are not drawn.
      if (uL.z > 0.999 && s < -0.3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }`;

  const SLAB_FRAG = `${PARS}
    varying vec3 vP; varying vec4 vS;
    vec3 nz(vec2 uv, float lod){ return (textureLod(tF, uv, lod).rgb - 0.5) / 0.18; }
    void main(){
      vec3 rd = vP - cameraPosition; float dist = length(rd); rd /= dist;
      float H = uM.x, R = uC.w, clk = uM.z, sd = uM.w;
      vec2 f = uE.xy, rt = vec2(-f.y, f.x);
      float s = vS.z, ag = vS.y - vS.w; // meters over the sand
      float h = vS.y / H, hc = max(h, 0.0), nearK = uL.z;
      float x = (vS.x - dot(uL.xy, rt) * hc * (0.25 + 0.75 * hc)) / R;
      // The body kinks as it climbs.
      x -= hc * (sin(hc * 3.0 + clk * 0.6 + sd) * 0.3 + sin(hc * 6.0 - clk * 0.9 + s * 2.0) * 0.08);
      if (abs(x) > 2.2 || dist < 6.0 || ag < -3.0) discard;
      float lod = clamp(log2(dist / 30.0), 0.0, 5.0);
      float lay = s * 1.37 + sd;
      float dirn = s < 0.0 ? -1.0 : 1.0;
      float az = uV.x, asp = H / R;
      // Wrapped round the body: the pattern crowds toward the flanks.
      float xw = x + 0.18 * x * x * x / (1.0 + abs(x));

      // An uneven crown: a few heads of different height, one flank standing over the other.
      float head = nz(vec2(x * 0.2 - clk * 0.02 + sd + s * 0.05, 0.3 + clk * 0.008), 5.0).x;
      float tilt = (fract(sd * 0.77) < 0.5 ? -1.0 : 1.0) * (0.14 + 0.06 * sin(clk * 0.4));
      float crown = (0.78 + 0.24 * clamp(head, -1.5, 1.5) + tilt * clamp(x, -1.0, 1.0)) * (1.0 - 0.12 * abs(s)) - 0.25 * max(abs(x) - 0.8, 0.0);
      // Each flank swells and pinches on its own.
      float fl = x < 0.0 ? 0.0 : 2.7;
      float w = 1.0 + 0.35 * exp(-hc * 5.0) + 0.25 * hc + 0.18 * sin(hc * 5.5 + fl + sd + clk * 0.5) + 0.1 * sin(hc * 11.0 - clk * 1.1 + fl * 2.0);
      w *= sqrt(max(0.3, 1.0 - s * s * 0.35));
      float over = max(hc - crown + 0.35, 0.0);
      float body = min((w - abs(x)) * 1.6, 1.4) - over * 3.2 - over * over * 4.0;
      float low = 1.0 - smoothstep(0.0, 0.45, hc);
      if (body < -3.2) discard;

      vec2 uv = vec2(xw * 0.22 - clk * 0.06 * dirn + az * dirn + lay + hc * 0.15 * dirn, hc * asp * 0.3 - clk * 0.05 + lay * 0.7);
      vec3 A = nz(uv, lod + 1.8);
      // Streamers wound round the body and climbing.
      float sw = hc * asp * 0.6 + xw * 0.22 * dirn + 0.1 * x * x;
      vec3 B = nz(vec2(xw * 0.32 - clk * 0.16 * dirn + az * 2.0 * dirn + lay * 1.9, sw - clk * 0.08 + A.x * 0.05), lod + 1.3);
      vec3 C = nz(vec2(xw * 0.7 - clk * 0.4 * dirn + lay * 3.1, sw * 1.8 - clk * 0.2 + B.x * 0.04), lod + 1.6);
      // Broad bands of the swirl.
      float band = sin(hc * 11.0 + xw * 2.6 * dirn + A.x * 1.6 - clk * 2.2 + s * 2.0);
      float n = A.x * 0.7 + B.x * 0.25 + B.z * 0.5 + C.z * 0.15 + band * 0.25;
      float d = smoothstep(-0.3, 0.95, body + clamp(n, -2.2, 1.7) * (0.65 + 0.3 * hc) * (1.0 - 0.6 * smoothstep(0.3, 0.8, over)));
      d *= smoothstep(-1.3, -0.5, body);
      d *= mix(1.25, 0.6, smoothstep(0.15, 1.0, hc));
      // Spray flung out past the flanks in torn tongues.
      float spray = smoothstep(0.6, 2.4, B.z * 0.9 + C.z * 0.4 + A.x * 0.6) * smoothstep(-1.8, -0.3, body) * (1.0 - smoothstep(0.3, 0.75, hc));
      d = max(d, spray * 0.45);
      // The root: a dense skirt coming straight off the sand.
      float rr = length(vec2(vS.x / R, s));
      float ar = vS.y - vS.w * 0.6;
      float root = (1.0 - smoothstep(0.9, 1.6, rr + A.x * 0.15)) * (1.0 - smoothstep(0.0, 10.0 + 3.0 * (1.0 - nearK), ar + B.z * 2.0 + A.x * 3.5));
      // Up close it gathers on the far rim and thins down the wall.
      root *= mix(1.0, 0.35 + 0.65 * smoothstep(0.3, 0.9, rr), nearK);
      d *= mix(1.0, mix(0.8, 0.4, smoothstep(0.1, 0.6, hc)), nearK);
      d = max(d, root * mix(1.1, 0.95, nearK));
      d *= (1.0 - smoothstep(1.15, 1.42, hc)) * (1.0 - smoothstep(1.8, 2.2, abs(x)));
      // From close by the near half is kept clear, so that the funnel shows.
      d *= mix(1.0, smoothstep(0.0, 0.6, s + hc * 0.25), nearK);
      d *= smoothstep(-2.0, 3.0, ag + A.x * 0.8);
      // While it is still rising its foot is loose and broken, growing out of the sand.
      float young = uV.z;
      if (young > 0.0) d *= mix(1.0, smoothstep(-1.0, 12.0, ag + A.x * 5.0 + B.z * 3.0 + C.z * 1.5), young);
      float alpha = (1.0 - exp(-d * uT.x * uM.y)) * smoothstep(6.0, 20.0, dist);
      if (alpha < 0.004) discard;

      // Light: from the sunward flank and from above, broken up by the masses.
      vec2 s2 = vec2(dot(sunDir.xz, rt), dot(sunDir.xz, f));
      float flank = x * s2.x * 0.6 + s * s2.y * 0.35;
      float up = hc - crown + 0.5;
      float core = clamp(body * 0.9 + 0.15, 0.0, 1.0) * (1.0 - smoothstep(0.15, 0.8, hc));
      core = max(core, root * 0.8) * (1.0 - 0.75 * young);
      float lit = clamp(0.5 + flank + up * 0.8 + A.y * 0.35 + B.y * 0.2 + band * 0.15 - core * 0.4, 0.0, 1.2);
      float hcl = clamp(hc, 0.0, 1.0);
      // The churning core is darker and redder; thin dust aloft is paler.
      vec3 alb = tint * mix(vec3(1.03, 1.02, 1.0), vec3(1.0, 0.86, 0.74), core);
      alb *= mix(1.0, uT.y + 0.15 * nearK, core) * mix(0.8, 0.92, smoothstep(0.2, 0.9, hcl));
      alb *= exp((A.y * 0.6 + B.y * 0.3 + B.z * 0.35 + C.z * 0.15 + band * 0.3) * uT.z);
      // Right at the sand it takes the colour of the ground it leaves.
      alb = mix(alb, tint * 0.85, (1.0 - smoothstep(0.0, 4.0 + 8.0 * young, ag)) * (0.5 + 0.3 * young));
      vec3 amb0 = mix(ambCol, vec3(dot(ambCol, vec3(0.333))), 0.85);
      float ahead = pow(max(dot(rd, sunDir), 0.0), 5.0);
      vec3 col = alb * (amb0 * (0.7 + mix(0.4, 0.15, uV.y) * hcl) + sunCol * (0.25 + 1.3 * lit * lit) * uT.w * mix(1.0, 0.75, uV.y) + sunCol * ahead * (1.0 - 0.6 * core) * 0.8 + sunCol * 0.15 * low);
      col = mix(col, fogCol, 1.0 - exp(-fogDen * fogDen * dist * dist));
      gl_FragColor = vec4(col, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;

  // Dust thrown up where a hull goes under: two layers boiling up behind it and a low
  // one that closes over the spot once the hull is mostly under.
  const BURST_VERT = `${PARS}
    attribute vec4 gA;
    uniform vec4 uB0[${BURSTS}]; uniform vec4 uB1[${BURSTS}]; // x, y, z, age | way x, way z, size, strength
    varying vec4 vG; varying vec4 vK; varying vec3 vP;
    void main(){
      int slot = int(gA.x + 0.5);
      vec4 b0 = uB0[slot], b1 = uB1[slot];
      vG = vec4(0.0); vK = vec4(0.0); vP = vec3(0.0);
      if (b1.w < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec2 f = normalize(b0.xz - cameraPosition.xz + 1e-3), r = vec2(-f.y, f.x);
      float k = b1.z, dep = gA.y;
      float x = position.x * 16.0 * k, y = mix(-3.5, 16.0, position.y) * k;
      vec2 xz = b0.xz + f * dep * 5.0 * k + r * x;
      vP = vec3(xz.x, b0.y + y, xz.y);
      float run = dot(b1.xy, r);
      vG = vec4(x / k, y / k, b0.w, b1.w);
      vK = vec4(dep, run < 0.0 ? -1.0 : 1.0, gA.z + float(slot) * 0.31, gA.w);
      gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
    }`;
  const BURST_FRAG = `${PARS}
    varying vec4 vG; varying vec4 vK; varying vec3 vP;
    vec3 nz(vec2 uv, float lod){ return (textureLod(tF, uv, lod).rgb - 0.5) / 0.18; }
    void main(){
      vec3 rd = vP - cameraPosition; float dist = length(rd); rd /= dist;
      float t = vG.z, sd = vK.z;
      float x = vG.x * vK.y, y = vG.y;
      float grow = 1.0 - exp(-t * 3.0), fade = 1.0 - smoothstep(1.2, 2.5, t);
      float lod = clamp(log2(dist / 30.0), 0.0, 4.0);
      vec3 amb = mix(ambCol, vec3(dot(ambCol, vec3(0.333))), 0.85);
      float ahead = pow(max(dot(rd, sunDir), 0.0), 5.0);
      float edge = (1.0 - smoothstep(12.0, 16.0, abs(vG.x))) * (1.0 - smoothstep(12.0, 16.0, y)) * smoothstep(-3.5, -0.5, y);
      // Dust boiling up behind the hull, spreading and carried downstream.
      float cx = mix(-4.0, 3.0, smoothstep(0.0, 1.6, t));
      float wd = 4.0 + 5.5 * grow + 1.5 * t;
      float fore = vK.x < 0.0 ? 1.0 : 0.0;
      float ht = (2.5 + 6.5 * grow + 1.5 * t) * (0.8 + 0.3 * vK.w) * mix(1.0, 0.5, fore);
      vec2 q = vec2((x - cx) / wd, y / ht);
      vec3 A = nz(vec2(x * 0.022 - t * 0.1 + sd, y * 0.028 - t * 0.07 + sd * 1.3), lod + 3.0);
      vec3 B = nz(vec2(x * 0.04 - t * 0.22 + sd * 2.1, y * 0.06 + x * 0.015 - t * 0.08), lod + 2.5);
      float body = 1.0 - length(vec2(q.x, max(q.y, 0.0)));
      float d = smoothstep(-0.4, 0.9, body * 1.5 + A.x * 0.4 + B.x * 0.15 + B.z * 0.15 - (1.0 - fade) * 0.8);
      float alpha = d * mix(0.75, 0.8 * smoothstep(0.6, 1.3, t), fore) * fade;
      float hq = clamp(q.y, 0.0, 1.0), lit = clamp(0.45 + hq * 0.5 + A.y * 0.3, 0.0, 1.2);
      vec3 col = tint * mix(0.5, 0.85, hq) * exp((A.y * 0.7 + B.z * 0.3) * 0.18) * (amb * 0.9 + sunCol * (0.2 + 1.1 * lit * lit + ahead * 0.5));
      alpha *= edge * smoothstep(0.0, 0.15, t) * vG.w * smoothstep(6.0, 20.0, dist);
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(mix(col, fogCol, 1.0 - exp(-fogDen * fogDen * dist * dist)), alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;

  function geometry(THREE) {
    if (slabGeo) return;
    const pos = [], idx = [];
    const NX = 32, NY = 8;
    for (let i = 0, n = 0; i < SLABS; i++, n += (NX + 1) * (NY + 1)) {
      for (let j = 0; j <= NY; j++) for (let k = 0; k <= NX; k++) pos.push((k / NX) * 2 - 1, j / NY, i);
      for (let j = 0; j < NY; j++) for (let k = 0; k < NX; k++) {
        const a = n + j * (NX + 1) + k;
        idx.push(a, a + 1, a + NX + 1, a + 1, a + NX + 2, a + NX + 1);
      }
    }
    slabGeo = new THREE.BufferGeometry();
    slabGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    slabGeo.setIndex(idx);
    const n = LAYERS.length * BURSTS, A = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) A.set([Math.floor(i / LAYERS.length), LAYERS[i % LAYERS.length], (i * 0.618) % 1, (i * 0.377 + 0.2) % 1], i * 4);
    burstGeo = new THREE.InstancedBufferGeometry();
    burstGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    burstGeo.setIndex([0, 1, 2, 0, 2, 3]);
    burstGeo.setAttribute('gA', new THREE.InstancedBufferAttribute(A, 4));
    burstGeo.instanceCount = n;
  }

  function create(THREE) {
    load(THREE);
    geometry(THREE);
    const V4 = () => new THREE.Vector4();
    const U = {
      tF: { value: flow || D.FPQuicksand.texture(THREE) }, uC: { value: V4() }, uM: { value: V4() }, uL: { value: V4() }, uE: { value: new THREE.Vector4(1, 0, 100, 40) },
      uV: { value: V4() }, uT: { value: new THREE.Vector4(2.1, 0.5, 0.24, 1.1) },
      uA: { value: new THREE.Vector4(0, 0, 20, 0) }, uB: { value: V4() }, uW: { value: V4() }, uK: { value: new THREE.Vector2() },
      uB0: { value: Array.from({ length: BURSTS }, V4) }, uB1: { value: Array.from({ length: BURSTS }, V4) },
      tint: { value: new THREE.Vector3(0.75, 0.52, 0.32) }, sunDir: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() },
      sunCol: { value: new THREE.Vector3(0.6, 0.5, 0.4) }, ambCol: { value: new THREE.Vector3(0.55, 0.58, 0.62) },
      fogCol: { value: new THREE.Vector3(0.4, 0.34, 0.28) }, fogDen: { value: 0 },
    };
    const mat = (vs, fs) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false,
      premultipliedAlpha: true, side: THREE.DoubleSide, forceSinglePass: true });
    const mass = new THREE.Mesh(slabGeo, mat(slabVert(D.FPQuicksand), SLAB_FRAG)), boil = new THREE.Mesh(burstGeo, mat(BURST_VERT, BURST_FRAG));
    mass.name = 'quicksand-spout'; boil.name = 'quicksand-boil';
    mass.renderOrder = 1.2; boil.renderOrder = 1.3;
    const group = new THREE.Group();
    for (const m of [mass, boil]) (m.frustumCulled = false), (m.visible = false), group.add(m);
    const S = { group, mass, boil, U, grow: 0, lx: 0, lz: 0, bursts: [], spice: 0, met: false, az: null, turn: 0 };
    return S;
  }

  function reset(S) {
    S.grow = 0; S.lx = S.lz = 0; S.az = null; S.turn = 0; S.bursts.length = 0; S.met = false; S.spice = 0;
    S.mass.visible = S.boil.visible = false;
    show(S, false);
    for (const b of S.U.uB1.value) b.w = 0;
  }

  /** Sand thrown up at (x, y, z), mostly along (dx, dz). */
  function burst(S, x, y, z, dx, dz, size, k) {
    if (S.bursts.length >= BURSTS) S.bursts.shift();
    const b = { x, y, z, dx, dz, size, k: k == null ? 1 : k, t: 0 };
    S.bursts.push(b);
    return b;
  }

  /**
   * Advance with visit `s` of D.FPQuicksand. `o`: { y, soft, eye, air, fx, terrain, off }.
   */
  function update(S, s, dt, o) {
    const P = s.pit, U = S.U;
    let goal = 0;
    if (s.mode === 'rumble') goal = 0.3 * sstep(0.3, 1, s.ph);
    else if (s.mode === 'up') goal = 1;
    if (!S.met) (S.met = true), (S.grow = s.mode === 'up' && s.age > 0.8 ? 1 : 0);
    // A visit lasts only a few seconds, so the dust is up within about one.
    S.grow += (goal - S.grow) * ease(goal > S.grow ? 2.6 : 1.3, dt);
    const end = s.mode === 'down' ? 1 - sstep(1.2, s.rose ? 3.2 : 1.4, s.down) : 1;
    const soak = D.FPRain && D.FPRain.wetU ? D.FPRain.wetU.uWet.value[0] : 0;
    const k = o.off ? 0 : sstep(0.02, 0.5, S.grow) * end * o.soft * (1 - 0.4 * soak);
    for (let i = S.bursts.length - 1; i >= 0; i--) if ((S.bursts[i].t += dt) > 2.6) S.bursts.splice(i, 1);
    const live = !o.off && S.bursts.length > 0 && end > 0.01;
    S.mass.visible = k > 0.01;
    S.boil.visible = live;
    if (!S.mass.visible) show(S, false);
    if (!S.mass.visible && !live) return;

    const eye = o.eye || { x: P.x - 100, y: o.y + 5, z: P.z };
    let ex = P.x - eye.x, ez = P.z - eye.z;
    const d = Math.hypot(ex, ez) || 1;
    ex /= d; ez /= d;
    // Followed without a jump, so the pattern holds its place as the eye goes round.
    const az = Math.atan2(ez, ex) / (Math.PI * 2);
    if (S.az !== null && d > 6) S.turn += az - S.az - Math.round(az - S.az);
    S.az = az;
    U.uV.value.x = S.turn;
    U.uV.value.z = s.mode === 'down' ? 0 : 1 - sstep(0.35, 0.9, S.grow);
    const far = sstep(40, 140, d);
    const tall = TALL * (0.25 + 0.75 * S.grow) * (0.7 + 0.45 * far) * (1 + 0.08 * s.gulp);
    // The mass trails behind a moving funnel and leans with the breeze.
    const br = o.breeze || { x: 0, z: 0 };
    let lx = -s.vx * 0.6 + br.x * 3 + Math.cos(P.seed) * 6, lz = -s.vz * 0.6 + br.z * 3 + Math.sin(P.seed) * 6;
    const ll = Math.hypot(lx, lz);
    if (ll > 24) (lx *= 24 / ll), (lz *= 24 / ll);
    const e = ease(1.8, dt);
    S.lx += (lx - S.lx) * e; S.lz += (lz - S.lz) * e;

    if (flow) U.tF.value = flow;
    U.uC.value.set(P.x, o.y, P.z, Math.max(P.r, 8));
    U.uA.value.set(P.x, P.z, P.r, P.seed);
    U.uB.value.set(P.depth, P.cone, P.rim, P.bank);
    U.uW.value.set(P.tx, P.tz, P.wake, 0);
    U.uK.value.set(P.bx, P.bz);
    U.uM.value.set(tall, k * (0.85 + 0.4 * far) * sstep(4, 16, d), s.t, P.seed);
    U.uL.value.set(S.lx, S.lz, 1 - sstep(45, 110, d), P.rim * P.bank * Math.min(1, Math.hypot(P.bx, P.bz)));
    U.uE.value.set(ex, ez, d, Math.max(P.r, 8) * 1.15);
    if (S.mass.visible) show(S, true);
    for (let i = 0; i < BURSTS; i++) {
      const b = S.bursts[i];
      if (!b) { U.uB1.value[i].w = 0; continue; }
      U.uB0.value[i].set(b.x, b.y, b.z, b.t);
      U.uB1.value[i].set(b.dx, b.dz, b.size, b.k * end);
    }
    const dc = o.fx && o.fx.dustColor;
    if (dc) {
      const sp = o.terrain && o.terrain.spiceAt ? sat(o.terrain.spiceAt(P.x, P.z)) : 0;
      S.spice += (sp - S.spice) * ease(2, dt);
      const wet = 1 - 0.35 * soak, m = S.spice * 0.6;
      // Under a grey sky the dust keeps the warmth of sand.
      const sc = o.air && o.air.sunCol.value, grey = sc ? 1 - sstep(0.15, 0.6, sc.x) : 0, gain = wet * (1 + 0.06 * grey);
      U.uV.value.y = grey;
      U.tint.value.set(dc[0] * gain * (1 + 0.16 * grey) * (1 - 0.02 * m), dc[1] * gain * (1 + 0.02 * grey) * (1 - 0.44 * m), dc[2] * gain * (1 - 0.2 * grey) * (1 - 0.58 * m));
    }
    const air = o.air;
    if (air) {
      U.sunDir.value.copy(air.sunDir.value);
      U.sunCol.value.copy(air.sunCol.value);
      U.ambCol.value.copy(air.ambCol.value);
      if (air.fogCol) U.fogCol.value.set(air.fogCol.value.r, air.fogCol.value.g, air.fogCol.value.b);
      if (air.fogDen) U.fogDen.value = air.fogDen.value;
    }
  }

  // ---------- occlusion behind the dust ----------
  // Ambient occlusion is laid over the finished frame, so the far horizon and ridges
  // would be drawn through the dust. It fades where the line of sight crosses the mass.
  const MASKS = 2;
  const shown = new Set();
  let mask = null;
  const MASK_GLSL = `uniform int uSpoutN; uniform vec4 uSpoutA[${MASKS}]; uniform vec4 uSpoutB[${MASKS}];
    // A: centre and radius of the mass. B: way from the eye (x, z), height, strength.
    float spoutCover(vec3 eye, vec3 p){
      vec3 rd = p - eye; float len = length(rd.xz); vec2 dir = rd.xz / max(len, 1e-3);
      float cover = 0.0;
      for (int i = 0; i < ${MASKS}; i++) {
        if (i >= uSpoutN) break;
        vec4 A = uSpoutA[i], B = uSpoutB[i];
        vec2 o = A.xz - eye.xz;
        float t = dot(o, dir), miss = length(o - dir * t);
        float inside = 1.0 - smoothstep(A.w * 0.7, A.w * 1.5, miss);
        // Only what lies behind the body of the dust.
        float behind = smoothstep(0.0, A.w * 0.8, len - t);
        float y = (eye.y + rd.y * clamp(t / max(len, 1e-3), 0.0, 1.0) - A.y) / B.z;
        float tall = smoothstep(-0.6, -0.1, y) * (1.0 - smoothstep(0.6, 1.1, y));
        cover = max(cover, inside * behind * tall * B.w);
      }
      return cover;
    }
`;
  /** Patched in once, as the pass is built, so that no shader is compiled when a funnel opens. */
  function occlusion(pass) {
    const m = pass && pass.gtaoMaterial, at = 'gl_FragColor = FRAGMENT_OUTPUT;', main = 'void main()';
    if (!m || !m.fragmentShader.includes(at) || !m.fragmentShader.includes(main) || !m.uniforms.cameraWorldMatrix) return;
    mask = { n: { value: 0 }, a: { value: new Float32Array(MASKS * 4) }, b: { value: new Float32Array(MASKS * 4) } };
    m.uniforms.uSpoutN = mask.n; m.uniforms.uSpoutA = mask.a; m.uniforms.uSpoutB = mask.b;
    m.fragmentShader = m.fragmentShader.replace(main, MASK_GLSL + main).replace(at,
      'if (uSpoutN > 0) ao = mix(ao, 1.0, spoutCover(cameraWorldMatrix[3].xyz, (cameraWorldMatrix * vec4(viewPos, 1.0)).xyz));\n' + at);
    m.needsUpdate = true;
    fillMask();
  }
  function fillMask() {
    if (!mask) return;
    let i = 0;
    for (const S of shown) {
      if (i >= MASKS) break;
      const C = S.U.uC.value, M = S.U.uM.value, E = S.U.uE.value;
      mask.a.value.set([C.x, C.y, C.z, C.w * 1.15], i * 4);
      mask.b.value.set([E.x, E.y, M.x, Math.min(1, M.y * 1.6)], i * 4);
      i++;
    }
    mask.n.value = i;
  }
  function show(S, on) {
    if (on) shown.add(S); else if (!shown.delete(S)) return;
    fillMask();
  }

  function dispose(S) {
    show(S, false);
    S.group.removeFromParent();
    S.mass.material.dispose(); S.boil.material.dispose();
  }

  D.FPSandspout = { create, reset, update, burst, dispose, load, occlusion, hide: (S) => show(S, false), ready: () => !!flow, TALL };
})(typeof window !== 'undefined' ? window : globalThis);
