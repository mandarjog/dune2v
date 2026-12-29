/* global Dune2 */
/**
 * Modelling kit for riveted First World War armor. Every part of an assembly is
 * merged into one mesh on a shared weathered-steel material. Local -z is forward.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;

  const HALF = Math.PI / 2;
  /** Surface kinds understood by the shader. */
  const KIND = { plate: 0, paint: 1, steel: 2, track: 3, wood: 4, cloth: 5, void: 6, mark: 7, brass: 8 };

  const NOISE = `
    float kh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float kn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(kh(i), kh(i + vec3(1,0,0)), f.x), mix(kh(i + vec3(0,1,0)), kh(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(kh(i + vec3(0,0,1)), kh(i + vec3(1,0,1)), f.x), mix(kh(i + vec3(0,1,1)), kh(i + vec3(1,1,1)), f.x), f.y), f.z); }
    `;

  // ---------- running tracks ----------
  // Track links and wheels stay merged into the hull. The `run` attribute says how each
  // vertex moves: (z, y, s, 1) rides the track loop from s meters along it, and
  // (z, y, r, 2) turns about the axle at (z, y) with radius r. Outlines run
  // counter-clockwise in (z, y), so going forward runs the bottom links toward +z.
  const STEPS = 256, ROWS = 64;
  const known = new Map();
  let loops = null;

  /** Remember a closed (z, y) outline for links to run around. */
  function loop(pts) {
    const key = pts.join(';');
    if (known.has(key)) return known.get(key);
    if (!loops) loops = new THREE.DataTexture(new Float32Array(STEPS * ROWS * 4), STEPS, ROWS, THREE.RGBAFormat, THREE.FloatType);
    const row = known.size % ROWS;
    const seg = [];
    let total = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > 1e-6) seg.push({ p, q, l, at: total });
      total += l;
    });
    const at = (s) => {
      s = ((s % total) + total) % total;
      let i = 0;
      while (i < seg.length - 1 && seg[i + 1].at <= s) i++;
      const g = seg[i], t = (s - g.at) / g.l;
      return [g.p[0] + (g.q[0] - g.p[0]) * t, g.p[1] + (g.q[1] - g.p[1]) * t];
    };
    const d = loops.image.data;
    for (let i = 0; i < STEPS; i++) {
      const s = (i / STEPS) * total, c = at(s), a = at(s - 0.08), b = at(s + 0.08);
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      d.set([c[0], c[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l], (row * STEPS + i) * 4);
    }
    loops.needsUpdate = true;
    const get = (i) => d.subarray((row * STEPS + i) * 4, (row * STEPS + i) * 4 + 4);
    const L = {
      row, total,
      /** [z, y, dz, dy] as the shader sees it. */
      sample(s) {
        const f = ((((s % total) + total) % total) / total) * STEPS, i = Math.floor(f), t = f - i;
        const A = get(i % STEPS), B = get((i + 1) % STEPS);
        const r = [0, 1, 2, 3].map((k) => A[k] + (B[k] - A[k]) * t), l = Math.hypot(r[2], r[3]) || 1;
        return [r[0], r[1], r[2] / l, r[3] / l];
      },
    };
    known.set(key, L);
    return L;
  }

  const RUN_PARS = `
    attribute vec4 run; uniform highp sampler2D runPath; uniform vec4 runBy;
    vec4 runAt(float s) {
      float f = fract(s / runBy.z) * ${STEPS}.0;
      int i = int(f), r = int(runBy.w + 0.5);
      vec4 q = mix(texelFetch(runPath, ivec2(i % ${STEPS}, r), 0), texelFetch(runPath, ivec2((i + 1) % ${STEPS}, r), 0), fract(f));
      q.zw = normalize(q.zw);
      return q;
    }
    vec2 runTurn(vec2 p, vec2 c) { return vec2(p.x * c.x - p.y * c.y, p.x * c.y + p.y * c.x); }`;
  const RUN_BODY = `
    vec2 runTo = run.xy; vec2 runC = vec2(1.0, 0.0);
    if (run.w > 0.5) {
      float go = position.x < 0.0 ? runBy.x : runBy.y;
      if (run.w < 1.5) {
        vec4 a = runAt(run.z), b = runAt(run.z + go);
        runC = vec2(dot(a.zw, b.zw), a.z * b.w - a.w * b.z);
        runTo = b.xy;
      } else {
        float t = go / run.z;
        runC = vec2(cos(t), sin(t));
      }
    }`;

  function material(scheme) {
    const T = D.FPAssets.tex.ww1;
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughness: 0.7,
      metalness: 0,
    });
    const c = (h) => ({ value: new THREE.Color(h) });
    // camo: [colorA, colorB, scale, style] style 0 none, 1 soft patches, 2 hard outlined patches.
    const U = {
      tOcc: { value: T.arm },
      tDet: { value: D.FPAssets.tex.ww1detail.nor },
      camoA: c(scheme.camo ? scheme.camo[0] : 0),
      camoB: c(scheme.camo ? scheme.camo[1] : 0),
      camoK: { value: scheme.camo ? scheme.camo[2] : 0 },
      camoLine: { value: scheme.camo && scheme.camo[3] ? 1 : 0 },
      burnt: { value: scheme.burnt ? 1 : 0 },
      // Command view only: side color and the band of hull where it is painted.
      sideCol: c(scheme.side ? scheme.side.col : 0),
      sideBand: { value: new THREE.Vector4(...(scheme.side ? scheme.side.band : [0, 0, 0, 0])) },
    };
    if (scheme.side) m.userData.sideBand = U.sideBand.value;
    // A tank whose tracks run gets its own copy: left and right travel, loop length, loop row.
    if (scheme.run) {
      U.runPath = { value: loops };
      U.runBy = m.userData.runBy = { value: new THREE.Vector4(0, 0, scheme.run.total, scheme.run.row) };
    }
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      if (scheme.run) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\n' + RUN_PARS)
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>' + RUN_BODY + '\nobjectNormal.zy = runTurn(objectNormal.zy, runC);')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.zy = runTo + runTurn(position.zy - run.xy, runC);');
      }
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute float occ; varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vS = surf; vOcc = occ; vP = position; vN = objectNormal;` + (scheme.run ? ' vS.z += transformed.y - position.y; if (run.w > 0.5 && run.w < 1.5) vOcc = mix(vOcc, 0.85, 0.75);' : '')
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN;
          uniform sampler2D tOcc; uniform sampler2D tDet; uniform vec3 camoA; uniform vec3 camoB; uniform float camoK; uniform float camoLine; uniform float burnt; uniform vec3 sideCol; uniform vec4 sideBand;
          ${NOISE}
          float kR = 0.8; float kM = 0.0; float kN = 1.0; float kO = 1.0;`
        )
        .replace('#include <map_fragment>', '')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float kind = floor(vS.x + 0.5);
          vec3 col = diffuseColor.rgb;
          vec2 uv = vMapUv;
          vec3 det = texture2D(tDet, uv * 1.7).rgb - 0.5;
          vec3 det2 = texture2D(tDet, uv.yx * 0.43 + 0.31).rgb - 0.5;
          vec3 N0 = normalize(vN);
          float height = vS.z;
          float wear = 0.0;
          float dusty = 1.0;
          if (kind < 1.5 || kind == 7.0) {
            // Painted steel.
            vec3 tx = texture2D(map, uv).rgb;
            vec3 oc = kind < 0.5 ? texture2D(tOcc, uv).rgb : vec3(1.0, 0.62, 0.0);
            float pv = kind < 0.5 ? tx.r - 0.5 : det.r * 0.6;
            float grime = kind < 0.5 ? tx.g : clamp(det2.r * 1.6 + 0.1, 0.0, 1.0);
            float chip = kind < 0.5 ? tx.b : clamp((det.r + det2.r) * 2.2 - 0.25, 0.0, 1.0) * (kind == 7.0 ? 0.55 : 1.0);
            if (camoK > 0.0 && vS.w > 0.0) {
              vec3 q = vec3(vP.x + vP.z * 0.37, height, vP.z - vP.x * 0.21) * camoK;
              float n1 = kn(q) * 0.7 + kn(q * 2.6 + 4.0) * 0.3;
              float n2 = kn(q * 1.2 + 17.0) * 0.7 + kn(q * 3.0 + 9.0) * 0.3;
              float e = camoLine > 0.5 ? 0.006 : 0.05;
              float a1 = smoothstep(0.52 - e, 0.52 + e, n1);
              float a2 = smoothstep(0.56 - e, 0.56 + e, n2);
              col = mix(col, camoA, a1);
              col = mix(col, camoB, a2 * (1.0 - a1));
              float ln = max(1.0 - smoothstep(0.006, 0.014, abs(n1 - 0.52)), (1.0 - smoothstep(0.006, 0.014, abs(n2 - 0.56))) * (1.0 - a1));
              col *= 1.0 - ln * camoLine * 0.7;
            }
            if (sideBand.w > 0.0) {
              // Recognition paint: a wash over the plate and a broad band across the deck.
              float lumC = dot(col, vec3(0.333));
              col = mix(col, sideCol * (0.5 + lumC * 2.5), sideBand.w);
              float band = (1.0 - smoothstep(sideBand.y, sideBand.y + 0.08, abs(vP.z - sideBand.x))) * smoothstep(-0.1, 0.5, N0.y + 0.15) * step(sideBand.z, height);
              col = mix(col, sideCol * 1.35, band * 0.85);
              dusty = 0.45 * (1.0 - band);
              det2.r *= 1.0 - band * 0.7;
            }
            col *= 1.0 + pv * 1.1 + det2.r * 0.5;
            float side = 1.0 - abs(N0.y);
            col = mix(col, col * vec3(0.55, 0.5, 0.44), clamp(grime, 0.0, 1.0) * (0.25 + side * 0.4));
            wear = clamp(smoothstep(0.35, 0.7, chip) + vS.y * smoothstep(-0.12, 0.1, det.r + det2.r * 0.5), 0.0, 1.0);
            float rusty = smoothstep(-0.05, 0.15, det2.r);
            vec3 bare = mix(vec3(0.2, 0.19, 0.18), vec3(0.16, 0.075, 0.035), rusty * 0.8) * (1.0 + det.r * 1.5);
            col = mix(col, bare, wear * 0.85);
            kR = mix(clamp(oc.g + 0.08, 0.5, 0.95), mix(0.42, 0.9, rusty), wear);
            kM = wear * (1.0 - rusty) * 0.7;
            kO = oc.r;
            col *= mix(0.45, 1.0, oc.r);
            kN = kind < 0.5 ? 1.3 : 0.0;
          } else if (kind < 3.5) {
            // Bare steel and track links, part burnished and part rust.
            float v = det.r + det2.r * 0.8;
            float rust = smoothstep(-0.1, 0.25, -v + (kind > 2.5 ? 0.12 : -0.05));
            col = mix(col, vec3(0.13, 0.07, 0.04), rust * (kind > 2.5 ? 0.55 : 0.3)) * (1.0 + v * 2.0);
            kM = mix(0.75, 0.1, rust);
            kR = mix(0.45, 0.85, rust) + det.r * 0.5;
            kN = 0.0;
            if (kind > 2.5) dusty = 1.25;
          } else if (kind < 4.5) {
            col *= 1.0 + det.g * 1.6 + det2.r * 0.5; kR = 0.85; kN = 0.0;
          } else if (kind < 5.5) {
            col *= 1.0 + det.b * 1.3 + det2.b * 0.8 + det2.r * 0.4; kR = 1.0; kN = 0.0;
          } else if (kind < 6.5) {
            kR = 1.0; kN = 0.0; dusty = 0.0; kO = 0.2;
          } else {
            kM = 0.9; kR = 0.35; kN = 0.0; dusty = 0.4;
          }
          // Caked earth low down and a film of dust on top.
          float n3 = det2.r * 2.5 + det.r * 1.5;
          float low = 1.0 - smoothstep(0.0, 1.7, height + n3 * 0.9);
          float up = smoothstep(0.3, 1.0, N0.y);
          float dust = clamp((low * 0.62 + up * 0.26) * (0.75 + n3) * dusty, 0.0, 0.78);
          col = mix(col, vec3(0.36, 0.26, 0.16) * (1.0 + det.r * 0.8), dust);
          kR = mix(kR, 1.0, dust);
          kM *= 1.0 - dust;
          if (burnt > 0.5) {
            // Scorched plate, soot and fresh rust.
            float b1 = kn(vP * 1.3 + 3.0) * 0.65 + kn(vP * 4.1) * 0.35;
            vec3 ch = mix(vec3(0.025, 0.022, 0.02), vec3(0.1, 0.055, 0.032), smoothstep(0.4, 0.8, b1 + det2.r * 0.6)) * (1.0 + det.r * 1.5);
            col = kind > 3.5 && kind < 6.5 ? vec3(0.015) : mix(ch, col * 0.5, smoothstep(0.68, 0.8, 1.0 - b1) * 0.7) * mix(0.6, 1.0, kO);
            kR = 0.85; kM = 0.15;
          }
          kO *= vOcc;
          diffuseColor.rgb = col * mix(0.55, 1.0, vOcc);`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(kR, 0.2, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = kM;')
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 mapN = texture2D(normalMap, vMapUv).xyz * 2.0 - 1.0;
           mapN.xy *= kN;
           mapN.xy += det.rr * 0.35 * step(kN, 0.01) * step(0.5, dusty);
           normal = normalize(tbn * mapN);`
        )
        .replace(
          '#include <aomap_fragment>',
          `reflectedLight.indirectDiffuse *= kO;
           reflectedLight.indirectSpecular *= kO;`
        );
    };
    m.customProgramCacheKey = () => (scheme.run ? 'ww1-armor-run' : 'ww1-armor');
    return m;
  }

  const paint = (kind, color, o) => Object.assign({ kind: KIND[kind], c: new THREE.Color(color), camo: 0, wear: 0.3, scale: kind === 'plate' ? 3.2 : 2 }, o || {});

  // ---------- geometry helpers ----------

  /** Convex hull of 2D points, counter-clockwise. */
  function hull2(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => {
      const h = [];
      for (const q of list) {
        while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop();
        h.push(q);
      }
      h.pop();
      return h;
    };
    return half(p).concat(half(p.reverse()));
  }

  /** Outline wrapped around circles [z, y, r]. */
  function wrap(circles, grow) {
    const pts = [];
    for (const [z, y, r0] of circles) {
      const r = Math.max(0.01, r0 + (grow || 0));
      const n = r > 0.3 ? 20 : r > 0.1 ? 12 : 4;
      for (let i = 0; i < n; i++) pts.push([z + Math.cos((i / n) * 6.2832) * r, y + Math.sin((i / n) * 6.2832) * r]);
    }
    return hull2(pts);
  }

  /** Walk a closed outline in even steps: [{a, b, ang, len}]. */
  function walk(pts, step) {
    let total = 0;
    const seg = pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      total += l;
      return l;
    });
    const n = Math.max(1, Math.round(total / step));
    const len = total / n;
    const out = [];
    let i = 0;
    let acc = 0;
    for (let k = 0; k < n; k++) {
      const d = (k + 0.5) * len;
      while (acc + seg[i] < d && i < seg.length - 1) acc += seg[i++];
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const t = (d - acc) / (seg[i] || 1);
      out.push({ a: p[0] + (q[0] - p[0]) * t, b: p[1] + (q[1] - p[1]) * t, da: (q[0] - p[0]) / seg[i], db: (q[1] - p[1]) / seg[i], len, s: (k / n) * total });
    }
    out.total = total;
    return out;
  }

  /** Box with chamfered edges; edge vertices are tagged for wear. */
  function chamferBox(w, h, d, b) {
    const H = [w / 2, h / 2, d / 2];
    const pos = [];
    const nor = [];
    const wear = [];
    // Point on the face of axis `ax`, pulled in by b along the other axes.
    const P = (sx, sy, sz, ax) => {
      const s = [sx, sy, sz];
      return s.map((v, i) => v * (i === ax ? H[i] : H[i] - b));
    };
    const tri = (A, B, C, wv) => {
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (n[0] * (A[0] + B[0] + C[0]) + n[1] * (A[1] + B[1] + C[1]) + n[2] * (A[2] + B[2] + C[2]) < 0) {
        [B, C] = [C, B];
        n = n.map((x) => -x);
      }
      const l = Math.hypot(...n) || 1;
      for (const q of [A, B, C]) {
        pos.push(...q);
        nor.push(n[0] / l, n[1] / l, n[2] / l);
        wear.push(wv);
      }
    };
    const quad = (A, B, C, E, wv) => {
      tri(A, B, C, wv);
      tri(A, C, E, wv);
    };
    const S = [-1, 1];
    for (let ax = 0; ax < 3; ax++) {
      const i = (ax + 1) % 3;
      const j = (ax + 2) % 3;
      for (const s of S) {
        const c = (p, q, a) => {
          const v = [0, 0, 0];
          v[ax] = s;
          v[i] = p;
          v[j] = q;
          return P(v[0], v[1], v[2], a);
        };
        quad(c(-1, -1, ax), c(1, -1, ax), c(1, 1, ax), c(-1, 1, ax), 0);
        if (b > 0) {
          for (const t of S) {
            // Edge between this face and the face on axis i.
            quad(c(t, -1, ax), c(t, 1, ax), c(t, 1, i), c(t, -1, i), 1);
          }
        }
      }
    }
    if (b > 0) for (const x of S) for (const y of S) for (const z of S) tri(P(x, y, z, 0), P(x, y, z, 1), P(x, y, z, 2), 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.userData.wear = wear;
    return g;
  }

  class Kit {
    /** lift: height of this assembly's origin above the ground. */
    constructor(mat, lift, low) {
      this.mat = mat;
      this.lift = lift || 0;
      this.low = !!low; // distant version: fine detail is skipped
      this.list = [];
    }

    add(mat, geo, x, y, z, rx, ry, rz, sx, sy, sz) {
      const wear = geo.userData.wear || null;
      const g = geo.index ? geo.toNonIndexed() : geo;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x || 0, y || 0, z || 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
        new THREE.Vector3(sx || 1, sy || 1, sz || 1)
      );
      g.applyMatrix4(m);
      this.list.push({ g, mat, wear, run: this.run, tint: this.tint });
      return this;
    }
    addM(mat, geo, m) {
      const wear = geo.userData.wear || null;
      const g = geo.index ? geo.toNonIndexed() : geo;
      g.applyMatrix4(m);
      this.list.push({ g, mat, wear });
      return this;
    }
    seg(n) {
      return this.low ? Math.max(5, Math.round(n / 2.4)) : n;
    }
    box(mat, w, h, d, x, y, z, rx, ry, rz, bevel) {
      let b = Math.min(bevel != null ? bevel : 0.015, w / 4, h / 4, d / 4);
      if (this.low || Math.min(w, h, d) < 0.05) b = 0;
      return this.add(mat, chamferBox(w, h, d, b), x, y, z, rx, ry, rz);
    }
    /** Fine detail box, dropped at a distance. */
    bit(mat, w, h, d, x, y, z, rx, ry, rz) {
      if (!this.low) this.add(mat, chamferBox(w, h, d, 0), x, y, z, rx, ry, rz);
      return this;
    }
    cyl(mat, rt, rb, h, x, y, z, rx, ry, rz, seg) {
      return this.add(mat, new THREE.CylinderGeometry(rt, rb, h, this.seg(seg || 14)), x, y, z, rx, ry, rz);
    }
    /** Cylinder along z (r1 at the front). */
    tube(mat, r, len, x, y, z, seg, r2) {
      return this.add(mat, new THREE.CylinderGeometry(r2 != null ? r2 : r, r, len, this.seg(seg || 14)), x, y, z, HALF, 0, 0);
    }
    axle(mat, r, len, x, y, z, seg) {
      return this.add(mat, new THREE.CylinderGeometry(r, r, len, this.seg(seg || 14)), x, y, z, 0, 0, HALF);
    }
    ball(mat, r, x, y, z, sx, sy, sz) {
      return this.add(mat, new THREE.SphereGeometry(r, this.seg(14), this.seg(9)), x, y, z, 0, 0, 0, sx, sy, sz);
    }
    lathe(mat, pts, x, y, z, seg) {
      return this.add(mat, new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), this.seg(seg || 20)), x, y, z);
    }
    /** Cylinder from point a to point b. */
    rod(mat, r, a, b, seg, r2) {
      const A = new THREE.Vector3(...a);
      const B = new THREE.Vector3(...b);
      const dir = B.clone().sub(A);
      const g = new THREE.CylinderGeometry(r2 != null ? r2 : r, r, dir.length(), this.seg(seg || 8));
      const m = new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1));
      return this.addM(mat, g, m);
    }
    /** Side outline [[z, y]] extruded across x. */
    side(mat, pts, width, x, bevel) {
      return this.extrude(mat, pts, width, bevel, (g) => g.rotateY(-HALF), [x || 0, 0, 0], 0);
    }
    /** Top outline [[x, z]] extruded up from y; taper narrows the top. */
    top(mat, pts, height, y, bevel, taper) {
      return this.extrude(mat, pts.map((p) => [p[0], -p[1]]), height, bevel, (g) => {
        g.rotateX(-HALF);
        g.translate(0, height / 2, 0);
      }, [0, y, 0], 1, taper);
    }
    /** Front outline [[x, y]] extruded along z around zc. */
    front(mat, pts, depth, z, bevel) {
      return this.extrude(mat, pts, depth, bevel, () => {}, [0, 0, z || 0], 2);
    }
    extrude(mat, pts, depth, bevel, turn, at, axis, taper) {
      const b = this.low ? 0 : Math.min(bevel != null ? bevel : 0.02, depth / 4);
      const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
      const g = new THREE.ExtrudeGeometry(s, { depth: depth - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelOffset: -b, bevelThickness: b, bevelSegments: 1, curveSegments: 1 });
      g.translate(0, 0, -(depth - 2 * b) / 2);
      turn(g);
      const na = g.attributes.normal.array;
      const wear = [];
      for (let i = 0; i < na.length; i += 3) {
        const a = Math.abs(na[i + axis]);
        wear.push(a > 0.1 && a < 0.97 ? 1 : 0);
      }
      g.userData.wear = wear;
      if (taper) {
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const t = (p.getY(i) / depth);
          p.setX(i, p.getX(i) * (1 - taper * t));
          p.setZ(i, p.getZ(i) * (1 - taper * t * 0.6));
        }
        g.computeVertexNormals();
      }
      return this.add(mat, g, at[0], at[1], at[2]);
    }
    /**
     * A faceted solid from cross-sections along z. Each section is { z, pts: [[x, y], ...] }
     * with the same number of points, listed counter-clockwise when seen from +z.
     */
    loft(mat, secs, caps) {
      const pos = [];
      const n = secs[0].pts.length;
      const V = (i, k) => [secs[i].pts[k % n][0], secs[i].pts[k % n][1], secs[i].z];
      for (let i = 0; i < secs.length - 1; i++) {
        for (let k = 0; k < n; k++) {
          const A = V(i, k), B = V(i, k + 1), C = V(i + 1, k + 1), E = V(i + 1, k);
          if (secs[i + 1].z > secs[i].z) pos.push(...A, ...B, ...C, ...A, ...C, ...E);
          else pos.push(...A, ...C, ...B, ...A, ...E, ...C);
        }
      }
      if (caps !== false) {
        for (const i of [0, secs.length - 1]) {
          const other = secs[i ? i - 1 : 1].z;
          const facePlus = secs[i].z > other;
          for (let k = 1; k < n - 1; k++) {
            if (facePlus) pos.push(...V(i, 0), ...V(i, k), ...V(i, k + 1));
            else pos.push(...V(i, 0), ...V(i, k + 1), ...V(i, k));
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return this.add(mat, g);
    }
    /**
     * Hull with sloped sides. stations: [[z, bottom, top, halfWidthLow, halfWidthHigh]] front to back.
     */
    hull(mat, st) {
      return this.loft(mat, st.map(([z, y0, y1, w0, w1]) => ({ z, pts: [[w0, y0], [w1 != null ? w1 : w0, y1], [-(w1 != null ? w1 : w0), y1], [-w0, y0]] })));
    }
    /** Row of raised rivet heads between two points. */
    rivets(mat, a, b, gap, r) {
      if (this.low) return this;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const n = Math.max(1, Math.round(L / (gap || 0.11)));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const g = new THREE.OctahedronGeometry(r || 0.017, 0);
        this.add(mat, g, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
      }
      return this;
    }
    /** Merged copy of another kit's parts under a transform. */
    place(kit, x, y, z, ry, rx) {
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx || 0, ry || 0, 0, 'YXZ')).setPosition(x, y, z);
      for (const e of kit.list) this.list.push({ g: e.g.clone().applyMatrix4(m), mat: e.mat, wear: e.wear });
      return this;
    }

    build(name) {
      let n = 0;
      for (const e of this.list) n += e.g.attributes.position.count;
      const P = new Float32Array(n * 3);
      const N = new Float32Array(n * 3);
      const UV = new Float32Array(n * 2);
      const C = new Float32Array(n * 3);
      const S = new Float32Array(n * 4);
      let o = 0;
      let pi = 0;
      const R = this.list.some((e) => e.run) ? new Float32Array(n * 4) : null;
      for (const { g, mat, wear, run, tint } of this.list) {
        pi++;
        const r1 = Math.abs(Math.sin(pi * 12.9898 + this.lift) * 43758.5453) % 1;
        const r2 = Math.abs(Math.sin(pi * 78.233 + this.lift * 3) * 24634.6345) % 1;
        const pa = g.attributes.position.array;
        const na = g.attributes.normal.array;
        const cnt = g.attributes.position.count;
        P.set(pa, o * 3);
        N.set(na, o * 3);
        const sc = 1 / mat.scale;
        const tone = tint || (mat.kind === 7 || mat.kind === 6 ? 1 : 0.93 + r1 * 0.14);
        if (run) for (let i = 0; i < cnt; i++) R.set(run, (o + i) * 4);
        // Flat faces share one projection per triangle to avoid smearing.
        for (let t = 0; t < cnt; t += 3) {
          let ax = 0, ay = 0, az = 0;
          for (let k = 0; k < 3; k++) {
            ax += Math.abs(na[(t + k) * 3]);
            ay += Math.abs(na[(t + k) * 3 + 1]);
            az += Math.abs(na[(t + k) * 3 + 2]);
          }
          for (let k = 0; k < 3; k++) {
            const i = t + k;
            const x = pa[i * 3], y = pa[i * 3 + 1], z = pa[i * 3 + 2];
            let u, v;
            if (ax >= ay && ax >= az) (u = na[i * 3] < 0 ? z : -z), (v = y);
            else if (ay >= az) (u = na[i * 3 + 1] < 0 ? -z : z), (v = x);
            else (u = na[i * 3 + 2] < 0 ? -x : x), (v = y);
            const j = o + i;
            UV[j * 2] = u * sc + r1;
            UV[j * 2 + 1] = v * sc + r2;
            C[j * 3] = mat.c.r * tone;
            C[j * 3 + 1] = mat.c.g * tone;
            C[j * 3 + 2] = mat.c.b * tone;
            S[j * 4] = mat.kind;
            S[j * 4 + 1] = wear ? wear[i] : mat.wear;
            S[j * 4 + 2] = y + this.lift;
            S[j * 4 + 3] = mat.camo;
          }
        }
        o += cnt;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
      geo.setAttribute('surf', new THREE.BufferAttribute(S, 4));
      if (R) geo.setAttribute('run', new THREE.BufferAttribute(R, 4));
      geo.setAttribute('occ', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.mat);
      mesh.name = name || 'mesh';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }
  }

  /**
   * Bake ambient occlusion into the `occ` attribute of meshes placed in one model.
   * Surfaces are voxelised and each vertex probes a few directions.
   */
  function bakeOcclusion(root) {
    root.updateMatrixWorld(true);
    const meshes = [];
    root.traverse((o) => o.isMesh && o.geometry.attributes.occ && meshes.push(o));
    const box = new THREE.Box3().setFromObject(root).expandByScalar(0.5);
    const cell = 0.12;
    const nx = Math.ceil((box.max.x - box.min.x) / cell) + 1;
    const ny = Math.ceil((box.max.y - box.min.y) / cell) + 1;
    const nz = Math.ceil((box.max.z - box.min.z) / cell) + 1;
    const grid = new Uint8Array(nx * ny * nz);
    const at = (x, y, z) => {
      if (y < 0) return 1;
      const i = ((x - box.min.x) / cell) | 0, j = ((y - box.min.y) / cell) | 0, k = ((z - box.min.z) / cell) | 0;
      if (x < box.min.x || y < box.min.y || z < box.min.z || i >= nx || j >= ny || k >= nz) return 0;
      return grid[(k * ny + j) * nx + i];
    };
    const off = new THREE.Vector3();
    const worlds = meshes.map((m) => {
      m.getWorldPosition(off);
      const p = Float32Array.from(m.geometry.attributes.position.array);
      for (let i = 0; i < p.length; i += 3) (p[i] += off.x), (p[i + 1] += off.y), (p[i + 2] += off.z);
      return p;
    });
    for (const p of worlds) {
      for (let i = 0; i < p.length; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
        const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        const s = Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz)) / (cell * 0.8)));
        for (let a = 0; a <= s; a++) {
          for (let b = 0; b <= s - a; b++) {
            const x = p[i] + (ux * a + vx * b) / s, y = p[i + 1] + (uy * a + vy * b) / s, z = p[i + 2] + (uz * a + vz * b) / s;
            grid[(Math.floor((z - box.min.z) / cell) * ny + Math.floor((y - box.min.y) / cell)) * nx + Math.floor((x - box.min.x) / cell)] = 1;
          }
        }
      }
    }
    const dirs = [];
    for (let i = 0; i < 14; i++) {
      const y = 1 - (2 * (i + 0.5)) / 14;
      const r = Math.sqrt(1 - y * y);
      dirs.push([Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r]);
    }
    const steps = [0.2, 0.4, 0.7, 1.1];
    meshes.forEach((m, mi) => {
      const p = worlds[mi];
      const n = m.geometry.attributes.normal.array;
      const occ = m.geometry.attributes.occ.array;
      const cache = new Map();
      for (let i = 0; i < occ.length; i++) {
        const k = i * 3;
        const key = `${(p[k] * 8) | 0},${(p[k + 1] * 8) | 0},${(p[k + 2] * 8) | 0},${Math.round(n[k])}${Math.round(n[k + 1])}${Math.round(n[k + 2])}`;
        let v = cache.get(key);
        if (v === undefined) {
          const ox = p[k] + n[k] * 0.2, oy = p[k + 1] + n[k + 1] * 0.2, oz = p[k + 2] + n[k + 2] * 0.2;
          let tot = 0, hit = 0;
          for (const d of dirs) {
            const w = d[0] * n[k] + d[1] * n[k + 1] + d[2] * n[k + 2];
            if (w < 0.15) continue;
            tot += w;
            for (let s = 0; s < 4; s++) {
              if (at(ox + d[0] * steps[s], oy + d[1] * steps[s], oz + d[2] * steps[s])) {
                hit += w * (1 - s * 0.18);
                break;
              }
            }
          }
          v = 1 - 0.85 * (tot ? hit / tot : 0);
          cache.set(key, v);
        }
        occ[i] = v;
      }
    });
  }

  D.FPArmor = {
    init(three) {
      THREE = three;
    },
    material,
    paint,
    wrap,
    walk,
    loop,
    kit: (mat, lift, low) => new Kit(mat, lift, low),
    bakeOcclusion,
  };
})(typeof window !== 'undefined' ? window : globalThis);
