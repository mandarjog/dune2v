/* global Dune2 */
/**
 * The rim of the map as the ornithopter sees it. The shared ground walls the field in with one
 * straight embankment of rock. For the flight only, the wind has worn that wall through: wide
 * passes of drifted sand run out into the open desert and what is left stands as separate,
 * uneven outcrops, none taller than the wall was. Everything lives in private copies of the
 * terrain's fields and in the flight's own vertex shaders, so the command view keeps its rim.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const T = 10;

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const smax = (a, b, k) => { const h = sat(0.5 + (0.5 * (a - b)) / k); return mix(b, a, h) + k * h * (1 - h); };

  // ---------- layout ----------
  /**
   * Outcrops along the four sides. Each is a loose cluster of lobes in world space.
   * has(x, z) tells whether cliff stands on the border there.
   */
  function layout(W, H, util, has) {
    const r = util.rng(1880 + Math.round(W) * 7 + Math.round(H));
    const lobes = [], crops = [];
    // side: origin, along, outward, length
    const sides = [[0, 0, 1, 0, 0, -1, W], [W, 0, 0, 1, 1, 0, H], [W, H, -1, 0, 0, 1, W], [0, H, 0, -1, -1, 0, H]];
    const k = Math.max(0.55, Math.min(1.3, Math.max(W, H) / 960));
    sides.forEach(([ox, oz, ax, az, nx, nz, len], si) => {
      const at = (s, e) => [ox + ax * s + nx * e, oz + az * s + nz * e];
      const add = (s, e, a, b, tilt, tall, id) => {
        const [x, z] = at(s, e), c = Math.cos(tilt), n = Math.sin(tilt);
        lobes.push({ x, z, ux: ax * c + nx * n, uz: az * c + nz * n, a, b, tall, id });
      };
      // Corners stay open, so the square never closes.
      let s = (60 + r() * 80) * k;
      const end = len - (60 + r() * 60) * k;
      let n = 0;
      while (s < end - 60 * k) {
        let L = (n % 2 === si % 2 ? 190 + r() * 100 : 110 + r() * 90) * k;
        if (s + L > end - 50 * k) L = end - s;
        if (L < 60 * k) break;
        const [mx, mz] = at(s + L / 2, -5);
        if (!has || has(mx, mz)) {
          const id = crops.length, tall = 0.9 + r() * 0.1, deep = r() < 0.6;
          const lean = (r() < 0.5 ? -1 : 1) * (0.18 + r() * 0.2);
          const count = Math.max(2, Math.round(L / (70 * k)));
          for (let i = 0; i < count; i++) {
            const t = (i + 0.5) / count, mid = Math.sin(t * Math.PI);
            const a = (L / count) * (0.9 + r() * 0.4);
            const b = (24 + 26 * mid + r() * 18) * (0.7 + 0.3 * k);
            // The front wanders back from the old line; only a nose here and there still stands on it.
            const front = Math.max(-24, Math.min(48, -8 + r() * 26 + (1 - mid) * 14 + lean * (t - 0.5) * L));
            add(s + t * L + (r() - 0.5) * 14, front + b, a, b, lean + (r() - 0.5) * 0.6, tall * (0.78 + 0.22 * mid) * (0.9 + r() * 0.1), id);
          }
          // Some run on outward as a low spur.
          if (deep) {
            const s0 = s + L * (0.3 + r() * 0.4), drift = (r() - 0.5) * 90;
            for (let i = 0; i < 3; i++) add(s0 + drift * (i + 1) * 0.5, 70 + i * 45, (44 - i * 8) * (0.8 + r() * 0.4), 42 - i * 6, 1.2 + (r() - 0.5) * 0.8, tall * 0.9, id);
          }
          // A remnant or two off the ends.
          for (let i = 0; i < 2; i++) {
            if (r() < 0.4) continue;
            const off = i ? s + L + 22 + r() * 25 : s - 22 - r() * 25, q = 11 + r() * 9;
            add(off, 10 + r() * 40, q * 1.5, q, r() * 3, 0.5 + r() * 0.25, id);
          }
          crops.push({ side: si, s0: s, s1: s + L, tall, deep: !!deep });
        }
        s += L + (70 + r() * 80) * k;
        n++;
      }
    });

    const out = { d: -200, tall: 0 };
    // Lobes binned by where they reach, in their own order, so a lookup tries only those nearby.
    const BIN = 48, x0 = -600, y0 = -600, bw = Math.ceil((W + 1200) / BIN), bh = Math.ceil((H + 1200) / BIN);
    const bins = new Array(bw * bh).fill(null), NONE = [];
    for (const l of lobes) {
      const R = l.a + l.b + 90;
      l.R = R; l.m = Math.min(l.a, l.b);
      const i0 = Math.max(0, Math.floor((l.x - R - x0) / BIN)), i1 = Math.min(bw - 1, Math.floor((l.x + R - x0) / BIN));
      const j0 = Math.max(0, Math.floor((l.z - R - y0) / BIN)), j1 = Math.min(bh - 1, Math.floor((l.z + R - y0) / BIN));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (bins[j * bw + i] || (bins[j * bw + i] = [])).push(l);
    }
    /** d: meters inside the nearest outcrop (negative outside); tall: its share of the old height. */
    function at(x, z) {
      let d = -200, tall = 0, best = -200;
      const bi = Math.floor((x - x0) / BIN), bj = Math.floor((z - y0) / BIN);
      const list = bi >= 0 && bj >= 0 && bi < bw && bj < bh ? bins[bj * bw + bi] || NONE : lobes;
      for (let i = 0; i < list.length; i++) {
        const l = list[i], dx = x - l.x, dz = z - l.z, R = l.R;
        if (dx > R || dx < -R || dz > R || dz < -R) continue;
        const u = (dx * l.ux + dz * l.uz) / l.a, v = (dz * l.ux - dx * l.uz) / l.b;
        const q = Math.sqrt(u * u + v * v);
        const m = (1 - q) * l.m * (q > 1 ? 1.15 : 1);
        if (m > best) { best = m; tall = l.tall; }
        d = smax(d, m, 10);
      }
      out.d = d; out.tall = tall;
      return out;
    }
    return { lobes, crops, at };
  }

  // ---------- the fields ----------
  let LUT = null;
  const lut = (THREE) => {
    if (!LUT) { LUT = new Float32Array(65536); for (let i = 0; i < 65536; i++) LUT[i] = THREE.DataUtils.fromHalfFloat(i); }
    return LUT;
  };

  /** Worn outline: meters inside an outcrop, with bays and gullies. */
  function shaper(W, H, util, has) {
    const L = layout(W, H, util, has), { gn, fbm } = util;
    const o = { d: 0, tall: 0 };
    const at = (x, z) => {
      const c = L.at(x, z);
      if (c.d < -100) { o.d = -100; o.tall = 0; return o; }
      const wx = x + gn(x / 70 + 3, z / 70) * 26, wz = z + gn(x / 70 + 40, z / 70 + 9) * 26;
      const q = L.at(wx, wz);
      let d = q.d;
      d += fbm(wx / 30 + 11, wz / 30, 2) * 14;
      // Gullies bite in from the edge.
      const g = 1 - Math.min(1, Math.abs(gn(x / 38 + 70, z / 38)) * 5);
      d -= g * 10;
      o.d = Math.max(-100, d); o.tall = q.tall || c.tall;
      return o;
    };
    return { layout: L, at };
  }

  // ---------- faster stand-ins with the same results ----------
  const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
  /** THREE.DataUtils.toHalfFloat for the finite values met here. */
  let HB = null, HS = null;
  function halfTables(enc) {
    if (HB) return;
    HB = new Int32Array(512); HS = new Int32Array(512);
    for (let n = 0; n < 512; n++) {
      const e = (n & 255) - 127;
      if (e < -27) { HB[n] = (n & 256) << 7; HS[n] = 24; }
      else if (e < -14) { HB[n] = (0x0400 >> (-e - 14)) | ((n & 256) << 7); HS[n] = -e - 1; }
      else if (e <= 15) { HB[n] = ((e + 15) << 10) | ((n & 256) << 7); HS[n] = 13; }
      else if (e < 128) { HB[n] = 0x7c00 | ((n & 256) << 7); HS[n] = 24; }
      else { HB[n] = 0x7c00 | ((n & 256) << 7); HS[n] = 13; }
    }
    // Trust them only where they agree with three.js.
    for (const v of [0, -0, 1, -1, 0.1, -0.37, 3.3, 17.9, 1e-5, -3e-6, 6e-5, 200, -150]) if (half(v) !== enc(v)) { HB = null; return; }
  }
  function half(v) { F32[0] = v < -65504 ? -65504 : v > 65504 ? 65504 : v; const e = U32[0], n = (e >> 23) & 511; return HB[n] + ((e & 8388607) >> HS[n]); }

  /**
   * The box blur of cmdterrain, worked out only within `band` texels of the border
   * (everywhere when band covers the field). The rest is left unwritten.
   */
  function rimBlur(src, w, h, r, band, tmp, out) {
    const inv = 1 / (2 * r + 1), b = tmp || new Float32Array(w * h), a = out || new Float32Array(w * h);
    const full = band * 2 >= w || band * 2 >= h, lo = full ? w : band, hi = full ? w : w - band;
    const rows = (y, x0, x1) => {
      const o = y * w;
      let s = 0;
      for (let k = -r; k <= r; k++) { const x = x0 + k; s += src[o + (x < 0 ? 0 : x >= w ? w - 1 : x)]; }
      const m0 = Math.min(x1, Math.max(x0, r)), m1 = Math.max(m0, Math.min(x1, w - r - 1));
      let x = x0;
      for (; x < m0; x++) { b[o + x] = s * inv; const p = x + r + 1, m = x - r; s += src[o + (p < w ? p : w - 1)] - src[o + (m > 0 ? m : 0)]; }
      for (; x < m1; x++) { b[o + x] = s * inv; s += src[o + x + r + 1] - src[o + x - r]; }
      for (; x < x1; x++) { b[o + x] = s * inv; const p = x + r + 1, m = x - r; s += src[o + (p < w ? p : w - 1)] - src[o + (m > 0 ? m : 0)]; }
    };
    for (let y = 0; y < h; y++) {
      if (full || y < band + r + 1 || y >= h - band - r - 1) rows(y, 0, w);
      else { rows(y, 0, lo); rows(y, hi, w); }
    }
    const S = new Float64Array(w);
    const cols = (y0, y1, x0, x1) => {
      for (let x = x0; x < x1; x++) S[x] = 0;
      for (let k = -r; k <= r; k++) { let y = y0 + k; y = (y < 0 ? 0 : y >= h ? h - 1 : y) * w; for (let x = x0; x < x1; x++) S[x] += b[y + x]; }
      for (let y = y0; y < y1; y++) {
        const o = y * w, p = (y + r + 1 < h ? y + r + 1 : h - 1) * w, m = (y - r > 0 ? y - r : 0) * w;
        for (let x = x0; x < x1; x++) { const s = S[x]; a[o + x] = s * inv; S[x] = s + (b[p + x] - b[m + x]); }
      }
    };
    if (full) { cols(0, h, 0, w); return a; }
    cols(0, h, 0, lo); cols(0, h, hi, w);
    cols(0, band, lo, hi); cols(h - band, h, lo, hi);
    return a;
  }

  const IN = -42; // nothing changes further in than this; the wall's furthest ledges end at -24

  /** Lay the ground of rows j0 to j1: sand where the wall went, rock where it stands. */
  function carve(C, j0, j1) {
    const { band, fw, fh, cw, step, pad, W, H, gn, H0, H1, G0, F0, base, dec, DC, DIST, ROCK, cF, cD, cTall, cA, cS } = C;
    const whole = band * 2 >= fw;
    for (let j = j0; j < j1; j++) {
    const side = !whole && j >= band && j < fh - band;
    const z = (j + 0.5) * step - pad, ez = Math.max(-z, z - H), row = (j >> 2) * cw, v = (j & 3) / 4, v1 = 1 - v;
    for (let i = 0; i < fw; i++) {
      if (i === band && side) i = fw - band;
      const k = j * fw + i, dc = DC[k];
      if (dc < -90) continue;
      const x = (i + 0.5) * step - pad, e = Math.max(-x, x - W, ez) + T;
      const c = row + (i >> 2), c2 = c + cw, u = (i & 3) / 4, u1 = 1 - u;
      const o = k * 4, h0 = H0[k], cl = G0[o];
      // Ground under the wall: the sand it stood on, or the shelf where one runs into it.
      let floor = h0;
      if (cl > 0) {
        const shelf = F0[o] / 255, gap = dec[base[o + 1]];
        const cf = (cF[c] * u1 + cF[c + 1] * u) * v1 + (cF[c2] * u1 + cF[c2 + 1] * u) * v;
        const under = shelf > 0 || gap > -1 ? Math.max(Math.min(2.8, cf), 2.2 * Math.max(shelf, sat(gap + 0.5))) : Math.min(1.5, cf);
        floor = Math.min(h0, under);
      }
      const d0 = (cD[c] * u1 + cD[c + 1] * u) * v1 + (cD[c2] * u1 + cD[c2 + 1] * u) * v;
      const rough = gn(x / 11 + 5, z / 11) * 4 + gn(x / 4, z / 4 + 8) * 1.2, d = d0 + rough;
      DIST[k] = d;
      // Ground units walk on stays where it is; only the lip of the wall itself may go.
      let sand = floor;
      if (e > -1) {
        const free = sstep(-1, 22, e);
        const drift = (cA[c] * u1 + cA[c + 1] * u) * v1 + (cA[c2] * u1 + cA[c2 + 1] * u) * v;
        // Sand: swells in the passes and drifts banked against the rock.
        const swell = (cS[c] * u1 + cS[c + 1] * u) * v1 + (cS[c2] * u1 + cS[c2 + 1] * u) * v;
        let bank = 0;
        const near = d0 + (drift - 0.5) * 24;
        if (near > -40) {
          const tall = (cTall[c] * u1 + cTall[c + 1] * u) * v1 + (cTall[c2] * u1 + cTall[c2 + 1] * u) * v;
          bank = sstep(-40, 8, near) * (0.5 + 3.0 * drift * drift) * (0.6 + 0.4 * tall);
        }
        sand = floor + (swell + bank) * free;
        if (d0 > 8) sand -= (d0 - 8) * 0.3 * (1 - drift * 0.7) * free;
      }

      // Rock: what the wall had, cut back to the new outline in two or three benches.
      // The low apron that ran along the foot of the wall is worn away.
      let rock = -50;
      if (cl > 0 && d > -4) {
        const body = Math.max(0, h0 - floor) * sstep(-11, -3, dc + (d - d0));
        const tall = (cTall[c] * u1 + cTall[c + 1] * u) * v1 + (cTall[c2] * u1 + cTall[c2 + 1] * u) * v;
        const rise = sstep(-2.5, 6.5, d);
        const tr = rise * 3 + gn(x / 15, z / 15 + 30) * 0.9, fl = Math.floor(tr);
        const terr = sat((fl + sstep(0.4, 1, tr - fl)) / 3);
        const prof = mix(rise, terr, 0.55) * (0.88 + 0.12 * sstep(5, 25, d0));
        rock = floor + body * prof * Math.min(1, tall + 0.15) - (1 - sstep(-2.5, 0, d)) * 2;
      }
      const over = rock - sand;
      H1[k] = over > 0 ? rock : sand;
      if (cl > 0) ROCK[k] = Math.max(-4, Math.min(4, over));
    }
    }
  }

  /** Cover, scree and shading of rows j0 to j1. */
  function dress(C, j0, j1) {
    const { band, fw, fh, cw, step, pad, W, H, gn, enc, dec, H1, G0, F0, G8, F8, R16, base, DC, DIST, ROCK, cP, cA, wide, tight, soft, shelfNear } = C;
    const whole = band * 2 >= fw;
    for (let j = j0; j < j1; j++) {
    const side = !whole && j >= band && j < fh - band;
    const z = (j + 0.5) * step - pad, ez = Math.max(-z, z - H), row = (j >> 2) * cw, v = (j & 3) / 4, v1 = 1 - v;
    const up = j > 0 ? -fw : 0, dn = j < fh - 1 ? fw : 0, two = 2 * step;
    for (let i = 0; i < fw; i++) {
      if (i === band && side) i = fw - band;
      const k = j * fw + i, dc = DC[k];
      if (dc < -90) continue;
      const x = (i + 0.5) * step - pad, e = Math.max(-x, x - W, ez) + T;
      const c = row + (i >> 2), c2 = c + cw, u = (i & 3) / 4, u1 = 1 - u;
      const o = k * 4, d = DIST[k], cl = G0[o], over = ROCK[k];
      const gap = dec[base[o + 1]];
      const rocky = cl > 0 && over > 0.15;

      // Cliff cover follows the rock that still shows.
      if (cl > 0) G8[o] = Math.round((over > 0.15 ? sat(0.35 + over * 0.5) : over > -0.6 ? 0.3 * sstep(-0.6, 0.15, over) : 0) * 255);
      if (!rocky) {
        if (cl > 0) G8[o + 2] = 0;
        if (e > 5) {
          const cp = (cP[c] * u1 + cP[c + 1] * u) * v1 + (cP[c2] * u1 + cP[c2 + 1] * u) * v;
          G8[o + 1] = Math.max(G0[o + 1], Math.round(sat(cp * 0.4) * sstep(5, 50, e) * 255));
        }
      }

      // Scree gathers under the outcrops and is gone from the passes.
      // Past 17 m in from the wall, or 24 m out from the rock, none of it is left whatever the chutes say.
      const was = F0[o + 1] / 255, apron = cl > 0 && !rocky;
      let sc = 0;
      if (d > -30 && dc > -17.5 && (d > -24.5 || (apron && over > -1.2))) {
        const chute = sat(0.55 + (gn(x / 18 + 31, z / 18) + gn(x / 6, z / 6 + 31) * 0.5) * 1.2);
        const drift = (cA[c] * u1 + cA[c + 1] * u) * v1 + (cA[c2] * u1 + cA[c2 + 1] * u) * v;
        sc = sstep(-12 - 8 * chute, 2, d + (chute - 0.5) * 8) * (0.35 + 0.6 * (1 - drift * 0.8)) * (0.6 + chute * 0.7);
        if (apron) sc = Math.max(sc, (1 - sstep(0, 1.2, -over)) * 0.55);
        sc = sat(sc) * sstep(-6, 2, dc + (chute - 0.5) * 6 + 8);
        // Scree above 0.2 switches on the relief's own shading. Hold that switch at the foot of the
        // rock, where it cannot draw an outline across open sand.
        if (!(cl > 0 && over > -1.5)) sc = Math.min(sc, 0.19);
      }
      // Scree shed by a shelf of bedrock stays.
      let own = was;
      if (dc >= -15 && was > 0 && !(F0[o] > 0 || gap > -1)) own = was * sstep(0.15, 0.5, shelfNear(x, z));
      F8[o + 1] = Math.round(Math.max(own, sc) * 255);

      // Shade the ground as cmdterrain does, now that the wall's shadow on it is gone.
      if (e > -38) {
        const nw = e >= -30 ? 1 : sstep(-38, -30, e);
        const HN = gap < -1 && !rocky ? soft : H1;
        const l = HN[i > 0 ? k - 1 : k], r = HN[i < fw - 1 ? k + 1 : k], t = HN[k + up], b = HN[k + dn];
        const ex = rocky ? 1.0 : mix(1.9, 1.6, sstep(-1.5, 0, gap)) * mix(1, 0.7, sstep(0.6, 2.5, Math.abs(r - l) + Math.abs(b - t)));
        const nx = (-(r - l) / two) * ex, nz = (-(b - t) / two) * ex, nl = Math.sqrt(nx * nx + nz * nz + 1);
        const hk = H1[k];
        R16[o] = enc(hk);
        R16[o + 2] = enc(mix(dec[base[o + 2]], nx / nl, nw));
        R16[o + 3] = enc(mix(dec[base[o + 3]], nz / nl, nw));
        const occ = Math.max(0.55, Math.min(1.12, 1 + (hk - wide[k]) * 0.35 + (hk - tight[k]) * 0.4));
        F8[o + 3] = Math.round(mix(F0[o + 3], sat(occ / 1.15) * 255, nw));
      }
    }
    }
  }

  /**
   * Wear the rim down for the flight. `tamed` is what D.AirLand.tame returned, if anything.
   * Returns the same shape of object, extended, or `tamed` when the map has no rim to wear.
   */
  function wear(THREE, ground, map, util, tamed) {
    const J = ahead && ahead.ground === ground && ahead.map === map ? ahead : start(THREE, ground, map, util, tamed);
    ahead = null;
    run(J, Infinity);
    return J.out;
  }

  // One rim being worn a little at a time, which wear() then takes over.
  let ahead = null;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  const start = (THREE, ground, map, util, tamed) => ({ ground, map, tamed, job: build(THREE, ground, map, util, tamed), out: tamed, ms: 0 });
  function run(J, ms) {
    if (!J.job) return true;
    const t0 = now();
    try {
      for (;;) {
        const s = J.job.next();
        if (s.done) { J.out = s.value; J.job = null; break; }
        if (now() - t0 > ms) break;
      }
    } catch (e) { console.warn('airrim: rim left as it was', e); J.job = null; J.out = J.tamed; }
    J.ms += now() - t0;
    if (!J.job && J.out && J.out !== J.tamed && J.out.stats) J.out.stats.ms = J.ms;
    return !J.job;
  }
  /** Work on what wear() will return for about `ms` milliseconds. True once it is ready. */
  function prepare(THREE, ground, map, util, tamed, ms) {
    if (!ahead || ahead.ground !== ground || ahead.map !== map) ahead = start(THREE, ground, map, util, tamed);
    return run(ahead, ms);
  }

  function* build(THREE, ground, map, util, tamed) {
    const U = ground.U, kit = ground.kit;
    if (!U || !kit || !kit.cliffDist || !U.tF || !U.uMap || !map || !map.tiles) return tamed;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const { gn, fbm, WX, WZ } = util;
    const W = U.uMap.value.x, H = U.uMap.value.y;
    const F = U.uField.value, fw = F.x, fh = F.y, step = F.z / 8, pad = F.w * F.z, N = fw * fh;
    const CLIFF = (D.config && D.config.terrain && D.config.terrain.CLIFF) || 5;
    const tile = (x, z) => map.tiles[Math.max(0, Math.min(map.height - 1, Math.floor(z / T))) * map.width + Math.max(0, Math.min(map.width - 1, Math.floor(x / T)))];
    let border = 0;
    for (let i = 0; i < map.width; i++) border += (map.tiles[i] === CLIFF) + (map.tiles[(map.height - 1) * map.width + i] === CLIFF);
    for (let j = 0; j < map.height; j++) border += (map.tiles[j * map.width] === CLIFF) + (map.tiles[j * map.width + map.width - 1] === CLIFF);
    if (!border) return tamed;
    // Cliffs deep inside a map are not a rim; leave such a map alone.
    for (let j = 3; j < map.height - 3; j++) for (let i = 3; i < map.width - 3; i++) if (map.tiles[j * map.width + i] === CLIFF) return tamed;

    const S = shaper(W, H, util, (x, z) => tile(x, z) === CLIFF);
    const dec = lut(THREE);
    halfTables(THREE.DataUtils.toHalfFloat);
    const enc = HB ? half : THREE.DataUtils.toHalfFloat;
    const src = U.tRel.value.image.data, base = tamed ? tamed.rel.image.data : src;
    const F0 = U.tF.value.image.data, G0 = U.tG.value.image.data;
    const F8 = new Uint8Array(F0), G8 = new Uint8Array(G0), R16 = new Uint16Array(base);

    // Meters out from the foot of the wall.
    const edge = (x, z) => Math.max(-x, x - W, -z, z - H) + T;

    // Coarse fields every 5 m.
    const C = 4, cw = Math.ceil(fw / C) + 1, ch = Math.ceil(fh / C) + 1, cs = step * C;
    const cD = new Float32Array(cw * ch).fill(-100), cT = new Float32Array(cw * ch), cS = new Float32Array(cw * ch), cA = new Float32Array(cw * ch), cP = new Float32Array(cw * ch);
    const dune = (ph, c) => { const f = ph - Math.floor(ph); return f < c ? Math.pow(f / c, 1.5) : 1 - (f - c) / (1 - c); };
    for (let j = 0; j < ch; j++) {
      if ((j & 15) === 15) yield;
      const z = (j * C + 0.5) * step - pad;
      for (let i = 0; i < cw; i++) {
        const x = (i * C + 0.5) * step - pad, e = edge(x, z);
        if (e < IN - 12) continue;
        const k = j * cw + i, q = S.at(x, z);
        cD[k] = q.d; cT[k] = q.tall;
        const along = x * WX + z * WZ, across = z * WX - x * WZ;
        const wa = fbm(x / 160, z / 160, 2), wb = gn(x / 70 + 40, z / 70);
        const d1 = dune(along / 64 + wa * 1.4 + wb * 0.3 + Math.sin(across / 40 + wa * 3) * 0.12, 0.68);
        const amp = sat(0.6 + wb * 1.5);
        cP[k] = d1 * amp;
        // Low swells carry the desert through the passes.
        cS[k] = sstep(0, 70, e + wa * 40) * (0.8 + 1.8 * sat(0.5 + wa * 1.6)) + d1 * (0.6 + 2.0 * amp) * sstep(5, 50, e);
        cA[k] = sat(0.5 + fbm(along / 70 + 13, across / 28 + 5, 2) * 2.2);
      }
    }
    const cTall = rimBlur(cT, cw, ch, 2, 1e9);

    const H0 = new Float32Array(N), H1 = new Float32Array(N), O0 = base === src ? H0 : new Float32Array(N);
    const ROCK = new Float32Array(N).fill(-4), DIST = new Float32Array(N).fill(-100);
    for (let k = 0; k < N; k++) H0[k] = H1[k] = dec[base[k * 4]];
    if (O0 !== H0) for (let k = 0; k < N; k++) O0[k] = dec[src[k * 4]];

    const band = Math.ceil((pad + T - IN) / step) + 1;
    const each = (fn, j0, j1) => {
      for (let j = j0; j < j1; j++) {
        if (j < band || j >= fh - band) { for (let i = 0; i < fw; i++) fn(i, j, j * fw + i); continue; }
        for (let i = 0; i < band; i++) fn(i, j, j * fw + i);
        for (let i = Math.max(band, fw - band); i < fw; i++) fn(i, j, j * fw + i);
      }
    };
    const rows = (fn, C) => {
      for (let j = 0; j < fh; j++) {
        if (j < band || j >= fh - band) { fn(C, j, 0, fw); continue; }
        fn(C, j, 0, Math.min(band, fw));
        fn(C, j, Math.max(band, fw - band), fw);
      }
    };

    const DC = new Float32Array(N).fill(-99);
    // The ground the wall stood on, carried in from the open ground beside it.
    const acc = new Float32Array(cw * ch), wt = new Float32Array(cw * ch);
    const gather = (i, j, k) => {
      const x = (i + 0.5) * step - pad, z = (j + 0.5) * step - pad;
      if (edge(x, z) < IN) return;
      DC[k] = kit.cliffDist(x, z);
      if (G0[k * 4] || DC[k] > 2) return;
      const c = ((j + 2) >> 2) * cw + ((i + 2) >> 2);
      acc[c] += H0[k]; wt[c] += 1;
    };
    const ROWS = 48;
    yield;
    for (let j = 0; j < fh; j += ROWS) { each(gather, j, Math.min(fh, j + ROWS)); yield; }
    const A1 = rimBlur(acc, cw, ch, 2, 1e9), W1 = rimBlur(wt, cw, ch, 2, 1e9), A2 = rimBlur(A1, cw, ch, 5, 1e9), W2 = rimBlur(W1, cw, ch, 5, 1e9);
    const cF = new Float32Array(cw * ch);
    for (let k = 0; k < cF.length; k++) {
      const far = W2[k] > 0.05 ? A2[k] / W2[k] : -0.05;
      cF[k] = W1[k] > 0.05 ? mix(far, A1[k] / W1[k], sstep(0.5, 4, W1[k])) : far;
    }

    // How near a shelf of bedrock lies, from the map itself.
    const ROCKT = (D.config && D.config.terrain && D.config.terrain.ROCK);
    const near = new Float32Array(map.width * map.height);
    if (ROCKT !== undefined) {
      const mw = map.width, mh = map.height;
      for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) {
        if (map.tiles[j * mw + i] !== ROCKT) continue;
        for (let b = Math.max(0, j - 2); b <= Math.min(mh - 1, j + 2); b++) for (let a = Math.max(0, i - 2); a <= Math.min(mw - 1, i + 2); a++) {
          const v = 1 - Math.hypot(a - i, b - j) / 2.8;
          if (v > near[b * mw + a]) near[b * mw + a] = v;
        }
      }
    }
    const shelfNear = (x, z) => {
      const fx = Math.max(0, Math.min(map.width - 1.001, x / T - 0.5)), fz = Math.max(0, Math.min(map.height - 1.001, z / T - 0.5));
      const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * map.width + i;
      return (near[k] * (1 - u) + near[k + 1] * u) * (1 - v) + (near[k + map.width] * (1 - u) + near[k + map.width + 1] * u) * v;
    };

    const Q = { band, fw, fh, cw, step, pad, W, H, gn, enc, dec, H0, H1, G0, F0, G8, F8, R16, base, DC, DIST, ROCK, cF, cD, cTall, cA, cS, cP, shelfNear, wide: null, tight: null, soft: null };
    for (let j = 0; j < fh; j += ROWS) { carve(Q, j, Math.min(fh, j + ROWS)); yield; }

    // Blurred heights are read only along the rim, unless D.AirLand lowered ground further in.
    const reach = band + 12, tmp = new Float32Array(N), mid = new Float32Array(N), all = tamed ? 1e9 : reach;
    rimBlur(H1, fw, fh, 3, reach, tmp, mid); yield;
    Q.wide = rimBlur(mid, fw, fh, 3, reach, tmp); yield;
    const tight = (Q.tight = rimBlur(H1, fw, fh, 1, all, tmp)); yield;
    rimBlur(tight, fw, fh, 1, reach, tmp, mid); yield;
    Q.soft = rimBlur(mid, fw, fh, 1, reach, tmp); yield;
    const old = rimBlur(O0, fw, fh, 1, all, tmp); yield;
    const drop = new Uint16Array(N * 4), DEL = new Float32Array(N), BURY = new Float32Array(N);
    for (let j = 0; j < fh; j += ROWS) { dress(Q, j, Math.min(fh, j + ROWS)); yield; }

    const settle = (_, j, i0, i1) => {
      for (let k = j * fw + i0, end = j * fw + i1; k < end; k++) {
        const dl = tight[k] - old[k];
        if (dl > 0.004 || dl < -0.004) { DEL[k] = dl; drop[k * 4] = enc(dl); }
      }
    };
    if (tamed || band * 2 + 8 >= Math.min(fw, fh)) for (let j = 0; j < fh; j++) settle(null, j, 0, fw);
    else for (let j = 0; j < fh; j++) {
      const m = band + 4;
      if (j < m || j >= fh - m) settle(null, j, 0, fw);
      else { settle(null, j, 0, m); settle(null, j, fw - m, fw); }
    }

    const idx = (x, z) => Math.max(0, Math.min(fh - 1, Math.floor((z + pad) / step))) * fw + Math.max(0, Math.min(fw - 1, Math.floor((x + pad) / step)));
    const at = (f, x, z) => {
      const fx = Math.max(0, Math.min(fw - 1.001, (x + pad) / step - 0.5)), fz = Math.max(0, Math.min(fh - 1.001, (z + pad) / step - 0.5));
      const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, k = j * fw + i;
      return (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + fw] * (1 - a) + f[k + fw + 1] * a) * b;
    };
    const heightAt = (x, z) => ground.heightAt(x, z) + at(DEL, x, z);
    const rideAt = (x, z) => ground.rideAt(x, z) + at(DEL, x, z);

    // ---------- boulders of the rim ----------
    const moves = new Map();
    const stats = { kept: 0, moved: 0, buried: 0, crops: S.layout.crops.length, ms: 0 };
    const rnd = util.rng(771);
    const distAt = (x, z) => DIST[idx(x, z)];
    const rockAt = (x, z) => ROCK[idx(x, z)];
    yield;
    let seen = 0;
    for (const P of ground.props || []) {
      if ((++seen & 511) === 0) yield;
      if (P.kind === 1 || P.gone || !P.arr) continue;
      const e = edge(P.x, P.z);
      if (e < IN) continue;
      if (P.kind !== 2) {
        // Pebbles the wall shed further in, and stones left hanging where its lip was.
        const k = idx(P.x, P.z), dc = DC[k];
        if (dc < -90) continue;
        const shed = dc > -15 && shelfNear(P.x, P.z) < 0.3 && F8[k * 4 + 1] < 60;
        const dl = at(DEL, P.x, P.z);
        if (shed) { stats.buried++; moves.set(P, null); BURY[k] = 1; } else if (Math.abs(dl) > 0.15) moves.set(P, [0, dl, 0]);
        continue;
      }
      const q = rnd(), q2 = rnd();
      const d = distAt(P.x, P.z), big = P.sx > 1.8;
      let x = P.x, z = P.z, sink = 0, gone = false;
      if (d < -18) {
        // A few stones linger in the passes.
        gone = big ? q > 0.06 : q > 0.04;
        sink = 0.45;
      } else if (big && d < -3 && kit.cliffDist(P.x, P.z) > -5) {
        // Boulders of the old face follow the rock back to its new foot.
        let bx = 0, bz = 0, bd = d;
        for (let a = 0; a < 8; a++) {
          const tx = P.x + Math.cos(a * 0.7854) * 8, tz = P.z + Math.sin(a * 0.7854) * 8, td = distAt(tx, tz);
          if (td > bd) { bd = td; bx = tx - P.x; bz = tz - P.z; }
        }
        if ((bx || bz) && q < 0.75) {
          const l = Math.hypot(bx, bz), go = Math.min(24, (q2 * 8 - 3 - d) * 1.1);
          x += (bx / l) * go; z += (bz / l) * go; stats.moved++;
        } else { gone = q > 0.9; sink = 0.3; }
      } else if (!big) {
        gone = q > sstep(-18, 0, d) * 0.95 + 0.05 || (d > 4 && rockAt(x, z) > 1);
      } else if (d > 12 && q < 0.3) gone = true;
      if (tamed && tamed.dropAt(P.x, P.z) > 0.3 && !gone && d > 0 && q2 < 0.5) gone = true;
      if (gone) {
        stats.buried++;
        moves.set(P, null);
        BURY[idx(P.x, P.z)] = 1;
        continue;
      }
      stats.kept++;
      const g = Math.min(heightAt(x, z), (heightAt(x + 1.5, z + 1.5) + heightAt(x - 1.5, z - 1.5)) / 2);
      const g0 = Math.max(ground.heightAt(P.x, P.z), (ground.heightAt(P.x + 1.5, P.z + 1.5) + ground.heightAt(P.x - 1.5, P.z - 1.5)) / 2);
      const dy = g - g0 - sink * P.sy;
      if (x !== P.x || z !== P.z) BURY[idx(P.x, P.z)] = 1;
      if (Math.abs(dy) > 0.01 || x !== P.x || z !== P.z) moves.set(P, [x - P.x, dy, z - P.z]);
    }
    // Without private copies of the stones, the vertex shader buries them roughly.
    yield;
    const rough0 = new Float32Array(N);
    rows((_, j, i0, i1) => { for (let k = j * fw + i0, end = j * fw + i1; k < end; k++) if (DC[k] > -10 && DIST[k] < -18) rough0[k] = 1; }, null);
    const rough = rimBlur(rough0, fw, fh, 3, reach, tmp, mid), one = enc(1);
    for (let j = 0; j < fh; j++) {
      const whole = reach * 2 >= Math.min(fw, fh) || j < reach || j >= fh - reach;
      for (let i = 0; i < fw; i++) {
        if (!whole && i === reach) i = fw - reach;
        const k = j * fw + i;
        if (rough[k] > 0.5) drop[k * 4 + 2] = one;
      }
    }

    const tex = new THREE.DataTexture(drop, fw, fh, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    if (tamed && tamed.drop) tamed.drop.dispose();

    /** Reseat the rim's boulders in the private copies D.AirRock made of them. */
    function seat(R) {
      if (!R || !R.recs) return;
      const touched = new Map();
      for (const [P, m] of moves) {
        const rec = R.recs.get(P), attr = rec && (rec.attr || (rec.S && rec.S.attr));
        if (!attr) continue;
        const a = attr.array, s = rec.v0 * 3, n = (rec.v0 + rec.n) * 3;
        let gone = touched.get(attr);
        if (!gone) touched.set(attr, (gone = new Uint8Array(a.length / 3)));
        // Folded to a point where it stood, so the bounds of its chunk stay tight.
        if (!m) { for (let i = s; i < n; i += 3) { a[i] = a[s]; a[i + 1] = a[s + 1]; a[i + 2] = a[s + 2]; } gone.fill(1, rec.v0, rec.v0 + rec.n); }
        else for (let i = s; i < n; i += 3) { a[i] += m[0]; a[i + 1] += m[1]; a[i + 2] += m[2]; }
      }
      for (const part of R.parts) {
        const g = part.o.geometry, gone = touched.get(g.attributes.position);
        if (!gone) continue;
        g.attributes.position.needsUpdate = true;
        if (!g.index && gone.includes(1)) {
          // Buried stones are not drawn at all.
          let left = 0;
          for (let i = 0; i < gone.length; i++) if (!gone[i]) left++;
          const I = gone.length < 65536 ? new Uint16Array(left) : new Uint32Array(left);
          for (let i = 0, o = 0; i < gone.length; i++) if (!gone[i]) I[o++] = i;
          g.setIndex(new THREE.BufferAttribute(I, 1));
        }
        g.computeBoundingBox(); g.computeBoundingSphere();
        part.box = g.boundingBox;
      }
      // Shade under the other stones lies on the ground as it now is.
      const g = R.gtex, gr = R.U && R.U.uRkG && R.U.uRkG.value;
      if (g && gr && g.image && g.image.data) {
        const h = g.image.data, vs = gr.x, pd = gr.y, nx = gr.z, nz = gr.w;
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
          const x = i * vs - pd, z = j * vs - pd;
          if (edge(x, z) > IN - 5) h[j * nx + i] += at(DEL, x, z);
        }
        g.needsUpdate = true;
      }
      seated.value = 3;
    }
    const seated = { value: 2 };

    /** How much rock the desert beyond the map keeps near the rim. m: the outer world's own measure. */
    function outer(x, z, o, m) {
      if (o > 320) return m;
      const q = S.at(x, z);
      const near = Math.max(-0.6, Math.min(0.5, q.d / 45));
      return mix(near, m, sstep(110, 320, o));
    }

    stats.ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    const img = (data) => ({ image: { data, width: fw, height: fh } });
    return {
      rel: { image: { data: R16, width: fw, height: fh }, type: THREE.HalfFloatType }, f: img(F8), g: img(G8),
      drop: tex, mode: seated, dropAt: (x, z) => BURY[idx(x, z)], heightAt, rideAt, seat, outer, stats, layout: S.layout,
      deltaAt: (x, z) => at(DEL, x, z), distAt,
    };
  }

  // Mode 1 is D.AirLand's hold on runaway cliffs. Modes 2 and 3 shift the ground by the stored offset;
  // in mode 3 the boulders have been reseated already.
  const TAME_V = `uniform sampler2D tDrop; uniform float uDrop;
vec3 dropAt(vec2 p){ return uDrop > 0.5 ? textureLod(tDrop, churnUv(p, uField), 0.0).rgb : vec3(0.0); }
float held(vec2 p, float y){ vec3 q = dropAt(p); if (uDrop > 1.5) return y + clamp(q.x, -400.0, 20.0); return q.y > 0.0 ? mix(y, min(y, q.x), q.y) : y; }
float stoneHeld(vec2 p, float y){
  vec3 q = dropAt(p);
  if (uDrop > 2.5) return y;
  if (q.z > 0.01) return -60.0;
  return uDrop > 1.5 ? y + clamp(q.x, -400.0, 20.0) : y;
}
`;
  const STONE_V = 'transformed.y = stoneHeld(position.xz, transformed.y);';

  D.AirRim = { wear, prepare, layout, shaper, TAME_V, STONE_V };
})(typeof window !== 'undefined' ? window : globalThis);
