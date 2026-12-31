/* global Dune2 */
/**
 * Buildings going up as seen from the tank, at eye level and up close.
 *
 * The order of work follows js/fp/airsite.js: a foundation poured over reinforcement,
 * frames ahead of walls storey by storey, steel halls, open tanks and ribbed huts.
 * Here it is made for the view from the side: cast concrete with the marks of its
 * formwork, sawn timber, rolled steel sections and tied reinforcement; scaffolding
 * with separate boards, toe boards, guard rails, braces and ladders; the inside of
 * every open shell; and members that are slid or set into place whole.
 *
 * The structure is cut from the geometry the finished building wears on the ground
 * (js/fp/dress.js, js/fp/works.js), so fittings and turret heads go in piece by piece
 * and nothing changes when the work is done. The works of a site are moved on the CPU,
 * a few pieces at a time, so that shadows and occlusion see what the eye sees.
 *
 * js/fp/site.js keeps its own site underneath, which the tactical inset still draws.
 * Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null, K = null, C = null, kit = null;

  const BASE = 0.8, TAU = Math.PI * 2;
  const END = 0.93;      // the structure and its fittings are complete
  const LIT = 0.95;      // lights come on
  const WHOLE = 0.94;    // from here the finished geometry itself is drawn
  const REACH = 320;     // as js/fp/dress.js
  const plans = new Map(), layouts = new Map();
  const sites = new Set();
  const sharing = new Map();
  const stats = { planned: 0, planMs: 0, planWorst: 0, aheadWorst: 0, opened: 0, openMs: 0, cuts: 0, cutMs: 0, cutWorst: 0, tris: 0, upgrades: 0 };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

  // ---------- surfaces ----------

  const CONC = 0, WOOD = 1, MAT = 2, STEEL = 3, BLOCK = 4, EARTH = 5, TARP = 6, BED = 7, PLY = 8, SHEET = 9, PLAIN = 10, BAR = 11, TUBE = 12, INNER = 13;
  const COL = {
    conc: [0.35, 0.325, 0.29], fresh: [0.3, 0.29, 0.275], floor: [0.3, 0.285, 0.26], wood: [0.38, 0.265, 0.16], ply: [0.42, 0.31, 0.2],
    pole: [0.3, 0.3, 0.29], bar: [0.16, 0.085, 0.05], primer: [0.2, 0.105, 0.075], iron: [0.17, 0.17, 0.17], galv: [0.38, 0.38, 0.37],
    block: [0.38, 0.355, 0.32], earth: [0.32, 0.25, 0.18], gravel: [0.3, 0.28, 0.25], tarp: [0.17, 0.2, 0.13], tarp2: [0.36, 0.3, 0.2],
    ochre: [0.42, 0.28, 0.08], sheet: [0.32, 0.33, 0.33],
  };

  /** Sawn timber, tiling: r grain, g broad figure, b checks and knots. Grain runs along x. */
  let woodJob = null;
  function woodTexture() {
    if (!woodJob) woodJob = wooding();
    let s;
    do s = woodJob.next(); while (!s.done);
    woodJob = null;
    return s.value;
  }
  function* wooding() {
    const N = 256, data = new Uint8Array(N * N * 4);
    let s = 12345; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    const lattice = (nx, ny) => { const L = new Float32Array(nx * ny); for (let i = 0; i < L.length; i++) L[i] = rnd(); return (x, y) => {
      const fx = x * nx, fy = y * ny, ix = Math.floor(fx), iy = Math.floor(fy); let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const x0 = ((ix % nx) + nx) % nx, y0 = ((iy % ny) + ny) % ny, x1 = (x0 + 1) % nx, y1 = (y0 + 1) % ny;
      return mix(mix(L[y0 * nx + x0], L[y0 * nx + x1], u), mix(L[y1 * nx + x0], L[y1 * nx + x1], u), v);
    }; };
    const warp = lattice(3, 4), warp2 = lattice(6, 8), fine = lattice(8, 128), fine2 = lattice(16, 64), broad = lattice(2, 6), check = lattice(5, 96), gate = lattice(4, 16);
    const knots = [[0.2, 0.3], [0.65, 0.75], [0.85, 0.15], [0.42, 0.9]];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (i === 0 && !(j & 15)) yield;
      const x = i / N, y = j / N;
      let w = (warp(x, y) - 0.5) * 0.12 + (warp2(x, y) - 0.5) * 0.03, knot = 0;
      for (const [kx, ky] of knots) {
        let dx = x - kx, dy = y - ky; dx -= Math.round(dx); dy -= Math.round(dy);
        const r = Math.hypot(dx * 0.6, dy);
        w += (dy > 0 ? -1 : 1) * 0.05 * Math.exp(-r * 14);
        knot = Math.max(knot, 1 - smooth(0.012, 0.03, r));
      }
      const ring = (y + w) * 22, f = ring - Math.floor(ring);
      const late = smooth(0.55, 0.9, f) * (1 - smooth(0.9, 1, f));
      const g = clamp(0.62 - late * 0.3 + (fine(x, y + w) - 0.5) * 0.35 + (fine2(x, y + w) - 0.5) * 0.2, 0, 1);
      const c = Math.max(knot, smooth(0.78, 0.86, check(x, y + w * 0.5)) * smooth(0.5, 0.7, gate(x, y)));
      const o = (j * N + i) * 4;
      data[o] = g * 255; data[o + 1] = clamp(broad(x, y + w) * 0.7 + warp2(x, y) * 0.3, 0, 1) * 255; data[o + 2] = c * 255; data[o + 3] = 255;
    }
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }

  const VPARS = `
    attribute vec4 aK; attribute vec3 aO; uniform float uPx;
    varying vec3 vS; varying vec3 vSN; varying vec4 vSK; varying vec2 vQ; varying float vThin;`;
  const VBODY = `
    vec3 transformed = position;
    vThin = 0.0;
    if (aK.z > 0.0) {
      // Fine members keep about a pixel and a half of width as they recede.
      float d = distance((modelMatrix * vec4(position, 1.0)).xyz, cameraPosition);
      float k = clamp(d * uPx / aK.z, 1.0, 3.0);
      transformed += aO * (k - 1.0);
      vThin = 1.0 - 1.0 / k;
    }
    vS = position; vSN = objectNormal; vSK = aK; vQ = uv;`;

  const FPARS = `
    uniform sampler2D tCast; uniform sampler2D tWear; uniform sampler2D tGrain; uniform sampler2D tWood; uniform sampler2D tGrit;
    varying vec3 vS; varying vec3 vSN; varying vec4 vSK; varying vec2 vQ; varying float vThin;
    float sR = 0.85; float sM = 0.0; float sAO = 1.0; vec3 sTilt = vec3(0.0);
    float sh1(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float sn(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(sh1(i), sh1(i + vec2(1,0)), f.x), mix(sh1(i + vec2(0,1)), sh1(i + vec2(1,1)), f.x), f.y); }
    // Share of a pixel covered by lines of width w (in periods) every period, filtered.
    float sGrid(float x, float w, float px){
      px = max(px, 1e-4);
      vec2 e = vec2(x - px * 0.5, x + px * 0.5) + w * 0.5;
      vec2 i = floor(e) * w + min(fract(e), w);
      return clamp((i.y - i.x) / px, 0.0, 1.0);
    }
    float sMesh(vec2 q, float pitch, float w, vec2 px){ float a = sGrid(q.x / pitch, w, px.x / pitch), b = sGrid(q.y / pitch, w, px.y / pitch); return a + b - a * b; }
    float sDot(vec2 q, vec2 pitch, float r, float px){
      vec2 c = (fract(q / pitch) - 0.5) * pitch; float s = max(px, 0.003);
      return (1.0 - smoothstep(r - s, r + s, length(c))) * min(1.0, (r * r * 4.0) / (r * r * 4.0 + s * s));
    }`;

  const FBODY = `
    {
      vec2 q = vQ; vec2 gx = dFdx(q), gy = dFdy(q);
      vec2 px = max(abs(gx) + abs(gy), vec2(0.0015)); float pm = max(px.x, px.y);
      float mid = 1.0 - smoothstep(0.02, 0.08, pm), near = 1.0 - smoothstep(0.006, 0.025, pm), far = 1.0 - smoothstep(0.08, 0.3, pm);
      int kind = int(vSK.x + 0.5); float seed = vSK.y, edge = vSK.w;
      vec3 N = normalize(vSN);
      vec3 dpx = dFdx(vS), dpy = dFdy(vS);
      float det = gx.x * gy.y - gy.x * gx.y; det = abs(det) < 1e-12 ? 1e-12 : det;
      vec3 T = (dpx * gy.y - dpy * gx.y) / det, B = (dpy * gx.x - dpx * gy.x) / det;
      T -= N * dot(T, N); B -= N * dot(B, N);
      T = dot(T, T) > 1e-10 ? normalize(T) : vec3(0.0); B = dot(B, B) > 1e-10 ? normalize(B) : vec3(0.0);
      float side = 1.0 - smoothstep(0.4, 0.8, abs(N.y)), up = smoothstep(0.5, 0.9, N.y);
      vec2 w2 = abs(N.y) > 0.6 ? vS.xz : vec2(abs(N.x) > abs(N.z) ? vS.z : vS.x, vS.y);
      vec3 base = diffuseColor.rgb, col = base;
      vec2 so = vec2(seed * 7.31, seed * 3.17);
      vec3 wr = texture2D(tWear, w2 * 0.13 + so).rgb;
      vec3 wf = texture2D(tWear, w2 * 0.41 + so.yx).rgb;
      float big = clamp(0.5 + (wr.b - 0.5) * 0.8 + (sn(w2 * 0.4 + 3.1) - 0.5) * 0.6, 0.0, 1.0);
      vec3 gr = texture2D(tGrain, w2 * 0.7 + so).rgb - 0.5;
      vec3 rust = mix(vec3(0.2, 0.1, 0.055), vec3(0.11, 0.06, 0.035), clamp(0.5 + gr.b * 2.0 + wf.b - 0.5, 0.0, 1.0));
      vec2 nb = vec2(0.0);
      float dust = 1.0;
      // Distance in from the arris of a member, where known.
      float arris = edge > 0.0 ? (1.0 - abs(edge * 2.0 - 1.0)) : 1.0;
      if (kind == 0 || kind == 13) {
        // Board-marked concrete: lifts of formwork, tie holes, blowholes and damp patches.
        vec3 cA = texture2D(tCast, w2 * 0.33 + so).rgb - 0.5;
        col *= 1.12 * (0.86 + big * 0.3) * clamp(1.0 + cA.b * 1.5 + gr.b * 0.5 * near + (wf.b - 0.5) * 0.4, 0.6, 1.4);
        nb = (cA.rg * 1.6 + gr.rg * 0.5 * near) * (0.4 + 0.6 * mid);
        sR = clamp(0.88 + cA.b * 0.5, 0.7, 1.0);
        if (kind == 0) {
          float bw = 0.2, row = floor(w2.y / bw), t = sh1(vec2(row, floor(seed * 50.0)));
          float mark = textureGrad(tWood, vec2(w2.x * 0.3 + t, w2.y * 1.3 + t), gx * vec2(0.3, 1.3), gy * vec2(0.3, 1.3)).r - 0.5;
          float k = side * mid;
          col *= 1.0 + ((t - 0.5) * 0.1 + mark * 0.25) * k;
          float seam = sGrid(w2.y / bw, 0.05, pm / bw) * side;
          col *= 1.0 - seam * 0.16;
          vec2 panel = vec2(2.4, 1.2);
          float joint = max(sGrid(w2.x / panel.x, 0.006, pm / panel.x), sGrid(w2.y / panel.y, 0.012, pm / panel.y));
          col *= 1.0 - joint * 0.3;
          float tie = sDot(w2, vec2(0.6, 0.6), 0.022, pm) * side;
          col *= 1.0 - tie * 0.6;
          // Grout runs and damp.
          float run = texture2D(tWear, vec2(w2.x * 0.2 + so.x, w2.y * 0.02)).r;
          col *= 1.0 - smoothstep(0.3, 0.8, run) * 0.14 * side;
          float damp = smoothstep(0.55, 0.8, big + (wf.b - 0.5) * 0.5);
          col *= 1.0 - damp * 0.14; sR -= damp * 0.25;
        } else { col *= 0.95; dust = 0.0; sAO = 0.8; }
      } else if (kind == 1 || kind == 8 || kind == 2) {
        vec2 tq = q; float t = seed, gap = 0.0;
        if (kind == 1 && edge <= 0.0) {
          float bw = 0.22, row = floor(q.y / bw), len = 2.4, off = sh1(vec2(row, 3.0)) * len;
          t = sh1(vec2(floor((q.x + off) / len), row));
          gap = max(sGrid(q.y / bw, 0.06, px.y / bw), sGrid((q.x + off) / len, 0.006, px.x / len));
          col *= mix(1.0, 0.8 + t * 0.4, 0.4 + 0.6 * far);
        } else if (kind != 1) {
          vec2 s = vec2(2.4, 1.2); vec2 r = q / s; r.x += mod(floor(r.y), 2.0) * 0.5;
          t = sh1(floor(r));
          gap = max(sGrid(r.x, 0.006, px.x / s.x), sGrid(r.y, 0.012, px.y / s.y));
          col *= 0.86 + t * 0.28;
        }
        vec2 sc = kind == 1 ? vec2(0.45, 1.6) : vec2(0.35, 0.7);
        vec3 wd = textureGrad(tWood, tq * sc + vec2(t * 5.3, t * 2.9), gx * sc, gy * sc).rgb;
        float k = kind == 1 ? 1.0 : 0.6;
        col *= 1.0 + ((wd.r - 0.52) * 1.1 + (wd.g - 0.5) * 0.5) * k;
        col = mix(col, col * vec3(0.8, 0.68, 0.58), (1.0 - wd.r) * 0.5 * k);
        col *= 1.0 - wd.b * 0.55 * k;
        // Weathered grey and splashed with cement.
        float grey = smoothstep(0.45, 0.8, big + (wd.g - 0.5) * 0.6);
        col = mix(col, vec3(dot(col, vec3(0.333))) * vec3(1.08, 1.0, 0.92), grey * 0.4);
        float cem = smoothstep(0.72, 0.9, wf.g + (big - 0.5) * 0.4) * (kind == 1 ? 0.35 : 0.6);
        col = mix(col, vec3(0.36, 0.34, 0.31), cem);
        col *= 1.0 - gap * 0.6;
        nb = vec2(0.0, (wd.r - 0.52) * 0.8 * mid);
        sR = 0.82 + (wd.r - 0.5) * 0.2;
        if (edge > 0.0) { float e = 1.0 - smoothstep(0.0, 0.18, arris); col *= 1.0 - e * 0.15 * mid; nb.y += sign(edge - 0.5) * e * 0.5 * mid; }
        if (kind == 2) {
          float m = sMesh(q, 0.3, 0.1, px), m2 = sMesh(q + 0.05, 0.3, 0.14, px);
          col *= 1.0 - m2 * 0.35; col = mix(col, rust, m);
        }
      } else if (kind == 7) {
        vec3 gv = texture2D(tGrit, w2 * 0.5).rgb;
        col *= 0.8 + big * 0.4 + (dot(gv, vec3(0.333)) - 0.25) * 1.5 + gr.b;
        float m = sMesh(q, 0.35, 0.1, px), m2 = sMesh(q + 0.06, 0.35, 0.14, px);
        col *= 1.0 - m2 * 0.35; col = mix(col, rust, m);
        sR = 0.95; nb = gr.rg; dust = 0.3;
      } else if (kind == 3) {
        // Rolled steel in primer or mill scale, scuffed and blooming with rust.
        col *= 0.88 + big * 0.26 + gr.b * 0.35 + (wf.b - 0.5) * 0.3;
        float rr = smoothstep(0.62, 0.85, wf.g * 0.7 + (big - 0.5) * 0.6 + (1.0 - smoothstep(0.0, 0.25, arris)) * 0.2);
        col = mix(col, rust, rr * 0.6);
        float scuff = smoothstep(0.6, 0.8, textureGrad(tGrain, vec2(q.x * 0.1, q.y * 2.0) + so, gx * vec2(0.1, 2.0), gy * vec2(0.1, 2.0)).b) * mid;
        col = mix(col, vec3(0.4, 0.39, 0.37), scuff * 0.25);
        sR = mix(0.5 + gr.b * 0.3, 0.9, rr); sM = mix(0.35, 0.0, rr);
        // Splice plates with bolts.
        float sp = sGrid(q.x / 3.0, 0.1, px.x / 3.0);
        float bolt = sDot(vec2(q.x, q.y), vec2(0.12, 0.12), 0.018, pm) * step(abs(fract(q.x / 3.0 + 0.5) - 0.5), 0.045);
        col *= 1.0 - sp * 0.06 - bolt * 0.3;
        if (edge > 0.0) nb.y += sign(edge - 0.5) * (1.0 - smoothstep(0.0, 0.15, arris)) * 0.6 * mid;
        dust = 0.6;
      } else if (kind == 11) {
        // Ribbed reinforcing bar.
        float rib = sGrid((q.x + q.y * 0.6) / 0.03, 0.4, px.x / 0.03);
        col = mix(col, rust, 0.55 + (wf.b - 0.5)) * (0.8 + rib * 0.4) * (0.85 + big * 0.3);
        sR = 0.75; sM = 0.3; dust = 0.2;
      } else if (kind == 12) {
        // Galvanised scaffold tube, rounded in the shading, with couplers.
        float e = edge > 0.0 ? edge * 2.0 - 1.0 : 0.0;
        nb.y = e * 0.9;
        float zinc = sn(q * vec2(9.0, 30.0)) * mid;
        col *= 0.85 + big * 0.3 + (zinc - 0.5 * mid) * 0.15;
        float rr = smoothstep(0.7, 0.9, wf.g + (big - 0.5) * 0.5);
        col = mix(col, rust, rr * 0.5);
        col *= 1.0 - abs(e) * 0.25;
        sR = 0.45 + rr * 0.4; sM = 0.55 * (1.0 - rr); dust = 0.4;
      } else if (kind == 4) {
        vec2 s = vec2(0.44, 0.22); vec2 r = q / s; r.x += mod(floor(r.y), 2.0) * 0.5;
        float t = sh1(floor(r) + so);
        vec3 cA = texture2D(tGrain, w2 * 1.3 + t).rgb - 0.5;
        col *= mix(1.0, 0.86 + t * 0.28, far) * (0.9 + big * 0.2 + cA.b * 0.9 + gr.b * 0.5);
        float j = max(sGrid(r.x, 0.03, px.x / s.x), sGrid(r.y, 0.06, px.y / s.y));
        col = mix(col, col * 0.62, j);
        vec2 c = (fract(r) - 0.5) * 2.0;
        nb = (cA.rg * 1.2 + c * smoothstep(0.8, 1.0, abs(c)) * 0.5) * mid;
        sR = 0.95;
      } else if (kind == 5) {
        vec3 gv = texture2D(tGrit, w2 * 0.6).rgb;
        float l = dot(gv, vec3(0.333));
        col *= clamp(0.75 + big * 0.4 + (l - 0.22) * 2.4 + gr.b * 1.2, 0.5, 1.6);
        sR = 1.0; nb = gr.rg * 1.6; dust = 0.3;
      } else if (kind == 6) {
        float f1 = sn(q * vec2(2.5, 1.2) + so), f2 = sn(q * vec2(7.0, 3.0) + so);
        float fold = f1 + (f2 - 0.5) * 0.4 * mid;
        col *= 0.72 + fold * 0.55 + gr.b * 0.3;
        col *= 1.0 - sGrid(q.x / 0.9, 0.03, px.x / 0.9) * 0.55;
        sR = 0.8; nb = vec2(f1 - 0.5, f2 - 0.5) * 0.8;
      } else if (kind == 9) {
        float k = 1.0 - smoothstep(0.02, 0.06, px.x);
        float ph = q.x * 6.2832 / 0.15;
        col *= (0.9 + big * 0.2) * (1.0 + sin(ph) * 0.1 * k);
        col *= 1.0 - sGrid(q.x / 1.05, 0.02, px.x / 1.05) * 0.4;
        float rr = smoothstep(0.7, 0.9, wf.g + (big - 0.5) * 0.4);
        col = mix(col, rust, rr * 0.4);
        nb.x = cos(ph) * 0.6 * k;
        sR = 0.5; sM = 0.4; dust = 0.5;
      } else {
        col *= 0.9 + big * 0.2 + gr.b * 0.4;
      }
      // Dust splashed up from the slab and settled on what faces the sky.
      vec3 sandC = vec3(0.46, 0.335, 0.21) * (0.9 + (big - 0.5) * 0.3 + gr.b * 0.5);
      float h = vS.y - 0.8;
      float film = up * (0.08 + 0.3 * smoothstep(0.45, 0.8, big + (wf.b - 0.5) * 0.5)) + side * (1.0 - smoothstep(0.0, 1.2 + big, h)) * 0.3;
      film = clamp(film * dust, 0.0, 0.7);
      col = mix(col, sandC, film);
      sR = mix(sR, 0.95, film); sM *= 1.0 - film;
      sR = max(sR, mix(0.7, 0.3, mid));
      col = mix(col, vec3(0.32, 0.27, 0.22), vThin * 0.4);
      sAO *= mix(1.0, 0.75, smoothstep(0.3, 0.9, -N.y));
      sTilt = (T * nb.x + B * nb.y) * (1.0 - vThin);
      diffuseColor.rgb = max(col, 0.0);
    }`;

  function makeKit() {
    if (kit) return kit;
    const X = (D.FPAssets && D.FPAssets.tex) || {};
    const tex = (s, k) => (X[s] && X[s][k]) || null;
    const blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;
    const U = {
      uPx: { value: 0.0012 },
      tCast: { value: tex('bldgcast', 'nor') || tex('ww1detail', 'nor') || blank },
      tWear: { value: tex('bldgwear', 'arm') || blank },
      tGrain: { value: tex('bldgwear', 'nor') || tex('ww1detail', 'nor') || blank },
      tGrit: { value: tex('gravel', 'diff') || tex('dsand', 'diff') || blank },
      tWood: { value: woodTexture() },
    };
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + VPARS).replace('#include <begin_vertex>', VBODY);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + FPARS)
        .replace('#include <color_fragment>', '#include <color_fragment>' + FBODY)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(sR, 0.05, 1.0);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sM;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * sTilt);')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * sAO + diffuseColor.rgb * 0.05;
          reflectedLight.indirectSpecular *= sAO * 0.9;
          reflectedLight.directSpecular = min(reflectedLight.directSpecular * 0.7, vec3(2.5));`);
    };
    m.customProgramCacheKey = () => 'ground-site';
    m.name = 'ground-site';
    const g = new THREE.BufferGeometry();
    for (const [k, n] of ATTR) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), n));
    const probe = new THREE.Mesh(g, m);
    probe.castShadow = probe.receiveShadow = true;
    probe.name = 'ground-site-probe';
    return (kit = { U, m, probe });
  }

  // ---------- laying out the works ----------

  const ATTR = [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['aK', 4], ['aO', 3]];
  const CUT = 0, SLIDE = 1, SET = 2, SHRINK = 3;

  function Works() {
    this.p = []; this.n = []; this.c = []; this.uv = []; this.k = []; this.o = []; this.s = [];
    this.pieces = []; this.count = 0; this.T = [-1, 0.01, 2, 0.01]; this.kind = CONC; this.col = COL.conc; this.seed = 0; this.mode = -1; this.cur = null; this.drop = null;
  }
  /** Timing of what follows: in over [on, on+span], out over [off, off+span2]. */
  Works.prototype.when = function (on, span, off, span2, linear) {
    span = Math.max(span, 0.002);
    span2 = Math.max(span2 || 0.03, 0.002);
    if (off == null) off = 0.95;
    if (off + span2 > 0.99) off = 0.99 - span2;
    this.T = [on, span, off, span2]; this.lin = !!linear; this.mode = -1; this.drop = null;
    return this;
  };
  Works.prototype.use = function (kind, col, vary) {
    this.kind = kind; this.seed++; this.r = hash(this.seed * 0.731 + 5);
    this.col = vary === 0 ? col : mul(col, 1 + (hash(this.seed * 1.37) - 0.5) * (vary == null ? 0.16 : vary));
    return this;
  };
  /** Begin a piece revealed along `dir` from the plane through `o`. */
  Works.prototype.begin = function (o, dir, mode, drop) {
    const cast = this.kind === CONC || this.kind === BLOCK || this.kind === MAT || this.kind === BED || this.kind === INNER;
    if (this.mode >= 0) mode = this.mode;
    else if (this.lin || cast) mode = CUT;
    const P = { s: this.count, e: this.count, T: this.T, lin: this.lin, mode, o, d: dir, L: 0, drop: this.drop || drop || [0, 0.8, 0] };
    this.pieces.push(P); this.cur = P;
    return P;
  };
  Works.prototype.v = function (q, n, u, w, k, out, half, edge) {
    const P = this.cur, d = P.d, s = (q[0] - P.o[0]) * d[0] + (q[1] - P.o[1]) * d[1] + (q[2] - P.o[2]) * d[2];
    if (s > P.L) P.L = s;
    this.s.push(s);
    this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]);
    this.c.push(this.col[0] * k, this.col[1] * k, this.col[2] * k); this.uv.push(u, w);
    this.k.push(this.kind, this.r, out ? half : 0, edge || 0);
    if (out) this.o.push(out[0], out[1], out[2]); else this.o.push(0, 0, 0);
    P.e = ++this.count;
  };
  /** A face of three or four corners; `hint` says which way is out. V: [{q, uv, k, o, e}] */
  Works.prototype.face = function (V, hint, half) {
    const a = V[0].q, b = V[1].q, c = V[2].q;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(n[0], n[1], n[2]); if (l < 1e-9) return;
    n = [n[0] / l, n[1] / l, n[2] / l];
    let I = V.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    if (hint && n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) { n = [-n[0], -n[1], -n[2]]; I = V.length === 4 ? [0, 2, 1, 0, 3, 2] : [0, 2, 1]; }
    for (const i of I) { const e = V[i]; this.v(e.q, e.n || n, e.uv[0], e.uv[1], e.k == null ? 1 : e.k, e.o, half, e.e); }
  };
  /**
   * A member from a to b, half width r across and half depth h. Upright ones are slid up
   * into place, level ones lowered onto their seat. o.lo, o.hi: shade at either end.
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
    if (!o.join) {
      const mode = o.mode != null ? o.mode : Math.abs(dy) > 0.6 ? SLIDE : SET;
      this.begin(a, [dx, dy, dz], mode, o.drop || [0, Math.min(1.2, 0.35 + L * 0.08), 0]);
    }
    const half = Math.min(r, h), thin = half < 0.1 && !o.stout;
    const lo = o.lo == null ? 1 : o.lo, hi = o.hi == null ? 1 : o.hi;
    const off = (i, j) => [sx * r * i + ux * h * j, uy * h * j, sz * r * i + uz * h * j];
    const V = (end, i, j, u, w, k, e) => {
      const c = end ? b : a, f = off(i, j);
      return { q: [c[0] + f[0], c[1] + f[1], c[2] + f[2]], uv: [u, w], k: k * (end ? hi : lo), o: thin ? f : null, e };
    };
    const S = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const so = (this.seed * 0.37) % 3 + (o.u0 || 0);
    for (let s = 0; s < 4; s++) {
      const [i0, j0] = S[s], [i1, j1] = S[(s + 1) % 4], m = off((i0 + i1) / 2, (j0 + j1) / 2);
      if (o.skip && o.skip(m)) continue;
      const wd = s % 2 ? h * 2 : r * 2, k = s === 2 ? 0.85 : s === 0 ? 1 : 0.95;
      this.face([V(0, i0, j0, so, so, k, 0.02), V(0, i1, j1, so, so + wd, k, 0.98), V(1, i1, j1, so + L, so + wd, k, 0.98), V(1, i0, j0, so + L, so, k, 0.02)], m, half);
    }
    if (r > 0.06 || o.caps) {
      this.face(S.map(([i, j]) => V(1, i, j, i * r, j * h, 0.85)), [dx, dy, dz], half);
      if (Math.abs(dy) < 0.7 || o.caps) this.face(S.map(([i, j]) => V(0, i, j, i * r, j * h, 0.85)), [-dx, -dy, -dz], half);
    }
  };
  /** A fine rod of three sides, shaded round. */
  Works.prototype.rod = function (a, b, r, join) {
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.sqrt(dx * dx + dy * dy + dz * dz); if (L < 1e-3) return;
    dx /= L; dy /= L; dz /= L;
    let sx = -dz, sz = dx; const sl = Math.sqrt(sx * sx + sz * sz);
    if (sl < 1e-3) (sx = 1), (sz = 0); else (sx /= sl), (sz /= sl);
    const ux = dy * sz, uy = dz * sx - dx * sz, uz = -dy * sx;
    if (!join) this.begin(a, [dx, dy, dz], Math.abs(dy) > 0.6 ? SLIDE : SET, [0, 0.3, 0]);
    const P = this.cur, so = (this.seed * 0.37) % 3, c = this.col, R3 = r * 1.3;
    const N = [[sx, 0, sz], [-0.5 * sx + 0.866 * ux, 0.866 * uy, -0.5 * sz + 0.866 * uz], [-0.5 * sx - 0.866 * ux, -0.866 * uy, -0.5 * sz - 0.866 * uz]];
    const sa = (a[0] - P.o[0]) * P.d[0] + (a[1] - P.o[1]) * P.d[1] + (a[2] - P.o[2]) * P.d[2], sb = (b[0] - P.o[0]) * P.d[0] + (b[1] - P.o[1]) * P.d[1] + (b[2] - P.o[2]) * P.d[2];
    if (sa > P.L) P.L = sa; if (sb > P.L) P.L = sb;
    const put = (e, i) => {
      const q = e ? b : a, n = N[i];
      this.s.push(e ? sb : sa);
      this.p.push(q[0] + n[0] * R3, q[1] + n[1] * R3, q[2] + n[2] * R3); this.n.push(n[0], n[1], n[2]);
      this.c.push(c[0], c[1], c[2]); this.uv.push(so + (e ? L : 0), so + i * r);
      this.k.push(this.kind, this.r, r, 0); this.o.push(n[0] * R3, n[1] * R3, n[2] * R3);
    };
    // s x u = d, so i -> i+1 runs counter-clockwise about d.
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; put(0, i); put(0, j); put(1, j); put(0, i); put(1, j); put(1, i); }
    this.count += 18; P.e = this.count;
  };
  /** A rolled I section from a to b: half flange width r, half depth h. */
  Works.prototype.girder = function (a, b, r, h, o) {
    o = o || {};
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.hypot(dx, dy, dz); if (L < 1e-3) return;
    dx /= L; dy /= L; dz /= L;
    let sx = -dz, sz = dx; const sl = Math.hypot(sx, sz);
    if (sl < 1e-3) (sx = 1), (sz = 0); else (sx /= sl), (sz /= sl);
    let ux = dy * sz, uy = dz * sx - dx * sz, uz = -dy * sx;
    if (uy < 0) (ux = -ux), (uy = -uy), (uz = -uz);
    if (o.turn) { [sx, ux] = [ux, sx]; [sz, uz] = [uz, sz]; uy = 0; }
    const t = Math.max(0.025, h * 0.16), sh = (e, k) => [e[0] + ux * k, e[1] + uy * k, e[2] + uz * k];
    const turned = !!o.turn, fr = turned ? t : r, fh = turned ? r : t, wr = turned ? h - t : t * 0.8, wh = turned ? t * 0.8 : h - t;
    const base = { lo: o.lo, hi: o.hi, stout: true, caps: true, mode: o.mode, drop: o.drop };
    this.beam(sh(a, h - t), sh(b, h - t), fr, fh, base);
    const j = Object.assign({ join: true }, base);
    this.beam(sh(a, t - h), sh(b, t - h), fr, fh, j);
    this.beam(a, b, wr, wh, Object.assign({}, j, { lo: (o.lo == null ? 1 : o.lo) * 0.75, hi: (o.hi == null ? 1 : o.hi) * 0.75, caps: false }));
  };
  /** An upright box on y. Cast ones rise; others are set down. */
  Works.prototype.box = function (x, y, z, w, h, d, o) {
    o = o || {};
    const lo = o.lo == null ? 0.78 : o.lo, hi = o.hi == null ? 1 : o.hi;
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, y1 = y + h;
    if (!o.join) this.begin([x, y, z], [0, 1, 0], o.mode != null ? o.mode : SET, o.drop || [0, 0.5, 0]);
    const C4 = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const V = (q, u, w2, k) => ({ q, uv: [u, w2], k });
    const alongX = w >= d;
    this.face(C4.map(([a, b]) => V([a, y1, b], alongX ? a : b, alongX ? b : a, hi)), [0, 1, 0]);
    if (o.under) this.face(C4.map(([a, b]) => V([a, y, b], a, b, 0.7)), [0, -1, 0]);
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = C4[i], [a1, b1] = C4[(i + 1) % 4], L = Math.hypot(a1 - a0, b1 - b0), u0 = i % 2 ? b0 : a0;
      this.face([V([a0, y, b0], u0, y, lo), V([a1, y, b1], u0 + L, y, lo), V([a1, y1, b1], u0 + L, y1, hi * 0.97), V([a0, y1, b0], u0, y1, hi * 0.97)], [(a0 + a1) / 2 - x, 0, (b0 + b1) / 2 - z]);
    }
  };
  /** A level slab over a rectangle, laid from its low side along `axis` (0 x, 2 z). */
  Works.prototype.slab = function (x0, x1, z0, z1, y, th, axis, o) {
    o = o || {};
    this.begin([x0, y, z0], axis === 0 ? [1, 0, 0] : [0, 0, 1], CUT);
    this.cur.mode = CUT;
    const V = (x, yy, z, k, u, w) => ({ q: [x, yy, z], uv: u == null ? [x, z] : [u, w], k });
    const k = o.k || 1;
    this.face([V(x0, y, z0, k), V(x1, y, z0, k), V(x1, y, z1, k), V(x0, y, z1, k)], [0, 1, 0]);
    if (!th) return;
    const b = y - th, e = 0.85;
    this.face([V(x0, b, z0, e, x0, 0), V(x1, b, z0, e, x1, 0), V(x1, y, z0, e, x1, th), V(x0, y, z0, e, x0, th)], [0, 0, -1]);
    this.face([V(x0, b, z1, e, x0, 0), V(x1, b, z1, e, x1, 0), V(x1, y, z1, e, x1, th), V(x0, y, z1, e, x0, th)], [0, 0, 1]);
    this.face([V(x0, b, z0, e, z0, 0), V(x0, b, z1, e, z1, 0), V(x0, y, z1, e, z1, th), V(x0, y, z0, e, z0, th)], [-1, 0, 0]);
    this.face([V(x1, b, z0, e, z0, 0), V(x1, b, z1, e, z1, 0), V(x1, y, z1, e, z1, th), V(x1, y, z0, e, z0, th)], [1, 0, 0]);
    if (y > BASE + 0.5) {
      const was = this.kind;
      if (was === MAT) this.kind = PLY;
      this.face([V(x0, b, z0, 0.8), V(x1, b, z0, 0.8), V(x1, b, z1, 0.8), V(x0, b, z1, 0.8)], [0, -1, 0]);
      this.kind = was;
    }
  };
  /** A floor over a rectangle, shaded toward its edges. */
  Works.prototype.floor = function (x0, x1, z0, z1, y, edge, mid, axis) {
    this.begin([x0, y, z0], axis === 0 ? [1, 0, 0] : [0, 0, 1], CUT); this.cur.mode = CUT;
    const m = Math.min(2.2, (x1 - x0) / 4, (z1 - z0) / 4);
    const O = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], I = [[x0 + m, z0 + m], [x1 - m, z0 + m], [x1 - m, z1 - m], [x0 + m, z1 - m]];
    const V = ([x, z], k) => ({ q: [x, y, z], uv: [x, z], k });
    this.face(I.map((p) => V(p, mid)), [0, 1, 0]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.face([V(O[i], edge), V(O[j], edge), V(I[j], mid), V(I[i], mid)], [0, 1, 0]); }
  };
  /** A disc or polygon floor about (x, z), laid along x in strips. */
  Works.prototype.disc = function (x, y, z, r, seg, edge, mid, sweep, rot) {
    this.begin([x - r, y, z], [1, 0, 0], CUT); this.cur.mode = CUT; this.cur.L = 2 * r;
    const P = []; for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU + (rot || 0); P.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
    const span = (u) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < seg; i++) { const a = P[i], b = P[(i + 1) % seg]; if ((a[0] - u) * (b[0] - u) > 0 || a[0] === b[0]) continue; const w = a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]); lo = Math.min(lo, w); hi = Math.max(hi, w); } return [lo, hi]; };
    const xs = P.map((p) => p[0]); const x0 = Math.min(...xs) + 1e-3, x1 = Math.max(...xs) - 1e-3;
    const cuts = [x0, x1]; for (const c of xs) if (c > x0 + 0.05 && c < x1 - 0.05) cuts.push(c);
    for (let i = 1; i < 8; i++) cuts.push(mix(x0, x1, i / 8));
    cuts.sort((a, b) => a - b);
    const V = (u, w, k) => ({ q: [u, y, w], uv: [u, w], k });
    const raised = y > BASE + 0.5;
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1]; if (b - a < 0.02) continue;
      const A = span(a), B = span(b);
      const f = [0, 0.15, 0.85, 1], kk = (u, j) => mix(edge, mid, (j === 0 || j === 3 ? 0 : 1) * clamp(1.3 - Math.abs(u - x) / r, 0, 1));
      for (let j = 0; j < 3; j++) this.face([V(a, mix(A[0], A[1], f[j]), kk(a, j)), V(b, mix(B[0], B[1], f[j]), kk(b, j)), V(b, mix(B[0], B[1], f[j + 1]), kk(b, j + 1)), V(a, mix(A[0], A[1], f[j + 1]), kk(a, j + 1))], [0, 1, 0]);
      if (raised) this.face([V(a, A[0], 0.75), V(b, B[0], 0.75), V(b, B[1], 0.75), V(a, A[1], 0.75)], [0, -1, 0]);
    }
  };
  /** The inside of a round or many-sided wall, and its rim. */
  Works.prototype.drum = function (x, z, y0, y1, r0, r1, th, seg, lo, rot) {
    this.begin([x, y0, z], [0, 1, 0], CUT); this.cur.mode = CUT;
    const P = (i, r, y) => { const a = (i / seg) * TAU + (rot || 0); return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; };
    const arc = (TAU * r0) / seg, h = y1 - y0, round = seg > 10;
    for (let i = 0; i < seg; i++) {
      const a = ((i + 0.5) / seg) * TAU + (rot || 0), inward = [-Math.cos(a), 0, -Math.sin(a)];
      const nrm = (j) => (round ? [-Math.cos((j / seg) * TAU + (rot || 0)), 0, -Math.sin((j / seg) * TAU + (rot || 0))] : null);
      const V = (q, u, w, k, n) => ({ q, uv: [u, w], k, n });
      this.face([V(P(i, r0 - th, y0), i * arc, 0, lo, nrm(i)), V(P(i + 1, r0 - th, y0), (i + 1) * arc, 0, lo, nrm(i + 1)), V(P(i + 1, r1 - th, y1), (i + 1) * arc, h, 1, nrm(i + 1)), V(P(i, r1 - th, y1), i * arc, h, 1, nrm(i))], inward);
      this.face([V(P(i, r1 - th, y1), i * arc, 0, 1.05), V(P(i + 1, r1 - th, y1), (i + 1) * arc, 0, 1.05), V(P(i + 1, r1, y1), (i + 1) * arc, th, 1.05), V(P(i, r1, y1), i * arc, th, 1.05)], [0, 1, 0]);
    }
  };
  /** The inside of a rectangular wall, with its rim. */
  Works.prototype.lining = function (x0, x1, z0, z1, y0, y1, th, lo) {
    this.begin([x0, y0, z0], [0, 1, 0], CUT); this.cur.mode = CUT;
    const O = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], I = [[x0 + th, z0 + th], [x1 - th, z0 + th], [x1 - th, z1 - th], [x0 + th, z1 - th]];
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, h = y1 - y0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, a = I[i], b = I[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.face([{ q: [a[0], y0, a[1]], uv: [0, 0], k: lo }, { q: [b[0], y0, b[1]], uv: [L, 0], k: lo }, { q: [b[0], y1, b[1]], uv: [L, h], k: 1 }, { q: [a[0], y1, a[1]], uv: [0, h], k: 1 }], [cx - (a[0] + b[0]) / 2, 0, cz - (a[1] + b[1]) / 2]);
      const R = (p) => ({ q: [p[0], y1, p[1]], uv: [p[0], p[1]], k: 1.1 });
      this.face([R(a), R(b), R(O[j]), R(O[i])], [0, 1, 0]);
    }
  };
  /** A heap of sand or gravel. */
  Works.prototype.heap = function (x, y, z, r, h) {
    this.begin([x, y, z], [0, 1, 0], SHRINK); this.cur.mode = SHRINK;
    const seg = 14, rings = 5;
    const P = (i, k) => {
      const a = ((i % seg) / seg) * TAU, t = k / rings, j = 0.88 + hash((i % seg) + x) * 0.24;
      const rr = r * (1 - t) * (1 + (j - 1) * (1 - t)), yy = h * (1 - Math.pow(1 - t, 1.25)) * (k === 0 ? -0.05 : 1);
      return { q: [x + Math.cos(a) * rr, y + yy, z + Math.sin(a) * rr], n: [Math.cos(a) * 0.6 * (1 - t * 0.7), 0.8, Math.sin(a) * 0.6 * (1 - t * 0.7)], k: 0.75 + t * 0.35 };
    };
    const V = (e) => ({ q: e.q, n: e.n, uv: [e.q[0], e.q[2]], k: e.k });
    for (let i = 0; i < seg; i++) for (let k = 0; k < rings; k++) {
      if (k === rings - 1) this.face([V(P(i, k)), V(P(i + 1, k)), V(P(i, k + 1))], [0, 1, 0]);
      else this.face([V(P(i, k)), V(P(i + 1, k)), V(P(i + 1, k + 1)), V(P(i, k + 1))], [0, 1, 0]);
    }
  };
  /** Freeze the layout, earliest pieces first. */
  Works.prototype.done = function (radius) {
    const list = this.pieces.filter((P) => P.e > P.s).sort((a, b) => a.T[0] - b.T[0]);
    const n = this.count, src = [[this.p, 3], [this.n, 3], [this.c, 3], [this.uv, 2], [this.k, 4], [this.o, 3], [this.s, 1]];
    const out = src.map(([, w]) => new Float32Array(n * w));
    let at = 0;
    const grad = new Float32Array(list.length * 2);
    list.forEach((P, i) => {
      const c = P.e - P.s;
      src.forEach(([A, w], j) => { const o = out[j]; for (let e = 0, f = P.s * w, g = at * w; e < c * w; e++) o[g + e] = A[f + e]; });
      P.s = at; P.e = at += c; P.L = Math.max(P.L, 1e-3);
      // How the texture runs along the cut, so that it stays put while the cut advances.
      if (P.mode === CUT) {
        const U = out[3], S = out[6];
        for (let v = P.s; v < P.e; v++) {
          const t = v - ((v - P.s) % 3);
          for (let e = t; e < t + 3; e++) { const ds = S[e] - S[v]; if (Math.abs(ds) > P.L * 0.5) { grad[i * 2] = (U[e * 2] - U[v * 2]) / ds; grad[i * 2 + 1] = (U[e * 2 + 1] - U[v * 2 + 1]) / ds; v = P.e; break; } }
        }
      }
    });
    return { n, list, grad, A: out, sphere: new THREE.Sphere(new THREE.Vector3(0, 4, 0), radius) };
  };

  /** Stands in for the works when they are already laid out. */
  const idle = { pieces: [], count: 0, cur: {} };
  idle.when = idle.use = () => idle; idle.begin = () => idle.cur;
  for (const k of ['v', 'face', 'beam', 'rod', 'girder', 'box', 'slab', 'floor', 'disc', 'drum', 'lining', 'heap']) idle[k] = () => {};

  /** One site's copy of the works. Only pieces on the move are touched. */
  function Moving(G) {
    this.G = G; this.g = new THREE.BufferGeometry();
    ATTR.forEach(([k, w], i) => {
      const dyn = i === 0 || i === 3;
      const a = new THREE.BufferAttribute(dyn ? new Float32Array(G.A[i]) : G.A[i], w);
      if (dyn) a.setUsage(THREE.DynamicDrawUsage);
      this.g.setAttribute(k, a);
    });
    this.pos = this.g.attributes.position; this.tex = this.g.attributes.uv;
    this.g.boundingSphere = G.sphere.clone();
    this.f = new Float32Array(G.list.length).fill(1);
    // Only the pieces standing now are drawn.
    this.index = new THREE.BufferAttribute(G.n > 65535 ? new Uint32Array(G.n) : new Uint16Array(G.n), 1).setUsage(THREE.DynamicDrawUsage);
    this.g.setIndex(this.index);
    this.g.setDrawRange(0, 0);
    this.live = 0; this.reach = 0; this.known = 0;
  }
  function share(P, p) {
    const T = P.T;
    let on = clamp((p - T[0]) / T[1], 0, 1);
    if (!P.lin) on = on * on * (3 - 2 * on);
    return on * (1 - smooth(T[2], T[2] + T[3], p));
  }
  Moving.prototype.move = function (p) {
    const G = this.G, L = G.list, S = G.A[0], U = G.A[3], s = G.A[6], d = this.pos.array, t = this.tex.array;
    let live = 0, tlo = 1e9, thi = -1, turned = false;
    const spans = this.spans || (this.spans = []); spans.length = 0;
    for (let i = 0; i < L.length; i++) {
      const P = L[i];
      if (P.T[0] >= p && i >= this.reach) break;
      if (i >= this.reach) this.reach = i + 1;
      let f = share(P, p);
      if (f > 0.002) live++; else f = 0;
      if (f === this.f[i]) continue;
      if (f === 0 || this.f[i] === 0 || i >= this.known) turned = true;
      this.f[i] = f;
      const ns = spans.length;
      if (ns && P.s - spans[ns - 1] < 600) spans[ns - 1] = P.e; else spans.push(P.s, P.e);
      const a = P.s * 3, b = P.e * 3;
      if (f === 1) { d.set(S.subarray(a, b), a); if (P.mode === CUT) { t.set(U.subarray(P.s * 2, P.e * 2), P.s * 2); if (P.s < tlo) tlo = P.s; if (P.e > thi) thi = P.e; } continue; }
      if (f === 0) { for (let k = a; k < b; k += 3) { d[k] = S[a]; d[k + 1] = S[a + 1]; d[k + 2] = S[a + 2]; } continue; }
      const dx = P.d[0], dy = P.d[1], dz = P.d[2];
      if (P.mode === CUT) {
        const c = f * P.L, gu = G.grad[i * 2], gv = G.grad[i * 2 + 1];
        for (let v = P.s, k = a; v < P.e; v++, k += 3) {
          const e = s[v] > c ? s[v] - c : 0;
          d[k] = S[k] - dx * e; d[k + 1] = S[k + 1] - dy * e; d[k + 2] = S[k + 2] - dz * e;
          t[v * 2] = U[v * 2] - gu * e; t[v * 2 + 1] = U[v * 2 + 1] - gv * e;
        }
        if (P.s < tlo) tlo = P.s; if (P.e > thi) thi = P.e;
      } else if (P.mode === SLIDE) {
        const back = (1 - f) * P.L;
        for (let v = P.s, k = a; v < P.e; v++, k += 3) { const e = Math.min(back, Math.max(0, s[v])); d[k] = S[k] - dx * e; d[k + 1] = S[k + 1] - dy * e; d[k + 2] = S[k + 2] - dz * e; }
      } else if (P.mode === SET) {
        const c = Math.min(1, f * 3) * P.L, r = (1 - f) * (1 - f), ox = P.drop[0] * r, oy = P.drop[1] * r, oz = P.drop[2] * r;
        for (let v = P.s, k = a; v < P.e; v++, k += 3) { const e = s[v] > c ? s[v] - c : 0; d[k] = S[k] - dx * e + ox; d[k + 1] = S[k + 1] - dy * e + oy; d[k + 2] = S[k + 2] - dz * e + oz; }
      } else {
        const o = P.o, w = 0.4 + 0.6 * f;
        for (let k = a; k < b; k += 3) { d[k] = o[0] + (S[k] - o[0]) * w; d[k + 1] = o[1] + (S[k + 1] - o[1]) * f; d[k + 2] = o[2] + (S[k + 2] - o[2]) * w; }
      }
    }
    if (spans.length) {
      const U2 = this.pos.updateRanges;
      if (U2.length || spans.length > 24) K.send(this.pos, spans[0], spans[spans.length - 1]);
      else { for (let i = 0; i < spans.length; i += 2) this.pos.addUpdateRange(spans[i] * 3, (spans[i + 1] - spans[i]) * 3); this.pos.needsUpdate = true; }
    }
    if (thi > tlo) K.send(this.tex, tlo, thi);
    if (turned || this.known !== this.reach) {
      const I = this.index.array; let n = 0;
      for (let i = 0; i < this.reach; i++) if (this.f[i] > 0) { const P = L[i]; for (let v = P.s; v < P.e; v++) I[n++] = v; }
      K.send(this.index, 0, n);
      this.g.setDrawRange(0, n);
      this.known = this.reach;
    }
    this.live = live;
  };

  /** Stacked material on (x, y, z), there from `on` and used up by `off`. */
  function store(W, kind, x, y, z, turned, on, off, s) {
    s = s || 1;
    const span = 0.02, life = Math.max(0.05, off - on);
    const gone = (f) => on + life * (0.45 + 0.55 * f) - span;
    const at = (u, h, v) => (turned ? [x + v * s, y + h * s, z + u * s] : [x + u * s, y + h * s, z + v * s]);
    const box = (u, h, v, w, hh, d, o) => { const p = at(u, h, v); W.box(p[0], p[1], p[2], (turned ? d : w) * s, hh * s, (turned ? w : d) * s, o); };
    const bar = (u0, u1, h, v, r, hh, o) => W.beam(at(u0, h, v), at(u1, h, v), r * s, hh * s, Object.assign({ stout: true, caps: true, drop: [0, 0.4, 0] }, o));
    const bearers = (len) => { W.use(WOOD, mul(COL.wood, 0.7)); for (const u of [-len, len]) W.beam(at(u, 0.05, -0.7), at(u, 0.05, 0.7), 0.06 * s, 0.05 * s, { stout: true, drop: [0, 0.2, 0] }); };
    switch (kind % 6) {
      case 0: // sawn timber on bearers
        W.when(on, span, gone(1) + 0.005, span); bearers(1.1);
        for (let l = 0; l < 5; l++) {
          W.when(on, span, gone(1 - l / 4), span);
          for (let k = 0; k < 3; k++) {
            const v = (k - 1) * 0.42, j = hash(l * 7 + k + x);
            W.use(WOOD, COL.wood, 0.35); bar(-1.6 + j * 0.25, 1.6 - hash(j * 9) * 0.25, 0.15 + l * 0.11, v, 0.2, 0.05, { skip: (m) => m[1] < 0 });
          }
        }
        break;
      case 1: // pallets of blocks
        for (let i = 0; i < 2; i++) {
          const u = i * 1.4 - 0.7;
          W.when(on, span, gone(1 - i / 5) + 0.004, span); W.use(WOOD, COL.wood); box(u, 0, 0, 1.3, 0.13, 1.2);
          for (let l = 0; l < 4; l++) {
            W.when(on, span, gone(1 - (l + i * 0.5) / 4), span); W.use(BLOCK, COL.block, 0.1);
            if (l === 3) box(u - 0.25, 0.13 + l * 0.22, 0, 0.66, 0.22, 1.1); else box(u, 0.13 + l * 0.22, 0, 1.2, 0.22, 1.1);
          }
        }
        break;
      case 2: // bundles of reinforcement
        W.when(on, span, gone(1) + 0.005, span); bearers(1.3);
        for (let i = 0; i < 4; i++) {
          W.when(on, span, gone(1 - i / 3), span); W.use(BAR, COL.bar, 0.3);
          const l = i === 3 ? 1 : 0, cv = l ? 0 : (i - 1) * 0.42, ch = 0.2 + l * 0.2;
          bar(-2, 2, ch, cv, 0.13, 0.07);
          for (let k = 0; k < 5; k++) { const a = (k / 4) * Math.PI; W.rod(at(-2.1 + hash(k + i) * 0.3, ch + Math.sin(a) * 0.08, cv + Math.cos(a) * 0.15), at(2 + hash(k * 3 + i) * 0.2, ch + Math.sin(a) * 0.08, cv + Math.cos(a) * 0.15), 0.025 * s, true); }
        }
        break;
      case 3: // steel sections in primer
        W.when(on, span, gone(1) + 0.005, span); bearers(1.3);
        for (let i = 0; i < 5; i++) {
          const l = i > 2 ? 1 : 0, h = 0.25 + l * 0.3, v = l ? (i - 3.5) * 0.46 : (i - 1) * 0.46;
          W.when(on, span, gone(1 - i / 4), span); W.use(STEEL, COL.primer, 0.25);
          W.girder(at(-1.9, h, v), at(1.9, h, v), 0.16 * s, 0.15 * s, { drop: [0, 0.4, 0] });
        }
        break;
      case 4: { // sheeted stores and a crate
        W.when(on, span, gone(1), span); W.use(TARP, hash(x + z) < 0.5 ? COL.tarp : COL.tarp2);
        box(-0.5, 0, 0, 2.0, 0.8, 1.4, { lo: 0.7 }); box(-0.55, 0.8, 0.05, 1.5, 0.25, 1.1, { join: true, lo: 0.95 });
        W.when(on, span, gone(0.4), span); W.use(WOOD, mul(COL.ply, 0.85)); box(1.25, 0, 0.1, 0.95, 0.9, 0.95);
        W.use(WOOD, mul(COL.wood, 0.8));
        for (const h of [0.08, 0.82]) box(1.25, h, 0.1, 1.0, 0.1, 1.0, { join: true });
        break;
      }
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
  const grow = (x, y, z, t0, span, h) => ({ grow: true, x, y, z, t0, t1: t0 + span, h: Math.max(0.05, h || 1) });

  // ---------- the plan of a site ----------

  const pathOf = (o, obj) => { const p = []; for (; o !== obj; o = o.parent) p.unshift(o.parent.children.indexOf(o)); return p; };
  const find = (o, path) => { for (const i of path) o = o && o.children[i]; return o; };

  const planning = new Map();
  function planAhead(type, obj, P, V, budget) {
    const body = obj.children.find((c) => c.name === 'body');
    const key = V || body.children[0].geometry;
    if (plans.has(key)) return true;
    // Another plan of this model may be laying out the works they share.
    const other = sharing.get(P);
    if (other && other !== key) planAhead(type, obj, P, planning.get(other).V, Infinity);
    let job = planning.get(key);
    if (!job) { planning.set(key, (job = { it: make(type, obj, body, P, V), V, ms: 0 })); sharing.set(P, key); }
    const t0 = performance.now();
    let S = null;
    try {
      for (;;) {
        const r = job.it.next();
        if (r.done) { S = r.value; break; }
        if (performance.now() - t0 >= budget) {
          const ms = performance.now() - t0;
          job.ms += ms; stats.aheadWorst = Math.max(stats.aheadWorst, ms);
          return false;
        }
      }
    } catch (e) { console.warn('ground site skipped', e); }
    planning.delete(key); sharing.delete(P);
    plans.set(key, S);
    const ms = performance.now() - t0;
    if (budget === Infinity) stats.planWorst = Math.max(stats.planWorst, ms);
    else stats.aheadWorst = Math.max(stats.aheadWorst, ms);
    stats.planned++; stats.planMs += ms + job.ms;
    if (S) stats.tris += S.works.n / 3;
    return true;
  }
  function planOf(type, obj, P, V) {
    planAhead(type, obj, P, V, Infinity);
    return plans.get(V || obj.children.find((c) => c.name === 'body').children[0].geometry);
  }

  function* make(type, obj, body, P, V) {
    const L = (D.FPModels.layout && D.FPModels.layout(obj)) || null;
    const swap = new Map();
    if (V) {
      body.children.forEach((o, i) => { if (V.swap[i]) swap.set(o, V.swap[i]); });
      for (const G of V.gear || []) { const o = find(obj, G.path); if (o && o.isMesh && o.material === G.m) swap.set(o, G.g); }
    }
    const meshes = [], gear = [];
    const ok = (g, mat) => !g.index && g.attributes.color && g.attributes.normal && !Array.isArray(mat) && !mat.isMeshBasicMaterial;
    const entry = (o, g, mat, extra) => {
      g = g || swap.get(o) || o.geometry; mat = mat || o.material;
      if (!ok(g, mat)) return null;
      const m = { path: o ? pathOf(o, obj) : null, g, mat, extra, parts: partsOf(g, mat) };
      const kept = g.userData.kept;
      if (kept !== undefined) for (const q of m.parts) q.fit = q.s >= kept;
      meshes.push(m);
      return m;
    };
    for (const o of body.children) if (o.isMesh && !o.isInstancedMesh) { entry(o); yield; }
    if (V) for (const e of V.extra) { entry(null, e.g, e.m, 'body'); yield; }
    const fixed = meshes.slice();
    let hidden = null;
    for (const c of obj.children) {
      if (c.name !== 'mover' && c.name !== 'turret') continue;
      const G = { c, list: [], x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 };
      const take = (m, M) => {
        m.M = M; G.list.push(m);
        const p = m.g.attributes.position.array, e = M.elements;
        for (let i = 0; i < p.length; i += 3) {
          const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2] + e[12], y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2] + e[13], z = e[2] * p[i] + e[6] * p[i + 1] + e[10] * p[i + 2] + e[14];
          if (x < G.x0) G.x0 = x; if (x > G.x1) G.x1 = x; if (y < G.y0) G.y0 = y; if (y > G.y1) G.y1 = y; if (z < G.z0) G.z0 = z; if (z > G.z1) G.z1 = z;
        }
      };
      const jib = V && V.jib && c.name === 'mover' && c === obj.children.find((o) => o.name === 'mover');
      if (jib) { hidden = pathOf(c.children[0], obj); for (const e of V.jib) { const m = entry(null, e.g, e.m, 'jib'); if (m) take(m, new THREE.Matrix4()); } }
      else c.traverse((o) => {
        if (!o.isMesh) return;
        const m = entry(o); if (!m) return;
        const M = new THREE.Matrix4();
        for (let q = o; q !== c; q = q.parent) { q.updateMatrix(); M.premultiply(q.matrix); }
        take(m, M);
      });
      if (G.list.length) gear.push(G);
      yield;
    }
    const all = [];
    for (const m of fixed) for (const q of m.parts) all.push(q);
    // Every dressing of one model shares its works.
    const shared = layouts.get(P);
    const W = shared ? idle : new Works();
    const S = { type, P, L, W, all, gear, hx: P.hx, hz: P.hz, zones: [], taken: [], top: BASE + 1, clock: null, gearAt: [0.8, 0.1], strike: [0.8, 0.975], closed: 0, V, hidden, lod: (V && V.lod) || 90 };
    for (const m of P.meshes) if (!m.fit) for (const q of m.parts) S.top = Math.max(S.top, q.y1);

    let rule;
    if (P.flat) rule = paving(S);
    else if (type === 'wall') rule = rampart(S);
    else if (type === 'gunTurret' || type === 'longRangeTower') rule = emplacement(S);
    else if (type === 'repairYard') rule = gantry(S);
    else if (L && L.huts && L.huts.length) rule = huts(S);
    else if (L && ((L.blocks && L.blocks.length) || (L.silos && L.silos.length))) rule = works(S);
    else rule = plain(S);

    yield;
    if (!P.flat && !shared) { scaffold(S); yield; yardStores(S); yield; }

    // Machinery and turret heads are lowered into place whole.
    for (let i = 0; i < gear.length; i++) {
      const G = gear[i];
      const [t0, span] = S.gearAt, at = Math.min(t0 + (i % 3) * 0.01, END - 0.05), sp = Math.min(span, 0.12, END + 0.005 - at), h = G.y1 - G.y0;
      const r = grow(0, G.y0, 0, at, sp, h);
      r.drop = G.c.name === 'turret' ? 0.7 : 0.6; r.quick = 3;
      for (const m of G.list) { schedule(m, () => r, m.M); yield; }
    }
    const skin = { p: [], n: [], c: [], uv: [], k: [], o: [], rules: [] };
    // The parts of one machine go in together, on one schedule.
    const groups = new Map();
    for (const m of fixed) for (const q of m.parts) {
      const r = (q.rule = rule(q));
      if (!r.grow) continue;
      const key = r.t0 + ':' + r.t1;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { r: grow(r.x, r.y, r.z, r.t0, r.t1 - r.t0, r.h), top: r.y + r.h }));
      g.r.y = Math.min(g.r.y, r.y); g.top = Math.max(g.top, r.y + r.h);
      q.rule = g.r;
    }
    for (const g of groups.values()) { g.r.h = Math.max(0.05, g.top - g.r.y); g.r.quick = 3; }
    const given = (q) => q.rule;
    for (const m of fixed) { schedule(m, given, null, S.closed > 0 && !P.flat ? skin : null); yield; }
    S.skin = null;
    if (skin.rules.length) {
      const g = new THREE.BufferGeometry();
      [skin.p, skin.n, skin.c, skin.uv, skin.k, skin.o].forEach((A, i) => g.setAttribute(ATTR[i][0], new THREE.BufferAttribute(new Float32Array(A), ATTR[i][1])));
      const m = { g, parts: [{ s: 0, e: skin.rules.length * 3 }] };
      schedule(m, () => ({ per: (p, i) => skin.rules[i / 9] }), null);
      S.skin = m;
      yield;
    }
    S.closed = Math.min(S.closed, WHOLE - 0.005);
    S.meshes = meshes;
    S.spots = [];
    for (const Z of S.zones) for (let i = 0; i < 6; i++) S.spots.push([mix(Z.x0, Z.x1, i % 2 ? 1 : hash(i + Z.x0)), Z.top || BASE + 3, mix(Z.z0, Z.z1, i % 2 ? hash(i * 3 + Z.z0) : 0)]);
    S.works = shared || W.done(Math.hypot(P.hx, P.hz, S.top) + 5);
    layouts.set(P, S.works);
    S.W = S.all = S.gear = S.zones = S.L = null;
    return S;
  }

  /** Give every triangle of a mesh the time at which it appears. */
  function schedule(m, rule, M, skin) {
    const p = m.g.attributes.position.array, n = p.length / 9;
    const T = new Float32Array(n * 3), lo = new Float32Array(n), hi = new Float32Array(n), gi = new Int32Array(n).fill(-1);
    const grows = [], index = new Map(), e = M && M.elements, ramps = [], ri = new Int16Array(n).fill(-1), rix = new Map();
    const coord = (i, ax) => (e ? e[ax] * p[i] + e[ax + 4] * p[i + 1] + e[ax + 8] * p[i + 2] + e[ax + 12] : p[i + ax]);
    const inv = M && M.clone().invert();
    for (const q of m.parts) {
      const R = rule(q);
      const shell = skin && q.kind <= 1 && !q.hollow && Math.max(q.w, q.d) > 2.5 && (q.h > 0.9 || Math.min(q.w, q.d) > 2.5) && q.y1 > BASE + 0.5;
      for (let k = q.s / 3; k < q.e / 3; k++) {
        const i = k * 9, r = R.per ? R.per(p, i) : R;
        if (r.always) { T[k * 3] = T[k * 3 + 1] = T[k * 3 + 2] = lo[k] = hi[k] = -1; continue; }
        if (r.grow) {
          let g = index.get(r);
          if (g === undefined) {
            g = grows.length; index.set(r, g);
            const up = inv ? new THREE.Vector3(0, 1, 0).transformDirection(inv) : { x: 0, y: 1, z: 0 };
            grows.push({ t0: r.t0, t1: r.t1, quick: r.quick || 3, drop: r.drop || clamp(r.h * 0.3, 0.1, 0.4), ux: up.x, uy: up.y, uz: up.z });
          }
          gi[k] = g; lo[k] = r.t0; hi[k] = r.t1;
          for (let c = 0; c < 3; c++) T[k * 3 + c] = clamp((coord(i + c * 3, 1) - r.y) / r.h, 0, 0.999);
          continue;
        }
        const x = coord(i, r.axis), y = coord(i + 3, r.axis), z = coord(i + 6, r.axis);
        const a = r.f(x), b = r.f(y), c = r.f(z);
        lo[k] = Math.min(a, b, c); hi[k] = Math.max(a, b, c);
        if (r.f.knots.length > 2) {
          let g = rix.get(r.f); if (g === undefined) { g = ramps.length; rix.set(r.f, g); ramps.push(r.f); }
          ri[k] = g; T[k * 3] = x; T[k * 3 + 1] = y; T[k * 3 + 2] = z;
        } else { T[k * 3] = a; T[k * 3 + 1] = b; T[k * 3 + 2] = c; }
        if (shell) line(skin, p, i, q, r);
      }
    }
    const byHi = Array.from({ length: n }, (_, i) => i).sort((a, b) => hi[a] - hi[b]);
    const byLo = Array.from({ length: n }, (_, i) => i).sort((a, b) => lo[a] - lo[b]);
    let live = 0, most = 0;
    for (let i = 0, j = 0; i < n; i++) { live++; while (hi[byHi[j]] <= lo[byLo[i]]) (j++, live--); if (live > most) most = live; }
    const A = m.g.attributes, sorted = [];
    for (const name in A) {
      const w = A[name].itemSize, s = A[name].array, d = new Float32Array(n * 3 * w), w3 = 3 * w;
      for (let j = 0; j < n; j++) { const o = byHi[j] * w3; for (let c = 0; c < w3; c++) d[j * w3 + c] = s[o + c]; }
      sorted.push({ name, w, s, d });
    }
    if (!m.g.boundingSphere) m.g.computeBoundingSphere();
    Object.assign(m, { n, T, lo, hi, gi, grows, ramps, ri, byHi, byLo, sorted, cap: n * 3 + most * 6 + 30, last: n ? hi[byHi[n - 1]] : -1, parts: null, M: null });
  }

  /** The back of a face of an open shell. */
  function line(S, p, i, q, r) {
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 0.08 || ny < -0.7 * l) return; // slivers and undersides
    nx /= -l; ny /= -l; nz /= -l;
    const stone = q.kind === 0, g = (q.c[0] + q.c[1] + q.c[2]) / 3;
    const col = stone ? [mix(q.c[0], g, 0.4) * 0.85, mix(q.c[1], g, 0.4) * 0.85, mix(q.c[2], g, 0.4) * 0.85] : [g * 0.9 + 0.06, g * 0.9 + 0.06, g * 0.9 + 0.06];
    for (const c of [0, 2, 1]) {
      const x = p[i + c * 3], y = p[i + c * 3 + 1], z = p[i + c * 3 + 2];
      S.p.push(x + nx * 0.02, y + ny * 0.02, z + nz * 0.02); S.n.push(nx, ny, nz);
      const k = 0.7 + 0.3 * clamp((y - q.y0) / Math.max(1, q.h), 0, 1);
      S.c.push(col[0] * k, col[1] * k, col[2] * k);
      if (Math.abs(ny) > 0.7) S.uv.push(x, z); else S.uv.push(Math.abs(nx) > Math.abs(nz) ? z : x, y);
      S.k.push(stone ? INNER : SHEET, 0.37, 0, 0); S.o.push(0, 0, 0);
    }
    S.rules.push(r);
  }

  // ---------- kinds of building ----------

  const inside = (Z, x, z, m) => x > Z.x0 - m && x < Z.x1 + m && z > Z.z0 - m && z < Z.z1 + m;
  const onSlab = (q) => q.y1 <= BASE + 0.06;

  /** Small things are set in place whole; broad level ones are laid across. */
  function place(q, t, span) {
    const long = Math.max(q.w, q.d);
    if (long > 5 && q.h < 1.2) return q.w >= q.d ? sweep(0, q.x0, q.x1, t, t + span) : sweep(2, q.z0, q.z1, t, t + span);
    return grow(q.cx, q.y0, q.cz, t, span, q.h);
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
    const W = S.W, h = S.hx, d = S.hz, t0 = 0.1, t1 = 0.9;
    let top = 0.2; for (const q of S.all) top = Math.max(top, q.y1);
    const y = top - 0.04;
    // Strips of reinforcement give way as the pour reaches them.
    for (let i = 0; i < 10; i++) {
      const a = mix(-h + 0.1, h - 0.1, i / 10), b = mix(-h + 0.1, h - 0.1, (i + 1) / 10), t = mix(t0, t1, (a + h) / (2 * h)), dt = ((t1 - t0) * (b - a)) / (2 * h);
      W.when(-1, 0.01, t, dt).use(BED, COL.earth, 0);
      W.begin([b, y, 0], [-1, 0, 0], CUT); W.cur.lin = false;
      const V = (x, z) => ({ q: [x, y, z], uv: [x, z], k: 1 });
      W.face([V(a, -d + 0.1), V(b, -d + 0.1), V(b, d - 0.1), V(a, d - 0.1)], [0, 1, 0]);
    }
    rebar(W, -h + 0.3, h - 0.3, -d + 0.3, d - 0.3, y + 0.02, 0.7, -1, (x) => mix(t0, t1, (x + h) / (2 * h)), 0);
    W.use(WOOD, COL.wood);
    for (const s of [-1, 1]) {
      W.when(-0.1, 0.15, 0.9, 0.07).beam([-h, top - 0.12, s * (d + 0.05)], [h, top - 0.12, s * (d + 0.05)], 0.05, 0.2);
      W.beam([s * (h + 0.05), top - 0.12, -d], [s * (h + 0.05), top - 0.12, d], 0.05, 0.2);
      W.use(WOOD, mul(COL.wood, 0.8));
      for (let k = -1; k <= 1; k++) W.beam([k * h * 0.7, top - 0.4, s * (d + 0.15)], [k * h * 0.7, top + 0.2, s * (d + 0.15)], 0.04, 0.04, { caps: true });
      W.use(WOOD, COL.wood);
    }
    S.closed = t1;
    return () => sweep(0, -h, h, t0, t1);
  }

  /** A mat of real bars over a rectangle, covered by a pour that reaches each place at `at`. */
  function rebar(W, x0, x1, z0, z1, y, pitch, on, at, axis) {
    W.use(BAR, COL.bar, 0.2);
    const r = 0.022;
    const A0 = axis === 0 ? x0 : z0, A1 = axis === 0 ? x1 : z1, B0 = axis === 0 ? z0 : x0, B1 = axis === 0 ? z1 : x1;
    const P = (a, b, yy) => (axis === 0 ? [a, yy, b] : [b, yy, a]);
    for (let a = A0 + pitch / 2; a < A1; a += pitch) { W.when(on, 0.02, at(a) - 0.004, 0.006); W.rod(P(a, B0, y + 0.03), P(a, B1, y + 0.03), r); }
    // Bars along the pour are laid in lengths, each covered in turn.
    const n = Math.max(1, Math.round((A1 - A0) / 3));
    for (let i = 0; i < n; i++) {
      const a = mix(A0, A1, i / n), b = mix(A0, A1, (i + 1) / n);
      W.when(on, 0.02, at(a), Math.max(0.004, at(b) - at(a))); W.mode = CUT;
      for (let c = B0 + pitch / 2; c < B1; c += pitch) W.rod(P(b, c, y), P(a, c, y), r);
    }
  }

  /** Foundation of a footprint: reinforcement on a bed, then the pour. */
  function footing(W, x0, x1, z0, z1, t0, t1, off, axis) {
    W.when(-1, 0.01, t1, 0.005).use(BED, COL.earth, 0).slab(x0, x1, z0, z1, BASE + 0.05, 0.05, axis);
    W.when(t0, t1 - t0, off, 0.01, true).use(CONC, COL.floor, 0).slab(x0, x1, z0, z1, BASE + 0.16, 0.16, axis, { k: 1 });
    const a0 = axis === 0 ? x0 : z0, a1 = axis === 0 ? x1 : z1;
    rebar(W, x0 + 0.1, x1 - 0.1, z0 + 0.1, z1 - 0.1, BASE + 0.1, 1.05, -1, (a) => mix(t0, t1, (a - a0) / (a1 - a0)), axis);
    // Edge boards.
    W.when(-1, 0.01, t1 + 0.01, 0.03).use(WOOD, COL.wood);
    const y = BASE + 0.12;
    W.beam([x0, y, z0], [x1, y, z0], 0.05, 0.12); W.beam([x0, y, z1], [x1, y, z1], 0.05, 0.12);
    W.beam([x0, y, z0], [x0, y, z1], 0.05, 0.12); W.beam([x1, y, z0], [x1, y, z1], 0.05, 0.12);
  }

  /** Starter bars or a cage standing on (x, y, z). */
  function cage(W, x, y, z, h, r) {
    W.use(BAR, COL.bar, 0.3);
    const C4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    C4.forEach(([i, j], k) => {
      const lean = (hash(x * 3 + z + k) - 0.5) * 0.08;
      W.rod([x + i * r, y, z + j * r], [x + i * r + lean, y + h * (0.88 + 0.12 * hash(x + i + j * 3)), z + j * r - lean], 0.022, k > 0);
    });
    // Ties round the cage.
    for (let t = 0.35; t < h * 0.8; t += 0.7) for (let k = 0; k < 4; k++) {
      const [i, j] = C4[k], [i2, j2] = C4[(k + 1) % 4], e = r + 0.02;
      W.rod([x + i * e, y + t, z + j * e], [x + i2 * e, y + t, z + j2 * e], 0.012, true);
    }
  }

  /** Blocks, tanks and stacks: the common buildings. */
  function works(S) {
    const L = S.L, W = S.W, factory = !!L.gate, funnels = L.funnels || [];
    const blocks = L.blocks.map((B) => ({ B, x0: B.x - B.bw / 2, x1: B.x + B.bw / 2, z0: B.z - B.bd / 2, z1: B.z + B.bd / 2, top: BASE + B.bh, axis: B.bw >= B.bd ? 0 : 2 }));
    const silos = (L.silos || []).map((s) => ({ s, x0: s.x - s.r, x1: s.x + s.r, z0: s.z - s.r, z1: s.z + s.r, top: BASE + s.h }));
    const stacks = (L.stacks || []).map((s) => ({ s, x0: s.x - s.r0, x1: s.x + s.r0, z0: s.z - s.r0, z1: s.z + s.r0 }));
    const above = funnels.length ? 0.26 : factory ? 0.14 : 0.1;
    const roofEnd = END - above - 0.06;

    blocks.forEach((Z, bi) => {
      const B = Z.B, t0 = 0.1 + bi * 0.03, t1 = roofEnd;
      const n = factory ? 1 : Math.max(1, Math.round(B.bh / 3.1));
      const H = B.bh / n, per = (t1 - t0) / n;
      const a0 = Z.axis === 0 ? Z.x0 : Z.z0, a1 = Z.axis === 0 ? Z.x1 : Z.z1;
      const knots = [[BASE - 0.5, t0 - 0.005]];
      const nx = Math.max(2, Math.round(B.bw / 4.2)), nz = Math.max(2, Math.round(B.bd / 4.2));
      const ins = 0.5, gx = (i) => mix(Z.x0 + ins, Z.x1 - ins, i / nx), gz = (j) => mix(Z.z0 + ins, Z.z1 - ins, j / nz);
      const along = (x, z) => ((Z.axis === 0 ? x : z) - a0) / (a1 - a0);
      const wallC = L.P && L.P.wall && L.P.wall.c ? [L.P.wall.c.r, L.P.wall.c.g, L.P.wall.c.b] : COL.conc;
      const raw = [mix(wallC[0], COL.conc[0], 0.5), mix(wallC[1], COL.conc[1], 0.5), mix(wallC[2], COL.conc[2], 0.5)];
      Z.roof = null; Z.storeys = [];
      const gone = t1 + 0.005;
      const fl = [Z.x0 + 0.15, Z.x1 - 0.15, Z.z0 + 0.15, Z.z1 - 0.15];
      const first = W.pieces.length;
      footing(W, fl[0], fl[1], fl[2], fl[3], 0.0 + bi * 0.02, (factory ? 0.07 : 0.1) + bi * 0.02, 0, Z.axis);
      const footMark = W.pieces.length;
      for (let i = 0; i < n; i++) {
        const a = t0 + i * per, y0 = BASE + i * H, y1 = y0 + H, last = i === n - 1;
        const at = (f) => a + f * per;
        // Walls follow the frame, late enough for the open storey to be seen.
        const w0 = at(factory ? 0.45 : n === 1 ? 0.55 : 0.45), w1 = at(factory ? 0.86 : n === 1 ? 0.88 : 0.84);
        knots.push([y0 + 0.001, w0], [y1, w1]);
        const one = n === 1 && !factory, d0 = at(factory ? 0.8 : one ? 0.78 : 0.7), d1 = at(factory ? 0.88 : one ? 0.88 : 0.84), p0 = at(factory ? 0.86 : one ? 0.88 : 0.84), p1 = at(1);
        const cover = last ? gone : p1 + 0.004;
        Z.storeys.push({ y0, y1, w0, w1, d0 });
        if (i === 0) for (let v = first; v < footMark; v++) if (W.pieces[v].T[2] === 0) W.pieces[v].T[2] = cover;
        const yb = y0 + (i ? 0 : 0.16), yt = y1 - (last ? 0.12 : 0.3);
        if (factory) Z.clad = sweep(Z.axis, a0 - 0.6, a1 + 0.6, w0, w1);
        const hide = (x, z) => (factory ? Z.clad.f(Z.axis === 0 ? x : z) + per * 0.12 : cover);
        // Columns, their cages tied first.
        for (let u = 0; u <= nx; u++) for (let v = 0; v <= nz; v++) {
          const edge = u === 0 || v === 0 || u === nx || v === nz;
          if (factory && !edge && !(u % 2 === 0 && v === Math.round(nz / 2))) continue;
          const x = gx(u), z = gz(v), s = along(x, z) * 0.1 + hash(u * 7 + v) * 0.03;
          if (factory) {
            W.when(at(s * 1.2) - 0.07, per * 0.06, cover, 0.01).use(STEEL, COL.primer);
            W.girder([x, yb, z], [x, yt, z], 0.2, 0.26, { lo: 0.75, turn: u > 0 && u < nx, mode: SLIDE });
            W.use(STEEL, COL.iron).box(x, yb, z, 0.7, 0.05, 0.7, { join: true });
          } else {
            W.when(i ? at(s * 0.5) - per * 0.14 : 0.02 + s * 0.3, 0.03, at(0.12 + s), 0.02);
            if (edge || (u + v) % 2) cage(W, x, yb, z, yt - yb + (last ? 0 : 0.9), 0.18);
            // Column forms go up round some cages and are struck once they have set.
            const c0 = at((i ? -0.08 : -0.04) + s * 0.8);
            if ((u + v + i) % 3 === 0) {
              W.when(c0, per * 0.06, c0 + per * 0.14, per * 0.05).use(PLY, COL.ply, 0.2);
              W.box(x, yb, z, 0.66, yt - yb - 0.4, 0.66, { lo: 0.8, mode: SLIDE });
              W.use(STEEL, COL.iron);
              for (let yy = 0.4; yy < yt - yb - 0.5; yy += 0.7) W.box(x, yb + yy, z, 0.74, 0.07, 0.74, { join: true });
              W.when(c0 + per * 0.08, 0.01, cover, 0.01).use(CONC, COL.conc);
            } else W.when(c0 + per * 0.03, per * 0.12, cover, 0.01).use(CONC, COL.conc);
            W.box(x, yb, z, 0.56, yt - yb, 0.56, { lo: 0.72 });
          }
        }
        // Beams across the heads of the columns.
        const by = yt - 0.25;
        const girder = (p, q, r, h) => (factory ? W.girder(p, q, r * 0.8, h * 1.2) : W.beam(p, q, r, h, { stout: true }));
        for (let u = 0; u <= nx; u++) {
          const s = along(gx(u), B.z) * 0.12;
          W.when(at((factory ? 0.1 : 0.14) + s), per * (factory ? 0.05 : 0.08), cover, 0.01).use(factory ? STEEL : CONC, factory ? COL.primer : COL.conc);
          girder([gx(u), by, gz(0)], [gx(u), by, gz(nz)], 0.22, 0.25);
        }
        for (let v = 0; v <= nz; v++) {
          if (factory && v > 0 && v < nz && v % 2) continue;
          const s = along(B.x, gz(v)) * 0.12;
          W.when(at((factory ? 0.16 : 0.2) + s), per * (factory ? 0.05 : 0.08), cover, 0.01).use(factory ? STEEL : CONC, factory ? COL.primer : COL.conc);
          girder([gx(0), by - 0.02, gz(v)], [gx(nx), by - 0.02, gz(v)], 0.2, 0.23);
        }
        if (factory) {
          // Bracing in the end bays, sheeting rails and a crane rail down the hall.
          W.use(STEEL, COL.iron);
          for (const u of [0, nx - 1]) for (const v of [0, nz]) {
            W.when(at(0.28), per * 0.08, cover, 0.01);
            W.rod([gx(u), yb + 0.3, gz(v)], [gx(u + 1), by, gz(v)], 0.05); W.rod([gx(u + 1), yb + 0.3, gz(v)], [gx(u), by, gz(v)], 0.05);
          }
          for (const v of [0, nz - 1]) for (const u of [0, nx]) {
            W.when(at(0.3), per * 0.08, cover, 0.01);
            W.rod([gx(u), yb + 0.3, gz(v)], [gx(u), by, gz(v + 1)], 0.05); W.rod([gx(u), yb + 0.3, gz(v + 1)], [gx(u), by, gz(v)], 0.05);
          }
          for (let yy = yb + 1.6; yy < by - 0.8; yy += 1.6) {
            for (let u = 0; u < nx; u++) for (const v of [0, nz]) { W.when(at(0.26 + along(gx(u), gz(v)) * 0.12), per * 0.06, cover, 0.01).use(STEEL, COL.galv, 0.1); W.beam([gx(u), yy, gz(v) + (v ? 0.25 : -0.25)], [gx(u + 1), yy, gz(v) + (v ? 0.25 : -0.25)], 0.05, 0.1); }
            for (let v = 0; v < nz; v++) for (const u of [0, nx]) { W.when(at(0.26 + along(gx(u), gz(v)) * 0.12), per * 0.06, cover, 0.01).use(STEEL, COL.galv, 0.1); W.beam([gx(u) + (u ? 0.25 : -0.25), yy, gz(v)], [gx(u) + (u ? 0.25 : -0.25), yy, gz(v + 1)], 0.05, 0.1); }
          }
          for (const v of [0.36, -0.36]) { W.when(at(0.32), per * 0.1, cover, 0.01).use(STEEL, COL.ochre); W.girder([gx(0), y0 + H * 0.62, B.z + v * B.bd], [gx(nx), y0 + H * 0.62, B.z + v * B.bd], 0.18, 0.3); }
          // Knee braces.
          for (let u = 0; u <= nx; u++) for (const v of [0, nz]) {
            W.when(at(0.24 + along(gx(u), gz(v)) * 0.1), per * 0.06, cover, 0.01).use(STEEL, COL.primer);
            W.beam([gx(u), by - 1.4, gz(v)], [gx(u), by - 0.2, gz(v) + (v ? -1.4 : 1.4)], 0.08, 0.1);
          }
        } else {
          // Props under the next floor.
          for (let u = 0; u < nx; u++) for (let v = 0; v < nz; v++) {
            const x = (gx(u) + gx(u + 1)) / 2 + 0.9, z = (gz(v) + gz(v + 1)) / 2 - 0.9;
            W.when(d0 - per * (0.2 - along(x, z) * 0.15), per * 0.06, cover, 0.01).use(TUBE, COL.ochre, 0.2);
            W.rod([x, yb, z], [x, y1 - 0.24, z], 0.04);
            W.use(WOOD, COL.wood).beam([x - 1.2, y1 - 0.32, z], [x + 1.2, y1 - 0.32, z], 0.05, 0.08, { join: true, stout: true });
          }
          if (Math.min(B.bw, B.bd) > 8) {
            // Partitions and a stair core.
            const cx = (gx(1) + gx(2 > nx ? 1 : 2)) / 2, cz = (gz(0) + gz(1)) / 2 + (gz(1) - gz(0)) * 0.5;
            W.when(at(0.1), per * 0.3, cover, 0.01).use(CONC, COL.conc);
            W.box(cx, yb, cz - 1.1, 2.6, yt - yb - 0.5, 0.3, { lo: 0.7 }); W.box(cx - 1.15, yb, cz, 0.3, yt - yb - 0.5, 2.2, { lo: 0.7 }); W.box(cx + 1.15, yb, cz, 0.3, yt - yb - 0.5, 2.2, { lo: 0.7 });
            W.when(at(0.25), per * 0.3, cover, 0.01).use(BLOCK, COL.block);
            W.box((gx(nx - 1) + gx(nx)) / 2, yb, gz(nz - 1), gx(nx) - gx(nx - 1) - 1.6, (yt - yb) * 0.8, 0.24, { lo: 0.7 });
            W.box(gx(nx - 1), yb, (gz(1) + gz(2 > nz ? 1 : 2)) / 2, 0.24, (yt - yb) * 0.8, Math.max(1, gz(1) - gz(0) - 1.5), { lo: 0.7 });
            // A flight of stairs in the core.
            W.when(at(0.3), per * 0.1, cover, 0.01).use(CONC, COL.conc);
            for (let k = 0; k < 8; k++) W.box(cx, yb + (k * (yt - yb)) / 10, cz + 1.0 - k * 0.25, 1.0, 0.2, 0.28, { join: k > 0 });
          }
          // The inside of the rising walls.
          W.when(w0, w1 - w0, cover, 0.01, true).use(CONC, raw, 0).lining(Z.x0 + 0.1, Z.x1 - 0.1, Z.z0 + 0.1, Z.z1 - 0.1, y0, y1 - 0.02, 0.36, 0.65);
          // Shuttering: fixed panels set ahead of each lift of the pour and struck behind it.
          const lifts = 1, lh = H;
          const sides = [[Z.x0, Z.z0, Z.x1, Z.z0, 0, -1], [Z.x1, Z.z1, Z.x0, Z.z1, 0, 1], [Z.x0, Z.z1, Z.x0, Z.z0, -1, 0], [Z.x1, Z.z0, Z.x1, Z.z1, 1, 0]];
          sides.forEach(([ax, az, bx, bz, ox, oz], si) => {
            const len = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.round(len / 2.4)), ux = (bx - ax) / len, uz = (bz - az) / len;
            for (let l = 0; l < lifts; l++) for (let k = 0; k < m; k++) {
              const r = hash(k * 3.7 + l * 11 + si * 5 + i);
              if (r < 0.6 || (k + si + i) % 2) continue; // most bays are left open to the eye
              const ya = y0 + l * lh + (i === 0 ? 1.0 : 0.02), yb2 = y0 + (l + 1) * lh - 0.05;
              if (yb2 - ya < 0.3) continue;
              const ta = mix(w0, w1, (ya - y0) / H), tb = mix(w0, w1, (yb2 - y0) / H), lag = (k / m) * per * 0.05;
              const c = ((k + 0.5) / m) * len, o = 0.36, wd = len / m - 0.06;
              const px = ax + ux * c + ox * o, pz = az + uz * c + oz * o;
              W.when(ta - per * 0.12 + lag, per * 0.08, Math.min(tb + per * 0.06 + lag, 0.9), per * 0.06).use(PLY, COL.ply, 0.25);
              const drop = [ox * 0.25, 0.5, oz * 0.25];
              W.box(px, ya, pz, ox ? 0.05 : wd, yb2 - ya - 0.03, oz ? 0.05 : wd, { lo: 0.9, drop, under: true });
              W.use(WOOD, mul(COL.wood, 0.85));
              for (const f of [0.15, 0.5, 0.85]) {
                const yy = mix(ya, yb2, f), e = wd / 2 - 0.05, qx = px + ox * 0.07, qz = pz + oz * 0.07;
                W.beam([qx - ux * e, yy, qz - uz * e], [qx + ux * e, yy, qz + uz * e], 0.045, 0.05, { join: true, stout: true });
              }
              for (const f of [-0.35, 0.35]) { const qx = px + ox * 0.15 + ux * wd * f, qz = pz + oz * 0.15 + uz * wd * f; W.beam([qx, ya, qz], [qx, yb2, qz], 0.04, 0.04, { join: true, stout: true }); }
            }
          });
        }
        // Stores on the working floor.
        const cnt = clamp(Math.round((B.bw * B.bd) / 60), 2, 5);
        for (let k = 0; k < cnt; k++) {
          const u = Math.floor(hash(k * 3.1 + i * 7 + bi) * nx), v = Math.floor(hash(k * 5.3 + i * 11 + bi + 2) * nz);
          if (u === 1 && v <= 1 && !factory) continue;
          const x = (gx(u) + gx(u + 1)) / 2, z = (gz(v) + gz(v + 1)) / 2;
          store(W, factory ? [3, 2, 3, 4, 0][k % 5] : k + i * 2 + bi, x, yb, z, (k + i) % 2 === 0, i ? a - per * (0.14 - 0.14 * along(gx(u), gz(v))) : 0.03 + 0.06 * along(gx(u), gz(v)) + bi * 0.02, factory ? Math.max(0.3, hide(x, z)) : d0, 0.85);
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
          W.when(p0, p1 - p0, gone, 0.01, true).use(CONC, COL.fresh, 0).slab(Z.x0 + 0.08, Z.x1 - 0.08, Z.z0 + 0.08, Z.z1 - 0.08, y1 - 0.05, 0.12, Z.axis);
        } else {
          const nextCover = i === n - 2 ? gone : at(2) + 0.004;
          W.when(p0, p1 - p0, nextCover, 0.01, true).use(CONC, COL.floor, 0);
          W.slab(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 - 0.01, 0.3, Z.axis);
          W.floor(Z.x0 + e, Z.x1 - e, Z.z0 + e, Z.z1 - e, y1 + 0.01, 0.8, 1.08, Z.axis);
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
        W.when(a + ct * 0.25, ct * 0.75, off, 0.01, true).use(SHEET, shell, 0).drum(x, z, y0, y0 + ch, r - 0.04, r - 0.04, 0.1, 20, 0.6 + c * 0.06);
        // A ring ties the heads of the stiffeners before the plate goes on.
        W.when(a + ct * 0.05, ct * 0.2, off, 0.01).use(STEEL, COL.iron, 0.1);
        for (let k = 0; k < 16; k++) {
          const Q = (j) => [x + Math.cos((j / 16) * TAU) * (r - 0.2), y0 + ch - 0.08, z + Math.sin((j / 16) * TAU) * (r - 0.2)];
          W.rod(Q(k), Q(k + 1), 0.05, k > 0);
        }
        // Stiffeners stand ahead of the plate.
        for (let k = 0; k < 8; k++) {
          const an = (k / 8) * TAU, px = x + Math.cos(an) * (r - 0.2), pz = z + Math.sin(an) * (r - 0.2);
          W.when(a - ct * 0.3 + (k % 4) * ct * 0.1, ct * 0.4, off, 0.01).use(STEEL, COL.primer);
          W.beam([px, y0, pz], [px, y0 + ch, pz], 0.07, 0.07);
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
        for (let s = 0; s < 5; s++) W.beam(dome(an, s * 0.3), dome(an, (s + 1) * 0.3), 0.07, 0.09, { mode: SET, join: s > 0 });
        W.beam(dome(an, 0.5), dome(an + TAU / 8, 0.5), 0.07, 0.07);
      }
      S.zones.push(Z);
    });

    const main = blocks[0] || silos[0];
    S.clock = main.rise.f;
    const closed = Math.max(...S.zones.map((Z) => Z.closed));
    S.gearAt = [END - 0.09, 0.08];
    S.closed = closed;
    S.strike = [Math.min(0.84, closed - 0.02), 0.975];

    for (const Z of stacks) Z.rise = rise(ramp([[BASE - 0.5, 0.2], [BASE + Z.s.h + 0.3, END - 0.06]]));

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
      S.closed = Math.max(S.closed, t1);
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
          W.beam([tx + sw * 0.1, ry + 0.3, z], [tx + sw * 0.1, yAt(sw * 0.1) - 0.15, z], 0.06, 0.06);
          W.beam([tx - sw * 0.2, ry + 0.3, z], [tx + sw * 0.1, yAt(sw * 0.1) - 0.2, z], 0.05, 0.05); W.beam([tx + sw * 0.1, ry + 0.3, z], [tx + sw / 2 - 0.2, yAt(sw / 2) - 0.3, z], 0.05, 0.05);
          if (k < bays) for (const u of [-0.25, 0.1, 0.45]) {
            W.when(a + 0.02, 0.03, off + 0.02, 0.01).use(STEEL, COL.galv);
            W.beam([tx + u * sw, yAt(u * sw) - 0.12, z], [tx + u * sw, yAt(u * sw) - 0.12, z + (sl - 0.3) / bays], 0.07, 0.07);
          }
        }
      }
      S.strike = [Math.min(0.86, closed + 0.04), 0.98];
      S.closed = Math.min(END, Math.max(S.closed, closed + 0.14));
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

    // Fittings are hung on the walls once the wall behind them stands.
    const bays = new Map();
    const hung = (q, Z) => {
      const R = Z.clad || Z.rise, long = Math.max(q.w, q.d);
      const when = Z.clad ? Z.clad.f(Z.axis === 0 ? q.cx : q.cz) : R.f(Math.min(q.y1, Z.top));
      if (long > 5) return q.w >= q.d ? sweep(0, q.x0, q.x1, Math.min(END - 0.06, when + 0.03), Math.min(END - 0.01, when + 0.09)) : sweep(2, q.z0, q.z1, Math.min(END - 0.06, when + 0.03), Math.min(END - 0.01, when + 0.09));
      const key = Math.round(q.cx / 2.5) + ',' + Math.round(q.cz / 2.5) + ',' + Math.round(q.y0 / 3);
      let t = bays.get(key);
      if (t === undefined) { t = Math.min(END - 0.04, when + 0.03 + hash(bays.size * 2.3 + 1) * 0.08); bays.set(key, t); }
      return q.h > 2.5 ? rise(ramp([[q.y0, t], [q.y1 + 0.01, t + 0.04]])) : grow(q.cx, q.y0, q.cz, t, 0.035, q.h);
    };

    return (q) => {
      if (onSlab(q)) return q.fit ? grow(q.cx, q.y0, q.cz, 0.1 + hash(q.s) * 0.1, 0.04, q.h) : ALWAYS;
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
        if (q.w > B.bw * 0.8 && q.d > B.bd * 0.8) return hollow(q, Z.clad || Z.rise, Z.roof);
        if (q.fit) return hung(q, Z);
        if (Z.clad) return long > 3 ? Z.clad : place(q, Z.clad.f(Z.axis === 0 ? q.cx : q.cz) + 0.01, 0.03);
        return follow(q, Z.rise);
      }
      for (const T of silos) {
        const d = Math.hypot(q.cx - T.s.x, q.cz - T.s.z);
        if (d > T.s.r + 0.5) continue;
        if (q.y0 >= T.top - 0.2) {
          if (long > T.s.r * 1.2 || (q.kind === 1 && q.h > 0.3)) return T.roof;
          return place(q, Math.min(END - 0.04, T.closed + 0.01 + hash(q.s) * 0.03), 0.04);
        }
        if (q.w > T.s.r * 1.6) return hollow(q, T.rise, T.roof);
        return q.fit ? hung(q, T) : follow(q, T.rise);
      }
      // Catwalks and pipe bridges between masses.
      if (long > 3 && q.y0 > BASE + 1) return place(q, q.y0 > 7 ? Math.min(END - 0.06, closed) : main.rise.f(q.y1) + 0.03, 0.05);
      if (q.fit && q.y0 < BASE + 1 && q.h < 3) return grow(q.cx, q.y0, q.cz, 0.6 + hash(Math.round(q.cx / 2) * 7 + Math.round(q.cz / 2)) * 0.25, 0.04, q.h);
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
      footing(W, x0 + 0.1, x1 - 0.1, z - r + 0.1, z + r - 0.1, 0.0 + lag * 0.3, 0.1 + lag * 0.3, c1 + 0.01, 0);
      const P = (x, a, s) => [x, BASE + Math.sin(a) * (r - s), z + Math.cos(a) * (r - s)];
      const ribs = 9;
      for (let k = 0; k < ribs; k++) {
        const x = mix(x0 + 0.2, x1 - 0.2, k / (ribs - 1)), a = 0.06 + lag + (k / ribs) * 0.22;
        for (const side of [0, 1]) {
          const f = (t) => (side ? Math.PI - t : t);
          W.when(a + side * 0.02, 0.04, off(x) + 0.01, 0.01).use(STEEL, COL.primer, 0.1);
          for (let s = 0; s < 7; s++) W.beam(P(x, f((s / 14) * Math.PI), 0.2), P(x, f(((s + 1) / 14) * Math.PI), 0.2), 0.06, 0.1, { join: s > 0, mode: SET, stout: true, drop: [0, 1.2, 0] });
        }
        if (k < ribs - 1) for (const t of [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92]) {
          W.when(a + 0.09 - Math.abs(t - 0.5) * 0.04, 0.03, off(x) + 0.05, 0.01).use(WOOD, COL.wood, 0.25);
          W.beam(P(x, t * Math.PI, 0.1), P(x + (len - 0.4) / (ribs - 1), t * Math.PI, 0.1), 0.05, 0.06);
        }
      }
      // Bunks and partitions going in under the frame.
      for (let k = 0; k < 4; k++) {
        const x = mix(x0 + 2.5, x1 - 2.5, k / 3);
        store(W, k + i * 3, x, BASE + 0.16, z + (k % 2 ? 0.8 : -0.8), false, 0.12 + lag, off(x) - 0.06, 0.75);
      }
      W.when(0.3 + lag, 0.08, off(0), 0.01).use(PLY, COL.ply); W.box(0.5, BASE + 0.16, z, 0.15, 2.4, 4.4);
      // Studs of the end walls.
      for (const x of [x0 + 0.3, x1 - 0.3]) for (const k of [-2, -1, 1, 2]) {
        const zz = k * 1.1, hh = Math.sqrt(Math.max(0, (r - 0.3) ** 2 - zz * zz));
        W.when(0.3 + lag + k * 0.005, 0.03, off(x) + 0.01, 0.01).use(WOOD, COL.wood, 0.25).beam([x, BASE + 0.16, z + zz], [x, BASE + hh, z + zz], 0.05, 0.06);
      }
      S.zones.push(Z);
    });
    S.clock = (y) => 0.12 + clamp((y - BASE) / 3.2, 0, 1) * 0.3;
    S.strike = [0.8, 0.975];
    S.noScaffold = true;
    S.closed = Math.max(...S.zones.map((Z) => Z.closed)) + 0.04;
    // Low staging down the outer sides.
    for (const s of [-1, 1]) {
      const z = s * (S.hz - 0.7);
      for (let k = 0; k < 4; k++) {
        const x = -6 + k * 3;
        stage(W, [x, z - s * 0.45], [x + 3, z - s * 0.45], [x, z + s * 0.45], [x + 3, z + s * 0.45], BASE, BASE + 1.3, 0.15 + k * 0.03, 0.86 + k * 0.015, k, k === 3, BASE);
      }
    }
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      const Z = S.zones.find((T) => inside(T, q.cx, q.cz, 0.8)) || S.zones[0];
      if (q.y0 > BASE + 2.2 && q.w < 3) return place(q, Math.min(END - 0.04, Z.rise.f(q.cx) + 0.05), 0.04);
      if (q.fit && q.x0 <= Z.x1 - 0.5 && Math.max(q.w, q.d) < 4) return place(q, Math.min(END - 0.04, Z.rise.f(q.cx) + 0.06), 0.04);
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
      const w0 = a + per * 0.4, w1 = a + per * (last ? 1 : 0.82);
      knots.push([b + 0.001, w0], [b + H, w1]);
      const rr = R(b + H) - 0.9;
      for (let k = 0; k < seg; k += seg > 4 ? 2 : 1) {
        const an = (k / seg) * TAU + rot, x = Math.cos(an) * rr, z = Math.sin(an) * rr;
        W.when(i ? a - per * 0.1 : 0.03 + k * 0.004, 0.04, a + per * 0.35, 0.03); cage(W, x, b, z, H + 0.4, 0.16);
        W.when(a + per * 0.05 + (k / seg) * per * 0.15, per * 0.2, cover, 0.01).use(CONC, COL.conc).box(x, b, z, 0.55, H - 0.2, 0.55, { lo: 0.6 });
      }
      // Bars standing out of the wall head.
      W.use(BAR, COL.bar);
      const nb = seg === 4 ? 32 : 32, top = last ? b + H - 0.1 : b + H + 0.8;
      const bp = (k, y) => { const an = (k / nb) * TAU, c = Math.cos(an), s = Math.sin(an), m = seg === 4 ? Math.max(Math.abs(c), Math.abs(s)) / Math.SQRT1_2 : 1, rb = (R(Math.min(y, y1)) - 0.35) / m; return [c * rb, y, s * rb]; };
      for (let k = 0; k < nb; k++) {
        W.when(a + per * 0.1 + (Math.floor(k / 4) % 4) * 0.012, 0.04, last ? t1 : w1 + per * 0.1, 0.03);
        W.rod(bp(k, b + 0.1), bp(k, top - hash(k) * 0.25), 0.02);
        for (let y = b + 0.3; y < top - 0.1; y += 0.6) W.rod(bp(k, y), bp(k + 1, y), 0.014, true);
      }
      W.when(w0, w1 - w0, cover, 0.01, true).use(CONC, COL.conc, 0).drum(0, 0, b, b + H - 0.02, R(b) - 0.1, R(b + H) - 0.1, 0.45, seg, 0.65, rot);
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
    S.clock = R.f; S.gearAt = [t2 + 0.02, END - t2 - 0.03]; S.strike = [t2 + 0.04, 0.975]; S.closed = t2 + 0.02;
    S.zones.push({ x0: -4, x1: 4, z0: -4, z1: 4 });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      if (q.y0 >= top - 0.15) return Math.max(q.w, q.d) > 3.5 ? roof : place(q, Math.min(END - 0.05, t2 + hash(q.s) * 0.1), 0.05);
      if (Math.hypot(q.cx, q.cz) > 4.2) return place(q, t2 + hash(q.s) * 0.12, 0.05);
      if (q.fit && q.kind !== 0 && Math.max(q.w, q.d) < 3) return place(q, Math.min(END - 0.05, R.f(q.y1) + 0.04 + hash(Math.round(Math.atan2(q.cz, q.cx) * 2)) * 0.08), 0.04);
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
    S.clock = R.f; S.strike = [t2 - 0.04, 0.97]; S.closed = t2 + 0.02;
    S.zones.push({ x0: -5, x1: 5, z0: -5, z1: 5 });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      if (q.y0 >= top - 0.1) return Math.max(q.w, q.d) > 5 || q.h < 0.05 ? roof : place(q, Math.min(END - 0.04, mix(t1, t2, (q.cx + 5) / 10) + 0.05), 0.05);
      if (q.fit && q.kind !== 0 && Math.max(q.w, q.d) < 3) return place(q, Math.min(END - 0.05, R.f(q.y1) + 0.06), 0.04);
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
      // Shuttering goes up in lifts ahead of the pour.
      for (let l = 0; l < 4; l++) {
        const ya = BASE + 0.2 + l * 1.5, ta = R.f(ya), tb = R.f(ya + 1.5);
        W.when(ta - 0.05, 0.03, tb + 0.03, 0.03).use(PLY, COL.ply, 0.2).box(x, ya, z, 1.5, 1.48, 1.5, { lo: 0.9, under: true });
        W.use(STEEL, COL.iron);
        for (const f of [0.35, 1.1]) W.box(x, ya + f, z, 1.62, 0.08, 1.62, { join: true });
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
      W.girder([1, BASE + 0.45 + l * 0.45, z], [9, BASE + 0.45 + l * 0.45, z], 0.25, 0.22);
    }
    [[4, -4.5, 0], [8, -3.5, 1], [-4, -5, 4], [-3.5, 4, 2], [6, -0.5, 3], [-4, 0, 5]].forEach(([x, z, k], i) => store(W, k, x, BASE + 0.2, z, i % 2 === 1, 0.14 + i * 0.02, 0.6 + i * 0.05));
    S.clock = R.f; S.gearAt = [0.72, 0.16]; S.strike = [0.78, 0.96]; S.closed = 0;
    S.zones.push({ x0: -cx, x1: cx, z0: -hd, z1: hd });
    return (q) => {
      if (onSlab(q)) return ALWAYS;
      const long = Math.max(q.w, q.d);
      if (q.y1 < BASE + 0.6) return long > 4 ? deck : place(q, deck.f(q.cx) + 0.03, 0.04);
      if (q.y0 > gy - 1.2) return long > 5 ? run : place(q, run.f(q.cz) + 0.04 + hash(q.s) * 0.06, 0.05);
      if (q.x1 < -cx + 4.8 && q.y0 > BASE + 3.2 && Math.abs(q.cx + cx) > 0.8) return long > 4 ? shed : place(q, shed.f(q.cz) + 0.05, 0.05);
      if (q.h > 3) return q.fit && q.kind !== 0 && Math.abs(Math.abs(q.cx) - cx) > 1.2 ? rise(ramp([[q.y0, 0.62], [q.y1 + 0.01, 0.68]])) : R;
      return place(q, clamp(0.3 + (q.y0 - BASE) * 0.06 + hash(Math.round(q.cx / 2) * 7 + Math.round(q.cz / 2)) * 0.25, 0.3, 0.8), 0.05);
    };
  }

  /** Anything else rises as js/fp/site.js has it. */
  function plain(S) {
    const P = S.P, knots = [[BASE - 0.5, 0.05]];
    for (let i = 0; i <= 12; i++) { const y = mix(BASE, P.hi, i / 12); knots.push([y, 0.06 + (K.whenAt(P, y) / P.end) * 0.82]); }
    const R = rise(ramp(knots));
    S.clock = R.f;
    for (const q of P.masses) if (!q.slim && q.H) S.zones.push(q);
    S.closed = END;
    return (q) => (onSlab(q) ? ALWAYS : follow(q, R));
  }

  /**
   * One lift of one bay of tube-and-fitting scaffold. a, b stand by the wall, c, d outside.
   * `foot` is where the standards stand on the lowest lift, else null.
   */
  function stage(W, a, b, c, d, y0, y1, on, off, i, last, foot, ladder) {
    const span = 0.025, V = (pt, y) => [pt[0], y, pt[1]];
    const mid = (s, t, f) => [s[0] + (t[0] - s[0]) * f, s[1] + (t[1] - s[1]) * f];
    const len = Math.hypot(d[0] - c[0], d[1] - c[1]) || 1, deep = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    const ux = (d[0] - c[0]) / len, uz = (d[1] - c[1]) / len, ox = (c[0] - a[0]) / deep, oz = (c[1] - a[1]) / deep;
    const ext = (pt, k, o) => [pt[0] + ux * k + ox * (o || 0), pt[1] + uz * k + oz * (o || 0)];
    const tube = 0.032, low = foot == null ? y0 : foot;
    const ends = last ? [[a, c], [b, d]] : [[a, c]];
    // Standards and transoms.
    W.when(on, span, off + 0.012, span).use(TUBE, COL.pole, 0.15);
    ends.forEach(([u, w], k) => {
      W.beam(V(w, low), V(w, y1 + 1.1), tube, tube, { join: k > 0, mode: SLIDE });
      W.beam(V(u, low), V(u, y1 + 0.25), tube, tube, { join: true });
    });
    W.when(on + 0.006, span, off + 0.008, span).use(TUBE, COL.pole, 0.15);
    W.beam(V(ext(c, -0.15), y1 - 0.12), V(ext(d, 0.15), y1 - 0.12), tube, tube, { drop: [0, 0.4, 0] });
    W.beam(V(ext(a, -0.1), y1 - 0.12), V(ext(b, 0.1), y1 - 0.12), tube, tube, { join: true });
    for (const f of last ? [0, 1] : [0]) W.beam(V(ext(mid(a, b, f), 0, -0.1), y1 - 0.06), V(ext(mid(c, d, f), 0, 0.12), y1 - 0.06), tube, tube, { join: true });
    if (foot != null) W.beam(V(c, y0 + 0.2), V(d, y0 + 0.2), tube, tube, { join: true });
    // Couplers.
    W.use(STEEL, COL.iron);
    for (const [, w] of ends) W.box(w[0], y1 - 0.18, w[1], 0.11, 0.12, 0.11, { join: true });
    if (foot != null) { W.use(WOOD, mul(COL.wood, 0.7)); for (const [u, w] of ends) for (const pt of [u, w]) W.box(pt[0], Math.max(foot, 0.2) - 0.01, pt[1], 0.3, 0.05, 0.3, { join: true }); }
    // Boards laid side by side, overlapping the next bay.
    W.when(on + 0.012, span, off + 0.004, span);
    const nb = 3, bw = (deep - 0.08) / nb, lap = (i % 2) * 0.045;
    for (let k = 0; k < nb; k++) {
      const f = (0.04 + (k + 0.5) * bw) / deep, j = hash(i * 3.1 + k + y1);
      W.use(WOOD, COL.wood, 0.4);
      W.beam(V(ext(mid(a, c, f), -0.12 - j * 0.1), y1 + lap), V(ext(mid(b, d, f), 0.12 + j * 0.12), y1 + lap), bw / 2 - 0.008, 0.022, { stout: true, caps: true, join: k > 0, drop: [0, 0.5, 0] });
    }
    // Toe board and guard rails.
    W.when(on + 0.02, span, off, span).use(WOOD, COL.wood, 0.3);
    W.beam(V(ext(c, 0, -0.05), y1 + 0.13), V(ext(d, 0, -0.05), y1 + 0.13), 0.02, 0.1, { stout: true, caps: true, drop: [0, 0.4, 0] });
    W.use(TUBE, COL.pole, 0.15);
    W.beam(V(c, y1 + 1.05), V(d, y1 + 1.05), tube, tube, { join: true });
    W.beam(V(c, y1 + 0.58), V(d, y1 + 0.58), tube, tube, { join: true });
    if (last) W.beam(V(b, y1 + 1.0), V(d, y1 + 1.0), tube, tube, { join: true });
    // Facade bracing in a zigzag.
    if (i % 2 === 0) {
      W.when(on + 0.015, span, off + 0.004, span).use(TUBE, mul(COL.pole, 0.9), 0.1);
      const flip = (Math.round(y1 / 2) + i) % 2;
      W.beam(V(ext(flip ? d : c, 0, 0.07), y0 + 0.1), V(ext(flip ? c : d, 0, 0.07), y1 - 0.15), tube, tube, { mode: SLIDE });
    }
    if (ladder) {
      W.when(on + 0.02, span, off, span).use(WOOD, mul(COL.wood, 0.9));
      const s0 = mid(mid(a, c, 0.5), mid(b, d, 0.5), 0.3), s1 = mid(mid(a, c, 0.5), mid(b, d, 0.5), 0.3 + 0.7 / len);
      const L = (t, e) => V(ext(mid(s0, s1, t), 0, e), mix(y0, y1 + 1, t));
      W.beam(L(0, -0.22), L(1, -0.22), 0.025, 0.04, { mode: SLIDE }); W.beam(L(0, 0.22), L(1, 0.22), 0.025, 0.04, { join: true });
      for (let t = 0.1; t < 1; t += 0.3 / (y1 - y0 + 1)) W.rod(L(t, -0.22), L(t, 0.22), 0.02, true);
    }
  }

  /** Scaffolding on the bays js/fp/site.js fitted to the model, retimed and kept near the footprint. */
  function scaffold(S) {
    if (S.noScaffold) return;
    const W = S.W, P = S.P, [s0, s1] = S.strike, M = P.members;
    let tallest = 3;
    for (const m of M) if (m.on !== -1) tallest = Math.max(tallest, m.a[1], m.b[1]);
    const clock = (x, y, z) => {
      const Z = S.zones.find((T) => T.top && T.closed && y > T.top - 0.3 && inside(T, x, z, 2));
      if (Z) return mix(Z.closed - 0.03, END - 0.1, clamp((y - Z.top) / Math.max(2, tallest - Z.top), 0, 1));
      return S.clock(Math.max(BASE, y));
    };
    const lim = (pt, e) => [clamp(pt[0], -S.hx - e, S.hx + e), clamp(pt[1], -S.hz - e, S.hz + e)];
    // Read the bays back out of the layout: standards and transoms, then ledger, rail and boards.
    let ends = [], bay = -1, prev = null, run = 0, prevY = 0;
    for (let i = 0; i < M.length; i++) {
      const m = M[i];
      if (m.on === -1) continue;
      if (m.r === 0.05) { ends.push({ a: [m.a[0], m.a[2]], c: [m.b[0], m.b[2]], low: M[i - 2].a[1] }); continue; }
      if (m.r !== 0.055 || !ends.length) continue;
      const y1 = m.a[1] + 0.12, d = [m.b[0], m.b[2]], E = ends[0], last = ends.length > 1;
      const key = E.a[0] + ',' + E.a[1];
      if (key !== prev) { bay++; prev = key; run = 0; }
      const y0 = run ? prevY : E.low < 0 ? BASE : E.low;
      const b = last ? ends[1].a : [d[0] - (E.c[0] - E.a[0]), d[1] - (E.c[1] - E.a[1])];
      ends = [];
      prevY = y1;
      const first = run++ === 0;
      // Long runs are broken up, so that the frame shows between them.
      const sparse = M.length > 240, skip = (k) => sparse && k % 5 >= 3;
      if (skip(bay)) continue;
      const A = lim(E.a, 0.2), B = lim(b, 0.2), Cc = lim(E.c, 0.9), Dd = lim(d, 0.9);
      if (Math.hypot(Dd[0] - Cc[0], Dd[1] - Cc[1]) < 0.8 || Math.hypot(Cc[0] - A[0], Cc[1] - A[1]) < 0.3) continue;
      const on = clamp(clock(A[0], y0 + (y1 - y0) * 0.4, A[1]) - 0.07 + hash(bay) * 0.02, 0.08, END - 0.12);
      const down = 1 - clamp(y1 / tallest, 0, 1);
      const off = Math.min(0.94, Math.max(on + 0.08, s0 + down * (s1 - s0 - 0.06) * (0.85 + 0.15 * hash(bay + 7))));
      const out = Math.abs(Cc[0]) > S.hx || Math.abs(Cc[1]) > S.hz;
      stage(W, A, B, Cc, Dd, y0, y1, on, off, bay, last || skip(bay + 1), first ? (out ? -0.6 : y0) : null, bay % 7 === 1);
      if (hash(bay * 2.3 + y1) < 0.1 && off - on > 0.2) {
        W.when(on + 0.06, 0.025, on + (off - on) * 0.7, 0.025).use(BLOCK, COL.block).box((A[0] + Dd[0]) / 2, y1 + 0.07, (A[1] + Dd[1]) / 2, 0.5, 0.44, 0.5);
      }
    }
  }

  /** Stores on whatever slab is left open. */
  function yardStores(S) {
    const W = S.W, want = S.hx > 6 ? 5 : 0;
    let n = 0;
    const low = [].concat(...S.P.meshes.filter((m) => !m.fit).map((m) => m.parts)).filter((q) => !onSlab(q) && q.y0 < BASE + 1.5 && Math.max(q.w, q.d) > 0.8);
    for (let t = 0; t < 80 && n < want; t++) {
      const x = (hash(t * 3.3 + S.hx) * 2 - 1) * (S.hx - 2), z = (hash(t * 7.1 + S.hz + 1) * 2 - 1) * (S.hz - 2);
      if (S.zones.some((Z) => inside(Z, x, z, 2.6)) || low.some((q) => inside(q, x, z, 1.6))) continue;
      if (S.taken.some((s) => Math.hypot(s[0] - x, s[1] - z) < 4)) continue;
      S.taken.push([x, z]);
      store(W, n * 2 + 1 + (n > 2 ? 1 : 0), x, BASE, z, hash(t) < 0.5, -0.05, 0.7 + n * 0.05, 0.9);
      n++;
    }
  }

  // ---------- cutting ----------

  function Cutter(o, m, own) {
    this.o = o; this.m = m; this.g0 = own ? null : o.geometry; this.own = !!own; this.vis = o.visible;
    this.g = new THREE.BufferGeometry();
    if (own) o.geometry = this.g;
    this.list = m.sorted.map((A) => {
      const out = new THREE.BufferAttribute(new Float32Array(m.cap * A.w), A.w).setUsage(THREE.DynamicDrawUsage);
      this.g.setAttribute(A.name, out);
      return { w: A.w, s: A.s, pre: A.d, d: out.array, out, pos: A.name === 'position' };
    });
    this.P = this.list.find((l) => l.pos).d;
    this.g.boundingSphere = m.g.boundingSphere.clone(); this.g.boundingSphere.radius += 3;
    this.g.setDrawRange(0, 0);
    this.done = 0; this.next = 0; this.live = []; this.at = -1e9; this.n = 0;
  }
  Cutter.prototype.copy = function (v) {
    const n = this.n++;
    for (let i = 0; i < this.list.length; i++) { const l = this.list[i], w = l.w; for (let e = 0; e < w; e++) l.d[n * w + e] = l.s[v * w + e]; }
  };
  Cutter.prototype.lerp = function (u, v, t) {
    const n = this.n++;
    for (let i = 0; i < this.list.length; i++) { const l = this.list[i], w = l.w; for (let e = 0; e < w; e++) { const a = l.s[u * w + e]; l.d[n * w + e] = a + (l.s[v * w + e] - a) * t; } }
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
      const v0 = k * 3, n0 = this.n;
      let c, G = null, drop = 0;
      if (m.gi[k] >= 0) {
        // Set down whole: it comes into view from the foot up as it is lowered onto its seat.
        G = m.grows[m.gi[k]];
        const f = (p - G.t0) / (G.t1 - G.t0);
        c = Math.min(1.01, f * G.quick); drop = G.drop * (1 - f) * (1 - f);
      } else c = m.ri[k] >= 0 ? lv[m.ri[k]] : p;
      const d0 = T[v0] - c, d1 = T[v0 + 1] - c, d2 = T[v0 + 2] - c, inside3 = (d0 < 0) + (d1 < 0) + (d2 < 0);
      if (inside3 === 0) continue;
      if (inside3 === 3) { if (!G) continue; this.copy(v0); this.copy(v0 + 1); this.copy(v0 + 2); }
      else {
        const lone = inside3 === 1, d = [d0, d1, d2];
        const i = (d0 < 0) === lone ? 0 : (d1 < 0) === lone ? 1 : 2, j = (i + 1) % 3, l = (i + 2) % 3;
        const tj = d[i] / (d[i] - d[j]), tl = d[i] / (d[i] - d[l]);
        if (lone) { this.copy(v0 + i); this.lerp(v0 + i, v0 + j, tj); this.lerp(v0 + i, v0 + l, tl); }
        else { this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + j); this.copy(v0 + l); this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + l); this.lerp(v0 + i, v0 + l, tl); }
      }
      if (G) for (let v = n0 * 3; v < this.n * 3; v += 3) { this.P[v] += G.ux * drop; this.P[v + 1] += G.uy * drop; this.P[v + 2] += G.uz * drop; }
    }
    for (const l of this.list) K.send(l.out, from * 3, this.n);
    this.g.setDrawRange(0, this.n);
  };

  // ---------- a site ----------

  const own = (g, mat, v) => { const o = new THREE.Mesh(g, mat); o.castShadow = v.shadow !== false; o.receiveShadow = true; o.userData.groundSite = true; return o; };

  /** The fittings this building will wear, undefined while they are still being laid out. */
  function fittings(b, dist, wait) {
    const Dr = D.FPDress;
    if (!Dr || !Dr.ahead || Dr.off || b.type === 'concrete') return null;
    if (dist > REACH) return undefined;
    return Dr.ahead(THREE, b, wait);
  }

  function dress(A, S) {
    const obj = A.obj, v = A.v;
    A.S = S; A.cutters = []; A.extras = []; A.p = -1; A.whole = false;
    const body = obj.children.find((c) => c.name === 'body'), piv = obj.children.find((c) => c.name === 'mover');
    for (const m of S.meshes) {
      if (m.extra) { const o = own(m.g, m.mat, v); A.extras.push([o, m.extra === 'jib' ? piv : body]); A.cutters.push(new Cutter(o, m, true)); continue; }
      const o = find(obj, m.path);
      if (o && o.isMesh) A.cutters.push(new Cutter(o, m));
    }
    A.old = S.hidden ? find(obj, S.hidden) : null;
    A.moving = new Moving(S.works);
    A.mesh = own(A.moving.g, makeKit().m, v); A.mesh.name = 'ground-site';
    A.extras.push([A.mesh, obj]);
    A.skin = null;
    if (S.skin) { const o = own(S.skin.g, kit.m, v); o.castShadow = false; A.skin = new Cutter(o, S.skin, true); A.extras.push([o, obj]); }
  }
  function strip(A) {
    for (const [o] of A.extras) o.removeFromParent();
    for (const c of A.cutters) c.g.dispose();
    if (A.skin) A.skin.g.dispose();
    A.moving.g.dispose();
  }
  const worn = (A, c) => (A.whole ? (A.far && c.m.g.userData.far) || c.m.g : c.g);

  function show(A, on) {
    if (A.on === on) return;
    A.on = on;
    for (const c of A.cutters) if (!c.own) { c.o.geometry = on ? worn(A, c) : c.g0; c.o.visible = c.vis && (!on || A.whole || c.n > 0); }
    for (const o of A.lamps) o.visible = !on || (A.lit && !A.fallen);
    if (A.old) A.old.visible = !on;
    if (!on) paint(A);
    if (on) {
      for (const [o, parent] of A.extras) { o.castShadow = A.skin && o === A.skin.o ? false : A.v.shadow !== false; parent.add(o); }
      for (const M of A.movers) { M.c.rotation.y = M.r1; M.c.position.z = M.z1; }
      paint(A);
    } else {
      for (const [o] of A.extras) o.removeFromParent();
      for (const M of A.movers) { M.c.rotation.y = M.r; M.c.position.z = M.z; }
    }
  }

  /** The number is stencilled on once the walls stand. */
  function paint(A) {
    const W = A.on && A.painted ? A.mark : undefined;
    for (const c of A.cutters) if (A.mark && (c.m.extra === 'body' || (!c.own && c.o.parent.name === 'body')) && c.o.material.userData.worn) { if (W) c.o.worn = W; else if (c.o.worn === A.mark) delete c.o.worn; }
  }
  function stencil(A, p, dist) {
    const want = p >= 0.86 && !A.pending && A.b.type !== 'concrete' && !!D.FPNumbers && dist < D.FPNumbers.FAR + 25;
    if (want && A.mark === undefined) {
      const b = A.b, Sc = D.FPScars;
      if (!Sc || !Sc.stencil || !D.FPModels.numbers) A.mark = null;
      else if (A.v.marks || !D.FPModels.prepareNumbers || D.FPModels.prepareNumbers(b.type, b.owner, b.tileW, b.tileH, 1)) A.mark = Sc.stencil(A.v.marks || D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH), b.id);
    }
    const on = want && !!A.mark;
    if (on !== !!A.painted) { A.painted = on; paint(A); }
  }

  /** Machinery comes round to where it will be when it starts. */
  function pose(A, p) {
    if (!A.movers.length || !C || !C.state || !D.FPModels.animate) return;
    const pw = C.game && C.game.power && C.game.power[A.b.owner];
    if (pw && pw.ratio < 0.5) return;
    if (p < A.S.gearAt[0] - 0.02) return;
    D.FPModels.animate(A.v.parts, C.state.time + A.b.id * 1.7);
    for (const M of A.movers) { M.r1 = M.c.rotation.y; M.z1 = M.c.position.z; }
  }

  function open(three, b, v, host, dist) {
    if (api.off || v.dress !== undefined) return null;
    THREE = three; K = D.FPSite.kit;
    const t0 = performance.now();
    const V = fittings(b, dist, api.wait);
    const S = planOf(b.type, v.obj, host.P, V || null);
    if (!S) return null;
    const A = { host, b, v, obj: v.obj, lamps: host.dark, movers: [], on: false, wait: 0, lit: false, far: false, pending: V === undefined, emit: 0.2, fallen: false };
    for (const c of (v.parts && v.parts.movers) || []) A.movers.push({ c, r: c.rotation.y, z: c.position.z, r1: c.rotation.y, z1: c.position.z });
    dress(A, S);
    A.far = dist > S.lod;
    A.show = (on) => show(A, on);
    A.free = () => { if (b.buildProgress >= 1 && v.parts && v.parts.turret && D.FPTurrets && D.FPTurrets.settle) D.FPTurrets.settle(v, b); sites.delete(A); if (A.on) show(A, false); strip(A); };
    A.fall = () => { sites.delete(A); A.painted = false; paint(A); show(A, true); A.fallen = true; for (const o of A.lamps) o.visible = false; };
    A.step = (p, dt, d, fx) => advance(A, p, dt, d, fx);
    sites.add(A);
    stats.opened++; stats.openMs += performance.now() - t0;
    return A;
  }

  function advance(A, p, dt, dist, fx) {
    if (A.pending && dist <= REACH && (!C || C.prep > 0)) {
      const t0 = performance.now(), V = fittings(A.b, dist, C ? C.prep : 2);
      if (C) C.prep -= Math.max(0.1, performance.now() - t0);
      if (V !== undefined) {
        A.pending = false;
        if (V) {
          show(A, false);
          const S = planOf(A.b.type, A.obj, A.host.P, V);
          if (S) { strip(A); dress(A, S); stats.upgrades++; }
          show(A, true);
        }
      }
    }
    const lit = p >= LIT;
    if (lit !== A.lit) { A.lit = lit; if (A.on) for (const o of A.lamps) o.visible = lit; }
    if (A.on) { pose(A, p); stencil(A, p, dist); }
    const far = dist > (A.far ? A.S.lod - 10 : A.S.lod);
    if (far !== A.far) { A.far = far; if (A.whole && A.on) for (const c of A.cutters) c.o.geometry = worn(A, c); }
    if (fx && fx.work && dist < 170 && p < 0.95 && (A.emit -= dt) <= 0) {
      const S = A.S, o = A.obj.position, k = clamp((S.hx + S.hz) / 20, 0.6, 1.2);
      A.emit = ((dist < 100 ? 0.5 : 1) * (0.6 + Math.random() * 0.8)) / k;
      if (S.spots.length && p > 0.1 && p < END && Math.random() < 0.65) {
        const s = S.spots[Math.floor(Math.random() * S.spots.length)];
        fx.work(o.x + s[0], o.y + BASE + (s[1] - BASE) * clamp(p / 0.8, 0.1, 1) + 0.5, o.z + s[2], o.y + 0.5, k);
      } else {
        const a = Math.random() * 6.283, c = Math.cos(a), s = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(s));
        fx.work(o.x + (c / m) * S.hx * 0.95, o.y + 1.1, o.z + (s / m) * S.hz * 0.95, o.y + 0.2, k * 1.2);
      }
    }
    A.wait -= dt;
    if (A.p >= 0 && (p === A.p || (A.wait > 0 && Math.abs(p - A.p) < 0.05) || (C && C.budget <= 0 && A.wait > -0.3))) return;
    const t0 = performance.now();
    A.moving.move(p);
    const whole = p >= WHOLE;
    if (!whole) for (const c of A.cutters) c.cut(p);
    if (whole !== A.whole) { A.whole = whole; for (const c of A.cutters) if (A.on || c.own) c.o.geometry = worn(A, c); }
    for (const c of A.cutters) if (A.on || c.own) c.o.visible = c.vis && (whole || c.n > 0);
    if (A.skin) { const vis = p < A.S.closed; A.skin.o.visible = vis; if (vis) A.skin.cut(p); }
    A.mesh.visible = A.moving.live > 0;
    A.p = p;
    const ms = performance.now() - t0;
    if (C) C.budget -= ms;
    stats.cuts++; stats.cutMs += ms; if (stats.cuts > 20) stats.cutWorst = Math.max(stats.cutWorst, ms);
    A.wait = (dist < 50 ? 0.04 : dist < 100 ? 0.06 : dist < 200 ? 0.12 : 0.4) * (1 + sites.size / 10);
  }

  const api = {
    stats, off: false, wait: 0,
    open,
    /** Plan a site of this model ahead, about `ms` at a time, with fittings V or without. True once ready. */
    prepare(three, obj, type, V, ms) {
      if (api.off || !D.FPSite) return true;
      THREE = three; K = D.FPSite.kit;
      const P = K.planOf(three, obj, type);
      return !P || planAhead(type, obj, P, V || null, ms);
    },
    /** Once a frame in the tank view, before buildings are synced. */
    begin(game, state, camera) {
      if (!C) C = {};
      C.game = game; C.state = state; C.budget = 2; C.prep = 2.5;
      if (kit && camera) kit.U.uPx.value = 0.0012 * ((camera.fov || 70) / 70);
    },
    /** A stand-in whose shader js/fp/prelink.js compiles ahead. */
    probe(three) { THREE = three; try { return makeKit().probe; } catch (e) { return null; } },
    /** Work towards probe() about `ms` at a time. True once it is ready. */
    prepareProbe(three, ms) {
      if (kit) return true;
      THREE = three;
      if (!woodJob) woodJob = wooding();
      const end = performance.now() + ms;
      let s;
      do s = woodJob.next(); while (!s.done && performance.now() < end);
      if (!s.done) return false;
      const made = s.value;
      woodJob = (function* () { return made; })();
      try { makeKit(); } catch (e) { /* probe() reports it */ }
      return true;
    },
    clear() { for (const A of Array.from(sites)) A.free(); C = null; },
    count: () => sites.size,
    list: () => Array.from(sites),
    /** For comparison with the sites of js/fp/site.js. */
    toggle(on) { for (const A of sites) D.FPSite.kit.swap(A.host, !on); },
  };
  D.FPBuildSite = api;
})(typeof window !== 'undefined' ? window : globalThis);
