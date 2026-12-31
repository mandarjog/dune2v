/* global Dune2 */
/**
 * Shells and tracers in flight, seen from the tank view.
 * Each round is a streak laid along its true path in the world: a white-hot
 * head, a tail that cools to red, and a thin wake of smoke that follows the
 * curve of the flight, spreads and drifts off. Shells are timed to leave the
 * muzzle with the flash and to arrive on the frame the simulation bursts them.
 * Nothing here writes to the game.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // Height of the arc at mid flight. js/fp/turrets.js lays its guns on the same.
  const ARC = 0.6, ARC_HEAVY = 8;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  /** Simulation seconds until the tick that bursts shell `s` is shown. */
  function timeLeft(s, alpha, tick) {
    const step = s.speed * tick;
    if (!(step > 0)) return -1;
    // Walk the same steps the simulation will, so that rounding agrees with it.
    let x = s.x, y = s.y, life = s.life != null ? s.life : 1e9, n = 1;
    for (; n < 400; n++) {
      life -= tick;
      const dx = s.tx - x, dy = s.ty - y, dist = Math.hypot(dx, dy);
      if (dist <= step || life <= 0) break;
      x += (dx / dist) * step;
      y += (dy / dist) * step;
    }
    return Math.max(0, n - alpha) * tick;
  }

  /** Height of the path at k. */
  const heightOn = (f, k) => f.m.y + (f.end.y - f.m.y) * k + Math.sin(k * Math.PI) * f.arc;

  function begin(m, end, heavy, heightAt) {
    const f = { m: { x: m.x, y: m.y, z: m.z }, end: { x: end.x, y: end.y, z: end.z }, arc: heavy ? ARC_HEAVY : ARC, k: 0, heavy: !!heavy, speed: 0, len: 1 };
    f.len = Math.max(0.5, Math.hypot(end.x - m.x, end.y - m.y, end.z - m.z));
    // Lift the arc just enough to clear a rise in the way.
    if (heightAt) {
      const base = f.arc, n = Math.min(24, Math.max(6, Math.ceil(f.len / 3)));
      for (let i = 1; i < n; i++) {
        const k = i / n;
        if (k < 0.12 || k > 0.88) continue;
        const g = heightAt(m.x + (end.x - m.x) * k, m.z + (end.z - m.z) * k);
        const need = (g + 0.35 - (m.y + (end.y - m.y) * k)) / Math.sin(k * Math.PI);
        if (need > f.arc) f.arc = Math.min(need, base + 6);
      }
    }
    return f;
  }

  /** Carry a flight on by `dt` seconds of simulation, with `left` still to go. */
  function advance(f, dt, left) {
    const span = dt + left;
    if (span > 1e-6) f.k += (1 - f.k) * clamp01(dt / span);
    else f.k = 1;
    if (left > 0.02 || !f.speed) f.speed = (f.len * (1 - f.k)) / Math.max(0.02, left);
    return f.k;
  }

  function pointOn(f, k, out) {
    out.x = f.m.x + (f.end.x - f.m.x) * k;
    out.y = heightOn(f, k);
    out.z = f.m.z + (f.end.z - f.m.z) * k;
    return out;
  }

  // core: half width of the hot core (m); tail: seconds of flight it spans;
  // wake: smoke half width when fresh and when spent, its life and density.
  const LOOK = {
    bullet: { core: 0.016, px: 0.85, tail: 0.026, gain: 0.95, halo: 0.6, w0: 0.04, w1: 0.22, life: 0.35, smoke: 0.14, seg: 4 },
    rocket: { core: 0.028, px: 1.05, tail: 0.03, gain: 1.1, halo: 0.8, w0: 0.08, w1: 0.6, life: 1.0, smoke: 0.4, seg: 2 },
    shell: { core: 0.032, px: 1.2, tail: 0.045, gain: 1.15, halo: 0.85, w0: 0.07, w1: 0.5, life: 0.75, smoke: 0.26, seg: 2.5 },
    heavy: { core: 0.045, px: 1.3, tail: 0.055, gain: 1.2, halo: 0.95, w0: 0.14, w1: 1.3, life: 1.3, smoke: 0.34, seg: 2 },
  };

  const VERT = `
    attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD; attribute vec3 iTA; attribute vec3 iTB;
    uniform float scale; uniform float fogDen; uniform float lift;
    uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 ambCol;
    varying vec4 vP; varying vec4 vQ; varying vec3 vL; varying float vKind;
    void main() {
      float kind = iC.x;
      vKind = kind;
      float e = position.x + 0.5, side = position.y * 2.0;
      vec3 wa = iA.xyz + vec3(0.0, lift, 0.0), wb = iB.xyz + vec3(0.0, lift, 0.0);
      vec3 a = (viewMatrix * vec4(wa, 1.0)).xyz, b = (viewMatrix * vec4(wb, 1.0)).xyz;
      const float NEAR = -0.4;
      float ta = 0.0, tb = 1.0;
      if (a.z > NEAR && b.z > NEAR) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      if (a.z > NEAR) ta = (NEAR - a.z) / (b.z - a.z);
      if (b.z > NEAR) tb = (NEAR - a.z) / (b.z - a.z);
      vec3 A = mix(a, b, ta), B = mix(a, b, tb);
      float t = mix(ta, tb, e);
      vec3 p = mix(A, B, e);
      float d = -p.z;
      float px = d / scale;
      float fog = 1.0 - exp(-fogDen * fogDen * d * d);
      if (kind < 0.5) {
        // Smoke: butt-joined pieces that share the direction at each joint.
        vec3 tan3 = mat3(viewMatrix) * mix(iTA, iTB, e);
        vec3 s3 = cross(tan3, p);
        float sl = length(s3);
        s3 = sl > 1e-5 ? s3 / sl : vec3(0.0, 1.0, 0.0);
        float w0 = mix(iA.w, iB.w, t), w = max(w0, 1.6 * px);
        float al = mix(iC.y, iC.z, t) * (w0 / w) * smoothstep(1.5, 9.0, d);
        p += s3 * side * w;
        vec3 toP = normalize(mix(wa, wb, t) - cameraPosition);
        float ahead = pow(max(dot(toP, sunDir), 0.0), 5.0);
        vL = ambCol * 1.05 + sunCol * (0.85 + ahead * 1.6);
        vP = vec4(mix(iD.x, iD.y, t), side, mix(iD.z, iD.w, t), al);
        vQ = vec4(iC.w, fog, 0.0, 0.0);
      } else {
        // Glow: a capsule around the path as it falls on the screen.
        vec2 sa = A.xy / -A.z, sb = B.xy / -B.z, dv = sb - sa;
        float L = length(dv);
        // Seen down its own path the streak closes to a point; hold that point up.
        float endOn = 1.0 - smoothstep(0.1, 0.6, length(cross(normalize(B - A + vec3(0.0, 0.0, 1e-4)), normalize(B))));
        float c0 = iA.w * (1.0 + 0.5 * endOn), least = iD.x * (1.0 + 0.7 * endOn), core = max(c0, least * px);
        float R = core * 6.0;
        vec2 ax = L > 1e-5 ? dv / L : vec2(1.0, 0.0);
        vec2 n = vec2(-ax.y, ax.x);
        float ext = (e * 2.0 - 1.0) * R;
        p.xy += ax * ext + n * side * R;
        // Keep some of the light a sub-pixel round would lose, so it still reads.
        float keep = mix(0.6, 1.0, sqrt(c0 / core));
        // Distance along the screen path in core widths, measured at the head.
        float db = -B.z, cb = max(c0, least * db / scale);
        float len = L * db / cb;
        float u = e * len + (e * 2.0 - 1.0) * 6.0;
        float k0 = mix(iC.y, iC.z, ta), k1 = mix(iC.y, iC.z, tb);
        vP = vec4(k0, side * 6.0, u, len);
        vQ = vec4(iC.w * keep * (1.0 + 0.3 * endOn) * (1.0 - fog * 0.8) * smoothstep(0.4, 2.0, d), iD.y * (1.0 + 0.8 * endOn), k1, 0.0);
        vL = vec3(0.0);
      }
      gl_Position = projectionMatrix * vec4(p, 1.0);
    }`;

  const FRAG = `
    uniform vec3 fogCol;
    varying vec4 vP; varying vec4 vQ; varying vec3 vL; varying float vKind;
    float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
    float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
    float n2(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      float o = i.x + i.y * 57.0;
      return mix(mix(h1(o), h1(o + 1.0), f.x), mix(h1(o + 57.0), h1(o + 58.0), f.x), f.y);
    }
    void main() {
      if (vKind < 0.5) {
        float s = vP.x + vQ.x, age = vP.z;
        // The wake wanders and tears apart as it ages.
        float wander = ((n1(s * 0.35) - 0.5) * 0.6 + (n1(s * 1.3 + 9.0) - 0.5) * 0.25) * (0.25 + age);
        float wide = 0.4 + 0.3 * n1(s * 0.8 + 31.0);
        float y = (vP.y - wander) / wide;
        float body = exp(-y * y * 2.6) * (1.0 - smoothstep(0.7, 1.0, abs(vP.y)));
        float tear = n2(vec2(s * 0.7, y * 1.2 + age)) * 0.55 + n2(vec2(s * 2.3 + 7.0, y * 2.6)) * 0.45;
        float dens = mix(0.45 + 1.1 * tear, smoothstep(0.32, 0.75, tear) * 1.8, smoothstep(0.0, 0.45, age));
        float a = clamp(vP.w * body * dens, 0.0, 1.0);
        if (a < 0.003) discard;
        gl_FragColor = vec4(mix(vec3(0.56, 0.53, 0.5) * vL, fogCol, vQ.y), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= a;
        return;
      }
      float u = vP.z, len = vP.w;
      float over = max(max(-u, u - len), 0.0);
      float r = length(vec2(over, vP.y));
      if (r > 6.0) discard;
      // 0 at the end of the tail, 1 at the head.
      float k = clamp(mix(vP.x, vQ.z, len > 0.5 ? clamp(u / len, 0.0, 1.0) : 1.0), 0.0, 1.0);
      float heat = k * k;
      // A motion-blurred streak of near even width, brightest at the round itself.
      float taper = mix(0.7, 1.0, k);
      float core = exp(-(r * r) / (taper * taper) * 1.4);
      float halo = exp(-r * 1.0) * (1.0 - smoothstep(3.0, 6.0, r));
      vec3 cool = vec3(2.0, 0.45, 0.08), warm = vec3(4.2, 1.9, 0.55), hot = vec3(7.0, 5.2, 3.0);
      vec3 col = mix(mix(cool, warm, smoothstep(0.0, 0.5, k)), hot, smoothstep(0.5, 0.95, k));
      float fade = smoothstep(0.0, 0.6, k) * (0.4 + 0.6 * heat);
      vec3 c = (col * core + vec3(1.5, 0.6, 0.16) * halo * 0.28 * vQ.y) * fade * vQ.x;
      // A little cover keeps the streak from washing out against bright sand.
      float cover = clamp((core * 0.55 + halo * 0.1) * fade * min(vQ.x, 1.0), 0.0, 0.8);
      gl_FragColor = vec4(c, cover);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  const MAX = 2400, WAKES = 90;

  function create(THREE, group, shared, wind) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const spec = { iA: 4, iB: 4, iC: 4, iD: 4, iTA: 3, iTB: 3 }, arr = {};
    for (const k in spec) {
      arr[k] = new Float32Array(MAX * spec[k]);
      geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], spec[k]).setUsage(THREE.DynamicDrawUsage));
    }
    geo.instanceCount = 0;
    const U = {
      scale: shared.scale, fogDen: shared.fogDen, fogCol: shared.fogCol, sunDir: shared.sunDir, sunCol: shared.sunCol, ambCol: shared.ambCol, lift: shared.lift,
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'rounds';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);

    let n = 0, clock = 0, seed = 0;
    const shells = new Map(), shots = [], wakes = [];
    const P = { x: 0, y: 0, z: 0 }, Q = { x: 0, y: 0, z: 0 };

    function put(ax, ay, az, aw, bx, by, bz, bw, c0, c1, c2, c3, d0, d1, d2, d3) {
      if (n >= MAX) return -1;
      const i = n++ * 4, { iA, iB, iC, iD } = arr;
      iA[i] = ax; iA[i + 1] = ay; iA[i + 2] = az; iA[i + 3] = aw;
      iB[i] = bx; iB[i + 1] = by; iB[i + 2] = bz; iB[i + 3] = bw;
      iC[i] = c0; iC[i + 1] = c1; iC[i + 2] = c2; iC[i + 3] = c3;
      iD[i] = d0; iD[i + 1] = d1; iD[i + 2] = d2; iD[i + 3] = d3;
      return n - 1;
    }

    function wake(L, x, y, z, budget) {
      if (wakes.length >= WAKES * budget) return null;
      const w = { L, pts: [{ x, y, z, t: clock, s: 0, px: x, py: y, pz: z }], tip: null, seed: (seed = (seed + 37.3) % 500), done: false, thin: 0.5 + 0.5 * budget };
      wakes.push(w);
      return w;
    }
    function trail(w, x, y, z, t) {
      if (!w) return;
      const last = w.pts[w.pts.length - 1], d = Math.hypot(x - last.x, y - last.y, z - last.z);
      if (d < 1e-3) return;
      const tip = w.tip || (w.tip = { x, y, z, t, s: 0, px: x, py: y, pz: z });
      tip.x = x; tip.y = y; tip.z = z; tip.t = t == null ? clock : t; tip.s = last.s + d;
      if (d >= w.L.seg) { w.pts.push(tip); w.tip = null; }
    }

    function drawWake(w) {
      const L = w.L, pts = w.pts;
      while (pts.length > 1 && clock - pts[1].t > L.life) pts.shift();
      const m = pts.length + (w.tip ? 1 : 0);
      if (m < 2) return;
      const at = (i) => (i < pts.length ? pts[i] : w.tip);
      for (let i = 0; i < m; i++) {
        const p = at(i), age = Math.max(0, clock - p.t), g = age * age * 0.5 + age * 0.15;
        const sw = (Math.sin(p.s * 0.5 + w.seed) + 0.5 * Math.sin(p.s * 1.3 + w.seed * 2)) * age * 0.35;
        p.px = p.x + wind.x * g * 0.6 + sw * 0.5; p.py = p.y + age * 0.2 + sw; p.pz = p.z + wind.z * g * 0.6 - sw * 0.4;
      }
      const total = at(m - 1).s;
      const al = (k, s, t) => L.smoke * w.thin * (1 - k) * (1 - k) * clamp01(s / 4) * clamp01((clock - t) / 0.04) * (w.done ? clamp01((total - s) / 2 + 0.3) : 1);
      for (let i = 0; i < m - 1; i++) {
        const a = at(i), b = at(i + 1);
        if (a.t > clock) break;
        // Thin where it leaves the muzzle, and gone by the end of its life.
        const ka = clamp01((clock - a.t) / L.life), kb = clamp01((clock - b.t) / L.life);
        const j = put(a.px, a.py, a.pz, L.w0 + (L.w1 - L.w0) * Math.sqrt(ka), b.px, b.py, b.pz, L.w0 + (L.w1 - L.w0) * Math.sqrt(kb),
          0, al(ka, a.s, a.t), al(kb, b.s, b.t), w.seed, a.s, b.s, ka, kb);
        if (j < 0) return;
        const a0 = at(Math.max(0, i - 1)), b1 = at(Math.min(m - 1, i + 2));
        arr.iTA[j * 3] = b.px - a0.px; arr.iTA[j * 3 + 1] = b.py - a0.py; arr.iTA[j * 3 + 2] = b.pz - a0.pz;
        arr.iTB[j * 3] = b1.px - a.px; arr.iTB[j * 3 + 1] = b1.py - a.py; arr.iTB[j * 3 + 2] = b1.pz - a.pz;
      }
    }

    function glow(L, a, b, k0, k1, gain) {
      put(a.x, a.y, a.z, L.core, b.x, b.y, b.z, 0, 1, k0, k1, L.gain * gain, L.px, L.halo, 1, 0);
    }

    let budget = 1;
    return {
      mesh,
      /** Shell `id` is at f.k of flight f this frame. */
      shell(id, f) {
        let s = shells.get(id);
        if (!s) {
          const L = f.heavy ? LOOK.heavy : LOOK.shell;
          pointOn(f, f.k > 0.15 ? f.k : 0, P);
          shells.set(id, (s = { f, L, w: wake(L, P.x, P.y, P.z, budget) }));
        }
        s.seen = true;
      },
      endShells() {
        for (const [id, s] of shells) {
          if (s.seen) { s.seen = false; continue; }
          if (s.w) {
            // Close the wake on the spot where it burst.
            if (s.f.k > 0.7) { pointOn(s.f, 1, P); trail(s.w, P.x, P.y, P.z); }
            s.w.done = true;
          }
          shells.delete(id);
        }
      },
      /** `side` 1: for the inset alone, 2: for the tank view alone. */
      tracer(a, b, dur, heavy, was, side) {
        const L = heavy ? LOOK.rocket : LOOK.bullet;
        const w = side === 1 ? null : wake(L, a.x, a.y, a.z, budget);
        shots.push({ a: { x: a.x, y: a.y, z: a.z }, b: { x: b.x, y: b.y, z: b.z }, dur, t: 0, L, w, heavy, was: was ? { a, b: was } : null, side: side || 0 });
      },
      update(dt, b) {
        budget = b == null ? 1 : b;
        clock += dt;
        n = 0;
        for (const s of shells.values()) { pointOn(s.f, s.f.k, P); trail(s.w, P.x, P.y, P.z); }
        for (let i = shots.length - 1; i >= 0; i--) {
          const r = shots[i];
          r.t += dt;
          if (r.w && !r.w.done) {
            const len = Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y, r.b.z - r.a.z), segs = Math.max(1, Math.min(16, Math.ceil(len / r.L.seg)));
            const born = clock - r.t;
            r.w.pts[0].t = born;
            for (let j = 1; j <= segs; j++) {
              const k = j / segs;
              r.w.pts.push({ x: r.a.x + (r.b.x - r.a.x) * k, y: r.a.y + (r.b.y - r.a.y) * k, z: r.a.z + (r.b.z - r.a.z) * k, t: born + k * r.dur, s: k * len, px: 0, py: 0, pz: 0 });
            }
            r.w.done = true;
          }
          if (r.t > r.dur + r.L.tail) shots.splice(i, 1);
        }
        let m = 0;
        for (const w of wakes) {
          const last = w.tip || w.pts[w.pts.length - 1];
          if (w.done && clock - last.t > w.L.life) continue;
          wakes[m++] = w;
          drawWake(w);
        }
        wakes.length = m;
        for (const r of shots) {
          if (r.side === 1) continue;
          const head = r.t / r.dur, span = r.L.tail / r.dur;
          const k1 = Math.min(1, head), k0 = Math.max(0, head - span);
          if (k0 >= 1) continue;
          lerp(r, k0, Q); lerp(r, k1, P);
          glow(r.L, Q, P, 1 - (head - k0) / span, 1 - (head - k1) / span, 1);
        }
        for (const s of shells.values()) {
          const f = s.f, span = Math.max(0.01, (Math.min(7, f.speed * s.L.tail)) / f.len);
          const k1 = f.k, k0 = Math.max(0, k1 - span);
          pointOn(f, k0, Q); pointOn(f, k1, P);
          glow(s.L, Q, P, 1 - (k1 - k0) / span, 1, 1);
        }
        geo.instanceCount = n;
        if (n) for (const k in spec) {
          const a = geo.attributes[k];
          a.clearUpdateRanges(); a.addUpdateRange(0, n * spec[k]); a.needsUpdate = true;
        }
      },
      /** Hand the rounds in flight to the older sprites, for a look from overhead. */
      legacy(emit) {
        for (const r of shots) {
          const k = r.t / r.dur;
          if (k >= 1.2 || r.side === 2) continue;
          const q = r.was || r;
          lerp(q, Math.min(1, Math.max(0.15, k)), P);
          emit(P.x, P.y, P.z, 5, 1.7, 0.5, 0.9, r.heavy ? 0.14 : 0.07, (q.b.x - q.a.x) / r.dur, (q.b.y - q.a.y) / r.dur, (q.b.z - q.a.z) / r.dur, 0.018);
        }
        for (const s of shells.values()) {
          const f = s.f.was || s.f, dk = 0.01, v = f.speed / f.len / dk;
          pointOn(f, f.k, P); pointOn(f, f.k - dk, Q);
          emit(P.x, P.y, P.z, 4, 1.8, 0.6, 0.8, f.heavy ? 0.28 : 0.16, (P.x - Q.x) * v, (P.y - Q.y) * v, (P.z - Q.z) * v, 0.04);
        }
      },
      clear() { shells.clear(); shots.length = wakes.length = 0; geo.instanceCount = 0; },
    };

    function lerp(r, k, o) { o.x = r.a.x + (r.b.x - r.a.x) * k; o.y = r.a.y + (r.b.y - r.a.y) * k; o.z = r.a.z + (r.b.z - r.a.z) * k; }
  }

  D.FPRounds = { create, begin, advance, timeLeft, pointOn, heightOn, ARC, ARC_HEAVY, LOOK };
})(typeof window !== 'undefined' ? window : globalThis);
