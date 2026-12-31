/* global Dune2 */
/**
 * Cannon fire and hits on armor seen from the ornithopter. It reuses the shaped
 * flashes and the burst shader of js/fp/gunfire.js, retuned to read from the air,
 * and draws its smoke as torn, overlapping wisps on cards fixed in the world.
 *
 * A gun throws a ragged jet of burning gas down the bore and a short plume of
 * smoke that stalls and frays. A shell bursts on the plate that faces the gun:
 * a brief flash, sparks glancing off the plate, a tight burst of fire and soot
 * that lifts clear. js/fp/effects.js keeps the older effects for the inset.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9136;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const fin = (v) => Number.isFinite(v);
  const hash = (s, k) => (s * k) % 1;

  const SPARK = 0, JET = 1, STAR = 2, LOBE = 3, HALO = 4, SMOKE = 5;
  const MAX = 2400;

  // ---------- shaders, derived from those of js/fp/gunfire.js ----------
  function swap(src, a, b) {
    if (!src.includes(a)) throw new Error('airguns: shader anchor missing: ' + a);
    return src.replace(a, b);
  }
  /** The axes of a card that faces the eye but keeps its turn fixed in the world. */
  function basis(nx, ny, nz, turn) {
    let fy = Math.max(ny, -0.6);
    const l = Math.hypot(nx, fy, nz) || 1;
    const fx = nx / l, fz = nz / l; fy /= l;
    const kk = 1 / (1 + fy);
    const R = [1 - fx * fx * kk, -fx, -fx * fz * kk], U = [fx * fz * kk, fz, fz * fz * kk - 1];
    const c = Math.cos(turn), s = Math.sin(turn);
    return { ax: R.map((r, i) => r * c + U[i] * s), ay: U.map((u, i) => u * c - R[i] * s) };
  }
  // Fire: the folds of the simulation cut into the even heat of its first frames, the
  // unburnt skin stays thin so that no dark rim rings each lobe, and it dies whole.
  const FIRE = `} else if (kind < 3.5) {
        float f0 = floor(vR.x), last = vR.x < 32.0 ? 31.0 : 63.0;
        float tc = cos(seed), ts = sin(seed);
        vec2 q = vec2(tc * vP.x + ts * vP.y, -ts * vP.x + tc * vP.y) * 0.4;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        vec3 b = mix(blastAt(q, f0, dx, dy), blastAt(q, min(f0 + 1.0, last), dx, dy), fract(vR.x));
        vec3 w = wispAt(q * 1.3, seed, dx * 1.3, dy * 1.3);
        float rel = clamp(b.g - 0.5, -0.3, 0.3);
        float edge = 1.0 - smoothstep(0.8, 1.0, length(vP.xy));
        float heart = 1.0 - smoothstep(0.0, 0.75, length(vP.xy));
        float fold = (w.r - 0.4) * 1.5 + (w.g - 0.5) * 0.8 + rel * 1.6;
        float t = (b.r * 0.68 + vR.y + heart * 0.3 + fold - (1.0 - b.b) * 0.2) * step(0.02, b.r);
        float hot = smoothstep(0.12, 0.55, t);
        float skin = smoothstep(0.3, 1.0, b.b * (0.55 + w.r * 0.9));
        float cov = mix(skin * cover, min(1.0, b.b) * 0.88, hot) * edge * gain;
        if (cov < 0.004) discard;
        vec3 sm = vec3(0.16, 0.12, 0.09) * (ambCol * 0.9 + sunCol * clamp(0.5 + rel * 1.4, 0.0, 1.0) * 0.8) + vec3(0.5, 0.14, 0.02) * smoothstep(-0.1, 0.3, t) * (1.0 - age);
        col = mix(sm * (1.0 - hot * 0.8) + burn(min(t, 1.15) * 0.9) * 0.85, fogCol, vR.z) * cov;
        a = cov * mix(1.0, 0.75, hot);
      } else if (kind > 4.5) {
        // Smoke: wisps torn by a second layer, dense and dark at the core, thinning
        // gradually and warming toward the fringe. vR.y: how diffuse; vS.rgb: core colour.
        vec2 q = vP.xy * 0.47;
        vec2 dx = dFdx(q) / 8.0, dy = dFdy(q) / 8.0;
        float f = vR.x;
        vec3 w = wispAt(q, f, dx, dy);
        float tc = cos(seed), ts = sin(seed);
        vec2 q2 = vec2(tc * q.x + ts * q.y, -ts * q.x + tc * q.y) * 0.92;
        vec3 w2 = wispAt(q2, seed * 3.0, dx, dy);
        float loose = vR.y;
        float body = w.r * 0.85 + (w2.r - 0.25) * 0.45 * smoothstep(0.0, 0.2, w.r + w.b);
        float cut = 0.06 + loose * 0.04 + age * 0.34 + (0.3 - w.b) * (0.2 + age * 0.55 + loose * 0.3);
        float den = clamp((body - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
        den = max(den, max(w.b, w2.b * 0.6) * (0.22 + age * 0.5 + loose * 0.15) * (1.0 - age * 0.5));
        float edge = 1.0 - smoothstep(0.8, 1.0, length(vP.xy));
        float cov = (1.0 - exp(-den * mix(3.0, 2.6, loose))) * edge * gain;
        if (cov < 0.004) discard;
        float occ = wispAt(q + vL.xy * 0.1, f, dx * 2.5, dy * 2.5).r;
        float lit = clamp(0.5 + (w.r - occ) * 1.3 + vL.z * 0.25 + (w.g - 0.5) * 0.6, 0.0, 1.0);
        float expo = vL.w;
        vec3 light = ambCol * 0.75 * (0.7 + expo * 0.55) * (0.82 + w.g * 0.36) + sunCol * lit * (0.25 + expo * expo * 1.9);
        vec3 alb = mix(vS.rgb * vec3(1.25, 1.15, 1.05) + vec3(0.02, 0.014, 0.008) * (1.0 - loose), vS.rgb, smoothstep(0.0, 0.5, den));
        vec3 c = alb * light * (0.88 + w.g * 0.24) + vec3(1.0, 0.36, 0.07) * vS.a * den * 0.4;
        col = mix(c, fogCol, vR.z) * min(cov, 1.0);
        a = cov;
      `;

  function shaders(vert, frag) {
    let v = vert, f = frag;
    v = swap(v, 'attribute vec4 iD;', 'attribute vec4 iD; attribute vec4 iE; attribute vec4 iF; uniform vec3 sunDir; varying vec4 vS; varying vec4 vL;');
    v = swap(v, 'float kind = iC.x;', 'float kind = iC.x; vS = iE; vL = vec4(0.0, 0.0, 1.0, 0.5);');
    // Sparks keep a little more of their light at flight distances.
    v = swap(v, 'float core = max(w, 0.75 * px);', 'float core = max(w, 0.8 * px);');
    v = swap(v, 'gain *= mix(0.45, 1.0, w / core);', 'gain *= mix(0.6, 1.0, w / core);');
    v = swap(v, 'gain *= smoothstep(0.3, 0.7, across);', 'gain *= smoothstep(0.25, 0.6, across);');
    const a = v.indexOf('vec2 dir = vec2(cos(iC.z * 6.283)'), b = v.indexOf('face = st;');
    if (a < 0 || b < a) throw new Error('airguns: shader anchor missing: card');
    v = v.slice(0, a) + `// Faces the eye, turned about that line by an angle fixed in the world.
        vec3 n = normalize(cameraPosition - iA.xyz + vec3(0.0, 1e-4, 0.0));
        vec3 fn = normalize(vec3(n.x, max(n.y, -0.6), n.z));
        float kk = 1.0 / (1.0 + fn.y);
        vec3 R = vec3(1.0 - fn.x * fn.x * kk, -fn.x, -fn.x * fn.z * kk);
        vec3 Up = vec3(fn.x * fn.z * kk, fn.z, fn.z * fn.z * kk - 1.0);
        float tc = cos(iC.z * 6.283), ts = sin(iC.z * 6.283);
        vec3 wx = R * tc + Up * ts, wy = Up * tc - R * ts;
        float st = 1.0;
        if (kind > 2.5 && kind != 4.0) {
          vec3 wa = iB.xyz / max(al, 1e-4);
          wa -= fn * dot(wa, fn);
          float L = length(wa);
          if (L > 0.05) { wx = wa / L; wy = cross(fn, wx); }
          st = 1.0 + (iB.w - 1.0) * across;
          if (kind > 4.5) {
            // Lean the wisps a little off their axis and mirror some of them.
            float lean = (iC.z - 0.5) * 0.9, lc = cos(lean), ls = sin(lean);
            vec3 lx = wx * lc + wy * ls; wy = wy * lc - wx * ls; wx = lx;
            uv = vec2(q.x, fract(iC.z * 7.0) < 0.5 ? q.y : -q.y);
            vL = vec4(dot(sunDir, wx), dot(sunDir, wy) * sign(uv.y * q.y), dot(sunDir, fn), clamp(0.5 + dot(iF.xyz, sunDir) * 0.6 + iF.y * 0.35, 0.0, 1.0));
          }
        } else if (kind < 2.5) {
          gain *= mix(1.0, 1.0 - smoothstep(0.4, 0.75, across), iB.w);
        }
        p = c + mat3(viewMatrix) * (wx * q.x * w * st + wy * q.y * w);
        ` + v.slice(b);
    v = swap(v, 'smoothstep(0.5, 1.6, d)', 'smoothstep(2.0, 6.0, d)');
    // Held toward orange: small on screen, the hottest folds would merge into white.
    f = swap(f, 'return mix(c, vec3(6.0, 4.6, 2.8), smoothstep(0.95, 1.35, t));', 'return mix(c, vec3(5.2, 3.5, 1.7), smoothstep(0.95, 1.4, t));');
    f = swap(f, 'float den = smoothstep(0.02, 0.45, t);', 'float den = smoothstep(0.02, 0.36, t);');
    f = swap(f, 'varying vec4 vR;', 'varying vec4 vR; varying vec4 vS; varying vec4 vL;');
    const i = f.indexOf('} else if (kind < 3.5) {'), j = f.indexOf('} else {', i);
    if (i < 0 || j < i) throw new Error('airguns: shader anchor missing: fire');
    f = f.slice(0, i) + FIRE + f.slice(j);
    return { vert: v, frag: f };
  }

  // ---------- where a round meets a hull ----------
  const isHull = (v) => !!v && !!v.obj && !!v.drive && v.obj.visible !== false && !(v.info && v.info.infantry);
  /** The hull drawn nearest (x, z), within `reach` meters. */
  function hullAt(x, z, reach, units, remains) {
    let best = null, bd = reach;
    const near = (v) => {
      if (!isHull(v)) return;
      const o = v.obj.position, d = Math.hypot(o.x - x, o.z - z);
      if (d < bd) { bd = d; best = v; }
    };
    if (units) for (const v of units.values()) near(v);
    if (!best && remains) for (let i = remains.length - 1; i >= 0; i--) if (!remains[i].man && remains[i].age < 2) near(remains[i].v);
    return best;
  }

  /** The spot on hull v struck by a round from `from`. Flight draws hulls enlarged. */
  function strike(v, from, heavy) {
    if (!isHull(v) || !from) return null;
    const o = v.obj.position, U = v.obj.userData || {}, I = v.info || U;
    const len = I.len || (I.radius || 2.5) * 1.8, half = I.half || I.tread || (I.radius || 2.5) * 0.6, top = I.height || 2.6;
    const sc = (v.obj.scale && v.obj.scale.x) || 1;
    const r = v.obj.rotation.y, c = Math.cos(r), s = Math.sin(r);
    let fx = (from.x - o.x) * c - (from.z - o.z) * s, fz = (from.x - o.x) * s + (from.z - o.z) * c;
    const fl = Math.hypot(fx, fz);
    if (!(fl > 0.5) || !fin(fl + o.y)) return null;
    fx /= fl; fz /= fl;
    const down = heavy ? 0.45 : 0.12;
    // Higher on the plate than from the ground, where the air can see it.
    const spread = rnd(0.4) * (Math.abs(fx) * len * 0.5 + Math.abs(fz) * half);
    const tx = -fz * spread, tz = fx * spread, ty = Math.max(0.7, top * rr(0.45, 0.68));
    let hit = null;
    if (D.FPWW1 && D.FPWW1.partAt && v.u && U.nation) {
      const L = Math.hypot(1, down), back = 12;
      const d = [-fx / L, -down / L, -fz / L], ro = [tx - d[0] * back, ty - d[1] * back, tz - d[2] * back];
      const h = D.FPWW1.partAt(v.obj, v.u.type, ro, d);
      if (h && h.t > 0) hit = [ro[0] + d[0] * h.t, ro[1] + d[1] * h.t, ro[2] + d[2] * h.t];
    }
    if (!hit) {
      const hx = half * 0.9, hz = len * 0.45;
      const t = Math.min(Math.abs(fx) > 1e-3 ? hx / Math.abs(fx) : 1e9, Math.abs(fz) > 1e-3 ? hz / Math.abs(fz) : 1e9);
      hit = [Math.max(-hx, Math.min(hx, tx + fx * t)), ty, Math.max(-hz, Math.min(hz, tz + fz * t))];
    }
    const [lx, y0, lz] = hit, ly = Math.max(0.6, y0);
    const ex = Math.abs(lx) / Math.max(0.5, half), ez = Math.abs(lz) / Math.max(1, len * 0.5);
    let nx = ex > ez ? Math.sign(lx) : 0, nz = ex > ez ? 0 : Math.sign(lz) || -1;
    if (nx * fx + nz * fz < -0.2) { nx = fx; nz = fz; }
    nx = nx * 0.65 + fx * 0.35; nz = nz * 0.65 + fz * 0.35;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const wx = (x, z) => x * c + z * s, wz = (x, z) => -x * s + z * c;
    return { x: o.x + wx(lx, lz) * sc, y: o.y + ly * sc, z: o.z + wz(lx, lz) * sc, nx: wx(nx, nz), ny: heavy ? 0.7 : 0.4, nz: wz(nx, nz),
      size: Math.max(0.8, Math.min(1.2, len / 7)) };
  }

  const GAS0 = [0.4, 0.31, 0.23], GAS1 = [0.52, 0.41, 0.31];
  const SOOT0 = [0.055, 0.046, 0.039], SOOT1 = [0.18, 0.148, 0.12];
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const CALM = { x: 0, z: 0 };

  /** host: { budget, groundAt, dust(), material (of D.FPGunfire), world() -> { units, remains, breeze } }. */
  function create(THREE, group, shared, host) {
    let sh;
    try { sh = shaders(host.material.vertexShader, host.material.fragmentShader); } catch (e) { console.warn(e.message); return null; }
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const spec = ['iA', 'iB', 'iC', 'iD', 'iE', 'iF'], arr = {};
    for (const k of spec) {
      arr[k] = new Float32Array(MAX * 4);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = { scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunCol: shared.sunCol, ambCol: shared.ambCol, wisps: shared.wisps, sunDir: shared.sunDir || { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() }, blast: { value: null }, flash: { value: null } };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: sh.vert, fragmentShader: sh.frag, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    // In the scene from the start, so that its shader is compiled with the view.
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'airguns';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);

    const list = [], flown = new Map(), fired = [];
    const stats = { shots: 0, hits: 0, missed: 0 };
    let cam = { x: 0, y: 0, z: 0 }, load = 0, clock = 0;
    const world = host.world || (() => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null));
    const far = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    /** How much of each effect is kept in a crowded fight. */
    const room = () => Math.max(0.4, 1 / (1 + Math.max(0, load - 3) * 0.12));
    const grow = (d) => 1 + Math.min(0.55, Math.max(0, d - 50) / 260);
    const count = (n) => Math.max(1, Math.round(n * Math.min(room(), 0.4 + 0.6 * host.budget())));
    const add = (kind, x, y, z, o) => {
      if (list.length >= MAX || !fin(x + y + z)) return null;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 0, f1: 0, pull: 0, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0 }, o);
      list.push(p);
      return p;
    };
    /** A wisp of smoke drawn out along (ax, ay, az). o: where it sits in the whole cloud. */
    const cloud = (x, y, z, o) => {
      const f0 = Math.floor(rand() * 64);
      return add(SMOKE, x, y, z, Object.assign({ s0: o.r0, s1: o.r1, l0: o.st || 1.3, l1: (o.st || 1.3) * 0.8 + 0.2, gain: o.a, f0, f1: f0,
        pull: 1.5, cover: 1, rise: 0, grow: 4, fin: 0.08, blow: 0.6, loose: 0, glow: 0, front: 0, o: [0, 0.3, 0] }, o, { age: -(o.wait || 0) }));
    };
    const spark = (x, y, z, vx, vy, vz, life, w, g, k, len) =>
      add(SPARK, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.6, l0: len || rr(0.022, 0.036), life, gain: k * rr(0.7, 1.2), heat: rr(1.0, 1.3), cool: 0.75, drag: rr(1.4, 3), grav: 11, g, cover: 0.55, hold: 0.45, pull: 0.6 });

    /** A cannon firing from p along dir. */
    function muzzle(p, dir, eye) {
      cam = eye;
      let dx = dir.x, dy = dir.y || 0, dz = dir.z;
      const dl = Math.hypot(dx, dy, dz);
      if (!(dl > 1e-3) || !fin(dl + p.x + p.y + p.z)) return;
      dx /= dl; dy /= dl; dz /= dl;
      stats.shots++;
      fired.push({ x: p.x, y: p.y, z: p.z, dx, dz, t: clock });
      if (fired.length > 40) fired.shift();
      const d = far(p.x, p.y, p.z), k = grow(d), rm = room();
      load += 0.5;
      const g = host.groundAt(p.x, p.z, p.y - 2);
      let sx = -dz, sz = dx; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const at = (f) => [p.x + dx * f, p.y + dy * f, p.z + dz * f];
      const L = rr(6.2, 7.3) * k * (0.85 + 0.15 * rm), W = L * rr(0.34, 0.39), life = rr(0.1, 0.13), gain = 1.05 * (0.7 + 0.3 * rm);
      const cell = Math.floor(rand() * 4);
      add(JET, ...at(-0.2), { ax: dx, ay: dy, az: dz, s0: W * 0.9, s1: W * 1.15, l0: L * 0.9, l1: L * 1.12, life, gain, heat: 1.0, cool: 0.35, f0: cell, cover: 0.9, pull: 2.5, hold: 0.45 });
      // A hotter, narrower core inside it.
      add(JET, ...at(0), { ax: dx, ay: dy, az: dz, s0: W * 0.5, s1: W * 0.6, l0: L * 0.6, l1: L * 0.7, life: life * 0.8, gain: gain * 0.4, heat: 1.15, cool: 0.4, f0: (cell + 1) & 3, cover: 0.5, pull: 2.6, hold: 0.4 });
      add(STAR, ...at(1.4), { ax: dx, ay: dy, az: dz, s0: 2.2 * k, s1: 2.7 * k, l0: 1, l1: 1, life, gain, heat: 1.0, cool: 0.35, f0: 4 + (cell & 1), cover: 0.85, pull: 2, hold: 0.45 });
      if (rm > 0.6) add(HALO, ...at(L * 0.35), { s0: 4.5 * k, s1: 3.6 * k, life: life * 1.1, gain: 0.16, pull: 2.5, hold: 0 });
      for (let i = 0, n = d < 160 ? Math.round(8 * rm) : 0; i < n; i++) {
        const sp = rr(20, 50), sp2 = rr(3, 10);
        spark(...at(0.4), dx * sp + rnd(sp2), dy * sp + rnd(sp2) + 1.5, dz * sp + rnd(sp2), rr(0.1, 0.26), 0.045, g, 1.0);
      }
      // Smoke: thin wisps strung out from the muzzle, torn apart and gone soon.
      const n = count(7), thin = 0.65 + 0.35 * rm, G = host.dust();
      const g0 = mixc(GAS0, G.dust2, 0.45), g1 = mixc(GAS1, G.dust, 0.55);
      for (let i = 0; i < n; i++) {
        const f = (i + rand() * 0.7) / n, sp = 1 + f * 24, side = rnd(0.8 + f * 3), up = rr(0, 1.6) + f * 0.8;
        cloud(...at(0.3 + f * 2.4), {
          vx: dx * sp + sx * side, vy: dy * sp * 0.6 + up, vz: dz * sp + sz * side, ax: dx + sx * side * 0.05, ay: dy + up * 0.05, az: dz + sz * side * 0.05, st: rr(1.5, 2.0),
          drag: 4.5, rise: rr(0.8, 1.6), life: rr(1.2, 2.1) * (0.75 + 0.25 * rm), r0: 0.7 + f * 0.5, r1: rr(2.0, 2.7) * (0.7 + f * 0.5), grow: 6,
          a: rr(0.52, 0.68) * thin * (0.8 + f * 0.3), c0: mulc(g0, rr(0.9, 1.1)), c1: g1, o: [dx * 0.4 + sx * side * 0.1, 0.3 + up * 0.1, dz * 0.4 + sz * side * 0.1],
          fin: 0.05, wait: f * 0.03, blow: 0.8, loose: 1, glow: i < 3 ? 0.25 : 0.08,
        });
      }
      // The blast fans a low skirt of dust out ahead of the muzzle.
      const h = p.y - g;
      if (h < 4.5 && d < 260) {
        const kk = 1 - Math.max(0, h - 1.5) / 4;
        for (let i = 0, m = count(3); i < m; i++) {
          const f = rr(1.5, 6), sg = i % 2 ? 1 : -1, side = sg * rr(1.5, 5);
          const x = p.x + dx * f + sx * side * 0.2, z = p.z + dz * f + sz * side * 0.2, gg = host.groundAt(x, z, g), sp = rr(6, 13);
          cloud(x, gg + 0.7, z, {
            vx: dx * sp + sx * side * 1.3, vy: rr(0.4, 1.2), vz: dz * sp + sz * side * 1.3, ax: dx * sp + sx * side * 1.3, ay: 0, az: dz * sp + sz * side * 1.3, st: 1.6,
            drag: 3, rise: 0.4, life: rr(1.0, 1.7) * (0.75 + 0.25 * rm), r0: 0.8, r1: rr(2.0, 2.8), grow: 4,
            a: 0.36 * kk * thin, c0: mulc(G.dust2, 0.85), c1: G.dust, o: [sx * sg * 0.5, 0, sz * sg * 0.5], fin: 0.08, wait: 0.02 + f * 0.012, blow: 0.5, loose: 1,
          });
        }
      }
    }

    /** Note a shell in flight, to know later where it came from. */
    function shell(id, p) {
      let s = flown.get(id);
      if (!s) flown.set(id, (s = { x0: p.x, y0: p.y, z0: p.z, x: p.x, z: p.z, vx: 0, vz: 0, seen: true, spent: false }));
      const mx = p.x - s.x, mz = p.z - s.z;
      if (mx || mz) { s.vx = mx; s.vz = mz; }
      s.x = p.x; s.z = p.z; s.seen = true;
    }
    function endShells() { for (const [id, s] of flown) { if (!s.seen) flown.delete(id); else s.seen = false; } }

    /** Where the shell bursting at p came from, or null. */
    function source(p) {
      let best = null, bs = 1e9;
      for (const s of flown.values()) {
        if (s.spent) continue;
        const tx = p.x - s.x, tz = p.z - s.z, d = Math.hypot(tx, tz);
        let hx = s.x - s.x0, hz = s.z - s.z0, hl = Math.hypot(hx, hz);
        if (d > 30) continue;
        if (hl < 0.3) { if (d > 8) continue; hx = tx; hz = tz; hl = d || 1; }
        const along = (tx * hx + tz * hz) / hl, off = Math.abs(tx * hz - tz * hx) / hl;
        if (along < -4 || off > 4) continue;
        const score = Math.abs(along) + off * 3;
        if (score < bs) { bs = score; best = s; }
      }
      if (best) {
        best.spent = true;
        if (Math.hypot(best.x0 - p.x, best.z0 - p.z) > 3) return { x: best.x0, y: best.y0, z: best.z0 };
      }
      // A shell that landed before it was drawn: the gun that just fired this way.
      for (let i = fired.length - 1; i >= 0; i--) {
        const f = fired[i];
        if (clock - f.t > 0.6) break;
        const tx = p.x - f.x, tz = p.z - f.z, d = Math.hypot(tx, tz);
        if (d > 3 && d < 40 && (tx * f.dx + tz * f.dz) / d > 0.97) { fired.splice(i, 1); return f; }
      }
      return null;
    }

    /** Remember where an anti-tank round was fired from. */
    function round(end, a) { end.airFrom = { x: a.x, y: a.y, z: a.z }; }

    /** The spot struck by a round bursting at p, or null to keep the older effect. */
    function aim(p, kind, heavy) {
      const W = world();
      if (!W || !fin(p.x + p.y + p.z)) return null;
      let h = null;
      if (kind === 'rocket') {
        const f = p.airFrom;
        if (f) {
          const l = Math.hypot(p.x - f.x, p.z - f.z) || 1;
          // The older spot lies 1.4 m short of the hull's middle.
          const v = hullAt(p.x + ((p.x - f.x) / l) * 1.4, p.z + ((p.z - f.z) / l) * 1.4, 2.5, W.units, W.remains);
          h = strike(v, f, false);
        }
      } else {
        const v = hullAt(p.x, p.z, 3, W.units, W.remains);
        if (v) h = strike(v, source(p), heavy);
      }
      if (!h) stats.missed++;
      return h;
    }

    /** A round bursting on armor. h from strike(); s its size. */
    function hit(h, s, eye) {
      cam = eye;
      const { x, y, z } = h;
      if (!fin(x + y + z + h.nx + h.ny + h.nz)) return;
      stats.hits++;
      let nx = h.nx, ny = h.ny, nz = h.nz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const d = far(x, y, z), rm = room(), g = host.groundAt(x, z, y - 1.6);
      const small = s < 0.7;
      load += small ? 0.5 : 1;
      s *= (h.size || 1) * (1 + (grow(d) - 1) * 0.8);
      let tx = -nz, tz = nx; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const at = (f, t = 0, u = 0) => [x + nx * f + tx * t, y + ny * f + u, z + nz * f + tz * t];
      const gain = 0.7 + 0.3 * rm, pull = 2.2;

      // The instant of the strike: a compact, ragged burst.
      add(STAR, ...at(0.5), { s0: 1.7 * s, s1: 2.3 * s, l0: 0, l1: 0, life: 0.09, gain: 0.7 * gain, heat: 0.95, cool: 0.5, f0: 4 + Math.floor(rand() * 2), cover: 0.9, pull, hold: 0.45 });
      if (rm > 0.6) add(HALO, ...at(0.8), { s0: 4.5 * s, s1: 3.6 * s, life: 0.12, gain: 0.16, pull, hold: 0 });
      // Burning filler squirting out across the plate.
      for (let i = 0, n = small ? 2 : 3; i < n; i++) {
        const a = (i / n) * TAU + rnd(0.9), ca = Math.cos(a), sa = Math.sin(a) * 0.6 + 0.45, o = rr(0.5, 1.1);
        const L = rr(2.4, 3.6) * s;
        add(JET, ...at(0.3), { ax: tx * ca + nx * o, ay: sa + ny * o, az: tz * ca + nz * o, s0: L * 0.34, s1: L * 0.42, l0: L * 0.8, l1: L * 1.1, life: rr(0.1, 0.15), gain: 0.75 * gain, heat: 0.95, cool: 0.5, f0: Math.floor(rand() * 4), cover: 0.85, pull, hold: 0.45 });
      }
      // Sparks glance off the plate, most of them fast and short-lived.
      const many = d > 260 ? 0.25 : d > 140 ? 0.55 : 1;
      const ns = Math.round((small ? 14 : 26 * Math.min(1.4, s)) * many * rm), plate = [nx, ny, nz]; // for js/fp/airsparks.js
      for (let i = 0; i < ns; i++) {
        const a = rand() * TAU, ca = Math.cos(a), sa = Math.sin(a) * 0.8 + 0.45, o = rr(0.15, 1.1);
        const slow = i % 4 === 0, sp = (slow ? rr(5, 11) : rr(14, 32)) * (0.65 + 0.35 * s);
        const q = spark(...at(0.4), (tx * ca + nx * o) * sp, (sa + ny * o) * sp, (tz * ca + nz * o) * sp, slow ? rr(0.45, 0.95) : rr(0.14, 0.42), (slow ? 0.055 : 0.05) * (0.8 + 0.3 * s), g, 1.1);
        if (q) q.plate = plate;
      }
      // A short, tight burst of fire pushed off the plate, out before the simulation crumbles.
      const F = rand() < 0.5 ? 0 : 32;
      for (let i = 0, n = small || rm < 0.6 ? 2 : 3; i < n; i++) {
        const t = i ? rnd(1) : 0, u = i ? rr(0, 1) : 0.3, sp = rr(5, 10) * s * (i ? 1 : 0.6);
        const f0 = (i % 2 ? 32 - F : F) + rr(6, 8);
        add(LOBE, ...at(0.6 * s + 0.3, t * 0.5 * s, u * 0.5 * s), {
          vx: (nx + tx * t) * sp, vy: (ny + u) * sp + 1.5, vz: (nz + tz * t) * sp, drag: 7, ax: nx + tx * t, ay: ny + u, az: nz + tz * t,
          s0: 1.5 * s, s1: rr(2.6, 3.2) * Math.min(s, 1.2) * (i ? 0.85 : 1.1), l0: 1.35, l1: 1.1, life: rr(0.34, 0.44) * (small ? 0.85 : 1), gain: 1,
          f0, f1: f0 + 10, heat: 0.12, cool: 0.42, cover: 0.3, pull, hold: 0.5,
        });
      }

      // Soot thrown off the plate as one body: a dark core, overlapping arms reaching
      // outward and loose strands that the wind carries off.
      const G = host.dust(), c1 = mixc(SOOT1, G.dust, 0.15), thin = 0.7 + 0.3 * rm, lifeK = 0.75 + 0.25 * rm;
      const z0 = small ? 0.4 + 0.5 * s : 1.15 * (Math.min(s, 1) + Math.max(0, s - 1) * 0.2);
      const lean = rnd(0.35), L = small ? 0.55 : 1;
      const arm = (t, u, o) => { const ax = nx * o * 1.2 + tx * (t + lean), ay = ny * o * 0.7 + u, az = nz * o * 1.2 + tz * (t + lean), l = Math.hypot(ax, ay, az) || 1; return [ax / l, ay / l, az / l]; };
      const throwOut = (A, sp, off, o) => cloud(...at(0.9).map((v, i) => v + A[i] * off * z0),
        Object.assign({ vx: A[0] * sp * z0, vy: A[1] * sp * z0, vz: A[2] * sp * z0, ax: A[0], ay: A[1], az: A[2], o: [A[0] * 0.8, A[1] * 0.8 - 0.2, A[2] * 0.8] }, o));
      for (let i = 0, n = small ? 2 : 3; i < n; i++) {
        throwOut(arm(rnd(0.5), rr(0.3, 0.9), 1), 4 + i * 3, 0.4 + i * 0.4, {
          st: rr(1.4, 1.7), drag: 4, rise: rr(1.5, 2.5), life: rr(2.4, 3.2) * L * lifeK, r0: 1.1 * z0, r1: rr(2.4, 2.9) * z0, grow: 7,
          a: 1.15 * thin, c0: mulc(SOOT0, rr(0.9, 1.3)), c1: mulc(c1, 0.85), fin: 0.1, wait: 0.06 + i * 0.02, blow: 0.9, glow: 0.3, front: 1.5, o: [nx * 0.5, -0.1, nz * 0.5],
        });
      }
      for (let i = 0, n = count(small ? 3 : 7); i < n; i++) {
        const k = (i + rand()) / n;
        throwOut(arm((k - 0.5) * 2.0, rr(0.2, 1.5), rr(0.8, 1.3)), rr(7, 16), 0.8, {
          st: rr(1.5, 2.1), drag: 3.6, rise: rr(1.5, 3.2), life: rr(2.0, 3.2) * L * lifeK, r0: 0.9 * z0, r1: rr(1.8, 2.6) * z0, grow: 6,
          a: rr(0.8, 1.05) * thin, c0: mixc(SOOT0, c1, rr(0.1, 0.4)), c1: mixc(c1, G.dust2, 0.15), fin: 0.1, wait: 0.07 + rand() * 0.08, blow: rr(1.0, 1.5), glow: 0.2, front: 0.5,
        });
      }
      if (small) return;
      for (let i = 0, n = count(4); i < n; i++) {
        throwOut(arm(rnd(1.1), rr(0.4, 1.4), 1), rr(3, 7), 1.0, {
          st: rr(1.6, 2.2), drag: 1.8, rise: rr(1.0, 2.0), life: rr(3.0, 4.2) * lifeK, r0: 1.3 * z0, r1: rr(2.8, 3.6) * z0, grow: 2.5,
          a: rr(0.55, 0.75) * thin, c0: mixc(c1, G.dust2, 0.05), c1: mixc(c1, G.dust2, 0.3), fin: 0.35, wait: 0.15 + rand() * 0.25, blow: rr(1.5, 2.2), loose: 0.35,
        });
      }
      // Dust shaken off the ground beside the hull.
      for (let i = 0, n = count(2); i < n; i++) {
        const t = rnd(1.2), sp = rr(6, 11) * z0, ox = nx + tx * t, oz = nz + tz * t;
        const px = x + nx * 1.2, pz = z + nz * 1.2, gg = host.groundAt(px, pz, g);
        cloud(px, gg + 0.7, pz, {
          vx: ox * sp, vy: rr(0.4, 1.0), vz: oz * sp, ax: ox, ay: 0, az: oz, st: 1.6, drag: 3, rise: 0.4, life: rr(1.3, 2.2) * lifeK, r0: 1.0 * z0, r1: rr(2.2, 3.0) * z0, grow: 3.5,
          a: 0.3 * thin, c0: mulc(G.dust2, 0.8), c1: G.dust, o: [nx, -0.1, nz], fin: 0.15, wait: 0.05 + rand() * 0.06, blow: 0.6, loose: 1,
        });
      }
    }

    function update(dt, eye) {
      cam = eye;
      clock += dt;
      load *= Math.exp(-dt * 0.8);
      U.blast.value = D.FPBlastFire ? D.FPBlastFire.tex : null;
      U.flash.value = D.FPGunfire ? D.FPGunfire.tex : null;
      const W = list.length ? world() : null, wind = (W && W.breeze) || CALM;
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        if (p.kind === SMOKE) {
          if (p.age >= 0) {
            const dr = Math.exp(-p.drag * dt), bl = p.blow * (0.3 + 0.7 * Math.min(1, p.age / 1.0)), ph = p.seed * 40 + p.age * 0.8;
            p.vx *= dr; p.vy = p.vy * dr + p.rise * dt; p.vz *= dr;
            p.x += (p.vx + wind.x * bl + Math.sin(ph) * 0.6) * dt; p.y += p.vy * dt; p.z += (p.vz + wind.z * bl + Math.cos(ph * 1.3) * 0.6) * dt;
          }
          // The dark core of a cloud shows through its thinner fringe.
          const dd = Math.max(0, Math.sqrt((p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2) - p.front);
          p.key = 2e8 + dd * dd;
          list[n++] = p;
          continue;
        }
        if (p.drag || p.grav) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < p.g) { p.y = p.g; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
        }
        // Smoke, then fire, then the flash and sparks over them.
        p.key = (p.kind === LOBE ? 1e8 : 0) + (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
        list[n++] = p;
      }
      list.length = n;
      if (n > 1) list.sort((a, b) => b.key - a.key);
      const { iA, iB, iC, iD, iE, iF } = arr;
      let m = 0;
      for (let i = 0; i < n; i++) {
        const p = list[i];
        if (p.age < 0 || (p.kind === SMOKE && api.sorted && api.sorted.take(p, false))) continue;
        const j = m++ * 4, t = clamp01(p.age / p.life);
        iA[j] = p.x; iA[j + 1] = p.y; iA[j + 2] = p.z;
        iC[j] = p.kind; iC[j + 1] = t; iC[j + 2] = p.seed;
        iD[j + 2] = p.pull; iD[j + 3] = p.cover;
        if (p.kind === SMOKE) {
          const gr = 0.6 * (1 - Math.exp(-p.age * p.grow)) + 0.4 * Math.pow(t, 0.7);
          iA[j + 3] = (p.s0 + (p.s1 - p.s0) * gr) * (1 + Math.min(0.4, Math.max(0, Math.sqrt(p.key - 2e8) - 50) / 400));
          iB[j] = p.ax; iB[j + 1] = p.ay; iB[j + 2] = p.az; iB[j + 3] = p.l0 + (p.l1 - p.l0) * t;
          iC[j + 3] = p.gain * Math.min(1, p.age / p.fin) * (1 - t * t * 0.5) * Math.min(1, (1 - t) * 2.5);
          iD[j] = p.f0 + (p.f1 - p.f0) * t; iD[j + 1] = p.loose;
          iE[j] = p.c0[0] + (p.c1[0] - p.c0[0]) * t; iE[j + 1] = p.c0[1] + (p.c1[1] - p.c0[1]) * t; iE[j + 2] = p.c0[2] + (p.c1[2] - p.c0[2]) * t;
          iE[j + 3] = p.glow * clamp01(1 - p.age / 0.35);
          iF[j] = p.o[0]; iF[j + 1] = p.o[1]; iF[j + 2] = p.o[2]; iF[j + 3] = 0;
          continue;
        }
        const e = 1 - (1 - t) * (1 - t);
        const fade = t < p.hold ? 1 : clamp01(1 - (t - p.hold) / (1 - p.hold));
        iA[j + 3] = p.s0 + (p.s1 - p.s0) * e;
        if (p.kind === SPARK) { iB[j] = p.vx; iB[j + 1] = p.vy; iB[j + 2] = p.vz; iB[j + 3] = Math.min(p.l0, p.age + 0.008); }
        else { iB[j] = p.ax; iB[j + 1] = p.ay; iB[j + 2] = p.az; iB[j + 3] = p.l0 + (p.l1 - p.l0) * e; }
        iC[j + 3] = p.gain * fade;
        iD[j] = p.kind === LOBE ? p.f0 + (p.f1 - p.f0) * t : p.f0;
        iD[j + 1] = p.kind === LOBE ? p.heat - p.cool * t : p.heat * (1 - p.cool * t);
      }
      geo.instanceCount = m;
      if (m) for (const k of spec) { const a = geo.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * 4); a.needsUpdate = true; }
    }

    const api = { sorted: null, mesh, muzzle, hit, aim, round, shell, endShells, source, update, list, stats, get load() { return load; },
      clear() { list.length = 0; geo.instanceCount = 0; flown.clear(); fired.length = 0; load = 0; } };
    return api;
  }

  /** The older sparks kept for the inset, enlarged as js/fp/effects.js does in flight. */
  const kept = (emit, eye) => (x, y, z, r, g, b, a, s, vx, vy, vz, st) => {
    const f = clamp01((Math.sqrt((x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2) - 30) / 300);
    emit(x, y, z, r, g, b, a, s * (1.2 + f * 3.2), vx, vy, vz, st * (1.1 + f * 0.9));
  };

  D.FPAirGuns = { create, kept, strike, hullAt, basis, shaders, SPARK, JET, STAR, LOBE, HALO, SMOKE, off: false, reseed: (n) => { dice = n || 9136; } };
})(typeof window !== 'undefined' ? window : globalThis);
