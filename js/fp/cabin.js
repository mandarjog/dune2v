/* global Dune2 */
/**
 * The view from inside a tank. Each nation's crew compartment is a photographic
 * panorama with its vision port cut out, drawn over the world as seen from the
 * centre. The compartment swings round after the gunner's eye, so the crosshair
 * always stays inside the port.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const RAD = Math.PI / 180;

  // Extent of each panorama in radians. The files stack the picture above a
  // half-height mask of what is armor.
  const SPAN = 110 * RAD, TOP = 48 * RAD, BOT = -52 * RAD;
  // Reach of each port from its middle: left, right, up, down.
  const PORTS = {
    uk: [0.51, 0.51, 0.24, 0.24],
    ger: [0.56, 0.56, 0.19, 0.23],
    usa: [0.55, 0.55, 0.23, 0.23],
  };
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
    varying vec2 vP;
    const float SPAN = ${SPAN.toFixed(6)}, TOP = ${TOP.toFixed(6)}, BOT = ${BOT.toFixed(6)};
    void main(){
      vec3 d = normalize(toCab * vec3(vP * tanHalf, -1.0));
      float lon = atan(d.x, -d.z), lat = asin(clamp(d.y, -1.0, 1.0));
      vec2 uv = clamp(vec2(lon / SPAN * 0.5 + 0.5, (lat - BOT) / (TOP - BOT)), 0.002, 0.998);
      vec3 c = texture2D(map, vec2(uv.x, (1.0 + 2.0 * uv.y) / 3.0)).rgb;
      float a = smoothstep(0.15, 0.85, texture2D(map, vec2(uv.x, uv.y / 3.0)).g);
      c = pow(c, vec3(2.2));
      // Undo some of the tone curve so the photograph comes out as it was taken.
      vec3 y = min(c, 0.85), A = 2.51 - 2.43 * y, B = 0.59 * y - 0.03;
      c = (B + sqrt(B * B + 4.0 * A * 0.14 * y)) / (2.0 * A) * 1.0;
      gl_FragColor = vec4(min(c * tint * gain * (1.0 + flash), 2.1), a);
    }`;

  function create(THREE, scene) {
    const tex = {}, loading = {};
    const U = { map: { value: null }, toCab: { value: new THREE.Matrix3() }, tanHalf: { value: new THREE.Vector2() }, tint: { value: new THREE.Vector3(1, 1, 1) }, flash: { value: new THREE.Vector3() }, gain: { value: 1 } };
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

    return {
      mesh,
      state: () => s,
      load,
      ready: (nation) => !!tex[nation],
      enter(nation) {
        s = { nation, yaw: null, pitch: 0, flare: 0, hull: null };
        U.map.value = tex[nation];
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
       * Place the compartment for this frame. o: { hull, look, pitch, roll, speed, time, kick, light, exposure }.
       */
      update(camera, o, dt) {
        const F = D.FPFrame;
        // Turning the hull carries the compartment with it, just as it carries the view.
        if (s.yaw != null) s.yaw += F.angleDiff(s.hull, o.hull);
        s.hull = o.hull;
        follow(s, PORTS[s.nation], o.look, o.pitch, dt);
        // A slow sway of the head as the tank rolls over the ground.
        const w = o.speed, t = o.time;
        const nod = (Math.sin(t * 7.3) * 0.6 + Math.sin(t * 11.9 + 1) * 0.4) * 0.0035 * w + o.kick * 0.018;
        const lean = Math.sin(t * 5.1) * 0.004 * w;
        e.set(s.pitch + nod, F.yaw(s.yaw), o.roll + lean);
        m.makeRotationFromEuler(e).transpose().multiply(camera.matrixWorld);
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
