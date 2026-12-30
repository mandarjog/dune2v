/* global Dune2 */
/**
 * The thunderstorm sky seen from a tank: a photographed deck of storm cloud that rolls in from
 * upwind, and forked lightning that falls behind the mountains and lights the cloud from within.
 * Both are drawn between the sky dome and the horizon. Other views keep the look in rain.js and mood.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // ---------- the photographed deck ----------
  let pano = null, asked = false;
  function load(THREE) {
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    new THREE.TextureLoader().loadAsync(new URL('assets/fp/pano_storm.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      pano = t;
    }, () => { asked = false; });
  }

  const NODES = 10;
  // Gain and contrast of the deck, strength of the far rain shafts, strength of the light inside the cloud.
  const TUNE = [1.2, 1.25, 0.45, 0.4];
  // uK: cover, turn of the deck, clock, strength of the whole layer.
  // uFrom: the way the storm comes from (xy), how far it has come (z), warmth of the evening (w).
  // uBolt: frame of the strike, forward (xyz) and its light (w). uSide: right (xyz) and light of the glow (w).
  // uLobe: pockets of light inside the cloud, in the strike's frame (x, y, reach, strength).
  const SKY_VERT = `varying vec3 vDir;
    void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`;
  const SKY_FRAG = `uniform sampler2D deck; uniform sampler2D noise; uniform vec4 uK; uniform vec4 uFrom; uniform vec3 uMurk; uniform vec3 uAir;
    uniform vec4 uBolt; uniform vec4 uSide; uniform vec4 uLobe[3]; uniform vec4 uNode[${NODES / 2}]; uniform vec4 uTune;
    varying vec3 vDir;
    float seg(vec2 p, vec2 a, vec2 b){ vec2 ab = b - a; float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0); vec2 o = p - a - ab * t; return dot(o, o); }
    void main(){
      vec3 d = normalize(vDir);
      float y = max(d.y, 0.0);
      float el = asin(min(y, 1.0)) / 1.5707963;
      vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + uK.y, clamp(el, 0.002, 0.998));
      // 1.0 is the mean light of the deck.
      float L = textureLod(deck, uv, 0.0).r * 4.0;
      float B = textureLod(deck, uv, 5.0).r * 4.0;
      float k = pow(max(L, 0.02), uTune.y) * uTune.x;
      // Heavy bellies of cloud are cooler; the thin places where day comes through are nearer grey.
      float thin = smoothstep(0.6, 1.7, L);
      vec3 tint = mix(vec3(0.93, 0.98, 1.1), vec3(1.07, 1.01, 0.93), thin);
      vec3 col = uMurk * k * tint;
      col *= mix(vec3(1.0), vec3(1.1, 1.0, 0.9), uFrom.w * thin * (1.0 - smoothstep(0.1, 0.5, y)));

      // Shafts of rain hang under the far cloud, leaning with the wind. They stay behind the ranges.
      float az = atan(d.z, d.x) / 6.2831853;
      vec2 sp = vec2(az * 6.0 + y * 0.35, y * 0.5 + uK.z * 0.004);
      float shaft = textureLod(noise, vec2(az * 2.0 + y * 0.12 + uK.z * 0.0006, 0.31), 1.0).r;
      float comb = textureLod(noise, sp * vec2(5.0, 0.6), 1.5).r;
      float fall = (1.0 - smoothstep(0.05, 0.24 + 0.1 * shaft, y)) * smoothstep(0.42, 0.75, shaft);
      col = mix(col, uAir * (0.85 + 0.5 * comb), fall * uTune.z * (0.6 + 0.6 * comb));

      float far = 1.0 - smoothstep(0.0, 0.13, d.y);
      col = mix(col, uAir, far * far * (3.0 - 2.0 * far));

      // The storm comes on from upwind: its leading edge crosses the sky, the heavy cloud first.
      float a = 1.0;
      if (uFrom.z < 1.0) {
        vec2 q = d.xz / (y + 0.35);
        float lead = dot(q, uFrom.xy) * 0.25;
        float rag = textureLod(noise, q * 0.12 + 0.17, 3.0).r - 0.5;
        float order = clamp(0.5 - lead + rag * 0.3 + (B - 1.0) * 0.3, 0.0, 1.0);
        float edge = smoothstep(0.0, 1.0, clamp((uFrom.z * 2.0 - order), 0.0, 1.0));
        // Daylight dims everywhere together; the leading edge only runs a little ahead.
        a = mix(uK.x, edge, 0.55 * (1.0 - far));
        // The first cloud to arrive is thin and still carries some of the day's light.
        col *= 1.0 + 0.6 * (1.0 - uK.x);
      }

      if (uBolt.w > 0.001 || uSide.w > 0.001) {
        float f = dot(d, uBolt.xyz);
        vec3 up = cross(uSide.xyz, uBolt.xyz);
        vec2 p = vec2(dot(d, uSide.xyz), dot(d, up)) / max(f, 0.2);
        vec3 lit = vec3(0.0);
        if (f > 0.0) {
          float front = smoothstep(0.0, 0.4, f);
          float inner = 0.0;
          // The light spreads unevenly through the body of the cloud.
          vec2 warp = (textureLod(noise, p * 0.9 + uLobe[1].xy * 3.0, 2.0).rb - 0.5) * 0.16;
          for (int i = 0; i < 3; i++) {
            vec2 o = (p + warp - uLobe[i].xy) * vec2(0.7, 1.3) / uLobe[i].z;
            float e2 = dot(o, o);
            inner += uLobe[i].w * (0.65 * exp(-e2 * 1.5) + 0.35 * exp(-e2 * 0.4));
          }
          // Light inside the cloud comes through where it is thin and catches the rims of the billows.
          float rim = clamp((L - B) * 2.0, -0.4, 1.2);
          float pass = clamp(0.35 + 0.65 * L * sqrt(L) + rim * 0.7, 0.3, 2.4);
          float inCloud = smoothstep(0.04, 0.2, y);
          lit += vec3(0.66, 0.7, 1.0) * inner * pass * inCloud * uBolt.w * front * uTune.w;
          // Rain and haze around the channel scatter its light.
          float m = 1e3;
          for (int i = 0; i < ${NODES / 2}; i++) {
            m = min(m, seg(p, uNode[i].xy, uNode[i].zw));
            if (i < ${NODES / 2 - 1}) m = min(m, seg(p, uNode[i].zw, uNode[i + 1].xy));
          }
          float r = sqrt(m);
          float g = 0.36 * exp(-r * 45.0) + 0.13 * exp(-r * 12.0) + 0.055 * exp(-r * 3.0);
          lit += vec3(0.62, 0.66, 1.0) * g * uSide.w * front * (0.75 + 0.5 * comb);
        }
        lit += vec3(0.62, 0.7, 1.0) * 0.045 * uBolt.w * (0.3 + L) * (1.0 - far * 0.6);
        col += lit;
        a = max(a, min(1.0, dot(lit, vec3(1.5))));
      }
      gl_FragColor = vec4(col, a * uK.w);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // ---------- the channel ----------
  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  /** A channel that steps along `ang` (0 is straight down), kinking at every step and pulled back to its course. */
  function walk(from, ang, len, step, wobble, pull, R, bend = 0) {
    const pts = [from];
    let [x, y] = from, a = ang, course = ang;
    const n = Math.max(3, Math.round(len / step));
    for (let i = 0; i < n; i++) {
      course += bend / n;
      a += (R() - 0.5) * wobble + (course - a) * pull;
      if (R() < 0.12) a += (R() - 0.5) * wobble * 1.3;
      const l = step * (0.6 + R() * 0.8);
      x += Math.sin(a) * l; y -= Math.cos(a) * l;
      pts.push([x, y]);
    }
    return pts;
  }
  /** Split every step once with a small kink across it. */
  function roughen(pts, k, R) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], dx = q[0] - p[0], dy = q[1] - p[1], o = (R() - 0.5) * k;
      out.push([p[0] + dx * 0.5 - dy * o, p[1] + dy * 0.5 + dx * o], q);
    }
    return out;
  }

  /**
   * Grow one strike in its own frame: x across, y up from the horizon, in units of the tangent.
   * Returns paths [{ pts, w0, w1, b0, b1, kind }] where kind 0 is the main channel and 1 a branch.
   */
  function grow(seed, top) {
    const R = rng(seed * 7919 + 13);
    const paths = [];
    const H = top + 0.04, step = H / 70;
    const lean = (R() - 0.5) * 0.36;
    // The main channel: a few long reaches, each heading its own way.
    let trunk = [[0, top + 0.05]], a = lean;
    while (trunk[trunk.length - 1][1] > -0.04) {
      const reach = H * (0.12 + R() * 0.16);
      a = lean + (R() - 0.5) * 0.9;
      trunk = trunk.concat(walk(trunk[trunk.length - 1], a, reach, step, 0.75, 0.3, R).slice(1));
    }
    // Center the strike in its frame.
    const cx = (trunk[0][0] + trunk[trunk.length - 1][0]) / 2;
    trunk = roughen(trunk.map(([x, y]) => [x - cx, y]), 0.5, R);
    const root = trunk[0];
    paths.push({ pts: trunk, w0: 1, w1: 0.95, b0: 1, b1: 1, kind: 0 });

    function branch(from, ang, len, w, b, level) {
      const st = step * (level === 1 ? 1.0 : 0.8);
      const pts = roughen(walk(from, ang, len, st, 0.8, 0.4, R, -ang * 0.25), 0.5, R);
      paths.push({ pts, w0: w, w1: w * 0.55, b0: b, b1: b * 0.12, kind: 1 });
      if (level >= 3) return;
      const n = level === 1 ? 2 + Math.floor(R() * 3) : Math.floor(R() * 2.5);
      for (let i = 0; i < n; i++) {
        const t = 0.1 + R() * 0.65, at = pts[Math.floor(t * (pts.length - 1))];
        const side = R() < 0.5 ? -1 : 1;
        branch(at, ang * (1 - t * 0.4) + side * (0.35 + R() * 0.45), len * (0.3 + R() * 0.35) * (1 - t * 0.5), w * 0.8, b * (1 - t * 0.75) * 0.75, level + 1);
      }
    }
    const pick = (pts, t) => pts[Math.min(pts.length - 1, Math.floor(t * pts.length))];
    const n = 7 + Math.floor(R() * 4);
    let side = R() < 0.5 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const t = 0.16 + ((i + R()) / n) * 0.55;
      if (R() < 0.75) side = -side;
      const len = H * (0.25 + R() * 0.4) * (1 - t * 0.7);
      branch(pick(trunk, t), side * (0.4 + R() * 0.5), len, 0.75, 0.5 + R() * 0.4, 1);
    }
    // Short feelers all along the channel.
    for (let i = 0; i < 7; i++) branch(pick(trunk, 0.1 + R() * 0.75), (R() < 0.5 ? -1 : 1) * (0.5 + R() * 0.7), H * (0.04 + R() * 0.08), 0.55, 0.3, 3);
    if (R() < 0.25) {
      // A second channel reaches the ground beside the first.
      const at = pick(trunk, 0.2 + R() * 0.25), s2 = trunk[trunk.length - 1][0] > at[0] ? -1 : 1;
      const pts = roughen(walk(at, s2 * (0.45 + R() * 0.25), (at[1] + 0.08) * 1.1, step, 0.75, 0.3, R, -s2 * 0.3), 0.5, R);
      paths.push({ pts, w0: 0.8, w1: 0.75, b0: 0.65, b1: 0.55, kind: 1, strong: true });
      for (let i = 0; i < 4; i++) branch(pick(pts, 0.1 + R() * 0.55), (R() < 0.7 ? s2 : -s2) * (0.5 + R() * 0.5), H * (0.12 + R() * 0.18), 0.6, 0.4, 2);
    }
    const lobes = [[root[0], top + 0.02, 0.28 + R() * 0.08]];
    for (let i = 0; i < 2; i++) lobes.push([root[0] + (i ? -1 : 1) * (0.25 + R() * 0.35), top - 0.1 + R() * 0.15, 0.2 + R() * 0.14]);
    return { paths, trunk, lobes, R };
  }

  // Each segment is a quad; the fragment sums the light of the segment under a gaussian, so joints stay even.
  const BOLT_VERT = `attribute vec4 seg; attribute vec4 look; uniform vec4 uBolt; uniform vec4 uSide; uniform vec4 uGlow; uniform float px;
    varying vec2 vP; varying vec3 vL; varying float vLen; varying float vY;
    void main(){
      // One pixel in the strike's frame.
      float pix = px / projectionMatrix[1][1];
      vec2 a = seg.xy, b = seg.zw, ab = b - a;
      float len = max(length(ab), 1e-6); vec2 ax = ab / len, nx = vec2(-ax.y, ax.x);
      float core = max(look.x * 0.0013, pix * 0.7);
      float halo = core * 3.2 + pix * 1.5;
      float reach = halo * 2.2;
      vec2 l = vec2(mix(-reach, len + reach, position.x), position.y * reach);
      vec2 p = a + ax * l.x + nx * l.y;
      vec3 up = cross(uSide.xyz, uBolt.xyz);
      vec3 dir = uBolt.xyz + uSide.xyz * p.x + up * p.y;
      float power = look.z < 0.5 ? uGlow.x : look.z < 1.5 ? uGlow.y : uGlow.z;
      // Thinner than a pixel, the channel dims instead of breaking up.
      float thin = clamp(look.x * 0.0013 / core, 0.5, 1.0);
      vP = l; vLen = len; vY = p.y;
      vL = vec3(core, halo, look.y * power * thin);
      vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * dir, 1.0);
      gl_Position = vL.z > 0.002 ? c.xyww : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const BOLT_FRAG = `uniform vec4 uGlow; varying vec2 vP; varying vec3 vL; varying float vLen; varying float vY;
    float erf1(float x){ float s = sign(x), a = abs(x); float t = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; t *= t; return s - s / (t * t); }
    float line(float r){ return exp(-vP.y * vP.y / (r * r)) * 0.5 * (erf1(vP.x / r) - erf1((vP.x - vLen) / r)); }
    void main(){
      float c = line(vL.x), h = line(vL.y);
      // The channel comes out of the cloud gradually.
      float k = vL.z * (1.0 - smoothstep(uGlow.w - 0.07, uGlow.w + 0.05, vY));
      vec3 col = vec3(1.0, 0.96, 1.0) * c * 11.0 + vec3(0.6, 0.6, 1.0) * h * 0.55;
      gl_FragColor = vec4(col * k, 1.0);
    }`;

  function create(THREE, group, noise, aim) {
    load(THREE);
    const v4 = () => new THREE.Vector4();
    const U = {
      deck: { value: null }, noise: { value: noise }, uK: { value: v4() }, uFrom: { value: v4() },
      uMurk: { value: new THREE.Vector3(...((D.FPRain && D.FPRain.GLOOM) || [0.13, 0.145, 0.17])) }, uAir: { value: new THREE.Vector3(0.13, 0.145, 0.17) },
      uBolt: { value: new THREE.Vector4(1, 0, 0, 0) }, uSide: { value: new THREE.Vector4(0, 0, 1, 0) },
      uLobe: { value: [v4(), v4(), v4()] }, uNode: { value: Array.from({ length: NODES / 2 }, v4) },
      uTune: { value: new THREE.Vector4(...TUNE) },
    };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), new THREE.ShaderMaterial({
      uniforms: U, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide,
      transparent: true, depthWrite: false, depthTest: true,
    }));
    sky.name = 'thunder-sky';
    sky.frustumCulled = false;
    sky.renderOrder = -8; // over the sky dome, under the mountains
    sky.visible = false;
    group.add(sky);

    const MAX = 4000;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    const segA = new Float32Array(MAX * 4), lookA = new Float32Array(MAX * 4);
    geo.setAttribute('seg', new THREE.InstancedBufferAttribute(segA, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('look', new THREE.InstancedBufferAttribute(lookA, 4).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = 0;
    const BU = { uBolt: U.uBolt, uSide: U.uSide, uGlow: { value: v4() }, px: { value: 2 / 900 } };
    const bolt = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: BU, vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG,
      transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    }));
    bolt.name = 'thunder-bolt';
    bolt.frustumCulled = false;
    bolt.renderOrder = -7;
    bolt.visible = false;
    const buf = new THREE.Vector2();
    bolt.onBeforeRender = (renderer) => { const rt = renderer.getRenderTarget(); BU.px.value = 2 / ((rt ? rt.height : renderer.getDrawingBufferSize(buf).y) || 900); };
    group.add(bolt);

    let shown = null, cur = null, weights = [], on = false, fade = 1, late = false, dome = null, own = null;

    function build(b, facing) {
      const az = b.ahead && facing != null ? facing + b.side : b.any;
      const fx = Math.cos(az), fz = Math.sin(az);
      aim.x = fx; aim.z = fz;
      U.uBolt.value.set(fx, 0, fz, 0);
      U.uSide.value.set(-fz, 0, fx, 0);
      const near = 1 - Math.max(0, Math.min(1, (b.dist - 350) / 1050));
      const seed = b.id * 31 + Math.floor((b.any || 0) * 1000);
      const top = 0.38 + 0.1 * near + ((seed % 7) / 7) * 0.06;
      cur = grow(seed, top);
      cur.top = top;
      let n = 0;
      for (const P of cur.paths) {
        const m = P.pts.length - 1;
        let flick = 1;
        for (let i = 0; i < m && n < MAX; i++, n++) {
          const a = P.pts[i], c = P.pts[i + 1], t = (i + 0.5) / m;
          flick += ((0.75 + cur.R() * 0.5) - flick) * 0.3;
          segA.set([a[0], a[1], c[0], c[1]], n * 4);
          lookA.set([P.w0 + (P.w1 - P.w0) * t, (P.b0 + (P.b1 - P.b0) * t) * (P.kind ? flick : 0.9 + 0.1 * flick), P.kind === 0 ? 0 : P.strong ? 2 : 1, 0], n * 4);
        }
      }
      geo.instanceCount = n;
      geo.attributes.seg.needsUpdate = geo.attributes.look.needsUpdate = true;
      const T = cur.trunk, at = (i) => T[Math.round((i / (NODES - 1)) * (T.length - 1))];
      for (let i = 0; i < NODES / 2; i++) U.uNode.value[i].set(at(2 * i)[0], at(2 * i)[1], at(2 * i + 1)[0], at(2 * i + 1)[1]);
      weights = (b.pulses || [[0, 1]]).map((_, i) => [i ? 0.6 + cur.R() * 0.5 : 1, i ? 0.3 + cur.R() : 0.55, i ? 0.3 + cur.R() : 0.4]);
    }

    function strike(s, facing) {
      const b = s.bolt, f = s.flash || 0, live = !!b && b.t < 1.6 && f > 0.01;
      bolt.visible = live;
      if (!live) { U.uBolt.value.w = U.uSide.value.w = 0; return; }
      if (b !== shown) { shown = b; build(b, facing); }
      const pulses = b.pulses || [[0, 1]];
      const scale = (b.power || 1) * Math.min(1, (s.rain || 0) * 1.5);
      let main = 0, arms = 0, second = 0, glow = 0;
      const lobe = [0, 0, 0];
      pulses.forEach(([t0, k], i) => {
        const t = b.t - t0;
        if (t < 0) return;
        const e = k * Math.exp(-t * 11);
        main = Math.max(main, e);
        glow = Math.max(glow, k * Math.exp(-t * 8));
        // Branches carry the first stroke; the strokes after it keep to the main channel.
        arms = Math.max(arms, i === 0 ? Math.exp(-t * 7) : e * 0.12);
        second = Math.max(second, i === 0 ? Math.exp(-t * 8) : e * 0.35);
        const w = weights[i] || weights[0];
        for (let j = 0; j < 3; j++) lobe[j] = Math.max(lobe[j], w[j] * k * Math.exp(-t * 7));
      });
      const ember = 0.07 * Math.exp(-b.t * 3.5);
      const vis = Math.sqrt(scale);
      BU.uGlow.value.set(Math.max(main * 1.2, ember) * vis, arms * vis, second * vis, cur.top);
      U.uSide.value.w = (glow + ember) * scale;
      U.uBolt.value.w = scale * (0.35 + 0.65 * Math.min(1, f / Math.max(scale, 0.01) + 0.3));
      for (let j = 0; j < 3; j++) {
        const L = cur.lobes[j];
        U.uLobe.value[j].set(L[0], L[1], L[2], lobe[j] + 0.2 * Math.exp(-b.t * 2.5));
      }
    }

    /** The shared sky dome, whose storm cloud this layer replaces while it is up. */
    function find() {
      if (dome || !group.parent) return dome;
      dome = group.parent.children.find((o) => o.name === 'sky' && o.material && o.material.uniforms) || null;
      if (!dome) return null;
      own = dome.material;
      const before = dome.onBeforeRender;
      dome.onBeforeRender = function (...a) {
        before.apply(this, a);
        // backdrop.rain() has just set the shared storm cloud; the dome is drawn ahead of this layer.
        if (on && fade >= 1 && dome.material === own && own.uniforms.gOn.value > 0.5) own.uniforms.rain.value = 0;
      };
      return dome;
    }

    const api = {
      U, sky, bolt,
      off: false, // true hands the sky back to the shared look
      ready: () => !!pano && !api.off,
      /** Returns true when this layer draws the sky and the strike. */
      update(s, active, dt, facing) {
        if (active && !pano && s.rain > 0.2) late = true;
        const su = active && api.ready() && s.rain > 0.005 && find() && dome.material === own ? own.uniforms : null;
        if (!su || !su.rain || !su.gOn || su.gOn.value < 0.5) { api.hide(); return false; }
        on = sky.visible = true;
        U.deck.value = pano;
        // A deck that arrives in the middle of a storm fades in.
        if (late) { late = false; fade = 0; }
        fade = Math.min(1, fade + (dt || 0) / 1.5);
        const clock = s.clock || 0;
        U.uK.value.set(s.rain, (clock * 0.0008) % 1, clock % 3600, fade);
        U.uFrom.value.set(-s.dir.x, -s.dir.y, s.rain >= 0.999 ? 1 : s.rain, su.blend ? 1 - su.blend.value : 0);
        const fog = group.parent.fog && group.parent.fog.color;
        if (fog) {
          // The fog has been lit by the flash; the deck adds most of that light back where the strike is.
          const t = (s.flash || 0) * 0.4, keep = 0.5;
          const un = (c, g) => { const v = (c - g * t) / (1 - t); return v + (c - v) * keep; };
          U.uAir.value.set(un(fog.r, 0.5), un(fog.g, 0.56), un(fog.b, 0.72));
        }
        strike(s, facing);
        return true;
      },
      hide() { on = false; sky.visible = bolt.visible = false; },
    };
    return api;
  }

  D.FPThunder = { create, grow, deck: () => pano };
})(typeof window !== 'undefined' ? window : globalThis);
