/* global Dune2 */
/** Wind-blown dust and sandstorms in the 3D view; thunderstorms ride along from rain.js. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  /** Tileable cloudy noise. */
  function noiseTexture(THREE) {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    const lattice = (n, seed) => {
      const g = new Float32Array(n * n);
      for (let i = 0; i < g.length; i++) g[i] = D.FPTerrain.noise((i % n) + seed * 97, Math.floor(i / n) + seed * 31);
      return (x, y) => {
        const fx = x * n;
        const fy = y * n;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        let tx = fx - ix;
        let ty = fy - iy;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const at = (a, b) => g[(b % n) * n + (a % n)];
        const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
        const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
        return a + (b - a) * ty;
      };
    };
    const oct = [lattice(4, 1), lattice(8, 2), lattice(16, 3), lattice(32, 4)];
    const fine = lattice(64, 5);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const v = y / S;
        const n = oct[0](u, v) * 0.45 + oct[1](u, v) * 0.28 + oct[2](u, v) * 0.17 + oct[3](u, v) * 0.1;
        const i = (y * S + x) * 4;
        const b = 255 * (1 - Math.abs(oct[1](v + 0.3, u) - 0.5) * 1.4 - Math.abs(oct[2](v, u + 0.5) - 0.5) * 0.8 - Math.abs(oct[3](u + 0.2, v) - 0.5) * 0.5);
        data[i] = Math.max(0, Math.min(255, (n - 0.5) * 1.8 * 255 + 128));
        data[i + 1] = Math.max(0, Math.min(255, b));
        data[i + 2] = Math.max(0, Math.min(255, (oct[0](u + 0.5, v + 0.25) * 0.7 + fine(u, v) * 0.3 - 0.5) * 560 + 128));
        data[i + 3] = 255;
      }
    }
    const t = new THREE.DataTexture(data, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  const VERT = `
    attribute vec3 iPos; attribute vec4 iData; attribute float iGround;
    uniform vec3 windDir; uniform float fogDen; uniform vec3 sunDir; uniform float wisp; uniform float over; varying float vAhead;
    varying vec2 vUv; varying float vA; varying float vSeed; varying float vFog; varying float vH; varying float vTop;
    void main() {
      vUv = position.xy;
      vSeed = iData.w;
      vec4 mv = viewMatrix * vec4(iPos, 1.0);
      vec3 wv = (viewMatrix * vec4(windDir, 0.0)).xyz;
      float l = length(wv.xy);
      vec2 ax = l > 1e-3 ? wv.xy / l : vec2(1.0, 0.0);
      vec2 pe = vec2(-ax.y, ax.x);
      vec2 off = ax * position.x * iData.x * mix(1.0, iData.y, l) + pe * position.y * iData.x;
      vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 5.0);
      mv.xy += off;
      // World height of this corner, to soften where dust meets the ground.
      vec3 up = vec3(viewMatrix[1][0], viewMatrix[1][1], viewMatrix[1][2]);
      vH = iPos.y + dot(off, up.xy) - iGround;
      vTop = dot(off, up.xy) / max(iData.x, 1e-3);
      float d = max(0.1, -mv.z);
      vFog = 1.0 - exp(-fogDen * fogDen * d * d);
      vA = iData.z * smoothstep(0.4, 2.0 + iData.x * 0.8, d);
      if (wisp > 0.5 && over < 0.5) vA *= smoothstep(0.5, 0.9, abs(wv.x));
      mv.z += over * iData.x * 0.6;
      gl_Position = projectionMatrix * mv;
    }`;

  const FRAG = `
    uniform sampler2D map; uniform vec3 color; uniform vec3 fogCol; uniform float time; uniform float streak;
    uniform vec3 sunCol; uniform float backK; uniform float wisp;
    varying vec2 vUv; varying float vA; varying float vSeed; varying float vFog; varying float vH; varying float vTop; varying float vAhead;
    void main() {
      float r = length(vUv) * 2.0;
      float body = 1.0 - smoothstep(0.15, 1.0, r);
      vec2 q = vUv * vec2(0.6, 0.9) + vSeed * 7.31 + vec2(-time * 0.08, time * 0.02);
      vec3 tx = texture2D(map, q).rgb;
      float fine = texture2D(map, q * vec2(1.3, 3.1) + vec2(-time * 0.1, 0.0)).b;
      float n = tx.r;
      float a = body * smoothstep(0.05, 0.85, n * 0.8 + tx.g * 0.25 + (fine - 0.5) * 0.35 + body * 0.12);
      // Long filaments where sand streams over the ground.
      if (wisp > 0.5) a = body * smoothstep(0.35, 0.9, texture2D(map, vec2(vUv.x * 0.25 - time * 0.12, vUv.y * 1.6) + vSeed * 3.7).r + (fine - 0.5) * 0.4);
      a = mix(a, body, streak);
      a *= vA * smoothstep(-0.3, 1.0, vH);
      if (a < 0.004) discard;
      float shade = 0.72 + (tx.g - 0.6) * 0.5 + (n - 0.5) * 0.3 + vTop * 0.45;
      vec3 c = color * (0.95 * shade + 0.2);
      // Dust lights up when the sun is behind it.
      c += sunCol * vAhead * backK * (0.55 - 0.3 * body);
      gl_FragColor = vec4(mix(c, fogCol, vFog * 0.45), a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  /** `wisp` draws the fine filaments of sand driven along the ground. */
  function layer(THREE, group, tex, shared, max, streak, wisp) {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const pos = new Float32Array(max * 3);
    const data = new Float32Array(max * 4);
    const ground = new Float32Array(max);
    const attr = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', attr(pos, 3));
    geo.setAttribute('iData', attr(data, 4));
    geo.setAttribute('iGround', attr(ground, 1));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex },
        windDir: { value: new THREE.Vector3(1, 0, 0) },
        fogDen: { value: 0 },
        fogCol: { value: new THREE.Color() },
        color: { value: new THREE.Color() },
        time: { value: 0 },
        streak: { value: streak },
        wisp: { value: wisp ? 1 : 0 },
        ...shared,
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.visible = false;
    group.add(mesh);
    const seeds = [];
    for (let i = 0; i < max; i++) {
      seeds.push({ x: Math.random(), z: Math.random(), h: Math.random(), s: Math.random(), k: 0.75 + Math.random() * 0.5, p: Math.random(), r: 0.6 + Math.random() * 0.8 });
    }
    return { geo, mat, mesh, pos, data, ground, seeds, max };
  }

  const WALL_VERT = `varying vec2 vUv; varying vec3 vW;
    void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const WALL_FRAG = `uniform sampler2D map; uniform vec3 color; uniform float time; uniform float alpha;
    varying vec2 vUv; varying vec3 vW;
    void main(){
      vec2 p = vec2(vUv.x * 8.0, vUv.y * 1.4);
      vec3 t1 = texture2D(map, p + vec2(time * 0.01, -time * 0.04)).rgb;
      float n = t1.r;
      float m = texture2D(map, p * 2.3 + vec2(-time * 0.02, -time * 0.07)).r;
      float lit = n - texture2D(map, p + vec2(time * 0.01, 0.05 - time * 0.04)).r;
      float top = 0.55 + (texture2D(map, vec2(vUv.x * 3.0 + time * 0.005, 0.3)).r - 0.5) * 0.6;
      float edge = 1.0 - smoothstep(top - 0.25, top + 0.1, vUv.y + (n - 0.5) * 0.25);
      float sides = smoothstep(0.0, 0.15, vUv.x) * smoothstep(1.0, 0.85, vUv.x);
      float a = edge * sides * alpha;
      if (a < 0.004) discard;
      vec3 c = color * (0.55 + 0.5 * vUv.y + (n - 0.5) * 0.45 + (m - 0.5) * 0.2 + clamp(lit, -0.2, 0.2) * 0.8);
      gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  const wrap = (v, n) => ((v % n) + n) % n;
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  D.FPWeather = {
    create(THREE, scene) {
      const group = new THREE.Group();
      group.name = 'weather';
      scene.add(group);
      const tex = noiseTexture(THREE);
      const light = { sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, backK: { value: 0 }, over: { value: 0 } };
      const streams = layer(THREE, group, tex, light, 120, 0, true);
      const calm = layer(THREE, group, tex, light, 40, 0);
      const sheets = layer(THREE, group, tex, light, 240, 0);
      const clouds = layer(THREE, group, tex, light, 220, 0);
      const grit = layer(THREE, group, tex, light, 700, 1);
      streams.mesh.renderOrder = 1;
      const still = { dir: { x: 0, y: -1 }, travel: { x: 0, y: 0 }, clock: 0 };
      grit.mesh.renderOrder = 3;

      const wallGeo = new THREE.CylinderGeometry(700, 700, 360, 64, 1, true, -Math.PI * 0.5, Math.PI);
      wallGeo.translate(0, 150, -700);
      const wallMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: tex }, color: { value: new THREE.Color() }, time: { value: 0 }, alpha: { value: 0 } },
        vertexShader: WALL_VERT,
        fragmentShader: WALL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const wall = new THREE.Mesh(wallGeo, wallMat);
      wall.frustumCulled = false;
      wall.renderOrder = 1;
      wall.visible = false;
      group.add(wall);

      const dust = new THREE.Color(0.72, 0.5, 0.32);
      const rain = D.FPRain.create(THREE, group, tex);

      function fill(L, s, cam, terrain, o) {
        const n = Math.min(L.max, Math.round(o.count));
        L.mesh.visible = n > 0 && o.alpha > 0.002;
        if (!L.mesh.visible) return;
        const u = L.mat.uniforms;
        u.windDir.value.set(s.dir.x, 0, s.dir.y);
        u.fogDen.value = scene.fog.density;
        u.fogCol.value.copy(scene.fog.color);
        u.color.value.copy(dust).multiplyScalar(o.tint || 1);
        u.time.value = s.clock;
        const R = o.range;
        const span = R * 2;
        for (let i = 0; i < n; i++) {
          const p = L.seeds[i];
          const x = cam.x + wrap(p.x * span + s.travel.x * p.k - cam.x, span) - R;
          const z = cam.z + wrap(p.z * span + s.travel.y * p.k - cam.z, span) - R;
          const g = terrain.heightAt(x, z);
          const life = wrap(s.clock * o.rate * p.r + p.p, 1);
          const fade = Math.sin(life * Math.PI);
          const edge = 1 - smooth(R * 0.7, R, Math.hypot(x - cam.x, z - cam.z));
          const lift = o.lift(p, life);
          L.pos[i * 3] = x;
          L.pos[i * 3 + 1] = (o.base != null ? Math.max(g, o.base) : g) + lift;
          L.pos[i * 3 + 2] = z;
          L.ground[i] = g;
          L.data[i * 4] = o.size(p, life);
          L.data[i * 4 + 1] = o.stretch;
          const gate = o.extra && i >= o.extra ? o.extraK : 1;
          let gust = 1;
          if (o.gust) {
            // Gusts sweep across the desert in loose bands.
            const along = (x * s.dir.x + z * s.dir.y - (s.travel.x + s.travel.y) * (s.dir.x + s.dir.y) * 0.8) * 0.07;
            gust = 0.35 + 1.1 * smooth(0.2, 0.9, 0.5 + 0.5 * Math.sin(along + Math.sin((x * s.dir.y + z * s.dir.x) * 0.05) * 2));
          }
          L.data[i * 4 + 2] = (o.veil ? o.veil(x, z) : 1) * o.alpha * gate * fade * edge * gust * (0.6 + p.s * 0.6);
          L.data[i * 4 + 3] = p.p;
        }
        L.geo.instanceCount = n;
        L.geo.attributes.iPos.needsUpdate = true;
        L.geo.attributes.iData.needsUpdate = true;
        L.geo.attributes.iGround.needsUpdate = true;
      }

      return {
        group,
        rain,
        /** Sand and water on the windshield while flying; a null state hides it. */
        shield(s, o, dt) {
          rain.shield(s, o, dust, dt);
        },
        setDust(c) {
          dust.setRGB(c[0], c[1], c[2]);
        },
        setLight(dir, k, col) {
          light.sunDir.value.copy(dir);
          light.sunCol.value.copy(col);
          light.backK.value = k;
        },
        /** Sand driven across the ground seen by the command camera. */
        overhead(s, cam, terrain, R, dt, veil) {
          light.over.value = 1;
          rain.update(s, cam, terrain, 2, R, dt);
          rain.shield(null);
          // Rain lays the dust.
          const dry = s.kind === 'rain' ? 0 : 1, w = s.wind * dry, st = s.storm;
          still.dir = s.dir;
          still.clock = s.clock;
          still.travel.x += s.dir.x * 3 * (dt || 0);
          still.travel.y += s.dir.y * 3 * (dt || 0);
          grit.mesh.visible = wall.visible = false;
          const r = R * 1.15;
          fill(calm, still, cam, terrain, { veil, count: 24, range: r, rate: 0.04, alpha: 0.035 * (1 - st) * (1 - (s.rain || 0)), stretch: 2.5, size: (p) => 40 + p.s * 50, lift: () => 8, tint: 1.05 });
          fill(streams, s, cam, terrain, { veil, count: w < 0.01 ? 0 : 120, range: r, rate: 0.35, alpha: 0.26 * w, stretch: 4, gust: true, size: (p) => 10 + p.s * 14, lift: (p) => 3 + p.h * 3, tint: 1.15 });
          fill(sheets, s, cam, terrain, { veil, count: w > 0.01 || st > 0.01 ? 160 : 0, extra: 70, gust: st < 0.5, extraK: st, range: r, rate: 0.3, alpha: 0.22 * w * (1 - st * 0.6) + 0.06 * st, stretch: 3, size: (p, t) => (10 + p.s * 14) * (0.7 + t * 0.6), lift: (p, t) => 4 + t * 6, tint: 1.2 - st * 0.3 });
          fill(clouds, s, cam, terrain, { veil, count: st > 0.01 || w > 0.01 ? 160 : 0, extra: 40, extraK: st, range: r, rate: 0.15, alpha: 0.09 * w + 0.1 * st, stretch: 2, size: (p, t) => (35 + p.s * 50) * (0.7 + t * 0.5), lift: (p, t) => 10 + p.h * 20, tint: 1.05 - st * 0.3 });
        },
        update(s, cam, terrain, air, dt, facing) {
          rain.update(s, cam, terrain, air ? 1 : 0, 0, dt, facing);
          light.over.value = 0;
          const high = air ? 2.5 : 1;
          const w = s.kind === 'rain' ? 0 : s.wind;
          const st = s.storm;

          // A thin haze of dust drifts even in still air.
          still.dir = s.dir;
          still.clock = s.clock;
          still.travel.x += s.dir.x * 1.5 * (dt || 0);
          still.travel.y += s.dir.y * 1.5 * (dt || 0);
          fill(calm, still, cam, terrain, {
            count: 40,
            range: 90 * high,
            rate: 0.06,
            alpha: 0.07 * (1 - st) * (1 - (s.rain || 0)),
            stretch: 2.5,
            size: (p) => (5 + p.s * 6) * high,
            lift: (p) => (1 + p.h * 2.5) * high,
            tint: 1.05,
          });

          // Ribbons of sand snaking along the ground.
          fill(streams, s, cam, terrain, {
            count: air || w < 0.01 ? 0 : 120,
            range: 36,
            rate: 0.4,
            alpha: 0.4 * w * (1 - st * 0.7),
            stretch: 6,
            gust: true,
            size: (p) => 0.7 + p.s * 0.8,
            lift: (p) => 0.45 + p.h * 0.4,
            tint: 1.25,
          });

          // Low sheets of sand skimming the ground.
          fill(sheets, s, cam, terrain, {
            count: w > 0.01 ? (st > 0.01 ? 240 : 120) : 0,
            extra: 120,
            gust: st < 0.5,
            extraK: st,
            range: 45 * high,
            rate: 0.35,
            alpha: 0.6 * w + 0.1 * st,
            stretch: 3.5,
            size: (p, t) => (1.4 + p.s * 2.0) * (0.7 + t * 0.6) * high,
            lift: (p, t) => 0.4 + p.h * 1.0 + t * 1.4,
            tint: 1.2 - st * 0.3,
          });

          // Billowing clouds that fill the air in a storm.
          fill(clouds, s, cam, terrain, {
            count: st > 0.01 ? 220 : w > 0.01 ? 50 : 0,
            extra: 50,
            extraK: st,
            range: 80 * high,
            rate: 0.18,
            alpha: 0.16 * w + 0.36 * st,
            stretch: 2.0,
            size: (p, t) => (5 + p.s * 8) * (0.7 + t * 0.5) * (1 + st * 0.8) * high,
            lift: (p, t) => 1.5 + p.h * (4 + st * 25) + t * 3,
            tint: 1.05 - st * 0.25,
          });

          // Fast grains streaking past the camera.
          fill(grit, s, cam, terrain, {
            count: w > 0.01 ? (st > 0.01 ? 700 : 250) : 0,
            extra: 250,
            extraK: st,
            range: 22,
            rate: 0.8,
            alpha: 0.3 * w + 0.2 * st,
            stretch: 10,
            base: cam.y - 3,
            size: (p) => 0.025 + p.s * 0.03,
            lift: (p) => 0.2 + p.h * (3.5 + st * 6),
            tint: 1.1,
          });

          // The storm front, a wall of sand rolling in from upwind.
          const approaching = s.kind === 'storm' && s.front < 1;
          wall.visible = approaching;
          if (approaching) {
            const dist = 520 * (1 - s.front) - 40;
            const F = D.FPFrame;
            wall.position.set(cam.x - s.dir.x * dist, terrain.heightAt(cam.x, cam.z), cam.z - s.dir.y * dist);
            // The wall's face looks downwind, toward +z in its own frame.
            wall.rotation.y = F.yaw(F.facingFromDir(-s.dir.x, -s.dir.y));
            wallMat.uniforms.color.value.copy(dust).multiplyScalar(0.75);
            wallMat.uniforms.time.value = s.clock;
            wallMat.uniforms.alpha.value = 0.95 * smooth(0, 0.15, s.front) * (1 - smooth(0.75, 1, s.front));
          }
        },
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
