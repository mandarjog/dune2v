/* global Dune2 */
/**
 * The view from inside a tank. Each nation's crew compartment is a photographic
 * panorama with its vision port cut out, drawn over the world as seen from the
 * centre. The compartment swings round after the gunner's eye, so the crosshair
 * always stays inside the port. The flat-painted front of the picture is hung on a flat
 * plate, and daylight and gunfire come in through the opening.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const RAD = Math.PI / 180;

  // Extent of each panorama in radians. The files stack the picture above a
  // half-height mask of what is armor; the opening itself is cut from CUTS below.
  const SPAN = 110 * RAD, TOP = 48 * RAD, BOT = -52 * RAD;
  // Reach of each port from its middle: left, right, up, down.
  const PORTS = {
    uk: [0.51, 0.51, 0.24, 0.24],
    ger: [0.56, 0.56, 0.19, 0.23],
    usa: [0.55, 0.55, 0.23, 0.23],
  };
  // Outline of each opening in pixels of the 2400x960 picture: half width at the top and
  // at the bottom, top row, bottom row, corner radius. `deep` is how far into the armor
  // the light on the cut reaches, `wall` the half width of the flat front plate, `tabs`
  // where bracket ends hang into the opening (pixels off center), `steel` the bare metal.
  const CUTS = {
    uk: { cut: [318, 318, 326, 594, 28], deep: 0.016, wall: 0.66, tabs: 0, steel: [0.05, 0.046, 0.043] },
    ger: { cut: [351, 351, 346, 589, 14], deep: 0.04, wall: 0.7, tabs: 213, steel: [0.05, 0.045, 0.038] },
    usa: { cut: [342, 351, 336, 586, 16], deep: 0.018, wall: 0.66, tabs: 0, steel: [0.05, 0.05, 0.043] },
  };
  const PX = SPAN / 1200, PY = (TOP - BOT) / 960;
  const FOV = 62;
  const PITCH = [-0.4, 0.3];

  /** Carry an axis after the aim: free play near the middle of the port, never past `lo`..`hi`. */
  function trail(at, aim, lo, hi, rate, dt) {
    let off = aim - at;
    const free = (off < 0 ? -lo : hi) * 0.45;
    const over = Math.sign(off) * Math.max(0, Math.abs(off) - free);
    off -= over * (1 - Math.exp(-dt * rate));
    off = Math.max(lo, Math.min(hi, off));
    return aim - off;
  }

  /** Where the compartment faces next. Yaw grows to the right and pitch upward. */
  function follow(s, port, look, pitch, dt) {
    const [l, r, u, d] = port;
    if (s.yaw == null) return Object.assign(s, { yaw: look, pitch: Math.max(-0.12, Math.min(0.08, pitch + 0.04)) });
    s.yaw = trail(s.yaw, look, -l * 0.72, r * 0.72, 7, dt);
    s.pitch = trail(s.pitch, pitch, -d * 0.62, u * 0.62, 7, dt);
    return s;
  }

  const FRAG = `
    uniform sampler2D map; uniform mat3 toCab; uniform vec2 tanHalf; uniform vec3 tint; uniform vec3 flash; uniform float gain;
    uniform vec4 cut; uniform vec4 shape; uniform vec3 steel; uniform vec3 sky; uniform vec3 sand; uniform vec3 sunCol; uniform vec3 sunDir;
    varying vec2 vP;
    const float SPAN = ${SPAN.toFixed(6)}, TOP = ${TOP.toFixed(6)}, BOT = ${BOT.toFixed(6)};
    const vec2 TEXEL = vec2(1.0 / 2400.0, 1.0 / 1440.0);
    vec2 at(vec2 p){
      vec2 uv = clamp(vec2(p.x / SPAN * 0.5 + 0.5, (p.y - BOT) / (TOP - BOT)), 0.002, 0.998);
      return vec2(uv.x, (1.0 + 2.0 * uv.y) / 3.0);
    }
    float lum(vec3 c){ return dot(c, vec3(0.3, 0.55, 0.15)); }
    void main(){
      vec3 d = normalize(toCab * vec3(vP * tanHalf, -1.0));
      float lon = atan(d.x, -d.z);
      // The picture was painted flat, so hang its middle on a flat front plate: straight
      // edges in the picture stay straight in the view. Past the plate's corners the
      // correction eases off toward the side walls.
      float hz = length(d.xz) + 1e-5, front = -d.z / hz, k = 0.1;
      float h = clamp(0.5 + 0.5 * (front - shape.z) / k, 0.0, 1.0);
      float wall = mix(shape.z, front, h) + k * h * (1.0 - h);
      // Hung a little larger, so the straightened opening shows no less of the outside.
      vec2 p = vec2(lon, atan(d.y, wall * hz)) / 1.04;

      // Signed distance from the opening, positive on the armor.
      vec2 q = p - vec2(0.0, cut.z);
      float hw = mix(cut.y, cut.x, clamp(q.y / cut.w * 0.5 + 0.5, 0.0, 1.0));
      vec2 e = abs(q) - vec2(hw, cut.w) + shape.x;
      float dist = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - shape.x;
      vec2 out2 = ((e.x > 0.0 && e.y > 0.0) ? normalize(e) : (e.x > e.y ? vec2(1, 0) : vec2(0, 1))) * sign(q);
      // Ends of the two brackets that hang into the German opening.
      if (shape.w > 0.0) {
        vec2 b = vec2(abs(q.x + 0.008) - shape.w, q.y - cut.w);
        float tab = length(vec2(b.x, min(b.y + 0.012, 0.0))) - 0.0095;
        if (-tab > dist) { dist = -tab; out2 = vec2(0, 1); }
      }
      float px = max(fwidth(dist), 1e-5);
      vec2 uv = at(p), gx = dFdx(uv), gy = dFdy(uv);
      float a = clamp(dist / px + 0.5, 0.0, 1.0);
      if (a <= 0.0) discard;
      vec2 inward = -out2;

      vec3 c = textureGrad(map, uv, gx, gy).rgb;
      vec2 relief = vec2(0.0);
      if (dist < 0.6) {
        vec2 o = TEXEL * 2.5;
        float l = lum(textureGrad(map, uv - vec2(o.x, 0), gx, gy).rgb), r = lum(textureGrad(map, uv + vec2(o.x, 0), gx, gy).rgb);
        float b = lum(textureGrad(map, uv - vec2(0, o.y), gx, gy).rgb), u = lum(textureGrad(map, uv + vec2(0, o.y), gx, gy).rgb);
        relief = clamp(-vec2(r - l, u - b) * 4.0, -1.0, 1.0);
      }
      c = pow(c, vec3(2.2));
      // Undo some of the tone curve so the photograph comes out as it was taken.
      vec3 y = min(c, 0.85), A = 2.51 - 2.43 * y, B = 0.59 * y - 0.03;
      c = (B + sqrt(B * B + 4.0 * A * 0.14 * y)) / (2.0 * A) * 1.0;

      // Daylight through the opening: sky from above, bounce off the sand from below,
      // and the sun itself when it stands ahead.
      float ahead = smoothstep(-0.1, 0.5, -sunDir.z);
      vec3 amb = mix(sand, sky, 0.5 + 0.5 * inward.y);
      vec3 direct = sunCol * ahead * max(dot(normalize(vec3(inward, -0.5)), sunDir), 0.0);
      vec3 day = amb + direct;
      float dd = max(dist, 0.0);
      float near = exp(-dd / 0.18);
      float face = clamp(0.6 + 0.7 * dot(relief, inward), 0.15, 1.3);
      vec3 lit = c * (tint + day * (1.3 * near * face + 0.1 * ahead));
      // The thickness of the plate around the opening catches the light outside,
      // most at its outer edge. Dark recesses still show some of it.
      float deep = exp(-dd / shape.y);
      vec3 alb = c * 1.8 + steel * (0.12 + 0.6 * min(lum(c) * 14.0, 1.0));
      lit += alb * day * deep * 1.3 / (1.0 + 6.0 * lum(c));
      float edge = 1.0 - smoothstep(0.001, 0.005, dd);
      lit += (steel * 0.8 + min(c, 0.06) * 0.5) * day * edge * (0.45 + 0.35 * inward.y);

      // Gunfire flares in through the port and dies away toward the walls.
      vec2 f = (p - vec2(0.0, -0.12)) * vec2(1.0, 1.6);
      float fl = 0.4 + 1.1 * exp(-dot(f, f) * 2.2) * (0.75 + 0.4 * face);
      gl_FragColor = vec4(min(lit * gain * (1.0 + flash * fl), 2.1), a);
    }`;

  function create(THREE, scene) {
    const tex = {}, loading = {};
    const U = { map: { value: null }, toCab: { value: new THREE.Matrix3() }, tanHalf: { value: new THREE.Vector2() }, tint: { value: new THREE.Vector3(1, 1, 1) }, flash: { value: new THREE.Vector3() }, gain: { value: 1 },
      cut: { value: new THREE.Vector4() }, shape: { value: new THREE.Vector4() }, steel: { value: new THREE.Vector3() },
      sky: { value: new THREE.Vector3() }, sand: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Vector3() }, sunDir: { value: new THREE.Vector3(0, 0, 1) } };
    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    mesh.name = 'cabin';
    mesh.frustumCulled = false;
    mesh.renderOrder = 1000;
    mesh.visible = false;
    scene.add(mesh);

    const m = new THREE.Matrix4(), e = new THREE.Euler(0, 0, 0, 'YXZ');
    let sun = null, hemi = null;
    let s = { nation: null, yaw: null, pitch: 0, flare: 0 };

    function load(nation) {
      if (!PORTS[nation]) return Promise.reject(new Error('no cabin for ' + nation));
      if (!loading[nation]) {
        loading[nation] = new THREE.TextureLoader().loadAsync('assets/fp/cabin_' + nation + '.jpg').then((t) => {
          t.colorSpace = THREE.NoColorSpace;
          t.anisotropy = 4;
          return (tex[nation] = t);
        });
        loading[nation].catch(() => delete loading[nation]);
      }
      return loading[nation];
    }

    /** Take the light outside from the scene's own sun and sky. `m` turns the world into the compartment. */
    function daylight(light) {
      const dim = Math.min(1.4, (light[0] + light[1] + light[2]) / 3);
      if (!sun || !hemi) {
        U.sky.value.set(0.8, 0.8, 0.8).multiplyScalar(dim);
        U.sand.value.set(0.8, 0.65, 0.5).multiplyScalar(dim);
        U.sunCol.value.set(0, 0, 0);
        return;
      }
      U.sunDir.value.subVectors(sun.position, sun.target.position).normalize().transformDirection(m);
      const c = sun.color, g = hemi.groundColor, k = hemi.color, power = Math.min(1.2, sun.intensity / 3.4);
      // How much of the sunset is in the light, read from the warmth of the sun.
      const warm = Math.max(0, Math.min(1, (c.r - c.b + 0.06) / 0.68));
      U.sunCol.value.set(c.r, c.g, c.b).multiplyScalar(power * 1.3);
      const lift = 0.75 * dim;
      U.sky.value.set(k.r * (1 + 0.45 * warm), k.g * (1 + 0.12 * warm), k.b * (1 - 0.2 * warm)).multiplyScalar(lift * 1.2);
      U.sand.value.set(g.r, g.g, g.b).multiplyScalar(lift * 2.4);
    }

    return {
      mesh,
      state: () => s,
      load,
      ready: (nation) => !!tex[nation],
      enter(nation) {
        s = { nation, yaw: null, pitch: 0, flare: 0, hull: null };
        U.map.value = tex[nation];
        const { cut: [top, bot, y0, y1, r], deep, wall, tabs, steel } = CUTS[nation];
        U.cut.value.set(top * PX, bot * PX, TOP - ((y0 + y1) / 2) * PY, ((y1 - y0) / 2) * PY);
        U.shape.value.set(r * PX, deep, Math.cos(wall), tabs * PX);
        U.steel.value.fromArray(steel);
        sun = scene.children.find((l) => l.isDirectionalLight && l.name !== 'nearShadow');
        hemi = scene.children.find((l) => l.isHemisphereLight);
        mesh.visible = true;
      },
      leave() {
        mesh.visible = false;
        s = { nation: null, yaw: null, pitch: 0, flare: 0 };
      },
      /** Gunfire lights up the plates. */
      flare(k) {
        s.flare = Math.max(s.flare, k);
      },
      /**
       * Place the compartment for this frame. o: { hull, look, pitch, roll, nod, lean, kick, light, exposure }.
       */
      update(camera, o, dt) {
        const F = D.FPFrame;
        // Turning the hull carries the compartment with it, just as it carries the view.
        if (s.yaw != null) s.yaw += F.angleDiff(s.hull, o.hull);
        s.hull = o.hull;
        follow(s, PORTS[s.nation], o.look, o.pitch, dt);
        // The hull's suspension shifts the compartment against the driver's eye.
        e.set(s.pitch + (o.nod || 0) + o.kick * 0.018, F.yaw(s.yaw), o.roll + (o.lean || 0));
        m.makeRotationFromEuler(e).transpose();
        daylight(o.light);
        m.multiply(camera.matrixWorld);
        U.toCab.value.setFromMatrix4(m);
        const ty = Math.tan((camera.fov * RAD) / 2);
        U.tanHalf.value.set(ty * camera.aspect, ty);
        s.flare = Math.max(0, s.flare - dt * 5);
        const fl = s.flare * s.flare;
        U.flash.value.set(fl * 1.1, fl * 0.7, fl * 0.35);
        U.tint.value.set(o.light[0], o.light[1], o.light[2]);
        U.gain.value = 1 / (o.exposure || 1);
      },
    };
  }

  D.FPCabin = { create, follow, trail, PORTS, FOV, PITCH };
})(typeof window !== 'undefined' ? window : globalThis);
