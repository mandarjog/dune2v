/* global Dune2 */
/**
 * The rim of the map from the tank. The ground view's terrain walls the field in with one straight
 * band of rock. Here the wind has worn wide sand passes through it, in the places the flight view
 * opens them, and what is left are long, low, worn ridges. Rock is only taken away. The outer
 * desert is stitched to the map's edge, so the passes run on toward the photographed ranges.
 * Only vertex data of the existing terrain meshes changes: no new shader, mesh or draw call.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const BAND = 20; // nothing changes further inside the map
  const REACH = 70; // the ridges have run out into sand this far outside
  const TALL = 0.72; // the most of the old wall's height a ridge keeps
  const GROW = 130; // scrub goes on this far beyond the edge

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Whether the map is ringed by cliffs and has none inside. */
  function rimmed(map) {
    const C = D.config.terrain.CLIFF, w = map.width, h = map.height;
    if (w < 16 || h < 16) return false;
    let border = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (map.tiles[j * w + i] !== C) continue;
      if (i === 0 || j === 0 || i === w - 1 || j === h - 1) border++;
      else return false;
    }
    return border > w + h;
  }

  /** Ridges along each side, shortened from the flight view's outcrops so that the passes are wide. */
  function layout(W, H, has) {
    const r = rng(2140 + Math.round(W) * 3 + Math.round(H));
    const util = (D.CmdTerrain && D.CmdTerrain.util) || { rng };
    let crops;
    if (D.AirRim && D.AirRim.layout) crops = D.AirRim.layout(W, H, util, has).crops;
    else {
      crops = [];
      [W, H, W, H].forEach((len, side) => {
        for (let s = 90; s < len - 180; s += 300) crops.push({ side, s0: s, s1: Math.min(s + 200, len - 90) });
      });
    }
    // Long and low: short remnants would stand in front of the ranges like buttes.
    const long = [];
    for (let side = 0; side < 4; side++) {
      const list = crops.filter((c) => c.side === side).sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0)).slice(0, 2);
      const len = side % 2 ? H : W, corner = Math.min(70, len * 0.15), gap = Math.min(110, len * 0.15);
      const want = Math.min(260, (len - 2 * corner) * 0.6);
      const two = list.map((c) => {
        const L = Math.min(len - 2 * corner, Math.max(c.s1 - c.s0, want));
        const s0 = Math.max(corner, Math.min(len - corner - L, (c.s0 + c.s1 - L) / 2));
        return { side, s0, s1: s0 + L };
      });
      if (two.length === 2) {
        const [a, b] = two[0].s0 <= two[1].s0 ? two : [two[1], two[0]];
        if (b.s0 - a.s1 < gap) {
          const room = len - 2 * corner - gap;
          if (room < 2 * 150) { two.length = 1; } else {
            const la = a.s1 - a.s0, lb = b.s1 - b.s0, k = Math.min(1, room / (la + lb));
            const A = Math.max(150, la * k), B = Math.min(room - A, Math.max(150, lb * k));
            const A2 = Math.min(A, room - B);
            const m = Math.max(corner + A2 + gap / 2, Math.min(len - corner - B - gap / 2, (a.s1 + b.s0) / 2));
            a.s1 = m - gap / 2; a.s0 = a.s1 - A2;
            b.s0 = m + gap / 2; b.s1 = b.s0 + B;
          }
        }
      }
      long.push(...two);
    }
    long.sort((a, b) => a.side - b.side || a.s0 - b.s0);
    return long.map((c) => {
      return {
        side: c.side, s0: c.s0, s1: c.s1,
        tall: TALL * (0.85 + r() * 0.15), lean: (r() - 0.5) * 0.4, seed: r() * 100,
        in0: 0.33 + r() * 0.1, in1: 0.33 + r() * 0.1, saddle: 0.35 + r() * 0.3,
      };
    });
  }

  function shaper(W, H, ridges) {
    const N = D.FPTerrain.noise, F = D.FPTerrain.fbm;
    const sides = [[], [], [], []];
    for (const c of ridges) sides[c.side].push(c);
    const out = { rock: 0, env: 0, drift: 0 };
    /** Share of the old height at `s` along a side and `e` meters outside the edge. */
    function one(side, s, e) {
      let rock = 0, env = 0;
      const list = sides[side];
      for (let i = 0; i < list.length; i++) {
        const c = list[i], L = c.s1 - c.s0, t = (s - c.s0) / L;
        if (t < -0.15 || t > 1.15) continue;
        const near = ss(-0.15, 0.25, t) * ss(-0.15, 0.25, 1 - t);
        if (near > env) env = near;
        if (t <= 0 || t >= 1) continue;
        const ends = ss(0, c.in0, t) * ss(0, c.in1, 1 - t);
        const sd = (t - c.saddle) / 0.08;
        const k = c.tall * Math.pow(ends, 0.95) * (1 + c.lean * (t - 0.5)) * (1 - 0.3 * Math.exp(-sd * sd))
          * (0.82 + 0.26 * N(s / 38 + c.seed, c.seed) + 0.1 * (N(s / 13 + c.seed, 4.2) - 0.5));
        // The front wanders back from the old line and the ends swing outward.
        const front = -17 + (1 - ends) * 8 + 4.5 * N(s / 27 + c.seed, 7.1) + 1.5 * N(s / 11, c.seed);
        const crest = 0.5 + 1.5 * N(s / 45 + c.seed, 3.3);
        const back = 30 + 30 * N(s / 55 + c.seed, 9.7) * (0.6 + ends * 0.4);
        let p;
        if (e <= crest) {
          const u = sat((e - front) / (crest - front));
          // Two broad beds: a sloping foot, a steeper face, a bench and a worn shoulder.
          p = 0.5 * ss(0.05, 0.42, u) + 0.5 * ss(0.45, 0.8, u);
          p = mix(p, u * u * (3 - 2 * u), 0.4);
        } else {
          const u = sat((e - crest) / (back - crest));
          p = 1 - ss(0, 1, u);
          p = mix(p, 1 - (0.55 * ss(0.05, 0.5, u) + 0.45 * ss(0.45, 1, u)), 0.6);
        }
        const gully = 1 - 0.16 * ss(0.55, 0.8, N(s / 14 + c.seed, e / 30 + 2)) * (1 - Math.abs(p * 2 - 1));
        rock = Math.max(rock, Math.min(TALL, k) * p * gully);
      }
      return [rock, env];
    }
    const tmp = [0, 0];
    function at(x, z) {
      const cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z));
      const o = Math.hypot(x - cx, z - cz);
      const es = o > 0 ? [cz <= 0 ? o : -1e3, cx >= W ? o : -1e3, cz >= H ? o : -1e3, cx <= 0 ? o : -1e3] : [-z, x - W, z - H, -x];
      const al = [cx, cz, W - cx, H - cz];
      tmp[0] = tmp[1] = 0;
      for (let i = 0; i < 4; i++) {
        if (es[i] < -BAND) continue;
        const v = one(i, al[i], es[i]);
        if (v[0] > tmp[0]) tmp[0] = v[0];
        if (v[1] > tmp[1]) tmp[1] = v[1];
      }
      const e = Math.max(es[0], es[1], es[2], es[3]);
      const q = (e - 3 - 8 * (F(x / 60, z / 60) - 0.5)) / (e > 3 ? 22 : 11);
      out.rock = tmp[0]; out.env = tmp[1];
      // Drifted sand through the passes, banked a little higher against the rock.
      out.drift = (0.35 + 0.75 * F(x / 45 + 5, z / 45 + 8) + 0.6 * tmp[1]) * Math.exp(-q * q);
      return out;
    }
    return at;
  }

  /** Wear the rim of the map's own grid down, in place. */
  function* wear(map, nx, ny, cell, heights, rise, layers) {
    if (api.off || !rimmed(map)) return null;
    const t0 = performance.now();
    const W = (nx - 1) * cell, H = (ny - 1) * cell, tile = D.FPFrame.TILE;
    const C = D.config.terrain.CLIFF;
    const has = (x, z) => map.tiles[Math.max(0, Math.min(map.height - 1, Math.floor(z / tile))) * map.width + Math.max(0, Math.min(map.width - 1, Math.floor(x / tile)))] === C;
    const ridges = layout(W, H, has), at = shaper(W, H, ridges);
    const N = D.FPTerrain.noise, F = D.FPTerrain.fbm;
    const base = new Float32Array(heights.length);
    for (let k = 0; k < base.length; k++) base[k] = heights[k] - rise[k];
    const old = new Float32Array(rise), rock = new Float32Array(rise.length);
    const shelf = new Float32Array(rise.length);
    for (let k = 0; k < shelf.length; k++) shelf[k] = layers[k * 4];
    const band = Math.ceil(BAND / cell);
    const stats = { ridges: ridges.length, before: 0, after: 0, top0: 0, top1: 0, ms: 0 };
    for (let j = 0; j < ny; j++) {
      const row = j <= band || j >= ny - 1 - band;
      for (let i = 0; i < nx; i++) {
        if (!row && i === band + 1) i = nx - 1 - band;
        const k = j * nx + i, x = i * cell, z = j * cell;
        const edge = Math.max(old[k], old[edgeIndex(i, j, nx, ny)]);
        const s = at(x, z);
        const r = Math.min(old[k], s.rock * edge);
        const total = Math.min(old[k], Math.max(r, s.drift) + 0.15 * Math.min(r, s.drift));
        rock[k] = r;
        rise[k] = total;
        heights[k] = base[k] + total;
        layers[k * 4 + 1] = sat(ss(0.7, 3.8, r));
        // Gravel shed from the ridges, in broken patches.
        const shed = ss(0.2, 0.8, s.env) * ss(0.42, 0.62, F(x / 16 + 3, z / 16 + 1) + 0.12 * ss(0, 3, r));
        layers[k * 4] = sat(Math.max(shelf[k], old[k] > 0 ? shed * ss(0, 2.5, old[k]) * 0.9 : 0));
        stats.before += old[k]; stats.after += r;
        if (old[k] > stats.top0) stats.top0 = old[k];
        if (r > stats.top1) stats.top1 = r;
      }
      if (!(j & 31)) yield;
    }
    stats.ms = performance.now() - t0;

    const edgeAt = (arr, x, z) => {
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * nx + i;
      const a = mix(arr[k], arr[k + 1], tx), b = mix(arr[k + nx], arr[k + nx + 1], tx);
      return mix(a, b, tz);
    };
    const span = Math.max(W, H), far0 = Math.min(900, span);
    const o = { y: 0, rock: 0, rise: 0, shelf: 0, cliff: 0, swell: 0 };
    /** The ground outside the map. */
    function outside(x, z) {
      const cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z));
      const d = Math.hypot(x - cx, z - cz);
      const b0 = edgeAt(base, cx, cz), e0 = edgeAt(old, cx, cz);
      const far = F(x / 250, z / 250) * 10;
      const mx = x / tile, mz = z / tile;
      const sw = ss(0.25, 0.75, N(mx * 0.8 + 17, mz * 0.8 + 5) * 0.7 + N(mx * 1.4 + 3, mz * 1.4 + 29) * 0.3);
      const sw0 = edgeAt4(layers, 3, cx, cz, nx, ny, cell);
      const calm = ss(40, 220, d);
      // Low, broad swells of sand, like those inside the map.
      const ridge = 1 - Math.abs(N(mx * 0.11 + mz * 0.05, mz * 0.16) * 2 - 1);
      const roll = (F(mx * 0.09, mz * 0.09) - 0.5) * 2.4 + ridge * ridge * 1.2 - 0.4;
      const ground = mix(b0, far, ss(0, 320, d)) + (sw - sw0) * 0.9 * (1 - calm) * ss(0, 4, d) + roll * ss(0, 40, d) * (1 - ss(300, 700, d));
      o.swell = mix(mix(sw0, sw, ss(0, 4, d)), 0.5 + (ridge - 0.5) * 0.5, calm);
      const reach = far0 + (200 - far0) * ss(2, 8, b0 + e0 - far);
      const was = mix(b0 + e0, far, ss(0, reach, d));
      let r = 0, total = 0, env = 0;
      if (d < REACH) {
        const s = at(x, z);
        env = s.env;
        const run = 1 - ss(REACH * 0.7, REACH, d);
        r = Math.min(e0, s.rock * e0) * run;
        const dr = s.drift * run;
        total = Math.min(e0, Math.max(r, dr) + 0.15 * Math.min(r, dr));
      }
      const room = Math.max(0, was - ground);
      if (total > room) { r = Math.min(r, room); total = room; }
      o.y = ground + total; o.rock = r; o.rise = total;
      o.cliff = sat(ss(0.7, 3.8, r));
      const sh0 = edgeAt(shelf, cx, cz);
      const n = F(x / 16 + 3, z / 16 + 1);
      const shed = ss(0.2, 0.8, env) * ss(0.42, 0.62, n + 0.12 * ss(0, 3, r)) * (1 - ss(30, 65, d)) * 0.9;
      const tongue = sh0 * (1 - ss(5, 45, d + (n - 0.5) * 40 * ss(0, 5, d)));
      // A few stony patches out on the plain.
      const patch = ss(0.6, 0.68, F(x / 70 + 21, z / 50 + 13) + (n - 0.5) * 0.2) * ss(15, 40, d) * (1 - ss(250, 400, d));
      o.shelf = sat(Math.max(tongue, patch, e0 > 0 ? shed * ss(0, 2.5, e0) : 0));
      return o;
    }

    /** The outer desert, stitched vertex for vertex to the map's edge. */
    function* outer(THREE, geo, apron) {
      const t1 = performance.now();
      const reachOut = (span * 4 - Math.min(W, H)) / 2;
      const outs = [0];
      for (let d = cell; d < reachOut; d += d < 15 ? cell : d < 35 ? cell * 2 : d < 60 ? cell * 4 : Math.min(160, (d - 45) * 0.45)) outs.push(d);
      outs.push(reachOut);
      const P = [], L = [], A = [], I = [], R = [];
      const ip = geo.attributes.position.array;
      const put = (x, z, k) => {
        if (k >= 0) {
          P.push(x, ip[k * 3 + 1], z);
          L.push(layers[k * 4], layers[k * 4 + 1], layers[k * 4 + 2], layers[k * 4 + 3]);
          A.push(apron[k * 3], apron[k * 3 + 1], apron[k * 3 + 2]);
          R.push(-1);
        } else {
          const g = outside(x, z);
          P.push(x, g.y, z);
          L.push(g.shelf, g.cliff, edgeAt4(layers, 2, Math.max(0, Math.min(W, x)), Math.max(0, Math.min(H, z)), nx, ny, cell) * (1 - ss(0, 12, Math.hypot(x - Math.max(0, Math.min(W, x)), z - Math.max(0, Math.min(H, z))))), g.swell);
          A.push(0, 0, 0);
          R.push(g.rise);
        }
        return R.length - 1;
      };
      const tri = (a, b, c) => {
        const ux = P[b * 3] - P[a * 3], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vz = P[c * 3 + 2] - P[a * 3 + 2];
        if (uz * vx - ux * vz >= 0) I.push(a, b, c); else I.push(a, c, b);
      };
      const seam = [], sp = [];
      const step = (d) => (d < 12 ? 1 : d < 30 ? 2 : d < 70 ? 4 : d < 200 ? 8 : 16);
      // North and south strips take the corners; east and west fill in between.
      for (let side = 0; side < 4; side++) {
        const wide = side % 2 === 0, n = wide ? nx : ny, len = (n - 1) * cell;
        let prev = null, prevS = null;
        for (let q = 0; q < outs.length; q++) {
          const d = outs[q], st = step(d), S = [], row = [];
          if (wide) for (let m = outs.length - 1; m > 0; m--) S.push(-outs[m]);
          for (let m = 0; m < n - 1; m += st) S.push(m * cell);
          S.push(len);
          if (wide) for (let m = 1; m < outs.length; m++) S.push(len + outs[m]);
          for (let m = 0; m < S.length; m++) {
            const s = S[m];
            const x = side === 0 || side === 2 ? s : side === 1 ? W + d : -d;
            const z = side === 1 || side === 3 ? s : side === 0 ? -d : H + d;
            let k = -1;
            if (q === 0 && s >= 0 && s <= len) {
              const a = Math.round(s / cell);
              k = side === 0 ? a : side === 2 ? (ny - 1) * nx + a : side === 1 ? a * nx + nx - 1 : a * nx;
            }
            const v = put(x, z, k);
            if (k >= 0) seam.push(v, k);
            else if (d < 12) sp.push(v, x, z, d);
            row.push(v);
          }
          if (prev) {
            let a = 0, b = 0;
            while (a < prev.length - 1 || b < row.length - 1) {
              const na = a < prev.length - 1 ? prevS[a + 1] : Infinity, nb = b < row.length - 1 ? S[b + 1] : Infinity;
              if (na <= nb) { tri(prev[a], prev[a + 1], row[b]); a++; } else { tri(prev[a], row[b + 1], row[b]); b++; }
            }
          }
          prev = row; prevS = S;
          yield;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(R.length * 2), 2));
      g.setAttribute('layers', new THREE.BufferAttribute(new Float32Array(L), 4));
      g.setIndex(I);
      yield;
      g.computeVertexNormals();
      yield;
      const nrm = g.attributes.normal.array;
      weld(P, nrm);
      // The same apron the map's grid has: sand laid along the slope.
      for (let v = 0; v < R.length; v++) {
        if (R[v] < 0) continue;
        if (R[v] > 0.01) {
          const ny_ = Math.max(0.2, nrm[v * 3 + 1]), l = Math.hypot(nrm[v * 3], nrm[v * 3 + 2]);
          const w = ss(0.8, 3, R[v]);
          A[v * 3] = sat(ss(0.2, 0.6, l / ny_) * w);
          if (l >= 1e-3) {
            const f = (Math.min(R[v], 12) * 0.5 * w) / l;
            A[v * 3 + 1] = -nrm[v * 3] * f; A[v * 3 + 2] = -nrm[v * 3 + 2] * f;
          }
        }
        const x = P[v * 3], z = P[v * 3 + 2], cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z));
        const d = Math.hypot(x - cx, z - cz);
        if (d >= 8) continue;
        const k = (Math.round(cz / cell) * nx + Math.round(cx / cell)) * 3, t = ss(0, 8, d);
        for (let c = 0; c < 3; c++) A[v * 3 + c] = mix(apron[k + c], A[v * 3 + c], t);
      }
      for (let v = 0; v < L.length; v++) L[v] = sat(L[v]);
      for (let v = 0; v < A.length; v += 3) {
        A[v] = sat(A[v]);
        A[v + 1] = Math.max(-6, Math.min(6, A[v + 1])); A[v + 2] = Math.max(-6, Math.min(6, A[v + 2]));
      }
      g.attributes.layers.array.set(L);
      g.setAttribute('apron', new THREE.BufferAttribute(new Float32Array(A), 3));
      // One normal on both sides of the seam.
      const inN = geo.attributes.normal.array, done = new Set();
      for (let m = 0; m < seam.length; m += 2) {
        const v = seam[m] * 3, k = seam[m + 1] * 3;
        if (!done.has(k)) {
          done.add(k);
          const x = nrm[v] + inN[k], y = nrm[v + 1] + inN[k + 1], z = nrm[v + 2] + inN[k + 2], l = Math.hypot(x, y, z) || 1;
          inN[k] = x / l; inN[k + 1] = y / l; inN[k + 2] = z / l;
        }
        nrm[v] = inN[k]; nrm[v + 1] = inN[k + 1]; nrm[v + 2] = inN[k + 2];
      }
      geo.attributes.normal.needsUpdate = true;
      stats.tris = I.length / 3;
      stats.outerMs = performance.now() - t1;
      stitched = { g, seam, sp };
      return g;
    }
    let stitched = null;
    /** Harvested spice fades beyond the edge too. */
    function spice() {
      if (!stitched) return;
      const { g, seam, sp } = stitched, L = g.attributes.layers.array;
      let moved = false;
      for (let m = 0; m < seam.length; m += 2) {
        const v = seam[m] * 4 + 2, w = layers[seam[m + 1] * 4 + 2];
        if (L[v] !== w) { L[v] = w; moved = true; }
      }
      if (!moved) return;
      for (let m = 0; m < sp.length; m += 4) L[sp[m] * 4 + 2] = edgeAt4(layers, 2, Math.max(0, Math.min(W, sp[m + 1])), Math.max(0, Math.min(H, sp[m + 2])), nx, ny, cell) * (1 - ss(0, 12, sp[m + 3]));
      g.attributes.layers.needsUpdate = true;
    }

    /** The apron of the map's grid, kept to the rock so that the passes keep their ripples. */
    function calm(apron) {
      for (let k = 0; k < rise.length; k++) {
        if (apron[k * 3] <= 0) continue;
        const i = k % nx, j = (k / nx) | 0;
        let m = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) m = Math.max(m, rock[Math.max(0, Math.min(ny - 1, j + b)) * nx + Math.max(0, Math.min(nx - 1, i + a))]);
        const w = ss(0.8, 3, m);
        apron[k * 3] = sat(apron[k * 3] * w); apron[k * 3 + 1] = Math.max(-6, Math.min(6, apron[k * 3 + 1] * w)); apron[k * 3 + 2] = Math.max(-6, Math.min(6, apron[k * 3 + 2] * w));
      }
    }

    /** The scrub's view of the ground, carried on through the passes. */
    let seats = null;
    const SEAT = 16;
    /** Height of the outer mesh itself, so that scrub stands on it where the mesh is coarse. */
    function seat(x, z, guess) {
      if (!stitched) return guess;
      const P = stitched.g.attributes.position.array, I = stitched.g.index.array;
      if (!seats) {
        seats = new Map();
        for (let t = 0; t < I.length; t += 3) {
          const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
          const x0 = Math.min(P[a], P[b], P[c]), x1 = Math.max(P[a], P[b], P[c]), z0 = Math.min(P[a + 2], P[b + 2], P[c + 2]), z1 = Math.max(P[a + 2], P[b + 2], P[c + 2]);
          if (x0 > W + GROW || z0 > H + GROW || x1 < -GROW || z1 < -GROW) continue;
          for (let j = Math.floor(z0 / SEAT); j <= Math.floor(z1 / SEAT); j++) for (let i = Math.floor(x0 / SEAT); i <= Math.floor(x1 / SEAT); i++) {
            const k = i * 4096 + j, l = seats.get(k);
            if (l) l.push(t); else seats.set(k, [t]);
          }
        }
      }
      const l = seats.get(Math.floor(x / SEAT) * 4096 + Math.floor(z / SEAT));
      if (!l) return guess;
      for (let n = 0; n < l.length; n++) {
        const a = I[l[n]] * 3, b = I[l[n] + 1] * 3, c = I[l[n] + 2] * 3;
        const ux = P[b] - P[a], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vz = P[c + 2] - P[a + 2], dx = x - P[a], dz = z - P[a + 2];
        const det = ux * vz - uz * vx, u = (dx * vz - dz * vx) / det, v = (ux * dz - uz * dx) / det;
        if (u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001) return P[a + 1] + u * (P[b + 1] - P[a + 1]) + v * (P[c + 1] - P[a + 1]);
      }
      return guess;
    }
    function reader(G) {
      const g = { y: 0, gx: 0, gz: 0, rock: 0, cliff: 0, spice: 0, swell: 0 };
      const off = (x, z) => x < 0 || z < 0 || x > W || z > H;
      const at2 = (x, z) => {
        if (!off(x, z)) return G.at(x, z);
        const cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z)), d = Math.hypot(x - cx, z - cz);
        const q = outside(x, z);
        g.y = q.y; g.rock = q.shelf; g.cliff = q.cliff; g.swell = q.swell;
        g.spice = edgeAt4(layers, 2, cx, cz, nx, ny, cell) * (1 - ss(0, 12, d));
        const h = (a, b) => (off(a, b) ? outside(a, b).y : G.at(a, b).y);
        g.gx = (h(x + 1.5, z) - h(x - 1.5, z)) / 3; g.gz = (h(x, z + 1.5) - h(x, z - 1.5)) / 3;
        g.y = seat(x, z, g.y) - 0.04;
        return g;
      };
      const rockAt = (x, z) => (off(x, z) ? outside(x, z).shelf : G.rockAt(x, z));
      const grows = (x, z) => {
        const d = Math.hypot(x - Math.max(0, Math.min(W, x)), z - Math.max(0, Math.min(H, z)));
        return d < GROW && (d < GROW * 0.6 || N(x * 0.31, z * 0.31) > (d - GROW * 0.6) / (GROW * 0.4));
      };
      return { at: at2, rockAt, W, H, version: G.version, pad: GROW, grows };
    }

    return { ridges, stats, outer, calm, spice, reader, outside: (x, z) => outside(x, z).y, old, rock };
  }

  function edgeIndex(i, j, nx, ny) {
    const a = Math.min(i, nx - 1 - i), b = Math.min(j, ny - 1 - j);
    if (a < b) return j * nx + (i < nx / 2 ? 0 : nx - 1);
    return (j < ny / 2 ? 0 : ny - 1) * nx + i;
  }
  function edgeAt4(arr, c, x, z, nx, ny, cell) {
    const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * nx + i;
    return mix(mix(arr[k * 4 + c], arr[(k + 1) * 4 + c], tx), mix(arr[(k + nx) * 4 + c], arr[(k + nx + 1) * 4 + c], tx), tz);
  }
  /** Shared normals where the strips meet. */
  function weld(P, nrm) {
    const seen = new Map(), key = (v) => Math.round(P[v * 3] * 4) + ',' + Math.round(P[v * 3 + 2] * 4);
    const n = P.length / 3;
    for (let v = 0; v < n; v++) {
      const k = key(v), w = seen.get(k);
      if (w === undefined) { seen.set(k, v); continue; }
      if (typeof w === 'number') seen.set(k, [w, v]); else w.push(v);
    }
    for (const w of seen.values()) {
      if (typeof w === 'number') continue;
      let x = 0, y = 0, z = 0;
      for (const v of w) { x += nrm[v * 3]; y += nrm[v * 3 + 1]; z += nrm[v * 3 + 2]; }
      const l = Math.hypot(x, y, z) || 1;
      for (const v of w) { nrm[v * 3] = x / l; nrm[v * 3 + 1] = y / l; nrm[v * 3 + 2] = z / l; }
    }
  }

  const api = { off: false, wear, layout, rimmed, shaper, BAND, REACH, TALL };
  D.FPRimPass = api;
})(typeof window !== 'undefined' ? window : globalThis);
