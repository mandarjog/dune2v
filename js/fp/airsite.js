/* global Dune2 */
/**
 * Buildings going up as seen from the ornithopter.
 *
 * A foundation is poured over its reinforcement, the frame of each storey goes up
 * ahead of its walls, floors are shuttered, reinforced and poured one after another,
 * and the roof closes in near the end. The structure itself is cut from the very
 * model and materials the finished building wears in flight (js/fp/airroofs.js,
 * js/fp/airworks.js), so that its rooftop plant is set in place piece by piece and
 * nothing changes when the work is done. Scaffolding follows the layout that
 * js/fp/site.js fits to each model.
 *
 * Frame, formwork, scaffolding and stores are one fixed mesh per model, moved along
 * by the vertex shader. Whoever borrows a building for another view gets the shared
 * model back. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null, K = null, C = null, kit = null;

  const BASE = 0.8, TAU = Math.PI * 2;
  const END = 0.93;      // the structure and its plant are complete
  const LIT = 0.95;      // lights come on
  const plans = new Map();
  const sites = new Set();
  const stats = { planned: 0, planMs: 0, planWorst: 0, opened: 0, openMs: 0, cuts: 0, cutMs: 0, cutWorst: 0, tris: 0 };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

  // ---------- surfaces ----------

  const CONC = 0, WOOD = 1, MAT = 2, STEEL = 3, BLOCK = 4, EARTH = 5, TARP = 6, BED = 7, PLY = 8, SHEET = 9, PLAIN = 10;
  const COL = {
    conc: [0.33, 0.31, 0.28], fresh: [0.27, 0.265, 0.255], floor: [0.24, 0.225, 0.2], wood: [0.36, 0.225, 0.115], ply: [0.42, 0.29, 0.16],
    pole: [0.2, 0.2, 0.19], bar: [0.13, 0.065, 0.035], primer: [0.2, 0.095, 0.065], iron: [0.16, 0.16, 0.16], galv: [0.36, 0.36, 0.35],
    block: [0.34, 0.32, 0.29], earth: [0.3, 0.23, 0.16], gravel: [0.27, 0.25, 0.22], tarp: [0.16, 0.2, 0.13], tarp2: [0.33, 0.27, 0.18],
    ochre: [0.36, 0.25, 0.1], sheet: [0.3, 0.31, 0.31],
  };

  const VPARS = `
    attribute vec4 aA; attribute vec4 aT; attribute vec4 aO;
    uniform float uP; uniform vec4 uEye;
    vec3 sPos; float sThin;
    void sMove(){
      float on = clamp((uP - aT.x) / abs(aT.y), 0.0, 1.0);
      if (aT.y > 0.0) on = on * on * (3.0 - 2.0 * on);
      float f = on * (1.0 - smoothstep(aT.z, aT.z + aT.w, uP));
      sPos = mix(aA.xyz, position, f);
      sThin = 0.0;
      if (aO.w > 0.0) {
        // Fine members keep about a pixel and a half of width as they recede.
        float d = distance((modelMatrix * vec4(position, 1.0)).xyz, uEye.xyz);
        float k = clamp(d * uEye.w / aO.w, 1.0, 2.8);
        sPos += aO.xyz * (k - 1.0) * min(1.0, f * 4.0);
        sThin = 1.0 - 1.0 / k;
      }
      if (f < 0.002) sPos = vec3(0.0, -50.0, 0.0);
    }`;

  const FPARS = `
    uniform sampler2D tCast; uniform sampler2D tWear; uniform sampler2D tGrain;
    varying vec3 vS; varying vec3 vSN; varying vec3 vSK;
    float sR = 0.85; float sM = 0.0; vec3 sTilt = vec3(0.0);
    float sh1(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float sn(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(sh1(i), sh1(i + vec2(1,0)), f.x), mix(sh1(i + vec2(0,1)), sh1(i + vec2(1,1)), f.x), f.y); }
    // Share of a pixel covered by lines of width w (in periods) every period, filtered.
    float sGrid(float x, float w, float px){
      float a = x - px * 0.5, b = x + px * 0.5;
      vec2 i = floor(vec2(a, b) + w * 0.5) * w + min(fract(vec2(a, b) + w * 0.5), w);
      return clamp((i.y - i.x) / max(px, 1e-4), 0.0, 1.0);
    }
    float sMesh(vec2 q, float pitch, float w, vec2 px){ float a = sGrid(q.x / pitch, w, px.x / pitch), b = sGrid(q.y / pitch, w, px.y / pitch); return a + b - a * b; }`;

  const FBODY = `
    {
      vec2 q = vUv2; vec2 px = max(fwidth(q), vec2(0.002)); float pm = max(px.x, px.y);
      int kind = int(vSK.x + 0.5);
      vec3 N = normalize(vSN);
      vec2 w2 = abs(N.y) > 0.6 ? vS.xz : vec2(vS.x + vS.z, vS.y);
      vec3 base = diffuseColor.rgb, col = base;
      float big = sn(w2 * 0.35 + 3.1) * 0.6 + sn(w2 * 1.1 + 7.7) * 0.4;
      vec3 g = texture2D(tCast, w2 * 0.22).rgb - 0.5;
      vec3 gr = texture2D(tGrain, w2 * 0.6).rgb - 0.5;
      vec3 wr = texture2D(tWear, w2 * 0.11 + 0.3).rgb;
      vec3 rust = vec3(0.16, 0.075, 0.04) * (0.8 + gr.b);
      if (kind == 0) {
        col *= 0.82 + big * 0.36 + g.b * 1.1 + gr.b * 0.5;
        // Marks of the formwork and stains of use.
        col *= 1.0 - sMesh(q, 2.4, 0.012, px) * 0.35;
        col *= 1.0 - smoothstep(0.55, 0.8, wr.b) * 0.25;
        sR = 0.9; sTilt = vec3(g.r, 0.0, g.g) * 0.7;
      } else if (kind == 1) {
        float bw = 0.28, row = floor(q.y / bw), len = 2.6, off = sh1(vec2(row, 3.0)) * len;
        vec2 c = vec2(floor((q.x + off) / len), row);
        float t = sh1(c);
        float grain = texture2D(tGrain, vec2(q.x * 0.08, q.y * 1.6) + t).b - 0.5;
        float far = 1.0 - smoothstep(0.08, 0.3, pm);
        col *= mix(1.0, 0.78 + t * 0.44, 0.4 + 0.6 * far) * (1.0 + grain * 0.7) * (0.88 + big * 0.24);
        col *= 1.0 - max(sGrid(q.y / bw, 0.1, px.y / bw), sGrid((q.x + off) / len, 0.012, px.x / len)) * 0.6;
        sR = 0.85;
      } else if (kind == 2 || kind == 7 || kind == 8) {
        if (kind == 7) {
          col *= 0.75 + big * 0.5 + gr.b * 1.2 + g.b;
        } else {
          // Plywood sheets of the shuttering.
          vec2 s = vec2(2.4, 1.2); vec2 r = q / s; r.x += mod(floor(r.y), 2.0) * 0.5;
          float t = sh1(floor(r));
          float grain = texture2D(tGrain, vec2(q.x * 0.1, q.y * 0.9) + t).b - 0.5;
          col *= (0.85 + t * 0.3) * (1.0 + grain * 0.5) * (0.9 + big * 0.2);
          col *= 1.0 - max(sGrid(r.x, 0.015, px.x / s.x), sGrid(r.y, 0.03, px.y / s.y)) * 0.5;
          col *= 1.0 - smoothstep(0.55, 0.85, wr.g) * 0.2;
        }
        if (kind != 8) {
          // Reinforcement tied in a mat, with heavier bars along the beams.
          float m = sMesh(q, 0.6, 0.1, px);
          float m2 = sMesh(q + 0.11, 0.6, 0.16, px);
          float heavy = sMesh(q + 1.0, 4.0, 0.07, px);
          col *= 1.0 - m2 * 0.3;
          col = mix(col, rust, clamp(m * 1.1, 0.0, 1.0));
          col = mix(col, rust * 0.8, heavy * 0.8);
        }
        sR = 0.8;
      } else if (kind == 3) {
        col *= 0.85 + big * 0.3 + gr.b * 0.4;
        float rr = smoothstep(0.6, 0.9, wr.g + (big - 0.5) * 0.4);
        col = mix(col, rust, rr * 0.5);
        sR = 0.55; sM = 0.25;
      } else if (kind == 4) {
        vec2 s = vec2(0.8, 0.4); vec2 r = q / s; r.x += mod(floor(r.y), 2.0) * 0.5;
        float t = sh1(floor(r)), far = 1.0 - smoothstep(0.1, 0.35, pm);
        col *= mix(1.0, 0.88 + t * 0.24, far) * (0.9 + big * 0.2 + gr.b * 0.6);
        col *= 1.0 - max(sGrid(r.x, 0.06, px.x / s.x), sGrid(r.y, 0.12, px.y / s.y)) * 0.45;
        sR = 0.95;
      } else if (kind == 5) {
        col *= 0.7 + big * 0.6 + gr.b * 1.6 + g.b * 1.2;
        sR = 1.0; sTilt = vec3(gr.r, 0.0, gr.g) * 1.2;
      } else if (kind == 6) {
        float fold = sn(q * vec2(2.5, 1.2)) + sn(q * 6.0) * 0.3;
        col *= 0.75 + fold * 0.4;
        col *= 1.0 - sGrid(q.x / 1.1, 0.06, px.x / 1.1) * 0.5;
        sR = 0.7; sTilt = vec3(fold - 0.65, 0.0, sn(q * 3.0 + 9.0) - 0.5) * 0.6;
      } else if (kind == 9) {
        float c = sin(q.x * 25.0) * (1.0 - smoothstep(0.04, 0.12, px.x));
        col *= (0.9 + big * 0.2) * (1.0 + c * 0.12);
        col *= 1.0 - sGrid(q.x / 1.0, 0.04, px.x) * 0.4;
        sR = 0.5; sM = 0.3;
      } else {
        col *= 0.9 + big * 0.2 + gr.b * 0.3;
      }
      // A film of dust on what faces the sky.
      float up = smoothstep(0.5, 0.9, N.y);
      col = mix(col, vec3(0.42, 0.31, 0.2), up * (0.06 + 0.14 * smoothstep(0.45, 0.8, big)));
      col = mix(col, vec3(0.3, 0.25, 0.2), vSK.y * 0.35);
      diffuseColor.rgb = max(col, 0.0);
    }`;

  function makeKit() {
    if (kit) return kit;
    const X = (D.FPAssets && D.FPAssets.tex) || {};
    const tex = (s, k) => (X[s] && X[s][k]) || null;
    const blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;
    const U = {
      uEye: { value: new THREE.Vector4(0, 0, 0, 0.0011) },
      tCast: { value: tex('bldgcast', 'nor') || tex('ww1detail', 'nor') || blank },
      tWear: { value: tex('bldgwear', 'arm') || blank },
      tGrain: { value: tex('bldgwear', 'nor') || tex('ww1detail', 'nor') || blank },
    };
    const pair = () => {
      const uP = { value: 0 };
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, U, { uP });
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>' + VPARS + 'varying vec3 vS; varying vec3 vSN; varying vec3 vSK; varying vec2 vUv2;')
          .replace('#include <begin_vertex>', 'sMove(); vec3 transformed = sPos; vS = position; vSN = objectNormal; vSK = vec3(aA.w, sThin, 0.0); vUv2 = uv;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>' + FPARS + 'varying vec2 vUv2;')
          .replace('#include <color_fragment>', '#include <color_fragment>' + FBODY)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sR;')
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sM;')
          .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * sTilt);')
          .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * 0.06; reflectedLight.directSpecular *= 0.6;');
      };
      m.customProgramCacheKey = () => 'air-site';
      m.name = 'air-site';
      const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      d.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uP, uEye: U.uEye });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + VPARS).replace('#include <begin_vertex>', 'sMove(); vec3 transformed = sPos;');
      };
      d.customProgramCacheKey = () => 'air-site-depth';
      return { m, d, uP };
    };
    const g = new THREE.BufferGeometry();
    for (const [k, n] of ATTR) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), n));
    const P0 = pair();
    const probe = new THREE.Group(); probe.name = 'air-sites';
    const pm = new THREE.Mesh(g, P0.m); pm.customDepthMaterial = P0.d;
    pm.castShadow = pm.receiveShadow = true; pm.frustumCulled = false;
    probe.add(pm);
    return (kit = { U, pair, probe, seen: new Set() });
  }

  // ---------- laying out the works ----------

  const ATTR = [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['aA', 4], ['aT', 4], ['aO', 4]];

  function Works() {
    this.A = ATTR.map(() => []);
    [this.p, this.n, this.c, this.uv, this.a, this.t, this.o] = this.A;
    this.count = 0; this.T = [-1, 0.01, 2, 0.01]; this.kind = CONC; this.col = COL.conc; this.from = null; this.seed = 0;
  }
  /** Timing of what follows: grows in over [on, on+span], out over [off, off+span2]. */
  Works.prototype.when = function (on, span, off, span2, linear) {
    span = Math.max(span, 0.002);
    this.T = [on, linear ? -span : span, off == null ? 2 : off, Math.max(span2 || 0.03, 0.002)];
    return this;
  };
  Works.prototype.use = function (kind, col, vary) {
    this.kind = kind; this.seed++;
    this.col = vary === 0 ? col : mul(col, 1 + (hash(this.seed * 1.37) - 0.5) * (vary == null ? 0.16 : vary));
    return this;
  };
  Works.prototype.v = function (q, n, u, w, k, from, out, half) {
    this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]);
    this.c.push(this.col[0] * k, this.col[1] * k, this.col[2] * k); this.uv.push(u, w);
    const f = from || q; this.a.push(f[0], f[1], f[2], this.kind);
    this.t.push(this.T[0], this.T[1], this.T[2], this.T[3]);
    if (out) this.o.push(out[0], out[1], out[2], half); else this.o.push(0, 0, 0, 0);
    this.count++;
  };
  /** A face of four corners; `hint` says which way is out. V: [{q, uv, k, f, o}] */
  Works.prototype.face = function (V, hint, half) {
    const a = V[0].q, b = V[1].q, c = V[2].q;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(n[0], n[1], n[2]); if (l < 1e-9) return;
    n = [n[0] / l, n[1] / l, n[2] / l];
    let I = V.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    if (hint && n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) { n = [-n[0], -n[1], -n[2]]; I = V.length === 4 ? [0, 2, 1, 0, 3, 2] : [0, 2, 1]; }
    for (const i of I) { const e = V[i]; this.v(e.q, n, e.uv[0], e.uv[1], e.k == null ? 1 : e.k, e.f, e.o, half); }
  };
  /**
   * A member from a to b, half width r across and half depth h. It grows out from a.
   * o.up: grows upward from its underside instead. o.lo: shade at a.
   */
  Works.prototype.beam = function (a, b, r, h, o) {
    o = o || {};
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.hypot(dx, dy, dz); if (L < 1e-3) return;
    dx /= L; dy /= L; dz /= L;
    let sx = -dz, sz = dx; const sl = Math.hypot(sx, sz);
    if (sl < 1e-3) (sx = 1), (sz = 0); else (sx /= sl), (sz /= sl);
    let ux = dy * sz, uy = dz * sx - dx * sz, uz = -dy * sx;
    if (uy < 0) (ux = -ux), (uy = -uy), (uz = -uz);
    const half = Math.min(r, h), thin = half < 0.16 && !o.stout;
    const lo = o.lo == null ? 1 : o.lo, hi = o.hi == null ? 1 : o.hi;
    const off = (i, j) => [sx * r * i + ux * h * j, uy * h * j, sz * r * i + uz * h * j];
    const at = (e, i, j) => { const f = off(i, j); return [e[0] + f[0], e[1] + f[1], e[2] + f[2]]; };
    const V = (end, i, j, u, w, k) => {
      const e = end ? b : a, q = at(e, i, j);
      const f = o.up ? at(e, i, -1) : o.from ? o.from(q) : at(a, i, j);
      return { q, uv: [u, w], k: k * (end ? hi : lo), f, o: thin ? off(i, j) : null };
    };
    const S = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const so = (this.seed * 0.37) % 3;
    for (let s = 0; s < 4; s++) {
      const [i0, j0] = S[s], [i1, j1] = S[(s + 1) % 4], m = off((i0 + i1) / 2, (j0 + j1) / 2);
      if (m[1] < -0.5 * h && !o.under) continue;
      const wd = s % 2 ? h * 2 : r * 2, k = s === 0 ? 1 : 0.92;
      this.face([V(0, i0, j0, so, so, k), V(0, i1, j1, so, so + wd, k), V(1, i1, j1, so + L, so + wd, k), V(1, i0, j0, so + L, so, k)], m, half);
    }
    if (r > 0.09 || o.caps) {
      this.face(S.map(([i, j]) => V(1, i, j, i * r, j * h, 0.95)), [dx, dy, dz], half);
      if (Math.abs(dy) < 0.7) this.face(S.map(([i, j]) => V(0, i, j, i * r, j * h, 0.95)), [-dx, -dy, -dz], half);
    }
  };
  /** An upright box on y, growing up out of its foot. */
  Works.prototype.box = function (x, y, z, w, h, d, o) {
    o = o || {};
    const lo = o.lo == null ? 0.8 : o.lo, hi = o.hi == null ? 1 : o.hi;
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, y1 = y + h;
    const C4 = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const F = o.from || ((q) => [q[0], y, q[2]]);
    const V = (q, u, w2, k) => ({ q, uv: [u, w2], k, f: F(q) });
    const alongX = w >= d;
    this.face(C4.map(([a, b]) => V([a, y1, b], alongX ? a : b, alongX ? b : a, hi)), [0, 1, 0]);
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = C4[i], [a1, b1] = C4[(i + 1) % 4], L = Math.hypot(a1 - a0, b1 - b0);
      this.face([V([a0, y, b0], 0, 0, lo), V([a1, y, b1], L, 0, lo), V([a1, y1, b1], L, h, hi * 0.95), V([a0, y1, b0], 0, h, hi * 0.95)], [(a0 + a1) / 2 - x, 0, (b0 + b1) / 2 - z]);
    }
  };
  /** A level slab over a rectangle, laid from its low side along `axis` (0 x, 2 z). */
  Works.prototype.slab = function (x0, x1, z0, z1, y, th, axis, o) {
    o = o || {};
    const F = (q) => (axis === 0 ? [x0, q[1], q[2]] : [q[0], q[1], z0]);
    const V = (x, yy, z, k, u, w) => { const q = [x, yy, z]; return { q, uv: u == null ? [x, z] : [u, w], k, f: F(q) }; };
    const k = o.k || 1;
    this.face([V(x0, y, z0, k), V(x1, y, z0, k), V(x1, y, z1, k), V(x0, y, z1, k)], [0, 1, 0]);
    if (!th) return;
    const b = y - th, e = 0.8;
    this.face([V(x0, b, z0, e, x0, 0), V(x1, b, z0, e, x1, 0), V(x1, y, z0, e, x1, th), V(x0, y, z0, e, x0, th)], [0, 0, -1]);
    this.face([V(x0, b, z1, e, x0, 0), V(x1, b, z1, e, x1, 0), V(x1, y, z1, e, x1, th), V(x0, y, z1, e, x0, th)], [0, 0, 1]);
    this.face([V(x0, b, z0, e, z0, 0), V(x0, b, z1, e, z1, 0), V(x0, y, z1, e, z1, th), V(x0, y, z0, e, z0, th)], [-1, 0, 0]);
    this.face([V(x1, b, z0, e, z0, 0), V(x1, b, z1, e, z1, 0), V(x1, y, z1, e, z1, th), V(x1, y, z0, e, z0, th)], [1, 0, 0]);
  };
  /** A floor over a rectangle, shaded toward its edges. */
  Works.prototype.floor = function (x0, x1, z0, z1, y, edge, mid, from) {
    const m = Math.min(2.2, (x1 - x0) / 4, (z1 - z0) / 4);
    const O = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], I = [[x0 + m, z0 + m], [x1 - m, z0 + m], [x1 - m, z1 - m], [x0 + m, z1 - m]];
    const V = ([x, z], k) => { const q = [x, y, z]; return { q, uv: [x, z], k, f: from ? from(q) : q }; };
    this.face(I.map((p) => V(p, mid)), [0, 1, 0]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.face([V(O[i], edge), V(O[j], edge), V(I[j], mid), V(I[i], mid)], [0, 1, 0]); }
  };
  /** A disc or polygon floor about (x, z), growing out from the middle or laid along x. */
  Works.prototype.disc = function (x, y, z, r, seg, edge, mid, sweep, rot) {
    const P = (i, s) => { const a = (i / seg) * TAU + (rot || 0); return [x + Math.cos(a) * r * s, y, z + Math.sin(a) * r * s]; };
    const V = (q, k) => ({ q, uv: [q[0], q[2]], k, f: sweep ? [x - r, y, q[2]] : [x, y, z] });
    for (let i = 0; i < seg; i++) {
      this.face([V([x, y, z], mid), V(P(i, 0.7), mid), V(P(i + 1, 0.7), mid)], [0, 1, 0]);
      this.face([V(P(i, 0.7), mid), V(P(i, 1), edge), V(P(i + 1, 1), edge), V(P(i + 1, 0.7), mid)], [0, 1, 0]);
    }
  };
  /** The inside of a round or many-sided wall, and its rim. */
  Works.prototype.drum = function (x, z, y0, y1, r0, r1, th, seg, lo, rot) {
    const P = (i, r, y) => { const a = (i / seg) * TAU + (rot || 0); return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; };
    const arc = (TAU * r0) / seg, h = y1 - y0;
    for (let i = 0; i < seg; i++) {
      const a = ((i + 0.5) / seg) * TAU + (rot || 0), inward = [-Math.cos(a), 0, -Math.sin(a)];
      const b0 = P(i, r0 - th, y0), b1 = P(i + 1, r0 - th, y0);
      const V = (q, u, w, k, f) => ({ q, uv: [u, w], k, f });
      this.face([V(b0, i * arc, 0, lo, b0), V(b1, (i + 1) * arc, 0, lo, b1), V(P(i + 1, r1 - th, y1), (i + 1) * arc, h, 1, b1), V(P(i, r1 - th, y1), i * arc, h, 1, b0)], inward);
      this.face([V(P(i, r1 - th, y1), i * arc, 0, 1.05, b0), V(P(i + 1, r1 - th, y1), (i + 1) * arc, 0, 1.05, b1), V(P(i + 1, r1, y1), (i + 1) * arc, th, 1.05, P(i + 1, r0, y0)), V(P(i, r1, y1), i * arc, th, 1.05, P(i, r0, y0))], [0, 1, 0]);
    }
  };
  /** The inside of a rectangular wall, with its rim. */
  Works.prototype.lining = function (x0, x1, z0, z1, y0, y1, th, lo) {
    const O = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], I = [[x0 + th, z0 + th], [x1 - th, z0 + th], [x1 - th, z1 - th], [x0 + th, z1 - th]];
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, h = y1 - y0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, a = I[i], b = I[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const A = [a[0], y0, a[1]], B = [b[0], y0, b[1]];
      this.face([{ q: A, uv: [0, 0], k: lo, f: A }, { q: B, uv: [L, 0], k: lo, f: B }, { q: [b[0], y1, b[1]], uv: [L, h], k: 1, f: B }, { q: [a[0], y1, a[1]], uv: [0, h], k: 1, f: A }], [cx - (a[0] + b[0]) / 2, 0, cz - (a[1] + b[1]) / 2]);
      const R = (p, f) => ({ q: [p[0], y1, p[1]], uv: [p[0], p[1]], k: 1.1, f: [f[0], y0, f[1]] });
      this.face([R(a, a), R(b, b), R(O[j], O[j]), R(O[i], O[i])], [0, 1, 0]);
    }
  };
  /** A heap of sand or gravel. */
  Works.prototype.heap = function (x, y, z, r, h) {
    const seg = 9, R = [1, 0.62, 0.25], H = [0, 0.55, 0.92];
    const P = (i, k) => { const a = ((i % seg) / seg) * TAU, j = 0.85 + hash((i % seg) + x) * 0.3; return [x + Math.cos(a) * r * R[k] * j, y + h * H[k], z + Math.sin(a) * r * R[k] * j]; };
    const V = (q, k) => ({ q, uv: [q[0], q[2]], k, f: [x, y, z] });
    for (let i = 0; i < seg; i++) {
      const a = ((i + 0.5) / seg) * TAU, out = [Math.cos(a), 1, Math.sin(a)];
      for (let k = 0; k < 2; k++) this.face([V(P(i, k), 0.8 + k * 0.15), V(P(i + 1, k), 0.8 + k * 0.15), V(P(i + 1, k + 1), 0.95 + k * 0.15), V(P(i, k + 1), 0.95 + k * 0.15)], out);
      this.face([V(P(i, 2), 1.1), V(P(i + 1, 2), 1.1), V([x, y + h, z], 1.1)], [0, 1, 0]);
    }
  };
  Works.prototype.done = function (radius) {
    const g = new THREE.BufferGeometry();
    ATTR.forEach(([k, n], i) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(this.A[i]), n)));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), radius);
    return g;
  };

  /** Stacked material on (x, y, z), there from `on` and used up by `off`. */
  function store(W, kind, x, y, z, turned, on, off, s) {
    s = s || 1;
    const span = 0.025, life = Math.max(0.05, off - on);
    const gone = (f) => on + life * (0.45 + 0.55 * f) - span;
    const at = (u, h, v) => (turned ? [x + v * s, y + h * s, z + u * s] : [x + u * s, y + h * s, z + v * s]);
    const box = (u, h, v, w, hh, d) => { const p = at(u, h, v); W.box(p[0], p[1], p[2], (turned ? d : w) * s, hh * s, (turned ? w : d) * s); };
    const bar = (u0, u1, h, v, r, hh) => W.beam(at(u0, h, v), at(u1, h, v), r * s, hh * s, { stout: true, caps: true });
    switch (kind % 6) {
      case 0: // sawn timber on bearers
        for (let l = 0; l < 4; l++) {
          W.when(on, span, gone(1 - l / 3));
          for (const v of [-0.33, 0.33]) { W.use(WOOD, COL.wood, 0.3); bar(-1.6 + hash(l + v) * 0.2, 1.6 - hash(l * 3 + v) * 0.2, 0.16 + l * 0.27, v, 0.31, 0.12); }
        }
        break;
      case 1: // pallets of blocks
        for (let i = 0; i < 2; i++) for (let l = 0; l < 2; l++) {
          W.when(on, span, gone(1 - (l * 2 + i) / 3));
          if (!l) { W.use(WOOD, COL.wood); box(i * 1.5 - 0.75, 0, 0, 1.35, 0.14, 1.35); }
          W.use(BLOCK, COL.block); box(i * 1.5 - 0.75, 0.14 + l * 0.45, 0, 1.25, 0.44, 1.25);
        }
        break;
      case 2: // bundles of reinforcement
        for (let i = 0; i < 4; i++) {
          W.when(on, span, gone(1 - i / 3)); W.use(STEEL, COL.bar, 0.4);
          const l = i === 3 ? 1 : 0; bar(-2, 2, 0.14 + l * 0.24, l ? 0 : (i - 1) * 0.42, 0.18, 0.12);
        }
        break;
      case 3: // steel sections in primer
        for (let i = 0; i < 5; i++) {
          const l = i > 2 ? 1 : 0;
          W.when(on, span, gone(1 - i / 4)); W.use(STEEL, COL.primer, 0.25);
          bar(-1.9, 1.9, 0.17 + l * 0.32, l ? (i - 3.5) * 0.5 : (i - 1) * 0.5, 0.2, 0.15);
        }
        break;
      case 4: // sheeted stores
        W.when(on, span, gone(1)); W.use(TARP, hash(x + z) < 0.5 ? COL.tarp : COL.tarp2); box(-0.5, 0, 0, 2.2, 1.0, 1.5);
        W.when(on, span, gone(0.4)); W.use(WOOD, mul(COL.ply, 0.85)); box(1.3, 0, 0.1, 1.0, 0.9, 1.0);
        break;
      default: // a heap of aggregate
        W.when(on, span, gone(0.6), life * 0.3); W.use(EARTH, hash(x * 3 + z) < 0.5 ? COL.gravel : [0.42, 0.33, 0.22]); W.heap(x, y, z, 1.5 * s, 1.0 * s);
    }
  }

  // ---------- reading the model ----------

  /** The parts of a mesh; meshes without tags are split where triangles part company. */
  function partsOf(geo, mat) {
    const A = geo.attributes;
    if (A.bPart || A.aux) return K.partsOf(geo, mat, 0);
    const p = A.position.array, n = A.position.count, out = [];
    let cur = null;
    for (let i = 0; i < n; i += 3) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let k = i * 3; k < i * 3 + 9; k += 3) { x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]); y0 = Math.min(y0, p[k + 1]); y1 = Math.max(y1, p[k + 1]); z0 = Math.min(z0, p[k + 2]); z1 = Math.max(z1, p[k + 2]); }
      const e = 0.02;
      if (cur && x0 <= cur.x1 + e && x1 >= cur.x0 - e && y0 <= cur.y1 + e && y1 >= cur.y0 - e && z0 <= cur.z1 + e && z1 >= cur.z0 - e) {
        cur.e = i + 3; cur.x0 = Math.min(cur.x0, x0); cur.x1 = Math.max(cur.x1, x1); cur.y0 = Math.min(cur.y0, y0); cur.y1 = Math.max(cur.y1, y1); cur.z0 = Math.min(cur.z0, z0); cur.z1 = Math.max(cur.z1, z1);
      } else out.push((cur = { s: i, e: i + 3, x0, x1, y0, y1, z0, z1, kind: 3, p, c: [A.color.array[i * 3], A.color.array[i * 3 + 1], A.color.array[i * 3 + 2]] }));
    }
    for (const q of out) { q.cx = (q.x0 + q.x1) / 2; q.cz = (q.z0 + q.z1) / 2; q.w = q.x1 - q.x0; q.d = q.z1 - q.z0; q.h = q.y1 - q.y0; }
    return out;
  }

  /** A piecewise mapping from a coordinate to the time it is reached. */
  function ramp(knots) {
    const f = (v) => {
      if (v <= knots[0][0]) return knots[0][1];
      for (let i = 1; i < knots.length; i++) if (v <= knots[i][0]) { const a = knots[i - 1], b = knots[i]; return a[1] + ((b[1] - a[1]) * (v - a[0])) / (b[0] - a[0] || 1); }
      return knots[knots.length - 1][1];
    };
    f.knots = knots;
    f.inv = (t) => {
      for (let i = 1; i < knots.length; i++) if (t <= knots[i][1]) { const a = knots[i - 1], b = knots[i]; return a[0] + ((b[0] - a[0]) * clamp((t - a[1]) / (b[1] - a[1] || 1), 0, 1)); }
      return knots[knots.length - 1][0];
    };
    return f;
  }
  const ALWAYS = { always: true };
  const rise = (f) => ({ axis: 1, f });
  const sweep = (axis, a, b, t0, t1) => ({ axis, f: ramp([[a, t0], [b, t1]]) });
  const grow = (x, y, z, t0, span, flat) => ({ grow: true, x, y, z, t0, t1: t0 + span, flat: !!flat });

  // ---------- the plan of a site ----------

  function planOf(b, obj) {
    const body = obj.children.find((c) => c.name === 'body');
    if (!body || !body.children.length) return null;
    const R = D.AirRoofs;
    let V = b.type !== 'concrete' && R && R.ahead && !R.off ? R.ahead(THREE, b, obj) : null;
    if (V && D.AirMachinery) V = D.AirMachinery.site(b, obj, V);
    const key = V || body.children[0].geometry;
    if (plans.has(key)) return plans.get(key);
    const t0 = performance.now();
    let S = null;
    try { S = make(b.type, obj, body, V); } catch (e) { console.warn('air site skipped', e); }
    if (S && V && V.parked) S.parked = true;
    plans.set(key, S);
    const ms = performance.now() - t0;
    stats.planned++; stats.planMs += ms; stats.planWorst = Math.max(stats.planWorst, ms);
    if (S) stats.tris += S.works.attributes.position.count / 3;
    return S;
  }

  function make(type, obj, body, V) {
    const P = K.planOf(THREE, obj, type);
    if (!P) return null;
    const L = (D.FPModels.layout && D.FPModels.layout(obj)) || null;
    const swap = new Map();
    if (V) {
      body.children.forEach((o, i) => { if (V.swap[i]) swap.set(o, V.swap[i]); });
      for (const G of V.gear) { let o = obj; for (const i of G.path) o = o && o.children[i]; if (o) swap.set(o, G.g); }
    }
    const meshes = [], gear = [];
    const pathOf = (o) => { const p = []; for (; o !== obj; o = o.parent) p.unshift(o.parent.children.indexOf(o)); return p; };
    const entry = (o) => {
      if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.isMeshBasicMaterial) return null;
      const g = swap.get(o) || o.geometry;
      if (g.index || !g.attributes.color || !g.attributes.normal) return null;
      const m = { path: pathOf(o), g, mat: o.material, parts: partsOf(g, o.material) };
      meshes.push(m);
      return m;
    };
    for (const o of body.children) entry(o);
    const fixed = meshes.slice();
    for (const c of obj.children) {
      if (c.name !== 'mover' && c.name !== 'turret') continue;
      const G = { c, list: [], x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 };
      c.traverse((o) => {
        const m = entry(o); if (!m) return;
        // Into the frame of the pivot.
        const M = new THREE.Matrix4();
        for (let q = o; q !== c; q = q.parent) { q.updateMatrix(); M.premultiply(q.matrix); }
        m.M = M; m.G = G; G.list.push(m);
        const p = m.g.attributes.position.array, e = M.elements;
        for (let i = 0; i < p.length; i += 3) {
          const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2] + e[12], y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2] + e[13], z = e[2] * p[i] + e[6] * p[i + 1] + e[10] * p[i + 2] + e[14];
          G.x0 = Math.min(G.x0, x); G.x1 = Math.max(G.x1, x); G.y0 = Math.min(G.y0, y); G.y1 = Math.max(G.y1, y); G.z0 = Math.min(G.z0, z); G.z1 = Math.max(G.z1, z);
        }
      });
      if (G.list.length) gear.push(G);
    }
    const all = [];
    for (const m of fixed) for (const q of m.parts) all.push(q);
    const W = new Works();
    const S = { type, P, L, W, all, gear, hx: P.hx, hz: P.hz, zones: [], taken: [], top: BASE + 1, clock: null, gearAt: [0.8, 0.1], strike: [0.8, 0.975] };
    for (const q of all) S.top = Math.max(S.top, q.y1);

    let rule;
    if (P.flat) rule = paving(S);
    else if (type === 'wall') rule = rampart(S);
    else if (type === 'gunTurret' || type === 'longRangeTower') rule = emplacement(S);
    else if (type === 'repairYard') rule = gantry(S);
    else if (L && L.huts && L.huts.length) rule = huts(S);
    else if (L && ((L.blocks && L.blocks.length) || (L.silos && L.silos.length))) rule = works(S);
    else rule = plain(S);

    if (!P.flat) { scaffold(S); yardStores(S); }

    // Machinery and turret heads go in whole.
    gear.forEach((G, i) => {
      const [t0, span] = S.gearAt, at = t0 + (i % 3) * 0.015, h = G.y1 - G.y0;
      const r = G.c.name === 'turret' || h > 2.5 ? { axis: 1, f: ramp([[G.y0, at], [G.y1 + 0.01, at + span]]), local: true } : grow(0, G.y0, 0, at, span);
      if (G.c.name === 'mover' && G.x1 - G.x0 > 8) { r.axis = 0; r.f = ramp([[G.x0, at], [G.x1 + 0.01, at + span]]); r.grow = false; }
      for (const m of G.list) schedule(m, () => r, m.M);
    });
    for (const m of fixed) schedule(m, rule, null);
    S.meshes = meshes;
    S.works = W.done(Math.hypot(P.hx, P.hz, S.top) + 5);
    S.W = S.all = S.gear = null;
    return S;
  }

  /** Give every triangle of a mesh the time at which it appears. */
  function schedule(m, rule, M) {
    const p = m.g.attributes.position.array, n = p.length / 9;
    const T = new Float32Array(n * 3), lo = new Float32Array(n), hi = new Float32Array(n), gi = new Int32Array(n).fill(-1);
    const grows = [], index = new Map(), e = M && M.elements, ramps = [], ri = new Int16Array(n).fill(-1), rix = new Map();
    const coord = (i, ax) => (e ? e[ax] * p[i] + e[ax + 4] * p[i + 1] + e[ax + 8] * p[i + 2] + e[ax + 12] : p[i + ax]);
    for (const q of m.parts) {
      const R = rule(q);
      for (let k = q.s / 3; k < q.e / 3; k++) {
        const i = k * 9, r = R.per ? R.per(p, i) : R;
        if (r.always) { T[i / 3] = T[i / 3 + 1] = T[i / 3 + 2] = lo[k] = hi[k] = -1; continue; }
        if (r.grow) {
          let g = index.get(r);
          if (g === undefined) {
            g = grows.length; index.set(r, g);
            let a = [r.x, r.y, r.z];
            if (M) { const v = new THREE.Vector3(r.x, r.y, r.z).applyMatrix4(M.clone().invert()); a = [v.x, v.y, v.z]; }
            grows.push({ x: a[0], y: a[1], z: a[2], t0: r.t0, t1: r.t1, flat: r.flat });
          }
          gi[k] = g; lo[k] = r.t0; hi[k] = r.t1;
          continue;
        }
        const x = coord(i, r.axis), y = coord(i + 3, r.axis), z = coord(i + 6, r.axis);
        const a = r.f(x), b = r.f(y), c = r.f(z);
        lo[k] = Math.min(a, b, c); hi[k] = Math.max(a, b, c);
        if (r.f.knots.length > 2) {
          // Cut where the work has reached, however unevenly it climbs.
          let g = rix.get(r.f); if (g === undefined) { g = ramps.length; rix.set(r.f, g); ramps.push(r.f); }
          ri[k] = g; T[k * 3] = x; T[k * 3 + 1] = y; T[k * 3 + 2] = z;
        } else { T[k * 3] = a; T[k * 3 + 1] = b; T[k * 3 + 2] = c; }
      }
    }
    const byHi = Array.from({ length: n }, (_, i) => i).sort((a, b) => hi[a] - hi[b]);
    const byLo = Array.from({ length: n }, (_, i) => i).sort((a, b) => lo[a] - lo[b]);
    let live = 0, most = 0;
    for (let i = 0, j = 0; i < n; i++) { live++; while (hi[byHi[j]] <= lo[byLo[i]]) (j++, live--); if (live > most) most = live; }
    // Finished triangles lie ready in the order they finish.
    const A = m.g.attributes, sorted = [];
    for (const name in A) {
      if (name === 'bAux') continue;
      const w = A[name].itemSize, s = A[name].array, d = new Float32Array(n * 3 * w);
      for (let j = 0; j < n; j++) { const o = byHi[j] * 3 * w; for (let c = 0; c < 3 * w; c++) d[j * 3 * w + c] = s[o + c]; }
      sorted.push({ name, w, s, d });
    }
    if (!m.g.boundingSphere) m.g.computeBoundingSphere();
    Object.assign(m, { n, T, lo, hi, gi, grows, ramps, ri, byHi, byLo, sorted, cap: n * 3 + most * 6 + 30, last: n ? hi[byHi[n - 1]] : -1, parts: null, M: null, G: null });
  }

  // ---------- kinds of building ----------

  const inside = (Z, x, z, m) => x > Z.x0 - m && x < Z.x1 + m && z > Z.z0 - m && z < Z.z1 + m;
  const onSlab = (q) => q.y1 <= BASE + 0.06;

  /** Small things are set in place whole; broad level ones are laid across. */
  function place(q, t, span) {
    const long = Math.max(q.w, q.d);
    if (long > 5 && q.h < 1.2) return q.w >= q.d ? sweep(0, q.x0, q.x1, t, t + span) : sweep(2, q.z0, q.z1, t, t + span);
    return grow(q.cx, q.y0, q.cz, t, span);
  }
  /** A solid mass rises as walls only; its lids wait for the roof. */
  function hollow(q, R, roof) {
    return { per: (p, i) => {
      const a = p[i + 1], b = p[i + 4], c = p[i + 7], dy = Math.max(a, b, c) - Math.min(a, b, c);
      if (dy > 0.3) return R;
      const ux = p[i + 3] - p[i], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vz = p[i + 8] - p[i + 2];
      const area = Math.abs(ux * vz - uz * vx) * 0.5;
      if (dy < 0.01) return area > 0.02 ? roof : R;
      // Bevels stay with the walls.
      const ny = Math.abs(uz * (p[i + 6] - p[i]) - ux * vz), l = Math.hypot((b - a) * vz - uz * (c - a), ny, ux * (c - a) - (b - a) * vx);
      return ny > l * 0.97 ? roof : R;
    } };
  }
  /** Follow a rise, setting small level pieces in whole. */
  function follow(q, R) {
    if (q.h < 0.9 && q.y0 > BASE + 0.2 && Math.max(q.w, q.d) > 0.4) return place(q, R.f(q.y0 + q.h * 0.5), 0.025);
    return R;
  }

  function paving(S) {
    const W = S.W, h = S.hx, d = S.hz, t0 = 0.12, t1 = 0.9;
    // Strips of reinforcement give way as the pour reaches them.
    for (let i = 0; i < 8; i++) {
      const a = mix(-h + 0.15, h - 0.15, i / 8), b = mix(-h + 0.15, h - 0.15, (i + 1) / 8), t = mix(t0, t1, (a + h) / (2 * h)), dt = (t1 - t0) / 8;
      W.when(-1, 0.01, t - dt * 0.1, dt * 1.1).use(BED, COL.earth, 0);
      const V = (x, z) => ({ q: [x, 0.26, z], uv: [x, z], k: 1, f: [b, 0.26, z] });
      W.face([V(a, -d + 0.15), V(b, -d + 0.15), V(b, d - 0.15), V(a, d - 0.15)], [0, 1, 0]);
    }
    W.use(WOOD, COL.wood);
    for (const s of [-1, 1]) {
      W.when(-0.1, 0.15, 0.9, 0.08).beam([-h, 0.22, s * (d + 0.05)], [h, 0.22, s * (d + 0.05)], 0.1, 0.22);
      W.beam([s * (h + 0.05), 0.22, -d], [s * (h + 0.05), 0.22, d], 0.1, 0.22);
    }
    return () => sweep(0, -h, h, t0, t1);
  }

  /** Foundation of a footprint: reinforcement on a bed, then the pour. */
  function footing(W, x0, x1, z0, z1, t0, t1, off, axis) {
    W.when(-1, 0.01, t1, 0.005).use(BED, COL.earth, 0).slab(x0, x1, z0, z1, BASE + 0.05, 0.05, axis);
    W.when(t0, t1 - t0, off, 0.01, true).use(CONC, COL.floor, 0).slab(x0, x1, z0, z1, BASE + 0.1, 0.1, axis, { k: 1 });
    // Edge boards.
    W.when(-1, 0.01, t1 + 0.01, 0.03).use(WOOD, COL.wood);
    const y = BASE + 0.14;
    W.beam([x0, y, z0], [x1, y, z0], 0.1, 0.14); W.beam([x0, y, z1], [x1, y, z1], 0.1, 0.14);
    W.beam([x0, y, z0], [x0, y, z1], 0.1, 0.14); W.beam([x1, y, z0], [x1, y, z1], 0.1, 0.14);
  }

  /** Starter bars or a cage standing on (x, y, z). */
  function cage(W, x, y, z, h, r) {
    W.use(STEEL, COL.bar, 0.3);
    for (const [i, j] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) W.beam([x + i * r, y, z + j * r], [x + i * r, y + h * (0.9 + 0.1 * hash(x + i + j * 3)), z + j * r], 0.045, 0.045);
  }

  /** Blocks, tanks and stacks: the common buildings. */
  function works(S) {
    const L = S.L, W = S.W, factory = !!L.gate, funnels = L.funnels || [];
    const blocks = L.blocks.map((B) => ({ B, x0: B.x - B.bw / 2, x1: B.x + B.bw / 2, z0: B.z - B.bd / 2, z1: B.z + B.bd / 2, top: BASE + B.bh, axis: B.bw >= B.bd ? 0 : 2 }));
    const silos = (L.silos || []).map((s) => ({ s, x0: s.x - s.r, x1: s.x + s.r, z0: s.z - s.r, z1: s.z + s.r, top: BASE + s.h }));
    const stacks = (L.stacks || []).map((s) => ({ s, x0: s.x - s.r0, x1: s.x + s.r0, z0: s.z - s.r0, z1: s.z + s.r0 }));
    const above = funnels.length ? 0.3 : factory ? 0.14 : 0.07;
    const roofEnd = END - above - 0.06;

    blocks.forEach((Z, bi) => {
      const B = Z.B, t0 = 0.1 + bi * 0.03, t1 = roofEnd;
      const n = factory ? 1 : Math.max(1, Math.round(B.bh / 3.1));
      const H = B.bh / n, per = (t1 - t0) / n;
      const a0 = Z.axis === 0 ? Z.x0 : Z.z0, a1 = Z.axis === 0 ? Z.x1 : Z.z1;
      const knots = [[BASE - 0.5, t0 - 0.005]];
      const nx = Math.max(2, Math.round(B.bw / 4.2)), nz = Math.max(2, Math.round(B.bd / 4.2));
      const ins = 0.45, gx = (i) => mix(Z.x0 + ins, Z.x1 - ins, i / nx), gz = (j) => mix(Z.z0 + ins, Z.z1 - ins, j / nz);
      const along = (x, z) => ((Z.axis === 0 ? x : z) - a0) / (a1 - a0);
      const wallC = L.P && L.P.wall && L.P.wall.c ? [L.P.wall.c.r, L.P.wall.c.g, L.P.wall.c.b] : COL.conc;
      const raw = [mix(wallC[0], COL.conc[0], 0.6), mix(wallC[1], COL.conc[1], 0.6), mix(wallC[2], COL.conc[2], 0.6)];
      Z.roof = null;
      let gone = t1 + 0.005;
      const fl = [Z.x0 + 0.15, Z.x1 - 0.15, Z.z0 + 0.15, Z.z1 - 0.15];
      footing(W, fl[0], fl[1], fl[2], fl[3], 0.015 + bi * 0.02, 0.1 + bi * 0.02, 0, Z.axis);
      // The footing's own pour stays until the first floor covers it; fix that below.
      const footMark = W.count;
      for (let i = 0; i < n; i++) {
        const a = t0 + i * per, y0 = BASE + i * H, y1 = y0 + H, last = i === n - 1;
        const at = (f) => a + f * per;
        // Walls follow the frame.
        const w0 = at(factory ? 0.3 : 0.28), w1 = at(factory ? 0.78 : last ? 0.68 : 0.7);
        knots.push([y0 + 0.001, w0], [y1, w1]);
        const d0 = at(factory ? 0.8 : last ? 0.6 : 0.64), d1 = at(factory ? 0.86 : last ? 0.72 : 0.78), p0 = at(factory ? 0.86 : last ? 0.72 : 0.78), p1 = at(1);
        const cover = last ? gone : p1 + 0.004;
        if (i === 0) { for (let v = 0; v < footMark; v++) if (W.t[v * 4 + 2] === 0) W.t[v * 4 + 2] = cover; }
        const yb = y0 + (i ? 0 : 0.1), yt = y1 - (last ? 0.12 : 0.3);
        // Columns, their cages tied first.
        for (let u = 0; u <= nx; u++) for (let v = 0; v <= nz; v++) {
          const edge = u === 0 || v === 0 || u === nx || v === nz;
          if (factory && !edge && !(u % 2 === 0 && v === Math.round(nz / 2))) continue;
          const x = gx(u), z = gz(v), s = along(x, z) * 0.1 + hash(u * 7 + v) * 0.03;
          if (factory) {
            W.when(at(0.02 + s * 1.5), per * 0.14, cover, 0.01).use(STEEL, COL.primer);
            W.beam([x, yb, z], [x, yt, z], 0.24, 0.24, { lo: 0.7 });
          } else {
            W.when(i ? at(s * 0.8) - per * 0.2 : 0.03 + s * 0.3, 0.03, at(0.14 + s), 0.02);
            cage(W, x, yb, z, Math.min(yt - yb + 0.2, 2.2), 0.17);
            W.when(at((i ? -0.04 : 0.02) + s), per * 0.16, cover, 0.01).use(CONC, COL.conc);
            W.box(x, yb, z, 0.62, yt - yb, 0.62, { lo: 0.6 });
          }
        }
        // Beams across the heads of the columns.
        const by = yt - 0.25;
        for (let u = 0; u <= nx; u++) {
          const s = along(gx(u), B.z) * 0.12;
          W.when(at(0.2 + s + (factory ? 0.08 : 0)), per * 0.1, cover, 0.01).use(factory ? STEEL : CONC, factory ? COL.primer : COL.conc);
          W.beam([gx(u), by, gz(0)], [gx(u), by, gz(nz)], 0.22, 0.25, { stout: true });
        }
        for (let v = 0; v <= nz; v++) {
          if (factory && v > 0 && v < nz && v % 2) continue;
          const s = along(B.x, gz(v)) * 0.12;
          W.when(at(0.26 + s + (factory ? 0.08 : 0)), per * 0.1, cover, 0.01).use(factory ? STEEL : CONC, factory ? COL.primer : COL.conc);
          W.beam([gx(0), by - 0.02, gz(v)], [gx(nx), by - 0.02, gz(v)], 0.2, 0.23, { stout: true });
        }
        if (factory) {
          // Bracing in the end bays and a crane rail down the hall.
          W.use(STEEL, COL.iron);
          for (const u of [0, nx - 1]) for (const v of [0, nz]) {
            W.when(at(0.3), per * 0.1, cover, 0.01);
            W.beam([gx(u), yb + 0.3, gz(v)], [gx(u + 1), by, gz(v)], 0.08, 0.08); W.beam([gx(u + 1), yb + 0.3, gz(v)], [gx(u), by, gz(v)], 0.08, 0.08);
          }
          for (const v of [0.35, -0.35]) { W.when(at(0.45), per * 0.15, cover, 0.01).use(STEEL, COL.ochre); W.beam([gx(0), y0 + H * 0.62, B.z + v * B.bd], [gx(nx), y0 + H * 0.62, B.z + v * B.bd], 0.2, 0.25, { stout: true }); }
        } else if (Math.min(B.bw, B.bd) > 8) {
          // Partitions and a stair core.
          const cx = (gx(1) + gx(2 > nx ? 1 : 2)) / 2, cz = (gz(0) + gz(1)) / 2 + (gz(1) - gz(0)) * 0.5;
          W.when(at(0.1), per * 0.3, cover, 0.01).use(BLOCK, COL.block);
          W.box(cx, yb, cz - 1.1, 2.6, yt - yb - 0.5, 0.3, { lo: 0.6 }); W.box(cx - 1.15, yb, cz, 0.3, yt - yb - 0.5, 2.2, { lo: 0.6 }); W.box(cx + 1.15, yb, cz, 0.3, yt - yb - 0.5, 2.2, { lo: 0.6 });
          W.when(at(0.25), per * 0.3, cover, 0.01).use(BLOCK, COL.block);
          W.box((gx(nx - 1) + gx(nx)) / 2, yb, gz(nz - 1), gx(nx) - gx(nx - 1) - 1.6, (yt - yb) * 0.8, 0.28, { lo: 0.6 });
          W.box(gx(nx - 1), yb, (gz(1) + gz(2 > nz ? 1 : 2)) / 2, 0.28, (yt - yb) * 0.8, Math.max(1, gz(1) - gz(0) - 1.5), { lo: 0.6 });
        }
        // The inside of the rising walls.
        W.when(w0, w1 - w0, cover, 0.01, true).use(CONC, raw, 0).lining(Z.x0 + 0.08, Z.x1 - 0.08, Z.z0 + 0.08, Z.z1 - 0.08, y0, y1 - 0.02, 0.42, 0.55);
        // Shuttering on the outside of the pour.
        if (!factory) {
          W.when(w0, w1 - w0, w1, per * 0.1, true).use(PLY, COL.ply, 0);
          const o = 0.16, hh = Math.min(1.1, H * 0.4);
          const band = (ax, az, bx, bz, nx2, nz2) => {
            const len = Math.hypot(bx - ax, bz - az);
            const V = (x, z, y, f, u, w) => ({ q: [x, y, z], uv: [u, w], k: 1, f: [x, f, z] });
            W.face([V(ax, az, y1 - hh, y0, 0, 0), V(bx, bz, y1 - hh, y0, len, 0), V(bx, bz, y1 + 0.05, y0 + 0.05, len, hh), V(ax, az, y1 + 0.05, y0 + 0.05, 0, hh)], [nx2, 0, nz2]);
          };
          band(Z.x0, Z.z0 - o, Z.x1, Z.z0 - o, 0, -1); band(Z.x0, Z.z1 + o, Z.x1, Z.z1 + o, 0, 1); band(Z.x0 - o, Z.z0, Z.x0 - o, Z.z1, -1, 0); band(Z.x1 + o, Z.z0, Z.x1 + o, Z.z1, 1, 0);
        }
        // Stores on the working floor.
        const cnt = clamp(Math.round((B.bw * B.bd) / 70), 1, 5);
        for (let k = 0; k < cnt; k++) {
          const u = Math.floor(hash(k * 3.1 + i * 7 + bi) * nx), v = Math.floor(hash(k * 5.3 + i * 11 + bi + 2) * nz);
          if (u === 1 && v <= 1 && !factory) continue;
          store(W, k + i * 2 + bi, (gx(u) + gx(u + 1)) / 2, yb, (gz(v) + gz(v + 1)) / 2, (k + i) % 2 === 0, i ? a - per * (0.18 - 0.18 * along(gx(u), gz(v))) : 0.04 + 0.06 * along(gx(u), gz(v)) + bi * 0.02, d0, 0.85);
        }
        // Shuttering and reinforcement for the next floor, then the pour.
        const e = 0.3;
        if (factory) {
          W.when(d0, d1 - d0 + per * 0.06, gone, 0.01, true).use(SHEET, COL.sheet, 0).slab(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 - 0.1, 0.08, Z.axis);
        } else {
          W.when(d0, d1 - d0, last ? gone : cover, 0.01, true).use(MAT, COL.ply, 0).slab(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 - 0.14, 0.1, Z.axis);
        }
        if (last) {
          Z.roof = sweep(Z.axis, a0 - 0.3, a1 + 0.3, p0, p1);
          Z.roofAt = (x, z) => mix(p0, p1, clamp(along(x, z), 0, 1));
          Z.closed = p1;
          // A rim of fresh concrete where the finished deck stops short of the parapet.
          W.when(p0, p1 - p0, gone, 0.01, true).use(CONC, COL.fresh, 0).slab(Z.x0 + 0.05, Z.x1 - 0.05, Z.z0 + 0.05, Z.z1 - 0.05, y1 - 0.05, 0.12, Z.axis);
        } else {
          const nextCover = i === n - 2 ? gone : at(2) + 0.004;
          const F = (q) => (Z.axis === 0 ? [Z.x0 + e, q[1], q[2]] : [q[0], q[1], Z.z0 + e]);
          W.when(p0, p1 - p0, nextCover, 0.01, true).use(CONC, COL.floor, 0);
          W.slab(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 - 0.01, 0.3, Z.axis);
          W.floor(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 + 0.01, 0.7, 1.08, F);
        }
      }
      Z.rise = rise(ramp(knots));
      S.zones.push(Z);
    });

    silos.forEach((Z, i) => {
      const { r, h, x, z } = Z.s, lag = (i % 4) * 0.035;
      const t0 = 0.1 + lag, t1 = (blocks.length ? roofEnd : END - 0.2) - 0.14 + lag * 0.5, t2 = t1 + 0.13;
      // Course by course, each pausing while the next ring of plate is hung.
      const courses = 5, knots = [[BASE - 0.5, t0 - 0.005]], ch = h / courses, ct = (t1 - t0) / courses;
      for (let c = 0; c < courses; c++) knots.push([BASE + c * ch + 0.001, t0 + c * ct + ct * 0.25], [BASE + (c + 1) * ch, t0 + (c + 1) * ct]);
      Z.rise = rise(ramp(knots));
      Z.roof = sweep(0, x - r - 0.2, x + r + 0.2, t1 + 0.02, t2);
      Z.roofAt = (px) => mix(t1 + 0.02, t2, clamp((px - x + r) / (2 * r), 0, 1));
      Z.closed = t2;
      const off = t2 + 0.004;
      W.when(-1, 0.01, 0.1, 0.005).use(BED, COL.earth, 0).disc(x, BASE + 0.05, z, r + 0.2, 16, 1, 1);
      W.when(0.02 + lag * 0.5, 0.07, off, 0.01, true).use(CONC, COL.floor, 0).disc(x, BASE + 0.1, z, r + 0.2, 16, 0.55, 0.95, true);
      const shell = L.P && L.P.clad2 && L.P.clad2.c ? mul([L.P.clad2.c.r, L.P.clad2.c.g, L.P.clad2.c.b], 1.1) : COL.iron;
      for (let c = 0; c < courses; c++) {
        const y0 = BASE + c * ch, a = t0 + c * ct;
        W.when(a + ct * 0.25, ct * 0.75, off, 0.01, true).use(SHEET, shell, 0).drum(x, z, y0, y0 + ch, r - 0.03, r - 0.03, 0.14, 16, 0.45 + c * 0.08);
        // Stiffeners stand ahead of the plate.
        for (let k = 0; k < 8; k++) {
          const an = (k / 8) * TAU + 0.2, px = x + Math.cos(an) * (r - 0.3), pz = z + Math.sin(an) * (r - 0.3);
          W.when(a - ct * 0.3 + (k % 4) * ct * 0.1, ct * 0.4, off, 0.01).use(STEEL, COL.primer);
          W.beam([px, y0, pz], [px, y0 + ch, pz], 0.1, 0.1);
        }
      }
      // A working platform climbs inside the shell.
      for (let c = 1; c < courses; c++) {
        const y = BASE + c * ch - 0.9, a = t0 + c * ct;
        W.when(a, ct * 0.3, a + ct, ct * 0.3).use(WOOD, COL.wood);
        for (const s of [-1, 1]) W.beam([x - r + 0.6, y, z + s * 1.2], [x + r - 0.6, y, z + s * 1.2], 0.5, 0.06, { stout: true });
        W.use(STEEL, COL.iron).beam([x, y - 0.15, z - r + 0.4], [x, y - 0.15, z + r - 0.4], 0.14, 0.14);
      }
      store(W, 3 + i, x, BASE + 0.1, z, i % 2 === 0, 0.08, t0 + ct * 2.5, 0.7);
      // Rafters of the dome.
      const dome = (an, t) => [x + Math.cos(an) * Math.cos(t) * (r - 0.15), Z.top + Math.sin(t) * (r * 0.5 - 0.15), z + Math.sin(an) * Math.cos(t) * (r - 0.15)];
      W.when(t1 - 0.06, 0.05, off, 0.01).use(STEEL, COL.iron).beam([x, BASE, z], [x, Z.top + r * 0.5 - 0.2, z], 0.16, 0.16, { stout: true });
      for (let k = 0; k < 8; k++) {
        const an = (k / 8) * TAU;
        W.when(t1 - 0.03 + k * 0.005, 0.03, off, 0.01).use(STEEL, COL.primer);
        for (let s = 0; s < 3; s++) W.beam(dome(an, s * 0.5), dome(an, (s + 1) * 0.5), 0.09, 0.09);
        W.beam(dome(an, 0.5), dome(an + TAU / 8, 0.5), 0.07, 0.07);
      }
      S.zones.push(Z);
    });

    const main = blocks[0] || silos[0];
    S.clock = main.rise.f;
    const closed = Math.max(...S.zones.map((Z) => Z.closed));
    S.gearAt = [END - 0.09, 0.08];
    S.strike = [Math.min(0.84, closed - 0.02), 0.975];

    for (const Z of stacks) Z.rise = rise(ramp([[BASE - 0.5, 0.1], [BASE + Z.s.h + 0.3, END - 0.06]]));

    // What stands on the roofs.
    const ups = [];
    funnels.forEach((F, i) => {
      const Z = blocks[0], t0 = Z.closed - 0.04 + i * 0.03, t1 = END - 0.04;
      const U = { x0: F.x - 3.3, x1: F.x + 3.3, z0: F.z - 3.3, z1: F.z + 3.3, rise: rise(ramp([[F.y - 0.1, t0], [F.y + 7.3, t1]])) };
      ups.push(U);
      const prof = [[1.6, 0], [1.7, 2], [2.2, 4.5], [3.2, 7]];
      for (let s = 0; s < 3; s++) {
        const [r0, h0] = prof[s], [r1, h1] = prof[s + 1], a = U.rise.f(F.y + h0), b = U.rise.f(F.y + h1);
        for (let k = 0; k < 8; k++) {
          const an = (k / 8) * TAU + 0.39, c = Math.cos(an), d = Math.sin(an);
          W.when(a - 0.05 + (k % 2) * 0.01, 0.04, b, 0.02).use(STEEL, COL.primer);
          W.beam([F.x + c * (r0 - 0.12), F.y + h0, F.z + d * (r0 - 0.12)], [F.x + c * (r1 - 0.12), F.y + h1, F.z + d * (r1 - 0.12)], 0.1, 0.1);
        }
        W.when(a - 0.01, 0.03, b, 0.02).use(STEEL, COL.iron);
        for (let k = 0; k < 10; k++) {
          const p = (j) => [F.x + Math.cos((j / 10) * TAU) * (r1 - 0.15), F.y + h1 - 0.1, F.z + Math.sin((j / 10) * TAU) * (r1 - 0.15)];
          W.beam(p(k), p(k + 1), 0.08, 0.08);
        }
      }
      if (i === 0) S.gearAt = [t1 - 0.06, 0.07];
    });
    if (factory) {
      const Z = blocks[0], sw = L.w * 0.2, sl = L.d * 0.7, rs = S.type === 'heavyFactory' ? 2.3 : 1.9, ry = Z.top;
      const yAt = (u) => ry + 0.5 + ((u + sw / 2) / sw) * (rs - 0.5);
      for (let i = -1; i <= 1; i++) {
        const tx = i * L.w * 0.27, f0 = Z.roofAt(tx, 0) - 0.01, c0 = Math.max(f0 + 0.06, closed - 0.03) + (i + 1) * 0.025, c1 = c0 + 0.11;
        const U = { x0: tx - sw / 2 - 0.4, x1: tx + sw / 2 + 0.3, z0: -sl / 2 - 0.3, z1: sl / 2 + 0.3, rise: sweep(2, -sl / 2 - 0.2, sl / 2 + 0.2, c0, c1), tooth: true };
        ups.push(U);
        const bays = 6;
        for (let k = 0; k <= bays; k++) {
          const z = mix(-sl / 2 + 0.15, sl / 2 - 0.15, k / bays), a = f0 + (k / bays) * 0.03, off = mix(c0, c1, k / bays) + 0.005;
          W.when(a, 0.03, off, 0.01).use(STEEL, COL.primer);
          W.beam([tx - sw / 2 + 0.1, ry + 0.3, z], [tx + sw / 2 - 0.15, ry + 0.3, z], 0.1, 0.1);
          W.beam([tx + sw / 2 - 0.15, ry + 0.25, z], [tx + sw / 2 - 0.15, ry + rs - 0.15, z], 0.1, 0.1);
          W.beam([tx - sw / 2 + 0.1, yAt(-sw / 2) - 0.15, z], [tx + sw / 2 - 0.15, yAt(sw / 2) - 0.18, z], 0.1, 0.1);
          W.beam([tx + sw * 0.1, ry + 0.3, z], [tx + sw * 0.1, yAt(sw * 0.1) - 0.15, z], 0.07, 0.07);
          if (k < bays) for (const u of [-0.25, 0.1, 0.45]) {
            W.when(a + 0.02, 0.03, off + 0.02, 0.01).use(STEEL, COL.galv);
            W.beam([tx + u * sw, yAt(u * sw) - 0.12, z], [tx + u * sw, yAt(u * sw) - 0.12, z + (sl - 0.3) / bays], 0.07, 0.07);
          }
        }
      }
      S.strike = [Math.min(0.86, closed + 0.04), 0.98];
    }
    if (L.crane) {
      const c = L.crane;
      stacks.push({ x0: c.x - 1, x1: c.x + 1, z0: c.z - 1, z1: c.z + 1, rise: rise(ramp([[BASE - 0.5, 0.1], [c.y, 0.7]])) });
    }

    // Fittings are grouped by where they stand, so that each machine arrives in one piece.
    const cells = new Map();
    const fit = (q, Z) => {
      const key = Math.round(q.cx / 3) + ',' + Math.round(q.cz / 3);
      let t = cells.get(key);
      if (t === undefined) {
        const start = Math.max(Z.roofAt(q.cx, q.cz) + 0.03, Z.closed - 0.06);
        t = Math.min(END - 0.05, start + hash(cells.size * 1.7 + 3) * Math.max(0.01, END - 0.06 - start));
        cells.set(key, t);
      }
      return t;
    };
    const free = rise(ramp([[BASE - 0.5, 0.12], [Math.max(S.top, 4), END - 0.08]]));
    const host = (q, m) => blocks.find((Z) => inside(Z, q.cx, q.cz, m));

    return (q) => {
      if (onSlab(q)) return ALWAYS;
      const long = Math.max(q.w, q.d), thin = Math.min(q.w, q.d);
      for (const Z of stacks) if (inside(Z, q.cx, q.cz, 0.3) && long < (Z.x1 - Z.x0) + 1.2) return follow(q, Z.rise);
      for (const U of ups) if (inside(U, q.cx, q.cz, 0.1) && q.y0 > blocks[0].top - 0.4 && long < Math.max(U.x1 - U.x0, U.z1 - U.z0) + 1) {
        if (U.tooth) return long > 6 || q.h > 1.5 && q.kind === 1 ? U.rise : place(q, Math.min(END - 0.03, U.rise.f(q.cz) + 0.02), 0.03);
        return q.h > 1.5 ? U.rise : place(q, U.rise.f(q.y0 + q.h * 0.5), 0.03);
      }
      const Z = host(q, 0.9);
      if (Z) {
        const B = Z.B;
        if (q.y0 >= Z.top - 0.08) {
          if (q.w > B.bw * 0.8 && q.d > B.bd * 0.8 && q.h < 0.5) return Z.roof;
          if (long > Math.min(B.bw, B.bd) * 0.8 && thin < 1 && q.h < 0.9) return Z.roof; // parapet and coping
          const t = fit(q, Z);
          return place(q, t, q.h > 2 ? 0.05 : 0.04);
        }
        if (q.w > B.bw * 0.8 && q.d > B.bd * 0.8) return hollow(q, Z.rise, Z.roof);
        return follow(q, Z.rise);
      }
      for (const T of silos) {
        const d = Math.hypot(q.cx - T.s.x, q.cz - T.s.z);
        if (d > T.s.r + 0.5) continue;
        if (q.y0 >= T.top - 0.2) {
          if (long > T.s.r * 1.2 || (q.kind === 1 && q.h > 0.3)) return T.roof;
          return place(q, Math.min(END - 0.04, T.closed + 0.01 + hash(q.s) * 0.03), 0.04);
        }
        return q.w > T.s.r * 1.6 ? hollow(q, T.rise, T.roof) : follow(q, T.rise);
      }
      // Catwalks and pipe bridges between masses.
      if (long > 3 && q.y0 > BASE + 1) return place(q, q.y0 > 7 ? Math.min(END - 0.06, closed) : main.rise.f(q.y1) + 0.03, 0.05);
      return follow(q, free);
    };
  }

  /** Arched huts: ribs first, then purlins, then the sheeting from end to end. */
  function huts(S) {
    const W = S.W, L = S.L;
    L.huts.forEach((H, i) => {
      const { z, r, len } = H, x0 = -len / 2, x1 = len / 2, lag = i * 0.06;
      const Z = { x0, x1, z0: z - r, z1: z + r };
      const c0 = 0.42 + lag, c1 = 0.8 + lag * 0.5;
      Z.rise = sweep(0, x0 - 0.4, x1 + 0.4, c0, c1);
      Z.closed = c1;
      const off = (x) => Z.rise.f(x) + 0.01;
      footing(W, x0 + 0.1, x1 - 0.1, z - r + 0.1, z + r - 0.1, 0.02 + lag * 0.5, 0.12 + lag * 0.5, c1 + 0.01, 0);
      const P = (x, a, s) => [x, BASE + Math.sin(a) * (r - s), z + Math.cos(a) * (r - s)];
      const ribs = 9;
      for (let k = 0; k < ribs; k++) {
        const x = mix(x0 + 0.2, x1 - 0.2, k / (ribs - 1)), a = 0.13 + lag + (k / ribs) * 0.2;
        for (let s = 0; s < 4; s++) for (const side of [0, 1]) {
          const a0 = (s / 8) * Math.PI, a1 = ((s + 1) / 8) * Math.PI, f = (t) => (side ? Math.PI - t : t);
          W.when(a + s * 0.012, 0.02, off(x), 0.01).use(STEEL, COL.primer, 0.1);
          W.beam(P(x, f(a0), 0.18), P(x, f(a1), 0.18), 0.11, 0.12);
        }
        if (k < ribs - 1) for (const t of [0.12, 0.3, 0.5, 0.7, 0.88]) {
          W.when(a + 0.07, 0.04, off(x) + 0.05, 0.01).use(WOOD, COL.wood);
          W.beam(P(x, t * Math.PI, 0.12), P(x + (len - 0.4) / (ribs - 1), t * Math.PI, 0.12), 0.08, 0.08);
        }
      }
      // Bunks and partitions going in under the frame.
      for (let k = 0; k < 4; k++) {
        const x = mix(x0 + 2.5, x1 - 2.5, k / 3);
        store(W, k + i * 3, x, BASE + 0.1, z + (k % 2 ? 0.8 : -0.8), false, 0.12 + lag, off(x) - 0.06, 0.75);
      }
      W.when(0.3 + lag, 0.08, off(0), 0.01).use(PLY, COL.ply).box(0.5, BASE + 0.1, z, 0.2, 2.4, 4.4);
      // The inside of the sheeting, seen through the open end.
      W.when(c0, c1 - c0, c1 + 0.005, 0.01, true).use(SHEET, mul(COL.iron, 0.9), 0);
      for (let s = 0; s < 10; s++) {
        const a0 = (s / 10) * Math.PI, a1 = ((s + 1) / 10) * Math.PI, am = (a0 + a1) / 2;
        const V = (x, a) => ({ q: P(x, a, 0.1), uv: [x, a * r], k: 0.6 + 0.4 * Math.sin(a), f: P(x0 - 0.4, a, 0.1) });
        W.face([V(x0 - 0.4, a0), V(x1 + 0.4, a0), V(x1 + 0.4, a1), V(x0 - 0.4, a1)], [0, -Math.sin(am), -Math.cos(am)]);
      }
      S.zones.push(Z);
    });
    S.clock = (y) => 0.12 + clamp((y - BASE) / 3.2, 0, 1) * 0.3;
    S.strike = [0.8, 0.975];
    S.noScaffold = true;
    // Low staging down the outer sides.
    for (const s of [-1, 1]) {
      const z = s * (S.hz - 0.6);
      for (let k = 0; k < 5; k++) {
        const x = -7 + k * 3.5;
        W.when(0.15 + k * 0.03, 0.04, 0.86 + k * 0.015, 0.04).use(STEEL, COL.pole);
        W.beam([x, BASE, z - 0.4], [x, BASE + 2.2, z - 0.4], 0.07, 0.07); W.beam([x, BASE, z + 0.4], [x, BASE + 2.2, z + 0.4], 0.07, 0.07);
        if (k < 4) { W.use(WOOD, COL.wood, 0.25); W.beam([x, BASE + 1.4, z], [x + 3.5, BASE + 1.4, z], 0.45, 0.06, { stout: true }); }
      }
    }
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      const Z = S.zones.find((T) => inside(T, q.cx, q.cz, 0.8)) || S.zones[0];
      if (q.y0 > BASE + 2.2 && q.w < 3) return place(q, Math.min(END - 0.04, Z.rise.f(q.cx) + 0.05), 0.04);
      if (q.x0 > Z.x1 - 0.5) return place(q, Z.closed - 0.01, 0.04);
      return Z.rise;
    };
  }

  /** A many-sided or square cast mass in lifts, as under turrets and in walls. */
  function cast(S, o) {
    const W = S.W, { y0, y1, r0, r1, seg, rot, lifts, t0, t1, t2 } = o;
    const H = (y1 - y0) / lifts, per = (t1 - t0) / lifts, knots = [[y0 - 1, t0 - 0.005]];
    const R = (y) => mix(r0, r1, (y - y0) / (y1 - y0));
    const off = t2 + 0.005;
    W.when(-1, 0.01, t0, 0.005).use(BED, COL.earth, 0).disc(0, BASE + 0.05, 0, r0, seg, 1, 1, false, rot);
    W.when(0.02, t0 - 0.03, off, 0.01, true).use(CONC, COL.floor, 0).disc(0, BASE + 0.1, 0, r0, seg, 0.6, 1, true, rot);
    for (let i = 0; i < lifts; i++) {
      const a = t0 + i * per, b = y0 + i * H, last = i === lifts - 1, cover = last ? off : a + per + 0.004;
      const w0 = a + per * 0.35, w1 = a + per * (last ? 1 : 0.8);
      knots.push([b + 0.001, w0], [b + H, w1]);
      const rr = R(b + H) - 0.9;
      for (let k = 0; k < seg; k += seg > 4 ? 2 : 1) {
        const an = (k / seg) * TAU + rot, x = Math.cos(an) * rr, z = Math.sin(an) * rr;
        W.when(i ? a - per * 0.1 : 0.03 + k * 0.004, 0.04, a + per * 0.35, 0.03); cage(W, x, b, z, H + 0.4, 0.16);
        W.when(a + per * 0.05 + (k / seg) * per * 0.15, per * 0.2, cover, 0.01).use(CONC, COL.conc).box(x, b, z, 0.55, H - 0.2, 0.55, { lo: 0.6 });
      }
      // Bars standing out of the wall head.
      W.use(STEEL, COL.bar);
      for (let k = 0; k < 16; k++) {
        const an = (k / 16) * TAU, c = Math.cos(an), s = Math.sin(an), m = seg === 4 ? Math.max(Math.abs(c), Math.abs(s)) / Math.SQRT1_2 : 1, rb = (R(b + H) - 0.3) / m;
        W.when(a + per * 0.2 + (k % 4) * 0.01, 0.04, last ? t1 : w1 + per * 0.1, 0.03);
        W.beam([c * rb, b + 0.1, s * rb], [c * rb, b + H + 0.7, s * rb], 0.05, 0.05);
      }
      W.when(w0, w1 - w0, cover, 0.01, true).use(CONC, COL.conc, 0).drum(0, 0, b, b + H - 0.02, R(b) - 0.1, R(b + H) - 0.1, 0.45, seg, 0.55, rot);
      store(W, o.kind + i, 0.3, b + 0.1, -0.2, i % 2 === 0, a, w1 - per * 0.1, 0.7);
      if (o.core) o.core(W, b, H, a, per, cover);
      const d0 = last ? t1 - 0.08 : w1 - per * 0.1, d1 = last ? t1 : w1 + per * 0.05;
      W.when(d0, d1 - d0, cover, 0.01, true).use(MAT, COL.ply, 0).disc(0, b + H - 0.16, 0, R(b + H) - 0.3, seg, 1, 1, true, rot);
      if (last) W.when(t1, t2 - t1, off, 0.01, true).use(CONC, COL.fresh, 0).disc(0, b + H - 0.06, 0, R(b + H) - 0.2, seg, 1, 1, true, rot);
      else W.when(d1, a + per - d1, i === lifts - 2 ? off : a + 2 * per + 0.004, 0.01, true).use(CONC, COL.floor, 0).disc(0, b + H, 0, R(b + H) - 0.3, seg, 0.65, 1.05, true, rot);
    }
    return { rise: rise(ramp(knots)) };
  }

  function emplacement(S) {
    const lrt = S.type === 'longRangeTower', top = BASE + (lrt ? 7 : 2.5);
    const t1 = lrt ? 0.66 : 0.55, t2 = t1 + 0.12;
    const { rise: R } = cast(S, { y0: BASE, y1: top, r0: 3.85, r1: 2.95, seg: 8, rot: Math.PI / 8, lifts: lrt ? 3 : 1, t0: 0.1, t1, t2, kind: 1,
      core: (W, b, H, a, per, cover) => { W.when(a + per * 0.1, per * 0.3, cover, 0.01).use(CONC, COL.conc).box(-1, b, 0.6, 0.3, H - 0.2, 2.4, { lo: 0.6 }); } });
    const roof = sweep(0, -4.2, 4.2, t1, t2);
    S.clock = R.f; S.gearAt = [t2 + 0.03, END - t2 - 0.04]; S.strike = [t2 + 0.04, 0.975];
    S.zones.push({ x0: -4, x1: 4, z0: -4, z1: 4 });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      if (q.y0 >= top - 0.15) return Math.max(q.w, q.d) > 3.5 ? roof : place(q, Math.min(END - 0.05, t2 + hash(q.s) * 0.1), 0.05);
      if (Math.hypot(q.cx, q.cz) > 4.2) return place(q, t2 + hash(q.s) * 0.12, 0.05);
      return Math.max(q.w, q.d) > 4 ? hollow(q, R, roof) : R;
    };
  }

  function rampart(S) {
    const top = 4.05, t1 = 0.66, t2 = 0.82, h = 4.3;
    const { rise: R } = cast(S, { y0: BASE, y1: top, r0: h * Math.SQRT2, r1: h * Math.SQRT2, seg: 4, rot: Math.PI / 4, lifts: 2, t0: 0.1, t1, t2, kind: 5,
      core: (W, b, H, a, per, cover) => {
        // Cross walls of the cells, filled with rubble.
        W.when(a + per * 0.1, per * 0.3, cover, 0.01).use(BLOCK, COL.block);
        W.box(-1.2, b, 0, 0.35, H - 0.25, 7.6, { lo: 0.6 }); W.box(1.4, b, 1.8, 0.35, H - 0.25, 4, { lo: 0.6 }); W.box(0, b, -1.3, 7.6, H - 0.3, 0.35, { lo: 0.6 });
      } });
    const roof = sweep(0, -5.1, 5.1, t1, t2);
    S.clock = R.f; S.strike = [t2 - 0.04, 0.97];
    S.zones.push({ x0: -5, x1: 5, z0: -5, z1: 5 });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      if (q.y0 >= top - 0.1) return Math.max(q.w, q.d) > 5 || q.h < 0.05 ? roof : place(q, Math.min(END - 0.04, mix(t1, t2, (q.cx + 5) / 10) + 0.05), 0.05);
      return Math.max(q.w, q.d) > 6 ? hollow(q, R, roof) : R;
    };
  }

  /** The repair yard: a deck laid across the slab, columns, runways, then the crane. */
  function gantry(S) {
    const W = S.W, L = S.L || { w: S.hx * 2 + 0.6, d: S.hz * 2 + 0.6 }, hw = L.w / 2, hd = L.d / 2, cx = hw * 0.8, gy = BASE + 7;
    const deck = sweep(0, -cx - 0.5, cx + 0.5, 0.08, 0.3);
    const R = rise(ramp([[BASE - 0.5, 0.15], [gy - 0.5, 0.55]]));
    const run = sweep(2, -hd * 0.8, hd * 0.8, 0.55, 0.7);
    const shed = sweep(2, -4.6, 6.7, 0.5, 0.68);
    W.when(-1, 0.01, 0.3, 0.01).use(BED, COL.earth, 0).slab(-cx, cx, -hd * 0.8, hd * 0.8, BASE + 0.06, 0.06, 0);
    for (const s of [-1, 1]) for (const k of [-1, 1]) {
      const x = s * cx, z = k * hd * 0.7;
      W.when(0.02, 0.06, 0.5, 0.04); cage(W, x, BASE, z, 7.2, 0.3);
      // Shuttering climbs with the pour.
      W.when(0.15, 0.4, 0.56, 0.04, true).use(PLY, COL.ply);
      for (const [ax, az, bx, bz] of [[-0.62, -0.62, 0.62, -0.62], [0.62, -0.62, 0.62, 0.62], [0.62, 0.62, -0.62, 0.62], [-0.62, 0.62, -0.62, -0.62]]) {
        const V = (u, v, y, f, a, b) => ({ q: [x + u, y, z + v], uv: [a, b], k: 1, f: [x + u, f, z + v] });
        W.face([V(ax, az, gy - 1.9, BASE, 0, 0), V(bx, bz, gy - 1.9, BASE, 1.2, 0), V(bx, bz, gy - 0.4, BASE + 0.1, 1.2, 1.5), V(ax, az, gy - 0.4, BASE + 0.1, 0, 1.5)], [ax + bx, 0, az + bz]);
      }
    }
    // Props under the runways until the crane is on.
    for (const s of [-1, 1]) for (const z of [-3.5, 3.5]) {
      W.when(0.45, 0.06, 0.8, 0.05).use(WOOD, COL.wood);
      W.beam([s * cx - 0.9, BASE + 0.2, z], [s * cx - 0.9, gy - 0.6, z], 0.12, 0.12); W.beam([s * cx + 0.9, BASE + 0.2, z], [s * cx + 0.9, gy - 0.6, z], 0.12, 0.12);
      W.beam([s * cx - 1.1, gy - 0.7, z], [s * cx + 1.1, gy - 0.7, z], 0.14, 0.14);
    }
    // Frame of the lean-to.
    for (let k = 0; k < 5; k++) {
      const z = mix(-4, 6.1, k / 4);
      W.when(0.36 + k * 0.02, 0.05, shed.f(z) + 0.01, 0.02).use(STEEL, COL.primer);
      W.beam([-cx + 4, BASE + 0.2, z], [-cx + 4, BASE + 3.7, z], 0.12, 0.12);
      W.beam([-cx + 4, BASE + 3.65, z], [-cx, BASE + 4.3, z], 0.12, 0.12);
    }
    // Girders and stores waiting on the deck.
    for (let i = 0; i < 6; i++) {
      const l = i > 3 ? 1 : 0, z = 3 + (l ? (i - 3.5) * 0.7 : i * 0.7);
      W.when(0.2 + i * 0.01, 0.04, 0.72 - i * 0.04, 0.05).use(STEEL, i % 2 ? COL.ochre : COL.primer);
      W.beam([1, BASE + 0.45 + l * 0.45, z], [9, BASE + 0.45 + l * 0.45, z], 0.28, 0.22, { stout: true });
    }
    [[4, -4.5, 0], [8, -3.5, 1], [-4, -5, 4], [-3.5, 4, 2], [6, -0.5, 3], [-4, 0, 5]].forEach(([x, z, k], i) => store(W, k, x, BASE + 0.2, z, i % 2 === 1, 0.14 + i * 0.02, 0.6 + i * 0.05));
    S.clock = R.f; S.gearAt = [0.72, 0.16]; S.strike = [0.78, 0.96];
    S.zones.push({ x0: -cx, x1: cx, z0: -hd, z1: hd });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      const long = Math.max(q.w, q.d);
      if (q.y1 < BASE + 0.6) return long > 4 ? deck : place(q, deck.f(q.cx) + 0.03, 0.04);
      if (q.y0 > gy - 1.2) return long > 5 ? run : place(q, run.f(q.cz) + 0.04 + hash(q.s) * 0.06, 0.05);
      if (q.x1 < -cx + 4.8 && q.y0 > BASE + 3.2 && Math.abs(q.cx + cx) > 0.8) return long > 4 ? shed : place(q, shed.f(q.cz) + 0.05, 0.05);
      if (q.h > 3) return R;
      return place(q, clamp(0.3 + (q.y0 - BASE) * 0.06 + hash(Math.round(q.cx / 2) * 7 + Math.round(q.cz / 2)) * 0.25, 0.3, 0.8), 0.05);
    };
  }

  /** Anything else rises as js/fp/site.js has it. */
  function plain(S) {
    const P = S.P, knots = [[BASE - 0.5, 0.05]];
    for (let i = 0; i <= 12; i++) { const y = mix(BASE, P.hi, i / 12); knots.push([y, 0.06 + (K.whenAt(P, y) / P.end) * 0.82]); }
    const R = rise(ramp(knots));
    S.clock = R.f;
    for (const q of P.masses) if (!q.slim && q.H) {
      S.zones.push(q);
      const off = R.f(q.y1);
      S.W.when(R.f(q.y0), Math.max(0.05, off - R.f(q.y0)), off, 0.01, true).use(CONC, COL.conc, 0);
      for (let i = 0; i < q.H.length; i++) {
        const a = q.H[i], b = q.H[(i + 1) % q.H.length], c = [q.cx, q.y1 - 0.05, q.cz], f = (p) => [p[0], q.y0, p[2]];
        const V = (p) => ({ q: p, uv: [p[0], p[2]], k: 1, f: f(p) });
        S.W.face([V(c), V([a[0], q.y1 - 0.05, a[1]]), V([b[0], q.y1 - 0.05, b[1]])], [0, 1, 0]);
      }
    }
    return (q) => (onSlab(q) ? ALWAYS : follow(q, R));
  }

  /** The scaffolding js/fp/site.js fitted to the model, retimed and made stouter. */
  function scaffold(S) {
    if (S.noScaffold) return;
    const W = S.W, P = S.P, [s0, s1] = S.strike;
    let tallest = 3;
    for (const m of P.members) if (m.on !== -1) tallest = Math.max(tallest, m.a[1], m.b[1]);
    // Masses on a roof are scaffolded once that roof is there.
    const clock = (m) => {
      const y = Math.min(m.a[1], m.b[1]);
      const Z = S.zones.find((T) => T.top && T.closed && y > T.top - 0.3 && inside(T, m.a[0], m.a[2], 2));
      if (Z) return mix(Z.closed - 0.03, END - 0.08, clamp((y - Z.top) / Math.max(2, tallest - Z.top), 0, 1));
      return S.clock(Math.max(BASE, y));
    };
    P.members.forEach((m, i) => {
      if (m.on === -1) return;
      const board = m.r > 0.2;
      if (m.r === 0.05) return; // transoms hide under the boards
      const y = Math.max(m.a[1], m.b[1]);
      const on = clamp(clock(m) - 0.07 + hash(i) * 0.015, 0.04, END - 0.1);
      const down = 1 - clamp(y / tallest, 0, 1), span = 0.035;
      const off = Math.max(on + 0.06, Math.min(0.985 - span, s0 + down * (s1 - s0 - span) * (0.85 + 0.15 * hash(i + 7))));
      W.when(on, span, Math.min(off, 0.985 - span), span);
      if (board) {
        W.use(WOOD, COL.wood, 0.3).beam(m.a, m.b, m.r * 1.2, 0.07, { stout: true });
        // The odd load left on the boards.
        if (hash(i * 2.3) < 0.12 && off - on > 0.2) {
          const x = (m.a[0] + m.b[0]) / 2, z = (m.a[2] + m.b[2]) / 2;
          W.when(on + 0.05, 0.03, on + (off - on) * 0.7, 0.03).use(BLOCK, COL.block).box(x, m.a[1] + 0.06, z, 0.7, 0.5, 0.7);
        }
      } else if (m.r === 0.045 && m.h === 0.05) W.use(WOOD, COL.ochre, 0.2).beam(m.a, m.b, 0.065, 0.07);
      else W.use(STEEL, COL.pole, 0.2).beam(m.a, m.b, 0.075, 0.075);
    });
  }

  /** Stores on whatever slab is left open. */
  function yardStores(S) {
    const W = S.W, want = S.hx > 6 ? 5 : 0;
    let n = 0;
    const low = S.all.filter((q) => !onSlab(q) && q.y0 < BASE + 1.5 && Math.max(q.w, q.d) > 0.8);
    for (let t = 0; t < 80 && n < want; t++) {
      const x = (hash(t * 3.3 + S.hx) * 2 - 1) * (S.hx - 1.8), z = (hash(t * 7.1 + S.hz + 1) * 2 - 1) * (S.hz - 1.8);
      if (S.zones.some((Z) => inside(Z, x, z, 2.6)) || low.some((q) => inside(q, x, z, 1.6))) continue;
      if (S.taken.some((s) => Math.hypot(s[0] - x, s[1] - z) < 4)) continue;
      S.taken.push([x, z]);
      store(W, n * 2 + 1 + (n > 2 ? 1 : 0), x, BASE, z, hash(t) < 0.5, -0.05, 0.7 + n * 0.05);
      n++;
    }
  }

  // ---------- cutting ----------

  function Cutter(o, m, mat) {
    this.o = o; this.m = m; this.g0 = o.geometry; this.m0 = o.material; this.m1 = mat;
    this.g = new THREE.BufferGeometry();
    this.list = m.sorted.map((A) => {
      const out = new THREE.BufferAttribute(new Float32Array(m.cap * A.w), A.w).setUsage(THREE.DynamicDrawUsage);
      this.g.setAttribute(A.name, out);
      return { w: A.w, s: A.s, pre: A.d, d: out.array, out, pos: A.name === 'position' };
    });
    this.g.boundingSphere = m.g.boundingSphere.clone();
    this.g.setDrawRange(0, 0);
    this.done = 0; this.next = 0; this.live = []; this.at = -1e9; this.n = 0;
  }
  Cutter.prototype.copy = function (v) {
    const n = this.n++;
    for (const l of this.list) { const w = l.w; for (let e = 0; e < w; e++) l.d[n * w + e] = l.s[v * w + e]; }
  };
  Cutter.prototype.lerp = function (u, v, t) {
    const n = this.n++;
    for (const l of this.list) { const w = l.w; for (let e = 0; e < w; e++) { const a = l.s[u * w + e]; l.d[n * w + e] = a + (l.s[v * w + e] - a) * t; } }
  };
  Cutter.prototype.cut = function (p) {
    const m = this.m;
    if (this.at > m.last && p >= this.at) return;
    if (p < this.at) { this.done = 0; this.next = 0; this.live = []; }
    this.at = p;
    const from = this.done;
    while (this.done < m.n && m.hi[m.byHi[this.done]] <= p) this.done++;
    if (this.done > from) for (const l of this.list) { const k = 3 * l.w; l.d.set(l.pre.subarray(from * k, this.done * k), from * k); }
    this.n = this.done * 3;
    while (this.next < m.n && m.lo[m.byLo[this.next]] < p) this.live.push(m.byLo[this.next++]);
    this.live = this.live.filter((k) => m.hi[k] > p);
    const T = m.T, lv = m.ramps.map((f) => f.inv(p));
    for (const k of this.live) {
      if (this.n + 6 > m.cap) break;
      const v0 = k * 3;
      if (m.gi[k] >= 0) {
        // Set down in place: spreads out, then rises to its height.
        const G = m.grows[m.gi[k]], f = (p - G.t0) / (G.t1 - G.t0), sy = smooth(0, 1, f), sx = 0.35 + 0.65 * smooth(0, 0.6, f);
        for (let c = 0; c < 3; c++) {
          const n = this.n; this.copy(v0 + c);
          for (const l of this.list) if (l.pos) { const d = l.d, i = n * 3; d[i] = G.x + (d[i] - G.x) * sx; d[i + 1] = G.y + (d[i + 1] - G.y) * sy; d[i + 2] = G.z + (d[i + 2] - G.z) * sx; }
        }
        continue;
      }
      const c = m.ri[k] >= 0 ? lv[m.ri[k]] : p;
      const d0 = T[v0] - c, d1 = T[v0 + 1] - c, d2 = T[v0 + 2] - c, inside3 = (d0 < 0) + (d1 < 0) + (d2 < 0);
      if (inside3 === 0 || inside3 === 3) continue;
      const lone = inside3 === 1, d = [d0, d1, d2];
      const i = (d0 < 0) === lone ? 0 : (d1 < 0) === lone ? 1 : 2, j = (i + 1) % 3, l = (i + 2) % 3;
      const tj = d[i] / (d[i] - d[j]), tl = d[i] / (d[i] - d[l]);
      if (lone) { this.copy(v0 + i); this.lerp(v0 + i, v0 + j, tj); this.lerp(v0 + i, v0 + l, tl); }
      else { this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + j); this.copy(v0 + l); this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + l); this.lerp(v0 + i, v0 + l, tl); }
    }
    for (const l of this.list) K.send(l.out, from * 3, this.n);
    this.g.setDrawRange(0, this.n);
  };

  // ---------- a site ----------

  function open(b, v, S) {
    const t0 = performance.now(), obj = v.obj, R = D.AirRoofs;
    const A = { S, b, v, obj, home: obj.parent, cutters: [], lamps: [], movers: [], on: false, p: -1, wait: 0, lit: false };
    for (const m of S.meshes) {
      let o = obj; for (const i of m.path) o = o && o.children[i];
      if (!o || !o.isMesh) continue;
      A.cutters.push(new Cutter(o, m, R && R.skin && !R.off ? R.skin(THREE, o.material) : o.material));
    }
    obj.traverse((o) => { if (o.isMesh && o.material.isMeshBasicMaterial && o.visible) A.lamps.push(o); });
    for (const c of (v.parts && v.parts.movers) || []) A.movers.push({ c, r: c.rotation.y, z: c.position.z });
    A.kit = makeKit().pair();
    const mesh = (A.mesh = new THREE.Mesh(S.works, A.kit.m));
    mesh.customDepthMaterial = A.kit.d;
    mesh.name = 'air-site';
    mesh.castShadow = v.shadow !== false; mesh.receiveShadow = true;
    obj.add(mesh);
    A.hook = () => show(A, obj.parent === A.home && !api.off);
    obj.addEventListener('added', A.hook);
    v.airSite = A;
    sites.add(A);
    show(A, !api.off);
    stats.opened++; stats.openMs += performance.now() - t0;
    return A;
  }

  function show(A, on) {
    if (A.on === on) return;
    A.on = on;
    for (const c of A.cutters) { c.o.geometry = on ? c.g : c.g0; c.o.material = on ? c.m1 : c.m0; }
    for (const o of A.lamps) o.visible = !on || A.lit;
    if (on) { if (!A.mesh.parent) A.obj.add(A.mesh); pose(A); }
    else { A.mesh.removeFromParent(); for (const M of A.movers) { M.c.rotation.y = M.r; M.c.position.z = M.z; } }
  }

  /** Machinery waits where it will be when it starts. */
  function pose(A) {
    if (!A.movers.length || !C || !C.state || !D.FPModels.animate) return;
    if (D.AirMachinery && D.AirMachinery.wait(A)) return;
    const pw = C.game.power && C.game.power[A.b.owner];
    if (pw && pw.ratio < 0.5) return;
    D.FPModels.animate(A.v.parts, C.state.time + A.b.id * 1.7);
  }

  function free(A) { for (const c of A.cutters) c.g.dispose(); A.kit.m.dispose(); A.kit.d.dispose(); }
  function forget(A) { A.obj.removeEventListener('added', A.hook); sites.delete(A); delete A.v.airSite; }
  function close(A) {
    if (D.AirMachinery) D.AirMachinery.hand(A);
    forget(A);
    show(A, false);
    A.mesh.removeFromParent();
    free(A);
  }

  function advance(A, p, dt, dist) {
    A.kit.uP.value = p;
    const lit = p >= LIT;
    if (lit !== A.lit) { A.lit = lit; if (A.on) for (const o of A.lamps) o.visible = lit; }
    A.wait -= dt;
    if (A.p >= 0 && (p === A.p || (A.wait > 0 && Math.abs(p - A.p) < 0.05) || (C.budget <= 0 && A.wait > -0.5))) return;
    const t0 = performance.now();
    for (const c of A.cutters) c.cut(p);
    A.p = p;
    const ms = performance.now() - t0;
    C.budget -= ms; stats.cuts++; stats.cutMs += ms; if (stats.cuts > 20) stats.cutWorst = Math.max(stats.cutWorst, ms);
    A.wait = (dist < 120 ? 0.04 : dist < 300 ? 0.1 : 0.4) * (1 + sites.size / 10);
  }

  // The materials a finished building wears, so that the first site waits for no shader.
  const WORN = ['refinery', 'radar'];
  function wear(kt, game, type) {
    if (!D.AirRoofs || !D.AirRoofs.skin || !D.FPModels) return;
    const owner = D.Game && D.Game.me ? D.Game.me(game) : 'player';
    const def = D.config && D.config.buildings && D.config.buildings[type];
    if (!def) return;
    D.FPModels.building(type, owner, def.tileW, def.tileH).traverse((o) => {
      if (!o.isMesh || kt.seen.has(o.material)) return;
      kt.seen.add(o.material);
      const m = new THREE.Mesh(o.geometry, D.AirRoofs.skin(THREE, o.material));
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.scale.setScalar(1e-4);
      kt.probe.add(m);
    });
  }
  let foreseen = null, foreAt = 0;

  const api = {
    stats, off: false,
    /** Gather ahead of a flight the stand-ins whose shaders its first frame links. True once done. */
    prepare(three, game) {
      if (C || !D.FPSite || !D.FPSite.kit) return true;
      THREE = three;
      if (foreseen !== game) (foreseen = game), (foreAt = 0);
      if (foreAt > WORN.length) return true;
      try {
        const kt = makeKit();
        if (foreAt) wear(kt, game, WORN[foreAt - 1]);
        foreAt++;
        return foreAt > WORN.length;
      } catch (e) { api.prepare = null; return true; }
    },
    probe: () => (kit ? kit.probe.children.map((o) => [o.geometry, o.material, o]) : []),
    /** ctx: { game, scene, camera, state, views }. */
    enter(three, ctx) {
      THREE = three;
      if (!D.FPSite || !D.FPSite.kit) return;
      K = D.FPSite.kit;
      C = Object.assign({ budget: 1.5, age: 0, opened: 0 }, ctx);
      try {
        const kt = makeKit();
        for (const type of WORN) wear(kt, C.game, type);
        for (const m of kt.probe.children) {
          m.visible = true;
          m.onAfterRender = (r, sc) => { if (!(D.FPPrelink && D.FPPrelink.walking) && !sc.overrideMaterial) m.visible = false; };
        }
        kt.probe.position.set(0, -200, 0);
        C.scene.add(kt.probe);
      } catch (e) { console.warn('air site warm-up skipped', e); }
    },
    /** Once a frame, before buildings are synced: finished sites hand their models back. */
    begin(dt) {
      if (!C) return;
      C.budget = 1.5; C.age += dt; C.opened = 0;
      const cam = C.camera;
      kit && kit.U.uEye.value.set(cam.position.x, cam.position.y, cam.position.z, 0.0011 * ((cam.fov || 65) / 65));
      for (const A of sites) if (A.b.buildProgress >= 1) close(A);
    },
    /** Each frame for every building in sight. */
    sync(b, v, dt) {
      if (!C) return;
      let A = v.airSite;
      if (b.buildProgress >= 1) { if (A) close(A); return; }
      if (A === undefined) {
        if (v.site || v.airRoof !== undefined) return;
        // A few milliseconds of planning a frame once the flight is under way.
        const t0 = performance.now(), before = stats.planned;
        if (C.opened > 6 && C.age > 1 && b.type !== 'concrete') return;
        const S = planOf(b, v.obj);
        if (stats.planned > before) C.opened += performance.now() - t0;
        if (!S) { v.airSite = null; return; }
        try { A = open(b, v, S); } catch (e) { console.warn('air site skipped', e); v.airSite = null; return; }
      }
      if (!A || !A.on) return;
      const c = C.camera.position, o = v.obj.position;
      v.obj.scale.y = 1;
      advance(A, clamp(b.buildProgress, 0, 1), dt, Math.hypot(o.x - c.x, o.y - c.y, o.z - c.z));
      pose(A);
    },
    /** A building is gone. `fall` brings it down; a half-built one falls as it stands. */
    fall(v, fall) {
      const A = v.airSite;
      if (!A) { if (A === null) delete v.airSite; return fall(v); }
      const built = clamp(0.1 + (0.85 * A.p) / END, 0.1, 0.95);
      forget(A);
      // Measured whole, then brought down as it stood.
      show(A, false);
      if (D.AirMachinery) D.AirMachinery.wait(A);
      for (const c of A.cutters) { c.o.geometry = c.m.g; c.o.material = c.m1; }
      const was = v.rubble;
      let held = false;
      const stand = { cutters: [], dark: [], obj: A.obj, v, built, lent: true, onAdd() {},
        W: { mesh: { set visible(on) { if (on && !held) { held = true; A.on = false; show(A, true); for (const o of A.lamps) o.visible = false; } } }, g: { dispose: () => free(A) } } };
      v.site = stand;
      let ok = false;
      try { ok = fall(v); } finally {
        v.site = null; delete v.site;
        if (!ok) { if (!held) for (const c of A.cutters) { c.o.geometry = c.g0; c.o.material = c.m0; } show(A, false); free(A); v.rubble = was; }
      }
      return ok;
    },
    leave() {
      for (const A of Array.from(sites)) close(A);
      if (C && C.views) for (const v of C.views.values()) if (v.airSite === null) delete v.airSite;
      if (kit) kit.probe.removeFromParent();
      C = null;
    },
    count: () => sites.size,
    list: () => Array.from(sites),
    /** For comparison with the old squash. */
    toggle(on) {
      api.off = !on;
      for (const A of sites) { A.hook(); A.obj.scale.y = on ? 1 : Math.max(0.08, A.b.buildProgress); }
    },
  };
  D.AirSite = api;
})(typeof window !== 'undefined' ? window : globalThis);
