/* global Dune2 */
/**
 * Tank tracks in the sand seen from the ornithopter.
 *
 * Every stretch a tank drives is kept as a short piece of a smooth curve and drawn
 * from above into a field of pressed depth, thrown-up berms and churned ground.
 * The flight ground shader reads that field, so the ruts lie in the terrain itself:
 * wind ripples are pressed out, the sun models the walls, and where many vehicles
 * have passed the separate ruts merge into churned sand instead of piling up dark.
 *
 * The field shares the sampler of the spice map (tMap), whose values are copied
 * into a corner of the same texture, so the terrain binds no extra texture.
 * The shared ribbon of js/fp/effects.js is still laid for the tactical inset.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = sat((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  const MAX = 24000;   // stretches kept, each holding both tracks
  const LIFE = 200;    // seconds until the wind has filled a rut
  const STRIDE = 20;   // floats per stretch
  const AW = 4096, AH = 2048;
  const NEAR = { x: 0, y: 0, n: 2048, span: 224 };
  const FAR = { x: 2048, y: 0, n: 1536, span: 768 };
  const SPICE = { x: 3584, y: 0, n: 512 };
  const GUT = 48;      // texels kept clear inside each tile
  const CELL = 4;      // meters per cell of the traffic count

  let seed = 0x7a11c5;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // ---------- shared shape ----------
  /** How much of a rut is left at age 0..1. */
  const left = (age) => Math.pow(1 - sat(age), 1.25) * (1 - sm(0.8, 1, age));
  /** Cross-section at e half-widths from the middle of a track: pressed depth and berm. */
  function profile(e) {
    const a = Math.abs(e);
    return { depth: 1 - sm(0.65, 1.25, a), berm: Math.exp(-(((a - 1.65) / (a < 1.65 ? 0.5 : 0.7)) ** 2)) };
  }
  /** Churned share of the ground after `n` passes. */
  const churnOf = (n) => 1 - Math.exp(-Math.max(0, n - 1.5) * 0.32);

  /** Point on the curve between poses a and b at k. `way` is -1 when reversing. */
  function curve(a, b, k, way, len) {
    const k2 = k * k, k3 = k2 * k;
    const h0 = 2 * k3 - 3 * k2 + 1, h1 = (k3 - 2 * k2 + k) * len * way, h2 = -2 * k3 + 3 * k2, h3 = (k3 - k2) * len * way;
    return { x: h0 * a.x + h1 * a.d.x + h2 * b.x + h3 * b.d.x, z: h0 * a.z + h1 * a.d.z + h2 * b.z + h3 * b.d.z };
  }

  // ---------- the record of stretches (no GPU) ----------
  function record(mapW, mapH, hard) {
    const data = new Float32Array(MAX * STRIDE);
    const base = new Float32Array(MAX * 2); // strength each end was laid with
    const gw = Math.ceil(mapW / CELL) + 2, gh = Math.ceil(mapH / CELL) + 2;
    const traf = new Float32Array(gw * gh), trafT = new Float32Array(gw * gh);
    const R = { data, laid: 0, time: 0, rev: 0, lo: MAX, hi: 0, stale: 0, wipes: [], discs: [], wiped: new WeakMap(), gen: 0 };
    const touch = (i) => { if (i < R.lo) R.lo = i; if (i > R.hi) R.hi = i; R.rev++; };
    const redo = [];
    R.redo = redo;
    const held = (c) => (c < 0 ? 0 : traf[c] * Math.exp(-Math.max(0, R.time - trafT[c]) / (LIFE * 0.6)));
    function passes(x, z) {
      const fx = x / CELL + 0.5, fz = z / CELL + 0.5, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const at = (p, q) => (p < 0 || q < 0 || p >= gw || q >= gh ? 0 : held(q * gw + p));
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    }
    function tread(x, z, len) {
      // Spread one pass over the cells the hull covers.
      const w = (len / CELL) * 1.6;
      const fx = x / CELL + 0.5, fz = z / CELL + 0.5, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      for (let q = 0; q < 4; q++) {
        const p = i + (q & 1), r = j + (q >> 1);
        if (p < 0 || r < 0 || p >= gw || r >= gh) continue;
        const c = r * gw + p;
        traf[c] = Math.min(12, held(c) + w * ((q & 1) ? u : 1 - u) * ((q >> 1) ? v : 1 - v));
        trafT[c] = R.time;
      }
    }
    function put(v) {
      const i = R.laid % MAX, o = i * STRIDE;
      for (let k = 0; k < STRIDE; k++) data[o + k] = v[k];
      base[i * 2] = v[8]; base[i * 2 + 1] = v[9];
      touch(i); R.last = R.time;
      return R.laid++;
    }
    const slot = (n) => (n < 0 || n >= R.laid || R.laid - n > MAX ? -1 : n % MAX);
    const V = new Float32Array(STRIDE);

    /** A patch swept round by tracks twisting on the spot. */
    R.scuff = (x, z, gauge, half, a0, sweep) => {
      if (hard && hard(x, z)) return -1;
      const r = gauge + half * 2.6;
      for (let i = R.discs.length - 1; i >= 0; i--) {
        const d = R.discs[i];
        if (R.time - d.t > LIFE * 0.5) { R.discs.splice(i, 1); continue; }
        if (Math.hypot(d.x - x, d.z - z) < r * 0.6) {
          const s = slot(d.n);
          if (s >= 0 && data[s * STRIDE + 19] === 1 && data[s * STRIDE + 8] > 0.3) {
            const o = s * STRIDE;
            data[o + 3] = Math.min(Math.PI, data[o + 3] + Math.abs(sweep) * 0.7);
            data[o + 16] = Math.min(1, data[o + 16] + 0.08);
            data[o + 14] = R.last = R.time;
            touch(s); if (redo.length < 256) redo.push(d.n);
            return d.n;
          }
        }
      }
      tread(x, z, 5);
      V.fill(0);
      V[0] = x; V[1] = z; V[2] = r; V[3] = Math.min(Math.PI, Math.max(0.9, Math.abs(sweep)));
      V[4] = a0 + sweep / 2; V[8] = V[9] = 1; V[10] = V[11] = 1;
      V[12] = gauge; V[13] = half; V[14] = R.time;
      V[16] = V[17] = Math.max(0.45, churnOf(passes(x, z))); V[18] = rnd(); V[19] = 1;
      const n = put(V);
      R.discs.push({ x, z, n, t: R.time });
      if (R.discs.length > 200) R.discs.shift();
      return n;
    };

    function ease(n, end, k) {
      const s = slot(n);
      if (s < 0) return;
      const o = s * STRIDE + 8 + end;
      if (k < data[o]) { data[o] = k; touch(s); R.stale = Math.max(R.stale, 1); }
    }
    R.end = (run, taper = 4.5) => {
      const S = run && run.air;
      if (!S) return;
      let back = 0;
      for (let i = S.tail.length - 1; i >= 0 && back < taper; i--) {
        const T = S.tail[i];
        ease(T.n, 1, back / taper + (taper < 2 ? 0.5 : 0));
        back += T.len;
        ease(T.n, 0, Math.min(1, back / taper));
      }
      run.air = null;
    };

    R.lay = (a, b, gauge, width, run) => {
      if (!a || !b || !run) return;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const a0 = Math.atan2(a.d.z, a.d.x), turn = wrapA(Math.atan2(b.d.z, b.d.x) - a0);
      const half = Math.max(0.22, (width || 0.6) / 2);
      gauge = Math.max(half * 2.2, gauge || 1.2);
      const along = (b.x - a.x) * a.d.x + (b.z - a.z) * a.d.z;
      const way = along < 0 ? -1 : 1;
      const bend = Math.abs(turn) / Math.max(len, 0.05);
      let S = run.air, joined = false;
      // Twisting nearly on the spot sweeps a patch instead of drawing a kink.
      if (Math.abs(turn) > 0.35 && bend * gauge > 0.45) {
        R.scuff((a.x + b.x) / 2, (a.z + b.z) / 2, gauge, half, a0, turn);
        if (S) R.end(run, 1.2);
        S = null; joined = true;
        if (len < 0.8) { run.airJoin = true; return; }
      }
      if (len < 0.05) return;
      if (S && (S.way !== way || Math.hypot(S.x - a.x, S.z - a.z) > 1)) { R.end(run, 1.2); S = null; joined = true; }
      if (run.airJoin) { joined = true; run.airJoin = false; }
      if (!S) S = run.air = { x: a.x, z: a.z, h: a0, way, on: 0, k: joined ? 0.5 : 0, scrub: joined ? 0.8 : 0, traf: churnOf(passes(a.x, a.z) + 1), t: R.time, who: rnd(), tail: [], taper: joined ? 1.5 : 4 };
      const want = sm(0.05, 0.3, bend);
      const n = Math.max(1, Math.min(10, Math.ceil(Math.max(len / 3.2, Math.abs(turn) / 0.09))));
      const straight = Math.abs(turn) > 1.6 || Math.abs(along) < len * 0.5;
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        const P = straight ? { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k } : curve(a, b, k, way, len);
        const h = a0 + turn * k;
        const step = Math.hypot(P.x - S.x, P.z - S.z);
        if (step < 1e-3) continue;
        const before = passes(P.x, P.z);
        tread(P.x, P.z, step);
        const scrub = S.scrub + (want - S.scrub) * Math.min(1, step / (want > S.scrub ? 1.5 : 3));
        const tr = S.traf + (churnOf(before + 1) - S.traf) * Math.min(1, step / 4);
        const on = S.on + step;
        const kk = hard && hard(P.x, P.z) ? 0 : Math.max(sat(on / S.taper), S.taper < 2 ? 0.6 : 0);
        const c0 = Math.cos(S.h), s0 = Math.sin(S.h), c1 = Math.cos(h), s1 = Math.sin(h);
        V[0] = S.x; V[1] = S.z; V[2] = P.x; V[3] = P.z;
        V[4] = -s0; V[5] = c0; V[6] = -s1; V[7] = c1;
        V[8] = S.k; V[9] = kk;
        // The sign tells which way the hull was turning.
        const sg = Math.abs(turn) > 0.01 ? Math.sign(turn) * way : S.sg || 1;
        V[10] = S.scrub * sg; V[11] = scrub * sg;
        if (S.sg && S.sg !== sg) V[10] = 0;
        V[12] = gauge; V[13] = half; V[14] = R.time; V[15] = S.on * way;
        V[16] = S.traf; V[17] = tr; V[18] = S.who; V[19] = 0;
        if (S.k > 0 || kk > 0) {
          S.tail.push({ n: put(V), len: step });
          if (S.tail.length > 12) S.tail.shift();
        }
        S.x = P.x; S.z = P.z; S.h = h; S.on = on; S.k = kk; S.scrub = scrub; S.traf = tr; S.sg = sg; S.t = R.time;
      }
    };

    /** Wear down what lies within r of (x, z). `keep` is the share left in the middle. */
    R.erase = (x, z, r, from = 0, keep = 0, inner = 0.72) => {
      let hit = 0;
      const lim = r + 6;
      for (let n = Math.max(from, R.laid - MAX); n < R.laid; n++) {
        const s = n % MAX, o = s * STRIDE;
        const dx0 = data[o] - x, dz0 = data[o + 1] - z;
        if (dx0 > lim || dx0 < -lim || dz0 > lim || dz0 < -lim) continue;
        if (R.time - data[o + 14] > LIFE) continue;
        const disc = data[o + 19] === 1;
        for (let e = 0; e < 2; e++) {
          const d = disc ? Math.max(0, Math.hypot(dx0, dz0) - data[o + 2] * 0.5) : Math.hypot(data[o + e * 2] - x, data[o + e * 2 + 1] - z);
          if (d >= r) continue;
          const goal = (keep + (1 - keep) * sm(r * inner, r, d)) * base[s * 2 + e];
          if (goal >= data[o + 8 + e] - 0.02 && !(goal === 0 && data[o + 8 + e] > 0)) continue;
          data[o + 8 + e] = goal; touch(s);
          hit++;
        }
      }
      if (hit && keep === 0 && R.wipes.length < 64) R.wipes.push({ x, z, r, keep, inner });
      if (hit) R.stale = Math.max(R.stale, keep === 0 ? 2 : 1);
      if (!from && keep === 0) {
        const m = Math.ceil(r / CELL), ci = Math.floor(x / CELL) + 1, cj = Math.floor(z / CELL) + 1;
        for (let j = Math.max(0, cj - m); j <= Math.min(gh - 1, cj + m); j++) for (let i = Math.max(0, ci - m); i <= Math.min(gw - 1, ci + m); i++)
          if (Math.hypot(i - ci, j - cj) * CELL <= r * 0.85) traf[j * gw + i] = 0;
      }
      return hit;
    };
    R.churn = (list) => {
      for (const P of list || []) {
        const r = P.erase != null ? P.erase : P.r * 1.8 * Math.min(1, (P.churn || 0) * 1.5);
        if (!(r > 1)) continue;
        let W = R.wiped.get(P);
        if (!W || R.laid < W.laid) R.wiped.set(P, (W = { x: 1e9, z: 0, r: 0, laid: 0, at: -9 }));
        if (Math.hypot(P.x - W.x, P.z - W.z) > 1.5 || Math.abs(r - W.r) > 1 || R.time - W.at > 1) {
          R.erase(P.x, P.z, r, 0);
          W.x = P.x; W.z = P.z; W.r = r; W.at = R.time;
        } else if (R.laid > W.laid) R.erase(P.x, P.z, r, W.laid);
        W.laid = R.laid;
      }
    };
    R.step = (dt, erode = 1) => {
      // In a great battle ruts wear faster, so that few are cut short.
      const back = MAX >> 1;
      const rush = R.laid > back ? 1 + 5 * sat(1 - (R.time - data[((R.laid - back) % MAX) * STRIDE + 14]) / (LIFE * 0.6)) : 1;
      // A field crowded with fresh tracks also wears faster, so that it never turns into a ploughed mat.
      R.rate = (R.rate || 0) * Math.exp(-dt / 10) + (R.laid - (R.seen || 0) > 0 ? R.laid - (R.seen || 0) : 0) / 10;
      R.seen = R.laid;
      R.busy = (R.busy || 1) + (1 + 1.2 * sm(100, 500, R.rate) - (R.busy || 1)) * Math.min(1, dt / 5);
      R.time += dt * erode * Math.max(rush, R.busy);
    };
    R.clear = () => {
      R.laid = 0; R.seen = 0; R.wipes = []; redo.length = 0; R.discs = []; traf.fill(0); R.wiped = new WeakMap(); R.rev++; R.gen++;
    };
    /** Stretches still showing within r of (x, z). */
    R.count = (x = 0, z = 0, r = Infinity) => {
      let c = 0;
      for (let n = Math.max(0, R.laid - MAX); n < R.laid; n++) {
        const o = (n % MAX) * STRIDE;
        if (Math.max(data[o + 8], data[o + 9]) * left((R.time - data[o + 14]) / LIFE) > 0.01 && Math.hypot(data[o] - x, data[o + 1] - z) < r) c++;
      }
      return c;
    };
    R.passes = passes;
    return R;
  }

  // ---------- drawing the field ----------
  const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(5)));
  const tile = (T) => `vec4(${f(T.x + GUT)}, ${f(T.y + GUT)}, ${f(T.n - 2 * GUT)}, ${f(T.span / (T.n - 2 * GUT))})`;

  const STAMP_V = `
    attribute vec4 i0; attribute vec4 i1; attribute vec4 i2; attribute vec4 i3; attribute vec4 i4;
    uniform vec4 boxN; uniform vec4 boxF; uniform vec4 clock; // time, laid, below 0 for fresh stretches only, tiles to draw (1 near, 2 far, 3 both)
    varying vec4 vL; varying vec4 vK; varying vec4 vS; varying vec4 vT; varying vec2 vW; varying vec4 vClip;
    void main(){
      bool far = position.z > 0.5;
      vec4 T = far ? ${tile(FAR)} : ${tile(NEAR)};
      vec2 org = far ? boxF.xy : boxN.xy;
      float span = T.z * T.w;
      float age = clamp((clock.x - i3.z) / ${f(LIFE)}, 0.0, 1.0);
      // The oldest give way before their place is reused.
      float order = clock.z < 0.0 ? 0.0 : min(clock.y, ${f(MAX)}) - 1.0 - float(gl_InstanceID);
      age = max(age, 1.0 - smoothstep(0.0, ${f(MAX / 5)}, ${f(MAX)} - order));
      float gauge = i3.x, half_ = far ? max(i3.y, T.w * 1.25) : i3.y;
      vec2 w; float k, scrub, tr, along;
      if (i4.w > 0.5) {
        vec2 q = vec2(position.x, position.y * 2.0 - 1.0);
        w = i0.xy + q * i0.z * 1.25;
        vL = vec4(q * i0.z * 1.25, i0.z, i0.w);
        k = i2.x; scrub = 1.0; tr = i4.x; along = i1.x;
        vClip = vec4(T.xy, T.z, 1.0);
      } else {
        float reach = gauge + half_ * 3.0 + 0.4 + 1.2 * max(i4.x, i4.y);
        bool e = position.y > 0.5;
        vec2 c = e ? i0.zw : i0.xy, r = e ? i1.zw : i1.xy;
        // Never let the inside of a bend fold over.
        vec2 mid = i0.zw - i0.xy; float len = length(mid);
        float turn = i1.x * i1.w - i1.y * i1.z;
        float side = reach;
        if (abs(turn) > 1e-3 && sign(turn) == sign(position.x)) side = min(reach, max(gauge * 0.5, 0.95 * len / abs(turn)));
        w = c + r * side * position.x;
        along = i3.w + (e ? len : 0.0);
        vL = vec4(side * position.x, along, len, 0.0);
        k = e ? i2.y : i2.x; scrub = e ? i2.w : i2.z; tr = e ? i4.y : i4.x;
        vClip = vec4(T.xy, T.z, 0.0);
      }
      vK = vec4(k, scrub, tr, age);
      vS = vec4(gauge, half_, i4.z, along);
      vT = vec4(T.w, i3.y, gauge + half_ * 3.0 + 0.4 + 1.2 * max(i4.x, i4.y), 0.0);
      vW = w;
      vec2 px = T.xy + (w - org) / span * T.z;
      gl_Position = vec4(px / vec2(${f(AW)}, ${f(AH)}) * 2.0 - 1.0, 0.0, 1.0);
      vec2 rel = (i0.xy - org) / span;
      if ((far ? clock.w < 1.5 : mod(clock.w, 2.0) < 0.5) || age >= 0.999 || max(i2.x, i2.y) <= 0.0 || rel.x < -0.1 || rel.y < -0.1 || rel.x > 1.1 || rel.y > 1.1) gl_Position = vec4(4.0, 4.0, 4.0, 1.0);
    }`;

  const STAMP_F = `
    uniform sampler2D tN;
    varying vec4 vL; varying vec4 vK; varying vec4 vS; varying vec4 vT; varying vec2 vW; varying vec4 vClip;
    void main(){
      vec2 fc = gl_FragCoord.xy - vClip.xy;
      if (fc.x < 0.0 || fc.y < 0.0 || fc.x > vClip.z || fc.y > vClip.z) discard;
      vec4 n2 = textureLod(tN, vW / 9.0 + 0.3, 0.0);
      float fine = 1.0 - smoothstep(0.2, 0.45, vT.x);
      // Wind fills some patches sooner than others.
      float age = vK.w;
      if (age > 0.02) age = clamp(age + ((textureLod(tN, vW / 61.0, 0.0).r - 0.5) * 1.0 + (n2.r - 0.5) * 0.3 * fine) * smoothstep(0.02, 0.35, age), 0.0, 1.0);
      float lf = pow(1.0 - age, 1.25) * (1.0 - smoothstep(0.8, 1.0, vK.w));
      float k = vK.x * lf;
      // Ends thin out raggedly.
      k *= smoothstep(0.0, 0.5, vK.x + (n2.g - 0.5) * 0.8 * (1.0 - vK.x));
      if (k < 0.004) discard;
      float gauge = vS.x, hw = vS.y;
      vec4 o; float cov;
      if (vClip.w > 0.5) {
        // Swept round on the spot: two arcs of dragged sand with a pushed-up rim.
        vec2 q = vL.xy; float r = length(q);
        float ang = atan(q.y, q.x) - vS.w;
        float da = abs(mod(ang, 3.14159) - 1.5708);
        float arc = 1.0 - smoothstep(vL.w * 0.5, vL.w * 0.5 + 0.7, da + (n2.r - 0.5) * 0.8);
        float rr = r + (n2.r - 0.5) * 0.6;
        float q1 = (rr - gauge) / (hw * 1.5 + 0.15), q2 = (rr - gauge - hw * 2.1 - 0.15) / (hw * 0.9 + 0.1);
        float band = exp(-q1 * q1), rim = exp(-q2 * q2);
        float core = 1.0 - smoothstep(gauge * 0.6, vL.z * 1.05, rr);
        float edge = 1.0 - smoothstep(vL.z, vL.z * 1.22, r);
        float fur = sin(rr * 9.0 + vS.z * 6.0) * fine;
        o = vec4(band * arc * (0.6 + fur * 0.08), rim * arc * clamp(0.5 + (n2.g - 0.5) * 1.2, 0.0, 1.0), max(core * 0.3, band * arc * 0.55) * (0.6 + 0.4 * vK.z), 0.0);
        cov = max(core * 0.7, max(band, rim) * arc) * edge;
      } else {
        float s = vL.x, al = vL.y, scrub = abs(vK.y), tr = vK.z;
        float sd = s < 0.0 ? -1.0 : 1.0;
        float soft = age * 0.9 + scrub * 0.6 + (1.0 - fine) * 0.5;
        float e0 = (abs(s) - gauge) / hw;
        // Between and around many passes the whole strip is turned over.
        float wide = (abs(s) - gauge) / (hw * 1.6 + 0.6 + tr * 1.2);
        float body = 1.0 - smoothstep(-0.2, 1.0, wide + (n2.r - 0.5) * 0.7);
        float depth = 0.0, berm = 0.0, loose = 0.0, churn = min(1.0, tr * 1.5) * body;
        if (e0 > -3.6 - soft) {
          // Noise laid along the track.
          vec4 m1 = textureLod(tN, vec2(al / 23.0 + vS.z, sd * 0.31 + vS.z * 0.7), 0.0);
          vec4 m2 = textureLod(tN, vec2(al / 6.0 + vS.z * 3.0, s / 5.0 + sd), 0.5);
          float e = e0 + ((m2.r - 0.5) * 0.6 + (n2.b - 0.5) * 0.1) * (0.6 + scrub) * fine * (1.0 - 0.6 * tr);
          float ae = abs(e);
          float sink = clamp(0.85 + (m1.r - 0.5) * 0.8 * (0.4 + 0.6 * fine) * (1.0 - 0.7 * tr), 0.55, 1.0);
          depth = (1.0 - smoothstep(0.65 - soft * 0.4, 1.25 + soft, ae)) * sink;
          depth *= 1.0 - 0.35 * scrub;
          // Sand pushed aside lies in uneven heaps, heavier outside a turn.
          float outer = (e > 0.0 ? 1.0 : 0.75);
          float push = 1.0 + 0.9 * scrub * (sd * sign(vK.y) < 0.0 ? 1.0 : -0.3) * step(0.0, e);
          float heap = clamp(0.7 + (m1.g - 0.5) * 2.0 * (0.4 + 0.6 * fine) + ((m2.g - 0.5) * 1.3 + (n2.g - 0.5) * 0.6) * fine, 0.25, 1.25);
          float bc = 1.65 + soft * 0.5;
          float bq = (ae - bc) / ((ae < bc ? 0.5 : 0.7) + soft * 0.4);
          berm = exp(-bq * bq) * heap * outer * push * sink * (1.0 - 0.5 * age) * (1.0 - 0.3 * tr);
          loose = 1.0 - smoothstep(1.6 + soft * 0.5, 2.8 + soft * 0.5, ae);
          churn = max(max(churn, scrub * 0.6 * (1.0 - smoothstep(1.0, 3.2, ae))), 0.12 * loose);
        }
        float edge = 1.0 - smoothstep(vT.z - 0.7, vT.z, abs(s));
        o = vec4(depth, berm * 0.85, churn, 0.0);
        float own = 1.0 - smoothstep(1.5, 2.9, abs(e0) - soft * 0.5);
        cov = max(own, body * smoothstep(0.05, 0.6, tr) * 0.4) * edge;
      }
      // The latest pass reshapes the sand beneath it; what is left over never piles up.
      float w = clamp(k * 1.25, 0.0, 1.0);
      cov = clamp(cov, 0.0, 1.0) * w;
      vec3 val = clamp(o.rgb * k / max(w, 1e-3), 0.0, 1.0);
      gl_FragColor = vec4(val * cov, cov);
    }`;

  // Wears the field down at once under quicksand.
  const WIPE_V = `
    attribute vec4 w0; attribute vec4 w1; uniform vec4 boxN; uniform vec4 boxF;
    varying vec4 vQ; varying vec4 vP; varying vec3 vClip;
    void main(){
      bool far = position.z > 0.5;
      vec4 T = far ? ${tile(FAR)} : ${tile(NEAR)};
      vec2 q = vec2(position.x, position.y * 2.0 - 1.0) * w0.z;
      vQ = vec4(q, w0.zw); vP = w1; vClip = T.xyz;
      vec2 px = T.xy + (w0.xy + q - (far ? boxF.xy : boxN.xy)) / T.w;
      gl_Position = vec4(px / vec2(${f(AW)}, ${f(AH)}) * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const WIPE_F = `
    varying vec4 vQ; varying vec4 vP; varying vec3 vClip;
    void main(){
      vec2 fc = gl_FragCoord.xy - vClip.xy;
      if (fc.x < 0.0 || fc.y < 0.0 || fc.x > vClip.z || fc.y > vClip.z) discard;
      float g = vQ.w + (1.0 - vQ.w) * smoothstep(vQ.z * vP.x, vQ.z, length(vQ.xy));
      gl_FragColor = vec4(mix(1.0, g, vP.y));
    }`;

  // ---------- reading the field in the ground ----------
  const HEAD = `
    uniform vec4 uRtN; uniform vec4 uRtF; uniform vec4 uRtS; uniform vec4 uRtK; // x on, y atlas bound, z clear sky, w wet
    float rtShade = 1.0; float rtOcc = 1.0;
    const vec2 RTA = vec2(1.0 / ${f(AW)}, 1.0 / ${f(AH)});
    float rtSpice(vec2 p){
      if (uRtK.y < 0.5) return textureLod(tMap, p / uMap, 0.0).r;
      vec2 t = clamp(p / uMap * uRtS.xy, vec2(0.5), uRtS.xy - 0.5);
      return textureLod(tMap, (t + vec2(${f(SPICE.x + 8)}, ${f(SPICE.y + 8)})) * RTA, 0.0).r;
    }
    float rtH(vec4 c){ float q = 1.0 - 0.4 * smoothstep(0.5, 1.0, c.b); return (c.g * 0.2 * (1.0 - c.r) - c.r * 0.26) * q; }
    // c: the field here. g: slope of its height. sh: light reaching into the trench.
    void rtRead(vec4 T, vec2 org, vec2 p, vec2 L, float st, bool fine, out vec4 c, out vec2 g, out float sh){
      vec2 uv = (T.xy + (p - org) / T.w) * RTA;
      vec2 gx = odx / T.w * RTA, gy = ody / T.w * RTA;
      float lim = 24.0 * RTA.y, mx = max(length(gx), length(gy));
      if (mx > lim) { gx *= lim / mx; gy *= lim / mx; }
      c = textureGrad(tMap, uv, gx, gy);
      g = vec2(0.0); sh = 1.0;
      if (c.a < 0.004) return;
      vec2 d = vec2(st) / T.w * RTA;
      float h0 = rtH(c);
      float hx = rtH(textureGrad(tMap, uv + vec2(d.x, 0.0), gx, gy)), hz = rtH(textureGrad(tMap, uv + vec2(0.0, d.y), gx, gy));
      if (fine) {
        float hxl = rtH(textureGrad(tMap, uv - vec2(d.x, 0.0), gx, gy)), hzl = rtH(textureGrad(tMap, uv - vec2(0.0, d.y), gx, gy));
        g = vec2(hx - hxl, hz - hzl) / (2.0 * st);
      } else g = vec2(hx - h0, hz - h0) / st;
      if (fine && c.r > 0.02) {
        float h1 = rtH(textureGrad(tMap, uv + L * 0.55 / T.w * RTA, gx, gy));
        sh = clamp(1.0 - max(h1 - h0 - 0.55 * 0.22, 0.0) * 8.0, 0.0, 1.0);
      }
    }
    float rtIn(vec4 T, vec2 org, vec2 p, float m){
      vec2 q = (p - org) / (T.z * T.w);
      vec2 e = min(q, 1.0 - q);
      return smoothstep(0.0, m, min(e.x, e.y));
    }`;

  const BODY = `
    if (uRtK.x > 0.5) {
      const vec4 TN = ${tile(NEAR)}, TF = ${tile(FAR)};
      float inF = rtIn(TF, uRtF.xy, p, 0.08);
      if (inF > 0.0) {
        float foot = sqrt(max(length(odx) * length(ody), 1e-6));
        float wn = rtIn(TN, uRtN.xy, p, 0.1) * (1.0 - smoothstep(0.35, 0.7, foot));
        vec2 L = normalize(uSun.xz + 1e-4);
        vec4 c = vec4(0.0), c2; vec2 g = vec2(0.0), g2; float sh = 1.0, sh2;
        if (wn > 0.0) rtRead(TN, uRtN.xy, p, L, max(0.13, foot * 0.7), true, c, g, sh);
        if (wn < 1.0) {
          rtRead(TF, uRtF.xy, p, L, max(0.8, foot), false, c2, g2, sh2);
          c = mix(min(c2 * vec4(1.25, 1.0, 1.0, 1.0), 1.0), c, wn); g = mix(g2 * 0.9, g, wn); sh = mix(1.0, sh, wn);
        }
        c *= inF; g *= inF; sh = mix(1.0, sh, inF);
        if (c.a + c.r + c.b > 0.004) {
          float clear = uRtK.z, wet = uRtK.w;
          float sp = smoothstep(0.1, 0.6, spice);
          float midK = 1.0 - smoothstep(0.25, 1.0, foot);
          float depth = c.r, berm = c.g * (1.0 - c.r), churn = smoothstep(0.12, 0.85, c.b), loose = c.a;
          float turned = clamp(max(churn, berm * 1.4), 0.0, 1.0);
          // Crumbled, turned sand: soft lumps rather than gravel.
          vec4 gr = (textureGrad(tN, p / 5.3 + 0.11, odx / 4.5, ody / 4.5) - 0.5) * 3.0;
          const mat2 RM = mat2(0.6, 0.8, -0.8, 0.6);
          vec2 ru = RM * p / 13.0, rx = RM * odx / 7.0, ry = RM * ody / 7.0;
          vec2 gn = vec2(0.0); float gt = 0.0;
          if (midK > 0.0) {
            gt = (textureGrad(tA, vec3(ru, 3.0), rx, ry).r - 0.5) * 4.0 * midK;
            gn = transpose(RM) * (tapN(3.0, ru, rx, ry) * vec2(1.0, -1.0)) * midK;
          }
          vec4 br = (textureGrad(tN, p / 29.0 + 0.4, odx / 29.0, ody / 29.0) - 0.5) * 3.0;
          // Ripples are pressed out under the tracks and come back as the wind works.
          float press = smoothstep(0.05, 0.7, loose + gr.g * 0.15 * loose);
          vec3 plain = uSand * (0.88 + 0.24 * n1.r) * (0.95 + 0.1 * n2.g);
          plain = mix(plain, plain * vec3(1.06, 0.97, 0.9), smoothstep(0.4, 0.7, n1.g)) * (0.9 + crest * 0.24) * 0.97;
          col = mix(col, plain, press * 0.9 * (1.0 - sp) * (1.0 - F.r));
          dn *= 1.0 - press * mix(0.95, 0.65, sp);
          // Relief, held in a useful range under a low sun and a grey sky.
          float far = smoothstep(0.12, 0.7, foot);
          vec2 slope = g * mix(1.9, 1.3, clear) * (1.0 + far * 0.4) * (1.0 - 0.3 * far * churn);
          slope /= 1.0 + length(slope) * mix(0.6, 1.0, clear);
          dn -= slope;
          dn += gn * (0.12 + 0.2 * turned) * loose;
          if (churn > 0.01) {
            vec2 cu = p / 23.0 + 0.6, cx = odx / 14.0, cy = ody / 14.0;
            float l0 = textureGrad(tN, cu, cx, cy).g;
            float l1 = textureGrad(tN, cu + vec2(0.03, 0.0), cx, cy).g, l2 = textureGrad(tN, cu + vec2(0.0, 0.03), cx, cy).g;
            dn += vec2(l0 - l1, l0 - l2) * churn * mix(1.0, 0.6, clear) * midK;
          }
          // Freshly turned sand is a shade darker and warmer; dry heaps a little paler.
          float dk = depth * (1.0 - 0.4 * smoothstep(0.6, 1.0, churn));
          // With the sun along the trench its walls cast little, so the hollow carries it.
          float along = 1.0 - smoothstep(0.05, 0.3, abs(dot(g, L)) + (1.0 - sh));
          float dark = dk * mix(0.16, 0.14 + 0.07 * along * (1.0 - far), clear) * (1.0 + far * (1.5 - 0.5 * churn)) + churn * clamp(mix(0.09, 0.11, clear) + 0.03 * br.r + 0.01 * gr.r, 0.06, 0.17) + loose * 0.02;
          dark += (gt * 0.018 + gr.g * 0.012) * (0.3 + turned) * loose;
          dark *= 1.0 + wet * 0.3;
          vec3 tint = mix(vec3(1.0), vec3(1.0, 0.97, 0.94), clamp(dk + churn, 0.0, 1.0));
          vec3 rc = col * tint * (1.0 - clamp(dark, -0.08, 0.36));
          rc *= 1.0 + berm * 0.12 * (1.0 - churn * 0.7);
          // On spice the tracks turn up paler sand from beneath.
          rc = mix(rc, mix(col * (1.0 - clamp(dark, 0.0, 0.36) * 1.5), plain * 0.6, 0.12 * dk), sp);
          col = rc;
          rtShade = mix(1.0, sh, mix(0.3, 0.65, clear) * (1.0 - 0.6 * smoothstep(0.4, 1.0, churn)));
          rtOcc = 1.0 - dk * mix(0.2, 0.14, clear) - churn * 0.06;
        }
      }
    }
    `;
  const LIGHT = `\nreflectedLight.directDiffuse *= rtShade; reflectedLight.indirectDiffuse *= rtOcc;\n`;

  const A_SPICE = 'spice = texture2D(tMap, p / uMap).r;';
  const A_BODY = 'col = mix(col, gcol, gmask);';
  const A_LIGHT = '#include <lights_fragment_end>';

  function splice(src) {
    if (![A_SPICE, A_BODY, A_LIGHT, 'void main()', 'float gFoot;', 'vec2 tapN('].every((a) => src.includes(a))) return null;
    // Any other reader of the spice map would see the field instead.
    if ((src.match(/\btMap\b/g) || []).length !== 2) return null;
    return src.replace(A_SPICE, 'spice = rtSpice(p);').replace(A_BODY, () => BODY + A_BODY)
      .replace(A_LIGHT, () => A_LIGHT + LIGHT).replace('void main()', () => HEAD + '\nvoid main()');
  }

  const U = { uRtN: { value: new Float32Array(4) }, uRtF: { value: new Float32Array(4) }, uRtS: { value: new Float32Array([1, 1, 0, 0]) }, uRtK: { value: new Float32Array(4) } };
  const bound = { value: null };
  let source = null, dressed = false;

  /** Dress the flight ground material in place, before any twin is made from it. */
  function dress(mat) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      const out = splice(sh.fragmentShader);
      if (!out || !sh.uniforms.tMap) { console.warn('airruts: shader anchor missing'); api.broken = true; return; }
      sh.fragmentShader = out;
      source = sh.uniforms.tMap;
      if (!U.uRtK.value[1]) bound.value = source.value;
      Object.assign(sh.uniforms, U, { tMap: bound });
    };
    mat.customProgramCacheKey = () => key.call(mat) + '-airruts';
    api.plain = prev;
    dressed = true;
    return mat;
  }

  // ---------- GPU side ----------
  let THREE = null, kit = null, C = null;
  const stats = { draws: 0, full: 0, ms: 0, laid: 0 };

  const BATCH = 1024, WIPES = 32;
  function build() {
    const rt = new THREE.WebGLRenderTarget(AW, AH, { depthBuffer: false, stencilBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.anisotropy = 4;
    const pos = [], idx = [];
    for (let t = 0; t < 2; t++) {
      pos.push(-1, 0, t, 1, 0, t, -1, 1, t, 1, 1, t);
      idx.push(t * 4, t * 4 + 1, t * 4 + 2, t * 4 + 2, t * 4 + 1, t * 4 + 3);
    }
    const P = new THREE.Float32BufferAttribute(pos, 3);
    const quads = (names, cap) => {
      const geo = new THREE.InstancedBufferGeometry(), st = names.length * 4;
      geo.setAttribute('position', P);
      geo.setIndex(idx);
      const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * st), st, 1).setUsage(THREE.DynamicDrawUsage);
      names.forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
      geo.instanceCount = 0;
      return { geo, buf };
    };
    const names = ['i0', 'i1', 'i2', 'i3', 'i4'];
    const all = quads(names, MAX), some = quads(names, BATCH), wipe = quads(['w0', 'w1'], WIPES);
    const flat = { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false };
    const SU = { boxN: U.uRtN, boxF: U.uRtF, clock: { value: new Float32Array(4) }, tN: { value: null } };
    const mat = new THREE.ShaderMaterial(Object.assign({
      uniforms: SU, vertexShader: STAMP_V, fragmentShader: STAMP_F,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }, flat));
    const wmat = new THREE.ShaderMaterial(Object.assign({
      uniforms: { boxN: U.uRtN, boxF: U.uRtF }, vertexShader: WIPE_V, fragmentShader: WIPE_F,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor,
    }, flat));
    // The spice map, copied texel for texel into its corner.
    const CU = { src: { value: null }, size: U.uRtS };
    const cmat = new THREE.ShaderMaterial({
      uniforms: CU,
      vertexShader: `uniform vec4 size; void main(){ vec2 px = vec2(${f(SPICE.x + 8)}, ${f(SPICE.y + 8)}) + position.xy * size.xy; gl_Position = vec4(px / vec2(${f(AW)}, ${f(AH)}) * 2.0 - 1.0, 0.0, 1.0); }`,
      fragmentShader: `uniform sampler2D src; void main(){ gl_FragColor = vec4(texelFetch(src, ivec2(gl_FragCoord.xy) - ivec2(${SPICE.x + 8}, ${SPICE.y + 8}), 0).r, 0.0, 0.0, 1.0); }`,
      blending: THREE.NoBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3));
    cg.setIndex([0, 1, 2, 2, 1, 3]);
    const scene = new THREE.Scene();
    const mesh = (g, m, o) => { const x = new THREE.Mesh(g, m); x.frustumCulled = false; x.renderOrder = o; scene.add(x); return x; };
    return { rt, all, some, wipe, SU, CU, scene, mCopy: mesh(cg, cmat, 0), mWipe: mesh(wipe.geo, wmat, 1), mAll: mesh(all.geo, mat, 2), mSome: mesh(some.geo, mat, 3),
      eye: new THREE.Camera(), was: new THREE.Color(), dir: new THREE.Vector3() };
  }

  function upload(buf, lo, n) {
    if (buf.updateRanges.length) { lo = 0; n = buf.array.length; buf.clearUpdateRanges(); }
    buf.addUpdateRange(lo, n);
    buf.needsUpdate = true;
  }

  /**
   * Bring the field up to date. `full` is a mask of tiles to draw afresh (1 near, 2 far);
   * otherwise only what was laid or wiped since the last call is drawn.
   */
  function draw(full, copy) {
    const r = C.renderer, R = C.rec, K = kit;
    const fresh = R.laid - C.drawn + R.redo.length;
    if (fresh > BATCH || (full && fresh > 0)) full = 3;
    // The whole record goes up only when it is about to be drawn.
    if (full && R.laid > MAX) {
      // Oldest first, since later passes lie over earlier ones.
      const cut = (R.laid % MAX) * STRIDE, B = K.all.buf.array;
      B.set(R.data.subarray(cut), 0); B.set(R.data.subarray(0, cut), R.data.length - cut);
      upload(K.all.buf, 0, B.length);
      R.lo = MAX; R.hi = 0; K.turned = true;
    } else if (full && (R.hi >= R.lo || K.turned)) {
      if (K.turned) { R.lo = 0; R.hi = MAX - 1; K.turned = false; }
      K.all.buf.array.set(R.data.subarray(R.lo * STRIDE, (R.hi + 1) * STRIDE), R.lo * STRIDE);
      upload(K.all.buf, R.lo * STRIDE, (R.hi - R.lo + 1) * STRIDE);
      R.lo = MAX; R.hi = 0;
    }
    const clk = K.SU.clock.value;
    clk[0] = R.time; clk[1] = R.laid; clk[2] = full ? 0 : -1; clk[3] = full || 3;
    K.mCopy.visible = !!copy;
    K.mAll.visible = !!full && R.laid > 0;
    K.all.geo.instanceCount = Math.min(MAX, R.laid);
    K.mSome.visible = K.mWipe.visible = false;
    if (full) {
      if (full === 3) { R.wipes.length = 0; C.fading.length = 0; }
    } else {
      let n = 0;
      const put = (id) => { const o = (id % MAX) * STRIDE; K.some.buf.array.set(R.data.subarray(o, o + STRIDE), n++ * STRIDE); };
      for (let i = C.drawn; i < R.laid; i++) put(i);
      for (const i of R.redo) if (i < C.drawn && R.laid - i <= MAX) put(i);
      if (n) { upload(K.some.buf, 0, n * STRIDE); K.some.geo.instanceCount = n; K.mSome.visible = true; }
      let w = 0;
      for (const W of C.fading) {
        if (w >= WIPES || W.step <= 0) continue;
        K.wipe.buf.array.set([W.x, W.z, W.r, W.keep, W.inner, W.step, 0, 0], w++ * 8);
        W.step = 0;
      }
      if (w) { upload(K.wipe.buf, 0, w * 8); K.wipe.geo.instanceCount = w; K.mWipe.visible = true; }
    }
    C.drawn = R.laid; R.redo.length = 0;
    const prev = r.getRenderTarget(), alpha = r.getClearAlpha(), auto = r.autoClear, sh = r.shadowMap.autoUpdate;
    r.getClearColor(K.was);
    try {
      r.setRenderTarget(K.rt); r.setClearColor(0x000000, 0); r.autoClear = false; r.shadowMap.autoUpdate = false;
      if (full === 3) { r.clear(true, false, false); K.mCopy.visible = true; }
      else if (full) {
        const T = full === 1 ? NEAR : FAR;
        K.rt.scissor.set(T.x, T.y, T.n, T.n); K.rt.scissorTest = true; r.setRenderTarget(K.rt);
        r.clear(true, false, false);
        K.rt.scissorTest = false; r.setRenderTarget(K.rt);
      }
      r.render(K.scene, K.eye);
    } finally {
      K.rt.scissorTest = false;
      r.setRenderTarget(prev); r.setClearColor(K.was, alpha); r.autoClear = auto; r.shadowMap.autoUpdate = sh;
    }
    stats.draws++;
    if (full) stats.full++;
    return full;
  }

  /** Move a tile once the view has left its middle. */
  function place(T, box, x, z, slack) {
    const ox = Math.round((x - T.span / 2) / 8) * 8, oz = Math.round((z - T.span / 2) / 8) * 8;
    if (box[3] && Math.abs(ox - box[0]) < slack && Math.abs(oz - box[1]) < slack) return false;
    box[0] = ox; box[1] = oz; box[3] = 1;
    return true;
  }

  function bind(on) {
    U.uRtK.value[1] = on ? 1 : 0;
    U.uRtK.value[0] = on ? 1 : 0;
    bound.value = on ? kit.rt.texture : C && C.src ? C.src : source && source.value;
  }

  function hideOld(r, scene, cam, geo) {
    if (!C) return;
    C.before.call(this, r, scene, cam, geo, this.material, null);
    if ( !api.off && !api.broken && scene === C.scene) { C.kept = this.geometry.drawRange.count; this.geometry.setDrawRange(0, 0); }
  }
  function showOld() { if (C && C.kept >= 0) { this.geometry.setDrawRange(0, C.kept); C.kept = -1; } }

  function warn(e) { if (!api.broken) console.warn('air ruts skipped', e); api.broken = true; bind(false); }

  function listen(fx) {
    const wrap = (name, fn, first) => {
      const orig = fx[name];
      if (typeof orig !== 'function') return;
      const w = function (...a) {
        if (first && C && !api.broken) try { fn(...a); } catch (e) { warn(e); }
        const out = orig.apply(this, a);
        if (!first && C && !api.broken) try { fn(...a); } catch (e) { warn(e); }
        return out;
      };
      C.hooks.push([name, orig, w]);
      fx[name] = w;
    };
    wrap('tracks', (a, b, g, w, run) => C.rec.lay(a, b, g, w, run));
    wrap('endTracks', (run) => C.rec.end(run));
    wrap('churn', (list) => C.rec.churn(list));
    wrap('clearTracks', () => C.rec.clear());
    // A shell bursting on a rut throws its walls down.
    wrap('impact', (p, kind, heavy, hit) => { {
      if (!p || kind === 'bullet' || hit === 'armor' || !C.rec.laid || Math.abs(C.rec.time - C.dug) < 0.25) return;
      C.dug = C.rec.time;
      C.rec.erase(p.x, p.z, heavy ? 4.5 : 3.5, 0, 0.25, 0.4);
    } });
  }

  /** Hulls that twist on the spot lay no stretch, so watch those that are laying tracks. */
  function watch() {
    if (!C.units) return;
    for (const v of C.units.values()) {
      if (!v.mark || !v.obj || !v.obj.visible || !v.parts || !v.parts.mounts || !v.info) { if (v.airSpin) v.airSpin = null; continue; }
      const p = v.obj.position;
      let S = v.airSpin;
      if (!S || S.mark !== v.mark) { v.airSpin = { mark: v.mark, x: p.x, z: p.z, h: v.hull, h0: v.hull, spun: 0 }; continue; }
      const d = wrapA(v.hull - S.h);
      S.h = v.hull; S.spun += d;
      const moved = Math.hypot(p.x - S.x, p.z - S.z);
      if (Math.abs(S.spun) > 0.4) {
        if (moved < Math.abs(S.spun) * 4 && C.sandy(p.x, p.z)) C.rec.scuff(p.x, p.z, Math.max(0.5, v.info.tread || 1.2), Math.max(0.22, (v.info.treadW || 0.6) / 2), S.h0, S.spun);
        S.x = p.x; S.z = p.z; S.h0 = v.hull; S.spun = 0;
      } else if (moved > 3) { S.x = p.x; S.z = p.z; S.h0 = v.hull; S.spun = 0; }
    }
  }

  const api = {
    stats, off: false, broken: false, plain: null, U, MAX, LIFE, STRIDE,
    dress, splice, record, profile, left, churnOf, curve,
    /** What draws the field, whose shaders may be linked ahead of a flight. */
    probe(three) {
      if (C || kit || !dressed || !three) return [];
      THREE = three;
      try { kit = build(); } catch (e) { kit = null; return []; }
      return kit.scene.children.map((m) => [m.geometry, m.material, m, kit.scene]);
    },
    /** ctx: { game, scene, camera, renderer, terrain, fx, sun, units, breeze }. */
    enter(three, ctx) {
      THREE = three;
      if (C) api.leave();
      const G = ctx.terrain, fx = ctx.fx;
      if (!G || !G.U || !fx || !fx.group) return;
      const old = fx.group.children.find((o) => o.geometry && o.geometry.attributes && o.geometry.attributes.across && o.material && o.material.uniforms && o.material.uniforms.laid);
      if (!old) return;
      try {
        api.broken = false;
        const src = G.U.tMap.value, map = ctx.game && ctx.game.map;
        const mw = G.U.uMap.value.x, mh = G.U.uMap.value.y;
        const gpu = !!(ctx.renderer && dressed && src.image && src.image.width <= SPICE.n - 16 && src.image.height <= SPICE.n - 16);
        if (ctx.renderer && !gpu) return;
        const paved = new Set();
        const survey = () => {
          paved.clear();
          for (const b of (ctx.game && ctx.game.buildings) || []) if (b.type === 'concrete')
            for (let i = 0; i < (b.tileW || 1); i++) for (let j = 0; j < (b.tileH || 1); j++) paved.add((b.tileX + i) * 4096 + b.tileY + j);
        };
        survey();
        const hard = (x, z) => paved.size > 0 && paved.has(Math.floor(x / 10) * 4096 + Math.floor(z / 10));
        const T = D.config && D.config.terrain;
        const sandy = (x, z) => {
          if (hard(x, z)) return false;
          if (!map || !T || !D.Map) return true;
          const t = D.Map.tileAt(map, Math.floor(x / 10), Math.floor(z / 10));
          return t !== T.ROCK && t !== T.CLIFF;
        };
        C = Object.assign({ rec: record(mw, mh, hard), hooks: [], old, before: old.onBeforeRender, after: old.onAfterRender, kept: -1, src, gpu, sandy, survey, wait: 0, idle: 0, gen: -1, ver: -1, drawn: 0, fading: [], force: true, dug: -9, n: 0 }, ctx);
        if (gpu) {
          if (!kit) kit = build();
          kit.SU.tN.value = G.U.tN.value; kit.CU.src.value = src;
          U.uRtS.value[0] = src.image.width; U.uRtS.value[1] = src.image.height;
          U.uRtN.value[3] = U.uRtF.value[3] = 0;
          // Compile the field's programs now rather than at the first track.
          const r = ctx.renderer, prev = r.getRenderTarget();
          for (const m of kit.scene.children) m.visible = true;
          r.setRenderTarget(kit.rt);
          try { r.compile(kit.scene, kit.eye); } finally { r.setRenderTarget(prev); }
          draw(3, true);
        }
        bind(false);
        old.onBeforeRender = hideOld; old.onAfterRender = showOld;
        listen(fx);
      } catch (e) { warn(e); api.leave(); }
    },
    update(dt) {
      if (!C || api.broken) return;
      try {
        dt = Math.max(0, dt || 0);
        const R = C.rec, b = C.breeze;
        const wet = D.FPRain && D.FPRain.wetU ? D.FPRain.wetU.uWet.value[0] : 0;
        R.step(dt, 1 + (b ? Math.max(0, Math.hypot(b.x, b.z) - 4) * 0.08 : 0) + wet * 0.5);
        if (++C.n % 120 === 0) C.survey();
        if (C.n % 3 === 0) watch();
        stats.laid = R.laid;
        if (!C.gpu) return;
        if (C.sun) { const c = C.sun.color; U.uRtK.value[2] = (1 - sm(0.5, 1.0, c.b / Math.max(c.r, 0.01))) * sm(0.8, 3.0, C.sun.intensity); }
        U.uRtK.value[3] = wet;
        if (api.off || !R.laid || R.time - R.last > LIFE) { bind(false); return; }
        const cam = C.camera, e = cam.position;
        cam.getWorldDirection(kit.dir);
        const l = Math.hypot(kit.dir.x, kit.dir.z) || 1, up = Math.max(5, e.y - C.terrain.heightAt(e.x, e.z));
        const ahead = Math.min(80, (up / Math.max(0.3, -kit.dir.y)) * l);
        const crowd = sm(2000, 12000, Math.min(MAX, R.laid));
        let full = place(NEAR, U.uRtN.value, e.x + (kit.dir.x / l) * ahead, e.z + (kit.dir.z / l) * ahead, 28 + crowd * 12) ? 1 : 0;
        const mw = C.terrain.U.uMap.value.x, mh = C.terrain.U.uMap.value.y;
        const fixed = Math.max(mw, mh) <= FAR.span * 0.84;
        if (place(FAR, U.uRtF.value, fixed ? mw / 2 : e.x + (kit.dir.x / l) * 150, fixed ? mh / 2 : e.z + (kit.dir.z / l) * 150, 96)) full |= 2;
        C.wait -= dt; C.idle += dt;
        if (C.gen !== R.gen) { C.gen = R.gen; full = 3; }
        for (const W of R.wipes) C.fading.push(Object.assign(W, { left: 1, step: 0 }));
        R.wipes.length = 0;
        if (C.fading.length > WIPES || (full && (C.fading.length || R.laid > C.drawn))) full = 3;
        // Aging and trimmed ends are taken up now and then; in a crowd less often.
        if (C.idle > (R.stale === 2 && !C.fading.length ? 0.6 + crowd : R.stale ? 0.8 + crowd * 2.5 : 2 + crowd * 4)) full = 3;
        if (C.force) { full = 3; C.force = false; }
        const copy = C.src.version !== C.ver;
        let wiping = false;
        if (!full && C.wait <= 0 && C.fading.length) {
          for (const W of C.fading) { const q = Math.min(W.left, 0.34); W.left -= q; W.step = W.left <= 0.01 ? 1 : q / (W.left + q); }
          wiping = true;
        }
        if (full || copy || wiping || (C.wait <= 0 && (R.laid > C.drawn || R.redo.length))) {
          const t0 = performance.now();
          const did = draw(full, copy);
          stats.ms = performance.now() - t0;
          if (did === 3) { C.idle = 0; R.stale = 0; }
          C.fading = C.fading.filter((W) => W.left > 0.01);
          C.ver = C.src.version;
          C.wait = 0.05 + crowd * 0.1;
        }
        bind(true);
      } catch (err) { warn(err); }
    },
    /** Redraw at the next update. */
    flush() { if (C) C.force = true; },
    leave() {
      if (!C) return;
      for (const [name, orig, w] of C.hooks) if (C.fx[name] === w) C.fx[name] = orig;
      if (C.old.onBeforeRender === hideOld) {
        C.old.onBeforeRender = C.before;
        if (C.after !== THREE.Object3D.prototype.onAfterRender) C.old.onAfterRender = C.after; else delete C.old.onAfterRender;
        if (C.kept >= 0) C.old.geometry.setDrawRange(0, C.kept);
      }
      if (C.units) for (const v of C.units.values()) if (v.airSpin) v.airSpin = null;
      bind(false);
      if (kit) { kit.CU.src.value = null; kit.SU.tN.value = null; kit.rt.dispose(); }
      C = null;
    },
    count: (x, z, r) => (C ? C.rec.count(x, z, r) : 0),
    debug: () => C && { rec: C.rec, kit },
    toggle(on) { api.off = !on; if (C && C.gpu && !on) bind(false); },
  };
  D.AirRuts = api;
})(typeof window !== 'undefined' ? window : globalThis);
