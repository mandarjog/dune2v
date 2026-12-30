/* global Dune2 */
/**
 * The walls of buildings as seen from a low ornithopter pass.
 *
 * js/fp/airroofs.js furnishes the roofs; this adds what reads on the walls from the air,
 * in broad and deep form: windows set back in reveals under heavy hoods, projecting
 * cornices and string courses, buttressed piers, gate portals, large plant and pipework
 * on the lower walls, dormers and porches on huts, and service trunks and fill mains on
 * silos. Fittings are kept stout, so that they hold still in flight.
 *
 * The four elevations of each dressed model are baked once, so that shade gathers in
 * the recesses the fittings make and water stains the wall below their ledges. The maps
 * share the roof atlas, and the fittings share the model's own meshes and flight
 * materials: no draw calls, shaders or samplers are added, and there is no switching
 * with distance.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const BASE = 0.8, TAU = Math.PI * 2;
  const EW = 128, EH = 64, ETOP = 14, EREACH = 4, MOST = 16; // elevation texels, metres covered, metres of run-off, layouts mapped
  const TYPES = new Set(['constructionYard', 'windtrap', 'refinery', 'silo', 'barracks', 'lightFactory', 'heavyFactory', 'radar']);
  const stats = { built: 0, ms: 0, worst: 0, slice: 0, slices: 0, tris: 0, mapped: 0 };
  const made = new WeakMap(), maps = new Map();
  const ON = { value: 1 };
  let host = null, taken = 0;

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const UP = [0, 1, 0];

  // ---------- surfaces ----------

  const PARS = `
    varying vec4 vFace; uniform float uFace; float fOcc = 0.0; float fOn = 0.0; float fDrop = 4.0; float fShed = 0.0; float fRun = 0.0;`;

  // Before the number is painted on. Leans on the noise the surface has already made.
  const SURF = (kind) => `
      if (vFace.w * uFace > 0.5) {
        vec4 fMap = textureLod(tRoof, clamp(vFace.xy, 0.0, 1.0), 0.0);
        fOn = (1.0 - smoothstep(0.4, 0.9, (fMap.a - clamp(vFace.z, 0.0, 1.0)) * 32.0)) * step(0.004, fMap.a);
        fDrop = clamp(fMap.r, 0.0, 1.0) * ${EREACH.toFixed(1)};
        fShed = clamp(fMap.g, 0.0, 1.0) * fOn;
        fOcc = clamp(fMap.b, 0.0, 1.0) * fOn * (boxed ? 1.0 : 0.6);
        ${kind === 0 ? `
        // The grain of the cast face, at a scale that carries to the air.
        col *= 1.0 + grit.r * 0.7 * bSide;
        rTilt += vec3(-bN.z * grit.b, grit.g, bN.x * grit.b) * 0.5 * bSide;` : kind === 1 ? `
        if (vBox.z < -2.5 && tall > 5.0) {
          // Courses of welded plate round a silo, each weathered on its own.
          float fch = tall / 5.0, frow = floor(fromBot / fch), fry = fromBot - frow * fch;
          float fu = (gm.x + frow * 1.3) / 2.6, fci = floor(fu), fcx = (fu - fci) * 2.6;
          float ft = bh(vec2(fci, frow) + floor(vSeed) + 3.0);
          col *= mix(1.0, 0.88 + ft * 0.24, 1.0 - 0.5 * smoothstep(0.3, 0.9, wpx));
          col = mix(col, vec3(bl) * vec3(1.1, 1.02, 0.92), step(0.82, ft) * 0.3);
          col *= 1.0 - rLine(min(fcx, 2.6 - fcx), 0.03, wpx) * 0.35;
          fRun = (1.0 - smoothstep(0.1, 0.5 + 0.9 * ft, fch - fry + (meso - 0.5) * 0.6)) * (0.35 + 0.5 * ft);
        }` : ''}
      }`;

  // Streaks hang from the lip that sheds them; the soft smears of the shared surface give way.
  const RUN = (kind) => `
      if (fOn + fRun > 0.0) {
        float fLen = 0.6 + 3.2 * s1 * s1 + 1.2 * s2;
        float fK = (1.0 - smoothstep(fLen * 0.2, fLen, fDrop + grit.b * 0.8)) * fShed * (0.3 + 0.7 * smoothstep(0.3, 0.7, s1 * 0.55 + s2 * 0.45));
        fK = clamp(max(fK, fRun * (0.5 + s2)), 0.0, 1.0) * bSide * (1.0 - wPaint * 0.7);
        stain *= mix(1.0, 0.7, fOn);
        col *= mix(vec3(1.0), vec3(${kind === 0 ? '0.5, 0.46, 0.42' : '0.58, 0.53, 0.49'}), fK * ${kind === 0 ? '0.8' : kind === 1 ? '0.75' : '0.55'});
        ${kind === 1 ? 'col = mix(col, vec3(0.16, 0.085, 0.05), fK * smoothstep(0.45, 0.75, meso) * (1.0 - wPaint) * 0.35);' : ''}
      }
`;

  /** Add the walls' weathering to a flight material's shaders. */
  function patch(sh, kind, slab) {
    const W = D.FPScars;
    let s = sh.fragmentShader;
    const A = 'float bSand;', B = kind < 2 ? W.PAINT : '// Run-off hanging from the top of each mass.';
    const C = 'col *= mix(vec3(1.0), vec3(0.46, 0.42, 0.38), stain *', E = 'rOcc = clamp(rTight * 0.6 + rWide * 0.3, 0.0, 0.7) * smoothstep(0.3, 0.8, bN.y);';
    if (slab || ![A, B, C, E, 'vRoof = aRoof;'].every((k) => (k === 'vRoof = aRoof;' ? sh.vertexShader : s).includes(k))) return;
    s = s.replace(A, () => PARS + '\n' + A).replace(B, () => SURF(kind) + '\n' + B)
      .replace(C, () => RUN(kind) + C)
      // Each pour of concrete cured to a tone of its own, a little more marked.
      .replace('col *= 0.96 + bh(c + vPart.z * 17.0) * 0.12;', 'col *= 0.96 + bh(c + vPart.z * 17.0) * 0.12 + (bh(c + floor(vSeed) + 5.0) - 0.5) * 0.14 * clamp(vFace.w, 0.0, 1.0) * uFace;')
      .replace(E, () => E + '\n      bAO *= 1.0 - fOcc * 0.5;\n      col *= 1.0 - fOcc * 0.2;');
    sh.fragmentShader = s;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aFace; varying vec4 vFace;')
      .replace('vRoof = aRoof;', 'vRoof = aRoof; vFace = clamp(aFace, 0.0, 1.0);');
    sh.uniforms.uFace = ON;
  }

  // ---------- geometry ----------

  function Kit(L) {
    this.L = L; this.out = new Map(); this.n = 0; this.seed = 0.43;
    this.have = new Set(L.body.children.map((o) => o.material));
    this.hx = L.w / 2 - 0.3; this.hz = L.d / 2 - 0.3;
  }
  Kit.prototype.begin = function (mat, kind) { this.seed = (this.seed + 0.618034) % 1; this.cur = { mat, kind: kind || 'box', t: [] }; };
  Kit.prototype.tri = function (a, b, c, na, nb, nc, ka = 1, kb = ka, kc = ka) {
    const g = cross(sub(b, a), sub(c, a));
    if (dot(g, g) < 1e-10) return;
    if (dot(g, na) + dot(g, nb) + dot(g, nc) < 0) this.cur.t.push(a, na, ka, c, nc, kc, b, nb, kb);
    else this.cur.t.push(a, na, ka, b, nb, kb, c, nc, kc);
  };
  Kit.prototype.quad = function (a, b, c, d, n, k0 = 1, k1 = k0) { this.tri(a, b, c, n, n, n, k0, k0, k1); this.tri(a, c, d, n, n, n, k0, k1, k1); };
  Kit.prototype.end = function () {
    const { mat, kind, t } = this.cur;
    if (!t.length) return;
    const m = this.have.has(mat.m) ? mat.m : this.L.mats.bsteel;
    let B = this.out.get(m);
    if (!B) this.out.set(m, (B = { position: [], normal: [], uv: [], color: [], bPart: [], bBox: [], bPlan: [], aux: [] }));
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const v = t[i][k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2, hx = Math.max(0.05, (hi[0] - lo[0]) / 2), hz = Math.max(0.05, (hi[2] - lo[2]) / 2);
    const sc = 1 / (m.userData.uvScale || 1), wrap = m.userData.wrap, plan = this.L.plan;
    const bx = kind === 'box' ? hx : kind === 'drum' ? -Math.min(hx, 2.4) : -Math.min(0.4, hx), bz = kind === 'plain' ? 0.6 : hz;
    const y0 = Math.min(lo[1], hi[1] - 0.05);
    for (let i = 0; i < t.length; i += 9) {
      const fx = Math.abs(t[i + 1][0] + t[i + 4][0] + t[i + 7][0]), fy = Math.abs(t[i + 1][1] + t[i + 4][1] + t[i + 7][1]), fz = Math.abs(t[i + 1][2] + t[i + 4][2] + t[i + 7][2]);
      for (let k = 0; k < 9; k += 3) {
        const q = t[i + k], n = t[i + k + 1], s = clamp(t[i + k + 2], 0.2, 1.3);
        let u, v;
        if (fx >= fy && fx >= fz) { u = q[2]; v = q[1]; } else if (fy >= fz) { u = q[0]; v = q[2]; } else { u = q[0]; v = q[1]; }
        u *= sc; v *= sc;
        if (!wrap) { u += this.seed * 3.1; v += this.seed * 1.7; }
        B.position.push(q[0], q[1], q[2]); B.normal.push(n[0], n[1], n[2]); B.uv.push(u, v);
        B.color.push(mat.c.r * s, mat.c.g * s, mat.c.b * s);
        B.aux.push(0.15, q[1], this.seed, 0);
        B.bPart.push(y0, hi[1], this.seed, 0);
        B.bBox.push(q[0] - cx, q[2] - cz, bx, bz);
        if (plan) B.bPlan.push((plan.ox + (q[0] / plan.ext + 0.5) * 64) / 1024, (plan.oy + (q[2] / plan.ext + 0.5) * 64) / 1024, 1, mat.glaze ? -1 : 0);
        else B.bPlan.push(0, 0, 0, mat.glaze ? -1 : 0);
        this.n++;
      }
    }
  };
  /** A drum or pipe from a to b. */
  Kit.prototype.cyl = function (mat, a, b, r0, r1, seg, caps) {
    if (r1 == null) r1 = r0;
    seg = seg || 6; caps = caps == null ? 2 : caps;
    const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]) || 1, dir = unit(d);
    const s = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : UP)), q = cross(dir, s), lean = (r0 - r1) / len;
    this.begin(mat, Math.abs(dir[1]) > 0.999 ? 'drum' : 'plain');
    const ring = (i) => add(mul(s, Math.cos((i / seg) * TAU)), q, Math.sin((i / seg) * TAU));
    const back = mul(dir, -1);
    for (let i = 0; i < seg; i++) {
      const u = ring(i), v = ring(i + 1), nu = unit(add(u, dir, lean)), nv = unit(add(v, dir, lean));
      const a1 = add(a, u, r0), a2 = add(a, v, r0), b1 = add(b, u, r1), b2 = add(b, v, r1);
      this.tri(a1, a2, b2, nu, nv, nv); this.tri(a1, b2, b1, nu, nv, nu);
      if (caps & 2) this.tri(b, b1, b2, dir, dir, dir);
      if (caps & 1) this.tri(a, a1, a2, back, back, back);
    }
    this.end();
  };
  Kit.prototype.pipe = function (mat, pts, r, seg) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = unit(sub(b, a));
      this.cyl(mat, i ? add(a, d, -r * 0.75) : a, i < pts.length - 2 ? add(b, d, r * 0.75) : b, r, r, seg || 6, 0);
    }
  };
  /** Turned about an upright axis; pts [r, y] run up the outside. */
  Kit.prototype.lathe = function (mat, x, y, z, pts, seg, a0 = 0, a1 = TAU) {
    this.begin(mat, 'drum');
    for (let j = 0; j < pts.length - 1; j++) {
      const [r0, y0] = pts[j], [r1, y1] = pts[j + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
      for (let i = 0; i < seg; i++) {
        const t0 = a0 + ((a1 - a0) * i) / seg, t1 = a0 + ((a1 - a0) * (i + 1)) / seg, c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const n0 = [c0 * nr, ny, s0 * nr], n1 = [c1 * nr, ny, s1 * nr];
        const A = [x + c0 * r0, y + y0, z + s0 * r0], B = [x + c1 * r0, y + y0, z + s1 * r0], C = [x + c1 * r1, y + y1, z + s1 * r1], E = [x + c0 * r1, y + y1, z + s0 * r1];
        this.tri(A, B, C, n0, n1, n1); this.tri(A, C, E, n0, n1, n0);
      }
    }
    this.end();
  };

  /** A frame on a wall: u along it, o out from its face. */
  function frameAt(K, o0, n) {
    const t = [-n[2], 0, n[0]];
    // Keep u running with +x or +z on square walls, as the model's bays do.
    if (t[0] < -0.5 || t[2] < -0.5) { t[0] = -t[0]; t[2] = -t[2]; }
    const at = (u, y, o) => [o0[0] + t[0] * u + n[0] * o, y, o0[2] + t[2] * u + n[2] * o];
    const square = Math.abs(n[0]) > 0.999 || Math.abs(n[2]) > 0.999;
    const kind = square ? 'box' : 'plain';
    const W = {
      n, t, at,
      u: (p) => dot(sub(p, o0), t), o: (p) => dot(sub(p, o0), n),
      /** A block against the wall from u0 to u1, y0 to y1, a to b out. Its back and underside are left out, and its top under a lid. */
      box(mat, u0, u1, y0, y1, a, b, o) {
        o = o || {};
        const k = o.k == null ? 0.72 : o.k;
        K.begin(mat, o.kind || kind);
        K.quad(at(u0, y0, b), at(u1, y0, b), at(u1, y1, b), at(u0, y1, b), n, o.lo || 1, o.hi || 1);
        if (!o.lid) K.quad(at(u0, y1, a), at(u1, y1, a), at(u1, y1, b), at(u0, y1, b), UP, k, 1);
        K.quad(at(u0, y0, a), at(u0, y1, a), at(u0, y1, b), at(u0, y0, b), mul(t, -1), k, 1);
        K.quad(at(u1, y0, a), at(u1, y1, a), at(u1, y1, b), at(u1, y0, b), t, k, 1);
        if (o.back) K.quad(at(u0, y0, a), at(u1, y0, a), at(u1, y1, a), at(u0, y1, a), mul(n, -1));
        K.end();
      },
      /** One flat face. */
      face(mat, u0, u1, y0, y1, b, lo = 1, hi = lo) { K.begin(mat, 'plain'); K.quad(at(u0, y0, b), at(u1, y0, b), at(u1, y1, b), at(u0, y1, b), n, lo, hi); K.end(); },
      /** A convex section in [o, y], run along the wall. Faces against the wall or looking down are left out. */
      run(mat, u0, u1, sec, o) {
        o = o || {};
        K.begin(mat, o.kind || kind);
        let co = 0, cy = 0, minO = 1e9;
        for (const [p, q] of sec) { co += p / sec.length; cy += q / sec.length; minO = Math.min(minO, p); }
        const shade = (p) => (o.k ? o.k + (1 - o.k) * clamp((p - minO) / 0.6, 0, 1) : 1);
        for (let i = 0; i < sec.length; i++) {
          const [p0, q0] = sec[i], [p1, q1] = sec[(i + 1) % sec.length];
          let no = q1 - q0, ny = -(p1 - p0);
          const l = Math.hypot(no, ny) || 1; no /= l; ny /= l;
          if (no * ((p0 + p1) / 2 - co) + ny * ((q0 + q1) / 2 - cy) < 0) { no = -no; ny = -ny; }
          if (ny < -0.8 && !o.under) continue;
          if (no < -0.8 && !o.back) continue;
          const N = add(mul(n, no), UP, ny);
          const A = at(u0, q0, p0), B = at(u1, q0, p0), C = at(u1, q1, p1), E = at(u0, q1, p1);
          K.quad(A, B, C, E, N, shade(p0), shade(p1));
        }
        if (!o.open) for (const [u, s] of [[u0, -1], [u1, 1]]) {
          const N = mul(t, s);
          for (let i = 1; i < sec.length - 1; i++) K.tri(at(u, sec[0][1], sec[0][0]), at(u, sec[i][1], sec[i][0]), at(u, sec[i + 1][1], sec[i + 1][0]), N, N, N, 0.92);
        }
        K.end();
      },
      cyl(mat, a, b, r, seg, caps) { K.cyl(mat, at(...a), at(...b), r, r, seg, caps); },
      pipe(mat, pts, r, seg) { K.pipe(mat, pts.map((p) => at(...p)), r, seg); },
    };
    return W;
  }
  function wallFrame(K, cx, cz, hx, hz, f) {
    const s = f & 1 ? -1 : 1;
    return f < 2 ? frameAt(K, [cx, 0, cz + s * hz], [0, 0, s]) : frameAt(K, [cx + s * hx, 0, cz], [s, 0, 0]);
  }

  function paints(L) {
    const P = L.P, M = L.mats;
    const of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    return {
      wall2: P.wall2, pale: of(M.wall, '#94836c'), mid: of(M.wall, '#88765f'),
      steel: of(M.bsteel, '#5a5852'), galv: of(M.bsteel, '#6c6a62'), iron: of(M.bsteel, '#3a3834'), dark: of(M.bsteel, '#1e1d1b'), leaf: of(M.bsteel, '#5d5a50'),
      glaze: Object.assign(of(M.bsteel, '#3a4650'), { glaze: true }),
      clad: P.clad, clad2: P.clad2,
      grey: of(M.clad, '#74736b'), cream: of(M.clad, '#9a907a'), olive: of(M.clad, '#6e6e58'), ochre: of(M.clad, '#a88850', 0.85), rust: of(M.clad, '#7a4a36'),
      wood: of(M.clad, '#80694c'),
    };
  }

  // ---------- walls ----------

  /** A window set back between deep jambs, on a sill and under a hood. */
  function reveal(W, C, u, y, ww, room, style, low) {
    const hw = ww / 2, jw = 0.24, deep = Math.min(low ? 0.45 : 0.55, room);
    const y0 = y - 0.4, y1 = y + 0.4;
    for (const s of [-1, 1]) {
      const a = u + s * (hw - 0.04), b = u + s * (hw + jw);
      W.box(C.mid, Math.min(a, b), Math.max(a, b), y0, y1, 0.05, deep, { k: 0.5, lid: true });
    }
    // Sill, weathered outward.
    const so = Math.min(deep + 0.12, room + 0.05), sw = hw + jw + 0.06;
    W.run(C.pale, u - sw, u + sw, [[0.05, y0 + 0.02], [so, y0 - 0.05], [so, y0 - 0.22], [0.05, y0 - 0.22]], { k: 0.6 });
    if (style === 2) {
      // Blast shutter let down over the glass.
      W.run(C.grey, u - hw, u + hw, [[0.24, y0], [0.34, y0], [0.3, y1], [0.24, y1]], { open: true });
      W.face(C.iron, u - hw, u + hw, y - 0.12, y + 0.04, 0.335);
    } else if (ww > 2.2) {
      // One stout mullion.
      W.face(C.steel, u - 0.1, u + 0.1, y0, y1, 0.28);
    }
    // Concrete hood, kept short enough that the glass still shows from above.
    const e = Math.min(room, low ? 0.55 : style === 1 ? 0.72 : 0.66), t = low ? 0.2 : 0.26;
    W.run(C.pale, u - sw - 0.06, u + sw + 0.06, [[0.05, y1 + t], [e, y1 + t - 0.05], [e, y1], [0.05, y1]], { k: 0.75 });
    if (style === 1 && !low) W.face(C.clad, u - sw - 0.06, u + sw + 0.06, y1, y1 + t - 0.05, e + 0.015);
  }

  /** Broad louvres in a cast surround. */
  function intake(W, C, u, y, w, h) {
    const hw = w / 2, y0 = y - h / 2, y1 = y + h / 2, f = 0.2, o = 0.36;
    W.face(C.dark, u - hw, u + hw, y0, y1, 0.08);
    W.box(C.mid, u - hw - f, u - hw, y0, y1, 0, o, { k: 0.5, lid: true }); W.box(C.mid, u + hw, u + hw + f, y0, y1, 0, o, { k: 0.5, lid: true });
    W.box(C.pale, u - hw - f - 0.05, u + hw + f + 0.05, y1, y1 + 0.22, 0, o + 0.12);
    W.box(C.mid, u - hw - f, u + hw + f, y0 - 0.18, y0, 0, o + 0.06, { k: 0.5 });
    const n = Math.max(2, Math.round(h / 0.5)), st = h / n;
    for (let i = 0; i < n; i++) { const yy = y0 + i * st; W.run(C.steel, u - hw, u + hw, [[0.08, yy + st * 0.95], [o - 0.06, yy + st * 0.25], [0.08, yy + st * 0.25]], { open: true, kind: 'plain' }); }
  }

  function cabinet(W, C, u, y0, w, h, col, o) {
    const hw = w / 2, d = o || 0.62;
    W.box(C.wall2, u - hw - 0.08, u + hw + 0.08, BASE, y0, 0, d + 0.06);
    W.box(col, u - hw, u + hw, y0, y0 + h, 0.05, d, { lo: 0.85, lid: true });
    W.run(C.galv, u - hw - 0.08, u + hw + 0.08, [[0.05, y0 + h + 0.24], [d + 0.1, y0 + h + 0.14], [d + 0.1, y0 + h], [0.05, y0 + h]], { kind: 'plain' });
    W.face(C.dark, u - hw + 0.2, u + hw - 0.2, y0 + h * 0.55, y0 + h * 0.85, d + 0.02);
    if (w > 1.1) W.face(C.iron, u - 0.06, u + 0.06, y0 + 0.1, y0 + h * 0.5, d + 0.02);
  }

  function stores(K, W, C, u, w, R, room) {
    const s = R() < 0.5 ? -1 : 1, o = 0.3, d = Math.min(1.0, room - o);
    const crate = (c, y, sz, col) => {
      W.box(col, c - sz / 2, c + sz / 2, y, y + sz * 0.85, o, o + Math.min(sz, d), { lo: 0.8, k: 0.8, lid: true });
      W.box(C.wood, c - sz / 2 - 0.03, c + sz / 2 + 0.03, y + sz * 0.85, y + sz * 0.85 + 0.14, o, o + Math.min(sz, d) + 0.03, { kind: 'plain' });
    };
    crate(u + s * 0.55, BASE, 1.1, C.olive);
    crate(u + s * 0.6, BASE + 1.07, 0.8, R() < 0.5 ? C.cream : C.olive);
    const cols = [C.rust, C.grey, C.ochre];
    for (let i = 0; i < (w > 2.6 ? 2 : 1); i++) {
      const r = Math.min(0.4, d / 2), p = W.at(u - s * (0.45 + i * 0.85), BASE, o + r + 0.05);
      if (Math.abs(0.45 + i * 0.85) + r > w / 2 + 0.2) break;
      K.lathe(cols[Math.floor(R() * 3)], p[0], BASE, p[2], [[r, 0], [r, 1.12], [0.01, 1.12]], 8);
    }
  }

  function riser(W, C, u, y1, col) {
    // A sheet riser from a plenum at the foot, turning into the wall.
    const hw = 0.45, o = 0.75;
    W.box(C.iron, u - hw - 0.25, u + hw + 0.25, BASE, BASE + 1.15, 0, o + 0.2, { kind: 'plain' });
    W.face(C.dark, u - hw, u + hw, BASE + 0.3, BASE + 0.95, o + 0.22);
    W.box(col, u - hw, u + hw, BASE + 1.15, y1 - 0.5, 0.15, o, { lo: 0.85 });
    W.run(col, u - hw, u + hw, [[0, y1 - 0.5], [o, y1 - 0.5], [0.35, y1], [0, y1]]);
  }

  function manifold(W, C, u, y, w, col) {
    const hw = w / 2, o = 0.55, r = 0.2;
    W.pipe(col, [[u - hw, y, 0], [u - hw, y, o], [u + hw, y, o], [u + hw, y, 0]], r);
    for (const s of [-0.5, 0.5]) {
      W.cyl(col, [u + s * hw, BASE, o], [u + s * hw, y, o], 0.17, 6, 0);
      W.cyl(C.iron, [u + s * hw, BASE + 0.9, o], [u + s * hw, BASE + 1.25, o], 0.25, 6, 2);
    }
    W.box(C.wall2, u - hw, u + hw, BASE, BASE + 0.3, 0.2, o + 0.3);
  }

  function* dressBlock(K, L, C, B, R, style, marks) {
    const { x, z, bw, bh, bd } = B, top = BASE + bh, low = bh < 4.5;
    const others = L.blocks.filter((q) => q !== B);
    const inside = (p, m) => others.some((q) => Math.abs(p[0] - q.x) < q.bw / 2 + m && Math.abs(p[2] - q.z) < q.bd / 2 + m && p[1] < BASE + q.bh + 0.6) ||
      L.silos.some((q) => Math.hypot(p[0] - q.x, p[2] - q.z) < q.r + m) ||
      (!!L.crane && Math.abs(p[0] - L.crane.x) < 0.9 + m && Math.abs(p[2] - L.crane.z) < 0.9 + m);
    const cladLo = BASE + bh * 0.47;
    const pipeC = style ? C.olive : C.galv, boxC = style ? C.grey : C.olive;
    const roomOf = (f) => (f === 0 ? L.d / 2 - (z + bd / 2) : f === 1 ? L.d / 2 + (z - bd / 2) : f === 2 ? L.w / 2 - (x + bw / 2) : L.w / 2 + (x - bw / 2)) - 0.45;

    // Cornice thrown out over the parapet, on a corbelled course.
    const cy = top + 0.5, ce = 0.48;
    for (let f = 0; f < 4; f++) {
      const W = wallFrame(K, x, z, bw / 2, bd / 2, f), len = f < 2 ? bw : bd;
      const ext = f < 2 ? ce : -0.38;
      W.run(C.pale, -len / 2 - ext, len / 2 + ext, [[-0.38, cy - 0.1], [ce, cy - 0.1], [ce, cy + 0.18], [-0.38, cy + 0.18]], { back: true, open: f >= 2 });
      const e2 = f < 2 ? 0.36 : 0.0;
      W.run(C.mid, -len / 2 - e2, len / 2 + e2, [[-0.1, cy - 0.5], [0.38, cy - 0.2], [0.38, cy - 0.1], [-0.1, cy - 0.1]], { open: true });
    }

    let risers = 0;
    for (let f = 0; f < 4; f++) {
      const F = B.faces[f];
      if (!F) continue;
      yield;
      const W = wallFrame(K, x, z, bw / 2, bd / 2, f), room = roomOf(f);
      const here = marks.filter((m) => dot(m.n, W.n) > 0.7 && Math.abs(W.o(m.p)) < 0.8).map((m) => ({ u: W.u(m.p), y: m.p[1], hw: m.hw, hh: m.hh }));
      const hits = (u0, u1, y0, y1) => here.some((m) => u1 > m.u - m.hw && u0 < m.u + m.hw && y1 > m.y - m.hh && y0 < m.y + m.hh);
      const gate = L.gate && f === 0 ? L.gate.hw + 1.3 : 0;
      const open = (u, half, y = BASE + 1.5) => !(gate && Math.abs(u) < gate + half) && ![-half, 0, half].some((k) => inside(W.at(u + k, y, 0.6), 0.3));
      const clear = F.bay - 0.6;

      // Piers carried further out, splayed into buttresses at the foot.
      for (let i = 0; i <= F.n; i++) {
        const edge = i === 0 || i === F.n, sg = i === 0 ? -1 : 1;
        const u = edge ? sg * (F.len / 2 - 0.15) : -F.len / 2 + i * F.bay, wd = edge ? 0.42 : 0.3;
        if (!open(u, 0.4)) continue;
        if (edge && f >= 2) continue; // the corner pier is one mass, built from the other wall
        const hgt = low ? 1.5 : Math.min(3.0, bh * 0.42), e = Math.min(low ? 0.85 : 1.15, room), pd = low ? 0.46 : 0.5;
        if (hits(u - wd, u + wd, BASE, top)) continue;
        const a = edge && f < 2 ? (sg < 0 ? -F.len / 2 - pd : F.len / 2 - 0.6) : u - wd, b = edge && f < 2 ? (sg < 0 ? -F.len / 2 + 0.6 : F.len / 2 + pd) : u + wd;
        if (edge && f < 2) {
          // Corner pier wrapping both walls.
          const c = W.at(sg * (F.len / 2 - 0.6 + (0.6 + pd) / 2), 0, -0.6 + (0.6 + pd) / 2), hs = (0.6 + pd) / 2;
          const Q = frameAt(K, [c[0], 0, c[2] - W.n[2] * hs], W.n);
          Q.box(C.wall2, -hs, hs, BASE, top + 0.4, 0, hs * 2, { back: true, lo: 0.85, k: 0.95, lid: true });
          continue;
        }
        W.run(C.mid, a, b, [[0.2, BASE], [e, BASE], [e, BASE + (low ? 0.5 : 0.9)], [pd, BASE + hgt], [0.2, BASE + hgt]], { k: 0.75 });
        W.box(C.wall2, a, b, BASE + hgt, top + 0.2, 0.2, pd, { k: 0.7, lid: true });
      }

      // A main carried across the bays under the cladding.
      const runY = cladLo - 0.5;
      let run = null;
      if (!low && bh < 9 && F.n >= 3 && room > 1.1 && (f + style) % 2 === 0) {
        let best = null, s = -1;
        const ok = (i) => { const b = F.bays[i]; return !b.door && open(b.u, clear / 2) && !hits(b.u - F.bay / 2, b.u + F.bay / 2, BASE, runY + 0.3); };
        for (let i = 0; i <= F.n; i++) {
          if (i < F.n && ok(i)) { if (s < 0) s = i; } else if (s >= 0) { if (i - s >= 2 && (!best || i - s > best[1] - best[0])) best = [s, i]; s = -1; }
        }
        if (best) {
          run = best;
          const u0 = F.bays[best[0]].u - clear / 2 + 0.5, u1 = F.bays[best[1] - 1].u + clear / 2 - 0.5, o = 0.85;
          W.pipe(pipeC, [[u0, BASE, o], [u0, runY, o], [u1, runY, o], [u1, runY, 0]], 0.22);
          W.cyl(C.iron, [u0, BASE, o], [u0, BASE + 0.35, o], 0.36, 6, 2);
          W.cyl(C.iron, [u1, runY, 0], [u1, runY, 0.15], 0.38, 6, 2);
          for (let i = best[0] + 1; i < best[1]; i++) { const u = -F.len / 2 + i * F.bay; W.box(C.iron, u - 0.15, u + 0.15, runY - 0.45, runY - 0.2, 0.4, o + 0.25, { kind: 'plain' }); }
        }
      }

      let last = -1;
      F.bays.forEach((b, i) => {
        const u = b.u, half = clear / 2 - (i === 0 || i === F.n - 1 ? 0.35 : 0.1);
        // String course under the cladding.
        if (!low && !b.door && open(u, half, cladLo) && !hits(u - half, u + half, cladLo - 0.25, cladLo + 0.1)) {
          W.run(C.pale, u - F.bay / 2 + 0.3, u + F.bay / 2 - 0.3, [[0, cladLo + 0.08], [0.38, cladLo + 0.02], [0.38, cladLo - 0.2], [0, cladLo - 0.2]], { k: 0.7, open: true });
        }
        for (const y of b.win) {
          if (!open(u, half, y)) continue;
          if (hits(u - b.ww / 2 - 0.45, u + b.ww / 2 + 0.45, y - 0.7, y + 0.8)) continue;
          const r = R();
          const st = r < 0.12 ? 2 : style;
          reveal(W, C, u, y, b.ww, room, st, low);
        }
        if (!open(u, half)) return;
        if (b.door) {
          // Solid cheeks carry the canopy.
          const { dw, dh, hood } = b.door, ty = BASE + dh + 0.35;
          if (hood > 0.3) for (const s of [-1, 1]) { const c = u + s * (dw / 2 + 0.16); W.run(C.mid, c - 0.15, c + 0.15, [[0.6, ty], [0.6 + hood, ty], [0.6, ty - 0.8]]); }
          else if (low && room > 1.2) W.run(C.pale, u - dw / 2 - 0.5, u + dw / 2 + 0.5, [[0.3, ty + 0.5], [1.15, ty + 0.42], [1.15, ty + 0.18], [0.3, ty + 0.18]]);
          return;
        }
        if (b.spare) return;
        const inRun = run && i >= run[0] && i < run[1];
        if (low) {
          // Plant standing off the plinth, under the sill.
          const s = R() < 0.5 ? -1 : 1, cu = u + s * (half - 0.75);
          if (room > 1.3 && R() < 0.8 && !hits(cu - 0.8, cu + 0.8, 0, 3.5)) cabinet(W, C, cu, BASE + 0.2, 1.3, 0.85, boxC, 1.15);
          return;
        }
        const y0 = BASE + 1.0, y1 = inRun ? runY - 0.35 : cladLo - 0.3, span = y1 - y0, lw = half * 2;
        if (hits(u - half, u + half, BASE, y1)) {
          const m = here.find((q) => Math.abs(q.u - u) < half + q.hw);
          // Plant stands beside the number where the bay has room for it.
          const l = m.u - m.hw - 0.15 - (u - half), rt = u + half - (m.u + m.hw + 0.15), gap = Math.max(l, rt);
          if (gap > 1.05) {
            const w = Math.min(1.4, gap - 0.25), h = Math.min(1.4, y1 - BASE - 0.8);
            cabinet(W, C, rt > l ? u + half - w / 2 - 0.1 : u - half + w / 2 + 0.1, BASE + 0.45, w, h, boxC, 0.8);
            return;
          }
          const under = m.y - m.hh - 0.25 - (y0 + 0.2);
          if (under > 0.6) intake(W, C, u, y0 + 0.2 + Math.min(0.8, under) / 2, Math.min(1.8, lw - 0.8), Math.min(0.8, under));
          return;
        }
        if (span < 0.7) { if (inRun && room > 1.2 && R() < 0.5) stores(K, W, C, u, lw, R, room); return; }
        const kinds = [0, 1, 2, 3, 4].filter((k) => k !== last && !(k === 2 && (room < 1.2 || lw < 2.2)) && !(k === 3 && (inRun || risers > 1 || span < 1.3)) && !(k === 4 && (inRun || span < 1.2 || lw < 2.2)));
        const k = kinds[Math.floor(R() * kinds.length)], side = R() < 0.5 ? -1 : 1;
        last = k;
        if (k === 0) { const h = clamp(span - 0.55, 0.6, 1.3); intake(W, C, u, y0 + 0.2 + h / 2, Math.min(lw - 0.9, 2.2), h); }
        else if (k === 1) {
          const w = Math.min(1.6, lw - 0.6), h = Math.min(1.5, y1 - BASE - 0.8);
          cabinet(W, C, u + side * (half - w / 2 - 0.15), BASE + 0.45, w, h, boxC, 0.8);
          if (lw > 2.8) cabinet(W, C, u - side * (half - 0.6), BASE + 0.45, 0.9, h * 0.7, C.cream, 0.7);
        } else if (k === 2) stores(K, W, C, u, lw, R, room);
        else if (k === 3) { risers++; riser(W, C, u + side * (half - 0.8), y1 + 0.05, C.grey); }
        else if (k === 4) manifold(W, C, u, Math.min(y1 - 0.3, BASE + 2.1), Math.min(lw - 0.9, 2.4), pipeC);
      });
    }
  }

  function dressGate(K, L, C, marks) {
    const { hw, h, z } = L.gate, W = wallFrame(K, 0, z, 0, 0, 0), top = BASE + h;
    let jw = 0.9, free = 9;
    for (const m of marks) if (m.n[2] > 0.7 && Math.abs(m.p[2] - z) < 0.8) free = Math.min(free, Math.abs(m.p[0]) - m.hw - hw);
    jw = clamp(free - 0.45, 0, jw);
    const deep = 1.15;
    for (const s of [-1, 1]) {
      const a = hw + 0.02, b = hw + 0.42 + Math.max(jw, 0);
      const [u0, u1] = s < 0 ? [-b, -a] : [a, b];
      W.box(C.mid, u0, u1, BASE, top + 0.25, 0.3, deep, { k: 0.5, lo: 0.85, lid: true });
      // Hazard facing on the jamb.
      W.face(C.ochre, u0 + 0.06, u1 - 0.06, BASE + 0.2, BASE + 1.6, deep + 0.02);
      if (jw > 0.3) W.run(C.wall2, u0, u1, [[deep - 0.05, BASE], [deep + 0.3, BASE], [deep + 0.3, BASE + 0.6], [deep - 0.05, BASE + 1.0]]);
    }
    const ext = hw + 0.42 + Math.max(jw, 0) + 0.15;
    W.run(C.pale, -ext, ext, [[0, top + 0.85], [1.35, top + 0.78], [1.35, top + 0.25], [0, top + 0.25]], { k: 0.8 });
    W.face(C.clad, -ext + 0.3, ext - 0.3, top + 0.38, top + 0.66, 1.37);
    // Roller housing of the shutter, above the clear opening.
    W.cyl(C.galv, [-hw, top + 0.12, 0.75], [hw, top + 0.12, 0.75], 0.3, 6, 0);
  }

  // ---------- silos, stacks, huts ----------

  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  function dressSilo(K, L, C, S, R, marks, idx) {
    const { r, h, x, z } = S, top = BASE + h;
    const near = marks.filter((m) => Math.hypot(m.p[0] - x, m.p[2] - z) < r + 0.8).map((m) => ({ a: Math.atan2(m.p[2] - z, m.p[0] - x), y: m.p[1], hw: m.hw, hh: m.hh }));
    const at = (a, rr, y, s = 0) => [x + Math.cos(a) * rr - Math.sin(a) * s, y, z + Math.sin(a) * rr + Math.cos(a) * s];
    const marked = (a, w, y0 = 0, y1 = 99) => near.some((m) => angDiff(m.a, a) * r < m.hw + w && y1 > m.y - m.hh && y0 < m.y + m.hh);
    const free = (a, reach, w) => {
      if (marked(a, w + 0.1)) return false;
      for (const s of [-w, w]) {
        const p = at(a, r + reach, 0, s);
        if (Math.abs(p[0]) > K.hx - 0.1 || Math.abs(p[2]) > K.hz - 0.1) return false;
        if (L.silos.some((q) => q !== S && Math.hypot(q.x - p[0], q.z - p[2]) < q.r + 0.7)) return false;
        if (L.blocks.some((q) => Math.abs(p[0] - q.x) < q.bw / 2 + 0.8 && Math.abs(p[2] - q.z) < q.bd / 2 + 0.8)) return false;
        if (L.type === 'refinery' && Math.abs(p[2]) < 1.8 && p[0] < x) return false;
      }
      return true;
    };
    const used = [];
    const pick = (start, reach, w) => {
      for (let i = 0; i < 32; i++) { const a = start + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.2; if (free(a, reach, w) && used.every((q) => angDiff(q, a) > 0.75)) { used.push(a); return a; } }
      return null;
    };
    const F = (a) => frameAt(K, at(a, r, 0), [Math.cos(a), 0, Math.sin(a)]);

    // Wind girder under the eave and an anchor course at the foot.
    K.lathe(C.steel, x, top - 0.55, z, [[r - 0.02, -0.1], [r + 0.3, 0], [r + 0.3, 0.2], [r - 0.02, 0.3]], 20);
    K.lathe(C.mid, x, BASE + 0.95, z, [[r + 0.36, 0], [r + 0.36, 0.2], [r - 0.02, 0.4]], 20);

    const out = Math.atan2(z, x);
    // Enclosed access trunk up to a landing at the eave. The model's ladder stands at +z.
    const trunk = pick(out + (idx % 2 ? 0.75 : -0.75), 1.0, 0.6);
    if (trunk != null) {
      const W = F(trunk);
      // A dark ladder way between two stringers, closed in by a half-round guard.
      W.box(C.iron, -0.4, 0.4, BASE + 1.0, top + 0.1, -0.15, 0.3, { lo: 0.85 });
      for (const s of [-1, 1]) W.box(C.steel, s * 0.42 - 0.11, s * 0.42 + 0.11, BASE + 1.0, top + 0.6, -0.1, 0.45);
      const c = at(trunk, r + 0.42, 0);
      K.lathe(C.clad2, c[0], 0, c[2], [[0.5, BASE + 2.8], [0.5, top - 0.1]], 6, trunk - 1.9, trunk + 1.9);
      K.lathe(C.iron, c[0], 0, c[2], [[0.53, BASE + 2.6], [0.53, BASE + 2.95]], 6, trunk - 1.9, trunk + 1.9);
      K.lathe(C.iron, c[0], 0, c[2], [[0.53, (BASE + top) / 2 + 1.2], [0.53, (BASE + top) / 2 + 1.55]], 6, trunk - 1.9, trunk + 1.9);
      // Landing with a solid kerb.
      W.box(C.steel, -0.75, 0.75, top - 0.15, top + 0.12, -0.6, 0.95, { back: true });
      W.box(C.iron, -0.75, 0.75, top + 0.12, top + 0.5, 0.78, 0.95, { back: true });
      W.face(C.ochre, -0.75, 0.75, top + 0.3, top + 0.5, 0.97);
      for (const s of [-1, 1]) W.box(C.iron, s * 0.67 - 0.08, s * 0.67 + 0.08, top + 0.12, top + 0.5, -0.2, 0.78, { back: true });
    }
    // Fill main up the side and over the dome.
    const pa = pick(out + (R() < 0.5 ? -0.5 : 0.5), 0.95, 0.35);
    if (pa != null) {
      const pr = r + 0.45, col = idx % 2 ? C.olive : C.galv;
      K.pipe(col, [at(pa, pr + 0.2, BASE), at(pa, pr + 0.2, BASE + 1.6), at(pa, pr, BASE + 2.0), at(pa, pr, top + 0.45), at(pa, r * 0.72, top + r * 0.35 + 0.4), at(pa, r * 0.62, top + r * 0.39 - 0.1)], 0.2);
      K.cyl(C.iron, at(pa, pr + 0.2, BASE), at(pa, pr + 0.2, BASE + 0.4), 0.36, 0.36, 6, 2);
      K.cyl(C.rust, at(pa, pr + 0.2, BASE + 0.9), at(pa, pr + 0.2, BASE + 1.3), 0.32, 0.32, 6, 3);
      for (const y of [BASE + 3.2, BASE + 5.4]) F(pa).box(C.iron, -0.15, 0.15, y, y + 0.25, -0.05, 0.45);
    }
    // Manway.
    const ma = pick(out + 1.2 * (idx % 2 ? 1 : -1), 0.5, 0.7);
    if (ma != null) {
      const y = BASE + 2.3;
      K.cyl(C.grey, at(ma, r - 0.2, y), at(ma, r + 0.3, y), 0.6, 0.6, 10, 0);
      K.cyl(C.iron, at(ma, r + 0.28, y), at(ma, r + 0.45, y), 0.72, 0.72, 10, 2);
      K.cyl(C.grey, at(ma, r + 0.45, y), at(ma, r + 0.52, y), 0.52, 0.45, 10, 2);
    }
    // Buttresses round the plinth.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.39, p = at(a, r + 1.0, 0);
      if (Math.abs(p[0]) > K.hx || Math.abs(p[2]) > K.hz || used.some((q) => angDiff(q, a) < 0.4)) continue;
      if (L.silos.some((q) => q !== S && Math.hypot(q.x - p[0], q.z - p[2]) < q.r + 0.6) || L.blocks.some((q) => Math.abs(p[0] - q.x) < q.bw / 2 + 0.6 && Math.abs(p[2] - q.z) < q.bd / 2 + 0.6)) continue;
      F(a).run(C.mid, -0.3, 0.3, [[-0.1, BASE], [0.85, BASE], [0.85, BASE + 0.5], [0.1, BASE + 1.7], [-0.1, BASE + 1.7]], { k: 0.8 });
    }
  }

  function dressStack(K, L, C, S) {
    const { x, z, r0, r1, h } = S, top = BASE + h, roof = BASE + L.blocks[0].bh;
    if (top - roof < 4.5) return;
    const y = top - 2.4, r = r0 + ((r1 - r0) * (y - BASE)) / h;
    // Service gallery with a solid kerb.
    K.lathe(C.iron, x, y, z, [[r - 0.05, -0.5], [r + 0.6, -0.15], [r + 0.6, 0.05], [r - 0.05, 0.05]], 12);
    K.lathe(C.steel, x, y, z, [[r + 0.6, 0.05], [r + 0.6, 0.45], [r + 0.45, 0.45], [r + 0.45, 0.05]], 12);
  }

  function dressHut(K, L, C, H, R, marks, style) {
    const { z, r, len } = H, hl = len / 2, outer = z > 0 ? 1 : -1;
    const near = (px, py, pz, m, mh = 0.8) => marks.some((q) => {
      const end = Math.abs(q.n[0]) > 0.7;
      return Math.abs(q.p[0] - px) < m + (end ? 0.3 : q.hw) && Math.abs(q.p[2] - pz) < (end ? m + q.hw : 1.6) && Math.abs(q.p[1] - py) < mh + q.hh;
    });
    const step = (len / 0.8) * 0.1;
    for (const s of [-1, 1]) {
      const W = wallFrame(K, 0, z, hl, 0, s > 0 ? 0 : 1);
      // Concrete kerb the arch springs from.
      W.run(C.mid, -hl - 0.1, hl + 0.1, [[r - 0.3, BASE], [r + 0.4, BASE], [r + 0.4, BASE + 0.4], [r + 0.25, BASE + 0.55], [r - 0.3, BASE + 0.55]]);
      for (const i of s === outer ? [-2.6, -1.4, 1.4, 2.6] : style ? [-2, 1] : [-1, 2]) {
        const u = i * step;
        if (near(u, BASE + 1.6, z + s * r, 0.85)) continue;
        // Dormer: glass set back between cheeks under a sloping hood.
        const o = r + 0.3, y0 = BASE + 0.95, y1 = BASE + 1.95, hw = 0.62, g = o - 0.3;
        W.run(C.grey, u - hw - 0.18, u + hw + 0.18, [[1.8, y0 - 0.25], [g - 0.02, y0 - 0.25], [g - 0.02, y1], [1.8, y1 + 0.3]]);
        W.face(C.glaze, u - hw, u + hw, y0, y1, g);
        for (const k of [-1, 1]) { const c = u + k * (hw + 0.09); W.box(C.clad2, c - 0.1, c + 0.1, y0, y1, g - 0.05, o, { k: 0.5, lid: true }); }
        W.box(C.mid, u - hw - 0.22, u + hw + 0.22, y0 - 0.2, y0, g - 0.05, o + 0.1, { k: 0.6 });
        W.run(C.clad, u - hw - 0.26, u + hw + 0.26, [[1.7, y1 + 0.5], [o + 0.15, y1 + 0.2], [o + 0.15, y1 - 0.02], [1.7, y1 + 0.25]], { k: 0.8 });
      }
    }
    for (const f of [2, 3]) {
      const W = wallFrame(K, 0, z, hl, 0, f), ex = W.at(0, 0, 0)[0];
      W.box(C.mid, -r, r, BASE, BASE + 0.5, 0, 0.25);
      // Arch rib standing proud of the end wall.
      K.begin(C.galv, 'plain');
      const N = 10, P = (i, rr, o) => { const a = (i / N) * Math.PI; return W.at(Math.cos(a) * rr, BASE + Math.sin(a) * rr, o); };
      // Where a number sits high on the end wall the rib stays outside the arch.
      const ri = marks.some((q) => Math.abs(q.n[0]) > 0.7 && Math.abs(q.p[0] - ex) < 0.5 && Math.abs(q.p[2] - z) < r && Math.hypot(Math.abs(q.p[2] - z) + q.hw, q.p[1] - BASE + q.hh) > r - 0.2) ? r + 0.02 : r - 0.2;
      const ro = Math.max(r + 0.12, ri + 0.24);
      for (let i = 0; i < N; i++) {
        const a = ((i + 0.5) / N) * Math.PI, rad = add(mul(W.t, Math.cos(a)), UP, Math.sin(a));
        K.quad(P(i, ro, 0.22), P(i + 1, ro, 0.22), P(i + 1, ri, 0.22), P(i, ri, 0.22), W.n);
        K.quad(P(i, ro, -0.1), P(i + 1, ro, -0.1), P(i + 1, ro, 0.22), P(i, ro, 0.22), rad);
        K.quad(P(i, ri, 0), P(i + 1, ri, 0), P(i + 1, ri, 0.22), P(i, ri, 0.22), mul(rad, -1), 0.6, 0.9);
      }
      K.end();
      if (f === 2) {
        for (const s of [-1, 1]) W.face(C.leaf, s < 0 ? -0.75 : 0.06, s < 0 ? -0.06 : 0.75, BASE + 0.05, BASE + 2.15, 0.28, 0.8, 1);
        // Porch on solid cheeks.
        const blocked = (s) => near(ex, BASE + 1.6, z + s * 1.2, 0.25, 1.4);
        for (const s of [-1, 1]) if (!blocked(s)) W.run(C.mid, s * 1.2 - 0.16, s * 1.2 + 0.16, [[0, BASE], [1.3, BASE], [1.3, BASE + 1.0], [0.5, BASE + 2.5], [0, BASE + 2.5]], { k: 0.6 });
        if (!near(ex, BASE + 2.7, z, 1.4, 0.3)) W.run(C.clad, -1.5, 1.5, [[0, BASE + 2.95], [1.45, BASE + 2.6], [1.45, BASE + 2.38], [0, BASE + 2.6]], { k: 0.75 });
      }
      for (const u of [-2.05, 2.05]) {
        if (near(ex, BASE + 1.4, z + u, 0.55, 0.6)) continue;
        W.face(C.glaze, u - 0.38, u + 0.38, BASE + 1.0, BASE + 1.8, 0.04);
        for (const k of [-1, 1]) W.box(C.mid, u + k * 0.47 - 0.1, u + k * 0.47 + 0.1, BASE + 1.0, BASE + 1.8, 0, 0.35, { k: 0.5, lid: true });
        W.box(C.pale, u - 0.62, u + 0.62, BASE + 1.8, BASE + 2.02, 0, 0.5);
        W.box(C.pale, u - 0.6, u + 0.6, BASE + 0.8, BASE + 1.0, 0, 0.42, { k: 0.6 });
      }
    }
  }

  // ---------- elevations ----------

  const sideOf = (nx, ny, nz) => (Math.abs(ny) > 0.7 ? -1 : Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? 2 : 3) : nz > 0 ? 0 : 1);

  /** Outermost depth over each cell of one elevation. */
  function depths(D0, lists, f, ext) {
    const cw = ext / EW, ch = ETOP / EH, sg = f & 1 ? -1 : 1, ua = f < 2 ? 0 : 2, oa = f < 2 ? 2 : 0;
    for (const P of lists) for (let i = 0; i < P.length; i += 9) {
      const ay = P[i + 1] / ch, by = P[i + 4] / ch, cy = P[i + 7] / ch;
      if (ay < 0.9 / ch && by < 0.9 / ch && cy < 0.9 / ch) continue;
      const ax = (P[i + ua] + ext / 2) / cw, bx = (P[i + 3 + ua] + ext / 2) / cw, cx = (P[i + 6 + ua] + ext / 2) / cw;
      const ao = P[i + oa] * sg, bo = P[i + 3 + oa] * sg, co = P[i + 6 + oa] * sg;
      const e1x = bx - ax, e1y = by - ay, e2x = cx - ax, e2y = cy - ay, d = e1x * e2y - e2x * e1y;
      if (Math.abs(d) < 0.02) continue;
      let i0 = Math.ceil(Math.min(ax, bx, cx) - 0.5), i1 = Math.floor(Math.max(ax, bx, cx) - 0.5);
      let j0 = Math.ceil(Math.min(ay, by, cy) - 0.5), j1 = Math.floor(Math.max(ay, by, cy) - 0.5);
      if (j1 < j0 && Math.max(ax, bx, cx) - Math.min(ax, bx, cx) > 3) j0 = j1 = Math.floor((ay + by + cy) / 3);
      i0 = Math.max(0, i0); i1 = Math.min(EW - 1, i1); j0 = Math.max(0, j0); j1 = Math.min(EH - 1, j1);
      for (let j = j0; j <= j1; j++) for (let c = i0; c <= i1; c++) {
        const x = c + 0.5 - ax, y = j + 0.5 - ay;
        let u = (x * e2y - e2x * y) / d, v = (e1x * y - x * e1y) / d;
        if (u < -0.05 || v < -0.05 || u + v > 1.05) { if (j0 !== j1) continue; u = clamp(u, 0, 1); v = clamp(v, 0, 1 - u); }
        const o = ao + u * (bo - ao) + v * (co - ao), k = j * EW + c;
        if (o > D0[k]) D0[k] = o;
      }
    }
    return D0;
  }

  /** R: metres below the nearest lip. G: how much it sheds. B: shade. A: depth. */
  function* shadeOf(D0, ext, data, ox, oy, S) {
    const cw = ext / EW, ch = ETOP / EH, n = EW * EH, NONE = -1e3;
    const fall = new Float32Array(n).fill(EREACH), shed = new Float32Array(n), occ = new Float32Array(n);
    for (let i = 0; i < EW; i++) {
      let from = 0, amt = 0;
      for (let j = EH - 1; j >= 0; j--) {
        const k = j * EW + i, o = D0[k];
        if (o === NONE) { amt = 0; continue; }
        const up = j < EH - 1 ? D0[k + EW] : NONE, up2 = j < EH - 2 ? Math.max(up, D0[k + 2 * EW]) : up;
        const step = up2 - o;
        if (up !== NONE && up - o > 0.12 && step > 0.18 && step < 2.5 && (amt === 0 || from - j > 2)) { from = j + 1; amt = Math.min(1, 0.45 + step * 1.2); }
        else if (up === NONE) { from = j + 1; amt = 0.5; }
        else if (up - o < -0.15) amt = 0;
        if (amt > 0) { fall[k] = Math.min(EREACH, (from - j - 0.5) * ch); shed[k] = amt; }
      }
    }
    const RX = Math.max(3, Math.round(1.1 / cw)), RY = Math.round(1.1 / ch);
    const dirs = [[1, 0, 1, RX], [-1, 0, 1, RX], [0, 1, 1.3, RY], [0, -1, 0.5, RY], [1, 1, 0.8, RX], [-1, 1, 0.8, RX]].map(([di, dj, wt, R]) => {
      const fade = new Float64Array(R + 1);
      for (let t = 1; t <= R; t++) fade[t] = 1 - (t - 1) / R;
      return { di, dj, wt, R, fade, step: dj * EW + di };
    });
    yield;
    occlude(D0, occ, dirs, 0, EH >> 1);
    yield;
    occlude(D0, occ, dirs, EH >> 1, EH);
    yield;
    store(D0, fall, shed, occ, ch, data, ox, oy, S);
  }

  function occlude(D0, occ, dirs, j0, j1) {
    for (let j = j0; j < j1; j++) for (let i = 0; i < EW; i++) {
      const k = j * EW + i, o = D0[k];
      if (o === -1e3) continue;
      let s = 0;
      for (let q0 = 0; q0 < 6; q0++) {
        const dr = dirs[q0], di = dr.di, dj = dr.dj, fade = dr.fade, st = dr.step;
        // Steps left before the ray leaves the elevation.
        let R = dr.R;
        if (di > 0) R = Math.min(R, EW - 1 - i); else if (di < 0) R = Math.min(R, i);
        if (dj > 0) R = Math.min(R, EH - 1 - j); else if (dj < 0) R = Math.min(R, j);
        let best = 0;
        for (let t = 1, c = k + st; t <= R; t++, c += st) {
          const fd = fade[t];
          if (fd <= best) break;
          const q = D0[c] - o;
          if (q > 0.2 && q < 3) { const v = fd * Math.min(1, (q - 0.1) * 1.6); if (v > best) best = v; }
        }
        s += best * dr.wt;
      }
      occ[k] = Math.min(1, s * 0.55);
    }
  }

  function store(D0, fall, shed, occ, ch, data, ox, oy, S) {
    const n = EW * EH, NONE = -1e3, nb = new Int32Array(4);
    for (let j = 0; j < EH; j++) for (let i = 0; i < EW; i++) {
      const k = j * EW + i, t = ((oy + j) * S + ox + i) * 4;
      nb[0] = k - 1; nb[1] = k + 1; nb[2] = k - EW; nb[3] = k + EW;
      let o = D0[k], fl = fall[k], sh = shed[k], oc = occ[k];
      if (o === NONE) {
        // Carry the edge outward so filtering leaves no seam.
        for (let c = 0, q = nb[0]; c < 4; q = nb[++c]) if (q >= 0 && q < n && D0[q] !== NONE) { o = D0[q]; fl = fall[q]; sh = shed[q]; oc = occ[q]; break; }
      } else {
        // Soften the shade a little along the surface it lies on.
        let a = oc * 2, w = 2;
        for (let c = 0, q = nb[0]; c < 4; q = nb[++c]) if (q >= 0 && q < n && Math.abs(D0[q] - o) < 0.3) { a += occ[q]; w++; }
        oc = a / w;
        // Under a lip the run starts at once.
        if (j > 0 && shed[k - EW] > 0 && fall[k - EW] < ch && D0[k - EW] < o - 0.15) { fl = 0; sh = shed[k - EW]; }
      }
      data[t] = Math.round((fl / EREACH) * 255);
      data[t + 1] = Math.round(sh * 255);
      data[t + 2] = Math.round(oc * 255);
      data[t + 3] = o === NONE ? 0 : clamp(Math.round(((o + 16) / 32) * 255), 1, 255);
    }
  }

  function* bake(L, K, key) {
    if (maps.has(key)) return maps.get(key);
    if (!host || taken >= MOST) return null;
    const tex = host.atlas(), S = tex.image.width, SH = tex.image.height, cell = host.cell, cols = S / cell;
    const slot0 = host.reserve(2);
    if (slot0 < 0) return null;
    taken++;
    const ext = Math.max(L.w, L.d) + 2, M = { ext, S, SH, at: [] };
    const lists = L.body.children.filter((o) => o.material !== L.mats.glow).map((o) => o.geometry.attributes.position.array).concat([...K.out.values()].map((b) => b.position));
    for (let f = 0; f < 4; f++) {
      const slot = slot0 + (f >> 1), ox = (slot % cols) * cell, oy = Math.floor(slot / cols) * cell + (f & 1) * EH;
      const D0 = new Float32Array(EW * EH).fill(-1e3);
      for (const P of lists) { depths(D0, [P], f, ext); if (P.length > 9000) yield; }
      yield;
      yield* shadeOf(D0, ext, tex.image.data, ox, oy, S);
      M.at.push([ox, oy]);
      yield;
    }
    tex.needsUpdate = true;
    maps.set(key, M);
    stats.mapped++;
    return M;
  }

  /** Where each wall vertex looks up its elevation. */
  function tag(g, M, L) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, A = new Float32Array((P.length / 3) * 4);
    for (let i = 0; i < P.length; i += 9) {
      const f = sideOf(N[i] + N[i + 3] + N[i + 6], (N[i + 1] + N[i + 4] + N[i + 7]) / 3, N[i + 2] + N[i + 5] + N[i + 8]);
      if (f < 0) continue;
      if (L.funnels.length && P[i + 1] > L.funnels[0].y + 0.9 && L.funnels.some((F) => Math.hypot(P[i] - F.x, P[i + 2] - F.z) < 3.4)) continue;
      const [ox, oy] = M.at[f], sg = f & 1 ? -1 : 1, ua = f < 2 ? 0 : 2, oa = f < 2 ? 2 : 0;
      for (let k = i; k < i + 9; k += 3) {
        const j = (k / 3) * 4;
        A[j] = (ox + clamp((P[k + ua] / M.ext + 0.5) * EW, 0.5, EW - 0.5)) / M.S;
        A[j + 1] = (oy + clamp((P[k + 1] / ETOP) * EH, 0.5, EH - 0.5)) / M.SH;
        A[j + 2] = clamp((P[k + oa] * sg + 16) / 32, 0, 1);
        A[j + 3] = 1;
      }
    }
    g.setAttribute('aFace', new THREE.BufferAttribute(A, 4));
  }

  // ---------- assembly ----------

  const tiles = (L) => { const T = D.FPFrame ? D.FPFrame.TILE : 10; return [Math.round(L.w / T), Math.round(L.d / T)]; };

  function* building(L, variant) {
    const C = paints(L), K = new Kit(L), [tw, th] = tiles(L);
    let hsh = 5; for (const ch of L.type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 9973;
    const R = rng(hsh * 17 + variant * 211 + 9), style = (hsh + variant) % 2;
    const spots = D.FPModels.numbers && D.FPNumbers ? D.FPModels.numbers(L.type, 'player', tw, th) || [] : [];
    const marks = spots.map((s) => { const e = s.m.elements; return { p: [e[12], e[13], e[14]], n: [e[8], 0, e[10]], hw: Math.max(s.w, 1.3) / 2 + 0.2 * s.h + 0.15, hh: s.h * 0.68 + 0.15 }; });
    yield;
    for (const B of L.blocks) yield* dressBlock(K, L, C, B, R, style, marks);
    if (L.gate) dressGate(K, L, C, marks);
    for (let i = 0; i < L.silos.length; i++) { dressSilo(K, L, C, L.silos[i], R, marks, i); yield; }
    for (const S of L.stacks) dressStack(K, L, C, S);
    for (const H of L.huts) { dressHut(K, L, C, H, R, marks, style); yield; }
    const map = yield* bake(L, K, L.type + ':' + L.w + 'x' + L.d + ':' + variant);
    stats.built++; stats.tris += K.n / 3;
    return { K, map, marks };
  }

  function entry(L, k) {
    let list = made.get(L);
    if (!list) made.set(L, (list = []));
    return list[k] || (list[k] = { job: building(L, k), done: null, ms: 0, sought: false });
  }
  function work(L, k, ms) {
    const E = entry(L, k);
    if (!E.job) return E;
    const t0 = performance.now();
    try {
      if (!E.sought) {
        const [tw, th] = tiles(L);
        if (ms < 1e6 && D.FPModels.prepareNumbers && D.FPNumbers && !D.FPModels.prepareNumbers(L.type, 'player', tw, th, ms)) return E;
        E.sought = true;
      }
      for (;;) {
        const s = E.job.next();
        if (s.done) { E.done = s.value; E.job = null; break; }
        if (performance.now() - t0 > ms) break;
      }
    } catch (e) { console.warn('facade skipped', e); E.job = null; E.done = null; }
    finally {
      const d = performance.now() - t0;
      E.ms += d; stats.ms += d;
      if (ms < 1e6) { stats.slices++; stats.slice = Math.max(stats.slice, d); }
      if (!E.job) stats.worst = Math.max(stats.worst, E.ms);
    }
    return E;
  }

  // three.js draws on Math.random for its ids; this work must not shift what the game draws.
  let seed = 7;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) { const r = Math.random; Math.random = ownRandom; try { return fn(); } finally { Math.random = r; } }

  const api = {
    stats, off: false, ROWS: (MOST * 2) / 8,
    has: (type) => TYPES.has(type),
    patch,
    /** tools: { atlas(), cell, reserve(n) } from js/fp/airroofs.js. */
    host(three, tools) { THREE = three; host = tools; },
    /** Lay out a model's walls ahead of need, about `ms` at a time. True once ready. */
    prepare(L, k, ms) {
      if (!TYPES.has(L.type) || !host) return true;
      return own(() => !work(L, k, ms).job);
    },
    /** Append the walls' fittings to the kit `K` of js/fp/airroofs.js. Returns what finish() needs. */
    add(L, k, K) {
      if (!TYPES.has(L.type) || !host || api.off) return null;
      const E = own(() => work(L, k, 1e9));
      if (!E.done) return null;
      const F = { map: E.done.map, marks: E.done.marks, count: new Map(), tris: E.done.K.n / 3 };
      for (const [m, B] of E.done.K.out) {
        let T = K.out.get(m);
        if (!T) K.out.set(m, (T = { position: [], normal: [], uv: [], color: [], bPart: [], bBox: [], bPlan: [], aux: [] }));
        for (const a in B) { const src = B[a], dst = T[a]; for (let i = 0; i < src.length; i++) dst.push(src[i]); }
        F.count.set(m, B.position.length / 3);
      }
      K.n += E.done.K.n;
      return F;
    },
    /** Tag the merged geometry of a layout. */
    finish(L, V, F) {
      if (!F) return;
      V.facade = { tris: F.tris, marks: F.marks, mapped: !!F.map };
      own(() => L.body.children.forEach((o, i) => {
        const g = V.swap[i];
        if (!g || !g.attributes.bPart) return;
        if (F.map && o.material !== L.mats.slab) tag(g, F.map, L);
        const n = F.count.get(o.material) || 0;
        g.userData.facade = n / 3;
      }));
    },
    /** For comparison: the same buildings with and without these walls. */
    toggle(views, on) {
      ON.value = on ? 1 : 0;
      for (const v of views.values()) {
        const S = v.airRoof;
        if (!S) continue;
        for (const e of S.list) {
          if (e.g3 === undefined) {
            e.g3 = e.g1;
            const n = e.g1.userData.facade;
            if (n) {
              const g = (e.g4 = new THREE.BufferGeometry());
              for (const a in e.g1.attributes) g.setAttribute(a, e.g1.attributes[a]);
              g.boundingSphere = e.g1.boundingSphere; g.boundingBox = e.g1.boundingBox;
              g.setDrawRange(0, e.g1.attributes.position.count - n * 3);
            }
          }
          if (!e.g4) continue;
          e.g1 = on ? e.g3 : e.g4;
          if (S.on) e.o.geometry = e.g1;
        }
      }
    },
  };
  D.AirFacade = api;
})(typeof window !== 'undefined' ? window : globalThis);
