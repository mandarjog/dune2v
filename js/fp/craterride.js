/* global Dune2 */
/**
 * Vehicles in the tank view ride over and into the shell craters that js/fp/craters.js draws.
 * Only the drawn height, pitch and roll change, laid over what js/fp/ride.js gave the hull.
 * The terrain mesh stays flat and its shader untouched. One small depth-only draw between the
 * terrain and the hulls pushes the depth down into the bowls that hulls stand in, so that
 * tracks show there. Pitch is positive nose up, roll positive right side up.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const sm = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

  const N = 32, KINDS = 10, BOWLS = 8, RAYS = 8, WARP = 32;
  const CRUSH = 1, SPOIL = 0.26; // loose spoil gives way under the tracks
  const HARD = 0.4, PAVED = 0.2; // blast marks on rock and on slabs
  const DAMP = 0.72, RING = Math.sqrt(1 - DAMP * DAMP); // one soft rebound
  const TELEPORT = 8;
  const WIDE = 1.4, SPARE = 0.16; // of the opened bowl
  const now = () => (global.performance && global.performance.now ? global.performance.now() : Date.now());
  let dice = 2721;
  /** three.js draws ids from Math.random. */
  function own(fn) {
    const r = Math.random;
    Math.random = () => (dice = (dice * 16807) % 2147483647) / 2147483647;
    try { return fn(); } finally { Math.random = r; }
  }

  // ---------- the baked height fields ----------
  const fields = new Array(KINDS).fill(null);
  const shapes = new Array(KINDS).fill(null);
  let sandSrc = null, hardSrc = null;

  function* shrink(data, width, ox, oy, size, decode, blur) {
    const out = new Float32Array(N * N), tmp = new Float32Array(N * N), b = size / N;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let y = 0; y < b; y++) for (let x = 0; x < b; x++) s += decode(data[((oy + j * b + y) * width + ox + i * b + x) * 4 + 2]);
        out[j * N + i] = s / (b * b);
      }
      if (j % 4 === 3) yield;
    }
    for (let p = 0; p < blur; p++) {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = j * N + i;
        tmp[a] = (out[i > 0 ? a - 1 : a] + 2 * out[a] + out[i < N - 1 ? a + 1 : a]) / 4;
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = j * N + i;
        out[a] = (tmp[j > 0 ? a - N : a] + 2 * tmp[a] + tmp[j < N - 1 ? a + N : a]) / 4;
      }
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = ((i + 0.5) / N) * 2 - 1, w = ((j + 0.5) / N) * 2 - 1, a = j * N + i;
      out[a] *= 1 - sm(0.82, 0.95, Math.hypot(u, w));
      if (Math.abs(out[a]) < 1e-4) out[a] = 0;
    }
    return out;
  }

  function sample(f, u, w) {
    const x = clamp(((u + 1) / 2) * N - 0.5, 0, N - 1.001), y = clamp(((w + 1) / 2) * N - 0.5, 0, N - 1.001);
    const i = x | 0, j = y | 0, a = j * N + i, fx = x - i, fy = y - j;
    const t = f[a] + (f[a + 1] - f[a]) * fx, b = f[a + N] + (f[a + N + 1] - f[a + N]) * fx;
    return t + (b - t) * fy;
  }

  /** The bowl alone, as eight rays and one profile, for the depth of the terrain. */
  function outline(f) {
    let cx = 0, cy = 0, sum = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const h = f[j * N + i];
      if (h >= 0) continue;
      cx -= h * (((i + 0.5) / N) * 2 - 1); cy -= h * (((j + 0.5) / N) * 2 - 1); sum -= h;
    }
    if (sum > 0) (cx /= sum), (cy /= sum);
    const rays = new Float32Array(RAYS), prof = new Float32Array(8);
    for (let k = 0; k < RAYS; k++) {
      const c = Math.cos((k / RAYS) * TAU), s = Math.sin((k / RAYS) * TAU);
      let r = 0.05;
      while (r < 0.8 && sample(f, cx + c * r, cy + s * r) < -0.002) r += 0.005;
      rays[k] = r;
    }
    for (let k = 0; k < RAYS; k++) {
      const c = Math.cos((k / RAYS) * TAU), s = Math.sin((k / RAYS) * TAU);
      for (let i = 0; i < 7; i++) prof[i] += Math.max(0, -sample(f, cx + c * rays[k] * (i / 7), cy + s * rays[k] * (i / 7))) / RAYS;
    }
    let far = 0;
    for (let k = 0; k < RAYS; k++) far = Math.max(far, rays[k]);
    return { cx, cy, rays, prof, far: far * WIDE + Math.hypot(cx, cy) };
  }

  function setField(k, f) {
    fields[k] = f;
    const s = (shapes[k] = outline(f));
    shapeU.set(s.rays, k * 16);
    shapeU.set(s.prof, k * 16 + 8);
    midU[k * 2] = s.cx; midU[k * 2 + 1] = s.cy;
  }

  const jobs = new Array(KINDS).fill(null);
  const stats = { slices: 0, sliceMs: 0, forced: 0, ahead: 0, draws: 0, aoDraws: 0, failed: false };
  let timer = null, waits = 0;
  function* job(k, data) {
    const f = k < 6 ? yield* shrink(data, 768, (k % 3) * 256, Math.floor(k / 3) * 256, 256, (v) => (v - 180) / 600, k === 5 ? 3 : 1)
      : yield* shrink(data, 1024, ((k - 6) % 2) * 512, Math.floor((k - 6) / 2) * 512, 512, (v) => (v / 255) * 0.24 - 0.16, 3);
    setField(k, f);
    jobs[k] = null;
  }

  /** Note the baked maps that have arrived. The work on them waits for slices. */
  function load() {
    const U = src.U, sand = U.relief.value && U.relief.value.image, hard = U.bmA && U.bmA.value && U.bmA.value.image;
    if (sand && sand.data && sandSrc !== sand.data) {
      sandSrc = sand.data;
      for (let k = 0; k < 6; k++) jobs[k] = job(k, sand.data);
    }
    if (hard && hard.data && hardSrc !== hard.data) {
      hardSrc = hard.data;
      for (let k = 6; k < KINDS; k++) jobs[k] = job(k, hard.data);
    }
  }

  /** Work on the maps for about ms. True once all of them are ready. */
  function slice(ms) {
    const t0 = now();
    let k = 0;
    for (; k < KINDS; k++) {
      while (jobs[k]) {
        jobs[k].next();
        if (now() - t0 >= ms) break;
      }
      if (jobs[k]) break;
    }
    stats.slices++; stats.sliceMs = Math.max(stats.sliceMs, now() - t0);
    return k === KINDS;
  }

  function ahead() {
    timer = null;
    if (!src || api.broken) return;
    try {
      load();
      const done = slice(0.8);
      if (done) stats.ahead = fields.filter(Boolean).length;
      if (!done || ((!sandSrc || (src.U.bmA && !hardSrc)) && ++waits < 400)) later(done ? 150 : 8);
    } catch (e) { fail(e); }
  }
  function later(ms) {
    if (timer != null || typeof global.setTimeout !== 'function') return;
    timer = global.setTimeout(ahead, ms);
    if (timer && timer.unref) timer.unref();
  }

  /** The map of kind k, finished at once if a crater of that kind is already there. */
  function fieldOf(k) {
    if (jobs[k]) {
      stats.forced++;
      while (jobs[k]) jobs[k].next();
    }
    return fields[k];
  }

  // ---------- live craters ----------
  let src = null, active = false, terrain = null, ao = null, tick = 0, since = 0, live = 0, awake = 0, version = 0;
  const pits = new Array(48).fill(null), list = [];
  const box = [1, 1, 0, 0];

  function describe(c, slot) {
    const warp = new Float32Array(WARP + 1);
    for (let i = 0; i <= WARP; i++) {
      const a = (i / WARP) * TAU - Math.PI, wa = c.wa || 0;
      warp[i] = 1 / (1 + wa * Math.sin(2 * a + (c.w1 || 0)) + 0.6 * wa * Math.sin(3 * a + (c.w2 || 0)));
    }
    return place({ c, slot, x: 0, z: 0, r: 0, cs: 1, sn: 0, st: 1, reach: 0, reach2: 0, warp, amp: 0, open: 0, want: 0, cuts: 0, d: 0, cut: 0,
      hard: c.kind >= 6, paved: c.kind === 9, gain: c.kind === 9 ? PAVED : c.kind >= 6 ? HARD : 1, f: fields[c.kind],
      old: false, raw: false, grid: null, gridF: null, gridCut: 0, gridCuts: 0, gridK: 1, moved: false });
  }

  /** c.drawn, when set, is the frame the crater is drawn in, and cutData is in that frame too. */
  function place(p) {
    const q = p.c.drawn || p.c;
    p.x = q.x; p.z = q.z; p.r = q.r; p.cs = q.c; p.sn = q.s; p.st = q.st;
    p.reach = q.r * Math.max(1, q.st) * (1 + 1.6 * (p.c.wa || 0)) * 0.93;
    p.reach2 = p.reach * p.reach;
    p.gridK = (GRID - 1) / (2 * p.reach);
    p.gridF = null; p.moved = true;
    return p;
  }
  function displaced(p) {
    const q = p.c.drawn || p.c;
    return p.x !== q.x || p.z !== q.z || p.r !== q.r || p.cs !== q.c || p.sn !== q.s || p.st !== q.st;
  }

  function sync() {
    const { spots, turn, cutData, U, mesh, MAX, LIFE, V, CUTS } = src;
    const time = U.time.value, laid = U.laid.value;
    live = 0; list.length = 0;
    box[0] = box[1] = 1e9; box[2] = box[3] = -1e9;
    for (let n = 0; n < MAX; n++) {
      const c = spots[n];
      if (!c || !mesh.visible) { if (pits[n]) (pits[n] = null), version++; continue; }
      let p = pits[n];
      if (!p || p.c !== c) { p = pits[n] = describe(c, n); version++; if (time - c.t > 0.25) { p.old = true; restored = true; } }
      if (displaced(p)) { place(p); version++; }
      p.f = fields[c.kind] && !jobs[c.kind] ? fields[c.kind] : fieldOf(c.kind);
      const t = time - c.t, up = sm(0, 0.25, t);
      const age = Math.max(clamp(t / LIFE, 0, 1), 1 - sm(0, 12, MAX - (laid - c.n)));
      const left = (1 - sm(0.35, 1, age)) * up * turn[n * V * 4 + 3];
      const worn = clamp(left * 1.25 - 0.1 * (1 - left), 0, 1) * sm(0, 0.3, left);
      const amp = p.f ? ((p.hard ? 0.5 : 0.35) + (p.hard ? 0.5 : 0.65) * left) * up * worn * p.r * p.gain : 0;
      let cut = 0;
      const cuts = Math.min(CUTS, c.over.length);
      for (let i = 0; i < cuts; i++) cut += cutData[(n * CUTS + i) * 4 + 3] + cutData[(n * CUTS + i) * 4] * 0.37;
      if (Math.abs(amp - p.amp) > 1e-4 || cuts !== p.cuts || cut !== p.cut) { p.amp = amp; p.cuts = cuts; p.cut = cut; version++; }
      if (amp <= 0) { p.amp = 0; p.open = 0; p.foot = 0; continue; }
      p.want = 0;
      list.push(p);
      live++;
      if (p.x - p.reach < box[0]) box[0] = p.x - p.reach;
      if (p.z - p.reach < box[1]) box[1] = p.z - p.reach;
      if (p.x + p.reach > box[2]) box[2] = p.x + p.reach;
      if (p.z + p.reach > box[3]) box[3] = p.z + p.reach;
    }
  }

  function pitAt(p, x, z) {
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz > p.reach2) return 0;
    const c = p.c, lu = (dx * p.cs + dz * p.sn) / (p.r * p.st), lw = ((-dx * p.sn + dz * p.cs) / p.r) * c.mir;
    if (lu * lu + lw * lw > 1.1) return 0;
    if (p.amp === 0) return 0;
    let k = 1;
    if (c.wa) {
      const a = ((Math.atan2(lw, lu) + Math.PI) / TAU) * WARP, i = Math.min(WARP - 1, a | 0);
      k = p.warp[i] + (p.warp[i + 1] - p.warp[i]) * (a - i);
    }
    const u = lu * k, w = lw * k;
    if (u * u + w * w > 0.85) return 0;
    let h = sample(p.f, u, w);
    if (h === 0 || p.amp <= 0) return 0;
    if (h > 0 && !p.raw) h = (SPOIL * Math.tanh((h * p.amp * CRUSH) / SPOIL)) / p.amp;
    if (p.cuts) {
      const cd = src.cutData;
      for (let j = 0; j < p.cuts; j++) {
        const o = (p.slot * src.CUTS + j) * 4;
        if (cd[o + 3] <= 0) break;
        const ex = u - cd[o], ez = w - cd[o + 1], e = Math.sqrt(ex * ex + ez * ez) / cd[o + 2];
        h *= 1 - cd[o + 3] * (1 - sm(0.8, 1.45, e));
      }
    }
    return h * p.amp;
  }

  /** Height of the drawn craters over the terrain at (x, z), as a hull bears on it. */
  function at(x, z) {
    if (!active || !live || x < box[0] || x > box[2] || z < box[1] || z > box[3]) return 0;
    let h = 0, low = 0, high = 0;
    for (let i = 0; i < live; i++) {
      const e = pitAt(list[i], x, z);
      h += e;
      if (e < low) low = e; else if (e > high) high = e;
    }
    return h < low ? low : h > high ? high : h;
  }

  /** The same crater laid out flat in world axes, once, for the many points a hull asks for. */
  const GRID = 33;
  const grids = [];
  const TH = new Float32Array(257);
  for (let i = 0; i <= 256; i++) TH[i] = SPOIL * Math.tanh(i / 64);
  function lay(p) {
    const g = p.grid || (p.grid = grids[p.slot] || (grids[p.slot] = new Float32Array(GRID * GRID)));
    const amp = p.amp;
    p.amp = 1; p.raw = true;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) g[j * GRID + i] = pitAt(p, p.x - p.reach + i / p.gridK, p.z - p.reach + j / p.gridK);
    p.amp = amp; p.raw = false;
    p.gridF = p.f; p.gridCut = p.cut; p.gridCuts = p.cuts;
  }
  function gridAt(p, x, z) {
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz > p.reach2) return 0;
    const u = (dx + p.reach) * p.gridK, w = (dz + p.reach) * p.gridK, i = u | 0, j = w | 0, a = j * GRID + i, fu = u - i, fw = w - j, g = p.grid;
    const t = g[a] + (g[a + 1] - g[a]) * fu, b = g[a + GRID] + (g[a + GRID + 1] - g[a + GRID]) * fu, h = (t + (b - t) * fw) * p.amp;
    if (h <= 0) return h;
    const k = (h * CRUSH * 64) / SPOIL;
    if (k >= 256) return SPOIL;
    const n = k | 0;
    return TH[n] + (TH[n + 1] - TH[n]) * (k - n);
  }

  const near = [];
  let nearN = 0, apron = null;
  function gather(x, z, r) {
    nearN = 0;
    if (!live || x + r < box[0] || x - r > box[2] || z + r < box[1] || z - r > box[3]) return 0;
    for (let i = 0; i < live; i++) {
      const p = list[i], dx = x - p.x, dz = z - p.z, e = p.reach + r;
      if (dx * dx + dz * dz < e * e) {
        if (p.gridF !== p.f || p.gridCut !== p.cut || p.gridCuts !== p.cuts) lay(p);
        near[nearN++] = p;
      }
    }
    return nearN;
  }
  function nearAt(x, z) {
    let h = 0, low = 0, high = 0;
    for (let i = 0; i < nearN; i++) {
      const e = gridAt(near[i], x, z);
      h += e;
      if (e < low) low = e; else if (e > high) high = e;
    }
    h = h < low ? low : h > high ? high : h;
    if (h !== 0 && apron && terrain && apron(x, z) > terrain.heightAt(x, z) + 0.03) return 0;
    return h;
  }

  // ---------- support ----------
  const RUN = 9, TILTS = 9;
  const run = new Float64Array(RUN), along = new Float64Array(RUN), rise = new Float64Array(RUN), lifts = new Float64Array(TILTS), gaps = new Float64Array(RUN);
  for (let i = 0; i < RUN; i++) { const q = (2 * i) / (RUN - 1) - 1; rise[i] = 0.12 * q * q * q * q; }
  const EX = new Float64Array(512);
  for (let i = 0; i < 512; i++) EX[i] = Math.exp(-i / 32);
  const LOG = new Float64Array(RUN * 50 + 2);
  for (let i = 1; i < LOG.length; i++) LOG[i] = Math.log(i / (50 * RUN));
  const ex = (v) => (v < 16 ? EX[(v * 32) | 0] : 0);

  function state(v) {
    const info = v.info || {}, len = info.len || 7, type = v.u && v.u.type;
    const g = info.grip || [-len * 0.35, len * 0.35], light = type === 'trike' || type === 'quad' || len < 5.6;
    return {
      mid: -(g[0] + g[1]) / 2, reach: Math.max(1, (g[1] - g[0]) / 2 + (light ? 0.2 : 0.3)), wide: Math.max(0.7, info.tread || len / 6),
      // Long tracks span a short crater; light hulls follow the ground under their ends.
      bridge: 0.1, light,
      w: TAU * 1.45 * clamp(Math.sqrt(7 / len), 0.85, 1.3),
      x: 0, z: 0, h: 0, vx: 0, vz: 0, spin: 0, seen: -9, ver: -1, far: false, fresh: true, rest: false, on: false, hold: 1, born: tick,
      at: [0, 0, 0], rate: [0, 0, 0], want: [0, 0, 0], y: 0, pitch: 0, roll: 0, cam: [0, 0, 0],
    };
  }

  const side = [0, 0];
  function track(s) {
    let sum = 0, mom = 0, aa = 0, ws = 0, lo = 0;
    for (let i = 0; i < RUN; i++) if (run[i] < lo) lo = run[i];
    const lip = 0.2 + 2.8 * (1 - sm(0.05, 0.3, -lo));
    for (let i = 0; i < RUN; i++) {
      const q = (s.light ? 0.6 + rise[i] * 4 : 1) * (run[i] > 0 ? 1 + lip * sm(0, 0.08, run[i]) : 1 - 0.2 * run[i]);
      sum += run[i] * q; mom += run[i] * q * along[i]; aa += q * along[i] * along[i]; ws += q;
      run[i] -= rise[i];
    }
    const k0 = mom / aa, y0 = sum / ws;
    const soft = 0.04, span = 0.28, dk = (2 * span) / (TILTS - 1);
    let best = 1e9;
    // A crater shorter than the run of the track is spanned; one about as long lets the hull in.
    const b = s.bridge + (1 - s.bridge) * (s.light ? 0.1 : 0.85) * (1 - sm(0.42, 0.58, s.wide0 / s.reach));
    for (let t = 0; t < TILTS; t++) {
      const k = k0 - span + t * dk;
      let top = -1e9;
      for (let i = 0; i < RUN; i++) { const e = (gaps[i] = run[i] - k * along[i]); if (e > top) top = e; }
      if (top > best + 0.45) { lifts[t] = top; continue; }
      let w = 0;
      for (let i = 0; i < RUN; i++) { const e = (top - gaps[i]) * 800; if (e < 512) w += EX[e | 0]; }
      const l = top + soft * LOG[(w * 50) | 0];
      lifts[t] = l;
      if (l < best) best = l;
    }
    let w = 0, ks = 0;
    for (let t = 0; t < TILTS; t++) {
      const e = ex((lifts[t] - best) / 0.025);
      w += e; ks += e * (k0 - span + t * dk);
    }
    const k = ks / w;
    let top = -1e9;
    for (let i = 0; i < RUN; i++) { const e = run[i] - k * along[i]; if (e > top) top = e; }
    side[0] = y0 + (top - y0) * b;
    side[1] = k0 + (k - k0) * Math.max(b, s.light ? 0.12 : 0.2);
  }

  function fit(s, x, z, heading, o) {
    if (!nearN) { o[0] = o[1] = o[2] = 0; return; }
    const c = Math.cos(heading), sn = Math.sin(heading), rx = -sn * s.wide, rz = c * s.wide;
    for (let i = 0; i < RUN; i++) along[i] = s.reach * ((2 * i) / (RUN - 1) - 1);
    let w0 = 0, ws0 = 0;
    for (let i = 0; i < nearN; i++) {
      const p = near[i], dx = x - p.x, dz = z - p.z, e = p.reach + s.reach + s.wide, q = p.amp * Math.max(0, 1 - (dx * dx + dz * dz) / (e * e));
      w0 += q * p.r * 0.42; ws0 += q;
    }
    s.wide0 = ws0 > 0 ? w0 / ws0 : 2;
    let any = false;
    let yr = 0, kr = 0, yl = 0, kl = 0;
    for (let t = 0; t < 2; t++) {
      const sg = t ? -1 : 1;
      let hit = false;
      for (let i = 0; i < RUN; i++) {
        const a = s.mid + along[i];
        const px = x + c * a, pz = z + sn * a, e = nearAt(px + rx * sg, pz + rz * sg), m = nearAt(px + rx * sg * 0.4, pz + rz * sg * 0.4);
        // The loose wall under a straddling track gives way toward the bowl.
        const give = m < e && m < 0 ? (m - Math.min(e, 0)) * 0.9 : m > e && m > 0 ? (m - Math.max(e, 0)) * 0.9 : 0;
        run[i] = e + give;
        if (run[i] !== 0) hit = true;
      }
      if (!hit) continue;
      any = true;
      track(s);
      if (t) (yl = side[0]), (kl = side[1]); else (yr = side[0]), (kr = side[1]);
    }
    if (!any) { o[0] = o[1] = o[2] = 0; return; }
    const kp = 0.25 * Math.tanh((kr + kl) / 0.45), kr2 = 0.25 * Math.tanh((yr - yl) / (0.4 * s.wide));
    o[0] = (yr + yl) / 2 - kp * s.mid;
    o[1] = Math.atan(kp);
    o[2] = Math.atan(kr2 * Math.cos(o[1]));
  }

  /** Exact step of the sprung hull toward a target that moved evenly over the frame. */
  function spring(s, goal, dt, w) {
    const k = DAMP * w, wd = RING * w, lag = (2 * DAMP) / w;
    const decay = Math.exp(-k * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt) / wd;
    let left = 0;
    for (let i = 0; i < 3; i++) {
      const r = (goal[i] - s.want[i]) / dt, e = s.at[i] - s.want[i] + r * lag, ev = s.rate[i] - r;
      const b = ev + k * e;
      s.at[i] = goal[i] - r * lag + decay * (e * c + b * sn);
      s.rate[i] = r + decay * (ev * c - (k * ev + w * w * e) * sn);
      s.want[i] = goal[i];
      left += Math.abs(goal[i] - s.at[i]) + Math.abs(s.rate[i]);
    }
    return left;
  }

  const goal = [0, 0, 0];
  function snap(s) {
    for (let i = 0; i < 3; i++) { s.at[i] = s.want[i] = goal[i]; s.rate[i] = 0; s.cam[i] = goal[i]; }
    s.vx = s.vz = s.spin = 0;
  }
  function publish(s) {
    s.y = s.at[0]; s.pitch = s.at[1]; s.roll = s.at[2];
    s.on = s.y !== 0 || s.pitch !== 0 || s.roll !== 0;
    if (s.on) awake = 2;
  }

  function occupy() {
    for (let i = 0; i < nearN; i++) near[i].want = 1;
  }

  function advance(s, dt, x, z, h) {
    const dx = x - s.x, dz = z - s.z, jumped = s.fresh || dx * dx + dz * dz > TELEPORT * TELEPORT;
    const reach = Math.abs(s.mid) + s.reach + s.wide + 0.5;
    const dh = h - s.h, turn = dh > -3.1 && dh < 3.1 ? dh : Math.atan2(Math.sin(dh), Math.cos(dh));
    if (jumped) {
      gather(x, z, reach);
      fit(s, x, z, h, goal);
      for (let i = 0; i < 3; i++) goal[i] *= s.hold;
      snap(s);
      s.fresh = false; s.rest = true;
    } else {
      const still = dx === 0 && dz === 0 && turn === 0;
      if (still && s.rest && s.ver === version) { if (s.on) gather(x, z, reach); return; }
      if (!(dt > 0)) { gather(x, z, reach); return; }
      dt = Math.min(dt, 0.25);
      const kv = 1 - Math.exp(-14 * dt);
      s.vx += (dx / dt - s.vx) * kv; s.vz += (dz / dt - s.vz) * kv; s.spin += (turn / dt - s.spin) * kv;
      const pace = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
      const w = Math.max(s.w, pace * 1.4), lead = (1.3 * DAMP) / w;
      gather(x + s.vx * lead, z + s.vz * lead, reach + pace * lead);
      if (!nearN && !s.on) { s.x = x; s.z = z; s.h = h; s.ver = version; s.rest = still && pace < 0.01; return; }
      if (s.far && !still && (tick + s.born) % 3 !== 0 && s.ver >= 0 && s.hold === 1) {
        for (let i = 0; i < 3; i++) goal[i] = s.want[i];
      } else {
        fit(s, x + s.vx * lead, z + s.vz * lead, h + s.spin * lead, goal);
        for (let i = 0; i < 3; i++) goal[i] *= s.hold;
      }
      const left = spring(s, goal, dt, w);
      s.rest = false;
      if (still && left < 3e-4 && pace < 0.01) {
        snap(s);
        s.rest = true;
      } else if (!still && left < 3e-4 && goal[0] === 0 && goal[1] === 0 && goal[2] === 0) {
        for (let i = 0; i < 3; i++) s.at[i] = s.want[i] = s.rate[i] = s.cam[i] = 0;
      }
      const kc = 1 - Math.exp(-9 * dt);
      for (let i = 0; i < 3; i++) s.cam[i] += (s.at[i] - s.cam[i]) * kc;
    }
    s.x = x; s.z = z; s.h = h; s.ver = version;
    publish(s);
  }

  function laidUnder(s, x, z) {
    for (let i = 0; i < live; i++) {
      const p = list[i], e = p.reach + s.reach + s.wide;
      if (p.old && (x - p.x) ** 2 + (z - p.z) ** 2 < e * e) return true;
    }
    return false;
  }

  function hull(v, dt, x, z) {
    if (!active) return;
    let s = v.craterRide;
    if (!live && (!s || !s.on)) {
      if (s) { s.x = x; s.z = z; s.h = v.hull; s.seen = tick; s.fresh = false; s.rest = true; s.ver = version; s.vx = s.vz = s.spin = 0; s.want[0] = s.want[1] = s.want[2] = 0; }
      else { s = v.craterRide = state(v); s.x = x; s.z = z; s.h = v.hull; s.seen = tick; s.fresh = false; s.rest = true; s.ver = version; }
      if (since < 2) hulls.push(v);
      return;
    }
    try {
      if (!s) s = v.craterRide = state(v);
      else if (tick - s.seen > 3) s.fresh = true;
      s.seen = tick;
      // js/fp/worm.js carry() sets v.sunk on the hull it holds in quicksand.
      const held = (v.sunk && v.sunk.k > 0) || (v.drive && v.drive.transit === 'air') || v.indoors ? 0 : 1;
      if (held !== s.hold) {
        s.hold = s.fresh || Math.abs(held - s.hold) <= dt * 2 ? held : s.hold + Math.sign(held - s.hold) * dt * 2;
        s.ver = -1;
      }
      apron = v.apron || null;
      if (apron) s.ver = -1;
      // Craters laid down again just after the view opened find the hulls already in them.
      if (!s.fresh && restored && s.ver !== version && laidUnder(s, x, z)) s.fresh = true;
      s.far = !!eye && (x - eye.x) ** 2 + (z - eye.z) ** 2 > 3600;
      advance(s, dt, x, z, v.hull);
      apron = null;
      if (since < 2 && !laidLate) hulls.push(v);
      if (!s.on) return;
      if (!Number.isFinite(s.y + s.pitch + s.roll)) throw new Error('crater ride diverged');
      occupy();
      const o = v.obj;
      o.position.y += s.y;
      o.rotation.x += s.pitch;
      o.rotation.z += s.roll;
    } catch (e) { fail(e); }
  }

  // ---------- the driver's eye ----------
  const cab = { nod: 0, lean: 0, pitch: 0 };

  function camera(v, cam, mode, zoom, look) {
    cab.nod = cab.lean = cab.pitch = 0;
    const s = v.craterRide;
    if (!active || !s || !s.on) return cab;
    try {
      const rel = look - v.hull, c = Math.cos(rel), sn = Math.sin(rel);
      const calm = 1 / Math.pow(Math.max(1, zoom || 1), 1.5);
      const p = cam.position, r = cam.rotation;
      if (mode === 'chase') {
        const vp = s.cam[1] * c + s.cam[2] * sn, vr = s.cam[2] * c - s.cam[1] * sn;
        // The hull is seen to drop away from the eye, which follows a little later.
        p.y += 0.3 * s.cam[0] - s.y;
        r.x += 0.6 * vp * calm;
        r.z += 0.6 * vr * calm;
        p.y = Math.max(p.y, terrain.heightAt(p.x, p.z) + 1.2);
      } else {
        const vp = s.pitch * c + s.roll * sn, vr = s.roll * c - s.pitch * sn;
        const cabin = mode === 'cabin';
        cab.pitch = (cabin ? 0.9 : 0.75) * vp * calm;
        r.x += cab.pitch;
        r.z += (cabin ? 0.85 : 0.7) * vr * calm;
        // The compartment goes with the hull, the driver's head lagging a little.
        cab.nod = cab.pitch - 0.1 * vp * calm;
        cab.lean = 0.9 * vr * calm;
        p.y = Math.max(p.y, terrain.heightAt(p.x, p.z) + 0.8);
      }
      cam.updateMatrixWorld();
    } catch (e) { fail(e); cab.nod = cab.lean = cab.pitch = 0; }
    return cab;
  }

  // ---------- wrecks ----------
  function wreck(r) {
    if (!active || !r || r.man) return;
    const v = r.v, s = v.craterRide;
    if (!s || !s.on || tick - s.seen > 3) return;
    r.craterRide = [s.y, s.pitch, s.roll];
    s.vx = s.vz = s.spin = 0;
    s.ver = -1;
  }

  /** Ground for the wreck's loose pieces. */
  function ground(x, z) {
    return terrain.heightAt(x, z) + at(x, z);
  }

  function wrecks(remains, dt) {
    if (!active) return;
    try {
      for (let i = 0; i < remains.length; i++) {
        const r = remains[i];
        if (r.man) continue;
        const v = r.v, o = v.obj;
        let s = v.craterRide, had = r.craterRide;
        if (!had) {
          if (!live) continue;
          if (!s || !r.craterSeen) {
            s = v.craterRide = state(v);
            r.craterSeen = true;
            if (!r.restored) { s.fresh = false; s.rest = true; s.x = o.position.x; s.z = o.position.z; s.h = v.hull; s.ver = -1; }
          }
        } else r.craterSeen = true;
        if (!s) s = v.craterRide = state(v);
        if (!live && !had) continue;
        if (restored && s.ver !== version && laidUnder(s, o.position.x, o.position.z)) s.fresh = true;
        s.hold = 1;
        apron = null;
        advance(s, dt, o.position.x, o.position.z, v.hull);
        if (s.on) occupy();
        if (!had) {
          if (!s.on) continue;
          had = r.craterRide = [0, 0, 0];
        }
        const dy = s.y - had[0], dp = s.pitch - had[1], dr = s.roll - had[2];
        if (dy === 0 && dp === 0 && dr === 0) continue;
        had[0] = s.y; had[1] = s.pitch; had[2] = s.roll;
        r.y += dy;
        o.position.y += dy;
        o.rotation.x += dp;
        o.rotation.z += dr;
        const S = r.scorch;
        if (S && S.rest) { S.rest.y += dy; S.rest.x += dp; S.rest.z += dr; }
        if (o.stood) { o.stood.y += dy; o.stood.x += dp; o.stood.z += dr; }
        if (r.spots) for (let k = 0; k < r.spots.length; k++) r.spots[k].y += dy;
        if (S && !S.moving && S.su && S.su.scInv) { o.updateMatrixWorld(true); S.su.scInv.value.copy(o.matrixWorld).invert(); }
        if (!s.on) r.craterRide = null;
      }
    } catch (e) { fail(e); }
  }

  /** Keep the pose js/fp/aftermath.js remembers on undisturbed ground. */
  function forget(r, pose) {
    const c = r.craterRide;
    if (!c || !pose) return pose;
    pose.y -= c[0]; pose.rx -= c[1]; pose.rz -= c[2];
    return pose;
  }

  // ---------- depth of the bowls ----------
  const shapeU = new Float32Array(KINDS * 16), midU = new Float32Array(KINDS * 2);
  let openN = 0;
  const G = {
    uCrA: { value: new Float32Array(BOWLS * 4) },
    uCrB: { value: new Float32Array(BOWLS * 4) },
    uCrC: { value: new Float32Array(BOWLS * 4) },
    uCrD: { value: new Float32Array(BOWLS * 4) },
    // The inset draws the same ground from overhead, where the bowls stay shut.
    uCrN: { get value() { return src && src.U.overhead && src.U.overhead.value > 0.5 ? 0 : openN; }, set value(n) { openN = n; } },
    uCrShape: { value: shapeU },
    uCrMid: { value: midU },
  };
  const VERT = 'attribute vec2 crSeen; varying vec3 vCrW; varying vec4 vCrP; varying float vCrK;\nvoid main(){\n' +
    '  vCrW = position; vCrK = crSeen.y; vCrP = vec4(projectionMatrix[3][2], max(projectionMatrix[1][1] * 0.7002, 1.0), projectionMatrix[3][3], crSeen.x);\n' +
    '  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);\n}';
  const FRAG = 'uniform vec4 uCrA[8], uCrB[8], uCrC[8], uCrD[8], uCrShape[40];\nuniform vec2 uCrMid[10];\nuniform float uCrN;\nvarying vec3 vCrW; varying vec4 vCrP; varying float vCrK;\nint crK = 0;\n' +
    "float crPick(int b, int i){ return uCrShape[b + i / 4][i - (i / 4) * 4]; }\nfloat crBowl(vec2 p){\n  float deep = 0.0;\n  for (int i = 0; i < 8; i++) {\n    if (float(i) >= uCrN) break;\n    if (mod(floor(float(crK) / exp2(float(i)) + 0.001), 2.0) < 0.5) continue;\n    vec4 A = uCrA[i], B = uCrB[i], C = uCrC[i], E = uCrD[i];\n    vec2 o = p - A.xy;\n    if (dot(o, o) > E.x) continue;\n    vec2 l = vec2((o.x * B.x + o.y * B.y) * B.z, (o.y * B.x - o.x * B.y) * B.w) * A.z;\n    float a = atan(l.y, l.x + 1e-6);\n    l /= 1.0 + C.z * sin(2.0 * a + C.x) + 0.6 * C.z * sin(3.0 * a + C.y);\n    int k = int(C.w + 0.5);\n    l -= uCrMid[k];\n    float q = mod(atan(l.y, l.x + 1e-6), 6.2831853) * 1.2732395;\n    int j = int(floor(q));\n    float R = mix(crPick(k * 4, j - (j / 8) * 8), crPick(k * 4, j + 1 - ((j + 1) / 8) * 8), q - float(j));\n    float e = length(l) / (R * " + WIDE.toFixed(2) + ");\n    if (e >= 1.0) continue;\n    float f = e * 7.0;\n    int m = int(min(floor(f), 6.0));\n    deep = max(deep, mix(crPick(k * 4 + 2, m), crPick(k * 4 + 2, m + 1), f - float(m)) * A.w);\n  }\n  return deep;\n}\n" +
    'void main(){\n' +
    '  vec3 w = vCrW, to = cameraPosition - w;\n' +
    '  float l = length(to), up = to.y / l;\n' +
    '  if (uCrN < 0.5 || vCrP.z > 0.5 || vCrP.w < 0.5 || up <= 0.01) discard;\n' +
    '  crK = int(vCrK + 0.5);\n  float d0 = crBowl(w.xz);\n' +
    '  if (d0 <= 0.0) discard;\n' +
    '  vec2 ray = -to.xz / l / max(up, 0.3) * (1.0 - smoothstep(40.0, 80.0, l / vCrP.y));\n' +
    '  float lo = 0.0, hi = 1.6, gl = d0, gh = 0.0;\n' +
    '  for (int i = 1; i <= 8; i++) {\n' +
    '    float h = float(i) * 0.2, g = crBowl(w.xz + ray * h) - h;\n' +
    '    if (g <= 0.0) { hi = h; gh = g; break; }\n' +
    '    lo = h; gl = g;\n' +
    '  }\n' +
    '  float h = mix(lo, hi, gl / max(gl - gh, 1e-4));\n' +
    // A little to spare, so that the links of the tracks are not cut.
    '  float s = 1.0 + (h + ' + SPARE + ' * smoothstep(0.0, 0.1, h)) / to.y;\n' +
    '  gl_FragColor = vec4(0.0);\n' +
    '  gl_FragDepth = clamp(gl_FragCoord.z + 0.5 * vCrP.x * (1.0 / s - 1.0) * gl_FragCoord.w, 0.0, 1.0);\n}';

  const CELL = 10, NV = (CELL + 1) * (CELL + 1), NI = CELL * CELL * 6, EARLY = -0.625, LATE = -0.5;
  let punch = null, home = null, order = null, checked = null, rehearsed = 0, read = null, readOf = null;
  const slots = new Array(BOWLS).fill(null), seenAt = new Float64Array(BOWLS * 3).fill(NaN);

  function makePunch(THREE) {
    const geo = new THREE.BufferGeometry(), idx = new Uint16Array(NI * BOWLS + 3);
    const pos = new THREE.BufferAttribute(new Float32Array(NV * BOWLS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const seen = new THREE.BufferAttribute(new Float32Array(NV * BOWLS * 2), 2).setUsage(THREE.DynamicDrawUsage);
    let n = 0;
    for (let b = 0; b < BOWLS; b++) for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) {
      const k = b * NV + j * (CELL + 1) + i;
      idx[n++] = k; idx[n++] = k + CELL + 1; idx[n++] = k + 1;
      idx[n++] = k + CELL + 1; idx[n++] = k + CELL + 2; idx[n++] = k + 1;
    }
    geo.setAttribute('position', pos);
    geo.setAttribute('crSeen', seen);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(NI * BOWLS, 3);
    const mat = new THREE.ShaderMaterial({
      name: 'crater-ride', uniforms: G, vertexShader: VERT, fragmentShader: FRAG,
      colorWrite: false, depthWrite: true, depthTest: true, depthFunc: THREE.AlwaysDepth, side: THREE.FrontSide,
    });
    mat.customProgramCacheKey = () => 'fp-crater-ride';
    const m = new THREE.Mesh(geo, mat);
    m.name = 'crater-ride';
    m.frustumCulled = false; m.castShadow = m.receiveShadow = false;
    m.matrixAutoUpdate = false; m.visible = false;
    m.raycast = () => {};
    Object.defineProperty(m, 'renderOrder', { configurable: true, get: () => (order && order.was < -3 ? -3.5 : LATE), set() {} });
    m.onBeforeRender = (r, scene, cam, g, used) => {
      if (D.FPPrelink && D.FPPrelink.walking) return;
      try {
        const over = used !== mat;
        if (over && (!scene || !scene.overrideMaterial)) { g.setDrawRange(0, 0); return; }
        const k = G.uCrN.value;
        if (k > 0 && !api.mute) {
          const e = cam.matrixWorld.elements;
          sight(e[12], e[13], e[14], k);
          g.setDrawRange(0, k * NI);
          stats.draws++;
        } else g.setDrawRange(NI * BOWLS, 3);
        // The occlusion pass draws everything with a material of its own.
        if (over) {
          if (k > 0 && !api.mute) { r.renderBufferDirect(cam, null, g, mat, m, null); sound(r); stats.aoDraws++; }
          g.setDrawRange(0, 0);
        }
      } catch (e) { g.setDrawRange(0, 0); fail(e); }
    };
    m.onAfterRender = (r, scene, cam, g, used) => {
      if (D.FPPrelink && D.FPPrelink.walking) return;
      try {
        if (used === mat) { sound(r); }
      } catch (e) { fail(e); }
      if (punch) g.setDrawRange(NI * BOWLS, 3);
    };
    return m;
  }

  /** A failed link leaves the terrain as it was and ends the ride. */
  function sound(r) {
    const p = r.properties && r.properties.get(punch.material).currentProgram;
    if (!p || p === checked) return;
    if (p.isReady && !p.isReady()) return;
    if (p.getUniforms) p.getUniforms();
    let ok = !(p.diagnostics && p.diagnostics.runnable === false);
    if (ok && r.debug && r.debug.checkShaderErrors === false && p.program) {
      const gl = r.getContext();
      ok = gl.isContextLost() || gl.getProgramParameter(p.program, gl.LINK_STATUS) !== false;
    }
    checked = p;
    if (!ok) { stats.failed = true; fail(new Error('crater ride shader failed')); }
  }

  /** Draw the ground before the opened bowls, and let js/fp/worm.js draw it earlier still. */
  function hold(mesh) {
    if (order && order.mesh === mesh) return;
    release();
    if (!mesh) return;
    const o = { mesh, was: mesh.renderOrder || 0, kept: 0 };
    Object.defineProperty(mesh, 'renderOrder', {
      configurable: true, enumerable: true,
      get: () => (openN > 0 && !api.mute && o.was > EARLY ? EARLY : o.was),
      set(v) {
        if (v === EARLY) { o.was = o.kept; return; }
        if (o.was > EARLY) o.kept = o.was;
        o.was = v;
      },
    });
    o.kept = o.was > EARLY ? o.was : 0;
    order = o;
  }
  function release() {
    if (!order) return;
    const o = order;
    order = null;
    Object.defineProperty(o.mesh, 'renderOrder', { configurable: true, enumerable: true, writable: true, value: o.was });
  }

  function occlusion(pass) {
    ao = pass;
    if (!pass || pass.craterRide || !pass.overrideVisibility) return;
    pass.craterRide = true;
    const hide = pass.overrideVisibility, show = pass.restoreVisibility;
    let lent = false;
    pass.overrideVisibility = function () {
      const out = hide.apply(this, arguments);
      try {
        if (punch && openN > 0 && terrain && terrain.group && home && !home.visible && punch.parent === home) {
          terrain.group.add(punch);
          punch.updateMatrixWorld(true);
          lent = true;
        }
      } catch (e) { fail(e); }
      return out;
    };
    pass.restoreVisibility = function () {
      if (lent) { lent = false; if (punch && home) home.add(punch); }
      return show.apply(this, arguments);
    };
  }

  function reader(land) {
    const geo = land.mesh && land.mesh.geometry;
    if (!geo || !geo.parameters || !geo.attributes.position || !geo.parameters.widthSegments) return (x, z) => land.heightAt(x, z);
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1, cell = geo.parameters.width / (nx - 1), P = geo.attributes.position.array;
    const x0 = P[0], z0 = P[2];
    return (x, z) => {
      const fx = (x - x0) / cell, fz = (z - z0) / cell;
      if (fx < 0 || fz < 0 || fx > nx - 1.001 || fz > ny - 1.001) return land.heightAt(x, z);
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, a = j * nx + i;
      return u + v <= 1 ? P[a * 3 + 1] * (1 - u - v) + P[(a + nx) * 3 + 1] * v + P[(a + 1) * 3 + 1] * u
        : P[(a + nx + 1) * 3 + 1] * (u + v - 1) + P[(a + nx) * 3 + 1] * (1 - u) + P[(a + 1) * 3 + 1] * (1 - v);
    };
  }

  /** Footings stand on the ground and are drawn before the bowls open. */
  let banks = null, banksAt = -1;
  function footings() {
    const m = terrain.group && terrain.group.getObjectByName ? terrain.group.getObjectByName('footing') : null;
    const at = m && m.visible && m.geometry && m.geometry.attributes.position;
    if (!at) { banks = null; return; }
    if (banks && banks.at === at && (banks.v === at.version || tick - banksAt < 30)) return;
    banksAt = tick;
    const map = new Map(), P = at.array;
    for (let i = 0; i < P.length; i += 3) {
      const k = Math.round(P[i]) * 4096 + Math.round(P[i + 2]), y = P[i + 1];
      if (!(map.get(k) >= y)) map.set(k, y);
    }
    banks = { at, v: at.version, map };
    slots.fill(null);
  }
  function top(x, z) {
    const y = read(x, z);
    if (!banks) return y;
    const b = banks.map.get(Math.round(x) * 4096 + Math.round(z));
    return b > y ? b : y;
  }

  const FAN = 7, STEPS = 40, fan = new Float32Array(FAN * STEPS);
  /** The written depth is what gets tested, so ground hidden behind a dune is left shut here. */
  function sight(ex, ey, ez, n) {
    const A = G.uCrA.value, E = G.uCrD.value, P = punch.geometry.attributes.position.array, S = punch.geometry.attributes.crSeen.array;
    let moved = false, looked = false;
    for (let b = 0; b < n; b++) {
      const cx = A[b * 4], cz = A[b * 4 + 1], e = Math.sqrt(E[b * 4]), p = opened[b];
      let mask = 0;
      for (let j = 0; j < n; j++) {
        const x = A[j * 4] - cx, z = A[j * 4 + 1] - cz, w = e * 1.42 + Math.sqrt(E[j * 4]) + 5.5;
        if (x * x + z * z < w * w) mask += 1 << j;
      }
      if (S[b * NV * 2 + 1] !== mask) { for (let v = b * NV; v < (b + 1) * NV; v++) S[v * 2 + 1] = mask; looked = true; }
      if (slots[b] !== p || p.moved) {
        slots[b] = p; p.moved = false;
        for (let j = 0, k = b * NV * 3; j <= CELL; j++) for (let i = 0; i <= CELL; i++, k += 3) {
          const x = cx + ((2 * i) / CELL - 1) * e, z = cz + ((2 * j) / CELL - 1) * e;
          P[k] = x; P[k + 1] = top(x, z); P[k + 2] = z;
        }
        seenAt[b * 3] = NaN;
        moved = true;
      }
      if (Math.abs(seenAt[b * 3] - ex) < 0.15 && Math.abs(seenAt[b * 3 + 1] - ey) < 0.05 && Math.abs(seenAt[b * 3 + 2] - ez) < 0.15) continue;
      seenAt[b * 3] = ex; seenAt[b * 3 + 1] = ey; seenAt[b * 3 + 2] = ez;
      looked = true;
      const dx = cx - ex, dz = cz - ez, d = Math.sqrt(dx * dx + dz * dz);
      if (d < e * 1.15) { for (let v = b * NV; v < (b + 1) * NV; v++) S[v * 2] = 1; continue; }
      const mid = Math.atan2(dz, dx), half = Math.asin(Math.min(1, (e * 1.1) / d)), far = d + e * 1.5, ds = far / STEPS;
      for (let f = 0; f < FAN; f++) {
        const a = mid + ((2 * f) / (FAN - 1) - 1) * half, ux = Math.cos(a), uz = Math.sin(a);
        let hi = -1e9;
        for (let s = 0; s < STEPS; s++) {
          fan[f * STEPS + s] = hi;
          const t = (s + 1) * ds, k = (top(ex + ux * t, ez + uz * t) - ey) / t;
          if (k > hi) hi = k;
        }
      }
      for (let v = b * NV; v < (b + 1) * NV; v++) {
        const x = P[v * 3] - ex, z = P[v * 3 + 2] - ez, t = Math.sqrt(x * x + z * z);
        let a = Math.atan2(z, x) - mid;
        if (a > Math.PI) a -= TAU; else if (a < -Math.PI) a += TAU;
        const f = clamp(Math.round(((a / half + 1) / 2) * (FAN - 1)), 0, FAN - 1);
        const s = clamp(Math.floor((t - 0.6) / ds), 0, STEPS - 1);
        const k = (P[v * 3 + 1] + 0.06 - ey) / t;
        S[v * 2] = clamp(0.5 + ((k - fan[f * STEPS + s]) * t) / 0.1, 0, 1);
      }
    }
    if (moved) punch.geometry.attributes.position.needsUpdate = true;
    if (looked) punch.geometry.attributes.crSeen.needsUpdate = true;
  }

  function show() {
    if (!punch) return;
    if (openN > 0 && !api.mute) { punch.visible = true; return; }
    // One empty draw on entering, so that the first crater finds everything linked.
    if (active && rehearsed < 2) {
      rehearsed++;
      punch.visible = true;
      if (checked) rehearsed = 2;
      return;
    }
    punch.visible = false;
  }
  function shut() {
    G.uCrN.value = 0;
    if (punch) { punch.visible = false; if (home && punch.parent !== home) home.add(punch); }
  }

  const opened = [], bySlot = (a, b) => a.slot - b.slot;
  function bowls(dt, eye) {
    opened.length = 0;
    const W = D.FPWorm && D.FPWorm.busy && D.FPWorm.debug ? D.FPWorm.debug().worms : null;
    for (let i = 0; i < live; i++) {
      const p = list[i];
      if (p.paved || p.c.kind === 5) continue;
      p.funnel = false;
      if (W) for (let w = 0; w < W.length; w++) {
        const q = W[w].pit;
        if (q && W[w].group.visible && (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < (q.r * 1.6 + p.reach) ** 2) { p.want = 0; p.open = 0; p.funnel = true; }
      }
      if (p.want) p.open = Math.min(1, p.open + (since < 0.6 || p.old ? 1 : dt * 6 + (p.open === 0 ? 0.5 : 0)));
      else p.open = Math.max(0, p.open - dt * 4);
      if (p.open <= 0) continue;
      p.d = eye ? (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2 : 0;
      opened.push(p);
    }
    if (opened.length > BOWLS) opened.sort((a, b) => a.d - b.d);
    let n = Math.min(BOWLS, opened.length);
    opened.length = n;
    // Men on foot take only the bowls that hulls leave free.
    const foot = api.foot;
    if (foot && foot.pick) {
      foot.pick(list, opened, BOWLS, dt, eye);
      n = Math.min(BOWLS, opened.length);
      opened.length = n;
    }
    opened.sort(bySlot);
    const A = G.uCrA.value, B = G.uCrB.value, C = G.uCrC.value, E = G.uCrD.value;
    for (let i = 0; i < n; i++) {
      const p = opened[i], c = p.c, o = i * 4;
      A[o] = p.x; A[o + 1] = p.z; A[o + 2] = 1 / p.r; A[o + 3] = p.amp * (foot && p.foot > p.open ? p.foot : p.open);
      B[o] = p.cs; B[o + 1] = p.sn; B[o + 2] = 1 / p.st; B[o + 3] = c.mir;
      C[o] = c.w1 || 0; C[o + 1] = c.w2 || 0; C[o + 2] = c.wa || 0; C[o + 3] = c.kind;
      const e = Math.min(p.reach * 0.95, shapes[c.kind].far * p.r * Math.max(1, p.st) * (1 + 1.6 * (c.wa || 0)));
      E[o] = e * e;
    }
    if (n > 0 && punch) footings();
    G.uCrN.value = n;
    show();
  }

  /** Depth of the opened bowl of p at (x, z), as the depth draw writes it, when fully open. */
  function bowlOf(p, x, z, open = 1) {
    const s = shapes[p.c.kind], c = p.c;
    if (!s) return 0;
    const dx = x - p.x, dz = z - p.z;
    let u = (dx * p.cs + dz * p.sn) / (p.r * p.st), w = ((-dx * p.sn + dz * p.cs) / p.r) * c.mir;
    if (c.wa) {
      const a = ((Math.atan2(w, u) + Math.PI) / TAU) * WARP, i = Math.min(WARP - 1, a | 0);
      const k = p.warp[i] + (p.warp[i + 1] - p.warp[i]) * (a - i);
      u *= k; w *= k;
    }
    u -= s.cx; w -= s.cy;
    const q = (((Math.atan2(w, u) + TAU) % TAU) / TAU) * RAYS, j = q | 0;
    const r0 = s.rays[j % RAYS], r1 = s.rays[(j + 1) % RAYS], e = Math.sqrt(u * u + w * w) / ((r0 + (r1 - r0) * (q - j)) * WIDE);
    if (e >= 1) return 0;
    const f = e * 7, m = Math.min(6, f | 0), h = (s.prof[m] + (s.prof[m + 1] - s.prof[m]) * (f - m)) * p.amp * open;
    return h + SPARE * sm(0, 0.1, h);
  }

  // ---------- frame ----------
  const hulls = [];
  let eye = null, restored = false, laidLate = false, laidSeen = 0, remainsList = null;

  function fail(e) {
    if (!api.broken) console.warn('crater ride skipped', e);
    api.broken = true;
    stop();
  }
  function stop() {
    active = false; live = 0; list.length = 0; hulls.length = 0; awake = 0;
    if (api.foot && api.foot.stop) api.foot.stop();
    shut(); release();
    slots.fill(null); banks = null; rehearsed = 0;
    cab.nod = cab.lean = cab.pitch = 0;
    pits.fill(null);
    version++;
    if (remainsList) {
      for (let i = 0; i < remainsList.length; i++) {
        const r = remainsList[i], c = r.craterRide;
        if (!c) continue;
        const o = r.v.obj, S = r.scorch;
        r.y -= c[0]; o.position.y -= c[0]; o.rotation.x -= c[1]; o.rotation.z -= c[2];
        if (S && S.rest) { S.rest.y -= c[0]; S.rest.x -= c[1]; S.rest.z -= c[2]; }
        if (o.stood) { o.stood.y -= c[0]; o.stood.x -= c[1]; o.stood.z -= c[2]; }
        if (r.spots) for (let k = 0; k < r.spots.length; k++) r.spots[k].y -= c[0];
        r.craterRide = null; r.craterSeen = false; r.v.craterRide = null;
      }
    }
    tick += 10;
  }

  /** Lend the craters of the tank view. */
  function attach(api0, group, THREE) {
    try {
      if (!api0 || !api0.live) return;
      src = api0.live;
      pits.fill(null);
      laidSeen = 0;
      if (group) {
        if (!punch && THREE) punch = own(() => makePunch(THREE));
        if (punch) { home = group; group.add(punch); shut(); }
      }
      waits = 0;
      later(0);
    } catch (e) { fail(e); }
  }

  /** Once a frame, before the hulls are seated. `on`: the tank view is up. */
  function frame(on, game, dt, land, cam, remains) {
    if (!on || !src || api.off || api.broken || !game || !land || game.multiplayer || game.replay || game.spectator || game._serverSim) {
      if (active) stop();
      return;
    }
    try {
      if (!active) { active = true; since = 0; laidSeen = 0; restored = laidLate = false; }
      if (terrain !== land || !read || readOf !== (land.mesh && land.mesh.geometry) || since === 0) { terrain = land; readOf = land.mesh && land.mesh.geometry; read = reader(land); slots.fill(null); banks = null; }
      if (!ao) {
        const dbg = D.FP && D.FP.debug && D.FP.debug();
        if (dbg && dbg.ao) { ao = dbg.ao; occlusion(ao); }
      }
      if (punch) hold(land.mesh);
      tick++;
      since += dt;
      eye = cam;
      remainsList = remains || null;
      if (awake > 0) awake--;
      hulls.length = 0;
      load();
      for (let k = 0; k < KINDS; k++) if (jobs[k]) { slice(0.4); break; }
      if (!laidLate) { restored = false; for (let i = 0; i < live; i++) list[i].old = false; }
      laidLate = false;
      const laid = src.U.laid.value;
      laidSeen = laid;
      if (laid === 0 && !live) { openN = 0; return; }
      sync();
    } catch (e) { fail(e); }
  }

  /** Once a frame, after the hulls and before the remains move. */
  function end(remains, dt) {
    if (!active) return;
    try {
      const laid = src.U.laid.value;
      if (laid !== laidSeen) { laidSeen = laid; restored = false; load(); sync(); laidLate = restored; }
      if (laidLate) for (let i = 0; i < hulls.length; i++) {
        const v = hulls[i], s = v.craterRide;
        if (!s || s.seen !== tick || !laidUnder(s, s.x, s.z)) continue;
        const o = v.obj, y0 = o.position.y, p0 = o.rotation.x, r0 = o.rotation.z;
        o.position.y -= s.y; o.rotation.x -= s.pitch; o.rotation.z -= s.roll;
        s.fresh = true; s.ver = version;
        hull(v, dt, s.x, s.z);
        const j = v.jolt && v.jolt.base;
        if (j) { j.y += o.position.y - y0; j.x += o.rotation.x - p0; j.z += o.rotation.z - r0; }
      }
      hulls.length = 0;
    } catch (e) { fail(e); return; }
    wrecks(remains, dt);
    if (!active) return;
    try {
      if (live || (api.foot && api.foot.left && api.foot.left())) bowls(dt, eye);
      else { G.uCrN.value = 0; show(); }
      if (!laidLate && restored) { restored = false; for (let i = 0; i < live; i++) list[i].old = false; }
    } catch (e) { fail(e); }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('craterride') === '0'; } catch (e) { off = false; }
  const api = (D.FPCraterRide = {
    off, broken: false, attach, frame, end, hull, camera, cab, wreck, ground, forget, occlusion, at, G, stats, WIDE, SPARE,
    foot: null,
    /** The craters one by one, for js/fp/cratermen.js. */
    pits: {
      list, box, opened,
      get version() { return version; },
      get since() { return since; },
      get restored() { return restored; },
      get n() { return openN; },
      get decal() { return src ? src.mesh : null; },
      at(p, x, z) {
        if (!p.ghost && (p.gridF !== p.f || p.gridCut !== p.cut || p.gridCuts !== p.cuts)) lay(p);
        return gridAt(p, x, z);
      },
      /** A copy of a crater that men stand in, so that they can rise out of it if it is erased. */
      ghost(p, q) {
        if (p.gridF !== p.f || p.gridCut !== p.cut || p.gridCuts !== p.cuts) lay(p);
        const g = (q && q.grid) || new Float32Array(GRID * GRID);
        if (!q || q.c !== p.c || q.gridF !== p.gridF || q.gridCut !== p.gridCut || q.gridCuts !== p.gridCuts || q.x !== p.x || q.z !== p.z || q.r !== p.r) g.set(p.grid);
        if (q && q.c === p.c && q.ghost && q.gridF === p.gridF && q.gridCut === p.gridCut && q.gridCuts === p.gridCuts && q.x === p.x && q.z === p.z && q.r === p.r) { q.amp = p.amp; q.x = p.x; q.z = p.z; q.r = p.r; q.reach = p.reach; q.reach2 = p.reach2; q.cut = p.cut; q.cuts = p.cuts; q.gridF = p.gridF; q.gridCut = p.gridCut; q.gridCuts = p.gridCuts; q.gridK = p.gridK; q.cs = p.cs; q.sn = p.sn; q.st = p.st; q.f = p.f; q.slot = p.slot; } else q = Object.assign(q || {}, p);
        q.grid = g; q.ghost = true; q.footK = null; q.open = 0; q.want = 0;
        return q;
      },
      deep: bowlOf,
    },
    /** Work on the baked maps for about ms. True once all of them are ready. */
    prepare(ms = 1e9) { if (!src) return false; load(); return slice(ms); },
    get mesh() { return punch; },
    mute: false,
    get on() { return active; },
    get count() { return live; },
    /** The pose a hull would settle in at (x, z). */
    pose(v, x, z, h) {
      const s = state(v), o = [0, 0, 0];
      gather(x, z, Math.abs(s.mid) + s.reach + s.wide + 0.5);
      fit(s, x, z, h, o);
      return { y: o[0], pitch: o[1], roll: o[2] };
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
