/* global Dune2 */
/**
 * A gust of wind seen from the ornithopter, the counterpart of gust.js in the tank view.
 * Streamers, plumes and gusts come from a generated texture (assets/fp/gust_air.jpg).
 *
 * Broad gusts travel across the desert with clear ground between them. Inside each, families
 * of short sand streamers run over the ground and a looser body of dust rides a few metres
 * above. The ground decides how much moves: most over open sand and dune crests, little over
 * rock beyond what blows in from upwind, none over buildings. Spice stays largely clear, and
 * what crosses it carries its colour. From high up fewer gusts show. Everything is lit by the flight's own sun and sky
 * and darkens in the shadows of hulls and buildings.
 *
 * One mesh in weather.group, there only during a flight. It reads the terrain's own fields
 * and leaves the ground shader alone. Other weather keeps weather.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let sandTex = null, asked = false;
  function load(THREE, tries = 0) {
    if ((asked && !tries) || typeof document === 'undefined' || !document.baseURI || !THREE || !THREE.TextureLoader) return;
    asked = true;
    new THREE.TextureLoader().loadAsync(new URL('assets/fp/gust_air.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      sandTex = t;
    }, () => { if (tries < 4) setTimeout(() => load(THREE, tries + 1), 500 * (tries + 1)); }); // Until then the shared look stays.
  }

  // Strength of the streamers, brightness, strength of the lifted dust, threshold of gusts.
  const TUNE = [1.45, 1.02, 1.0, 0.8];
  // Brightness under grey sky, forward glow, sky light, rise of that threshold from high up.
  const TUNE2 = [1.15, 0.9, 1.0, 0.02];
  const CELLS = 96, STEP = 7.5, HALF = (CELLS * STEP) / 2;
  const LIFT = 4.0; // metres at which the lifted dust rides
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;

  /** How strongly sand is driven. Only an ordinary gust counts; a storm keeps its own build-up. */
  function level(s) {
    if (!s || s.kind !== 'wind' || s.storm > 0 || s.rain > 0) return 0;
    return smooth(0.02, 0.8, s.wind || 0) * (1 - 0.7 * smooth(0.2, 0.8, s.wet || 0));
  }
  /** Share of loose sand the ground gives up. gap: rock above sand in metres; scree, cliff, crest 0..1. */
  function supply(gap, scree, cliff, crest) {
    const rock = smooth(-0.6, 0.3, gap), hard = smooth(0.1, 0.4, cliff);
    return mix(1, 0.6, smooth(0.2, 0.7, scree)) * mix(1, 0.22, rock) * (1 - hard) * mix(0.85, 1.35, crest * (1 - rock));
  }
  /** How far out moving sand is drawn from an eye `h` metres up. */
  const reach = (h) => Math.min(HALF - STEP * 2, 200 + Math.max(0, h) * 1.6);
  /** Where the carpet is centred: ahead of the eye, further the higher it is. */
  const ahead = (h) => Math.min(reach(h) * 0.62, 60 + Math.max(0, h) * 1.3);

  /** Ground kept clear of blown sand under and around buildings, one byte per 5 m. */
  const MASK = 2;
  function clearings(map, buildings, out) {
    const w = map.width * MASK, h = map.height * MASK;
    out = out || new Uint8Array(w * h);
    out.fill(255);
    const R = 3;
    for (const b of buildings || []) {
      if (!b || b.hp <= 0 || b.tileX == null) continue;
      const x0 = b.tileX * MASK, y0 = b.tileY * MASK, x1 = x0 + (b.tileW || 1) * MASK, y1 = y0 + (b.tileH || 1) * MASK;
      const floor = b.type === 'concrete' ? 0.35 : 0;
      for (let j = Math.max(0, y0 - R); j < Math.min(h, y1 + R); j++) for (let i = Math.max(0, x0 - R); i < Math.min(w, x1 + R); i++) {
        const dx = Math.max(x0 - i - 0.5, i + 0.5 - x1, 0), dy = Math.max(y0 - j - 0.5, j + 0.5 - y1, 0);
        const v = Math.round(255 * mix(floor, 1, smooth(0, R, Math.hypot(dx, dy))));
        if (v < out[j * w + i]) out[j * w + i] = v;
      }
    }
    return out;
  }

  // uK: level, clock, reach. uW: wind xz, drift along the wind, eye height. uC: centre of the carpet xz, centre of its fade xz.
  const HEAD = `uniform sampler2D sand; uniform sampler2D flow; uniform vec4 uK; uniform vec4 uW; uniform vec4 uC; uniform vec4 uTune; uniform vec4 uTune2;
    uniform sampler2D tRel; uniform sampler2D tF; uniform sampler2D tG; uniform sampler2D tMap; uniform sampler2D tOpen; uniform sampler2D tVeil;
    uniform vec4 uField; uniform vec2 uMap; uniform float uVeil; uniform vec4 uPits[4];
    uniform vec3 sunDir; uniform vec3 key; uniform vec3 sky; uniform float sunK; uniform vec3 albedo; uniform vec3 fogCol; uniform vec4 airK;
    vec2 fu(vec2 p){ return ((p / uField.z + uField.w) * 8.0) / uField.xy; }
    vec2 windQ(vec2 p){ return vec2(dot(p, uW.xy), dot(p, vec2(-uW.y, uW.x))); }
    vec2 windW(vec2 q){ return uW.xy * q.x + vec2(-uW.y, uW.x) * q.y; }
    // Travelling gusts: fronts drawn out across the wind, shared by streamers and lifted dust.
    float gustAt(vec2 q){
      float a = textureLod(sand, vec2((q.x - uW.z * 0.85) / 200.0, q.y / 220.0) + 0.13, 4.0).b;
      float b = textureLod(sand, vec2((q.x - uW.z * 0.7) / 790.0, q.y / 710.0) + 0.61, 4.0).b;
      float g = a * 0.88 + b * 0.12;
      // As the wind rises the strongest gusts carry sand first. From high up fewer of them show.
      float th = mix(1.08, uTune.w - 0.03 * (1.0 - smoothstep(20.0, 40.0, uW.w)) + uTune2.w * smoothstep(40.0, 110.0, uW.w) + 0.03 * smoothstep(110.0, 220.0, uW.w), uK.x);
      return smoothstep(th - 0.1, th + 0.1, g);
    }
    float supplyAt(vec2 p){
      vec2 u = fu(p);
      float gap = textureLod(tRel, u, 2.0).g, scree = textureLod(tF, u, 2.0).g;
      vec2 G = textureLod(tG, u, 2.0).rg;
      float rock = smoothstep(-0.6, 0.3, gap);
      return mix(1.0, 0.6, smoothstep(0.2, 0.7, scree)) * mix(1.0, 0.22, rock) * (1.0 - smoothstep(0.1, 0.4, G.x)) * mix(0.85, 1.35, G.y * (1.0 - rock));
    }`;

  const VERT = `${HEAD}
    varying vec3 vW; varying vec4 vG; varying vec3 vL;
    void main(){
      vec2 p = uC.xy + position.xz * ${STEP.toFixed(2)};
      vec4 RL = textureLod(tRel, fu(p), 1.0);
      vW = vec3(p.x, RL.r + 0.35, p.y);
      vec2 q = windQ(p);
      float here = supplyAt(p), up1 = supplyAt(p - uW.xy * 14.0), up2 = supplyAt(p - uW.xy * 34.0);
      // Sand blown in from upwind carries on a while over rock, and takes a while to gather again past it.
      float feed = max(here * mix(0.6, 1.0, clamp(up1, 0.0, 1.0)), max(up1 * 0.6, up2 * 0.35));
      feed = min(feed, 1.1);
      float open = textureLod(tOpen, p / uMap, 0.0).r;
      vec2 e = min(p, uMap - p);
      open *= smoothstep(4.0, 40.0, min(e.x, e.y));
      for (int i = 0; i < 4; i++) if (uPits[i].z > 0.0) open *= smoothstep(1.2, 2.6, length(p - uPits[i].xy) / uPits[i].z);
      float edge = 1.0 - smoothstep(uK.z * 0.6, uK.z, length(p - uC.zw));
      float spice = max(textureLod(tMap, p / uMap, 0.0).r, textureLod(tMap, (p - uW.xy * 12.0) / uMap, 0.0).r * 0.8);
      spice = max(spice, max(textureLod(tMap, (p + uW.xy * 8.0) / uMap, 0.0).r, max(textureLod(tMap, (p + vec2(-uW.y, uW.x) * 8.0) / uMap, 0.0).r, textureLod(tMap, (p - vec2(-uW.y, uW.x) * 8.0) / uMap, 0.0).r)) * 0.8);
      float sp = smoothstep(0.03, 0.25, spice);
      open *= mix(1.0, 0.12, sp);
      float veil = uVeil > 0.0 ? textureLod(tVeil, p / uMap, 0.0).r * uVeil : 0.0;
      vG = vec4(gustAt(q) * feed, open * edge * (1.0 - 0.6 * veil), sp, gustAt(q - vec2(6.0, 0.0)) * min(max(feed, up2 * 0.6), 1.1));
      // Light on the ground beneath, so that the sand follows the lie of the dunes.
      vec2 bn = textureLod(tRel, fu(p), 3.0).ba;
      vec3 n = normalize(vec3(bn.x, sqrt(max(0.05, 1.0 - dot(bn, bn))), bn.y));
      float sway = (textureLod(sand, vec2((q.x - uW.z * 0.4) / 300.0, q.y / 200.0) + 0.71, 6.0).b - 0.5) * 3.0;
      vL = vec3(max(dot(n, sunDir), 0.0), sway, veil);
      // Tested for depth a little nearer the eye, so that rises between vertices cut no edge.
      vec3 to = cameraPosition - vW; float d = length(to);
      vec3 w = vW + to / max(d, 1e-3) * min(d * 0.3, 0.5 / max(to.y / max(d, 1e-3), 0.12));
      gl_Position = uK.x > 0.0 ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;

  const FRAG = `${HEAD}
    uniform highp sampler2D shW; uniform mat4 shWM; uniform float shOn;
    varying vec3 vW; varying vec4 vG; varying vec3 vL;
    float shD(vec2 uv){ return dot(textureLod(shW, uv, 0.0), vec4(1.0, 1.0 / 256.0, 1.0 / 65536.0, 1.0 / 16777216.0) * (255.0 / 256.0)); }
    float sunlit(vec3 p){
      if (shOn < 0.5) return 1.0;
      vec3 c = (shWM * vec4(p, 1.0)).xyz; vec2 e = abs(c.xy - 0.5) * 2.0; float m = max(e.x, e.y);
      if (m > 0.98) return 1.0;
      float z = c.z - 0.0008, r = 0.0022;
      float l = 0.25 * (step(z, shD(c.xy + vec2(r, r * 0.4))) + step(z, shD(c.xy - vec2(r, r * 0.4))) + step(z, shD(c.xy + vec2(-r * 0.4, r))) + step(z, shD(c.xy + vec2(r * 0.4, -r))));
      return mix(l, 1.0, smoothstep(0.75, 0.98, m));
    }
    const vec2 S1 = vec2(160.0, 90.0), S2 = vec2(90.0, 54.0), S3 = vec2(150.0, 125.0);
    vec2 dustUv(vec2 q){ return vec2((q.x - uW.z * 1.0) / S3.x, q.y / S3.y) + vec2(0.29, 0.53); }
    void main(){
      vec2 q = windQ(vW.xz);
      vec2 dx = dFdx(q), dy = dFdy(q);
      float drive = vG.x, fade = vG.y, lift = vG.w;
      if (max(drive, lift) * fade < 0.004) discard;
      vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
      float down = max(-V.y, 0.1);
      vec2 vq = windQ(V.xz) / max(down, 0.22);
      float foot = max(length(dx), length(dy));
      float high = smoothstep(45.0, 110.0, uW.w);
      // Seen along the wind, streaks would converge into stripes, so softer patches take over.
      float along = smoothstep(0.6, 0.95, abs(vq.x) / max(length(vq), 1e-3)) * (1.0 - smoothstep(0.5, 0.85, down));

      // Streamers over the ground, at two scales that run at different speeds.
      float sway = vL.y * (1.0 - high);
      vec2 a1 = vec2((q.x - uW.z * 0.7) / S1.x, (q.y + sway) / S1.y);
      vec2 a2 = vec2((q.x - uW.z * 0.9) / S2.x, (q.y - sway * 0.5) / S2.y) + vec2(0.17, 0.63);
      vec2 t1 = textureGrad(sand, a1, dx / S1 * 1.2, dy / S1 * 1.2).rg;
      vec2 t2 = textureGrad(sand, a2, dx / S2 * 1.2, dy / S2 * 1.2).rg;
      float fine = 1.0 - smoothstep(0.6, 2.0, foot);
      float streak = t1.x * 1.05 + mix(0.2, t2.x, fine) * 0.6;
      float patchy = t1.y * 0.85 + mix(0.2, t2.y, fine) * 0.55 + t1.x * 0.4;
      float raw = mix(streak, patchy, max(along * 0.75, high * 0.3));
      // Weak drive leaves only the hearts of the streamers.
      float s = clamp((raw - 0.56 + 0.58 * drive) * mix(2.1, 1.6, high), 0.0, 1.0) * smoothstep(0.0, 0.6, drive);
      float graze = mix(1.05, 0.95, smoothstep(0.12, 0.7, down));
      float on = fade * smoothstep(0.0, 0.35, uK.x) * mix(0.65, 1.0, smoothstep(12.0, 45.0, dist)) * mix(1.0, 0.75, smoothstep(1.2, 3.5, foot)) * mix(1.0, 0.75, smoothstep(110.0, 230.0, uW.w));
      float a1v = (1.0 - exp(-s * 0.62 * graze * uTune.x)) * on * mix(1.0, 0.85, along);

      // Looser dust riding above in two layers, each read where the line of sight crosses it.
      float gate = smoothstep(0.35, 0.95, lift);
      vec2 gx = dx / S3 * 1.3 + vec2(0.004, 0.0), gy = dy / S3 * 1.3 + vec2(0.0, 0.004);
      vec2 sq = windQ(sunDir.xz) / max(sunDir.y, 0.3);
      float a2v = 0.0, form = 0.0;
      if (gate > 0.0) {
        vec2 u3 = dustUv(q - vq * ${LIFT.toFixed(1)}), u4 = dustUv(q - vq * ${(LIFT * 0.5).toFixed(1)});
        float d3 = textureGrad(sand, u3, gx, gy).g;
        float d4 = textureGrad(sand, u4 * 1.6 + vec2(0.37 - uW.z * 0.003, 0.11), gx * 1.6, gy * 1.6).g;
        float f3 = (textureGrad(flow, u3 * 1.5, gx * 2.0, gy * 2.0).r - 0.5) / 0.17;
        float occ = textureGrad(sand, u3 + sq * 5.0 / S3, gx * 3.0, gy * 3.0).g;
        form = clamp((d3 - occ) * 5.0 + f3 * 0.25 + (d4 - 0.25) * 1.2, -1.0, 1.5);
        float dens = gate * clamp(d3 * (1.0 + 0.25 * f3) * (0.7 + 1.3 * d4) + 0.15 * d4, 0.0, 1.0);
        a2v = (1.0 - exp(-dens * 0.6 * graze * uTune.z)) * on;
      }
      float a = 1.0 - (1.0 - a1v) * (1.0 - a2v);
      if (a < 0.004) discard;

      float lit = sunlit(vW);
      a1v *= mix(0.6, 1.0, lit); a2v *= mix(0.75, 1.0, lit);
      a = 1.0 - (1.0 - a1v) * (1.0 - a2v);
      vec3 alb = mix(albedo, vec3(0.52, 0.19, 0.07), vG.z * 0.9);
      float gain = uTune.y * mix(uTune2.x, 1.0, sunK);
      // Airborne grains catch more of a low sun than the ground does, and never read darker than it.
      float nl = mix(vL.x, max(sunDir.y, 0.3), 0.6) + 0.12 * sunK;
      vec3 c1 = alb * (sky + key * nl * lit) * mix(1.08, mix(1.36, 1.26, high), smoothstep(0.05, 0.9, s)) * gain;
      vec3 c2 = alb * (sky * 1.1 + key * (max(sunDir.y, 0.3) + 0.16 * sunK) * mix(0.25, 1.0, lit)) * 1.2 * exp(mix(0.08, 0.12, sunK) * form) * gain;
      vec3 c = (c1 * a1v * (1.0 - a2v) + c2 * a2v) / max(a, 1e-4);
      // Low sunlight thrown forward through airborne sand.
      float f = max(dot(normalize(V.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0);
      c += key * (pow(f, 4.0) * 0.10 + pow(max(dot(V, sunDir), 0.0), 8.0) * 0.25) * sunK * lit * uTune2.y * (1.0 - 0.5 * a);
      c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * 0.8, vL.z * 0.5);
      float thin = mix(1.0, 0.6, smoothstep(40.0, 260.0, cameraPosition.y));
      float dd = dist * thin, k = airK.x * dd;
      float fog = 1.0 - exp(-(k * k + airK.y * dd));
      c = mix(c, fogCol, fog);
      gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor = vec4(gl_FragColor.rgb * a, a);
    }`;

  function carpet(THREE) {
    const M = CELLS, pos = new Float32Array((M + 1) * (M + 1) * 3), idx = [];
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

  let kit = null;
  function build(THREE) {
    if (kit) return kit;
    const v4 = () => ({ value: new THREE.Vector4(0, 0, 0, 0) }), v3 = () => ({ value: new THREE.Vector3() }), t = () => ({ value: null });
    const U = {
      sand: t(), flow: t(), tRel: t(), tF: t(), tG: t(), tMap: t(), tOpen: t(), tVeil: t(), shW: t(),
      uK: v4(), uW: { value: new THREE.Vector4(1, 0, 0, 0) }, uC: v4(), uTune: { value: new THREE.Vector4(...TUNE) }, uTune2: { value: new THREE.Vector4(...TUNE2) },
      uField: v4(), uMap: { value: new THREE.Vector2(1, 1) }, uVeil: { value: 0 }, uPits: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, key: v3(), sky: v3(), sunK: { value: 1 }, albedo: v3(), fogCol: v3(), airK: v4(),
      shWM: { value: new THREE.Matrix4() }, shOn: { value: 0 },
    };
    const mesh = new THREE.Mesh(carpet(THREE), new THREE.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }));
    mesh.name = 'air-gust'; mesh.frustumCulled = false; mesh.renderOrder = 1.05; mesh.visible = false;
    // The shadow map is drawn before this, so its matrix holds for this frame.
    mesh.onBeforeRender = (renderer, scene) => {
      const L = ctx && ctx.sun, m = L && scene === ctx.scene && renderer.shadowMap.enabled && L.castShadow && L.shadow.map;
      U.shW.value = m ? m.texture : null;
      if (m) U.shWM.value = L.shadow.matrix;
      U.shOn.value = m ? 1 : 0;
      if (!(D.FPPrelink && D.FPPrelink.walking)) kit.warmed = true;
    };
    return (kit = { U, mesh, warmed: false, look: new THREE.Vector3(), mask: null, maskOf: null });
  }

  let ctx = null, fadeIn = 1, late = false, sig = -1, lookIn = 0, ground = null;

  function tendMask(dt) {
    if ((lookIn -= dt) > 0) return;
    lookIn = 1;
    const { game, world } = ctx, B = game.buildings || [];
    let s = B.length;
    for (const b of B) if (b.hp > 0) s = (s * 31 + b.tileX * 131 + b.tileY * 7 + 1) % 1000000007;
    if (s === sig) return;
    sig = s;
    const T = kit.mask.image;
    clearings(world.map, B, T.data);
    kit.mask.needsUpdate = true;
  }

  const api = {
    level, supply, reach, ahead, clearings, LIFT,
    off: false, // true hands gusts back to the shared look
    ready: () => !!(sandTex && D.FPHaboob && D.FPHaboob.textures()) && !api.off,
    /** A stand-in to compile ahead of the first flight. */
    probe(THREE) {
      load(THREE);
      const K = build(THREE);
      return new THREE.Mesh(K.mesh.geometry, K.mesh.material);
    },
    /** ctx: { game, world, scene, camera, weather, sun, hemi, dir } */
    enter(THREE, c) {
      if (!c.weather || !c.world || !c.world.U) return;
      load(THREE);
      const K = build(THREE), U = K.U, W = c.world.U, map = c.world.map;
      ctx = Object.assign({ THREE }, c);
      for (const k of ['tRel', 'tF', 'tG', 'tMap', 'tVeil']) U[k].value = W[k].value;
      U.uField.value.copy(W.uField.value); U.uMap.value.copy(W.uMap.value); U.albedo.value.copy(W.uSand.value);
      if (K.maskOf !== map) {
        if (K.mask) K.mask.dispose();
        K.mask = new THREE.DataTexture(new Uint8Array(map.width * map.height * MASK * MASK), map.width * MASK, map.height * MASK, THREE.RedFormat, THREE.UnsignedByteType);
        K.mask.magFilter = K.mask.minFilter = THREE.LinearFilter;
        K.mask.unpackAlignment = 1;
        K.maskOf = map;
      }
      U.tOpen.value = K.mask;
      sig = -1; lookIn = 0; fadeIn = 1; late = false; ground = null;
      U.uK.value.x = 0;
      K.mesh.visible = !K.warmed;
      c.weather.group.add(K.mesh);
    },
    /** Returns how much of the gust this layer has taken over: 0 when it stands aside. */
    update(s, cam, active, dt) {
      if (!ctx) return 0;
      const K = kit, U = K.U;
      const k = active ? level(s) : 0;
      const H = D.FPHaboob && D.FPHaboob.textures(ctx.THREE);
      if (active && !(sandTex && H) && k > 0.2) late = true;
      if (k <= 0.002 || !api.ready()) {
        U.uK.value.x = 0;
        // Drawn once with nothing to show, so that the first gust compiles no shader.
        K.mesh.visible = !!active && !K.warmed && !api.off;
        if (k <= 0.002) late = false;
        return 0;
      }
      dt = dt || 0;
      if (late) { late = false; fadeIn = 0; }
      fadeIn = Math.min(1, fadeIn + dt / 1.5);
      tendMask(dt);
      const W = ctx.world.U;
      U.uVeil.value = W.uVeil.value; U.sunDir.value.copy(W.uSun.value); U.fogCol.value.copy(W.uAir.value); U.airK.value.copy(W.uAirK.value);
      if (W.uPA) for (let i = 0; i < 4; i++) U.uPits.value[i].copy(W.uPA.value[i]);
      K.mesh.visible = true;
      U.sand.value = sandTex; U.flow.value = H.flow;

      const g = ctx.world.ground.heightAt(cam.x, cam.z);
      ground = ground == null || Math.abs(g - ground) > 30 ? g : ground + (g - ground) * (1 - Math.exp(-dt * 2));
      const h = Math.max(2, cam.y - ground);
      ctx.camera.getWorldDirection(kit.look);
      const l = Math.hypot(kit.look.x, kit.look.z) || 1;
      // Looking steeply down, the carpet centres nearer the eye.
      const seen = (h / Math.max(0.2, -kit.look.y)) * l;
      // Through the zoomed sight it centres on what is looked at.
      const sight = smooth(2, 4, ctx.camera.projectionMatrix.elements[5]);
      const far = mix(Math.min(ahead(h), seen * 1.3 + 20), Math.min(seen, 700), sight);
      const cx = cam.x + (kit.look.x / l) * far, cz = cam.z + (kit.look.z / l) * far;
      U.uC.value.set(Math.round(cx / STEP) * STEP, Math.round(cz / STEP) * STEP, cx, cz);
      U.uK.value.set(k * fadeIn, (s.clock || 0) % 3000, reach(h), 0);
      U.uW.value.set(s.dir.x, s.dir.y, s.travel.x * s.dir.x + s.travel.y * s.dir.y, h);

      const M = D.FP.command.mood(), mk = M.k || 0, sun = ctx.sun, hemi = ctx.hemi;
      U.sunK.value = M.mood.glowStrength != null ? M.mood.glowStrength : 1 - mk;
      const kd = sun.intensity / Math.PI;
      U.key.value.set(sun.color.r * kd, sun.color.g * kd, sun.color.b * kd);
      const amb = (hemi.intensity / Math.PI) * mix(AMB[0], AMB[1], mk) * U.uTune2.value.z;
      U.sky.value.set(hemi.color.r * amb * AMBT[0], hemi.color.g * amb * AMBT[1], hemi.color.b * amb * AMBT[2]);
      return fadeIn;
    },
    hide() { if (kit) { kit.mesh.visible = false; kit.U.uK.value.x = 0; } },
    leave() {
      if (!ctx) return;
      api.hide();
      ctx.weather.group.remove(kit.mesh);
      for (const k of ['shW', 'tRel', 'tF', 'tG', 'tMap', 'tVeil']) kit.U[k].value = null;
      ctx = null;
    },
    debug: () => kit,
  };
  const AMB = [2.4, 1.6], AMBT = [1.04, 1, 0.95];
  D.AirGust = api;
})(typeof window !== 'undefined' ? window : globalThis);
