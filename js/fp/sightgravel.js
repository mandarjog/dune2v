/* global Dune2 */
/**
 * Loose gravel, stones and spice crust through the gun sight of the tank view.
 *
 * The scatter of js/fp/scatter.js ends 64 m from the tank. Through the sight each stone keeps
 * the reach its apparent size gives it, so the ground under the crosshair carries the stones
 * the tank will find there. They come from the same cells, keep out of the same buildings and
 * yard lanes, and go into the same instanced draws with the same seat and contact shade. The
 * reach eases in and out, and ground laid out late fades in. Through the passes of
 * js/fp/rimpass.js the gravel runs on beyond the map. Without zoom nothing here acts.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const MOST = 4.5; // the most the sight stretches the reach
  const FARTHEST = 240; // metres
  const BUDGET = 4200; // loose stones gathered at once
  const BUILD = 0.6; // ms a frame spent laying out new cells
  const EASE = 2.5; // most the stretch changes in a second, per unit of stretch
  const FADE = 0.3; // seconds a late cell takes to come in
  const TURN = 0.06, STEP = 4, SIDE = 3;
  const BOOST = 1.25; // pebbles keep a little farther, still above four pixels across

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const baseReach = (r) => clamp(r * 230, 16, 64);
  // On open sand the few stones are far apart, and spice crust is low and broad: both carry farther.
  const fullReach = (r, rock = 1, spice = 0) => clamp(r * 230 * (BOOST + (1 - rock) * 0.7 + spice * 0.2), 16 * BOOST, 64);
  /** Where a stone of radius r has sunk away at stretch s. */
  const reachOf = (r, s, rock, spice) => (s <= 1 ? baseReach(r) : Math.max(baseReach(r), Math.min(FARTHEST, (baseReach(r) + (fullReach(r, rock, spice) - baseReach(r)) * clamp((s - 1) * 0.5, 0, 1)) * s)));
  const stretch = (zoom) => clamp(zoom || 1, 1, MOST);

  const U = { uGrit: { value: null } };
  const REACH = 'min(uEye.w, clamp(iPos.w * 230.0, 16.0, 64.0))';
  const SHOW = 'float sShow() { float R = sReach(); return (1.0 - smoothstep(R * mix(0.6, 0.75, sFar()), R, distance(iPos.xyz, uEye.xyz))) * sKept(); }';

  /** The shared shader head of js/fp/stones.js, with the reach of the sight. */
  function common(src) {
    if (!src.includes(REACH) || !src.includes(SHOW)) return src;
    return src.replace('uniform vec4 uEye; uniform float uLens;', `uniform vec4 uEye; uniform float uLens;
    uniform vec4 uGrit; // stretch, clock, share beyond the map, lift
    attribute float iBorn;
    uniform vec3 uGnd;
    bool sOut() { return iPos.x < 0.999 || iPos.z < 0.999 || iPos.x > uGnd.x * (uGnd.y - 1.0) - 0.999 || iPos.z > uGnd.x * (uGnd.z - 1.0) - 0.999; }`)
      .replace(REACH, `sLoose()`)
      .replace('float sReach() {', `float sLoose() {
      float r0 = clamp(iPos.w * 230.0, 16.0, 64.0), b = min(uEye.w, r0);
      if (uGrit.x <= 1.0) return b;
      float r1 = mix(r0, clamp(iPos.w * 230.0 * (${BOOST.toFixed(2)} + (1.0 - iMix.x) * 0.7 + iGnd.x * 0.2), ${(16 * BOOST).toFixed(1)}, 64.0), clamp((uGrit.x - 1.0) * 0.5, 0.0, 1.0));
      return max(b, min(${FARTHEST.toFixed(1)}, r1 * uGrit.x));
    }
    float sReach() {`)
      .replace(SHOW, `float sShow() {
      float R = sReach(), d = distance(iPos.xyz, uEye.xyz);
      float v = (1.0 - smoothstep(R * mix(0.6, 0.75, sFar()), R, d)) * sKept();
      if (sFar() > 0.5) return v;
      if (uGrit.x <= 1.0) return sOut() ? 0.0 : v;
      v = (1.0 - smoothstep(R * (0.6 + 0.05 * uGrit.z), R, d)) * sKept();
      float b = min(uEye.w, clamp(iPos.w * 230.0, 16.0, 64.0));
      float late = smoothstep(0.0, 1.0, (uGrit.y - iBorn) / ${FADE.toFixed(2)} * 1.4 - fract(iForm.w * 17.3) * 0.4);
      if (sOut()) return v * late * uGrit.z;
      return max((1.0 - smoothstep(b * 0.6, b, d)) * sKept(), v * late);
    }
    float sLent() { return uGrit.x <= 1.0 ? 0.0 : uGrit.z * (1.0 - sFar()) * smoothstep(25.0, 70.0, distance(iPos.xyz, uEye.xyz)); }`);
  }

  /** Seats stones beyond the map on their own plane and calms small ones. */
  function patch(src, shade) {
    const gnd = 'uniform highp sampler2D tGnd; uniform vec3 uGnd;';
    src = src.replace(gnd, 'uniform highp sampler2D tGnd;');
    if (shade) return src
      .replace('p.y = gndAt(p.xz) + 0.008 + 0.0006 * distance(iPos.xyz, uEye.xyz);',
        'p.y = (sOut() ? iPos.y + iGnd.z * o.x + iGnd.w * o.y : gndAt(p.xz)) + 0.008 + 0.0006 * distance(iPos.xyz, uEye.xyz) * (1.0 - 0.4 * uGrit.z);')
      .replace('gl_Position = show > 0.0', 'vK *= 1.0 + sLent() * (0.15 + 0.9 * (1.0 - iMix.x));\n          gl_Position = show > 0.0')
      .replace('float k = min(0.6,', 'float k = clamp(vQ.w, 0.0, 1.0) * min(0.6,')
      .replace(' * vQ.w * smoothstep(0.6, 0.9, d0);', ' * smoothstep(0.6, 0.9, d0);');
    return src.replace('float lie = bend > 0.0 ? gndAt(iPos.xz + q.xz) - iPos.y : plane;',
      'float lie = bend > 0.0 && !sOut() ? gndAt(iPos.xz + q.xz) - iPos.y : plane;')
      .replace('int kind = int(sKind() + 0.5)', `float lent = sLent();
          if (lent > 0.0) vStone *= 1.0 + lent * (uGrit.w + crust * (vec3(0.25, 0.85, 1.2) + 0.3 * s2) - (1.0 - wG) * (1.0 - crust) * vec3(0.3, 0.32, 0.3));
          int kind = int(sKind() + 0.5)`)
      .replace('float tall = iForm.z * show;', 'float tall = iForm.z * show * (1.0 + lent * (crust * 0.8 + (1.0 - iMix.x) * 0.6));')
      .replace('float show = vS.y, soft = vS.w, crust = vUV.z;', 'float show = clamp(vS.y, 0.0, 1.0), soft = clamp(vS.w, 0.0, 1.0), crust = clamp(vUV.z, 0.0, 1.0);');
  }

  /** Called once by js/fp/stones.js when its sets are made. */
  function attach(THREE, uni, sets) {
    if (!U.uGrit.value) U.uGrit.value = new THREE.Vector4(1, 1, 0, 0);
    uni.uGrit = U.uGrit;
    for (const o of sets) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(o.cap), 1).setUsage(THREE.DynamicDrawUsage);
      o.sg.setAttribute('iBorn', a); o.qg.setAttribute('iBorn', a);
      o.born = a;
    }
  }

  let s = 1, clock = 1, cells = new Map(), at = null, dirty = false, on = false;
  let ground = null, G = null, O = null, epoch = -1, ver = -1, gen = -1, owner = null, spiceV = -1, blocks = [];
  let fit = MOST, list = [], next = 0, margin = [], round = 0, asked = 1;
  const hist = new Float32Array(64);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const key = (cx, cz) => cx * 4096 + cz + 2048;

  /** The ground beyond the map, seated on the outer mesh. */
  function outer(terrain, g) {
    if (!terrain.rim || !terrain.rim.reader) return null;
    const R = terrain.rim.reader(g), W = g.W, H = g.H;
    const o = { y: 0, gx: 0, gz: 0, rock: 0, cliff: 0, spice: 0, swell: 0 };
    const off = (x, z) => x < 0 || z < 0 || x > W || z > H;
    const y = (x, z) => (off(x, z) ? R.at(x, z).y + 0.04 : g.at(x, z).y);
    const at2 = (x, z) => {
      const q = R.at(x, z);
      if (!off(x, z)) return q;
      o.rock = q.rock; o.cliff = q.cliff; o.spice = q.spice; o.swell = q.swell; o.y = q.y + 0.04;
      o.gx = (y(x + 1, z) - y(x - 1, z)) / 2; o.gz = (y(x, z + 1) - y(x, z - 1)) / 2;
      return o;
    };
    const grows = (x, z) => (x < 1 || z < 1 || x > W - 1 || z > H - 1) && R.grows(x, z);
    return { at: at2, rockAt: R.rockAt, W, H, version: g.version, pad: R.pad, grows };
  }

  let owed = new Set(), snap = null, planId = 0;
  let seenI = new Int32Array(4096), seenD = new Float64Array(4096);

  function spiceOf(cx, cz, g = G) {
    const C = D.FPScatter.CELL;
    let v = 0;
    if (g.spiceAt) { for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) v += g.spiceAt((cx + i / 2) * C, (cz + j / 2) * C); }
    else for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) v += g.at((cx + i / 2) * C, (cz + j / 2) * C).spice;
    return v;
  }

  const atRim = (cx, cz, C) => !!O && (cx * C < 4 || cz * C < 4 || (cx + 1) * C > G.W - 4 || (cz + 1) * C > G.H - 4);

  function lay(L, cx, cz, born, g = G, bs = L.blocks) {
    const S = D.FPScatter, C = S.CELL, T = S.STRIDE, block = L.blockedIn ? L.blockedIn(cx, cz, bs) : L.blocked();
    let c = S.scatterCell(g, cx, cz, block);
    if (atRim(cx, cz, C)) {
      const o = S.scatterCell(O, cx, cz, block, true);
      if (o.length) { const b = new Float32Array(c.length + o.length); b.set(c); b.set(o, c.length); c = b; }
    }
    let top = 0;
    const r = new Float64Array((c.length / T) * 2);
    for (let i = 0, k = 0; i < c.length; i += T, k += 2) {
      r[k] = baseReach(c[i + 3]); r[k + 1] = fullReach(c[i + 3], c[i + 8], c[i + 12]);
      top = Math.max(top, r[k + 1]);
    }
    return { cx, cz, c, r, spice: spiceOf(cx, cz, g), born, top, round: 0, owed: null, seen: 0, d: null, k: null, n: 0 };
  }

  function cell(L, cx, cz) {
    cells.set(key(cx, cz), lay(L, cx, cz, clock));
    api.stats.built++;
  }

  /** Lays out a cell that changed while it was out of sight, as it was when it changed. */
  function settle(L, k, e) {
    const o = e.owed, n = lay(L, e.cx, e.cz, e.born, o.g, o.bs);
    n.round = e.round;
    cells.set(k, n);
    owed.delete(k);
    api.stats.relaid++;
    return n;
  }

  function relay(L, k, e, spice) {
    const C = D.FPScatter.CELL;
    if (atRim(e.cx, e.cz, C) || !G.copy || !L.blockedIn) {
      const n = lay(L, e.cx, e.cz, e.born);
      n.round = e.round;
      cells.set(k, n);
      api.stats.relaid++;
      return;
    }
    if (!snap) snap = { g: G.copy(), bs: L.blocks };
    e.spice = spice;
    e.owed = snap;
    owed.add(k);
  }

  function follow(L) {
    const C = D.FPScatter.CELL;
    if (L.epoch !== epoch || L.ground !== ground) {
      epoch = L.epoch; ground = L.ground; G = L.G; O = outer(ground, G);
      cells = new Map(); owed = new Set(); snap = null;
      blocks = L.blocks; spiceV = G.version(); ver = L.ver; at = null; dirty = true;
      return;
    }
    if (L.ver === ver) return;
    ver = L.ver;
    let moved = null;
    if (L.blocks !== blocks) {
      const was = new Set(blocks.map((b) => b[4])), is = new Set(L.blocks.map((b) => b[4]));
      moved = blocks.filter((b) => !is.has(b[4])).concat(L.blocks.filter((b) => !was.has(b[4])));
      if (!moved.length) moved = null;
      blocks = L.blocks;
    }
    const spiced = G.version() !== spiceV;
    dirty = true;
    if (!spiced && !moved) return;
    spiceV = G.version();
    snap = null;
    for (const [k, e] of cells) {
      const hit = moved && moved.some((b) => Math.abs((e.cx + 0.5) * C - b[0]) < b[2] + C && Math.abs((e.cz + 0.5) * C - b[1]) < b[3] + C);
      if (!hit && !spiced) continue;
      const v = spiceOf(e.cx, e.cz);
      if (hit || Math.abs(v - e.spice) > 0.2) relay(L, k, e, v);
    }
    snap = null;
    dirty = true;
  }

  const inView = (dx, dz, fx, fz, c, sn, pad) => Math.abs(dz * fx - dx * fz) * c - (dx * fx + dz * fz) * sn <= pad;

  function plan(x, z, fx, fz, half, reach) {
    const C = D.FPScatter.CELL, R = reach + STEP, pad = O ? O.pad : 0;
    const c0 = Math.cos(half + TURN), s0 = Math.sin(half + TURN), c1 = Math.cos(half + 0.3), s1 = Math.sin(half + 0.3);
    list = []; margin = []; next = 0; planId++;
    let x0 = x, x1 = x, z0 = z, z1 = z;
    for (let i = -4; i <= 4; i++) {
      const a = (i / 4) * (half + 0.3), dx = fx * Math.cos(a) - fz * Math.sin(a), dz = fz * Math.cos(a) + fx * Math.sin(a);
      x0 = Math.min(x0, x + dx * R); x1 = Math.max(x1, x + dx * R); z0 = Math.min(z0, z + dz * R); z1 = Math.max(z1, z + dz * R);
    }
    const lo = Math.floor(-pad / C), hiX = Math.min(Math.ceil((G.W + pad) / C), Math.floor((x1 + C) / C)), hiZ = Math.min(Math.ceil((G.H + pad) / C), Math.floor((z1 + C) / C));
    const fromX = Math.max(lo, Math.floor((x0 - C) / C));
    for (let cz = Math.max(lo, Math.floor((z0 - C) / C)); cz <= hiZ; cz++) {
      const ez = Math.max(cz * C - z, 0, z - (cz + 1) * C), mz = (cz + 0.5) * C - z;
      for (let cx = fromX; cx <= hiX; cx++) {
        const ex = Math.max(cx * C - x, 0, x - (cx + 1) * C);
        if (ex > R + 1 || ez > R + 1) continue;
        const d = Math.hypot(ex, ez);
        if (d > R) continue;
        const mx = (cx + 0.5) * C - x;
        if (inView(mx, mz, fx, fz, c0, s0, STEP + SIDE + 6)) list.push({ d, cx, cz, key: key(cx, cz), e: null, from: 0, to: 0 });
        else if (inView(mx, mz, fx, fz, c1, s1, STEP + SIDE + 6)) margin.push({ d, cx, cz, key: key(cx, cz) });
      }
    }
    const byD = (a, b) => a.d - b.d;
    list.sort(byD); margin.sort((a, b) => b.d - a.d);
    if (cells.size > 4000) for (const [k, e] of cells) if (Math.hypot((e.cx + 0.5) * C - x, (e.cz + 0.5) * C - z) > FARTHEST + 40) { cells.delete(k); owed.delete(k); }
  }

  /** Lays out missing cells, nearest first, within this frame's share. */
  function build(L) {
    const t0 = now();
    let made = 0;
    for (; next < list.length; next++) {
      const e = list[next];
      if (cells.has(e.key)) continue;
      if (made && now() - t0 > api.build) return made;
      cell(L, e.cx, e.cz); made++;
    }
    // Beside the view, so that a pan finds them ready.
    for (let side = 0; margin.length; ) {
      const e = margin[margin.length - 1], c = cells.get(e.key);
      if (!c || c.owed) {
        if ((made || side) && now() - t0 > api.build) return made;
        if (c) settle(L, e.key, c); else cell(L, e.cx, e.cz);
        side++;
      }
      margin.pop();
    }
    for (const k of owed) {
      if (now() - t0 > api.build) break;
      settle(L, k, cells.get(k));
    }
    return made;
  }

  /** The stones of a cell in sight from where the plan was made, and how far off they are. */
  function sight(e, x, z, fx, fz, c, sn, S) {
    const a = e.c, m = a.length / S;
    if (!e.d) { e.d = new Float64Array(m); e.k = new Int32Array(m); }
    let n = 0;
    for (let i = 0, k = 0; i < a.length; i += S, k++) {
      const dx = a[i] - x, dz = a[i + 2] - z;
      if (!inView(dx, dz, fx, fz, c, sn, STEP + SIDE)) continue;
      e.d[n] = Math.hypot(dx, dz); e.k[n++] = k;
    }
    e.n = n; e.seen = planId;
  }

  const reachAt = (b, f, s, k) => (s <= 1 ? b : Math.max(b, Math.min(FARTHEST, (b + (f - b) * k) * s)));

  function gather(L, x, z, fx, fz, half, want, was) {
    const S = D.FPScatter.STRIDE, scan = L.scan, yard = D.FPYard && D.FPYard.state ? D.FPYard : null;
    const c = Math.cos(half + TURN), sn = Math.sin(half + TURN);
    const cap = Math.min(BUDGET, scan.far.cap - L.laidFar);
    const wk = clamp((want - 1) * 0.5, 0, 1);
    let m = 0;
    hist.fill(0);
    for (let l = 0; l < list.length; l++) {
      const q = list[l];
      let e = cells.get(q.key);
      if (e && e.owed) e = settle(L, q.key, e);
      q.e = null;
      if (!e || !e.c.length || q.d > e.top * want + STEP) continue;
      if (e.seen !== planId) sight(e, x, z, fx, fz, c, sn, S);
      q.e = e; q.from = m;
      if (m + e.n > seenI.length) {
        const i2 = new Int32Array(Math.max(seenI.length * 2, m + e.n)), d2 = new Float64Array(i2.length);
        i2.set(seenI.subarray(0, m)); d2.set(seenD.subarray(0, m));
        seenI = i2; seenD = d2;
      }
      const r = e.r;
      for (let j = 0; j < e.n; j++) {
        const k = e.k[j], d = e.d[j], f = r[k * 2 + 1];
        if (d > reachAt(r[k * 2], f, want, wk) + STEP) continue;
        hist[Math.min(63, Math.floor((d / f) * 12))]++;
        seenI[m] = k; seenD[m++] = d;
      }
      q.to = m;
    }
    let sum = 0;
    fit = MOST;
    for (let i = 0; i < 64; i++) { sum += hist[i]; if (sum > cap) { fit = Math.max(1.2, (i - 1) / 12); break; } }
    const use = Math.min(want, Math.max(fit, Math.min(s, want))), uk = clamp((use - 1) * 0.5, 0, 1);
    scan.far.n = L.laidFar; scan.near.n = L.laidNear;
    scan.far.born.array.fill(0, 0, L.laidFar); scan.near.born.array.fill(0, 0, L.laidNear);
    let n = 0, beyond = 0;
    round++;
    const wc = was ? Math.cos(was.half + TURN) : 0, ws = was ? Math.sin(was.half + TURN) : 0, C = D.FPScatter.CELL;
    for (let l = 0; l < list.length; l++) {
      const q = list[l], e = q.e;
      if (!e || q.d > e.top * use + STEP) continue;
      // Ground that comes into view from the side rises instead of appearing at once.
      if (was && e.round !== round - 1 && !inView((e.cx + 0.5) * C - was.x, (e.cz + 0.5) * C - was.z, was.fx, was.fz, wc, ws, STEP + SIDE + 6)) e.born = clock;
      e.round = round;
      const a = e.c, r = e.r;
      for (let j = q.from; j < q.to; j++) {
        const k = seenI[j], d = seenD[j], i = k * S;
        if (use !== want && d > reachAt(r[k * 2], r[k * 2 + 1], use, uk) + STEP) continue;
        if (yard && yard.cleared(a[i], a[i + 2], a[i + 3])) continue;
        const o = scan.slot(d, a[i + 3], STEP);
        if (!o) continue;
        const out = o.data, at0 = o.n * S;
        for (let t = 0; t < S; t++) out[at0 + t] = a[i + t];
        o.born.array[o.n++] = e.born;
        n++;
        if (d > 64) beyond++;
      }
    }
    scan.end();
    for (const o of [scan.far, scan.near]) {
      o.born.clearUpdateRanges(); o.born.addUpdateRange(0, Math.max(1, o.n)); o.born.needsUpdate = true;
    }
    api.stats.stones = n; api.stats.beyond = beyond; api.stats.gathers++;
    at.use = use;
  }

  function release() {
    if (U.uGrit.value) U.uGrit.value.set(1, clock, 0, 0);
    if (on && owner && owner.lend) owner.lend.restore();
    on = false; s = 1; at = null; fit = MOST; asked = 1;
    const st = api.stats; st.s = 1; st.stones = st.beyond = 0;
  }

  const api = {
    MOST, FARTHEST, BUDGET, FADE, reachOf, stretch, common, patch, attach, U,
    off: false, build: BUILD, lift: 0.15,
    stats: { s: 1, stones: 0, beyond: 0, gathers: 0, built: 0, relaid: 0, ms: 0, worst: 0 },

    /** How far a stone of radius r has risen at `d` metres, as the shader shows it. */
    show(r, d, rock, spice, born = 0, seed = 0, out = false) {
      const b = baseReach(r), v = 1 - smooth(b * 0.6, b, d);
      if (!on) return out ? 0 : v;
      const R = reachOf(r, s, rock, spice), k = smooth(1, 1.8, s), q = (seed * 17.3) % 1;
      const late = smooth(0, 1, ((clock - born) / FADE) * 1.4 - q * 0.4);
      const w = (1 - smooth(R * (0.6 + 0.05 * k), R, d)) * late;
      return out ? w * k : Math.max(v, w);
    },
    get on() { return on; },
    get cells() { return cells; },
    get owed() { return owed.size; },

    /** After the scatter is shown and before the ground-view frame is drawn. */
    begin(camera, zoom, dt) {
      const sc = D.FPScatter && D.FPScatter.live, L = sc && sc.lend;
      if (api.off || !L || !L.ground || !L.scan.far.born) { if (on) release(); return; }
      const want = stretch(zoom);
      // A sight that shuts at once was left with the tank.
      if (on && want <= 1.001 && asked > 1.5) release();
      if (!on && want <= 1.001) return;
      const t0 = now();
      dt = clamp(dt || 0, 0, 0.1);
      clock += dt;
      if (owner !== sc) { owner = sc; epoch = -1; }
      follow(L);
      if (!on) { on = true; at = null; fit = MOST; clock += FADE; }
      asked = want;
      const goal = Math.min(want, fit);
      const step = EASE * s * Math.min(dt, 0.034) * (want < s && want <= 1.001 ? 1.1 : 1);
      s = goal > s ? Math.min(goal, s + step) : Math.max(goal, s - step);
      if (want <= 1.001 && s <= 1.001) { release(); return; }
      const e = camera.matrixWorld.elements, fl = Math.hypot(e[8], e[10]);
      if (fl > 0.3) {
        const fx = -e[8] / fl, fz = -e[10] / fl, p = camera.position;
        const half = Math.atan(1 / camera.projectionMatrix.elements[0]);
        const reach = Math.min(FARTHEST, 64 * Math.min(MOST, Math.max(want, s)));
        const turned = at ? fx * at.fx + fz * at.fz : 0;
        const moved = !at || Math.hypot(p.x - at.x, p.z - at.z) > STEP || turned < Math.cos(TURN) || half > at.half + 0.005 || half < at.half - 0.08 || reach > at.reach + 0.01 || reach < at.reach - 30;
        let was = null;
        if (moved) {
          const h = half + (at && half > at.half ? 0.06 : 0.01);
          plan(p.x, p.z, fx, fz, h, reach);
          was = at;
          at = { x: p.x, z: p.z, fx, fz, half: h, reach, use: 0 };
          dirty = true;
        }
        if (build(L)) dirty = true;
        if (dirty || gen !== L.gen || s > at.use || (fit > at.use && want > at.use)) {
          gather(L, at.x, at.z, at.fx, at.fz, at.half, Math.min(MOST, Math.max(want, s)), was);
          dirty = false; gen = L.gen;
        }
        if (s > at.use) s = at.use;
      }
      L.shown();
      U.uGrit.value.set(Math.max(s, 1.0011), clock, smooth(1, 1.8, s), api.lift);
      const st = api.stats, ms = now() - t0;
      st.s = s; st.ms = ms; if (ms > st.worst) st.worst = ms;
    },

    /** After that frame. */
    end() { if (on && U.uGrit.value) { U.uGrit.value.x = 1; U.uGrit.value.z = 0; } },
  };
  D.FPSightGravel = api;
})(typeof window !== 'undefined' ? window : globalThis);
