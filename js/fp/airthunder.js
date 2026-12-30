/* global Dune2 */
/**
 * The thunderstorm seen from the ornithopter. It shares the photographed storm deck and the forked
 * channels of the tank view (thunder.js). Here the deck sits on the foot of the ranges and sinks with
 * them as the craft climbs, draws nearer overhead and slides slowly past in flight. Strikes stand in
 * the world: the nearer ones reach the desert in front of the ranges, the farthest fall behind them.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const NODES = 10, MAX = 4000;
  // Gain and contrast of the deck, strength of the far rain shafts, strength of the light inside the cloud.
  const TUNE = [1.46, 1.25, 0.55, 0.42];
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // uK: cover, turn of the deck, clock, strength of the whole layer.
  // uFrom: the way the storm comes from (xy), how far it has come (z), warmth of the evening (w).
  // uFly: dip of the ranges' foot (x), squeeze of the deck toward the horizon (y), size of a pixel (z), share of the deck's parallax (w).
  // uOff: where the eye is under the deck, in deck heights.
  // uAt: foot of the strike from the eye (xyz) and meters per unit of its frame (w). uFwd, uSide: its frame; w holds the light in the cloud and the glow.
  const FRAME = `uniform vec4 uAt; uniform vec4 uFwd; uniform vec4 uSide;`;
  const SKY_VERT = `varying vec3 vDir;
    void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`;
  const SKY_FRAG = `uniform sampler2D deck; uniform sampler2D noise; uniform vec4 uK; uniform vec4 uFrom; uniform vec3 uMurk; uniform vec3 uAir;
    uniform vec4 uFly; uniform vec2 uOff; uniform vec4 uLobe[3]; uniform vec4 uTune; ${FRAME}
    varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir);
      float dip = uFly.x;
      float h = d.y - dip; // above the foot of the ranges
      // The air lies along the foot of the ranges, deeper when seen from high up.
      float far = 1.0 - smoothstep(0.0, 0.12 - 0.4 * dip, h);
      far = far * far * (3.0 - 2.0 * far);
      vec3 col = uAir;
      float a = 1.0;
      if (far < 1.0) {
        float y = clamp(d.y - dip * (1.0 - smoothstep(dip, 0.4, d.y)), 0.0, 1.0);
        vec2 hz = d.xz / max(length(d.xz), 1e-4);
        // The deck is a ceiling: flying under it shifts the cloud overhead more than the cloud far off.
        float slope = y / sqrt(max(1.0 - y * y, 1e-3));
        vec2 P = hz / max(slope, 0.03) + uOff * uFly.w;
        float r = max(length(P), 1e-3);
        float el = atan(1.0 / r) / 1.5707963;
        el = mix(asin(y) / 1.5707963, el, smoothstep(0.02, 0.08, slope));
        // Nearer the ceiling, more of its cloud is drawn down into the low sky the chase camera sees.
        float e2 = el * (1.0 + uFly.y * (1.0 - el));
        float az = atan(P.y, P.x) / 6.2831853;
        vec2 uv = vec2(az + 0.5 + uK.y, clamp(e2, 0.002, 0.998));
        float lod = max(log2(uFly.z * (1.0 + uFly.y) * 652.0), 0.0);
        float L = textureLod(deck, uv, lod).r * 4.0;
        float B = textureLod(deck, uv, 5.0).r * 4.0;
        // Even out the broadest differences between headings and bring out the billows.
        float W = textureLod(deck, uv, 8.0).r * 4.0;
        float even = mix(1.0, 1.0 / max(W, 0.5), 0.6);
        float k = pow(max(L * even, 0.02), uTune.y);
        // The darkest bellies keep some light, and the brightest breaks roll off.
        k = (0.14 + 0.88 * k) * (1.0 + clamp((L - B) * 0.25, -0.15, 0.25));
        // Broad masses of heavier and lighter cloud across the deck.
        float mass = textureLod(noise, P * 0.07 + vec2(0.21, 0.63), 3.0).r;
        k *= mix(1.0, 0.72 + 0.56 * smoothstep(0.25, 0.75, mass), smoothstep(0.04, 0.16, slope));
        k = (k < 1.5 ? k : 1.5 + (k - 1.5) * 0.45) * uTune.x * mix(1.0, 0.93, smoothstep(0.3, 0.8, y));
        float thin = smoothstep(0.6, 1.7, L * even);
        vec3 tint = mix(vec3(0.93, 0.98, 1.1), vec3(1.07, 1.01, 0.93), thin);
        col = uMurk * k * tint;
        col *= mix(vec3(1.0), vec3(1.1, 1.0, 0.9), uFrom.w * thin * (1.0 - smoothstep(0.1, 0.5, y)));

        // Shafts of rain under the far cloud, behind the ranges.
        float az0 = atan(d.z, d.x) / 6.2831853;
        float hh = max(h, 0.0);
        float shaft = textureLod(noise, vec2(az0 * 2.0 + hh * 0.12 + uK.z * 0.0006, 0.31), 1.0).r;
        float comb = textureLod(noise, vec2((az0 * 6.0 + hh * 0.35) * 5.0, (hh * 0.5 + uK.z * 0.004) * 0.6), 1.5).r;
        float fall = (1.0 - smoothstep(0.06, 0.26 + 0.12 * shaft, hh)) * smoothstep(0.42, 0.75, shaft);
        col = mix(col, uAir * (0.85 + 0.5 * comb), fall * uTune.z * (0.6 + 0.6 * comb));
        col = mix(col, uAir, far);

        if (uFrom.z < 1.0) {
          vec2 q = d.xz / (y + 0.35);
          float lead = dot(q, uFrom.xy) * 0.25;
          float rag = textureLod(noise, q * 0.12 + 0.17, 3.0).r - 0.5;
          float order = clamp(0.5 - lead + rag * 0.3 + (B - 1.0) * 0.3, 0.0, 1.0);
          float edge = smoothstep(0.0, 1.0, clamp((uFrom.z * 2.0 - order), 0.0, 1.0));
          a = mix(uK.x, edge, 0.55 * (1.0 - far));
          col *= 1.0 + 0.25 * (1.0 - uK.x);
        }

        if (uFwd.w > 0.001) {
          vec3 lit = vec3(0.0);
          float f = dot(d, uFwd.xyz);
          if (f > 0.05) {
            vec3 o = d * (dot(uAt.xyz, uFwd.xyz) / f) - uAt.xyz;
            vec2 p = vec2(dot(o, uSide.xyz), o.y) / uAt.w;
            float inner = 0.0;
            vec2 warp = (textureLod(noise, p * 0.9 + uLobe[1].xy * 3.0, 2.0).rb - 0.5) * 0.16;
            for (int i = 0; i < 3; i++) {
              vec2 q = (p + warp - uLobe[i].xy) * vec2(0.7, 1.5) / uLobe[i].z;
              float q2 = dot(q, q);
              inner += uLobe[i].w * (0.75 * exp(-q2 * 2.2) + 0.25 * exp(-q2 * 0.5));
            }
            float rim = clamp((L - B) * 2.0, -0.4, 1.2);
            float pass = clamp(0.3 + 0.6 * L * sqrt(L) + rim * 0.9, 0.2, 2.0);
            lit += vec3(0.66, 0.7, 1.0) * inner * pass * smoothstep(0.03, 0.16, hh) * uFwd.w * smoothstep(0.05, 0.4, f) * uTune.w;
          }
          lit += vec3(0.62, 0.7, 1.0) * 0.045 * uFwd.w * (0.3 + L) * (1.0 - far * 0.7);
          col += lit;
          a = max(a, min(1.0, dot(lit, vec3(1.5))));
        }
      }
      gl_FragColor = vec4(col, a * uK.w);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // uGlow: light of the main channel, the branches and a second channel; height at which it leaves the cloud.
  // uFoot: where the channel meets the ground (x), whether it does (y), how far the glow's depth is drawn in (z), reach of the glow card (w).
  const PLACE = `${FRAME} uniform vec4 uGlow; uniform vec4 uFoot;
    vec4 place(vec2 p, float pull){
      vec3 w = uAt.xyz + (uSide.xyz * p.x + vec3(0.0, p.y, 0.0)) * uAt.w;
      return projectionMatrix * vec4(mat3(viewMatrix) * w * pull, 1.0);
    }`;
  const BOLT_VERT = `attribute vec4 seg; attribute vec4 look; uniform float px; ${PLACE}
    varying vec2 vP; varying vec3 vL; varying float vLen; varying float vY;
    void main(){
      float pix = px / projectionMatrix[1][1] * max(dot(uAt.xyz, uFwd.xyz), 50.0) / uAt.w;
      vec2 a = seg.xy, b = seg.zw, ab = b - a;
      float len = max(length(ab), 1e-6); vec2 ax = ab / len, nx = vec2(-ax.y, ax.x);
      float core = max(look.x * 0.0012, pix * 0.75);
      float halo = core * 3.2 + pix * 1.5;
      float reach = halo * 2.2;
      vec2 l = vec2(mix(-reach, len + reach, position.x), position.y * reach);
      vec2 p = a + ax * l.x + nx * l.y;
      float power = look.z < 0.5 ? uGlow.x : look.z < 1.5 ? uGlow.y : uGlow.z;
      float thin = clamp(look.x * 0.0012 / core, 0.5, 1.0);
      vP = l; vLen = len; vY = p.y;
      vL = vec3(core, halo, look.y * power * thin);
      gl_Position = vL.z > 0.002 ? place(p, 0.97) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const BOLT_FRAG = `uniform vec4 uGlow; uniform vec4 uFoot; varying vec2 vP; varying vec3 vL; varying float vLen; varying float vY;
    float erf1(float x){ float s = sign(x), a = abs(x); float t = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; t *= t; return s - s / (t * t); }
    float line(float r){ return exp(-vP.y * vP.y / (r * r)) * 0.5 * (erf1(vP.x / r) - erf1((vP.x - vLen) / r)); }
    void main(){
      float c = line(vL.x), h = line(vL.y);
      float k = vL.z * (1.0 - smoothstep(uGlow.w - 0.08, uGlow.w + 0.04, vY));
      // It ends where it meets the ground.
      k *= mix(1.0, smoothstep(-0.01, 0.002, vY), uFoot.y);
      vec3 col = vec3(1.0, 0.96, 1.0) * c * 11.0 + vec3(0.6, 0.6, 1.0) * h * 0.45;
      gl_FragColor = vec4(col * k, 1.0);
    }`;

  // Rain and haze around the channel scatter its light, in front of the land as well as the sky.
  const GLOW_VERT = `${PLACE} varying vec2 vP;
    void main(){
      float R = uFoot.w;
      vP = vec2(position.x * R, mix(-R * 0.6, uGlow.w + R * 0.6, position.y * 0.5 + 0.5));
      gl_Position = place(vP, uFoot.z);
    }`;
  const GLOW_FRAG = `uniform sampler2D noise; uniform vec4 uSide; uniform vec4 uGlow; uniform vec4 uFoot; uniform vec4 uNode[${NODES / 2}]; varying vec2 vP;
    float seg(vec2 p, vec2 a, vec2 b){ vec2 ab = b - a; float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0); vec2 o = p - a - ab * t; return dot(o, o); }
    void main(){
      float m = 1e3;
      for (int i = 0; i < ${NODES / 2}; i++) {
        m = min(m, seg(vP, uNode[i].xy, uNode[i].zw));
        if (i < ${NODES / 2 - 1}) m = min(m, seg(vP, uNode[i].zw, uNode[i + 1].xy));
      }
      float r = sqrt(m);
      float comb = textureLod(noise, vec2(vP.x * 5.0 + vP.y * 0.6, vP.y * 0.7), 1.5).r;
      float g = 0.24 * exp(-r * 55.0) + 0.09 * exp(-r * 13.0) + 0.045 * exp(-r * 3.5);
      g *= 0.75 + 0.5 * comb;
      g *= 1.0 - 0.6 * smoothstep(uGlow.w - 0.05, uGlow.w + 0.15, vP.y);
      // Where it lands the wet air and ground flare softly.
      vec2 o = (vP - vec2(uFoot.x, 0.0)) * vec2(1.0, 2.6);
      float s = length(o);
      g += uFoot.y * (0.35 * exp(-s * 70.0) + 0.1 * exp(-s * 16.0) + 0.035 * exp(-s * 5.0));
      float R = uFoot.w;
      g *= (1.0 - smoothstep(R * 0.55, R, abs(vP.x))) * smoothstep(-R * 0.6, -R * 0.25, vP.y) * (1.0 - smoothstep(uGlow.w + R * 0.2, uGlow.w + R * 0.6, vP.y));
      gl_FragColor = vec4(vec3(0.62, 0.66, 1.0) * g * uSide.w, 1.0);
    }`;

  /**
   * Where a strike stands, seen from height `alt` over the ground it hits.
   * Returns { far, behind, top, S }: distance, whether it falls behind the ranges, and the height of
   * its root in units of S meters.
   */
  function site(b, alt, seed) {
    const near = 1 - sat((b.dist - 350) / 1050);
    const j = ((seed % 7) / 7);
    const behind = near < 0.4;
    alt = Math.max(0, alt);
    // From high up strikes stand farther off, so their feet stay out in the distance.
    const far = behind ? 2600 : 620 + (1 - near) * 600 + alt * 1.6;
    const rise = (behind ? 0.21 : 0.16 + 0.06 * near) + j * 0.05;
    const drop = behind ? alt / 2750 + 0.03 : alt / far;
    const top = Math.min(0.75, rise + drop);
    return { far, behind, top, S: far, near };
  }

  /**
   * Grow a strike for the flight view. Its channel is short on screen, so only every other fork off
   * the main channel is kept, with what grows from it, and the foot stands at x = 0.
   */
  function channel(seed, top, grounded) {
    const g = D.FPThunder.grow(seed, top);
    const key = (q) => q[0] + ',' + q[1];
    const trunk = new Set(g.trunk.map(key)), kept = new Set();
    const sx = grounded ? (g.trunk.find((q) => q[1] <= 0) || [0])[0] : 0;
    const paths = [];
    let forks = 0;
    for (const P of g.paths) {
      if (P.kind) {
        const from = key(P.pts[0]);
        if (trunk.has(from)) { if (!P.strong && forks++ % 2) continue; } else if (!kept.has(from)) continue;
        for (const q of P.pts) kept.add(key(q));
      }
      paths.push(Object.assign({}, P, { pts: P.pts.map(([u, v]) => [u - sx, v]) }));
    }
    for (const L of g.lobes) L[0] -= sx;
    return { paths, trunk: paths[0].pts, lobes: g.lobes, R: g.R };
  }

  function create(THREE, group, noise, aim) {
    const K = D.FPThunder;
    const v4 = () => new THREE.Vector4();
    const U = {
      deck: { value: null }, noise: { value: noise }, uK: { value: v4() }, uFrom: { value: v4() },
      uMurk: { value: new THREE.Vector3(...((D.FPRain && D.FPRain.GLOOM) || [0.13, 0.145, 0.17])) }, uAir: { value: new THREE.Vector3(0.13, 0.145, 0.17) },
      uFly: { value: new THREE.Vector4(0, 0.3, 0.0015, 1) }, uOff: { value: new THREE.Vector2() },
      uAt: { value: new THREE.Vector4(1000, 0, 0, 1000) }, uFwd: { value: new THREE.Vector4(1, 0, 0, 0) }, uSide: { value: new THREE.Vector4(0, 0, 1, 0) },
      uLobe: { value: [v4(), v4(), v4()] }, uNode: { value: Array.from({ length: NODES / 2 }, v4) },
      uTune: { value: new THREE.Vector4(...TUNE) }, uGlow: { value: v4() }, uFoot: { value: new THREE.Vector4(0, 1, 0.6, 0.7) }, px: { value: 2 / 900 },
    };
    const buf = new THREE.Vector2();
    const measure = (renderer, scene, camera) => {
      const rt = renderer.getRenderTarget();
      U.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900);
      U.uFly.value.z = U.px.value / camera.projectionMatrix.elements[5];
    };
    const add = (name, geo, mat, order) => {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial(Object.assign({ uniforms: U, transparent: true, depthWrite: false, depthTest: true }, mat)));
      m.name = name; m.frustumCulled = false; m.renderOrder = order; m.visible = false; m.onBeforeRender = measure;
      group.add(m);
      return m;
    };
    const glowMat = { transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true };
    const sky = add('air-thunder-sky', new THREE.SphereGeometry(100, 48, 24), { vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide }, -8);
    const glow = add('air-thunder-glow', new THREE.PlaneGeometry(2, 2), Object.assign({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG }, glowMat), -7.5);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    const segA = new Float32Array(MAX * 4), lookA = new Float32Array(MAX * 4);
    geo.setAttribute('seg', new THREE.InstancedBufferAttribute(segA, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('look', new THREE.InstancedBufferAttribute(lookA, 4).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = 0;
    const bolt = add('air-thunder-bolt', geo, Object.assign({ vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG }, glowMat), -7);

    let shown = null, cur = null, weights = [], on = false, fade = 1, late = false, dome = null, covered = null;

    const world = () => (D.Flyover && D.Flyover.debug ? D.Flyover.debug().world : null);
    function groundAt(terrain, x, z) {
      const W = world();
      if (W && W.map && W.outer && W.outer.heightAt && Math.max(-x, x - W.map.width * 10, -z, z - W.map.height * 10) > 60) return W.outer.heightAt(x, z);
      return terrain.heightAt(x, z);
    }

    function build(b, cam, terrain, facing) {
      const az = b.ahead && facing != null ? facing + b.side : b.any;
      const fx = Math.cos(az), fz = Math.sin(az);
      const seed = b.id * 31 + Math.floor((b.any || 0) * 1000);
      const here = groundAt(terrain, cam.x, cam.z);
      let at = site(b, cam.y - here, seed);
      const x = cam.x + fx * at.far, z = cam.z + fz * at.far;
      const g = at.behind ? cam.y - at.far * (Math.max(0, cam.y) / 2750 + 0.03) : groundAt(terrain, x, z);
      if (!at.behind) at = site(b, cam.y - g, seed);
      const grown = channel(seed, at.top, !at.behind);
      cur = Object.assign(grown, { top: at.top, x, y: g, z, S: at.S, behind: at.behind, near: at.near });
      U.uFwd.value.set(fx, 0, fz, 0);
      U.uSide.value.set(-fz, 0, fx, 0);
      U.uAt.value.w = at.S;
      let n = 0;
      for (const P of cur.paths) {
        const m = P.pts.length - 1;
        // In front of the ranges only the main channel is sure to meet the ground; a second dies away like a branch.
        const strong = P.strong && at.behind;
        const b0 = P.strong && !strong ? 0.5 : P.b0, b1 = P.strong && !strong ? 0.05 : P.b1;
        const dim = P.kind && !strong ? 0.7 : 1;
        let flick = 1;
        for (let i = 0; i < m && n < MAX; i++, n++) {
          const a = P.pts[i], c = P.pts[i + 1], t = (i + 0.5) / m;
          flick += ((0.75 + cur.R() * 0.5) - flick) * 0.3;
          segA.set([a[0], a[1], c[0], c[1]], n * 4);
          const lowK = dim < 1 && !at.behind ? sat(a[1] / (at.top * 0.3)) : 1;
          lookA.set([P.w0 + (P.w1 - P.w0) * t, (b0 + (b1 - b0) * t) * (P.kind ? flick : 0.9 + 0.1 * flick) * dim * lowK, P.kind === 0 ? 0 : strong ? 2 : 1, 0], n * 4);
        }
      }
      geo.instanceCount = n;
      geo.attributes.seg.needsUpdate = geo.attributes.look.needsUpdate = true;
      const T = cur.trunk, pt = (i) => T[Math.round((i / (NODES - 1)) * (T.length - 1))];
      const low = (q) => (at.behind ? q[1] : Math.max(q[1], 0));
      for (let i = 0; i < NODES / 2; i++) { const p = pt(2 * i), q = pt(2 * i + 1); U.uNode.value[i].set(p[0], low(p), q[0], low(q)); }
      const foot = T.find((q) => q[1] <= 0) || T[T.length - 1];
      U.uFoot.value.set(foot[0], at.behind ? 0 : 1, at.behind ? 1 : 0.55, 0.8);
      // Behind the ranges both draw under them; in front, over them and among the land.
      glow.renderOrder = at.behind ? -7.5 : 2.5;
      bolt.renderOrder = at.behind ? -7 : 2.6;
      weights = (b.pulses || [[0, 1]]).map((_, i) => [i ? 0.6 + cur.R() * 0.5 : 1, i ? 0.3 + cur.R() : 0.55, i ? 0.3 + cur.R() : 0.4]);
    }

    function strike(s, cam, terrain, facing) {
      const b = s.bolt, f = s.flash || 0, live = !!b && b.t < 1.6 && f > 0.01;
      bolt.visible = glow.visible = live;
      if (!live) { U.uFwd.value.w = U.uSide.value.w = 0; return; }
      if (b !== shown) { shown = b; build(b, cam, terrain, facing); }
      const dx = cur.x - cam.x, dz = cur.z - cam.z, l = Math.hypot(dx, dz) || 1;
      aim.x = dx / l; aim.z = dz / l;
      U.uAt.value.set(dx, cur.y - cam.y, dz, cur.S);
      const pulses = b.pulses || [[0, 1]];
      const scale = (b.power || 1) * Math.min(1, (s.rain || 0) * 1.5);
      let main = 0, arms = 0, second = 0, gl = 0;
      const lobe = [0, 0, 0];
      pulses.forEach(([t0, k], i) => {
        const t = b.t - t0;
        if (t < 0) return;
        const e = k * Math.exp(-t * 11);
        main = Math.max(main, e);
        gl = Math.max(gl, k * Math.exp(-t * 8));
        arms = Math.max(arms, i === 0 ? Math.exp(-t * 7) : e * 0.12);
        second = Math.max(second, i === 0 ? Math.exp(-t * 8) : e * 0.35);
        const w = weights[i] || weights[0];
        for (let j = 0; j < 3; j++) lobe[j] = Math.max(lobe[j], w[j] * k * Math.exp(-t * 7));
      });
      const ember = 0.07 * Math.exp(-b.t * 3.5);
      // Rain between the eye and a far strike takes some of its light.
      const vis = Math.sqrt(scale) * (0.75 + 0.35 * cur.near);
      U.uGlow.value.set(Math.max(main * 1.2, ember) * vis, arms * vis, second * vis, cur.top);
      U.uSide.value.w = (gl + ember) * scale;
      U.uFwd.value.w = scale * (0.35 + 0.65 * Math.min(1, f / Math.max(scale, 0.01) + 0.3));
      for (let j = 0; j < 3; j++) {
        const L = cur.lobes[j];
        U.uLobe.value[j].set(L[0], L[1] + (j ? 0.06 : 0), L[2], lobe[j] + 0.2 * Math.exp(-b.t * 2.5));
      }
    }

    const flightSky = () => dome && dome.material && dome.material.name === 'fly-sky' && dome.material.uniforms.rain && dome.material.uniforms.uAir;
    function find() {
      if (dome || !group.parent) return dome;
      dome = group.parent.children.find((o) => o.name === 'sky' && o.material && o.material.uniforms) || null;
      if (!dome) return null;
      const before = dome.onBeforeRender;
      dome.onBeforeRender = function (...a) {
        before.apply(this, a);
        if (on && fade >= 1 && flightSky()) dome.material.uniforms.rain.value = 0;
      };
      return dome;
    }

    function cover(m) {
      if (m === covered) return;
      if (covered) covered.visible = true;
      if ((covered = m)) m.visible = false;
    }

    const api = {
      U, sky, bolt, glow,
      off: false,
      ready: () => !!(K && K.deck && K.deck()) && !api.off,
      /** Returns true when this layer draws the sky and the strike. */
      update(s, active, dt, facing, cam, terrain) {
        if (!active) { if (on) api.hide(); return false; }
        const deck = K && K.deck && K.deck();
        if (!deck && s.rain > 0.2) late = true;
        if (!api.ready() || !(s.rain > 0.005) || !find() || !flightSky()) { api.hide(); return false; }
        const su = dome.material.uniforms;
        on = sky.visible = true;
        U.deck.value = deck;
        if (late) { late = false; fade = 0; }
        fade = Math.min(1, fade + (dt || 0) / 1.5);
        const clock = s.clock || 0;
        U.uK.value.set(s.rain, (clock * 0.0008) % 1, clock % 3600, fade);
        U.uFrom.value.set(-s.dir.x, -s.dir.y, s.rain >= 0.999 ? 1 : s.rain, su.blend ? 1 - su.blend.value : 0);
        const c = su.uAir.value, t = (s.flash || 0) * 0.4, keep = 0.6;
        const un = (v, g) => { const u = (v - g * t) / (1 - t); return u + (v - u) * keep; };
        U.uAir.value.set(un(c.x, 0.5), un(c.y, 0.56), un(c.z, 0.72));
        const dip = D.AirLand && D.AirLand.dip ? D.AirLand.dip(cam.y) : 0;
        const high = sat(cam.y / 260);
        U.uFly.value.x = dip;
        U.uFly.value.y = 0.05 + 0.15 * high;
        const W = world(), cx = W && W.map ? W.map.width * 5 : 480, cz = W && W.map ? W.map.height * 5 : 480;
        U.uOff.value.set((cam.x - cx) / 4000, (cam.z - cz) / 4000);
        // Under a closed deck the flight's own sky need not be drawn.
        cover(fade >= 1 && s.rain >= 0.999 ? dome.material : null);
        strike(s, cam, terrain, facing);
        return true;
      },
      hide() { on = false; sky.visible = bolt.visible = glow.visible = false; cover(null); },
    };
    return api;
  }

  D.FPAirThunder = { create, site, channel };
})(typeof window !== 'undefined' ? window : globalThis);
