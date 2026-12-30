/* global Dune2 */
/**
 * Destroyed buildings as the command camera sees them: the structure gives way
 * section by section in a cloud of dust and leaves a low, broad field of rubble.
 * Built from the same makings as the tank view's ruins (ruins.js), with larger
 * pieces that read from far above and little height, so units crossing it stay
 * in plain view. Presentation only: nothing here blocks movement or selection.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const T = 10;
  const KEEP = 8;      // ruins lying about at once
  const HARD = 12;     // including those sinking away
  const LIFE = 120;    // seconds a ruin lasts
  const FULL = 3;      // collapses in full detail at once
  const BURNING = 4;   // ruins giving off smoke at once
  const DEPTH = 3.5;   // how far a heap sinks to vanish

  let THREE = null, kit = null, root = null, C = null, away = 0;
  let M4, Q, AX, S3, P3;
  const ruins = [];
  let spawnMs = 0, worstMs = 0, spawned = 0;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const spent = (t0) => { const ms = performance.now() - t0; spawnMs += ms; worstMs = Math.max(worstMs, ms); };
  const over = (r, x, z, hx, hz, m) => Math.abs(x - r.x) < hx + r.hx + m && Math.abs(z - r.z) < hz + r.hz + m;
  const overB = (r, b, m) => over(r, (b.tileX + b.tileW / 2) * T, (b.tileY + b.tileH / 2) * T, (b.tileW * T) / 2, (b.tileH * T) / 2, m);

  // ---------- the heap ----------

  /** The low stump of a wall, broken down in coarse steps from its tall end. */
  function stump(K, R, x0, z0, x1, z1, floor, high, th, col) {
    const L = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / L, dz = (z1 - z0) / L;
    const y = floor(x0, z0) - 0.3, n = Math.max(2, Math.round(L / 1.1));
    K.begin(y, y + high, R(), 3 - y);
    const at = (u, side, yy) => [x0 + dx * u - dz * (th / 2) * side, yy, z0 + dz * u + dx * (th / 2) * side];
    let h = high, p = null;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * L, fl = floor(x0 + dx * t, z0 + dz * t) - 0.8, top = Math.max(fl + 1.2, y + h);
      const q = { A: at(t, 1, fl), B: at(t, -1, fl), a: at(t, 0.9, top), b: at(t, -0.9, top - R() * 0.2), t };
      if (p) {
        const o = at((p.t + t) / 2, 0, fl);
        K.quad(p.A, q.A, q.a, p.a, col, o, 0.65, 1);
        K.quad(p.B, q.B, q.b, p.b, col, o, 0.65, 1);
        K.quad(p.a, q.a, q.b, p.b, col, o, 1.1, 1.1);
      } else K.quad(q.A, q.B, q.b, q.a, col, at(L, 0, fl), 0.65, 1);
      p = q;
      h = clamp(h - (R() < 0.25 ? -0.2 : R() * 0.6), 0.6, high);
    }
    K.quad(p.A, p.B, p.b, p.a, col, at(0, 0, y - 0.5), 0.65, 1);
  }

  function heap(r) {
    const { P, x: cx, y: cy, z: cz, size } = r, { N, Kit, frame, shard, chip, beam, panel } = kit;
    const R = kit.rng(r.id * 7 + 3);
    const { hx, hz } = P, area = hx * hz * 4, k = clamp(Math.sqrt(area) / 20, 0.6, 1.3);
    const ground = C.ground;
    const floor = (x, z) => ground(cx + x, cz + z) - cy;
    const near = r.near.filter((b) => b.type !== 'concrete');
    const taken = (x, z) => near.some((b) => cx + x > b.tileX * T - 0.8 && cx + x < (b.tileX + b.tileW) * T + 0.8 && cz + z > b.tileY * T - 0.8 && cz + z < (b.tileY + b.tileH) * T + 0.8);
    const ph = [R() * 9, R() * 9, R() * 9, R() * 9];
    const wave = (x, z) => Math.sin(x * 0.38 + ph[0]) * Math.cos(z * 0.42 + ph[1]) * 0.6 + Math.sin((x + z) * 0.9 + ph[2]) * Math.cos((x - z) * 0.8 + ph[3]) * 0.4;
    const field = (x, z) => {
      const u = clamp(((x + hx) / (2 * hx)) * N - 0.5, 0, N - 1.001), v = clamp(((z + hz) / (2 * hz)) * N - 0.5, 0, N - 1.001);
      const i = u | 0, j = v | 0, a = u - i, b = v - j, F = P.F, q = j * N + i;
      return ((F[q] * (1 - a) + F[q + 1] * a) * (1 - b) + (F[q + N] * (1 - a) + F[q + N + 1] * a) * b) / P.peak;
    };
    // Broad and low: the outline carries the shape, height stays under a hull.
    const tall = (0.55 + Math.min(P.peak, 8) * 0.06) * (0.6 + 0.4 * size);
    const cover = (x, z) => {
      const w = wave(x, z), ex = x / (hx + 1), ez = z / (hz + 1), a = Math.atan2(ez, ex);
      // Lobes of spill break up the square of the footprint.
      const lobe = 0.13 * Math.sin(a * 3 + ph[0]) + 0.08 * Math.sin(a * 5 + ph[1]) + 0.05 * Math.sin(a * 9 + ph[2]);
      const e = Math.pow(Math.abs(ex) ** 2.4 + Math.abs(ez) ** 2.4, 1 / 2.4) - lobe + w * 0.12;
      return (1 - smooth(0.45, 1.08, e)) * (0.5 + 0.5 * field(x, z));
    };
    const rise = (x, z) => cover(x, z) * tall * (1 + wave(x, z) * 0.35);
    const at = (x, z) => floor(x, z) + rise(x, z);

    const fires = [];
    for (let i = 0; i < (area > 150 ? 2 : 1); i++) {
      let best = null, bh = -1;
      for (let t = 0; t < 10; t++) {
        const x = (R() - 0.5) * hx * 1.1, z = (R() - 0.5) * hz * 1.1;
        if (fires.some((f) => Math.hypot(f[0] - x, f[2] - z) < hx * 0.6)) continue;
        const h = rise(x, z) + R() * 0.2;
        if (h > bh) (bh = h), (best = [x, at(x, z), z]);
      }
      if (best) fires.push(best);
    }
    const burnt = (x, z) => {
      let b = 0;
      for (const f of fires) b = Math.max(b, 1 - smooth(0.5, 4.5 * k, Math.hypot(x - f[0], z - f[2])));
      return 1 - b * 0.65;
    };

    // Freshly broken concrete is paler and greyer than the weathered walls.
    const lum = (P.tone[0] + P.tone[1] + P.tone[2]) / 3;
    const tone = (s, g) => P.tone.map((c) => (c + (lum - c) * g) * s);
    const metal = P.sheet ? smooth(0.6, 0.95, P.share) : 0;
    const slabs = Math.round(clamp(area / 24, 5, 22) * size * (1 - metal * 0.55));
    const chunks = Math.round(clamp(area * 0.36, 50, 160) * (0.5 + size * 0.5));
    const chips = Math.round(clamp(area * 0.3, 40, 130) * (0.5 + size * 0.5));
    const G = clamp(Math.round(hx * 1.8), 12, 24);
    const K = new Kit(P.stone, G * G * 6 + chunks * 45 + slabs * 60 + chips * 18 + 7000);

    // Bed of crushed masonry, held above the scorch marks on the ground.
    const ext = 5.5, V = [];
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
      const rim = i === 0 || j === 0 || i === G || j === G;
      const x = ((i / G) * 2 - 1) * (hx + ext) + (rim ? 0 : (R() - 0.5) * 0.7), z = ((j / G) * 2 - 1) * (hz + ext) + (rim ? 0 : (R() - 0.5) * 0.7);
      const c = rim || taken(x, z) ? 0 : cover(x, z);
      const y = c > 0.02 ? -0.1 + smooth(0.02, 0.3, c) * 0.4 + rise(x, z) * 0.75 + (R() - 0.5) * 0.35 * Math.min(1, c * 3) : -0.5;
      V.push({ p: [x, floor(x, z) + y, z], k: burnt(x, z) * (0.7 + R() * 0.5) * (1.25 - 0.35 * Math.min(1, c * 2)), c });
    }
    K.begin(-1, 0, R(), 3);
    const bed = tone(0.55, 0.5), under = [0, -1e4, 0];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = V[j * (G + 1) + i], b = V[j * (G + 1) + i + 1], c = V[(j + 1) * (G + 1) + i + 1], d = V[(j + 1) * (G + 1) + i];
      if (Math.max(a.c, b.c, c.c, d.c) <= 0.02) continue;
      K.tri(a.p, c.p, b.p, bed, under, a.k, c.k, b.k);
      K.tri(a.p, d.p, c.p, bed, under, a.k, d.k, c.k);
    }

    const spot = (spread) => {
      for (let t = 0; ; t++) {
        const x = (R() * 2 - 1) * (hx + spread), z = (R() * 2 - 1) * (hz + spread);
        if (t === 6) return [x * 0.5, z * 0.5];
        if (taken(x, z)) continue;
        if (R() < (spread > 0 ? 0.35 : 0.05) + cover(x, z) * 1.8) return [x, z];
      }
    };
    const lying = (x, y, z, tip) => frame(x, y, z, R() * 6.283, (R() - 0.5) * tip, (R() - 0.5) * tip);

    // Low, thick stumps that still trace where the walls stood.
    let left = area > 150 ? 5 : 2;
    const walls = P.masses.filter((m) => m.kind === 0 && m.boxed && Math.min(m.x1 - m.x0, m.z1 - m.z0) >= 3);
    for (const m of walls) {
      if (left <= 0 || size < 0.6) break;
      const per = Math.min(left, walls.length > 1 ? 2 : 3), first = Math.floor(R() * 4);
      for (let q = 0; q < per; q++) {
        const c = (first + q * (per === 2 ? 3 : 1)) % 4, sx = c & 1 ? -1 : 1, sz = c & 2 ? -1 : 1;
        const x = sx > 0 ? m.x0 + 0.4 : m.x1 - 0.4, z = sz > 0 ? m.z0 + 0.4 : m.z1 - 0.4;
        const high = 1.3 + R() * 0.35, col = m.c.map((v) => v * 1.3);
        const la = Math.min((m.x1 - m.x0) * 0.6, 3.5 + R() * 4), lb = Math.min((m.z1 - m.z0) * 0.6, 3 + R() * 3);
        stump(K, R, x, z, x + sx * la, z, at, high, 0.95, col);
        if (R() < 0.8) stump(K, R, x, z, x, z + sz * lb, at, high * 0.9, 0.92, col);
        left--;
      }
    }
    // Fallen floors and roof panels, broad enough to read from far off.
    for (let i = 0; i < slabs; i++) {
      const [x, z] = spot(-2), len = (1.5 + R() * 1.7) * k, wid = len * (0.55 + R() * 0.35), th = 0.4 + R() * 0.25;
      const y = at(x, z) + 0.3 + R() * 0.3;
      K.begin(y - 0.5, y + 0.5, R(), 3 - y);
      shard(K, R, lying(x, y, z, 0.55), [x, y, z], len, wid, th, 6, tone((1.15 + R() * 0.5) * burnt(x, z), 0.4), true);
    }
    for (let i = 0; i < chunks; i++) {
      const out = i % 5 === 0;
      const [x, z] = spot(out ? 3 : 0);
      const s = (out ? 0.25 + R() * R() * 0.45 : 0.4 + R() * R() * 0.8) * (0.7 + k * 0.3);
      const y = at(x, z) + s * 0.15;
      K.begin(y - s, y + s, R(), 3 - y);
      shard(K, R, lying(x, y, z, 0.9), [x, y, z], s * 1.2, s * (0.7 + R() * 0.4), s * (0.5 + R() * 0.4), 5, tone((0.8 + R() * 0.9) * burnt(x, z), 0.4), false);
    }
    K.begin(-1, 0, 0.3, 3);
    for (let i = 0; i < chips; i++) {
      const [x, z] = spot(i % 4 === 0 ? 3.5 : 0.5);
      chip(K, R, x, at(x, z), z, 0.28 + R() * 0.3, tone((0.6 + R() * 1.0) * burnt(x, z), 0.4));
    }
    const iron = [0.08, 0.06, 0.05];
    for (let i = 0, n = Math.round(clamp(area / 50, 2, 10) * size); i < n; i++) {
      const [x, z] = spot(-2.5), a = R() * 6.283, L = (3 + R() * 3) * k, dx = (Math.cos(a) * L) / 2, dz = (Math.sin(a) * L) / 2;
      const p0 = [x - dx, at(x - dx, z - dz) + 0.2, z - dz], p1 = [x, at(x, z) + 0.6 + R() * 0.3, z];
      const p2 = [x + dx - dz * 0.35, at(x + dx, z + dz) + 0.3 + R() * 0.5, z + dz + dx * 0.35];
      K.begin(p0[1], p0[1] + 0.5, R(), 3 - p0[1]);
      beam(K, p0, p1, p2, 0.14 + R() * 0.08, iron);
    }

    const W = kit.damage(0.5);
    fires.slice(0, 1).forEach((f, i) => {
      W.scar[i * 2].set(f[0], f[1], f[2], 1.8 * k);
      W.scar[i * 2 + 1].set(0, 1, 0, 2 + i * 2 + 0.5 + 0.01);
    });
    W.s.y = 1;
    const grp = new THREE.Group();
    grp.add(K.mesh(W, r.bind));
    if (P.sheet) {
      const n = Math.round(clamp((area / 28) * (0.4 + P.share * 1.5), 3, 24) * size);
      const S = new Kit(P.sheet, n * 72);
      const total = P.tones.reduce((a, t) => a + t.a, 0);
      for (let i = 0; i < n; i++) {
        let pick = R() * total, t = P.tones[0];
        for (const q of P.tones) if ((pick -= q.a) <= 0) { t = q; break; }
        const [x, z] = spot(i % 5 === 0 ? 1.5 : -1.5), len = (1.0 + R() * R() * 1.8) * k, wid = len * (0.45 + R() * 0.35);
        const y = at(x, z) + 0.35 + R() * 0.3, s = (1.05 + R() * 0.4) * burnt(x, z);
        S.begin(y - 0.4, y + 0.4, R(), 3 - y);
        panel(S, R, lying(x, y, z, 0.4), [x, y, z], len, wid, t.c.map((v) => v * s));
      }
      const m = S.mesh(W, r.bind);
      if (m) grp.add(m);
    }
    r.grp = grp; r.W = W; r.fires = fires; r.near = null;
    grp.position.set(cx, cy - DEPTH, cz);
    root.add(grp);
  }

  // ---------- the fall ----------

  /**
   * Break a model's body into a few blocks that fall on their own. Small parts go
   * whole to one block; large masses are sliced along slanted planes. Worked out
   * once per model and kept.
   */
  const fractures = new Map();
  function fracture(P, body) {
    if (fractures.has(P)) return fractures.get(P);
    const R = kit.rng(Math.round(P.hx * 31 + P.hz * 7 + P.top * 13));
    const m0 = P.masses[0];
    const ox = (m0 ? (m0.x0 + m0.x1) / 2 : 0) * 0.6 + (R() - 0.5) * 2, oz = (m0 ? (m0.z0 + m0.z1) / 2 : 0) * 0.6 + (R() - 0.5) * 2;
    const a0 = 0.5 + R() * 0.6, a1 = a0 + 1.3 + R() * 0.5;
    // Planes lean a little, so a cut runs slantwise down a wall.
    const planes = [a0, a1].map((a, i) => [Math.cos(a), i ? -0.25 : 0.3, Math.sin(a)]);
    const side = (pl, x, y, z) => pl[0] * (x - ox) + pl[1] * (y - 4) + pl[2] * (z - oz);
    const cellOf = (x, y, z) => (side(planes[0], x, y, z) > 0 ? 1 : 0) + (side(planes[1], x, y, z) > 0 ? 2 : 0);
    const mids = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const list = [];
    for (const o of body.children) {
      const A = o.geometry.attributes, names = Object.keys(A), p = A.position.array, n = A.position.count;
      const tag = A.bPart ? A.bPart.array : A.aux ? A.aux.array : null;
      const out = [0, 1, 2, 3, 4].map(() => names.map(() => []));
      const own = new Uint8Array(n).fill(9), cnt = [0, 0, 0, 0, 0];
      const put = (c, i) => { own[i] = c; cnt[c]++; };
      const mark = (c, i) => { if (p[i * 3 + 1] > 1.5) { const m = mids[c]; m[0] += p[i * 3]; m[1] += p[i * 3 + 2]; m[2]++; } };
      const vert = (i) => { const v = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; for (const nm of names) { if (nm === 'position') continue; const s = A[nm]; for (let e = 0; e < s.itemSize; e++) v.push(s.array[i * s.itemSize + e]); } return v; };
      const emit = (c, poly) => {
        for (let i = 1; i < poly.length - 1; i++) for (const v of [poly[0], poly[i], poly[i + 1]]) {
          out[c][0].push(v[0], v[1], v[2]);
          let at = 3;
          for (let q = 1; q < names.length; q++) for (let e = 0; e < A[names[q]].itemSize; e++) out[c][q].push(v[at++]);
          if (v[1] > 1.5) { const m = mids[c]; m[0] += v[0]; m[1] += v[2]; m[2]++; }
        }
      };
      const split = (poly, pl) => {
        const L = [], Rr = [];
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length], da = side(pl, a[0], a[1], a[2]), db = side(pl, b[0], b[1], b[2]);
          (da > 0 ? Rr : L).push(a);
          if ((da > 0) !== (db > 0)) { const t = da / (da - db), v = a.map((x, e) => x + (b[e] - x) * t); L.push(v); Rr.push(v); }
        }
        return [L, Rr];
      };
      let i = 0;
      while (i < n) {
        const s = i, seed = tag ? tag[i * 4 + 2] : 0;
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y1 = -1e9;
        while (i < n && (!tag || tag[i * 4 + 2] === seed)) {
          const x = p[i * 3], z = p[i * 3 + 2];
          if (p[i * 3 + 1] > y1) y1 = p[i * 3 + 1];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
          i++;
        }
        if (y1 < 1.1) { for (let v = s; v < i; v++) put(4, v); continue; }
        if (Math.max(x1 - x0, z1 - z0) < 4.5) {
          const c = cellOf((x0 + x1) / 2, y1, (z0 + z1) / 2);
          for (let v = s; v < i; v++) { put(c, v); mark(c, v); }
          continue;
        }
        for (let v = s; v + 2 < i; v += 3) {
          const c0 = cellOf(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]), c1 = cellOf(p[v * 3 + 3], p[v * 3 + 4], p[v * 3 + 5]), c2 = cellOf(p[v * 3 + 6], p[v * 3 + 7], p[v * 3 + 8]);
          if (c0 === c1 && c1 === c2) { for (let e = 0; e < 3; e++) { put(c0, v + e); mark(c0, v + e); } continue; }
          split([vert(v), vert(v + 1), vert(v + 2)], planes[0]).forEach((h, b0) => {
            if (h.length > 2) split(h, planes[1]).forEach((q, b1) => { if (q.length > 2) emit(b0 + b1 * 2, q); });
          });
        }
      }
      const sphere = new THREE.Sphere(new THREE.Vector3(), Math.hypot(P.hx, P.hz, P.top) + 4);
      const total = cnt.map((c, q) => c + out[q][0].length / 3);
      const bufs = names.map((nm, a) => {
        const w = A[nm].itemSize, src = A[nm].array, B = total.map((t) => new Float32Array(t * w)), fill = [0, 0, 0, 0, 0];
        for (let v = 0; v < n; v++) {
          const c = own[v];
          if (c === 9) continue;
          const d = B[c]; let f = fill[c];
          for (let e = 0; e < w; e++) d[f++] = src[v * w + e];
          fill[c] = f;
        }
        for (let c = 0; c < 5; c++) B[c].set(out[c][a], fill[c]);
        return B;
      });
      list.push(total.map((t, c) => {
        if (!t) return null;
        const g = new THREE.BufferGeometry();
        names.forEach((nm, a) => g.setAttribute(nm, new THREE.BufferAttribute(bufs[a][c], A[nm].itemSize)));
        g.boundingSphere = sphere;
        return g;
      }));
    }
    const F = { list, cellOf, mids: mids.map((m) => (m[2] ? [m[0] / m[2], m[1] / m[2]] : [ox, oz])), o: [ox, oz] };
    fractures.set(P, F);
    return F;
  }

  function endFall(r) {
    if (!r.obj) return;
    r.obj.removeFromParent();
    r.obj = null;
    if (r.bits) r.bits.dispose();
    r.parts = r.loose = r.bits = null;
  }
  function drop(r) {
    endFall(r);
    if (!r.grp) return;
    r.grp.removeFromParent();
    for (const m of r.grp.children) m.geometry.dispose();
    r.grp = null;
  }
  function retire(r, secs) { if (!r.out || secs < r.out) r.out = secs; }
  function clear() {
    for (const r of ruins) drop(r);
    ruins.length = 0;
    if (root) root.removeFromParent();
    root = null;
  }

  function crumble(r) {
    let going = false;
    for (const s of r.parts) {
      const t = clamp((r.age - s.delay) / r.dur, 0, 1);
      if (t < 1) going = true;
      // Gives way at once, leans, then drops with gathering speed and is crushed.
      const e = t * (0.45 + 0.55 * t), tilt = s.tilt * (1 - (1 - t) * (1 - t));
      const squash = 1 - 0.55 * e, spread = 1 + 0.1 * e;
      const down = e * (s.top * 0.5 + 2) + smooth(0.55, 1, t) * (3 + s.reach * s.tilt);
      Q.setFromAxisAngle(AX.set(s.dz, 0, -s.dx), tilt);
      s.holder.matrix.compose(P3.set(s.x + s.dx * e * s.slide, -down, s.z + s.dz * e * s.slide), Q, S3.set(spread, squash, spread)).multiply(M4.makeTranslation(-s.x, 0, -s.z));
      s.holder.matrixWorldNeedsUpdate = true;
    }
    for (const l of r.loose) {
      const k = smooth(0.05, 1.3, r.age);
      l.c.rotation.x = l.rx + l.dz * k * 0.9;
      l.c.rotation.z = l.rz - l.dx * k * 0.9;
    }
    if (!going) endFall(r);
  }

  function init(three) {
    if (THREE === three) return;
    THREE = three; kit = D.FPRuins.kit(three);
    M4 = new THREE.Matrix4(); Q = new THREE.Quaternion(); AX = new THREE.Vector3(); S3 = new THREE.Vector3(); P3 = new THREE.Vector3();
  }
  const breakable = (P) => P.hx + P.hz > 12;
  let cold = 0, wait = 0;
  /** A damaged building is made ready to break before it falls, one model at a time. */
  function ready(three, b, v) {
    if (v.ready || b.hp > b.hpMax * 0.7 || b.buildProgress < 1 || !D.FPRuins || !D.FPRuins.kit) return;
    const now = performance.now();
    if (now < wait) return;
    wait = now + 100;
    v.ready = true;
    init(three);
    const body = v.obj.children.find((c) => c.name === 'body'), P = body && kit.planOf(body);
    if (P && breakable(P)) fracture(P, body);
  }

  /**
   * Take over the view of a building just destroyed. `ctx` holds game, parent,
   * ground(x, z), fx and seen(x, z). False leaves the view to the caller.
   */
  function fall(three, ctx, v) {
    const obj = v.obj, pos = obj.position, g = ctx.game;
    if (!D.FPRuins || !D.FPRuins.kit || !obj.parent || !obj.visible || !v.info || v.info.height < 1) return false;
    const ev = (g.fx || []).find((e) => e.kill === 'building' && Math.abs(e.x * T - pos.x) < 0.5 && Math.abs(e.y * T - pos.z) < 0.5);
    if (!ev || (ctx.seen && !ctx.seen(pos.x, pos.z, ev))) return false;
    init(three);
    const body = obj.children.find((c) => c.name === 'body');
    // A building still going up is measured whole and comes down as far as it was built.
    if (v.site) D.FPSite.lend(v, true);
    const P = body && kit.planOf(body);
    if (v.site) D.FPSite.lend(v, false);
    if (!P) return false;
    const t0 = performance.now();
    if (root && (C.game !== g || root.parent !== ctx.parent)) clear();
    C = ctx;
    if (!root) { root = new THREE.Group(); root.name = 'cmd-ruins'; ctx.parent.add(root); }

    const falling = ruins.filter((r) => r.obj).length;
    if (ruins.length >= HARD) drop(ruins.splice(0, 1)[0]);
    const live = ruins.filter((r) => !r.out);
    if (live.length >= KEEP) retire(live[0], 2.5);
    for (const r of ruins) if (over(r, pos.x, pos.z, P.hx, P.hz, -0.5)) retire(r, 1);

    const worn = body.children.find((c) => c.worn);
    const built = v.site ? v.site.built : clamp(obj.scale.y, 0.1, 1);
    const near = g.buildings.filter((b) => Math.abs((b.tileX + b.tileW / 2) * T - pos.x) < 45 && Math.abs((b.tileY + b.tileH / 2) * T - pos.z) < 45);
    const full = falling < FULL && built >= 1;
    const R = kit.rng(v.id + 11);
    const r = {
      id: v.id, P, ev, x: pos.x, y: pos.y, z: pos.z, hx: P.hx, hz: P.hz, top: P.top * built, size: 0.35 + built * 0.65,
      obj, bits: v.site ? D.FPSite.release(v) : v.rubble, bind: worn && worn.onBeforeRender, near, under: new Set(near.map((b) => b.id)),
      grp: null, W: null, fires: null, age: 0, left: LIFE, out: 0, sink: 0, emit: 0, press: 0, checked: -1,
      dur: (full ? 1.7 : 1.3) + Math.min(P.top, 14) * 0.04, parts: [], loose: [], full, crowd: falling, bx: 0, bz: 0,
    };
    if (worn) worn.worn.s.x = Math.max(worn.worn.s.x, 0.9);
    obj.traverse((o) => { if (o.isMesh && o.material.isMeshBasicMaterial) o.visible = false; });

    const lean = R() * 6.283;
    const holder = () => { const h = new THREE.Group(); h.matrixAutoUpdate = false; obj.add(h); return h; };
    const reach = Math.max(P.hx, P.hz);
    const piece = (h, x, z, delay, tilt, a, slide, rr) => r.parts.push({ holder: h, x, z, delay, tilt, dx: Math.cos(a), dz: Math.sin(a), slide, reach: rr, top: r.top });
    // Only one model is broken up from scratch in a frame; any others slump whole.
    let F = full && breakable(P) ? fractures.get(P) || null : null;
    if (!F && full && breakable(P) && cold < 1) { cold++; F = fracture(P, body); }
    const holders = [];
    if (F) {
      for (let i = 0; i < 5; i++) holders.push(holder());
      body.children.slice().forEach((o, ci) => {
        F.list[ci].forEach((geo, q) => {
          if (!geo) return;
          const m = new THREE.Mesh(geo, o.material);
          m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow; m.visible = o.visible;
          if (o.worn) (m.worn = o.worn), (m.onBeforeRender = o.onBeforeRender);
          holders[q].add(m);
        });
        body.remove(o);
      });
      // The block nearest the blast goes first and the failure runs across the rest.
      r.bx = Math.cos(lean) * P.hx * 0.65; r.bz = Math.sin(lean) * P.hz * 0.65;
      const far = Math.hypot(P.hx, P.hz) * 1.6;
      F.mids.forEach(([x, z], i) => {
        const d = clamp(Math.hypot(x - r.bx, z - r.bz) / far, 0, 1);
        // Mostly caving in toward the breach, now and then slumping outward.
        const inward = Math.atan2(r.bz * 0.5 - z, r.bx * 0.5 - x);
        const a = (R() < 0.7 ? inward : inward + Math.PI) + (R() - 0.5) * 1.2;
        piece(holders[i], x, z, d * 0.75 + R() * 0.1, 0.35 + R() * 0.3, a, 1.2 + R() * 1.5, reach * 0.7);
      });
      piece(holders[4], 0, 0, 0.4, 0, 0, 0, 0);
      r.parts[4].top = 2;
    } else {
      const h = holder(); h.add(body); holders.push(h);
      r.bx = Math.cos(lean) * P.hx * 0.6; r.bz = Math.sin(lean) * P.hz * 0.6;
      piece(h, 0, 0, 0.05, 0.25 + R() * 0.15, lean, 1, reach);
    }
    for (const c of obj.children.slice()) {
      if (holders.includes(c) || c === body) continue;
      if (c.name === 'mover' || c.name === 'turret') {
        const a = R() * 6.283;
        r.loose.push({ c, rx: c.rotation.x, rz: c.rotation.z, dx: Math.cos(a), dz: Math.sin(a) });
        holders[F ? F.cellOf(c.position.x, c.position.y, c.position.z) : 0].add(c);
      } else holders[F ? 4 : 0].add(c);
    }
    ruins.push(r);
    spawned++;
    spent(t0);
    return true;
  }

  /** The blast of a building that is coming down. False leaves the usual one. */
  function blast(ev) {
    const fx = C && C.fx;
    if (!fx || !fx.caveIn) return false;
    const r = ruins.find((q) => q.ev === ev);
    if (!r) return false;
    r.ev = null;
    fx.caveIn(r.x, r.y, r.z, r.hx, r.hz, r.top, r.dur, r.bx, r.bz, r.crowd);
    return true;
  }

  // ---------- life afterwards ----------

  function check(r, stamp) {
    if (r.checked === stamp) return;
    r.checked = stamp;
    for (const b of C.game.buildings) if (!r.under.has(b.id) && overB(r, b, -0.5)) { retire(r, 0.6); return; }
  }
  const stampOf = (l) => l.length * 100003 + (l.length ? l[l.length - 1].id : 0);

  function settle(r) {
    const up = smooth(0.3, r.dur + 0.3, r.age);
    r.grp.visible = up > 0;
    r.grp.position.y = r.y - (1 - up) * DEPTH - r.sink * r.sink * (DEPTH + 1) - r.press * 0.5;
  }

  function update(dt) {
    cold = 0;
    if (!ruins.length) return;
    const g = C.game, stamp = stampOf(g.buildings), fx = C.fx;
    let built = false, burning = 0;
    for (let i = ruins.length - 1; i >= 0; i--) {
      const r = ruins[i];
      r.age += dt;
      check(r, stamp);
      if ((r.left -= dt) < 5) retire(r, 5);
      if (r.out) r.sink += dt / r.out;
      if (r.sink >= 1) { drop(r); ruins.splice(i, 1); continue; }
      if (r.obj) { if (r.out) endFall(r); else crumble(r); }
      if (!r.grp) {
        // One heap a frame, so a whole base falling at once spreads its cost.
        if (built || r.out) continue;
        built = true;
        const t0 = performance.now(); heap(r); spent(t0);
      }
      // Rubble gives a little under traffic.
      if (r.age > r.dur && (r.look = (r.look || 0) - dt) <= 0) {
        r.look = 0.25; r.trodden = false;
        for (const u of g.units || []) if (over(r, u.x * T, u.y * T, 0, 0, 0)) { r.trodden = true; break; }
      }
      r.press = clamp(r.press + (r.trodden ? dt : -dt * 0.5) * 1.5, 0, 1);
      settle(r);
      r.W.s.w = (r.W.s.w + dt) % 600;
      r.W.s.x = 0.6 - 0.3 * smooth(8, 40, r.age);
      if (!fx || r.out || r.age > 45 || burning >= BURNING) continue;
      if (C.inView && !C.inView(r.x, r.z, 30)) continue;
      burning++;
      if (r.age < 1.5 || (r.emit -= dt) > 0) continue;
      const heat = 1 - smooth(5, 40, r.age);
      r.emit = 0.4 + (1 - heat) * 0.4;
      const f = r.fires[0];
      fx.burn(r.x + f[0], r.y + f[1] + 0.5, r.z + f[2], 0.3 + heat * 0.45);
    }
  }

  const clock = () => ((C.game.tick || 0) * ((D.config && D.config.DT_SEC) || 0.05));

  /** The view is being left: finish whatever was falling and keep the rubble. */
  function park() {
    if (!ruins.length) return;
    away = clock();
    for (let i = ruins.length - 1; i >= 0; i--) {
      const r = ruins[i];
      if (r.out) { drop(r); ruins.splice(i, 1); continue; }
      endFall(r); r.ev = null;
      if (!r.grp) heap(r);
      r.age = Math.max(r.age, r.dur + 1);
      settle(r);
    }
  }
  /** While parked, rubble shown elsewhere still makes way for new buildings. */
  function tend(g) {
    if (!ruins.length) return;
    if (C.game !== g) return clear();
    const gone = clock() - away, stamp = stampOf(g.buildings);
    for (let i = ruins.length - 1; i >= 0; i--) {
      const r = ruins[i];
      check(r, stamp);
      if (r.out || r.left - gone < 5) { drop(r); ruins.splice(i, 1); }
    }
  }
  /** Back in the view: time has passed. */
  function resume(ctx) {
    if (!ruins.length) return;
    if (root.parent !== ctx.parent) return clear();
    tend(ctx.game);
    if (!ruins.length) return;
    const gone = Math.max(0, clock() - away);
    C = ctx;
    for (const r of ruins) { r.age += gone; r.left -= gone; r.checked = -1; }
  }

  const safe = (fn, dflt) => (...a) => { try { return fn(...a); } catch (e) { console.warn('ruin skipped', e); return dflt; } };
  D.CmdRuins = {
    KEEP, fall: safe(fall, false), ready: safe(ready), blast: safe(blast, false), park: safe(park), tend: safe(tend), resume: safe(resume), clear,
    update(dt) { try { update(dt); } catch (e) { console.warn('ruins dropped', e); clear(); } },
    stats: () => ({ count: ruins.length, spawnMs: spawned ? spawnMs / spawned : 0, worstMs, list: ruins }),
  };
})(typeof window !== 'undefined' ? window : globalThis);
