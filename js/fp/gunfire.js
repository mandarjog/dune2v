/* global Dune2 */
/**
 * Cannon fire and hits on armor, seen from the tank.
 * A gun throws out a ragged bulb of burning gas that is gone in a tenth of a
 * second, a few burning grains of propellant, and a jet of smoke that stalls,
 * rolls over and frays. A shell bursts on the plate it struck: a hard flash, a
 * splash of sparks off the plate, a short burst of fire and a compact cloud of
 * soot. The flashes are shaped in assets/fp/gun_flash.jpg (R heat, G order of
 * burning out, B glow). js/fp/effects.js keeps the older effects for the other views.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 4242;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const fin = (v) => Number.isFinite(v);

  const SPARK = 0, JET = 1, STAR = 2, LOBE = 3, HALO = 4;

  // iA: place, half width. iB: axis (or velocity), length. iC: kind, age 0..1, seed, gain.
  // iD: frame, heat, pull toward the eye, cover.
  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD;
    uniform float scale; uniform float fogDen;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR;
    void main() {
      float kind = iC.x;
      vec3 c = (viewMatrix * vec4(iA.xyz, 1.0)).xyz;
      vec3 ax = mat3(viewMatrix) * iB.xyz;
      float d = max(0.1, -c.z);
      float px = d / scale;
      vec2 q = position.xy * 2.0;
      float al = length(ax);
      vec3 an = al > 1e-4 ? ax / al : vec3(1.0, 0.0, 0.0);
      vec3 toC = c / max(length(c), 1e-3);
      float across = length(cross(an, toC));
      float gain = iC.w, w = iA.w;
      vec3 p = c;
      vec2 uv = q;
      float face = 1.0;
      if (kind < 0.5) {
        // A spark: its head where it is, its tail back along the way it came.
        vec3 tail = c - ax * iB.w;
        tail.z = min(tail.z, -0.3);
        float core = max(w, 0.75 * px);
        gain *= mix(0.45, 1.0, w / core);
        vec2 dv = c.xy / d - tail.xy / -tail.z;
        float L = length(dv);
        vec2 dir = L > 1e-6 ? dv / L : vec2(1.0, 0.0);
        float e = position.x + 0.5;
        p = mix(tail, c, e);
        float R = core * 3.0;
        p.xy += dir * q.x * R + vec2(-dir.y, dir.x) * q.y * R;
        float len = L * d / core;
        uv = vec2(e * len + q.x * 3.0, q.y * 3.0);
        face = len;
      } else if (kind < 1.5) {
        // A jet of gas laid along its axis.
        vec3 s3 = cross(an, toC);
        float sl = length(s3);
        s3 = sl > 1e-3 ? s3 / sl : vec3(0.0, 1.0, 0.0);
        float e = position.x + 0.5;
        p = c + an * e * iB.w + s3 * q.y * w;
        uv = vec2(e, iC.z < 0.5 ? q.y : -q.y);
        gain *= smoothstep(0.3, 0.7, across);
      } else {
        vec2 dir = vec2(cos(iC.z * 6.283), sin(iC.z * 6.283));
        float st = 1.0;
        if (kind > 2.5 && kind < 3.5) {
          float L = length(an.xy);
          dir = L > 0.05 ? an.xy / L : vec2(1.0, 0.0);
          st = 1.0 + (iB.w - 1.0) * across;
        } else if (kind < 2.5) {
          gain *= mix(1.0, 1.0 - smoothstep(0.45, 0.8, across), iB.w);
        }
        p.xy += dir * q.x * w * st + vec2(-dir.y, dir.x) * q.y * w;
        face = st;
      }
      float pd = max(0.1, -p.z);
      // Drawn nearer the eye along the same ray, so the plate it sits on does not cut it.
      p *= max(0.3, 1.0 - iD.z / pd);
      float fog = 1.0 - exp(-fogDen * fogDen * d * d);
      vP = vec4(uv, face, kind);
      vQ = vec4(iC.y, iC.z, gain * (1.0 - fog * 0.85) * smoothstep(0.5, 1.6, d), iD.w);
      vR = vec4(iD.x, iD.y, fog, 0.0);
      gl_Position = c.z > -0.3 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform sampler2D blast; uniform sampler2D wisps; uniform vec3 fogCol; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec4 vR;
    uniform sampler2D flash;
    vec3 flashAt(vec2 q, float f) {
      vec2 cell = vec2(mod(f, 4.0), 1.0 - floor(f / 4.0));
      vec2 dx = dFdx(q) / vec2(4.0, 2.0), dy = dFdy(q) / vec2(4.0, 2.0);
      return textureGrad(flash, (clamp(q, 0.005, 0.995) + cell) / vec2(4.0, 2.0), dx, dy).rgb;
    }
    vec3 blastAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(blast, (clamp(q + 0.5, 0.01, 0.99) + cell) / 8.0, dx, dy).rgb;
    }
    vec3 wispAt(vec2 q, float f, vec2 dx, vec2 dy) {
      f = mod(floor(f), 64.0);
      vec2 cell = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
      return textureGrad(wisps, (clamp(q + 0.5, 0.02, 0.98) + cell) / 8.0, dx, dy).rgb;
    }
    /** Burning gas, from dull red through orange to a white-hot heart. */
    vec3 burn(float t) {
      t = clamp(t, 0.0, 1.4);
      vec3 c = vec3(0.9, 0.12, 0.015) * smoothstep(0.0, 0.3, t);
      c = mix(c, vec3(2.4, 0.62, 0.07), smoothstep(0.25, 0.6, t));
      c = mix(c, vec3(4.0, 1.9, 0.5), smoothstep(0.55, 0.95, t));
      return mix(c, vec3(6.0, 4.6, 2.8), smoothstep(0.95, 1.35, t));
    }
    void main() {
      float kind = floor(vP.w + 0.5), age = vQ.x, seed = vQ.y * 91.0, gain = vQ.z, cover = vQ.w;
      vec3 col = vec3(0.0); float a = 0.0;
      if (kind < 0.5) {
        float len = vP.z, u = vP.x;
        float over = max(max(-u, u - len), 0.0);
        float r = length(vec2(over, vP.y));
        if (r > 3.0) discard;
        float k = len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0;
        float core = exp(-r * r * 1.3), halo = exp(-r * 1.2) * (1.0 - smoothstep(1.8, 3.0, r));
        float fade = mix(0.12, 1.0, k * k) * smoothstep(0.0, 0.25, k + step(len, 0.5));
        float t = vR.y * mix(0.55, 1.0, k);
        col = (burn(t) * core * 1.3 + vec3(1.6, 0.5, 0.1) * halo * 0.3) * fade * gain;
        a = core * fade * cover * min(gain, 1.0);
      } else if (kind < 2.5) {
        vec2 q = kind < 1.5 ? vec2(vP.x, vP.y * 0.5 + 0.5) : vP.xy * 0.5 + 0.5;
        vec3 b = flashAt(q, floor(vR.x + 0.5));
        // The gas burns out from its thinnest parts inward.
        float gone = smoothstep(0.3, 1.0, age);
        float left = smoothstep(gone * 0.7 - 0.25, gone * 0.7 + 0.2, b.g + 0.2 * (1.0 - gone));
        float t = clamp(b.r * left, 0.0, 1.0);
        float den = smoothstep(0.02, 0.45, t);
        col = (burn((0.2 + t * sqrt(t) * 0.95) * vR.y) * den + vec3(1.0, 0.4, 0.1) * b.b * 0.1 * (1.0 - gone)) * gain;
        a = den * cover * min(gain, 1.0);
      } else if (kind < 3.5) {
        float f0 = floor(vR.x), last = vR.x < 32.0 ? 31.0 : 63.0;
        float tc = cos(seed), ts = sin(seed);
        vec2 q = vec2(tc * vP.x + ts * vP.y, -ts * vP.x + tc * vP.y) * 0.4;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        vec3 b = mix(blastAt(q, f0, dx, dy), blastAt(q, min(f0 + 1.0, last), dx, dy), fract(vR.x));
        vec3 w = wispAt(q * 1.1, seed, dx * 1.1, dy * 1.1);
        float rel = clamp(b.g - 0.5, -0.3, 0.3);
        float edge = 1.0 - smoothstep(0.8, 1.0, length(vP.xy));
        float heart = 1.0 - smoothstep(0.0, 0.8, length(vP.xy));
        float t = (b.r * 0.9 + vR.y + heart * 0.25 + rel * 0.6 - (1.0 - b.b) * 0.3) * step(0.02, b.r);
        float hot = smoothstep(0.1, 0.5, t);
        float soot = smoothstep(0.25, 1.0, b.b + (w.r - 0.3) * 0.9 - age * 0.5);
        float cov = mix(soot * cover, min(1.0, b.b * 1.1) * 0.95, hot) * edge * gain;
        if (cov < 0.004) discard;
        vec3 sm = vec3(0.11, 0.1, 0.095) * (ambCol * (0.8 + rel * 1.2) + sunCol * clamp(0.5 + rel * 1.6, 0.0, 1.0) * 0.8);
        col = mix(sm * (1.0 - hot * 0.8) + burn(t * 0.95) * 0.8, fogCol, vR.z) * cov;
        a = cov * mix(1.0, 0.8, hot);
      } else {
        float r2 = dot(vP.xy, vP.xy);
        if (r2 > 1.0) discard;
        float g = exp(-r2 * 6.0) * (1.0 - r2);
        col = vec3(1.6, 0.62, 0.16) * g * gain;
      }
      col = clamp(col, 0.0, 12.0); a = clamp(a, 0.0, 1.0);
      if (a < 0.003 && max(col.r, max(col.g, col.b)) < 0.003) discard;
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  const MAX = 1600;

  let tex = null, asked = false;
  /** Until the flashes arrive, and if they never do, gunfire keeps its old look. */
  function load(THREE, tries = 0) {
    if ((asked && !tries) || typeof document === 'undefined') return;
    asked = true;
    new THREE.TextureLoader().load('assets/fp/gun_flash.jpg', (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      tex = t;
    }, undefined, () => { if (tries < 5) setTimeout(() => load(THREE, tries + 1), 300 * (tries + 1)); });
  }

  // ---------- where a round meets a hull ----------
  /**
   * The spot on hull view `v` struck by a round coming from `from` (world), or at the
   * aimed spot `at` (model frame). Returns { x, y, z, nx, ny, nz, size } or null.
   */
  function strike(v, from, at, heavy) {
    if (!v || !v.obj || !from) return null;
    const o = v.obj.position, U = v.obj.userData || {}, I = v.info || U;
    const len = I.len || (I.radius || 2.5) * 1.8, half = I.half || I.tread || (I.radius || 2.5) * 0.6, top = I.height || 2.6;
    const r = v.obj.rotation.y, c = Math.cos(r), s = Math.sin(r);
    let fx = (from.x - o.x) * c - (from.z - o.z) * s, fz = (from.x - o.x) * s + (from.z - o.z) * c;
    const fl = Math.hypot(fx, fz);
    if (!(fl > 0.5) || !fin(fl + o.y)) return null;
    fx /= fl; fz /= fl;
    const down = heavy ? 0.35 : 0.04;
    let lx, ly, lz;
    if (at && fin(at.x) && fin(at.y) && fin(at.z)) { lx = at.x; ly = at.y; lz = at.z; }
    else {
      // Aim somewhere about the middle of the hull.
      const spread = rnd(0.45) * (Math.abs(fx) * len * 0.5 + Math.abs(fz) * half);
      const tx = -fz * spread, tz = fx * spread, ty = Math.max(0.7, top * rr(0.38, 0.62));
      let hit = null;
      const W = v.obj.wounds && v.obj.wounds.S;
      if (D.FPWW1 && D.FPWW1.partAt && v.u && U.nation) {
        const L = Math.hypot(1, down), back = 12;
        const d = [-fx / L, -down / L, -fz / L], ro = [tx - d[0] * back, ty - d[1] * back, tz - d[2] * back];
        const h = D.FPWW1.partAt(v.obj, v.u.type, ro, d);
        if (h && h.t > 0) hit = [ro[0] + d[0] * h.t, ro[1] + d[1] * h.t, ro[2] + d[2] * h.t];
      }
      if (!hit) {
        // Meet the box around the hull.
        const hx = half * 0.9, hz = len * 0.45;
        const t = Math.min(Math.abs(fx) > 1e-3 ? hx / Math.abs(fx) : 1e9, Math.abs(fz) > 1e-3 ? hz / Math.abs(fz) : 1e9);
        hit = [Math.max(-hx, Math.min(hx, tx + fx * t)), ty, Math.max(-hz, Math.min(hz, tz + fz * t))];
      }
      if (W && W.surface) {
        const sd = Math.abs(fx) * 1.6 > Math.abs(fz) ? (fx > 0 ? 0 : 1) : fz < 0 ? 2 : 3;
        const q = W.surface(sd, sd < 2 ? hit[2] : hit[0], hit[1]);
        if (q && q.p) hit = q.p;
        if (D.FPWounds && D.FPWounds.burstAt) hit = D.FPWounds.burstAt(v, hit, fx, fz);
      }
      [lx, ly, lz] = hit;
    }
    ly = Math.max(0.6, ly);
    // Out of the plate: the face it is on, leaning back toward the gun.
    const ex = Math.abs(lx) / Math.max(0.5, half), ez = Math.abs(lz) / Math.max(1, len * 0.5);
    let nx = ex > ez ? Math.sign(lx) : 0, nz = ex > ez ? 0 : Math.sign(lz) || -1;
    if (nx * fx + nz * fz < -0.2) { nx = fx; nz = fz; }
    nx = nx * 0.65 + fx * 0.35; nz = nz * 0.65 + fz * 0.35;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const wx = (x, z) => x * c + z * s, wz = (x, z) => -x * s + z * c;
    return { x: o.x + wx(lx, lz), y: o.y + ly, z: o.z + wz(lx, lz), nx: wx(nx, nz), ny: heavy ? 0.5 : 0.15, nz: wz(nx, nz),
      size: Math.max(0.75, Math.min(1.2, len / 7)) };
  }

  /**
   * For js/fp/view.js: the hull a bursting shell `f` struck. `starts` holds the flights
   * still known (shell id -> { m, seen: the projectile }), `aimed` the player's aimed spots.
   */
  function shellStrike(f, starts, aimed, live, units, wrecks, me) {
    let id = null, st = null, bd = 0.6;
    for (const [k, s] of starts) {
      const q = s.seen;
      if (!q || q.ground || s.spent) continue;
      const d = Math.hypot(q.tx - f.x, q.ty - f.y);
      if (d < bd && !(live || []).some((o) => o.id === k)) { bd = d; st = s; id = k; }
    }
    if (!st) return null;
    st.spent = true;
    const tid = st.seen ? st.seen.targetId : null;
    let v = tid != null ? units.get(tid) || wrecks.find((w) => w.u.id === tid) : null;
    if (!v) for (const w of units.values()) if (Math.abs(w.u.x - f.x) < 0.25 && Math.abs(w.u.y - f.y) < 0.25) { v = w; break; }
    if (!v) for (const w of wrecks) if (Math.abs(w.u.x - f.x) < 0.25 && Math.abs(w.u.y - f.y) < 0.25) { v = w; break; }
    if (!v || !v.drive || !v.obj.visible) return null;
    const h = (st.line && D.FPShotLine && D.FPShotLine.shellBurst(st, v, !!f.heavy)) || strike(v, st.m, aimed.get(id), !!f.heavy);
    if (h) h.own = v.u.id === me;
    return h;
  }

  function roundStrike(x, y, from, units, me) {
    for (const w of units.values()) {
      if (Math.abs(w.u.x - x) < 0.25 && Math.abs(w.u.y - y) < 0.25) {
        const h = w.drive && w.obj.visible ? strike(w, from, null, false) : null;
        if (h) h.own = w.u.id === me;
        return h;
      }
    }
    return null;
  }

  const GAS0 = [0.44, 0.41, 0.375], GAS1 = [0.55, 0.52, 0.49];
  const SOOT0 = [0.075, 0.068, 0.062], SOOT1 = [0.24, 0.225, 0.21];
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

  /** host: { cloud, budget, groundAt, dust(x, z) }. */
  function create(THREE, group, shared, host) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const spec = ['iA', 'iB', 'iC', 'iD'], arr = {};
    for (const k of spec) {
      arr[k] = new Float32Array(MAX * 4);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, wisps: shared.wisps, blast: { value: null }, flash: { value: null } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'gunfire';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);

    const list = [];
    let cam = { x: 0, y: 0, z: 0 };
    const add = (kind, x, y, z, o) => {
      if (list.length >= MAX || !fin(x + y + z)) return null;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 4, f1: 4, pull: 0, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0 }, o);
      list.push(p);
      return p;
    };
    const cloud = (x, y, z, o) => host.cloud(x, y, z, o);
    const count = (n) => Math.max(1, Math.round(n * host.budget()));
    const frame = () => (rand() < 0.5 ? 0 : 32);

    function spark(x, y, z, vx, vy, vz, life, w, g, k) {
      add(SPARK, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.6, l0: rr(0.03, 0.05), life, gain: (k || 1) * rr(0.7, 1.2), heat: rr(1.05, 1.35), cool: 0.75, drag: rr(1.2, 3), grav: 11, g, cover: 0.45, hold: 0.5 });
    }

    /** A cannon firing from p along dir. */
    function muzzle(p, dir, eye) {
      cam = eye;
      let dx = dir.x, dy = dir.y || 0, dz = dir.z;
      const dl = Math.hypot(dx, dy, dz);
      if (!(dl > 1e-3) || !fin(dl + p.x + p.y + p.z)) return;
      dx /= dl; dy /= dl; dz /= dl;
      const far = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
      const own = far < 6;
      const k = own ? 0.4 : 1, gain = own ? 0.85 : 1;
      const g = host.groundAt(p.x, p.z, p.y - 2);
      // Across the bore, level.
      let sx = -dz, sz = dx; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const at = (f) => [p.x + dx * f, p.y + dy * f, p.z + dz * f];
      const L = rr(4.8, 5.8) * k, W = L * rr(0.4, 0.46), life = own ? 0.1 : rr(0.11, 0.13);
      const cell = Math.floor(rand() * 4);
      if (!own) add(JET, ...at(0), { ax: dx, ay: dy, az: dz, s0: W * 0.9, s1: W * 1.15, l0: L * 0.9, l1: L * 1.1, life, gain: 1.3, heat: 1.15, cool: 0.3, f0: cell, cover: 0.8, pull: 1.6, hold: 0.45 });
      add(STAR, ...at(own ? 0.7 : 1.2), { ax: dx, ay: dy, az: dz, s0: (own ? 1.0 : 2.2), s1: (own ? 1.2 : 2.6), l0: own ? 0 : 1, l1: own ? 0 : 1, life, gain: gain * 1.25, heat: 1.15, cool: 0.3, f0: 4 + (cell & 1), cover: 0.8, pull: own ? 0.25 : 1.2, hold: 0.45 });
      add(HALO, ...at(L * 0.35), { s0: 4 * k, s1: 3.4 * k, life: life * 1.1, gain: 0.2 * gain, pull: own ? 0.3 : 1.5, hold: 0 });
      // Burning grains of propellant.
      for (let i = 0, n = own ? 5 : far < 120 ? 9 : 0; i < n; i++) {
        const sp = rr(18, 45) * (own ? 0.6 : 1), sp2 = rr(2, 9) * k;
        spark(...at(0.3), dx * sp + rnd(sp2), dy * sp + rnd(sp2) + 1, dz * sp + rnd(sp2), rr(0.08, 0.22), 0.022 * (own ? 0.6 : 1.3), g, 0.9);
      }

      // Smoke: a jet that stalls and rolls over, densest at its head.
      const thin = own ? 0.7 : 1, reach = own ? 0.8 : 1;
      const n = count(own ? 6 : 9);
      for (let i = 0; i < n; i++) {
        const f = (i + rand()) / n, sp = (5 + f * 24) * reach, drag = 5;
        const side = own ? (i % 2 ? 1 : -1) * rr(2.5, 6) : rnd(1.2 + f * 2.6);
        const up = own ? rr(-1.2, 0.5) : rr(-0.5, 2.6) + f;
        const [x, y, z] = at((0.4 + f * 1.6) * k);
        cloud(x, y, z, {
          vx: dx * sp + sx * side, vy: dy * sp * 0.6 + up, vz: dz * sp + sz * side, drag, rise: own ? 0.8 : rr(1.2, 2.4),
          life: own ? rr(1.0, 1.7) : rr(1.8, 3.2), s0: (0.7 + f * 0.6) * (own ? 0.7 : 1), s1: rr(2.4, 3.4) * (0.75 + f * 0.45) * (own ? 0.7 : 1), grow: 7,
          a: rr(0.24, 0.36) * thin * (0.7 + f * 0.4), c0: mulc(GAS0, rr(0.85, 1.15)), c1: GAS1, o: [dx * 0.5 + sx * side * 0.1, 0.3 + up * 0.2, dz * 0.5 + sz * side * 0.1],
          fin: 0.06, wait: f * 0.03, spin: 1.2, drift: 1.3, wide: rr(0.9, 1.4), g,
        });
      }
      // Gas curling back around the muzzle.
      if (!own && far < 100) for (let i = 0; i < 2; i++) {
        const sg = i ? 1 : -1;
        cloud(...at(0.2), { vx: dx * 2 + sx * sg * 4, vy: rr(0.5, 1.5), vz: dz * 2 + sz * sg * 4, drag: 4, rise: 1.5, life: rr(1.2, 1.8), s0: 0.5, s1: 2, grow: 6, a: 0.3, c0: GAS0, c1: GAS1, wisp: true, fin: 0.05, g });
      }
      // The blast lifts a low skirt of dust ahead of the muzzle.
      const h = p.y - g;
      if (h < 4) {
        const kk = 1 - Math.max(0, h - 1) / 4, G = host.dust(p.x, p.z);
        for (let i = 0, m = count(own ? 4 : 5); i < m; i++) {
          const f = rr(1, 5), sg = i % 2 ? 1 : -1, side = sg * rr(1, 5);
          const x = p.x + dx * f + sx * side * 0.15, z = p.z + dz * f + sz * side * 0.15, gg = host.groundAt(x, z, g);
          const sp = rr(5, 13), wait = 0.02 + f * 0.012;
          cloud(x, gg + 0.35, z, {
            vx: dx * sp + sx * side * 1.3, vy: rr(0.4, 1.4), vz: dz * sp + sz * side * 1.3, drag: 3.2, rise: 0.5, life: own ? rr(1.0, 1.6) : rr(1.6, 2.8), s0: 0.9, s1: rr(2.6, 3.8) * (own ? 0.75 : 1), grow: 4,
            a: 0.26 * kk * (own ? 0.6 : 1), c0: mulc(G.dust2, 0.9), c1: G.dust, o: [sx * sg * 0.6, 0.2, sz * sg * 0.6], fin: 0.06, wait, spin: 1, drift: 0.6, blow: 0.35,
            wide: rr(1.5, 1.9), tall: 0.7, g: gg - 0.4, 
          });
        }
      }
    }

    /** A round bursting on armor. h from strike(); s its size. */
    function hit(h, s, eye) {
      cam = eye;
      const { x, y, z } = h;
      if (!fin(x + y + z + h.nx + h.ny + h.nz)) return;
      let nx = h.nx, ny = h.ny, nz = h.nz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const far = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      const near = h.own || far < 7;
      const g = host.groundAt(x, z, y - 1.4);
      s *= h.size || 1;
      const k = near ? 0.5 : 1;
      // Tangent along the plate.
      let tx = -nz, tz = nx; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const at = (f, t = 0, u = 0) => [x + nx * f + tx * t, y + ny * f + u, z + nz * f + tz * t];
      const F = frame();
      const small = s < 0.7;

      // The instant of the strike.
      add(STAR, ...at(0.3), { s0: 2.7 * s * k, s1: 3.4 * s * k, l0: 0, l1: 0, life: 0.12, gain: near ? 0.6 : 1.5, heat: 1.25, cool: 0.5, f0: 6 + Math.floor(rand() * 2), cover: 0.9, pull: 1.4, hold: 0.5 });
      add(HALO, ...at(0.5), { s0: 4.5 * s, s1: 3.5 * s, life: 0.12, gain: near ? 0.1 : 0.3, pull: 1.5, hold: 0 });
      // Burning filler squirting out across the plate.
      for (let i = 0, n = small ? 2 : 3; i < n; i++) {
        const a = (i / n) * TAU + rnd(0.8), ca = Math.cos(a), sa = Math.sin(a) * 0.7 + 0.4, o = rr(0.4, 1.0);
        const L = rr(2.6, 3.8) * s * k;
        add(JET, ...at(0.2), { ax: tx * ca + nx * o, ay: sa + ny * o, az: tz * ca + nz * o, s0: L * 0.3, s1: L * 0.38, l0: L * 0.8, l1: L * 1.1, life: rr(0.09, 0.14), gain: 1.0 * k, heat: 1.1, cool: 0.5, f0: Math.floor(rand() * 4), cover: 0.8, pull: 1.2, hold: 0.5 });
      }
      // Sparks splash off the plate, most of them fast and short-lived.
      const many = far > 160 ? 0.3 : far > 90 ? 0.6 : 1;
      const ns = Math.round((small ? 16 : 34 * s) * many * (0.5 + 0.5 * host.budget()) * k);
      for (let i = 0; i < ns; i++) {
        const a = rand() * TAU, ca = Math.cos(a), sa = Math.sin(a) * 0.85 + 0.35, o = rr(0.1, 1.1);
        const slow = i % 4 === 0, sp = (slow ? rr(4, 10) : rr(14, 38)) * (0.6 + 0.4 * s);
        spark(...at(0.3), (tx * ca + nx * o) * sp, (sa + ny * o) * sp, (tz * ca + nz * o) * sp, slow ? rr(0.5, 1.1) : rr(0.12, 0.4), (slow ? 0.035 : 0.032) * (0.7 + 0.4 * s), g, 1.2);
      }
      // A short, tight burst of fire pushed off the plate.
      for (let i = 0, n = small ? 2 : 4; i < n; i++) {
        const t = i ? rnd(1) : 0, u = i ? rr(-0.2, 0.9) : 0.2, sp = rr(4, 9) * s * (i ? 1 : 0.6);
        const f0 = (i % 2 ? 32 - F : F) + rr(4, 7);
        add(LOBE, ...at(0.5 * s + 0.2, t * 0.4 * s, u * 0.4 * s), {
          vx: (nx + tx * t) * sp, vy: (ny + u) * sp + 1, vz: (nz + tz * t) * sp, drag: 7, ax: nx + tx * t, ay: ny + u, az: nz + tz * t,
          s0: 1.1 * s * k, s1: rr(2.2, 2.8) * s * k * (i ? 0.85 : 1.1), l0: 1.35, l1: 1.1, life: rr(0.32, 0.46) * (small ? 0.8 : 1), gain: near ? 0.6 : 1,
          f0, f1: f0 + 19, heat: 0.2, cool: 0.75, cover: 0.75, pull: 1.0 * s + 0.3, hold: 0.55,
        });
      }

      // Soot rolling off the plate and lifting clear.
      const thin = near ? 0.4 : 1, G = host.dust(x, z);
      const c1 = mixc(SOOT1, G.dust, 0.25);
      for (let i = 0, n = count(small ? 3 : 8 * s); i < n; i++) {
        const t = rnd(1.2), u = rr(-0.3, 1.1), o = rr(0.4, 1.2), sp = rr(3, 13) * (0.5 + 0.5 * s);
        const ox = nx * o + tx * t, oz = nz * o + tz * t, wait = 0.03 + rand() * 0.06;
        cloud(...at(0.6, t * 0.5 * s, u * 0.4 * s), {
          vx: ox * sp, vy: (u * 0.8 + 0.3) * sp, vz: oz * sp, drag: 4, rise: rr(2, 4.5), life: small ? rr(1.2, 1.8) : rr(1.8, 3.0), s0: 1.0 * s + 0.3, s1: rr(2.3, 4.0) * (0.4 + 0.6 * s), grow: 6,
          a: rr(0.55, 0.72) * thin, c0: mulc(SOOT0, rr(0.9, 1.5)), c1, o: [ox, u, oz], fin: 0.06, wait, spin: 1.2, drift: 1.2, wide: rr(0.9, 1.3), tall: rr(0.9, 1.1), g,
          earth: [rr(0.2, 0.4), rr(0.5, 0.8), 1.4, wait],
        });
      }
      if (small) return;
      // Looser smoke left hanging.
      for (let i = 0, n = count(6 * s); i < n; i++) {
        const t = rnd(1), sp = rr(1.5, 4.5) * s, up = i / n;
        cloud(...at(1, t * s, rr(0.2, 1.5) * s), {
          vx: (nx + tx * t) * sp, vy: rr(2, 3.5) + up * 3.5, vz: (nz + tz * t) * sp, drag: 1.5, rise: rr(1.0, 2.0), life: rr(3, 4.6), s0: 1.6 * s, s1: rr(3.8, 5.5) * s, grow: 2,
          a: 0.45 * thin, c0: mulc(SOOT0, 1.6), c1, o: [nx + tx * t, rr(0, 0.8), nz + tz * t], fin: 0.3, wait: 0.15 + rand() * 0.2, drift: 1.5, wide: rr(0.8, 1.4), spin: 0.5, g,
        });
      }
      // Dust shaken off the ground beside the hull.
      for (let i = 0, n = count(5 * s); i < n; i++) {
        const t = rnd(1.2), sp = rr(5, 11) * s, wait = 0.04 + rand() * 0.06;
        const px = x + nx * 0.8, pz = z + nz * 0.8, gg = host.groundAt(px, pz, g);
        cloud(px, gg + 0.4, pz, {
          vx: (nx + tx * t) * sp, vy: rr(0.3, 1.2), vz: (nz + tz * t) * sp, drag: 3, rise: 0.5, life: rr(1.6, 2.8), s0: 1.1 * s, s1: rr(2.6, 3.6) * s, grow: 3.5, a: 0.4 * thin,
          c0: mulc(G.dust2, 0.85), c1: G.dust, o: [nx, 0.1, nz], fin: 0.1, wait, spin: 1, drift: 0.8, blow: 0.35, wide: rr(1.4, 1.8), tall: 0.75, g: gg - 0.4,
          earth: i % 2 ? null : [0.3, 0.8, 0.8, wait],
        });
      }
      // Splinters of plate.
      if (far < 80 && !near) for (let i = 0, n = count(8 * s); i < n; i++) {
        const t = rnd(1), sp = rr(5, 12) * s, up = rr(3, 10);
        cloud(...at(0.3), { vx: (nx + tx * t) * sp, vy: up, vz: (nz + tz * t) * sp, grav: 13, drag: 0.3, life: rr(0.7, 1.2), s0: rr(0.1, 0.18), s1: rr(0.1, 0.18), a: 1, c0: [0.05, 0.045, 0.04], c1: [0.05, 0.045, 0.04], solid: true, fin: 0.02, g });
      }
    }

    function update(dt, eye) {
      cam = eye;
      U.blast.value = D.FPBlastFire.tex;
      U.flash.value = tex;
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        if (p.drag || p.grav) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < p.g) { p.y = p.g; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
        }
        // Fire and soot first, then the flash and sparks over them.
        p.key = (p.kind === LOBE ? 1e7 : 0) + (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
        list[n++] = p;
      }
      list.length = n;
      if (n > 1) list.sort((a, b) => b.key - a.key);
      const { iA, iB, iC, iD } = arr;
      for (let i = 0; i < n; i++) {
        const p = list[i], j = i * 4, t = clamp01(p.age / p.life);
        const e = 1 - (1 - t) * (1 - t);
        const fade = t < p.hold ? 1 : clamp01(1 - (t - p.hold) / (1 - p.hold));
        iA[j] = p.x; iA[j + 1] = p.y; iA[j + 2] = p.z; iA[j + 3] = p.s0 + (p.s1 - p.s0) * e;
        if (p.kind === SPARK) { iB[j] = p.vx; iB[j + 1] = p.vy; iB[j + 2] = p.vz; iB[j + 3] = Math.min(p.l0, p.age + 0.008); }
        else { iB[j] = p.ax; iB[j + 1] = p.ay; iB[j + 2] = p.az; iB[j + 3] = p.l0 + (p.l1 - p.l0) * e; }
        iC[j] = p.kind; iC[j + 1] = t; iC[j + 2] = p.seed; iC[j + 3] = p.gain * fade;
        iD[j] = p.kind === LOBE ? p.f0 + (p.f1 - p.f0) * t : p.f0;
        iD[j + 1] = p.kind === LOBE ? p.heat - p.cool * t : p.heat * (1 - p.cool * t);
        iD[j + 2] = p.pull; iD[j + 3] = p.cover;
      }
      geo.instanceCount = n;
      if (n) for (const k of spec) { const a = geo.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
    }

    return { mesh, muzzle, hit, update, list, clear() { list.length = 0; geo.instanceCount = 0; } };
  }

  D.FPGunfire = { create, load, rand, get asked() { return asked; }, get tex() { return tex; }, strike, shellStrike, roundStrike, reseed: (n) => { dice = n || 4242; } };
})(typeof window !== 'undefined' ? window : globalThis);
