/* global Dune2 */
/**
 * Numbers painted on tanks and buildings, small enough to show only from nearby. Each model is searched once for a clear
 * patch of surface on the wanted sides; every number in view is then one quad of a
 * single instanced draw.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null, mat = null, shared = null;

  const ADVANCE = 0.62; // width of one digit over its height
  const ASPECT = 2.0;   // patch width over height that sizes are measured against
  // Heights in meters. Numbers are meant to be read up close and to vanish with distance.
  const TANK = 0.26, BUILDING = 0.65;
  const MAN = 1.8;      // a soldier's height; buildings carry their number at twice this
  const FADE = [110, 170], FAR = 85; // in figure heights, and the most meters any number shows from
  const cache = new Map();

  // ---------- digits ----------
  // Each cell of the atlas holds one figure (GW x GH) inside a margin for its edging.
  const CW = 96, CH = 144, GW = 72, GH = 116;

  function atlas() {
    const c = document.createElement('canvas');
    c.width = CW * 10;
    c.height = CH;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, CH);
    g.font = 'bold 128px "DIN Condensed", "DIN Alternate", "Bahnschrift", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    const m = g.measureText('0');
    const capH = m.actualBoundingBoxAscent || 92;
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 10; i++) {
      const s = String(i);
      const q = g.measureText(s === '1' ? '4' : s);
      const gw = (q.actualBoundingBoxLeft + q.actualBoundingBoxRight) || 70;
      const inner = GH, ky = GH / capH, kx = (GW / (GH * ADVANCE)) * Math.min(ky, (GH * ADVANCE * 0.84) / gw);
      g.save();
      g.beginPath();
      g.rect(i * CW, 0, CW, CH);
      g.clip();
      g.translate(i * CW + CW / 2, CH / 2 + inner / 2);
      g.scale(kx, ky);
      const own = g.measureText(s);
      const shift = ((own.actualBoundingBoxLeft || 0) - (own.actualBoundingBoxRight || 0)) / 2;
      g.strokeStyle = g.fillStyle = '#0f0';
      g.lineWidth = 18 / ky;
      g.strokeText(s, shift, 0);
      g.fillText(s, shift, 0);
      g.fillStyle = '#f00';
      g.fillText(s, shift, 0);
      g.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    t.colorSpace = THREE.NoColorSpace;
    return t;
  }

  // ---------- drawing ----------
  const VERTEX = `
    // num: value, figure count, opacity, black ink. look: edging, and how the quad curls back along x and y.
    vLook = vec3(look.x, num.zw);
    vNum = vec4(num.xy, (position.x + 0.5) * num.y, position.y);
    objectNormal = normalize(vec3(2.0 * look.y * position.x, 2.0 * look.z * position.y, 1.0));`;
  const PARS = `
    varying vec4 vNum; varying vec3 vLook;
    float nh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float nn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(nh(i), nh(i + vec2(1, 0)), f.x), mix(nh(i + vec2(0, 1)), nh(i + vec2(1, 1)), f.x), f.y); }`;
  // Red of the atlas is the figure, green its dark edging.
  const PAINT = `
    float figs = floor(vNum.y + 0.5), val = floor(vNum.x + 0.5);
    float slot = clamp(floor(vNum.z), 0.0, figs - 1.0);
    float pw = 1.0;
    for (int i = 0; i < 8; i++) if (float(i) < figs - 1.0 - slot) pw *= 10.0;
    float dig = mod(floor((val + 0.5) / pw), 10.0);
    vec2 sc = vec2(${(CW / GW).toFixed(4)}, ${(CH / GH).toFixed(4)});
    vec2 cell = clamp(vec2(vNum.z - slot - 0.5, vNum.w) / sc + 0.5, 0.01, 0.99);
    vec2 g = vec2(vNum.z, vNum.w) / (sc * vec2(10.0, 1.0));
    vec2 ink = textureGrad(map, vec2((dig + cell.x) / 10.0, cell.y), dFdx(g), dFdy(g)).rg;
    vec2 q = vec2(vNum.z * ${ADVANCE}, vNum.w) * 7.0 + mod(val, 97.0) * 1.37;
    float scuff = nn(q) * 0.6 + nn(q * 3.1) * 0.4;
    float keep = 0.8 + 0.2 * smoothstep(0.25, 0.5, scuff), fig = smoothstep(0.2, 0.65, ink.r);
    vec3 white = mix(vec3(0.02, 0.018, 0.016), vec3(0.95, 0.92, 0.84) * (0.9 + 0.1 * scuff), fig);
    // Flat black paint on vehicles, no edging.
    diffuseColor.rgb = mix(white, vec3(0.004), vLook.z);
    diffuseColor.a = mix(max(fig * 0.97, ink.g * vLook.x), ink.r * 0.97, vLook.z) * keep * vLook.y;`;

  function material() {
    const m = new THREE.MeshStandardMaterial({
      map: atlas(), roughness: 1, metalness: 0, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -4,
    });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 num; attribute vec4 look; varying vec4 vNum; varying vec3 vLook;')
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>' + VERTEX)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z -= look.y * position.x * position.x + look.z * position.y * position.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + PARS)
        .replace('#include <map_fragment>', PAINT);
    };
    m.customProgramCacheKey = () => 'painted-number';
    return m;
  }

  function init(three) {
    if (THREE) return;
    THREE = three;
    shared = { m: new THREE.Matrix4(), s: new THREE.Vector3() };
  }

  /** How far off a number of height h can still be seen at all. */
  const seen = (h) => Math.min(FAR, h * FADE[1]);

  /** A set of numbers redrawn every frame. */
  function batch(parent) {
    mat = mat || material();
    const B = { n: 0, cap: 0, mesh: null };
    const make = (cap) => {
      const old = B.mesh;
      const geo = new THREE.PlaneGeometry(1 + (CW - GW) / GW, CH / GH, 8, 4);
      const num = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const look = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('num', num);
      geo.setAttribute('look', look);
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.name = 'numbers';
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = true;
      m.renderOrder = 1; // over the hulls, under smoke
      m.count = 0;
      m.visible = false;
      if (old) {
        m.instanceMatrix.array.set(old.instanceMatrix.array);
        num.array.set(B.num.array);
        look.array.set(B.look.array);
        old.parent.remove(old);
        old.geometry.dispose();
        old.dispose();
      }
      B.mesh = m; B.num = num; B.look = look; B.cap = cap;
      parent.add(m);
    };
    make(128);
    return {
      /** Paint `value` on a spot carried by the world matrix `host`, if it shows from `eye`. */
      add(host, spot, value, eye) {
        const digits = String(value).length;
        // Keep the figures inside their patch, height first.
        const h = Math.min(spot.h, spot.w / (digits * ADVANCE)), w = h * digits * ADVANCE;
        const e = shared.m.multiplyMatrices(host, spot.m).scale(shared.s.set(w, h, 1)).elements;
        const far = seen(spot.h * Math.hypot(host.elements[0], host.elements[1], host.elements[2]));
        const show = Math.min(1, (1 - Math.hypot(e[12] - eye.x, e[13] - eye.y, e[14] - eye.z) / far) / (1 - FADE[0] / FADE[1]));
        if (show <= 0) return;
        if (B.n >= B.cap) make(B.cap * 2);
        B.mesh.setMatrixAt(B.n, shared.m);
        const o = B.n * 4, a = B.num.array, l = B.look.array;
        a[o] = value; a[o + 1] = digits; a[o + 2] = show; a[o + 3] = spot.black ? 1 : 0;
        l[o] = spot.black ? 0 : spot.edge; l[o + 1] = spot.bx * w * w; l[o + 2] = spot.by * h * h;
        B.n++;
      },
      end() {
        const m = B.mesh;
        m.count = B.n;
        m.visible = B.n > 0;
        if (B.n) for (const a of [m.instanceMatrix, B.num, B.look]) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, B.n * a.itemSize);
          a.needsUpdate = true;
        }
        B.n = 0;
      },
    };
  }

  // ---------- finding room ----------

  /** Triangles of some parts as flat arrays. parts: [{ geo, m?, host, grade(i) }]. */
  function soup(parts) {
    let n = 0;
    for (const p of parts) n += p.geo.attributes.position.count;
    const P = new Float32Array(n * 3), W = new Float32Array(n / 3), Hh = new Uint8Array(n / 3);
    const v = new THREE.Vector3();
    let o = 0;
    for (const { geo, m, host, grade } of parts) {
      const a = geo.attributes.position.array;
      for (let i = 0; i < a.length; i += 9) {
        const g = grade(geo.attributes, i / 3);
        if (g < 0) continue;
        for (let k = 0; k < 9; k += 3) {
          v.set(a[i + k], a[i + k + 1], a[i + k + 2]);
          if (m) v.applyMatrix4(m);
          P[o * 3 + k] = v.x; P[o * 3 + k + 1] = v.y; P[o * 3 + k + 2] = v.z;
        }
        W[o / 3] = g;
        Hh[o / 3] = host || 0;
        o += 3;
      }
    }
    return { P, W, H: Hh, n: o / 3 };
  }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  /** Depth of the outermost surface seen straight on along -N, on a grid over (U, V). */
  function* survey(S, N, V, cells, band) {
    const U = cross(V, N); // viewer faces -N, so right = V x N; (N = +z, V = +y) gives +x
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    const { P } = S;
    const Q = new Float32Array(S.n * 9);
    for (let i = 0; i < S.n * 9; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      const u = (Q[i] = x * U[0] + y * U[1] + z * U[2]), v = (Q[i + 1] = x * V[0] + y * V[1] + z * V[2]);
      Q[i + 2] = x * N[0] + y * N[1] + z * N[2];
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    if (band) (v0 = Math.max(v0, band[0])), (v1 = Math.max(v0 + 0.1, Math.min(v1, band[1])));
    const c = Math.max(u1 - u0, v1 - v0) / cells;
    const nu = Math.max(1, Math.ceil((u1 - u0) / c)), nv = Math.max(1, Math.ceil((v1 - v0) / c));
    const dep = new Float32Array(nu * nv).fill(-Infinity), wt = new Float32Array(nu * nv), host = new Uint8Array(nu * nv);
    for (let t = 0; t < S.n; t += 4096) { yield; raster(S, Q, u0, v0, c, nu, nv, dep, wt, host, t, Math.min(S.n, t + 4096)); }
    return { U, V, N, u0, v0, c, nu, nv, dep, wt, host };
  }
  function raster(S, Q, u0, v0, c, nu, nv, dep, wt, host, from, to) {
    for (let t = from; t < to; t++) {
      const i = t * 9;
      const ax = (Q[i] - u0) / c - 0.5, ay = (Q[i + 1] - v0) / c - 0.5, bx = (Q[i + 3] - u0) / c - 0.5, by = (Q[i + 4] - v0) / c - 0.5, cx = (Q[i + 6] - u0) / c - 0.5, cy = (Q[i + 7] - v0) / c - 0.5;
      const area = (bx - ax) * (cy - ay) + (cx - ax) * (ay - by);
      if (Math.abs(area) < 1e-8) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(nu - 1, Math.floor(Math.max(ax, bx, cx)));
      if (x0 > x1) continue;
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), y1 = Math.min(nv - 1, Math.floor(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const wb = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, wc = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area, wa = 1 - wb - wc;
        if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue;
        const d = wa * Q[i + 2] + wb * Q[i + 5] + wc * Q[i + 8], k = y * nu + x;
        if (d > dep[k]) (dep[k] = d), (wt[k] = S.W[t]), (host[k] = S.H[t]);
      }
    }
  }

  const GX = 9, GY = 5;
  const sx = [], sy = [];
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) (sx.push((i / (GX - 1)) * 2 - 1)), (sy.push((j / (GY - 1)) * 2 - 1));
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const qx = sx.map((v) => v * v - mean(sx.map((w) => w * w))), qy = sy.map((v) => v * v - mean(sy.map((w) => w * w)));
  const norm = (a) => a.reduce((s, v) => s + v * v, 0);
  const nx2 = norm(sx), ny2 = norm(sy), nqx = norm(qx), nqy = norm(qy);
  const buf = new Float32Array(sx.length);
  const K = sx.length;
  const SX = Float64Array.from(sx), SY = Float64Array.from(sy), QX = Float64Array.from(qx), QY = Float64Array.from(qy);
  // Sample columns and rows of the patch being tried, and the cell offsets they give.
  const CORNER = [K - 1, GX - 1, K - GX, K >> 1];
  const cols = new Int32Array(GX), rows = new Int32Array(GY), offs = new Int32Array(K);

  /**
   * Fit a gently sloping or bowed sheet to the surface under a patch centered on cell (i, j).
   * Gives up early when even a perfect fit could not lift `room` above zero.
   */
  function fit(G, i, j, hw, hh, o, room) {
    const dep = G.dep, hosts = G.host, wt = G.wt, floor = o.floor;
    const at0 = j * G.nu + i, host = hosts[at0 + offs[0]];
    // The far corners turn most hopeless patches away at once.
    for (let q = 0; q < 4; q++) {
      const at = at0 + offs[CORNER[q]], d = dep[at];
      if (d === -Infinity || d < floor || host !== hosts[at]) return null;
    }
    let sum = 0, wsum = 0;
    for (let k = 0; k < K; k++) {
      const at = at0 + offs[k], d = dep[at];
      if (d === -Infinity || d < floor || host !== hosts[at]) return null;
      buf[k] = d; sum += d; wsum += wt[at];
    }
    wsum /= K;
    if (wsum < o.least) return null;
    const a = sum / K;
    if (room + wsum * 2.5 - Math.min(G.cap, (G.front - a) * G.fall) < 0) return null;
    let b = 0, e = 0, f = 0, g = 0;
    for (let k = 0; k < K; k++) {
      const d = buf[k] - a;
      b += d * SX[k]; e += d * SY[k]; f += d * QX[k]; g += d * QY[k];
    }
    b /= nx2; e /= ny2;
    if (Math.abs(b / hw) > o.slope || Math.abs(e / hh) > (o.slopeV || o.slope)) return null;
    f = Math.max(-o.bow * hw, Math.min(0, f / nqx));
    g = Math.max(-o.bow * hh, Math.min(0, g / nqy));
    // Curl one way only.
    if (-f / (hw * hw) > -g / (hh * hh)) g = 0; else f = 0;
    const tol = o.tol * Math.max(hh * 2, o.give);
    let hi = -Infinity, lo = Infinity, rough = 0;
    for (let k = 0; k < K; k++) {
      const r = buf[k] - (a + b * SX[k] + e * SY[k] + f * QX[k] + g * QY[k]);
      if (r > hi) hi = r;
      if (r < lo) lo = r;
      if (hi - lo > tol) return null;
      rough += Math.abs(r);
    }
    return { i, j, hw, hh, a: a + f * (qx[0] - 1) + g * (qy[0] - 1), b: b / hw, e: e / hh, bx: -f / (hw * hw), by: -g / (hh * hh), host, wsum, gap: (hi - lo) / tol, rough: rough / K / tol };
  }

  /** The best patch on one side of a model. */
  function* seek(G, o) {
    let best = null, top = -Infinity, front = -Infinity;
    for (const d of G.dep) if (d > front) front = d;
    const step = o.step ? Math.max(1, Math.round(o.step / G.c)) : Math.max(1, Math.round(Math.max(G.nu, G.nv) / 60));
    const deep = Math.max(o.deep, 1e-3), deepest = o.deepest || Infinity;
    G.front = front; G.fall = 0.8 / deep; G.cap = deepest;
    for (const k of o.sizes) for (const asp of [ASPECT, 1.35]) {
      const hh = (o.size * k) / 2, hw = hh * asp;
      // Offsets from a whole cell round the same wherever the patch sits.
      const lay = () => {
        for (let q = 0; q < GX; q++) cols[q] = Math.round((sx[q] * hw) / G.c);
        for (let q = 0; q < GY; q++) rows[q] = Math.round((sy[q * GX] * hh) / G.c);
        for (let q = 0; q < K; q++) offs[q] = rows[(q / GX) | 0] * G.nu + cols[q % GX];
      };
      lay();
      const base = k * 2.2 + (asp / ASPECT) * 0.5;
      for (let j = 0; j < G.nv; j += step) {
        // Another search may use the shared offsets while this one rests.
        if (j && j % (step * 8) === 0) { yield; lay(); }
        const v = G.v0 + (j + 0.5) * G.c;
        if (o.v0 != null && (v - hh < o.v0 || v + hh > o.v1)) continue;
        if (j + rows[0] < 0 || j + rows[GY - 1] >= G.nv) continue;
        const offV = o.aim != null ? (Math.abs(v - o.aim) / o.reach) * (v > o.aim && o.above ? o.above : 1) : 0;
        // A bowed sheet's center may stand a little proud of the front, which earns a bonus.
        const slack = (o.bow * (hw + hh)) / deep + 1e-6;
        for (let i = 0; i < G.nu; i += step) {
          if (i + cols[0] < 0 || i + cols[GX - 1] >= G.nu) continue;
          const u = G.u0 + (i + 0.5) * G.c;
          const offU = o.aimU != null ? (Math.abs(u - o.aimU) / (o.reachU || o.reach)) * 0.6 : 0;
          const F = fit(G, i, j, hw, hh, o, base - offV - offU + slack - top);
          if (!F) continue;
          let s = base + F.wsum * 2.5 - F.gap * 0.6 - F.rough * 1.5 - Math.abs(F.b) * 0.5;
          s -= Math.min(deepest, ((front - F.a) / deep) * 0.8);
          if (o.aim != null) s -= offV;
          if (o.aimU != null) s -= offU;
          if (s > top && clear(G, F, o)) (top = s), (best = F);
        }
      }
      if (best && asp < ASPECT && (o.settle || k < 0.6)) break;
    }
    return best;
  }

  /** Check a patch cell by cell for thin fittings standing out of it and holes in it. */
  function clear(G, F, o) {
    if (o.rough) return true;
    const lim = o.tol * Math.max(F.hh * 2, o.give), pad = o.pad * F.hh;
    const x0 = Math.ceil(F.i - (F.hw + pad) / G.c), x1 = Math.floor(F.i + (F.hw + pad) / G.c);
    const y0 = Math.ceil(F.j - (F.hh + pad) / G.c), y1 = Math.floor(F.j + (F.hh + pad) / G.c);
    if (x0 < 0 || y0 < 0 || x1 >= G.nu || y1 >= G.nv) return false;
    let bad = 0;
    const most = (x1 - x0 + 1) * (y1 - y0 + 1) * (o.slack || 0.01);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const du = (x - F.i) * G.c, dv = (y - F.j) * G.c;
      const k = y * G.nu + x, r = G.dep[k] - (F.a + F.b * du + F.e * dv - F.bx * du * du - F.by * dv * dv);
      if ((Math.abs(r) > lim || (o.least > 0 && G.wt[k] === 0)) && ++bad > most) return false;
    }
    return true;
  }

  function place(G, F, o) {
    // Sit clear of every bump the coarse samples missed.
    const span = (n, half, at) => [Math.max(0, Math.floor(at - half / G.c)), Math.min(n - 1, Math.ceil(at + half / G.c))];
    const [x0, x1] = span(G.nu, F.hw, F.i), [y0, y1] = span(G.nv, F.hh, F.j);
    const res = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = G.dep[y * G.nu + x];
      if (d === -Infinity) continue;
      const du = (x - F.i) * G.c, dv = (y - F.j) * G.c;
      res.push(d - (F.a + F.b * du + F.e * dv - F.bx * du * du - F.by * dv * dv));
    }
    res.sort((p, q) => p - q);
    const lift = Math.min(res[Math.floor((res.length - 1) * 0.97)] || 0, o.tol * Math.max(F.hh * 2, o.give)) + F.hh * 0.02 + o.lift;
    const { U, V, N } = G;
    const u = G.u0 + (F.i + 0.5) * G.c, v = G.v0 + (F.j + 0.5) * G.c, d = F.a + lift;
    const mixv = (p, q, r) => [0, 1, 2].map((k) => U[k] * p + V[k] * q + N[k] * r);
    const X = unit(mixv(1, 0, F.b)), Z = unit(cross(X, mixv(0, 1, F.e))), Y = cross(Z, X);
    const at = mixv(u, v, d);
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...X), new THREE.Vector3(...Y), new THREE.Vector3(...Z)).setPosition(...at);
    return { m, w: F.hw * 2, h: F.hh * 2, bx: F.bx, by: F.by, host: F.host, edge: o.edge, black: !!o.black };
  }

  const SIDES = {
    front: [[0, 0, -1], [0, 1, 0]], back: [[0, 0, 1], [0, 1, 0]], left: [[-1, 0, 0], [0, 1, 0]], right: [[1, 0, 0], [0, 1, 0]],
    top: [[0, 1, 0], [0, 0, -1]],
  };

  /**
   * Spots for numbers on a model. `make` returns { parts, sides: [{ side, ... }] , ...defaults }.
   * A side falls back to looser limits, unless it is `spare` and can be left out.
   */
  function spots(key, make) {
    if (cache.has(key)) return cache.get(key);
    const job = finding.get(key) || search(key, make);
    let s;
    do s = job.next(); while (!s.done);
    return s.value;
  }
  const finding = new Map(); // searches under way, a little at a time
  function* search(key, make) {
    const spec = make();
    yield;
    const S = soup(spec.parts);
    const out = [];
    let twin = null;
    for (const side of spec.sides) {
      const o = Object.assign({ least: 0.75, tol: 0.22, give: 0, pad: 0.4, sizes: [1, 0.8, 0.64, 0.5], slope: 0.6, bow: 0.3, floor: -Infinity, deep: 4, reach: 4, lift: 0.01, edge: 0.55, cells: 200 }, spec, side);
      const [N, V] = o.basis || SIDES[o.side];
      const G = yield* survey(S, N, V, o.cells, o.band);
      yield;
      // Match the number across the hull where there is room.
      if (o.twin && twin) Object.assign(o, { aimU: -twin[0], aim: twin[1], reach: 0.8 });
      let F = yield* seek(G, o);
      if (F) twin = [G.u0 + (F.i + 0.5) * G.c, G.v0 + (F.j + 0.5) * G.c];
      if (o.wider && (!F || F.hw < F.hh * ASPECT - 1e-6)) {
        const W = (yield* seek(G, Object.assign({}, o, o.wider)));
        if (W && (!F || W.hw > F.hw * 1.1)) F = W;
      }
      // Rather a bolder number over some clutter than a tiny one.
      if (F && F.hh * 2 < o.size * 0.55) {
        const loose = (yield* seek(G, Object.assign({}, o, { least: 0.5, pad: 0, tol: Math.max(0.25, o.tol * 1.4), slack: 0.05 })));
        if (loose && loose.hh * loose.hw > F.hh * F.hw * 1.6) F = loose;
      }
      if (o.spare && (!F || F.hh * 2 < o.size * 0.6)) continue;
      const loose = Object.assign({}, o, o.wider, { least: 0, pad: 0 });
      F = F || (yield* seek(G, Object.assign({}, loose, { tol: 0.3, slope: 0.8, size: o.size * 0.8, slack: 0.08 }))) || (yield* seek(G, Object.assign({}, loose, { rough: true, tol: o.tol * 2.2, slope: 1.0, slopeV: 1.2, v0: o.band ? loose.v0 : null, floor: -Infinity })));
      if (F) {
        const s = place(G, F, o);
        // Spots live in the frame of the part that carries them.
        if (s.host) s.m.premultiply(new THREE.Matrix4().makeTranslation(-spec.at[0], -spec.at[1], -spec.at[2]));
        s.side = o.side;
        out.push(s);
      }
    }
    cache.set(key, out);
    finding.delete(key);
    return out;
  }

  /**
   * Spots on a tank: hull geometry and, optionally, a freely turning turret at `at`.
   * Host 1 is that turret.
   */
  function tank(key, info, make) {
    const id = 't:' + key;
    if (cache.has(id)) return cache.get(id);
    return spots(id, tankSpec(info, make));
  }
  /** Look for a tank's spots for about `ms` milliseconds. True once they are known. */
  function prepare(key, info, make, ms) {
    return seekAhead('t:' + key, tankSpec(info, make), ms);
  }
  /** The same for any spots() key. */
  function seekAhead(id, make, ms) {
    if (cache.has(id)) return true;
    let job = finding.get(id);
    if (!job) finding.set(id, (job = search(id, make)));
    const end = performance.now() + ms;
    while (!job.next().done) if (performance.now() > end) return false;
    return true;
  }
  function tankSpec(info, make) {
    return () => {
      const { parts, at } = make();
      const size = Math.max(TANK * 0.85, Math.min(TANK * 1.1, info.len * 0.04));
      const flank = { v0: 0.8, v1: info.height + 0.5, aim: info.height * 0.58, aimU: 0, reach: info.len * 0.8 };
      const roof = { side: 'top', floor: info.height * 0.4, bow: 0.35, aim: 0, aimU: 0, reach: info.len };
      return {
        parts, at, size, deep: info.half + 1, lift: 0.01, tol: 0.2, give: 0.35, slack: 0.03, black: true, settle: true,
        step: 0.1, cells: Math.min(320, Math.max(160, Math.round(info.len / 0.04))),
        sides: [Object.assign({ side: 'left' }, flank), Object.assign({ side: 'right', twin: true }, flank), Object.assign({ side: 'back', spare: true }, flank), roof],
      };
    };
  }

  /** Which painted surfaces of WWI armor take a black number. */
  function armorGrade(at, i) {
    const kind = at.surf.array[i * 4];
    if (at.run && at.run.array[i * 4 + 3] > 0) return 0;
    if (kind > 1.5) return kind > 3.5 && kind < 5.5 ? 0.55 : 0; // wood and canvas will do; running gear, openings and markings will not
    // Black paint is lost on near-black parts and in deep shade.
    const c = at.color && at.color.array, lum = c ? c[i * 3] * 0.3 + c[i * 3 + 1] * 0.6 + c[i * 3 + 2] * 0.1 : 0.1;
    if (lum < 0.03) return 0;
    const occ = at.occ ? at.occ.array[i] : 1;
    return (lum < 0.075 ? 0.85 : 1) * (0.6 + 0.4 * Math.min(1, occ));
  }

  /**
   * Spots low on each wall of a building, about twice a person's height up.
   * `ground` is where the ground meets the model and `floor` the top of its slab.
   * Walls that are too low or too cluttered there take the nearest clear patch, mostly
   * below. Nothing goes above `eaves`, onto rooftop machinery.
   */
  function building(w, d, ground, floor, parts, eaves) {
    const aim = ground + 2 * MAN, top = Math.min(aim + 1.2, eaves || Infinity);
    return {
      parts, size: BUILDING, least: 0.86, tol: 0.1, slope: 0.3, slopeV: 0.8, pad: 0.35, deep: Math.min(w, d) / 4, deepest: 3, lift: 0.02, edge: 0.75,
      cells: Math.min(420, Math.round(Math.max(w, d) / 0.08)), step: 0.16, settle: true, sizes: [1, 0.82],
      sides: ['back', 'front', 'left', 'right'].map((side) => ({
        side, band: [floor, top + 0.3], v0: floor + 0.9, v1: top, aim, above: 2.5, reach: 1.5, aimU: 0, reachU: 10,
        wider: { v0: floor + 0.25, pad: 0.1, sizes: [0.82, 0.7] },
      })),
    };
  }

  D.FPNumbers = { init, batch, spots, tank, prepare, seekAhead, drop: (key) => finding.delete('t:' + key), building, armorGrade, FAR };
})(typeof window !== 'undefined' ? window : globalThis);
