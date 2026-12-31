/* global Dune2 */
/**
 * The working machinery of harvesters, seen from the tank view.
 *
 * Each nation's harvester gets gathering gear of its own: a hooded cutter drum and
 * suction ducts on the Holt, a bucket elevator feeding two open beds on the A7V
 * Überlandwagen, and a drum slung between the track horns of the Mark IX. The gear
 * lowers and spins up while the harvester gathers, idles through short stops and is
 * stowed afterwards. The heap in the hold follows how full the harvester is, and
 * streams of spice and grit are drawn over the ground into the intake.
 *
 * All of it is merged into a copy of the hull's geometry, with the stowed cargo taken
 * out, so it wears the hull's paint and damage, burns with its wreck and costs no draw
 * calls. The head and the heap move in the armor shader that runs the tracks. Streams are
 * drawn among the cards of js/fp/spicedust.js. The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const TAU = Math.PI * 2, HALF = Math.PI / 2;
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;
  const toward = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));

  const T = {
    lower: 1.5, raise: 2.4, spinUp: 1.6, spinDown: 2.6, hold: 3.5, idle: 0.4, near: 3.2,
    fill: 0.5, drain: 0.45,
    reach: 5.8, draw: 1.3, grit: 1.2, grain: 1.0, toss: 0.7, pour: 1.0, vent: 0.3, calm: 0.22, calmVeil: 0.2,
  };
  const MOST = 320; // cards drawn in all
  const FAR = 110; // meters within which streams are drawn

  // ---------- the finish of heaped spice ----------
  const FINISH = `} else if (kind > 4.5 && kind < 5.5 && vS.w > 1.5) {
              // Loose mineral: clods, crumbs and fine grain, calming with distance.
              float calmS = smoothstep(0.008, 0.04, px);
              vec2 sm = vP.xz + vP.y * vec2(0.6, -0.4);
              vec3 c1 = texture2D(tMud, sm * 0.7).rgb - 0.5;
              vec3 c2 = texture2D(tMud, sm.yx * 2.1 + 0.37).rgb - 0.5;
              vec3 c3 = texture2D(tSkin, sm * 4.3 + 0.11).rgb - 0.5;
              float sortS = texture2D(tWear, sm * 0.5 + 0.2).b - 0.5;
              float crust = smoothstep(-0.05, 0.25, sortS + det2.r * 0.9 + c1.b * 0.6);
              vec3 powder = col * vec3(1.05, 1.12, 1.2), clod = col * vec3(0.62, 0.52, 0.5);
              col = mix(powder, clod, crust * 0.8);
              col *= max(0.4, 1.0 + c1.b * 1.4 + det.r * 0.8 + (c2.b * 1.6 + c3.b * 1.2 + fine * 1.2) * (1.0 - calmS * 0.8));
              kR = 1.0; kM = 0.0; kN = 0.0; kS = 0.7; kSpec = 0.3; dusty = 0.0;
              kB = (c1.rg * 2.4 + (c2.gr * 2.2 + c3.rg * 1.5) * (1.0 - calmS * 0.85)) * (1.0 - kFar * 0.6);
            `;
  function finish(body) {
    const at = '} else if (kind < 5.5) {';
    return body.includes(at) ? body.replace(at, () => FINISH + at) : body;
  }

  // ---------- modelling helpers ----------
  function soup(pos, nor) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return g;
  }
  /** Smooth sheet through at(i, j), facing away from inside(i, j). */
  function sheet(k, mat, ni, nj, at, inside, ring, shade) {
    const P = [];
    for (let i = 0; i <= ni; i++) { P.push([]); for (let j = 0; j <= nj; j++) P[i].push(new THREE.Vector3(...at(i, ring ? j % nj : j))); }
    const I = (i) => Math.max(0, Math.min(ni, i)), J = (j) => (ring ? (j + nj) % nj : Math.max(0, Math.min(nj, j)));
    const Nn = [], u = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Vector3();
    let facing = 0;
    for (let i = 0; i <= ni; i++) {
      Nn.push([]);
      for (let j = 0; j <= nj; j++) {
        u.subVectors(P[i][J(j + 1)], P[i][J(j - 1)]); v.subVectors(P[I(i + 1)][j], P[I(i - 1)][j]);
        const n = new THREE.Vector3().crossVectors(u, v);
        const away = c.subVectors(P[i][j], c.set(...inside(i, ring ? j % nj : j)));
        if (n.lengthSq() < 1e-14) n.copy(away);
        n.normalize(); facing += n.dot(away); Nn[i].push(n);
      }
    }
    const flip = facing < 0, pos = [], nor = [], sh = [];
    const put = (i, j) => {
      const p = P[i][j], n = Nn[i][j], f = flip ? -1 : 1;
      pos.push(p.x, p.y, p.z); nor.push(n.x * f, n.y * f, n.z * f);
      if (shade) sh.push(shade(i, ring ? j % nj : j));
    };
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
      if (flip) put(i, j), put(i + 1, j + 1), put(i, j + 1), put(i, j), put(i + 1, j), put(i + 1, j + 1);
      else put(i, j), put(i, j + 1), put(i + 1, j + 1), put(i, j), put(i + 1, j + 1), put(i + 1, j);
    }
    k.add(mat, soup(pos, nor));
    if (shade) k.list[k.list.length - 1].shade = sh;
    return k.list[k.list.length - 1];
  }
  /** Flat quads, each facing along `dir`. */
  function facets() {
    const pos = [], nor = [];
    const quad = (A, B, C, E, dir) => {
      const n = new THREE.Vector3(C[0] - A[0], C[1] - A[1], C[2] - A[2]).cross(new THREE.Vector3(E[0] - B[0], E[1] - B[1], E[2] - B[2]));
      if (n.lengthSq() < 1e-14) return;
      n.normalize();
      if (n.x * dir[0] + n.y * dir[1] + n.z * dir[2] < 0) ([B, E] = [E, B]), n.negate();
      for (const q of [A, B, C, A, C, E]) pos.push(...q), nor.push(n.x, n.y, n.z);
    };
    return { quad, done: (k, mat) => { if (pos.length) { const g = soup(pos, nor); g.userData.flat = true; k.add(mat, g); } } };
  }
  function bent(pts, R, steps) {
    const V = pts.map((p) => new THREE.Vector3(...p)), out = [V[0]];
    for (let i = 1; i < V.length - 1; i++) {
      const a = V[i - 1].clone().sub(V[i]), b = V[i + 1].clone().sub(V[i]);
      const r = Math.min(R, a.length() * 0.48, b.length() * 0.48);
      const A = V[i].clone().addScaledVector(a.normalize(), r), B = V[i].clone().addScaledVector(b.normalize(), r);
      const n = steps || 4;
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        out.push(A.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(V[i], 2 * t * (1 - t)).addScaledVector(B, t * t));
      }
    }
    out.push(V[V.length - 1]);
    return out.map((p) => p.toArray());
  }
  function pipe(k, mat, r, path, seg) {
    const V = path.map((p) => new THREE.Vector3(...p)), n = V.length - 1;
    const Tg = V.map((p, i) => V[Math.min(n, i + 1)].clone().sub(V[Math.max(0, i - 1)]).normalize());
    let a = new THREE.Vector3(Math.abs(Tg[0].x) < 0.8 ? 1 : 0, Math.abs(Tg[0].x) < 0.8 ? 0 : 1, 0);
    const F = Tg.map((t) => { a = a.clone().addScaledVector(t, -a.dot(t)).normalize(); return [a, new THREE.Vector3().crossVectors(t, a)]; });
    seg = k.low ? 6 : Math.min(10, seg || 10);
    sheet(k, mat, n, seg, (i, j) => {
      const q = (j / seg) * TAU;
      return V[i].clone().addScaledVector(F[i][0], Math.cos(q) * r).addScaledVector(F[i][1], Math.sin(q) * r).toArray();
    }, (i) => V[i].toArray(), true);
  }
  function turnAlong(k, mat, pts, at, dir, seg) {
    const s = D.FPArmor.kit(k.mat, 0, false);
    s.spun(mat, pts, 0, 0, 0, k.low ? 6 : Math.min(10, seg || 10));
    const g = s.list[0].g;
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()));
    k.add(mat, g, at[0], at[1], at[2]);
  }
  /** Bolted flange around a pipe. */
  function flange(k, N, r, at, dir) {
    if (k.low) return;
    turnAlong(k, N.gun, [[r * 0.95, -0.035], [r * 1.28, -0.03], [r * 1.28, 0.03], [r * 0.95, 0.035]], at, dir, 12);
  }
  /** Duct along a polyline with flanges on its longer runs. */
  function duct(k, N, mat, r, pts, R) {
    pipe(k, mat, r, bent(pts, R || 0.3, k.low ? 2 : 3), 12);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
      const n = Math.floor(l / 1.3);
      for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; flange(k, N, r, [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t], d); }
    }
  }
  /** Open mouth of a spout. */
  function mouth(k, N, r, at, dir) {
    turnAlong(k, N.gun, [[r * 0.98, -0.12], [r * 1.15, -0.1], [r * 1.3, 0], [r * 1.05, 0]], at, dir, 12);
    turnAlong(k, N.hole, [[r * 1.05, 0], [r * 0.9, -0.15], [0, -0.15]], at, dir, 12);
  }
  function bar(k, mat, x, a, b, t, w, bevel) {
    const dz = b[0] - a[0], dy = b[1] - a[1];
    k.box(mat, w, t, Math.hypot(dz, dy), x, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2, Math.atan2(-dy, dz), 0, 0, bevel != null ? bevel : 0.012);
  }
  function spin(k, z, y, r, fn) { k.run = [z, y, r, 2]; fn(); k.run = null; k.tint = null; }
  /** Spoked wheel or sprocket whose outer face is at x. */
  function wheel(k, N, mat, x, y, z, R, back, n, teeth) {
    const s = x < 0 ? -1 : 1, X = Math.abs(x), d = Math.min(0.03, R * 0.1), rim = R * 0.78, hub = R * 0.28;
    if (k.low) { k.axle(mat, R, back, s * (X - back / 2), y, z, 12); return; }
    const at = (m, pts, sg) => k.disc(m, pts.map(([r, h]) => [r, X + h]), 0, y, z, s, sg || 14);
    at(N.gun, [[R, -back], [R, -d * 0.3], [R - d, 0]]);
    at(mat, [[R - d, 0], [rim + d * 0.3, 0], [rim, -d]]);
    at(N.trackIn, [[rim + 0.002, -d], [hub * 0.9, -d]]);
    k.spokes(mat, n, hub * 0.8, rim + d * 0.3, R * 0.26, R * 0.18, X - d * 0.2, X - d - 0.005, 0, y, z, s, (i) => i > 0);
    k.spokes(N.steel, n, hub * 0.8, rim + d * 0.3, R * 0.26, R * 0.18, X - d * 0.2, X - d - 0.005, 0, y, z, s, (i) => i === 0);
    at(N.steel, [[hub * 1.25, -d], [hub * 1.2, 0], [hub, d * 0.2], [hub * 0.9, R * 0.12], [hub * 0.6, R * 0.16], [0, R * 0.16]], 10);
    teeth = Math.round((teeth || 0) * 0.7);
    for (let i = 0; i < teeth; i++) {
      const q = (i / teeth) * TAU;
      k.bit(N.pin, back * 0.6, 0.06, 0.06, s * (X - back / 2), y + Math.sin(q) * (R + 0.015), z + Math.cos(q) * (R + 0.015), -q);
    }
  }
  /** Curved plate about an x axle. Angle 0 points aft, HALF up. */
  function cowl(k, mat, inner, z, y, r, a0, a1, x0, x1, th) {
    const n = k.low ? 4 : 10;
    const at = (rr) => (i, j) => { const a = a0 + ((a1 - a0) * i) / n; return [j ? x1 : x0, y + Math.sin(a) * rr, z + Math.cos(a) * rr]; };
    sheet(k, mat, n, 1, at(r), () => [0, y, z]);
    if (inner) {
      sheet(k, inner, n, 1, at(r - th), (i, j) => { const q = at(r * 3)(i, j); return q; });
      const F = facets(), o = at(r), q = at(r - th);
      for (const [i, sg] of [[0, -1], [n, 1]]) {
        const a = a0 + ((a1 - a0) * i) / n;
        F.quad(o(i, 0), o(i, 1), q(i, 1), q(i, 0), [0, Math.cos(a) * sg, -Math.sin(a) * sg]);
      }
      F.done(k, mat);
    }
  }
  /** Cutter drum with picks set in a helix that gathers toward the middle. */
  function drum(k, N, M, z, y, R, W, o) {
    if (k.watch && k.watch.drum(k, N, M, z, y, R, W, o)) return;
    o = o || {};
    const core = R * 0.55, rows = (o.rows || 7) - 1, cols = o.cols || 8, pitch = (W * 2) / cols;
    spin(k, z, y, 1, () => {
      k.axle(N.link, k.low ? R * 0.85 : core, W * 2, 0, y, z, 14);
      if (k.low) return;
      for (let i = 0; i <= 2; i++) k.axle(N.pin, core + 0.035, 0.05, -W + 0.03 + (i * (W * 2 - 0.06)) / 2, y, z, 12);
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
        const x = -W + (j + 0.5) * pitch, a = ((i + Math.abs(x) * 0.9 + (j % 2) * 0.35) / rows) * TAU;
        const cz = Math.cos(a), cy = Math.sin(a), rx = Math.atan2(-cy, cz), h = hash(i * 31 + j);
        const len = R - core, mid = core + len * 0.4;
        k.tint = 0.75 + 0.6 * h;
        // Holder and paddle, angled to sweep inward.
        k.bit(h > 0.35 ? M.worn : N.link, pitch * 0.7, 0.08, len * 0.8, x, y + cy * mid, z + cz * mid, rx, 0, 0);
        k.tint = 0.9 + 0.5 * hash(i * 7 + j * 3);
        for (const t of [j % 2 ? 0.15 : -0.15]) k.bit(N.grouser, 0.16, 0.1, len * 0.45, x + t * pitch, y + cy * (R - len * 0.2), z + cz * (R - len * 0.2), rx);
        if (h < 0.15) { k.tint = 0.8; k.bit(M.spice, pitch * 0.6, 0.05, len * 0.5, x, y + cy * mid - cz * 0.05, z + cz * mid + cy * 0.05, rx); }
      }
    });
  }

  /**
   * Open hold: four walls from a floor rectangle to a wider rim, with ribs and a rolled
   * edge. b: { x0, x1, z0, z1, y0, y1, flare }.
   */
  function hold(k, N, M, b, o) {
    if (k.watch) k.watch.hold(k, N, M, b, o);
    o = o || {};
    const f = b.flare || 0, th = 0.05, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const lo = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]];
    const hi = [[b.x0 - f, b.z0 - f], [b.x1 + f, b.z0 - f], [b.x1 + f, b.z1 + f], [b.x0 - f, b.z1 + f]];
    const inn = (p, e) => [p[0] + (p[0] < cx ? e : -e), p[1] + (p[1] < cz ? e : -e)];
    const O = facets(), I = facets(), E = facets();
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, A = lo[i], B = lo[j], C = hi[j], Dd = hi[i];
      const dir = [(A[0] + B[0]) / 2 - cx, 0, (A[1] + B[1]) / 2 - cz];
      const a = inn(A, th), bb = inn(B, th), c = inn(C, th), d = inn(Dd, th);
      O.quad([A[0], b.y0, A[1]], [B[0], b.y0, B[1]], [C[0], b.y1, C[1]], [Dd[0], b.y1, Dd[1]], dir);
      I.quad([a[0], b.y0, a[1]], [bb[0], b.y0, bb[1]], [c[0], b.y1, c[1]], [d[0], b.y1, d[1]], [-dir[0], 0, -dir[2]]);
      E.quad([Dd[0], b.y1, Dd[1]], [C[0], b.y1, C[1]], [c[0], b.y1, c[1]], [d[0], b.y1, d[1]], [0, 1, 0]);
      const L = Math.hypot(B[0] - A[0], B[1] - A[1]), alongX = Math.abs(B[0] - A[0]) > 0.1;
      const mx = (C[0] + Dd[0]) / 2, mz = (C[1] + Dd[1]) / 2, L2 = Math.hypot(C[0] - Dd[0], C[1] - Dd[1]);
      k.box(o.rim || N.trim, alongX ? L2 + 0.06 : 0.09, 0.07, alongX ? 0.09 : L2 + 0.06, mx, b.y1, mz, 0, 0, 0, 0.015);
      if (o.ribs !== 0 && !k.low) {
        const n = Math.max(2, Math.round(L / (o.ribs || 0.75)));
        const h = b.y1 - b.y0, tilt = Math.atan2(f, h), len = Math.hypot(h, f);
        for (let r = 0; r <= n; r++) {
          const t = (r + (r === 0 ? 0.08 : r === n ? -0.08 : 0)) / n;
          const x = mix(mix(A[0], B[0], t), mix(Dd[0], C[0], t), 0.5), z = mix(mix(A[1], B[1], t), mix(Dd[1], C[1], t), 0.5);
          const dl = Math.hypot(dir[0], dir[2]), ox = dir[0] / dl, oz = dir[2] / dl;
          if (alongX) k.box(o.rib || N.strap, 0.08, len, 0.05, x, (b.y0 + b.y1) / 2, z + oz * 0.02, oz * tilt, 0, 0, 0.01);
          else k.box(o.rib || N.strap, 0.05, len, 0.08, x + ox * 0.02, (b.y0 + b.y1) / 2, z, 0, 0, -ox * tilt, 0.01);
        }
      }
    }
    I.quad([b.x0, b.y0 + 0.02, b.z0], [b.x1, b.y0 + 0.02, b.z0], [b.x1, b.y0 + 0.02, b.z1], [b.x0, b.y0 + 0.02, b.z1], [0, 1, 0]);
    if (o.wall !== null) O.done(k, o.wall || N.plate);
    I.done(k, o.inner || M.lining); E.done(k, o.rim || N.trim);
  }

  /** Heaped spice in a hold, built full. `peaks` are [x, z, height, spread]. */
  function heap(k, M, b, level, peaks, seed) {
    if (k.watch) k.watch.heap(k, M, b, level, peaks, seed);
    const e = 0.04, x0 = b.x0 + e, x1 = b.x1 - e, z0 = b.z0 + e, z1 = b.z1 - e;
    const cellS = k.low ? 0.45 : 0.2, ni = Math.max(4, Math.round((z1 - z0) / cellS)), nj = Math.max(4, Math.round((x1 - x0) / cellS));
    const H = (x, z) => {
      // Each pile falls away at its angle of repose; piles merge softly.
      let h = -1;
      for (const [px, pz, ph, sp] of peaks) {
        const d = Math.hypot(x - px, (z - pz) * (sp || 1));
        const q = ph - 0.6 * (Math.sqrt(d * d + 0.06) - 0.245);
        const m = Math.max(h, q); h = m + Math.log(1 + Math.exp(-Math.abs(h - q) * 12)) / 12;
      }
      const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      h = Math.min(h, edge * 0.95 + 0.03);
      const n = Math.sin(x * 4.3 + z * 2.9 + seed) * 0.05 + Math.sin(x * 9.1 - z * 7.7 + seed * 2) * 0.03 + Math.sin(z * 15 + x * 11 + seed) * 0.012;
      return [Math.max(0, h) + n * smooth(0, 0.3, edge), n];
    };
    const at = (i, j) => { const x = mix(x0, x1, j / nj), z = mix(z0, z1, i / ni); return [x, level + H(x, z)[0], z]; };
    sheet(k, M.spice, ni, nj, at, (i, j) => { const q = at(i, j); return [q[0], q[1] - 1, q[2]]; }, false, (i, j) => {
      const q = at(i, j), n = H(q[0], q[2])[1];
      return 0.92 + n * 2.2 + (hash(i * 57 + j * 13 + seed) - 0.5) * 0.12;
    });
    if (k.watch) k.watch.heaped(k, H, ni, nj);
    // Clods lying on the heap.
    if (k.low) return;
    const clods = Math.round((x1 - x0) * (z1 - z0) * 3);
    for (let i = 0; i < clods; i++) {
      const x = mix(x0 + 0.12, x1 - 0.12, hash(i * 3.1 + seed)), z = mix(z0 + 0.12, z1 - 0.12, hash(i * 5.7 + seed * 2)), r = 0.035 + 0.05 * hash(i + seed * 9);
      k.tint = 0.7 + 0.4 * hash(i * 1.3);
      k.add(M.spice, new THREE.IcosahedronGeometry(r, 0), x, level + H(x, z)[0], z, i, i * 2.3, 0, 1.2, 0.7, 1);
    }
    k.tint = null;
  }

  // ---------- per nation ----------
  // drop(kind, x, y, z): stowed cargo that makes way for the hold.
  const PLANS = {
    usa: {
      drop: (kind, x, y, z) => (kind === 4 || kind === 5) && y > 2.9 && z > -0.75,
      make(G) {
        const { k, H, L, N, M } = G, both = (f) => { f(-1); f(1); };
        const Z = -4.0, Y = 0.52, R = 0.5, W = 1.55;
        G.hinge = [-2.45, 0.72]; G.lift = 0.2; G.mouth = [Z, Y, R, W]; G.rate = -3.4;
        drum(H, N, M, Z, Y, R, W, { rows: 7, cols: 8 });
        cowl(H, N.plate, N.trackIn, Z, Y, 0.64, -0.5, 1.55, -W - 0.04, W + 0.04, 0.04);
        for (let i = -2; i <= 2; i++) cowl(H, N.strap, null, Z, Y, 0.665, -0.3, 1.55, i * 0.72 - 0.04, i * 0.72 + 0.04);
        H.axle(N.gun, 0.04, W * 2 + 0.12, 0, Y + Math.sin(1.55) * 0.64, Z + Math.cos(1.55) * 0.64, 8);
        // Skid lip under the drum and the throat back to the chassis.
        bar(H, N.link, 0, [Z + 0.1, 0.06], [Z + 0.62, 0.2], 0.05, W * 2, 0);
        H.hull(N.trimPlate, [[Z + 0.5, 0.2, 0.95, 1.35, 1.3], [Z + 1.0, 0.35, 0.92, 0.95, 0.9], [-2.4, 0.45, 0.95, 0.85, 0.85]]);
        both((s) => {
          const cx = s * (W + 0.07);
          H.side(N.plate, [[Z - 0.3, Y - 0.12], [Z - 0.34, Y + 0.2], [Z - 0.1, Y + 0.66], [Z + 0.4, Y + 0.58], [Z + 0.75, Y + 0.3], [Z + 0.75, Y - 0.3], [Z + 0.3, Y - 0.42]], 0.06, cx, 0.012);
          H.rivets(N.steel, [cx + s * 0.035, Y + 0.56, Z - 0.05], [cx + s * 0.035, Y + 0.5, Z + 0.36], 0.1);
          H.rivets(N.steel, [cx + s * 0.035, Y - 0.34, Z + 0.3], [cx + s * 0.035, Y - 0.25, Z + 0.68], 0.1);
          spin(H, Z, Y, 1, () => wheel(H, N, N.trim, cx + s * 0.13, Y, Z, 0.27, 0.1, 6, 14));
          // Push arms from the chassis to the head, and the chain drive along them.
          const ax = s * 0.88;
          bar(H, N.trim, ax, [Z + 0.6, Y + 0.1], G.hinge, 0.16, 0.1);
          H.axle(N.gun, 0.11, 0.16, ax, G.hinge[1], G.hinge[0], 12);
          k.box(N.trimPlate, 0.14, 0.4, 0.4, s * 0.78, 0.72, -2.45);
          // Lift ram from the hood back to a lug on the bow, close above the hinge.
          const top = [s * 0.62, 1.45, -2.95], foot = [s * 0.62, Y + 0.6, Z + 0.25];
          k.box(N.trim, 0.22, 0.3, 0.34, s * 0.62, 1.45, -2.95);
          H.rod(N.gun, 0.06, top, [s * 0.62, mix(top[1], foot[1], 0.55), mix(top[2], foot[2], 0.55)], 10);
          H.rod(N.steel, 0.032, foot, [s * 0.62, mix(top[1], foot[1], 0.5), mix(top[2], foot[2], 0.5)], 8);
          H.box(N.trim, 0.14, 0.12, 0.16, foot[0], foot[1], foot[2]);
          // Suction duct under the flank and up between hatch and louvre.
          const fx = s * 1.78;
          duct(k, N, N.plain, 0.14, [[s * 0.6, 0.75, -2.9], [s * 1.0, 1.08, -2.95], [fx, 1.12, -2.2], [fx, 1.12, 0.85], [fx, 3.55, 0.85], [s * 1.25, 3.85, 0.85], [s * 0.75, 3.72, 0.85]], 0.28);
          mouth(k, N, 0.14, [s * 0.72, 3.7, 0.85], [-s, -0.5, 0]);
          for (const z of [-1.7, -0.6, 0.3]) k.box(N.gun, 0.1, 0.36, 0.06, s * 1.64, 1.12, z, 0, 0, 0, 0);
          for (const y of [1.8, 2.6]) k.box(N.gun, 0.1, 0.06, 0.36, s * 1.64, y, 0.85, 0, 0, 0, 0);
        });
        // Roof hold.
        const b = { x0: -1.3, x1: 1.3, z0: -0.4, z1: 2.65, y0: 2.95, y1: 3.5, flare: 0.12 };
        hold(k, N, M, b, { ribs: 0.8 });
        heap(L, M, b, 3.42, [[-0.35, 0.85, 0.75, 0.8], [0.4, 1.0, 0.7, 0.8], [0.1, 1.9, 0.5, 1]], 1);
        G.load = { base: 3.42, drop: 0.5 };
        G.spouts = [[-0.62, 3.62, 0.85, 0.5], [0.62, 3.62, 0.85, -0.5]];
        // Sifter cyclone at the rear left corner.
        k.spun(N.plain, [[0.08, 0], [0.24, 0.35], [0.24, 0.75], [0.12, 0.85], [0.1, 1.05], [0, 1.05]], -1.05, 3.3, 2.4, k.low ? 8 : 16);
        flange(k, N, 0.21, [-1.05, 3.68, 2.4], [0, 1, 0]);
        G.vent = [-1.05, 4.4, 2.4];
      },
    },
    ger: {
      drop: (kind, x, y, z) => (kind === 4 || kind === 5) && y > 1.345 && y < 3.0 && Math.abs(x) < 1.6 && Math.abs(z) > 1.3 && Math.abs(z) < 3.8,
      make(G) {
        const { k, H, L, N, M } = G, both = (f) => { f(-1); f(1); };
        // Bucket elevator from the ground ahead of the bed up over its front board.
        const A = [-5.05, 0.5], B = [-3.55, 2.75], r = 0.24, W = 0.62;
        const A0 = D.FPArmor, outline = A0.wrap([[A[0], A[1], r], [B[0], B[1], r]], 0);
        const loop = (G.loop = A0.loop(outline));
        G.hinge = [B[0], B[1]]; G.lift = 0.24; G.mouth = [A[0], A[1], 0.42, 1.5]; G.rate = -1.3;
        const n = k.low ? 0 : Math.round(loop.total / 0.42);
        if (k.low) bar(H, N.link, 0, A, B, 0.6, W * 2, 0);
        for (let i = 0; i < n; i++) {
          const s = (i / n) * loop.total, [z, y, dz, dy] = loop.sample(s), rx = Math.atan2(-dy, dz), nz = dy, ny = -dz;
          H.run = [z, y, s, 1];
          const P = (o, f) => [y + ny * o + dy * f, z + nz * o + dz * f];
          let q = P(0, 0);
          H.bit(N.link, W * 2, 0.04, 0.36, 0, q[0], q[1], rx);
          for (const sx of [-1, 1]) H.bit(N.pin, 0.05, 0.07, 0.3, sx * (W + 0.03), q[0], q[1], rx);
          H.tint = 0.8 + 0.4 * hash(i);
          q = P(0.1, 0.05); H.bit(M.worn, W * 2 - 0.08, 0.2, 0.04, 0, q[0], q[1], rx);
          q = P(0.19, -0.04); H.bit(M.worn, W * 2 - 0.08, 0.035, 0.2, 0, q[0], q[1], rx);
          for (const sx of [-1, 1]) { q = P(0.1, -0.03); H.bit(N.trim, 0.03, 0.18, 0.18, sx * (W - 0.04), q[0], q[1], rx); }
          // Spice caked in the bottom of each bucket.
          H.tint = 0.6; q = P(0.07, 0.02); H.bit(M.spice, W * 2 - 0.14, 0.1, 0.03, 0, q[0], q[1], rx);
          H.tint = null;
        }
        H.run = null;
        // Ladder frame, sprockets and the gathering auger at its foot.
        const dz = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dz, dy), uz = dz / l, uy = dy / l;
        both((s) => {
          const x = s * (W + 0.12);
          bar(H, N.trimPlate, x, A, B, 0.2, 0.06);
          bar(H, N.trim, x, [A[0] + uy * 0.0 - uy * 0.3 + uz * 0.3, A[1] + uz * 0.3 + uy * 0.3], [B[0] - uy * 0.3 - uz * 0.4, B[1] + uz * 0.3 - uy * 0.4], 0.06, 0.05, 0);
          for (let i = 1; i < 6; i++) { const t = i / 6, z = A[0] + dz * t, y = A[1] + dy * t; bar(H, N.trim, x, [z, y], [z - uy * 0.3, y + uz * 0.3], 0.05, 0.04, 0); }
          spin(H, B[0], B[1], r, () => wheel(H, N, N.trim, x + s * 0.14, B[1], B[0], 0.3, 0.1, 6, 14));
          // Trestle carrying the head shaft, and the stay to the chassis.
          k.rod(N.gun, 0.05, [s * 0.95, 1.3, -3.6], [s * 0.95, B[1], B[0]], 8);
          k.rod(N.gun, 0.04, [s * 0.95, 1.3, -3.0], [s * 0.95, B[1] - 0.1, B[0]], 8);
          k.box(N.trim, 0.12, 0.2, 0.22, s * 0.95, B[1], B[0]);
          bar(H, N.trim, s * 0.8, [A[0] + 0.25, A[1] + 0.2], [-3.75, 0.95], 0.12, 0.08);
        });
        H.axle(N.gun, 0.06, 2.0, 0, B[1], B[0], 8);
        // Back pan behind the return run and a hood over the head.
        bar(H, N.trimPlate, 0, [A[0] + uy * 0.5 + uz * 0.5, A[1] - uz * 0.5 + uy * 0.5], [B[0] + uy * 0.5 - uz * 0.5, B[1] - uz * 0.5 - uy * 0.5], 0.04, W * 2 + 0.2, 0);
        cowl(H, N.plate, N.trackIn, B[0], B[1], 0.52, 0.5, 2.9, -W - 0.1, W + 0.1, 0.04);
        both((s) => H.side(N.plate, [[B[0] - 0.5, B[1] + 0.12], [B[0] - 0.3, B[1] + 0.45], [B[0] + 0.1, B[1] + 0.53], [B[0] + 0.47, B[1] + 0.26], [B[0] + 0.2, B[1] - 0.1], [B[0] - 0.2, B[1] - 0.15]], 0.04, s * (W + 0.1), 0.01));
        drum(H, N, M, A[0], A[1], 0.44, 1.5, { rows: 6, cols: 8 });
        cowl(H, N.plate, N.trackIn, A[0], A[1], 0.56, -0.6, 0.75, -1.52, 1.52, 0.04);
        bar(H, N.link, 0, [A[0] + 0.05, 0.05], [A[0] + 0.5, 0.2], 0.05, 3.0, 0);
        both((s) => {
          H.side(N.plate, [[A[0] - 0.25, A[1] - 0.1], [A[0] - 0.25, A[1] + 0.2], [A[0] + 0.1, A[1] + 0.4], [A[0] + 0.42, A[1] + 0.4], [A[0] + 0.62, A[1] + 0.05], [A[0] + 0.5, A[1] - 0.32], [A[0] + 0.1, A[1] - 0.4]], 0.05, s * 1.55, 0.01);
          spin(H, A[0], A[1], 1, () => wheel(H, N, N.trim, s * 1.67, A[1], A[0], 0.22, 0.09, 5, 0));
        });
        // Chute from the head into the front bed.
        bar(k, N.trimPlate, 0, [-3.3, 2.55], [-2.75, 2.3], 0.04, 1.0, 0);
        // Lined beds with raised boards, gapped so the level shows between them.
        const beds = [{ x0: -1.6, x1: 1.6, z0: -3.78, z1: -1.2, y0: 1.34, y1: 2.08 }, { x0: -1.6, x1: 1.6, z0: 1.2, z1: 3.78, y0: 1.34, y1: 2.08 }];
        beds.forEach((b, i) => {
          hold(k, N, M, b, { wall: null, ribs: 0, rim: N.wood2, inner: M.lining });
          const zc = (b.z0 + b.z1) / 2, len = b.z1 - b.z0;
          both((s) => {
            k.box(N.wood, 0.05, 0.2, len, s * 1.67, 2.3, zc, 0, 0, 0, 0);
            for (const t of [-0.45, 0, 0.45]) k.box(N.steel, 0.08, 0.5, 0.07, s * 1.69, 2.2, zc + t * len, 0, 0, 0, 0);
          });
          const ze = i ? 3.85 : -3.85;
          if (i) k.box(N.wood, 3.3, 0.2, 0.05, 0, 2.3, ze, 0, 0, 0, 0);
          else both((s) => k.box(N.wood, 0.85, 0.2, 0.05, s * 1.22, 2.3, ze, 0, 0, 0, 0));
        });
        heap(L, M, beds[0], 2.2, [[0, -2.7, 0.62, 1], [0.7, -2.1, 0.45, 1], [-0.7, -2.3, 0.42, 1]], 2);
        heap(L, M, beds[1], 2.2, [[-0.5, 2.5, 0.6, 1], [0.6, 2.8, 0.45, 1]], 3);
        G.load = { base: 2.2, drop: 0.8 };
        // Transfer screw along the left of the engine house to the rear bed.
        duct(k, N, N.plain, 0.13, [[-1.35, 1.7, -1.5], [-1.4, 2.55, -1.2], [-1.4, 2.55, 1.6], [-1.0, 2.95, 2.2], [-0.6, 2.9, 2.4]], 0.25);
        mouth(k, N, 0.13, [-0.56, 2.88, 2.42], [1, -0.4, 0.4]);
        G.spouts = [[0, 2.3, -2.75, 0], [-0.5, 2.82, 2.45, 0.4]];
      },
    },
    uk: {
      drop: (kind, x, y, z) => (kind === 4 || kind === 5) && y > 2.15 && z > -1.9 && z < 2.8 && Math.abs(x) < 0.95,
      make(G) {
        const { k, H, L, N, M } = G, both = (f) => { f(-1); f(1); };
        const Z = -4.75, Y = 0.55, R = 0.52, W = 1.45;
        G.hinge = [-4.05, 1.7]; G.lift = 0.28; G.mouth = [Z, Y, R, W]; G.rate = -3.2;
        drum(H, N, M, Z, Y, R, W, { rows: 7, cols: 8 });
        cowl(H, N.plate, N.trackIn, Z, Y, 0.66, -0.6, 1.6, -W - 0.04, W + 0.04, 0.04);
        for (let i = -2; i <= 2; i++) cowl(H, N.strap, null, Z, Y, 0.685, -0.4, 1.6, i * 0.66 - 0.04, i * 0.66 + 0.04);
        H.axle(N.gun, 0.04, W * 2 + 0.12, 0, Y + Math.sin(1.6) * 0.66, Z + Math.cos(1.6) * 0.66, 8);
        bar(H, N.link, 0, [Z + 0.1, 0.06], [Z + 0.6, 0.2], 0.05, W * 2, 0);
        // Throat narrowing into the gap between the horns.
        H.hull(N.trimPlate, [[Z + 0.5, 0.3, 1.0, 1.25, 1.25], [-3.95, 0.6, 1.1, 0.8, 0.8], [-3.0, 0.75, 1.0, 0.7, 0.7]]);
        both((s) => {
          const cx = s * (W + 0.07), ax = s * 1.74;
          H.side(N.plate, [[Z - 0.32, Y - 0.12], [Z - 0.36, Y + 0.22], [Z - 0.15, Y + 0.66], [Z + 0.35, Y + 0.62], [Z + 0.7, Y + 0.25], [Z + 0.68, Y - 0.3], [Z + 0.3, Y - 0.44]], 0.06, cx, 0.012);
          // Girder arm hung from the front idler axle, carrying the drive chain.
          const a = [Z, Y], b = G.hinge, dz = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dz, dy), nz = -dy / l, ny = dz / l;
          const off = (p, o) => [p[0] + nz * o, p[1] + ny * o];
          H.side(N.plate, [off(a, 0.2), off(b, 0.16), [b[0] + (dz / l) * 0.18, b[1] + (dy / l) * 0.18], off(b, -0.16), off(a, -0.2), [a[0] - (dz / l) * 0.22, a[1] - (dy / l) * 0.22]], 0.06, ax, 0.012);
          for (const o of [-0.2, 0.2]) bar(H, N.link, ax + s * 0.07, off(a, o * 1.1), off(b, o * 0.85), 0.045, 0.05, 0);
          H.axle(N.gun, 0.07, 0.3, s * 1.62, Y, Z, 8);
          spin(H, Z, Y, 1, () => wheel(H, N, N.trim, ax + s * 0.12, Y, Z, 0.24, 0.08, 6, 12));
          spin(H, b[0], b[1], 0.8, () => wheel(H, N, N.trim, ax + s * 0.12, b[1], b[0], 0.19, 0.08, 5, 10));
          k.axle(N.trim, 0.22, 0.12, s * 1.65, b[1], b[0], 14);
        });
        // Hold sunk in the channel between the tracks, clear of the exhaust.
        const b = { x0: -0.86, x1: 0.56, z0: -1.85, z1: 2.75, y0: 2.2, y1: 2.85, flare: 0.06 };
        hold(k, N, M, b, { ribs: 0.9 });
        heap(L, M, b, 2.78, [[-0.15, -0.9, 0.6, 0.6], [-0.1, 0.6, 0.58, 0.6], [-0.2, 1.8, 0.52, 0.7]], 4);
        G.load = { base: 2.78, drop: 0.52 };
        // Riser out of the deck behind the cab, with a gooseneck over the hold.
        k.spun(N.plain, [[0.3, 0], [0.3, 0.12], [0.18, 0.2], [0.16, 0.3]], -0.15, 2.2, -1.95, k.low ? 8 : 14);
        duct(k, N, N.plain, 0.15, [[-0.15, 2.3, -1.95], [-0.15, 3.45, -1.95], [-0.15, 3.6, -1.5], [-0.15, 3.42, -1.05]], 0.25);
        mouth(k, N, 0.15, [-0.15, 3.4, -1.0], [0, -0.6, 1]);
        G.spouts = [[-0.15, 3.32, -0.92, 0]];
        // Second riser on the outside of the left flank, aft of the doors and clear of the exhaust.
        [-1].forEach((s) => {
          duct(k, N, N.plain, 0.12, [[s * 1.55, 1.2, 2.6], [s * 1.78, 1.2, 2.6], [s * 1.78, 2.9, 2.6], [s * 1.5, 3.25, 2.6], [s > 0 ? 0.45 : -0.7, 3.3, 2.5]], 0.25);
          mouth(k, N, 0.12, [s > 0 ? 0.42 : -0.67, 3.29, 2.5], [-s, -0.4, -0.3]);
          flange(k, N, 0.14, [s * 1.63, 1.2, 2.6], [s, 0, 0]);
        });
      },
    },
  };

  // ---------- building ----------
  const ATTR = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['surf', 4], ['rim', 4], ['run', 4], ['occ', 1]];
  function join(geo, add, drop) {
    const A = geo.attributes, P = A.position.array, S = A.surf.array, R = A.run && A.run.array, n = P.length / 9;
    const keep = []; let kept = 0, from = -1;
    for (let t = 0; t <= n; t++) {
      let ok = t < n;
      if (ok) {
        const i = t * 3, q = i * 3;
        if (!(R && R[i * 4 + 3]) && drop(Math.round(S[i * 4]), (P[q] + P[q + 3] + P[q + 6]) / 3, (P[q + 1] + P[q + 4] + P[q + 7]) / 3, (P[q + 2] + P[q + 5] + P[q + 8]) / 3)) ok = false;
      }
      if (ok && from < 0) from = t;
      if (!ok && from >= 0) { keep.push(from * 3, t * 3); kept += (t - from) * 3; from = -1; }
    }
    const g = new THREE.BufferGeometry(), m = add.attributes.position.count;
    for (const [name, k] of ATTR) {
      if (!A[name]) continue;
      const a = new Float32Array((kept + m) * k), src = A[name].array;
      let o = 0;
      for (let r = 0; r < keep.length; r += 2) { a.set(src.subarray(keep[r] * k, keep[r + 1] * k), o); o += (keep[r + 1] - keep[r]) * k; }
      if (add.attributes[name]) a.set(add.attributes[name].array, o);
      g.setAttribute(name, new THREE.BufferAttribute(a, k));
    }
    g.computeBoundingSphere();
    return g;
  }

  function finishes(N) {
    const p = D.FPArmor.paint;
    const spice = p('cloth', '#a85a30', { camo: 2, wear: 0 });
    return {
      spice,
      worn: p('paint', '#7a6a55', { wear: 0.5 }),
      lining: p('paint', '#4a3426', { wear: 0.6 }),
    };
  }

  /** How the heap is placed for a fill of 0..1: [scale in y, offset in y]. */
  function loadPose(Ld, f) {
    // The first of the load shows early; the rest piles up above the rim.
    const e = Math.pow(f, 0.6), sy = mix(0.35, 1, e), lift = -Ld.drop * (1 - e);
    return [sy, Ld.base * (1 - sy) + lift];
  }

  // ---------- moving the gear inside the hull's own draw ----------
  // The head and the heap are merged into the hull, so they cost no draw calls and take
  // the hull's damage, weathering and level of detail. Their `run` codes: 3 fixed part of
  // the head, 4 turning part (z, y, r), 5 riding the elevator (z, y, s), 6 heap.
  // runGear: travel, turn about the hinge, scale and offset of the heap's height.
  // runHinge: hinge z, y, length and row of the elevator's loop.
  const RUN_PARS = `
    uniform vec4 runGear; uniform vec4 runHinge;
    vec4 gearAt(float s) {
      float f = fract(s / runHinge.z) * 256.0;
      int i = int(f), r = int(runHinge.w + 0.5);
      vec4 q = mix(texelFetch(runPath, ivec2(i % 256, r), 0), texelFetch(runPath, ivec2((i + 1) % 256, r), 0), fract(f));
      q.zw = normalize(q.zw);
      return q;
    }`;
  const RUN_BODY = `
    if (run.w > 5.5) {
      runC = vec2(1.0, 0.0);
      runTo = vec2(run.x, run.y * runGear.z + runGear.w);
      objectNormal = normalize(vec3(objectNormal.x, objectNormal.y / max(runGear.z, 0.2), objectNormal.z));
    } else if (run.w > 2.5) {
      runTo = run.xy; runC = vec2(1.0, 0.0);
      if (run.w > 4.5) {
        vec4 a = gearAt(run.z), b = gearAt(run.z + runGear.x);
        runC = vec2(dot(a.zw, b.zw), a.z * b.w - a.w * b.z);
        runTo = b.xy;
      } else if (run.w > 3.5) {
        float t = runGear.x / run.z;
        runC = vec2(cos(t), sin(t));
      }
      // Turning the front up about the hinge runs clockwise in (z, y).
      vec2 hc = vec2(cos(runGear.y), -sin(runGear.y));
      runTo = runHinge.xy + runTurn(runTo - runHinge.xy, hc);
      runC = runTurn(runC, hc);
    }`;
  function gearUniforms(U, m) {
    U.runGear = m.userData.runGear = { value: new THREE.Vector4(0, 0, 1, 0) };
    U.runHinge = m.userData.runHinge = { value: new THREE.Vector4(0, 0, 1, 0) };
  }

  /** Copy of a geometry with its run codes moved into the gear's range. */
  function coded(g, heap) {
    const n = g.attributes.position.count, P = g.attributes.position.array, R = g.attributes.run ? g.attributes.run.array : new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const j = i * 4, w = R[j + 3];
      if (heap || !w) { R[j] = P[i * 3 + 2]; R[j + 1] = P[i * 3 + 1]; R[j + 2] = 0; R[j + 3] = heap ? 6 : 3; }
      else R[j + 3] = w === 1 ? 5 : 4;
    }
    g.setAttribute('run', new THREE.BufferAttribute(R, 4));
    return g;
  }
  const none = () => false;
  function withRun(g) {
    if (g.attributes.run) return g;
    const c = new THREE.BufferGeometry();
    for (const k in g.attributes) c.setAttribute(k, g.attributes[k]);
    c.setAttribute('run', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4));
    return c;
  }

  const plans = new WeakMap(), planning = new WeakMap(), made = [];
  /** Work on the plan for about `ms`. True once it is ready. */
  function planAhead(id, hullHi, hullLo, ms) {
    if (plans.has(hullHi)) return true;
    let job = planning.get(hullHi);
    if (!job) planning.set(hullHi, (job = { it: planOf(id, hullHi, hullLo), ms: 0, slices: 0, worst: 0 }));
    const t0 = performance.now();
    let r;
    do r = job.it.next(); while (!r.done && performance.now() - t0 < ms);
    const spent = performance.now() - t0;
    job.ms += spent; job.slices++; job.worst = Math.max(job.worst, spent);
    if (!r.done) return false;
    r.value.ms = job.ms; r.value.slices = job.slices; r.value.worst = job.worst;
    planning.delete(hullHi);
    plans.set(hullHi, r.value);
    made.push(r.value);
    return true;
  }
  function planFor(id, hullHi, hullLo) {
    if (D.FPNewModels && D.FPNewModels.fitted) D.FPNewModels.fitted(hullHi);
    planAhead(id, hullHi, hullLo, Infinity);
    return plans.get(hullHi);
  }
  function* planOf(id, hullHi, hullLo) {
    const A = D.FPArmor, N = D.FPWW1.livery(id), M = finishes(N), plan = PLANS[id];
    const make = (low) => {
      const G = { N, M, k: A.kit(N.ground, 0, low), H: A.kit(N.ground, 0, low), L: A.kit(N.ground, 0, low), spouts: [] };
      plan.make(G);
      return G;
    };
    const G = make(false);
    yield;
    const fixed = yield* G.k.building('fixed'), head = yield* G.H.building('gatherHead'), load = yield* G.L.building('gatherLoad');
    yield;
    // Occlusion among the parts and the hull they sit on.
    const root = new THREE.Group();
    const shell = new THREE.Mesh(hullLo.clone(), N.ground);
    root.add(shell, fixed, head);
    yield* A.baking(root);
    yield;
    for (const g of [fixed.geometry, head.geometry]) { const o = g.attributes.occ.array; for (let i = 0; i < o.length; i++) o[i] = Math.max(0.35, o[i]); }
    load.geometry.attributes.occ.array.fill(0.95);
    // The heap rests low in the hold, where the passes that ignore the run codes expect it.
    const rest = loadPose(G.load, 0);
    const settle = (g) => {
      const P = g.attributes.position.array, Nn = g.attributes.normal.array;
      for (let i = 0; i < P.length; i += 3) {
        P[i + 1] = P[i + 1] * rest[0] + rest[1];
        const y = Nn[i + 1] / rest[0], l = Math.hypot(Nn[i], y, Nn[i + 2]) || 1;
        Nn[i] /= l; Nn[i + 1] = y / l; Nn[i + 2] /= l;
      }
      return coded(g, true);
    };
    const lo = make(true);
    yield;
    const loHead = (yield* lo.H.building('gatherHead')).geometry, loLoad = (yield* lo.L.building('gatherLoad')).geometry;
    yield;
    const dead = join(join(withRun(hullHi), fixed.geometry, plan.drop), coded(head.geometry), none);
    yield;
    const loFixed = (yield* lo.k.building('fixed')).geometry;
    const deadLo = join(join(withRun(hullLo), loFixed, plan.drop), coded(loHead), none);
    yield;
    const hi = join(dead, settle(load.geometry), none);
    yield;
    const B = {
      id, N, src: hullHi, srcLo: hullLo, dead, deadLo, rest,
      hi, lo: join(deadLo, settle(loLoad), none),
      hinge: G.hinge, lift: G.lift, mouth: G.mouth, rate: G.rate,
      loop: G.loop || A.loop([[0, 0], [1, 0], [1, 1], [0, 1]]), Ld: G.load, spouts: G.spouts, vent: G.vent || null,
      tris: (fixed.geometry.attributes.position.count + head.geometry.attributes.position.count + load.geometry.attributes.position.count) / 3,
    };
    B.hi.boundingSphere.radius += 1; B.lo.boundingSphere.radius += 1;
    shell.geometry.dispose();
    return B;
  }

  // ---------- how the machinery behaves ----------
  const digging = (u) => { const h = u.harvest; return !!h && !u.pilot && u.hp > 0 && (h.state === 'harvest' || h.state === 'harvesting'); };
  const fullness = (u) => clamp01((u.cargo || 0) / (u.cargoMax || 700));

  function state(u) {
    const on = digging(u) ? 1 : 0;
    return { down: on, spin: on, feed: on, idle: on ? 0 : 99, go: hash(u.id || 1) * 5, fill: fullness(u), t: hash((u.id || 1) + 3) * 20 };
  }

  /**
   * Advance one machine. `down` lowers the head, `spin` turns it, `feed` is the spice
   * going in. After a stop the head stays down and idles for a while, longer while the
   * next patch of spice lies close by, so short moves between tiles do not jerk it.
   */
  function step(S, u, dt, gap) {
    const h = u.harvest || {}, dig = digging(u);
    S.t += dt;
    S.idle = dig ? 0 : S.idle + dt;
    const seeking = h.state === 'moveToSpice';
    const keep = dig || (S.idle < T.hold && (seeking || h.state === 'idle' || S.idle < 0.6)) || (seeking && S.idle < T.hold * 2.5 && gap < T.near * 10);
    const want = keep ? 1 : 0;
    S.down = toward(S.down, want, dt / (want ? T.lower : T.raise));
    const turn = dig ? (S.down > 0.5 ? 1 : 0.3) : keep ? T.idle : 0;
    S.spin = toward(S.spin, turn, dt / (turn > S.spin ? T.spinUp : T.spinDown));
    const feed = dig && S.down > 0.85 ? 1 : 0;
    S.feed = toward(S.feed, feed, dt / (feed ? 1.2 : 1.0));
    const f = fullness(u);
    S.fill = S.held != null ? S.held : toward(S.fill, f, dt * (f > S.fill ? T.fill : T.drain));
    return S;
  }

  // ---------- fitting a harvester ----------
  const rigs = new Set(), byObj = new WeakMap();
  const stats = { rigs: 0, ms: 0 };

  /** The hull's own running material, which carries the gear's motion. */
  function drive(R) {
    if (!R.obj.running) D.FPWW1.run(R.obj, 0.001, 0, 1);
    const m = R.hi.material;
    if (!m.userData.runGear) return false;
    if (m !== R.mat) {
      const B = R.B;
      R.mat = m;
      m.userData.runHinge.value.set(B.hinge[0], B.hinge[1], B.loop.total, B.loop.row);
      R.lo.material = m;
    }
    return true;
  }

  function pose(R) {
    const B = R.B, S = R.S, e = smooth(0, 1, S.down);
    // The head nods gently as it bites.
    const a = B.lift * (1 - e) + (0.006 * Math.sin(S.t * 2.3) + 0.003 * Math.sin(S.t * 5.1)) * S.feed + 0.006 * S.feed;
    let [sy, oy] = loadPose(B.Ld, S.fill);
    oy -= 0.3 * (1 - smooth(0, 0.03, S.fill)); // an empty hold shows its floor
    const k = sy / B.rest[0];
    R.mat.userData.runGear.value.set(S.go * B.rate, a, k, oy - k * B.rest[1]);
  }

  const fits = (obj) => {
    const ud = obj.userData || {}, lod = obj.children && obj.children[0];
    if (!PLANS[ud.nation] || !lod || !lod.isLOD || lod.levels.length < 2 || /:p$/.test(ud.key || '')) return false;
    const a = lod.levels[0].object.geometry.attributes;
    return !!(a.surf && a.rim && a.run && D.FPWW1.livery);
  };
  /** Make the gear of this model of harvester ahead of need, about `ms` at a time. True once ready. */
  function prepare(three, obj, ms) {
    THREE = three;
    if (api.off || !D.FPArmor || !D.FPWW1 || !fits(obj) || byObj.has(obj)) return true;
    const l = obj.children[0].levels;
    return planAhead(obj.userData.nation, l[0].object.geometry, l[1].object.geometry, ms);
  }
  function fit(v) {
    const obj = v.obj, ud = obj.userData || {}, lod = obj.children && obj.children[0];
    if (v.driven || !fits(obj)) return null;
    const hi = lod.levels[0].object, lo = lod.levels[1].object;
    const B = planFor(ud.nation, hi.geometry, lo.geometry);
    const R = { v, obj, B, hi, lo, S: state(v.u), mat: null, dead: false, d: 0 };
    if (!drive(R)) return null;
    hi.geometry = B.hi; lo.geometry = B.lo;
    R.gone = () => rigs.delete(R);
    obj.addEventListener('removed', R.gone);
    pose(R);
    v.gather = R;
    rigs.add(R); byObj.set(obj, R);
    hook();
    return R;
  }
  /** Take the gear off again. */
  function strip(R) {
    R.obj.removeEventListener('removed', R.gone);
    if (R.hi.geometry === R.B.hi) R.hi.geometry = R.B.src;
    if (R.lo.geometry === R.B.lo) R.lo.geometry = R.B.srcLo;
    if (R.lo.material === R.mat) { const W = R.obj.wounds; R.lo.material = W && W.hosts && W.hosts[0] ? W.hosts[0].mat : R.B.N.ground; }
    rigs.delete(R); byObj.delete(R.obj);
    R.v.gather = undefined;
  }
  /** The head drops and burns with the hull; the load is lost. */
  function wreck(R) {
    if (R.dead) return;
    R.dead = true;
    R.S.down = 1; R.S.feed = 0; R.S.spin = 0;
    if (R.hi.geometry === R.B.hi) R.hi.geometry = R.B.dead;
    if (R.lo.geometry === R.B.lo) R.lo.geometry = R.B.deadLo;
    R.obj.removeEventListener('removed', R.gone);
    rigs.delete(R);
  }
  let hooked = false;
  function hook() {
    if (hooked) return;
    hooked = true;
    const was = D.FPWW1.wreck;
    D.FPWW1.wreck = function (obj) { const R = byObj.get(obj); if (R) wreck(R); return was.apply(this, arguments); };
  }

  /** Once a frame, after the units have been placed. `on` is false outside the tank view. */
  function sync(three, game, views, dt, eye, on) {
    THREE = three;
    if (!on || api.off) { if (rigs.size) for (const R of [...rigs]) strip(R); stats.rigs = 0; return; }
    if (!D.FPArmor || !D.FPWW1) return;
    const t0 = performance.now();
    for (const R of rigs) if (views.get(R.v.u.id) !== R.v) { R.dead = true; rigs.delete(R); } // swallowed with its hull
    const units = game.units || [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.harvest || u.type !== 'harvester') continue;
      const v = views.get(u.id);
      if (!v || v.driven || v.gather === null) continue;
      if (!v.obj.visible && !v.gather) continue;
      const R = v.gather || fit(v);
      if (!R) { v.gather = null; continue; }
      if (R.dead) continue;
      const h = u.harvest, o = v.obj.position;
      R.d = Math.hypot(o.x - eye.x, o.z - eye.z);
      if (dt > 0) {
        const gap = h.tileX != null && u.x != null ? Math.hypot(h.tileX + 0.5 - u.x, h.tileY + 0.5 - u.y) * 10 : 1e9;
        step(R.S, u, dt, gap);
        R.S.go += dt * smooth(0, 1, R.S.spin) * (0.92 + 0.08 * Math.sin(R.S.t * 1.3));
        if (R.S.go > 4000) R.S.go -= 4000;
      }
      if (v.obj.visible && drive(R)) pose(R);
    }
    stats.rigs = rigs.size;
    stats.ms = performance.now() - t0;
  }

  // ---------- streams of spice, drawn among the cards of spicedust.js ----------
  // iD.x = -11. iA axis and half length; iB half width, -, flow, grit; iC cell, seed, looseness;
  // iD.y 0 dust, 1 grain, 2 a spray of grains; iD.z sunlight; iE ground, pull toward the eye.
  const VERT = `
      if (iD.x < -10.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vec3 ax = iA.xyz - vd * dot(iA.xyz, vd);
        float al = length(ax);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        ax = al > 0.05 ? ax / al : camR;
        vec3 sd = normalize(cross(vd, ax));
        // Grains never shrink below a pixel or so; they thin out instead.
        float Wd = iB.x, thin = 1.0;
        if (iD.y > 0.5 && iD.y < 1.5) { float least = dist * 0.0013; if (Wd < least) { thin = max(0.25, Wd / least); Wd = least; } }
        float L = max(iA.w * max(al, 0.35), Wd);
        vec2 q = position.xy * 2.0;
        vec3 p = iPos + ax * q.x * L + sd * q.y * Wd;
        float h = p.y - iE.x;
        vec3 ray = normalize(cameraPosition - p);
        vec4 mv = viewMatrix * vec4(p + ray * min(iE.y, dist * 0.5), 1.0);
        vQ = q; vR = q * 0.45; vS = iB.zw; vC = iC; vD = iD; vE = iE; vCol = vec4(iCol.rgb, iCol.a * thin); vUv = q * vec2(L, Wd);
        vSun = vec3(dot(sunDir, ax), dot(sunDir, sd), dot(sunDir, vd));
        vT = vec4(h, 0.0, 0.0, 0.0); vUp = 0.0; vH = h;
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        float d = max(0.1, -mv.z);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;
  const FRAG = `
      if (vD.x < -10.5) {
        float r2 = dot(vQ, vQ);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        vec2 gfw = fwidth(vUv / vec2(0.24, 0.16));
        if (r2 > 1.0) discard;
        float mode = vD.y, a; vec3 col;
        float foot = smoothstep(-0.05, 0.3, vT.x);
        if (mode < 0.5) {
          float cell = floor(vC.x + 0.5);
          vec3 n = trailAt(vR, cell, gx, gy);
          vec2 mq = vec2(vQ.x * 0.14 - vS.x, vQ.y * 0.3) + vec2(0.03 * sin(cell * 7.0), 0.04 * cos(cell * 3.0));
          vec3 m = trailAt(mq, mod(cell + 5.0, 16.0), gx + vec2(0.0008, 0.0), gy + vec2(0.0, 0.0008));
          float body0 = mix(n.r, n.b, vC.z);
          float swell = clamp((m.g - 0.5) * 3.5 + (m.b - 0.7) * 2.0, -1.0, 1.0);
          float body = max(0.0, body0 * (1.0 + swell * 1.3) + swell * 0.12 * smoothstep(0.0, 0.3, body0));
          float den = body * (0.5 + body);
          float rim = 1.0 - smoothstep(0.15, 1.0, r2);
          a = min(0.95, (1.0 - exp(-den * vCol.a * rim)) * foot);
          float g = 0.0;
          if (vS.y > 0.0) g = min(0.85, spiceGrit(vUv - vec2(vS.x * 14.0, 0.0), gfw, 0.6 * clamp(body * 1.2 + swell * 0.5, 0.0, 1.0), cell * 3.7) * vS.y * rim * foot * min(1.0, vCol.a * 2.0));
          float rel = (n.g - 0.5) * 2.5 + swell * 0.35;
          vec3 N = normalize(vec3(vQ.x * 0.2, vQ.y * 0.25, 1.0));
          float lit = clamp(0.5 + dot(N, vSun) * 0.5 + rel * 0.5, 0.0, 1.15);
          vec3 light = ambCol * max(0.5, 0.9 + rel * 0.36) + (sunCol * lit * 0.8 + sunCol * vAhead * (1.0 - min(den, 1.0) * 0.6) * 0.25) * vD.z;
          col = vCol.rgb * light;
          float tot = a + g * (1.0 - a);
          vec3 grain = vCol.rgb * vec3(0.7, 0.52, 0.44) * (ambCol * 0.85 + sunCol * 0.5 * vD.z);
          col = mix(col, grain, min(1.0, g * (1.0 - a * 0.3) / max(tot, 0.001)));
          a = tot;
        } else if (mode < 1.5) {
          a = (1.0 - smoothstep(0.3, 1.0, r2)) * (0.55 + 0.45 * (vQ.x * 0.5 + 0.5)) * vCol.a * smoothstep(-0.05, 0.1, vT.x);
          col = vCol.rgb * (ambCol * 0.9 + sunCol * (0.6 + vAhead * 0.3) * vD.z);
        } else {
          // A handful of grains in flight together.
          vec2 mm = vUv * 1.25;
          float rim = 1.0 - smoothstep(0.2, 1.0, r2);
          float g1 = spiceGrit(mm, gfw * 1.25, 0.9 * rim, vC.y);
          float g2 = spiceGrit(mm * 0.8 + 3.1, gfw, 0.6 * rim, vC.y + 11.0);
          a = min(0.95, (g1 + g2) * 1.8 + rim * rim * 0.12) * vCol.a * smoothstep(-0.05, 0.15, vT.x);
          col = vCol.rgb * (ambCol * 0.9 + sunCol * (0.6 + vAhead * 0.3) * vD.z) * mix(0.7, 1.35, clamp(g2 * 1.5, 0.0, 1.0));
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(mix(col, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.W; A.iB[j + 1] = 0; A.iB[j + 2] = p.flow; A.iB[j + 3] = p.grit;
    A.iC[j] = p.cell; A.iC[j + 1] = p.seed; A.iC[j + 2] = p.loose; A.iC[j + 3] = 0;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -11; A.iD[j + 1] = p.mode; A.iD[j + 2] = p.sun; A.iD[j + 3] = 0;
    A.iE[j] = p.ground; A.iE[j + 1] = p.pull; A.iE[j + 2] = 0; A.iE[j + 3] = 0;
  }

  const pool = [], DEEP = [0, 0, 0];
  let used = 0;
  const N_DRAW = 28, N_SPRAY = 20, N_GRAIN = 24, N_TOSS = 10, N_POUR = 6, N_VENT = 6;
  const SEEDS = [];
  for (let i = 0; i < 200; i++) SEEDS.push([0, 1, 2, 3, 4, 5].map((k) => hash(i * 7.13 + k * 1.91 + 0.5)));
  const LANES = 7;

  // Frame of the machine being drawn.
  let E, X, OUT, K, deep, pale, fade, P0 = [0, 0, 0], P1 = [0, 0, 0];
  const world = (o, x, y, z) => { o[0] = E[0] * x + E[4] * y + E[8] * z + E[12]; o[1] = E[1] * x + E[5] * y + E[9] * z + E[13]; o[2] = E[2] * x + E[6] * y + E[10] * z + E[14]; return o; };

  function emit(mode, L, W, a, tone, gain, ground, pull, cell, seed, flow, grit, loose) {
    a *= fade;
    if (a < 0.01 || used >= MOST) return;
    const c = X.cam, d = Math.hypot(P0[0] - c.x, P0[1] - c.y, P0[2] - c.z) || 1;
    a *= smooth(1.5, 5, d);
    if (a < 0.01) return;
    const p = pool[used] || (pool[used] = { spice: true, fuel: true, gather: true, key: 0, x: 0, y: 0, z: 0, ax: 1, ay: 0, az: 0, L: 1, W: 1, flow: 0, grit: 0, cell: 0, seed: 0, loose: 0, r: 0, g: 0, b: 0, a: 0, mode: 0, sun: 1, ground: 0, pull: 0 });
    used++;
    let ax = P1[0] - P0[0], ay = P1[1] - P0[1], az = P1[2] - P0[2];
    const l = Math.hypot(ax, ay, az) || 1;
    p.x = P0[0]; p.y = P0[1]; p.z = P0[2]; p.ax = ax / l; p.ay = ay / l; p.az = az / l;
    p.mode = mode; p.L = L; p.W = W; p.a = a;
    p.r = mix(deep[0], pale[0], tone) * gain; p.g = mix(deep[1], pale[1], tone) * gain; p.b = mix(deep[2], pale[2], tone) * gain;
    p.ground = ground; p.pull = pull; p.cell = cell; p.seed = seed; p.flow = flow; p.grit = grit; p.loose = loose;
    p.sun = X.shade(X.M, p.x, p.z, p.y - X.M.g);
    const dd = Math.max(0.1, d - pull); p.key = dd * dd;
    OUT.push(p);
  }

  /** X: { M, cam, out, deep, pale, fade, dist, shade, gAt, wind, live } from spicedust.js. */
  function draw(R, x) {
    const S = R.S, B = R.B;
    K = smooth(0, 1, S.feed);
    fade = x.fade * (1 - smooth(FAR * 0.7, FAR, x.dist));
    if (K < 0.01 || fade < 0.01 || !R.obj.visible) return;
    X = x; OUT = x.out; deep = DEEP; pale = x.pale;
    // Coarse spice in flight is deeper in colour than the fine dust around it.
    DEEP[0] = x.deep[0] * 0.95; DEEP[1] = x.deep[1] * 0.78; DEEP[2] = x.deep[2] * 0.72;
    R.obj.updateMatrixWorld();
    E = R.obj.matrixWorld.elements;
    const M = x.M, [Z, Y, Rad, W] = B.mouth, t0 = S.t + (R.v.u.id || 0) * 0.37;
    const share = Math.min(1, 1.5 / Math.max(1, x.live));
    const fine = 1 - smooth(28, 45, x.dist);
    const surge = 0.85 + 0.15 * Math.sin(t0 * 1.7) + 0.08 * Math.sin(t0 * 3.9);
    const curl = (R.v.u.id & 1) ? 0.3 : -0.3;
    const path = (o, e, ang, R0, s, lift, end) => {
      const r = mix(R0, end, e), a = Math.max(-1.6, Math.min(1.6, ang * (1 - 0.45 * e) + curl * (1 - e)));
      world(o, (s[3] - 0.5) * W * 1.8 * e + Math.sin(a) * (r + 0.8 * (1 - e)), 0, Z - Math.cos(a) * r);
      const g = x.gAt(M, o[0], o[2]);
      o[1] = mix(g, o[1], e * e) + lift;
      return g;
    };
    const count = (n, k) => Math.ceil(n * k);
    // Each card past the share fades rather than pops.
    const part = (i, n, k) => clamp01(n * k - i);

    let n = count(N_DRAW, share);
    for (let i = 0; i < n; i++) {
      const s = SEEDS[i], lane = i % LANES, life = 1.7 + 0.08 * lane;
      const u = t0 / life + Math.floor(i / LANES) / 4 + lane * 0.37 + s[1] * 0.05, t = u - Math.floor(u), e = t * 0.35 + t * t * 0.65;
      const ang = ((lane + 0.5) / LANES - 0.5 + (s[2] - 0.5) * 0.06) * 2.6, R0 = T.reach * (0.75 + 0.3 * SEEDS[lane][4]);
      const lift = 0.14 + 0.14 * s[5];
      const g = path(P0, e, ang, R0, s, lift + 0.25 * e * e, 1.0);
      path(P1, e + 0.03, ang, R0, s, lift + 0.3 * (e + 0.03) * (e + 0.03), 1.0);
      const env = smooth(0, 0.3, t) * (1 - smooth(0.65, 0.95, t));
      emit(0, mix(1.3, 1.4, e) * (0.85 + 0.4 * s[3]), mix(0.46, 0.3, e) * (0.8 + 0.5 * s[5]), 1.1 * T.draw * env * surge * K * (0.6 + 0.7 * s[2]) * part(i, N_DRAW, share),
        (lane % 3 === 1 ? 0.5 : 0.05) + 0.25 * s[5], (lane % 3 === 1 ? 1.08 : 0.72) + 0.15 * (s[3] - 0.5), g, 0.2, i % 16, i, (t - 0.5) * 0.3, 1.3 * T.grit * fine, 0.4 + 0.35 * s[2]);
    }
    const kf = share * fine;
    n = count(N_SPRAY, kf);
    for (let i = 0; i < n; i++) {
      const s = SEEDS[40 + i], lane = i % LANES, life = 1.1 + 0.6 * s[0];
      const u = t0 / life + s[1], t = u - Math.floor(u), e = t * 0.3 + t * t * 0.7;
      const ang = ((lane + 0.5) / LANES - 0.5 + (s[2] - 0.5) * 0.1) * 2.6, R0 = T.reach * (0.6 + 0.5 * s[4]);
      const hop = 0.1 + 0.15 * s[5];
      const g = path(P0, e, ang, R0, s, hop + e * e * (0.2 + 0.4 * s[5]), Rad);
      path(P1, e + 0.03, ang, R0, s, hop + (e + 0.03) * (e + 0.03) * (0.2 + 0.4 * s[5]), Rad);
      const env = smooth(0, 0.25, t) * (1 - smooth(0.75, 0.95, t));
      emit(2, mix(0.7, 1.0, e), mix(0.45, 0.3, e), 0.95 * T.grain * env * K * part(i, N_SPRAY, kf), s[2] * 0.4, s[3] < 0.7 ? 0.45 : 1.25, g, 0.15, 0, i * 3.1, 0, 0, 0);
    }
    n = count(N_GRAIN, kf);
    for (let i = 0; i < n; i++) {
      const s = SEEDS[80 + i], life = 0.9 + 0.6 * s[0];
      const u = t0 / life + s[1], t = u - Math.floor(u), e = t * 0.3 + t * t * 0.7;
      const ang = (s[2] - 0.5) * 2.7, R0 = T.reach * (0.5 + 0.6 * s[4]);
      const hop = 0.08 + s[5] * 0.2 + 0.1 * Math.abs(Math.sin(e * 10 + s[0] * 20)) * (1 - e);
      const g = path(P0, e, ang, R0, s, hop + e * e * (0.2 + 0.45 * s[5]), Rad * 0.8);
      path(P1, e + 0.03, ang, R0, s, hop + (e + 0.03) * (e + 0.03) * (0.2 + 0.45 * s[5]), Rad * 0.8);
      const sz = 0.018 + 0.016 * s[5] * s[5];
      emit(1, sz * (2 + 2.5 * e), sz, 0.95 * T.grain * smooth(0, 0.25, t) * (1 - smooth(0.9, 1, t)) * K * part(i, N_GRAIN, kf), s[2] * 0.7, s[3] < 0.55 ? 0.45 : 1.3, g, 0.1, 0, 0, 0, 0, 0);
    }
    // Spice carried up the face of the drum and in under the hood.
    n = count(N_TOSS, kf);
    for (let i = 0; i < n; i++) {
      const s = SEEDS[130 + i], life = 0.6 + 0.3 * s[0];
      const u = t0 / life + s[1], t = u - Math.floor(u);
      const lx = (s[2] - 0.5) * W * 2, sweep = 1.7 + 0.6 * s[4];
      const at = (o, t) => { const a = 3.6 - t * sweep, r = Rad + 0.08 + 0.3 * s[3] * Math.sin(t * 3.1); return world(o, lx + (s[5] - 0.5) * t * 0.4, Y + Math.sin(a) * r + 0.1, Z + Math.cos(a) * r); };
      at(P0, t); at(P1, t + 0.05);
      const env = Math.sin(Math.PI * t) * K * T.toss * part(i, N_TOSS, kf);
      if (i % 8 === 0) emit(0, 0.4, 0.28, 0.4 * env, 0.3, 0.9, M.g - 0.2, 0.3, i % 16, i, (t - 0.5) * 0.2, 1.2, 0.3);
      else emit(2, 0.3, 0.2, env, s[4] * 0.5, s[3] < 0.6 ? 0.55 : 1.15, M.g - 0.5, 0.2, 0, i * 2.3, 0, 0, 0);
    }
    // Spice falling from the spouts onto the heap.
    const [sy, oy] = loadPose(B.Ld, S.fill), top = (B.Ld.base + 0.45) * sy + oy;
    const per = Math.max(4, Math.round((N_POUR * 1.4) / B.spouts.length));
    for (let j = 0; j < B.spouts.length; j++) {
      const sp = B.spouts[j], fall = Math.max(0.25, sp[1] - top);
      for (let i = 0; i < per; i++) {
        const s = SEEDS[160 + ((i + j * 7) % 30)], u = t0 / (0.45 + 0.2 * s[0]) + i / per, t = u - Math.floor(u);
        const at = (o, t) => world(o, sp[0] + sp[3] * t * 0.6 + (s[2] - 0.5) * 0.2 * (0.5 + t), sp[1] - fall * t * t, sp[2] + (sp[3] ? 0 : 0.3 * t) + (s[3] - 0.5) * 0.2 * (0.5 + t));
        at(P0, t); at(P1, t + 0.08);
        const env = smooth(0, 0.15, t) * (1 - smooth(0.8, 1, t)) * K * T.pour;
        if (i % 2) emit(2, 0.28, 0.16, env * fine, 0.2, 0.75, M.g, 0.1, 0, i * 1.7, 0, 0, 0);
        else emit(0, 0.3, 0.17 + 0.1 * t, 1.3 * env, 0.1, 0.75, M.g, 0.1, i % 16, i, (t - 0.5) * 0.2, 1.2 * fine, 0.2);
      }
    }
    // A little dust lifting off the hold.
    const V = B.vent || [B.spouts[0][0], B.Ld.base + 0.5, B.spouts[0][2]];
    const w = x.wind;
    for (let i = 0; i < N_VENT; i++) {
      const s = SEEDS[190 + i], life = 2.4, u = t0 / life + i / N_VENT, t = u - Math.floor(u), age = t * life;
      world(P0, V[0], V[1], V[2]);
      const up = 0.3 * (1 - Math.exp(-age * 1.3)) + age * 0.1, blow = age * 0.5;
      P0[0] += w.x * blow + (s[2] - 0.5) * t; P0[1] += up; P0[2] += w.z * blow + (s[3] - 0.5) * t;
      P1[0] = P0[0] + w.x * 0.5 + 0.01; P1[1] = P0[1] + 1.5 * Math.exp(-age * 1.3) + 0.3; P1[2] = P0[2] + w.z * 0.5;
      const sz = mix(0.3, 0.9, Math.sqrt(t));
      emit(0, sz * 1.3, sz, 0.4 * T.vent * K * smooth(0, 0.1, t) * (1 - smooth(0.3, 1, t)), 0.4 + 0.6 * t, 1, M.g, 0, i * 2, i, (t - 0.5) * 0.25, 0, 0.3 + 0.6 * t);
    }
  }

  /** How much of the plain dust of spicedust.js is kept around a fitted machine. */
  function calm(v) {
    const R = v && v.gather;
    return R && !R.dead ? R : null;
  }

  if (D.FPSpiceDust && !D.FPSpiceDust.gather) {
    const S = D.FPSpiceDust, was = S.put;
    S.VERT = VERT + S.VERT; S.FRAG = FRAG + S.FRAG;
    S.put = (p, m, A) => (p.gather ? put(p, m, A) : was(p, m, A));
    S.gather = { calm, draw, begin: () => { used = 0; }, T };
  }

  const api = (D.FPGather = {
    T, PLANS, MOST, FAR, VERT, FRAG, RUN_PARS, RUN_BODY, gearUniforms, off: false, finish, state, step, loadPose, pose, sync, prepare, fit, strip, wreck, draw, put, calm,
    begin: () => { used = 0; },
    planned: (hullHi) => plans.get(hullHi) || null, // js/fp/newmodels.js
    init: (three) => { THREE = three; },
    stats: () => ({ rigs: stats.rigs, cards: used, ms: stats.ms, plans: made.map((B) => ({ id: B.id, tris: B.tris, ms: Math.round(B.ms), slices: B.slices, worst: Math.round(B.worst * 10) / 10 })) }),
  });
  api.kit = { coded, finishes, drum, spin }; // js/fp/airgather.js
})(typeof window !== 'undefined' ? window : globalThis);
