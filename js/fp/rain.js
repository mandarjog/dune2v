/* global Dune2 */
/**
 * Thunderstorms in the 3D view: falling rain and lightning, the gloom they cast,
 * and the sand and water that gather on the ornithopter's windshield.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const GLOOM = [0.13, 0.145, 0.17];
  const BOLT_LIGHT = [0.72, 0.8, 1.0];

  /**
   * Darken a lit scene under storm cloud and lift it again with each flash.
   * Call after the scene's usual light is set. `k` scales how deep the gloom goes.
   */
  // ---------- wet ground ----------
  // Shared by every terrain shader. uWet: how soaked the ground is, rain falling, time, flash.
  // uWetSky: the light of the sky mirrored in it. uWetBolt: the way toward the last strike.
  const WET_U = { uWet: { value: new Float32Array(4) }, uWetSky: { value: new Float32Array(4) }, uWetBolt: { value: new Float32Array(4) } };
  const WET_GLSL = `
    uniform vec4 uWet; uniform vec4 uWetSky; uniform vec4 uWetBolt;
    float wetSheen = 0.0, wetPool = 0.0, wetRing = 0.0; vec3 wetN = vec3(0.0, 1.0, 0.0);
    // Water in the pores darkens a surface and deepens its color.
    vec3 wetAlbedo(vec3 c, float dark, float k) {
      float l = dot(c, vec3(0.3, 0.55, 0.15));
      vec3 w = max(vec3(0.0), mix(vec3(l), c, 1.35)) * dark;
      return mix(c, w, k);
    }
    // The sky seen in a film of water. rough spreads the reflection.
    vec3 wetSky(vec3 V, vec3 N, float rough) {
      vec3 R = reflect(-V, N);
      R.y = abs(R.y);
      float c = clamp(dot(N, V), 0.0, 1.0), m = 1.0 - c;
      float F = 0.03 + mix(0.75, 0.3, rough) * m * m * m * m * mix(m, 1.0, rough);
      vec3 sky = uWetSky.rgb * mix(1.15, 0.8, smoothstep(0.05, 0.8, R.y));
      if (uWet.w > 0.001) {
        vec3 at = normalize(vec3(uWetBolt.x, 0.3, uWetBolt.y) + vec3(1e-4, 0.0, 0.0));
        float near = max(dot(R, at), 0.0);
        sky += vec3(0.62, 0.7, 1.0) * uWet.w * (0.12 + pow(near, mix(14.0, 6.0, rough)) * 1.1);
      }
      return sky * F;
    }
  `;
  function soak(s, L, gain) {
    const w = s.hold === 'rain' ? 1 : s.wet || 0, U = WET_U.uWet.value;
    U[0] = w;
    if (w <= 0) return;
    const f = (s.flash || 0) * (gain == null ? 1 : gain);
    U[1] = s.rain || 0; U[2] = (s.clock || 0) % 600; U[3] = f;
    // The fog has just been lit up by the flash; the shader adds that light back by direction.
    const c = L.scene.fog.color, S = WET_U.uWetSky.value, t = f > 0 && s.rain > 0 ? f * 0.4 : 0;
    S[0] = (c.r - 0.5 * t) / (1 - t); S[1] = (c.g - 0.56 * t) / (1 - t); S[2] = (c.b - 0.72 * t) / (1 - t);
  }

  function shade(s, L, k, gain) {
    const r = (s.rain || 0) * k, f = (s.flash || 0) * (gain == null ? 1 : gain);
    light(s, L, r, f);
    soak(s, L, gain);
  }
  function light(s, L, r, f) {
    if (r <= 0) return;
    L.sun.intensity *= 1 - 0.8 * r;
    L.sun.color.lerp(L.cool, 0.8 * r);
    L.hemi.color.lerp(L.cool, 0.7 * r);
    L.hemi.intensity = L.hemi.intensity * (1 + 0.5 * r) + f * 2.2;
    L.hemi.color.lerp(L.cold, Math.min(1, f * 1.2));
    L.scene.environmentIntensity = L.scene.environmentIntensity * (1 - 0.4 * r) + f * 0.3;
    const fog = L.scene.fog.color;
    fog.lerp(L.grey, 0.95 * r);
    if (f > 0) fog.lerp(L.glow, f * 0.4);
  }
  let lit = null;
  /** Per-scene colors used by shade(). */
  function lights(THREE, sun, hemi, scene) {
    if (!lit) lit = { cool: new THREE.Color(0.62, 0.72, 0.95), cold: new THREE.Color(...BOLT_LIGHT), grey: new THREE.Color(...GLOOM), glow: new THREE.Color(0.5, 0.56, 0.72) };
    return Object.assign({ sun, hemi, scene }, lit);
  }

  const HASH = `float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`;

  // ---------- falling rain ----------
  function rainfall(THREE, group) {
    const MAX = 6000;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const seed = new Float32Array(MAX * 4).map(() => Math.random());
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    geo.instanceCount = 0;
    const U = { mid: { value: new THREE.Vector3() }, box: { value: new THREE.Vector3(30, 20, 30) }, vel: { value: new THREE.Vector3(0, -12, 0) }, move: { value: new THREE.Vector3() }, fell: { value: new THREE.Vector3() },
      look: { value: new THREE.Vector4() }, floorY: { value: 0 }, color: { value: new THREE.Color() } };
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: U,
      // look: width in meters, least width per meter away, exposure time, opacity.
      vertexShader: `attribute vec4 seed; uniform vec3 mid; uniform vec3 box; uniform vec3 vel; uniform vec3 move; uniform vec3 fell; uniform vec4 look; uniform float floorY;
        varying vec2 vUv; varying float vA;
        void main(){
          float k = 0.8 + seed.w * 0.4;
          vec3 q = mod(seed.xyz * box + fell * k - mid, box) - box * 0.5;
          vec3 p = mid + q;
          vec3 tail = p - (vel * k - move) * look.z;
          vec4 a = viewMatrix * vec4(p, 1.0), b = viewMatrix * vec4(mix(p, tail, position.y + 0.5), 1.0);
          vec4 c = viewMatrix * vec4(tail, 1.0);
          vec2 ax = c.xy / max(-c.z, 0.05) - a.xy / max(-a.z, 0.05);
          ax = length(ax) > 1e-5 ? normalize(ax) : vec2(0.0, 1.0);
          float d = max(-b.z, 0.05), w = max(look.x, d * look.y);
          b.xy += vec2(-ax.y, ax.x) * position.x * w;
          vec3 e = 0.5 - abs(q / box);
          vA = look.w * smoothstep(0.0, 0.12, min(e.x, min(e.y, e.z))) * smoothstep(0.8, 4.0, d) * smoothstep(floorY - 0.5, floorY + 0.5, p.y) * clamp(look.x / w * 1.6, 0.5, 1.0) * (0.35 + 0.8 * fract(seed.w * 7.0));
          vUv = position.xy + 0.5;
          gl_Position = projectionMatrix * b;
        }`,
      fragmentShader: `uniform vec3 color; varying vec2 vUv; varying float vA;
        void main(){ float a = vA * (1.0 - abs(vUv.x - 0.5) * 2.0) * sin(vUv.y * 3.14159); gl_FragColor = vec4(color, clamp(a, 0.0, 1.0)); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = false;
    group.add(mesh);
    const last = new THREE.Vector3(), vel = new THREE.Vector3();
    let had = false;

    return {
      /** mode: 0 on the ground, 1 aloft, 2 from the command camera. */
      update(s, cam, floor, mode, R, dt) {
        const r = s.rain || 0;
        mesh.visible = r > 0.01;
        if (!mesh.visible) return (had = false);
        const wind = 3 + 2 * r, fall = 13;
        U.vel.value.set(s.dir.x * wind, -fall, s.dir.y * wind);
        if (mode === 2) U.vel.value.set(s.dir.x * 25 + 6, -70, s.dir.y * 25);
        U.fell.value.addScaledVector(U.vel.value, dt || 0);
        if (mode === 0) {
          U.box.value.set(36, 22, 36); U.mid.value.set(cam.x, cam.y + 5, cam.z); U.look.value.set(0.014, 0.0032, 0.045, 0.42);
          U.floorY.value = floor;
        } else if (mode === 1) {
          U.box.value.set(60, 36, 60); U.mid.value.set(cam.x, cam.y, cam.z); U.look.value.set(0.03, 0.003, 0.025, 0.45);
          U.floorY.value = floor;
        } else {
          U.box.value.set(R * 2.1, 60, R * 1.7); U.mid.value.set(cam.x, 28, cam.z); U.look.value.set(0.3, 0.0019, 0.13, 0.45);
          U.floorY.value = -2;
        }
        if (had && dt > 0 && mode < 2) {
          vel.subVectors(cam, last).divideScalar(dt);
          if (vel.length() < 200) U.move.value.lerp(vel, 1 - Math.exp(-dt * 6));
        } else if (mode === 2 || !had) U.move.value.set(0, 0, 0);
        if (dt > 0 || !had) last.set(cam.x, cam.y, cam.z), (had = true);
        geo.instanceCount = Math.round((mode === 2 ? 3000 : MAX) * r);
        const f = s.flash || 0;
        U.color.value.setRGB(0.4 + f * 0.6, 0.44 + f * 0.65, 0.52 + f * 0.8);
      },
    };
  }

  // ---------- lightning ----------
  /** Jagged path from a to b. */
  function jag(a, b, depth, rough) {
    let pts = [a, b];
    for (let i = 0; i < depth; i++) {
      const out = [pts[0]];
      for (let j = 1; j < pts.length; j++) {
        const p = pts[j - 1], q = pts[j];
        out.push([(p[0] + q[0]) / 2 + (Math.random() - 0.5) * rough, (p[1] + q[1]) / 2 + (Math.random() - 0.5) * rough * 0.3], q);
      }
      pts = out;
      rough *= 0.55;
    }
    return pts;
  }

  function lightning(THREE, group) {
    const MAX = 900;
    const pos = new Float32Array(MAX * 4 * 3), dir = new Float32Array(MAX * 4 * 3), side = new Float32Array(MAX * 4 * 3);
    const idx = new Uint16Array(MAX * 6);
    for (let i = 0; i < MAX; i++) idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
    const geo = new THREE.BufferGeometry();
    for (const [n, a] of [['position', pos], ['dir', dir], ['side', side]]) geo.setAttribute(n, new THREE.BufferAttribute(a, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const U = { power: { value: 0 }, width: { value: 1 }, fade: { value: new THREE.Vector2() } };
    const make = (wide, gain) => {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        uniforms: Object.assign({ wide: { value: wide }, gain: { value: gain } }, U),
        // side: which edge, thickness, brightness.
        vertexShader: `attribute vec3 dir; attribute vec3 side; uniform float width; uniform float wide; uniform vec2 fade; varying vec2 vS;
          void main(){ vec4 mv = viewMatrix * vec4(position, 1.0); vec2 ax = (viewMatrix * vec4(dir, 0.0)).xy;
            ax = length(ax) > 1e-4 ? normalize(ax) : vec2(0.0, 1.0);
            mv.xy += vec2(-ax.y, ax.x) * side.x * side.y * width * wide;
            vS = vec2(side.x, side.z * (1.0 - smoothstep(fade.x, fade.y, position.y)));
            gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float power; uniform float gain; varying vec2 vS;
          void main(){ float a = 1.0 - abs(vS.x); a *= a; gl_FragColor = vec4(vec3(0.75, 0.82, 1.0) * a * vS.y * power * gain, 1.0); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
      }));
      m.frustumCulled = false;
      m.renderOrder = 4;
      m.visible = false;
      group.add(m);
      return m;
    };
    const parts = [make(8, 0.1), make(3, 0.6), make(1, 8)];
    // The ground lit up where it lands.
    const spot = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { power: U.power },
      vertexShader: 'varying vec2 vS; void main(){ vS = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float power; varying vec2 vS; void main(){ float a = max(1.0 - length(vS), 0.0); a = a * a * a; gl_FragColor = vec4(vec3(0.7, 0.78, 1.0) * a * power * 1.6, 1.0); }',
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    }));
    spot.rotation.x = -Math.PI / 2;
    spot.frustumCulled = false; spot.renderOrder = 4; spot.visible = false;
    group.add(spot);
    parts.push(spot);
    function pool(x, y, z, r) { spot.position.set(x, y, z); spot.scale.setScalar(r); }
    let n = 0, shown = 0;
    const angle = { x: 0, z: 0 };

    /** path is across-and-along offsets turned into the world by `at`. */
    function lay(path, at, thick, bright) {
      for (let i = 1; i < path.length && n < MAX; i++, n++) {
        const a = at(path[i - 1]), b = at(path[i]), t0 = (i - 1) / (path.length - 1), t1 = i / (path.length - 1);
        let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        dx /= l; dy /= l; dz /= l;
        for (let c = 0; c < 4; c++) {
          const end = c >> 1, p = end ? b : a, t = end ? t1 : t0, o = (n * 4 + c) * 3, ext = (end ? 0.3 : -0.3) * U.width.value;
          pos[o] = p[0] + dx * ext; pos[o + 1] = p[1] + dy * ext; pos[o + 2] = p[2] + dz * ext;
          dir[o] = dx; dir[o + 1] = dy; dir[o + 2] = dz;
          side[o] = c & 1 ? 1 : -1; side[o + 1] = thick * (1 - t * 0.4); side[o + 2] = bright * (thick < 1 ? 1 - t * 0.8 : 1);
        }
      }
    }
    function build(len, at) {
      n = 0;
      const trunk = jag([0, 0], [(Math.random() - 0.5) * len * 0.3, len], 7, len * 0.22);
      lay(trunk, at, 1, 1);
      for (let i = 0; i < 6; i++) {
        const from = trunk[10 + Math.floor(Math.random() * 80)], l = len * (0.15 + Math.random() * 0.25) * (1 - from[1] / len * 0.6);
        const to = [from[0] + (Math.random() < 0.5 ? -1 : 1) * l * (0.4 + Math.random() * 0.6), from[1] + l];
        const arm = jag(from, to, 5, l * 0.3);
        lay(arm, at, 0.6, 0.55);
        const f2 = arm[8 + Math.floor(Math.random() * 12)];
        lay(jag(f2, [f2[0] + (Math.random() - 0.5) * l * 0.6, f2[1] + l * 0.4], 4, l * 0.15), at, 0.45, 0.35);
      }
      for (const k in geo.attributes) geo.attributes[k].needsUpdate = true;
      geo.setDrawRange(0, n * 6);
    }

    return {
      angle,
      update(s, cam, terrain, mode, R, facing) {
        const b = s.bolt, on = !!b && b.t < 1.6 && (s.flash || 0) > 0.01;
        for (const m of parts) m.visible = on;
        const key = b ? b.id + mode * 1e6 : 0;
        if (!on) return;
        U.power.value = Math.min(1, s.flash * 1.3);
        if (key === shown) return;
        shown = key;
        if (mode === 2) {
          // A tall strike seen at a slant, leaning away from the camera to stay inside its view.
          U.width.value = R * 0.0025 + 0.2;
          const x = cam.x + b.side * R * 1.2, z = cam.z + (0.1 + Math.random() * 0.45) * R, len = R * 1.1, tilt = (Math.random() - 0.5) * 0.6;
          const g = terrain.heightAt(x, z);
          U.fade.value.set(g + len * 0.45, g + len * 0.6);
          pool(x, g, z, R * 0.22);
          build(len, ([u, v]) => { const h = len - v; return [x + u + h * tilt, g + h * 0.6, z - h * 0.75]; });
          return;
        }
        // Most strikes fall somewhere in view.
        const az = b.ahead && facing != null ? facing + b.side : b.any;
        const fx = Math.cos(az), fz = Math.sin(az);
        angle.x = fx; angle.z = fz;
        const far = mode === 1 ? b.dist * 0.8 + 250 : b.dist;
        const x = cam.x + fx * far, z = cam.z + fz * far, g = terrain.heightAt(x, z) - 10;
        const len = Math.max(far * 0.55, cam.y - g + far * 0.4);
        U.width.value = Math.max(1.4, far * 0.0026);
        pool(x, g + 12, z, far * 0.1);
        U.fade.value.set(g + len * 0.75, g + len);
        build(len, ([u, v]) => [x - fz * u, g + len - v, z + fx * u]);
      },
    };
  }

  // ---------- the windshield ----------
  const GLASS = `uniform sampler2D map; uniform vec4 coat; uniform float aspect; uniform float time; uniform float flow; uniform float gust; uniform vec3 sand; uniform vec3 sky;
    varying vec2 vP;
    ${HASH}
    // Fine grit that lands, holds for a while and blows off. Returns cover and lightness.
    vec2 grains(vec2 p, float cells, float amount, float salt) {
      vec2 g = p * cells, id = floor(g);
      float r = h1(id + salt), life = 3.0 + 6.0 * h1(id + salt + 7.1);
      float t = time / life + r * 13.0, gen = floor(t), age = fract(t);
      vec2 key = id + vec2(gen * 1.37, gen * 2.11) + salt;
      if (h1(key) > amount) return vec2(0.0);
      vec2 o = fract(g) - (0.32 + 0.36 * vec2(h1(key + 3.3), h1(key + 5.9)));
      float rad = 0.11 + 0.19 * pow(h1(key + 1.7), 2.5);
      o = o * vec2(1.0, 1.0 + 0.5 * (h1(key + 0.4) - 0.5));
      float a = (1.0 - smoothstep(rad * 0.45, rad, length(o))) * smoothstep(0.0, 0.01, age) * (1.0 - smoothstep(0.7, 1.0, age));
      return vec2(a, clamp(0.25 + o.y / rad * 0.45 + (h1(key + 9.1) - 0.5) * 0.6, 0.0, 1.0));
    }
    // A clot of sand strikes the glass, bursts, and is smeared away in the airstream.
    // Returns cover, lightness and the reach of the grit it sheds.
    vec3 clots(vec2 p, float cells, float amount, float salt) {
      vec2 g = p * cells;
      g.x += h1(vec2(floor(g.y), salt)) * 3.0;
      vec2 id = floor(g);
      float r = h1(id + salt), life = 7.0 + 6.0 * h1(id + salt + 3.1);
      float t = time / life + r * 9.0, gen = floor(t), age = fract(t), secs = age * life;
      vec2 key = id + vec2(gen * 1.91, gen * 0.77) + salt;
      float on = smoothstep(0.0, 0.12, amount - h1(key));
      if (on <= 0.0) return vec3(0.0);
      float size = 0.06 + 0.1 * h1(key + 4.2);
      vec2 o = fract(g) - vec2(0.3 + 0.4 * h1(key + 2.3), 0.25);
      float run = (1.0 - exp(-secs * 0.8)) * (0.15 + 0.35 * h1(key + 8.8)) * (0.4 + 0.6 * min(gust, 1.0));
      vec2 seedp = vec2(h1(key + 1.1), h1(key + 5.5));
      vec2 n = textureLod(map, o * 1.1 + seedp, 1.0).rg;
      float comb = textureLod(map, vec2(o.x * 2.5, o.y * 0.25) + seedp, 1.0).r;
      float along = clamp(o.y / (run + size), 0.0, 1.0);
      vec2 q = vec2(o.x / (size * (1.0 - 0.45 * along)), o.y < 0.0 ? o.y / (size * 0.85) : o.y / (size + run));
      float left = 1.0 - smoothstep(0.5, 1.0, age);
      float d = length(q) + (n.x - 0.5) * 1.1 + (n.y - 0.6) * 0.6 + (1.0 - left) * 0.6;
      float live = on * left * smoothstep(0.0, 0.03, secs);
      float body = (1.0 - smoothstep(0.45, 1.05, d)) * mix(1.0, 0.35 + 0.6 * comb, clamp(along * 1.8, 0.0, 1.0));
      float burst = (1.0 - smoothstep(0.2, 1.3, length(o) / (size * 1.6))) * exp(-secs * 6.0) * 0.45;
      float shed = 1.0 - smoothstep(0.7, 1.9, d);
      vec2 e = abs(fract(g) - 0.5);
      float inside = 1.0 - smoothstep(0.4, 0.5, max(e.x, e.y));
      return vec3(max(body, burst) * live, clamp(0.5 - o.y / size * 0.25 + (n.y - 0.6) * 1.2 + (n.x - 0.5) * 0.8, 0.0, 1.0), shed * live) * vec3(inside, 1.0, inside);
    }
    vec4 drops(vec2 p, float cells, float amount, float push, float salt) {
      vec2 g = p * cells, id = floor(g);
      float r = h1(id + salt), life = 1.2 + 2.5 * h1(id + salt + 4.4);
      float t = time / life + r * 17.0, gen = floor(t), age = fract(t);
      vec2 key = id + vec2(gen * 0.71, gen * 1.93) + salt;
      if (h1(key) > amount) return vec4(0.0);
      float rad = 0.09 + 0.1 * h1(key + 8.0), stretch = 1.0 + push * 0.5;
      vec2 half_ = vec2(rad, rad * stretch);
      vec2 c = half_ + (1.0 - 2.0 * half_) * vec2(h1(key + 2.0), mix(h1(key + 6.0), age * age, push));
      vec2 q = (fract(g) - c) / half_;
      float d = length(q);
      float a = (1.0 - smoothstep(0.6, 1.0, d)) * smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.6, 1.0, age));
      // A wet thread left behind each running drop.
      float y = fract(g).y, tx = abs(q.x);
      float tail = (1.0 - smoothstep(0.1, 0.35, tx)) * step(y, c.y) * smoothstep(0.0, max(c.y, 0.01), y) * push;
      tail *= smoothstep(0.1, 0.3, age) * (1.0 - smoothstep(0.7, 1.0, age));
      return a >= tail * 0.5 ? vec4(q, d, a) : vec4(0.0, 0.0, 0.5, tail * 0.5);
    }
    vec3 over(inout float A, vec3 under, vec3 c, float a) { a = clamp(a, 0.0, 1.0); A = a + A * (1.0 - a); return c * a + under * (1.0 - a); }
    void main(){
      vec2 p = vec2(vP.x * aspect, vP.y);
      // The airstream fans up and out over the raked glass.
      vec2 rel = p - vec2(0.0, -2.6);
      float r = length(rel), ang = atan(rel.x, rel.y);
      vec2 fan = vec2(ang * 2.6, r);
      float low = smoothstep(0.1, -1.05, vP.y);
      float rim = smoothstep(0.45, 1.4, length(vP * vec2(1.0, 0.95)) + 0.15 * low);
      float film = texture2D(map, p * vec2(0.5, 0.35) + 0.2).r;
      float rag = texture2D(map, p * 1.7 + 0.6).r;
      float speck = texture2D(map, p * 5.0).b;
      float scud = texture2D(map, fan * vec2(1.6, 0.3) - vec2(0.0, flow * 0.3)).r;
      float sweep = texture2D(map, fan * vec2(0.5, 0.25) - vec2(0.0, flow * 0.15) + 0.5).r;
      vec3 col = vec3(0.0); float A = 0.0;
      vec3 lit = sand * vec3(1.0, 0.93, 0.85), shade = sand * vec3(0.3, 0.21, 0.15);
      if (coat.x > 0.005 || coat.y > 0.005) {
        float k = coat.x;
        float keep = mix(1.0, smoothstep(0.0, 0.45, rim), coat.w); // seen from outside, kept to the edges
        float hold = k * keep * (0.35 + 1.3 * rim + 0.45 * smoothstep(0.2, 0.8, length(vP)));
        // Dust caked along the foot of the glass and into its corners.
        float pile = rim * 0.55 + low * 0.3 + (film - 0.5) * 0.7 + (rag - 0.5) * 0.35 + (speck - 0.5) * 0.12;
        float th = 1.08 - k * 0.62;
        float cake = smoothstep(th - 0.05, th + 0.35, pile);
        vec3 dirt = mix(shade, lit * 0.8, clamp(0.3 + (rag - 0.5) * 1.2 + (speck - 0.5) * 0.7, 0.0, 1.0));
        col = over(A, col, mix(shade, lit, 0.5), (0.12 + 0.25 * film) * rim * k);
        vec3 c1 = clots(fan, 2.2, hold * 0.6, 0.0);
        vec3 c2 = clots(fan + vec2(3.3, 1.1), 3.6, hold * 0.5, 17.0);
        col = over(A, col, lit, 0.16 * smoothstep(0.55, 0.95, scud) * smoothstep(0.4, 0.8, sweep) * coat.y * (0.4 + rim));
        col = over(A, col, dirt, cake * (0.5 + 0.3 * speck));
        float grit = h1(floor(p * 260.0));
        float rough = 0.6 + 0.4 * speck + 0.2 * grit;
        col = over(A, col, mix(shade * 0.9, lit * 0.95, c1.y * 0.8 + grit * 0.2), c1.x * 0.75 * rough);
        col = over(A, col, mix(shade * 0.9, lit * 0.95, c2.y * 0.8 + grit * 0.2), c2.x * 0.7 * rough);
        float shed = max(c1.z, c2.z);
        vec2 g1 = grains(p, 95.0, min(0.9, shed * 0.55 + hold * (0.04 + 0.25 * rim) + cake * 0.4), 0.0);
        vec2 g2 = grains(p + 1.3, 42.0, min(0.9, shed * 0.4 + hold * 0.05), 31.0);
        col = over(A, col, mix(shade * 0.85, lit * 1.15, g1.y), g1.x * 0.7);
        col = over(A, col, mix(shade * 0.8, lit * 1.1, g2.y), g2.x * 0.8);
      }
      if (coat.z > 0.005) {
        float push = clamp(gust, 0.0, 1.0), wet = coat.z * mix(1.0, 0.3 + 0.7 * rim, coat.w);
        vec4 d = drops(fan, 8.5, wet * 0.24, push, 3.0);
        vec4 e = drops(p + 3.0, 24.0, wet * 0.12, 0.0, 11.0);
        vec4 w = d.w > e.w ? d : e;
        // Upper half dark, lower half catching the sky, as a drop turns the world over.
        float rimd = smoothstep(0.25, 0.95, w.z);
        float lo = smoothstep(0.1, -0.8, w.y) * smoothstep(0.2, 0.7, w.z);
        float up = smoothstep(-0.1, 0.7, w.y);
        float hi = 1.0 - smoothstep(0.05, 0.28, length(w.xy - vec2(-0.3, 0.45)));
        float a = w.w * (0.06 + 0.26 * rimd * up + 0.22 * lo + 0.22 * hi);
        col = over(A, col, mix(sky * 0.2, sky * 2.6, clamp(lo * 0.75 + hi, 0.0, 1.0)), a);
      }
      if (A < 0.004) discard;
      gl_FragColor = vec4(col, clamp(A, 0.0, 1.0));
    }`;

  function windshield(THREE, group, tex) {
    const U = { map: { value: tex }, coat: { value: new THREE.Vector4() }, aspect: { value: 1 }, time: { value: 0 }, flow: { value: 0 }, gust: { value: 0 }, sand: { value: new THREE.Color() }, sky: { value: new THREE.Color() } };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: GLASS,
      transparent: true, depthTest: false, depthWrite: false, premultipliedAlpha: true,
    }));
    mesh.name = 'windshield';
    mesh.frustumCulled = false;
    mesh.renderOrder = 4.5; // under the markers for distant enemies
    mesh.visible = false;
    group.add(mesh);
    const G = { sand: 0, blow: 0, wet: 0 };
    return {
      G,
      hide() { mesh.visible = false; },
      reset() { G.sand = G.blow = G.wet = 0; mesh.visible = false; },
      update(s, o, dust, dt) {
        const speed = Math.min(1.5, o.speed / 40), storm = s.storm || 0, rain = s.rain || 0;
        // Sand builds up over some seconds in a storm and is scoured off once clear.
        const target = storm * (0.9 + 0.1 * Math.sin(s.clock * 0.4));
        if (target > G.sand) G.sand = Math.min(target, G.sand + dt * 0.12 * (0.5 + speed));
        else G.sand = Math.max(target, G.sand - dt * (storm > 0.3 ? 0.02 : 0.12 + rain * 0.3));
        G.blow += (storm * (0.6 + 0.4 * Math.sin(s.clock * 1.7)) * Math.min(1.2, 0.4 + speed) - G.blow) * Math.min(1, dt * 3);
        G.wet += (rain - G.wet) * Math.min(1, dt * (rain > G.wet ? 0.8 : 0.25));
        mesh.visible = G.sand > 0.005 || G.blow > 0.005 || G.wet > 0.005;
        if (!mesh.visible) return;
        // From behind the craft the effect is kept lighter.
        const k = o.inside ? 1 : 0.85;
        U.coat.value.set(G.sand * k, G.blow * k, G.wet * k, o.inside ? 0 : 1);
        U.aspect.value = o.aspect;
        U.time.value = (U.time.value + dt) % 900;
        U.flow.value = (U.flow.value + dt * (0.2 + speed * 0.8)) % 200;
        U.gust.value = speed; // push of the air going past
        U.sand.value.copy(dust);
        const f = s.flash || 0;
        U.sky.value.setRGB(0.2 + f, 0.22 + f, 0.26 + f);
      },
    };
  }

  /** `group` and `tex` come from the weather layer that owns this. */
  function create(THREE, group, tex) {
    const drops = rainfall(THREE, group), bolts = lightning(THREE, group), glass = windshield(THREE, group, tex);
    const api = {
      tex, GLOOM, flash: 0, wet: false, drift: { x: 0, y: 0 },
      glass: glass.G,
      aim: bolts.angle,
      /** facing: the map bearing the camera looks along. */
      update(s, cam, terrain, mode, R, dt, facing) {
        api.flash = s.flash || 0;
        if (!(s.rain > 0.01) && !api.wet) return;
        api.wet = s.rain > 0.01;
        api.drift.x += s.dir.x * 0.006 * (dt || 0);
        api.drift.y += s.dir.y * 0.006 * (dt || 0);
        drops.update(s, cam, terrain.heightAt(cam.x, cam.z), mode, R, dt);
        bolts.update(s, cam, terrain, mode, R, facing);
        WET_U.uWetBolt.value[0] = mode === 2 ? 0 : bolts.angle.x; WET_U.uWetBolt.value[1] = mode === 2 ? -1 : bolts.angle.z;
      },
      shield(s, o, dust, dt) {
        if (s) glass.update(s, o, dust, dt);
        else glass.hide();
      },
      reset: glass.reset,
    };
    return api;
  }

  D.FPRain = { create, shade, lights, GLOOM, wetU: WET_U, wetGLSL: WET_GLSL };
})(typeof window !== 'undefined' ? window : globalThis);
