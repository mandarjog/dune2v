/* global Dune2 */
/**
 * Each man's own kit, seen from the ornithopter.
 *
 * The kits of the tank view (js/fp/kitbag.js) are kept in one table on the GPU. A copy of the
 * flight figures has the plain loaf folded flat and room for one kit, which each man fills with
 * the kit he carries in the tank view. His uniform wears as it does there. Full and light figures
 * wear the same kit, so the dissolve between them moves nothing.
 *
 * No draw calls and no shaders are added. No pose, muzzle or man is moved. Helmets and house
 * markings are left alone.
 * `D.AirKit.off = true` or ?airkit=0 restores the plain pack. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const NK = 6, NW = 6, TW = 1024, BONES = 17;
  const NATIONS = ['usa', 'ger', 'uk'];
  const PACK = { usa: '#645e48', ger: '#5a4632', uk: '#726850' };
  const STRAP = { usa: [0.2, 0.175, 0.1], ger: [0.07, 0.042, 0.026], uk: [0.26, 0.23, 0.14] };
  const BUTTON = { usa: '#6b5a38', ger: '#6e6a60', uk: '#8a7040' };
  // How the braces run over the back: 0 straight, 1 crossed, 2 one sling, 3 sling the other way, 4 Y, 5 wide braces.
  const BRACES = { usa: [0, 4, 2, 1, 5, 3], ger: [4, 1, 0, 4, 5, 2], uk: [0, 1, 2, 5, 3, 4] };
  // Rolls and packs of each kit are pulled apart in tone, so that they read from the air.
  const ROLLS = {
    usa: [[1.35, 1.3, 1.2], [0.72, 0.75, 0.82], [1, 1, 1], [0.7, 0.72, 0.8], [1.3, 1.25, 1.12], [1.25, 1.22, 1.1]],
    ger: [[1.25, 1.25, 1.2], [0.85, 0.88, 0.85], [1.35, 1.3, 1.15], [1.15, 1.18, 1.15], [1, 1, 1], [0.8, 0.82, 0.8]],
    uk: [[0.75, 0.78, 0.75], [1, 1, 1], [0.85, 0.78, 0.72], [0.8, 0.85, 0.8], [0.8, 0.75, 0.72], [0.9, 0.82, 0.75]],
  };
  const PACKS = {
    usa: [[0.82, 0.85, 0.82], [1.2, 1.15, 1.05], [0.95, 1.0, 0.95], [1.3, 1.25, 1.1], [0.78, 0.82, 0.78], [0.9, 0.85, 0.8]],
    ger: [[1.1, 1.0, 0.9], [1.2, 1.15, 1.05], [0.85, 0.88, 0.85], [1, 1, 1], [1.2, 1.05, 0.9], [1.25, 1.2, 1.1]],
    uk: [[1.2, 1.18, 1.1], [0.82, 0.85, 0.85], [1.25, 1.2, 1.1], [0.95, 0.92, 0.88], [1.2, 1.18, 1.05], [1.2, 1.15, 1.05]],
  };
  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airkit') === '0'; } catch (e) { off = false; }
  const never = off;
  let seed = 262;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  rnd.__own = true;
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
  const mix = (a, b, k) => a + (b - a) * k;
  const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  function dice(id, i) {
    const t = id + ':' + i;
    let h = 2166136261 ^ 262;
    for (let k = 0; k < t.length; k++) h = Math.imul(h ^ t.charCodeAt(k), 16777619);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  }
  const src = () => D.FPKitBag;

  // ---------- who carries what ----------
  /** The kit of man i of squad id. The first two men carry what they carry in the tank view. */
  function kitOf(nat, id, i) {
    const K = src();
    if (!K || !K.kitOf || !NATIONS.includes(nat)) return null;
    const used = [], worn = [];
    let out = null;
    for (let j = 0; j <= i; j++) {
      const k = K.kitOf(nat, id, j);
      let kit = k.kit, wear = k.wear;
      if (j >= 2) {
        for (let s = 0; s < NK && used.includes(kit); s++) kit = (kit + 1) % NK;
        for (let s = 0; s < NW && worn.includes(wear); s++) wear = (wear + 1) % NW;
      }
      used.push(kit); worn.push(wear);
      if (j === i) {
        const all = K._ && K._.KITS && K._.KITS[nat], E = all && all[kit];
        out = { nat, kit, wear, tone: Math.floor(dice(id, i) * 4), name: E ? E.name : k.name, parts: E ? E.parts.slice() : k.parts.slice() };
      }
    }
    return out;
  }
  const PER = NK * NW * 4;
  // The nation rides along, since three.js does not send a shared material's uniforms again for each draw.
  const code = (k) => 2 * (1 + k.kit + NK * (k.wear + NW * k.tone) + PER * Math.max(0, NATIONS.indexOf(k.nat)));
  function decode(v) {
    const c = Math.floor(v / 2) - 1;
    return c < 0 ? null : { kit: c % NK, wear: Math.floor(c / NK) % NW, tone: Math.floor(c / (NK * NW)) % 4, nat: NATIONS[Math.floor(c / PER)] };
  }

  // ---------- the table of kits ----------
  let T = null, table = null, job = null, text = null, tries = 0;
  const texU = { value: null };
  const sets = [];

  function extract() {
    const A_KIT = '    gLow = 1.0 - smoothstep(0.2, 1.6, y);';
    const sh = {
      vertexShader: 'attribute vec4 kit; vKit = kit; vLod vAx = normalize(gSk[0]); vAy = normalize(gSk[1]);',
      fragmentShader: '#include <common>\nvec3 gB = vec3(0.0); float packD = max( pack = gIn(packD, e) * trunk; halo = min(min(pouchD, bagD), min(packD, min(beltD, min(braceD, crossD))));\n    o = mix(o, uButton * (0.8 + 0.4 * w1.g), metal);\n' + A_KIT,
    };
    if (!src()._.shade(sh)) throw new Error('kit shading missing');
    const f = sh.fragmentShader, at = f.indexOf(A_KIT), w0 = f.indexOf('vec4 kbWear('), w1 = f.indexOf('}', w0);
    if (at < 0 || w0 < 0 || w1 < 0) throw new Error('kit shading missing');
    const kit = f.slice(at + A_KIT.length).replace(/#ifndef G_FAR[\s\S]*?#endif/, '')
      .replace('diffuseColor.rgb = max(kc, 0.0);', 'diffuseColor.rgb = max(kc, 0.0) * akLook;')
      .replace(/float kPx = max\(vLod \* 0\.0022, 5e-4\);/, 'float kPx = max(akPx * 1.2, 5e-4);');
    if (!kit.includes('akPx') || !kit.includes('akLook')) throw new Error('kit shading changed');
    return { kit, wear: f.slice(w0, w1 + 1) };
  }

  /** One kit of the tank view, with its items found. */
  function read(K, nat, k, lo) {
    const d = K.kitData, [s, c] = (lo ? K.farRanges : K.ranges)[nat][k], I = lo ? K.farIdx : K.kitIdx;
    const map = new Map(), V = [], idx = [];
    for (let i = 0; i < c; i++) {
      const v = I[s + i];
      let o = map.get(v);
      if (o === undefined) {
        o = V.length; map.set(v, o);
        const w = [0, 1, 2].map((j) => [d.si[v * 4 + j], d.sw[v * 4 + j]]).sort((a, b) => b[1] - a[1]);
        V.push({ p: [d.p[v * 3], d.p[v * 3 + 1], d.p[v * 3 + 2]], n: [d.n[v * 3], d.n[v * 3 + 1], d.n[v * 3 + 2]], uv: [d.uv[v * 2], d.uv[v * 2 + 1]],
          c: [d.reg[v * 4], d.reg[v * 4 + 1], d.reg[v * 4 + 3]], k: d.reg[v * 4 + 2] - 2, d: d.kit[v * 4], ao: d.kit[v * 4 + 1], wear: d.kit[v * 4 + 2], w: d.kit[v * 4 + 3],
          b0: w[0][0], b1: w[1][0], h: w[0][1] / (w[0][1] + w[1][1] || 1) });
      }
      idx.push(o);
    }
    const up = V.map((_, i) => i), find = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    for (let i = 0; i < idx.length; i += 3) { const a = find(idx[i]); up[find(idx[i + 1])] = a; up[find(idx[i + 2])] = a; }
    const weld = new Map();
    V.forEach((v, i) => { const q = v.p.map((x) => Math.round(x * 1000)).join(); if (weld.has(q)) up[find(i)] = find(weld.get(q)); else weld.set(q, i); });
    const parts = new Map();
    V.forEach((v, i) => { v.part = find(i); let P = parts.get(v.part); if (!P) parts.set(v.part, (P = { lo: [9, 9, 9], hi: [-9, -9, -9], roll: false, pack: false }));
      for (let j = 0; j < 3; j++) { P.lo[j] = Math.min(P.lo[j], v.p[j]); P.hi[j] = Math.max(P.hi[j], v.p[j]); }
      if (v.d === 2) P.roll = true; if ([1, 8, 9, 12].includes(v.d)) P.pack = true; });
    for (const v of V) {
      const P = parts.get(v.part), big = (P.hi[0] - P.lo[0]) > 0.19 && (P.hi[1] - P.lo[1]) > 0.15;
      const soft = v.k < 2 || v.k > 5;
      const t = v.d === 2 || v.d === 3 ? ROLLS[nat][k] : soft && ([1, 7, 8, 9, 10, 12].includes(v.d) || (big && v.k === 0)) ? PACKS[nat][k] : [1.05, 1.05, 1.05];
      v.c = v.c.map((x, j) => x * t[j]);
      if (P.roll && v.d === 2) {
        // A fuller roll, inside the room the arms leave free.
        const back = src()._.back(v.p[0], v.p[1]);
        v.p[2] = back - (back - v.p[2]) * 1.12;
        v.p[1] = Math.min(Math.max(1.415, v.p[1]), v.p[1] + v.n[1] * 0.008);
        v.p[0] = Math.max(-0.168, Math.min(0.168, v.p[0] + v.n[0] * 0.006));
      }
      // Below the house markings on the shoulders.
      if (v.p[1] > 1.3) {
        const k = v.p[1] - 1.3, top = 0.1 - 0.035 * sm((Math.abs(v.p[0]) - 0.07) / 0.05);
        v.p[1] = 1.3 + top * (1 - Math.exp(-k / top));
      }
    }
    return { V, idx, parts };
  }

  /** Fewer triangles for the light figure. Each item keeps its outline and its paint. */
  function thinner(kit, cell) {
    const of = new Int32Array(kit.V.length), cells = new Map(), V = [], idx = [], seen = new Set();
    kit.V.forEach((v, i) => {
      const P = kit.parts.get(v.part), size = Math.min(P.hi[0] - P.lo[0], P.hi[1] - P.lo[1]);
      const s = Math.min(cell, Math.max(0.022, size * 0.6)), det = v.d === 3 ? 1 : 0;
      const q = v.part + ',' + det + ',' + Math.floor((v.p[0] - P.lo[0]) / s) + ',' + Math.floor((v.p[1] - P.lo[1]) / s) + ',' + Math.floor((v.p[2] - P.lo[2]) / (s * 0.8));
      let o = cells.get(q);
      if (o === undefined) { o = V.length; cells.set(q, o); V.push({ p: [0, 0, 0], n: [0, 0, 0], uv: [0, 0], ao: 0, k: 0, v, c: v.c }); }
      const w = V[o];
      for (let j = 0; j < 3; j++) { w.p[j] += v.p[j]; w.n[j] += v.n[j]; }
      w.uv[0] += v.uv[0]; w.uv[1] += v.uv[1]; w.ao += v.ao; w.k++;
      of[i] = o;
    });
    for (let i = 0; i < kit.idx.length; i += 3) {
      const a = of[kit.idx[i]], b = of[kit.idx[i + 1]], c = of[kit.idx[i + 2]];
      if (a === b || b === c || a === c) continue;
      const key = [a, b, c].sort((x, y) => x - y).join();
      if (seen.has(key)) continue;
      seen.add(key); idx.push(a, b, c);
    }
    const out = V.map((w) => {
      const l = Math.hypot(w.n[0], w.n[1], w.n[2]), n = l > 1e-3 ? w.n.map((x) => x / l) : w.v.n.slice();
      const p = w.p.map((x, j) => x / w.k + n[j] * 0.008);
      p[0] = Math.max(-0.17, Math.min(0.17, p[0]));
      p[1] = Math.max(0.86, Math.min(1.4, p[1]));
      return Object.assign({}, w.v, { p, n, uv: w.uv.map((x) => x / w.k), ao: w.ao / w.k });
    });
    return { V: out, idx };
  }

  function* building() {
    const K = src()._.kits();
    if (!K || !K.kitData || !K.farRanges) throw new Error('no kits');
    const kits = [], col = new T.Color();
    for (const nat of NATIONS) {
      const full = [], light = [];
      let sum = 0, area = 0;
      for (let k = 0; k < NK; k++) {
        const f = read(K, nat, k, true);
        full.push(f);
        for (let i = 0; i < f.idx.length; i += 3) {
          const a = f.V[f.idx[i]], b = f.V[f.idx[i + 1]], c = f.V[f.idx[i + 2]];
          const u = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], v = [c.p[0] - a.p[0], c.p[1] - a.p[1], c.p[2] - a.p[2]];
          const s = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
          sum += s * lum(a.c); area += s;
        }
        yield;
      }
      // As bright as the loaf they replace.
      col.set(PACK[nat]);
      const want = lum([col.r, col.g, col.b]) * 1.05, gain = Math.max(0.85, Math.min(1.4, want / ((sum / area) * 0.8)));
      for (const f of full) {
        for (const v of f.V) v.c = v.c.map((x) => Math.min(0.6, x * gain));
        light.push(thinner(f, 0.05));
        yield;
      }
      kits.push({ full, light, gain });
    }
    let total = 36;
    for (const N of kits) for (const k of [...N.full, ...N.light]) total += Math.ceil(k.idx.length / 4) + k.V.length * 4;
    const rows = Math.ceil(total / TW), data = new Float32Array(TW * rows * 4);
    let at = 36, ft = 0, lt = 0;
    const most = kits.map(() => [0, 0]);
    kits.forEach((N, n) => [N.full, N.light].forEach((L, lo) => L.forEach((k, i) => {
      const ix = at, vs = ix + Math.ceil(k.idx.length / 4);
      data.set([ix, k.idx.length, vs, k.V.length], ((n * 2 + lo) * NK + i) * 4);
      data.set(k.idx, ix * 4);
      k.V.forEach((v, j) => {
        data.set([v.p[0], v.p[1], v.p[2], v.k + 16 * v.d, v.n[0], v.n[1], v.n[2], v.ao, v.c[0], v.c[1], v.c[2], v.w,
          v.uv[0], v.uv[1], v.wear, v.b0 + 4 * v.b1 + Math.min(0.99, v.h)], (vs + j * 4) * 4);
      });
      at = vs + k.V.length * 4;
      most[n][lo] = Math.max(most[n][lo], k.idx.length);
      if (lo) lt += k.idx.length / 3; else ft += k.idx.length / 3;
    })));
    if (!data.every(Number.isFinite)) throw new Error('bad kit');
    const tex = new T.DataTexture(data, TW, rows, T.RGBAFormat, T.FloatType);
    tex.needsUpdate = true;
    if (texU.value) texU.value.dispose();
    texU.value = tex;
    table = { tex, most, kits };
    api.stats.prepared = 18;
    api.stats.fullTris = Math.round(ft / 18);
    api.stats.lightTris = Math.round(lt / 18);
    api.stats.bytes += data.byteLength;
  }

  /** Ahead of a flight, a little at a time. True once nothing is left to do. */
  function prepare(three, ms = Infinity) {
    if (never || api.failed) return true;
    if (table) return ahead(ms);
    if (three) T = T || three;
    const K = src();
    if (!K || !K._ || !K.prepare || !T || K.failed) return true;
    if (K.off) return true;
    const t0 = performance.now();
    try {
      return own(() => {
        if (!job) {
          if (!K.prepare(T)) return true;
          text = text || extract();
          if (job === null && ms !== Infinity && performance.now() - t0 >= ms) { job = building(); return false; }
          job = building();
        }
        for (;;) {
          if (job.next().done) { job = null; return ahead(Math.max(0, ms - (performance.now() - t0))); }
          if (performance.now() - t0 >= ms) return false;
        }
      });
    } catch (e) { job = null; drop(e); return true; } finally { api.stats.prepMs += performance.now() - t0; }
  }

  function ahead(ms) {
    const t0 = performance.now();
    try {
      for (const E of sets) {
        if (E.mine) continue;
        E.mine = own(() => figure(E.geo, E.nat, E.lo, E.info));
        if (performance.now() - t0 >= ms) return sets.every((e) => e.mine);
      }
    } catch (e) { drop(e); }
    return true;
  }

  // ---------- shading ----------
  const VPARS = `
    uniform highp sampler2D akTex;
    vec4 akAt(int i) { return texelFetch(akTex, ivec2(i % ${TW}, i / ${TW}), 0); }
    vec3 akP, akN, akC; vec2 akB, akUV; float akH, akK, akD, akAo, akW, akE; bool akGone;
    void akFetch(float kit, float nat, float slot) {
      bool lo = slot < 0.0;
      int c = int(abs(slot) + 0.5) - 1;
      vec4 hd = akAt((int(nat + 0.5) * 2 + (lo ? 1 : 0)) * ${NK} + int(kit + 0.5));
      akGone = c >= int(hd.y + 0.5);
      if (akGone) return;
      int v = int(akAt(int(hd.x + 0.5) + c / 4)[c - (c / 4) * 4] + 0.5);
      int o = int(hd.z + 0.5) + v * 4;
      vec4 a = akAt(o), b = akAt(o + 1), d = akAt(o + 2), e = akAt(o + 3);
      akP = a.xyz; akD = floor((a.w + 0.5) / 16.0); akK = floor(a.w + 0.5) - 16.0 * akD;
      akN = b.xyz; akAo = b.w; akC = d.xyz; akW = d.w; akUV = e.xy; akE = e.z;
      float bb = floor(e.w);
      akB = vec2(mod(bb, 4.0), floor(bb / 4.0)); akH = min(1.0, (e.w - bb) * 1.02);
    }`;
  const VFETCH = `
    float akCd = floor(look.a * 0.5 + 0.001) - 1.0, akC0 = max(akCd, 0.0);
    float akKit = mod(akC0 + 0.5, ${NK}.0) - 0.5, akWr = mod(floor((akC0 + 0.5) / ${NK}.0) + 0.5, ${NW}.0) - 0.5;
    float akTn = mod(floor((akC0 + 0.5) / ${NK * NW}.0) + 0.5, 4.0) - 0.5, akNa = floor((akC0 + 0.5) / ${PER}.0);
    float akSlot = abs(hold) > 8.0 ? hold - sign(hold) * 8.0 : 0.0;
    vec2 akBo = bones; float akHo = hold > 1.5 ? hold - 2.0 : hold;
    akP = position; akN = normal; akC = vec3(0.0); akUV = vec2(0.0); akK = -1.0; akD = 0.0; akAo = 1.0; akW = 0.0; akE = 0.0; akGone = false;
    if (akSlot != 0.0) {
      if (akCd < -0.5) akGone = true;
      else { akFetch(akKit, akNa, akSlot); if (!akGone) { akBo = akB; akHo = akH; } }
    }
    if (akGone) { akBo = vec2(0.0); akHo = 1.0; akP = vec3(0.0, 1.2, -0.1); }`;
  const VSKIN = `mat4 skinM = mat4(1.0);
    if (!akGone) { skinM = boneAt(akBo.x); if (akHo < 0.99) skinM = skinM * akHo + boneAt(akBo.y) * (1.0 - akHo); }`;
  const VMOVE = `vec3 transformed = (skinM * vec4(akP, 1.0)).xyz;
    if (akGone) transformed = vec3(0.0, -0.5, 0.0);
    else if (akSlot != 0.0) transformed.y = max(transformed.y, 0.02);`;

  const FPARS = `
    uniform sampler2D tWear; uniform vec3 akButton[3]; uniform vec3 akStraps[3]; uniform float akBrace[${NK * 3}];
    vec3 uButton = vec3(0.0); vec4 uIssue = vec4(0.0); float akBoots = 0.0;
    vec4 vAK = vec4(-1.0, 0.0, 0.0, 0.0);
    void akRead() {
      float cd = floor(akV2.z + 0.5), c0 = max(cd, 0.0) + 0.5;
      vAK = vec4(cd < -0.5 ? -1.0 : mod(c0, ${NK}.0) - 0.5, mod(floor(c0 / ${NK}.0), ${NW}.0) - 0.5, mod(floor(c0 / ${NK * NW}.0), 4.0) - 0.5 + 4.0 * floor(c0 / ${PER}.0), akV2.w);
    }
    float gLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
    float gBox(vec2 p, vec2 c, vec2 h) { vec2 d = abs(p - c) - h; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
    float gIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }
    float akBraces(vec3 p, float k, float e) {
      float x = p.x, y = p.y, ax = abs(x), t = clamp((1.45 - y) / 0.4, 0.0, 1.0);
      float b = akBrace[int(k + 0.5) + clamp(int((vAK.z + 0.5) / 4.0), 0, 2) * ${NK}], w = b > 4.5 ? 0.024 : 0.018, d;
      if (b < 0.5) d = abs(ax - mix(0.075, 0.1, t));
      else if (b < 1.5) d = abs(ax - abs(0.075 - 0.17 * t));
      else if (b < 3.5) { d = abs(x * (b < 2.5 ? 1.0 : -1.0) - (0.075 - 0.2 * t)); w = 0.024; }
      else if (b < 4.5) d = abs(ax - max(0.0, 0.075 - 0.15 * t));
      else d = abs(ax - mix(0.07, 0.09, t));
      return gIn(d - w, e) * smoothstep(1.03, 1.05, y) * (1.0 - smoothstep(1.45, 1.47, y));
    }
    // Bleaching, dust, field repairs, grime and trousers from another issue.
    vec3 akWear(vec3 o, vec3 p, vec3 n, float arm, float wr, float tn, float e) {
      vec4 kw = kbWear(wr + 1.0);
      float x = p.x, y = p.y, ax = abs(x), kb = wr + 1.0; tn = mod(tn + 0.5, 4.0) - 0.5;
      vec3 kn = texture2D(tWear, vec2(x + p.z * 0.7, y) * 1.6 + kb * vec2(0.37, 0.21) + tn * 0.13).rgb;
      float sun = clamp(smoothstep(0.0, 0.7, n.y) + smoothstep(1.15, 1.4, y) * 0.7 + smoothstep(0.5, 0.8, kn.r) * 0.5, 0.0, 1.0);
      o = mix(o, vec3(gLum(o)) * vec3(1.35, 1.28, 1.15), sun * kw.x * 0.75);
      o *= 1.0 + (kn.g - 0.5) * 0.18;
      float legs = (1.0 - smoothstep(0.9, 0.94, y)) * (1.0 - arm);
      float puttee = (1.0 - smoothstep(0.43, 0.46, y)) * (1.0 - akBoots);
      float other = (kb > 2.5 && kb < 3.5) || kb > 5.5 ? 1.0 : 0.0;
      o *= mix(vec3(1.0), kb > 5.5 ? vec3(1.12, 1.18, 1.32) : vec3(1.3, 1.18, 0.98), other * legs * (1.0 - puttee));
      o *= mix(1.0, kb > 1.5 && kb < 2.5 ? 1.2 : kb > 3.5 && kb < 4.5 ? 0.85 : 1.0, puttee);
      if (kw.z > 0.0) {
        float s = kb > 5.0 ? -1.0 : 1.0;
        float d1 = gBox(vec2((ax - 0.29) * 0.8, y - 1.135), vec2(0.0), vec2(0.05, 0.055)) + (x * s > 0.0 || kw.z > 0.7 ? 0.0 : 1.0);
        float d2 = gBox(vec2(ax - 0.12, y - 0.55), vec2(0.0), vec2(0.06, 0.07)) + (x * s < 0.0 ? 0.0 : 1.0);
        float d3 = gBox(vec2(x + s * 0.07, y - 0.86), vec2(0.0), vec2(0.06, 0.05)) + (n.z < -0.2 ? 0.0 : 1.0);
        float d4 = gBox(vec2(x - s * 0.22, y - 1.35), vec2(0.0), vec2(0.035, 0.03));
        float dd = min(min(min(d1, d4) + step(arm, 0.5), min(d2, d3) + step(0.5, arm)), 1.0) + (kn.g - 0.5) * 0.02;
        o = mix(o, o * (kb > 4.0 ? vec3(1.4, 1.3, 1.15) : vec3(0.72, 0.75, 0.78)), gIn(dd, e) * 0.9 * (1.0 - puttee));
      }
      float seat = (1.0 - smoothstep(0.04, 0.15, abs(y - 0.88) + (kn.g - 0.5) * 0.1)) * smoothstep(0.0, 0.6, -n.z);
      float elb = arm * (1.0 - smoothstep(0.03, 0.12, abs(y - 1.13) + (kn.g - 0.5) * 0.08));
      float knee = (1.0 - arm) * (1.0 - smoothstep(0.04, 0.14, abs(y - 0.52)));
      float dust = clamp(max(max(seat, elb), knee * 0.7) * kw.y * 0.75 + smoothstep(0.5, 0.75, kn.r * 0.6 + kn.g * 0.45) * kw.y * 0.35, 0.0, 0.7);
      o = mix(o, vec3(0.3, 0.23, 0.15), dust);
      float gr = max(smoothstep(0.5, 0.78, kn.g * 0.5 + kn.r * 0.55) * kw.w, (1.0 - smoothstep(0.02, 0.1, abs(y - 1.0) + (kn.g - 0.5) * 0.06)) * kw.w * 0.6);
      return o * (1.0 - 0.25 * gr);
    }`;
  const kitBody = () => `{
      vec3 rn = normalize(vAKN), gB = vec3(0.0);
      vec4 uLook = vec4(0.5, 0.5, 0.2 + 0.2 * mod(floor(vAK.z + 0.5), 4.0), 0.5);
      vec2 qw = vec2(vAKP.x + vAKP.z * 0.6, vAKP.y + vAKP.z * 0.4);
      float near = 0.0, gCloth = 1.0, gSkin = 0.0, gR = 0.9, gM = 0.0, gS = 0.4, gO = 1.0, gLow = 0.4;
      ${text.kit}
      akRough = max(gR, 0.7); akOpen = gO;
    }`;

  // Packed, so that the full figure stays within the varyings of every WebGL 2 device.
  const VARY = '\nvarying vec4 vKB; varying vec4 akV1; varying vec4 akV2; varying vec4 akV3;\n';
  const UNPACK = `
    #define vKC akV1.xyz
    #define vKit vec4(0.0, akV1.w, akV2.x, akV2.y)
    #define vAKN akV3.xyz
`;
  const VSET = `
    vKB = vec4(akSlot != 0.0 && !akGone ? akK + 1.0 : 0.0, akD, akUV);
    akV1 = vec4(akC * (0.93 + 0.05 * akTn) * (akSlot < 0.0 ? 1.08 : 1.0), akAo);
    akV2 = vec4(akE, akW, akCd, bones.x > 4.5 && bones.x < 10.5 ? 1.0 : 0.0);
    akV3 = vec4(akN, 0.0);`;
  const A_SKIN = 'mat4 skinM = boneAt(bones.x);\n          if (hold < 0.99) skinM = skinM * hold + boneAt(bones.y) * (1.0 - hold);';
  const A_SKIN2 = 'mat4 skinM = boneAt(bones.x);\n    if (hold < 0.99) skinM = skinM * hold + boneAt(bones.y) * (1.0 - hold);';
  const A_MOVE = 'vec3 transformed = (skinM * vec4(position, 1.0)).xyz;';
  const A_NORM = 'vec3 objectNormal = mat3(skinM) * normal;';
  const A_F = `akRead(); float akRough = -1.0, akOpen = 1.0;
    int akNt = clamp(int(floor((vAK.z + 0.5) / 4.0)), 0, 2);
    uButton = akButton[akNt]; vec3 akStrap = akStraps[akNt];
    akBoots = akNt == 1 ? 1.0 : 0.0; uIssue = vec4(akBoots, 0.0, 0.0, 0.0);\n`;
  function swap(s, a, b) {
    if (!s.includes(a)) throw new Error('flight soldier anchor missing: ' + a.slice(0, 40));
    return s.replace(a, () => b);
  }
  const skinOf = (v) => (v.includes(A_SKIN) ? A_SKIN : A_SKIN2);
  const fHead = () => FPARS.replace('float gIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }', 'float gIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }\n' + text.wear);
  const PX = 'float akPx = max(length(dFdx(vAKP)), length(dFdy(vAKP)));\n float akEd = clamp(akPx, 0.002, 0.025);\n';

  function shadeFull(sh) {
    let v = sh.vertexShader, f = sh.fragmentShader;
    v = swap(v, '#include <common>', '#include <common>\n' + VPARS + VARY);
    v = swap(v, 'vLook = look;', VFETCH + VSET + 'vLook = look; vLook.a -= 2.0 * (akCd + 1.0);');
    v = swap(v, 'vRest = position;', 'vRest = akP;');
    v = swap(v, skinOf(v), VSKIN);
    v = swap(v, A_NORM, 'vec3 objectNormal = mat3(skinM) * akN;');
    v = swap(v, A_MOVE, VMOVE);
    f = swap(f, '#include <common>', '#include <common>\n' + VARY + UNPACK + '#define vAKP vRest\n#define akLook vLook.rgb\n' + fHead());
    f = swap(f, 'vec3 c = diffuseColor.rgb;', 'vec3 c = diffuseColor.rgb;\n' + A_F + PX);
    f = swap(f, 'o = mix(o, vSide * 1.0', `if (vAK.x > -0.5 && kit < 0.5) {
        float akCl = (1.0 - skin) * (1.0 - boot) * (1.0 - step(0.01, band)) * (1.0 - step(1.45, y)) * (1.0 - step(0.5, vKB.x));
        if (akCl > 0.0) {
          vec3 akO = akWear(o, vAKP, vAKN, vAK.w, vAK.y, vAK.z, akEd);
          float akS = akBraces(vAKP, vAK.x, akEd) * (1.0 - step(0.5, vAK.w));
          akO = mix(akO, akStrap * clamp(shade, 0.75, 1.25) * vLook.rgb, akS * 0.85);
          o = mix(o, akO, akCl);
        }
      }\n      o = mix(o, vSide * 1.0`);
    f = swap(f, 'diffuseColor.rgb = mix(diffuseColor.rgb, k, kit);', 'diffuseColor.rgb = mix(diffuseColor.rgb, k, kit);\n if (vKB.x > 0.5) ' + kitBody());
    f = swap(f, 'normal = normalize(mix(normal, flatN, kit));', 'normal = normalize(mix(normal, flatN, max(kit, step(0.5, vKB.x))));');
    f = swap(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (akRough > 0.0) roughnessFactor = akRough;');
    f = swap(f, 'reflectedLight.indirectDiffuse *= open * 1.25;', 'if (vKB.x > 0.5) open = akOpen;\n reflectedLight.indirectDiffuse *= open * 1.25;');
    return [v, f];
  }
  function shadeLight(sh) {
    let v = sh.vertexShader, f = sh.fragmentShader;
    v = swap(v, '#include <common>', '#include <common>\n' + VPARS + VARY + 'varying vec4 akV4; varying vec3 akLook;\n');
    v = swap(v, 'vec3 cloth = color.rgb * look.rgb;', VFETCH + VSET + 'akV3.w = hold > 1.5 && hold < 8.0 ? 1.0 : 0.0; akV4 = vec4(akP, team.x); akLook = look.rgb;\n vec3 cloth = color.rgb * look.rgb;');
    v = swap(v, 'look.a * (1.0 - smoothstep(0.0, 0.7, y))', '(look.a - 2.0 * (akCd + 1.0)) * (1.0 - smoothstep(0.0, 0.7, y))');
    v = swap(v, skinOf(v), VSKIN);
    v = swap(v, A_NORM, 'vec3 objectNormal = mat3(skinM) * akN;');
    v = swap(v, A_MOVE, VMOVE);
    f = swap(f, '#include <common>', '#include <common>\n' + VARY + 'varying vec4 akV4; varying vec3 akLook;\n' + UNPACK + '#define vAKP akV4.xyz\n' + fHead());
    f = swap(f, '#include <color_fragment>', `#include <color_fragment>
      ${A_F}${PX}
      if (vKB.x > 0.5) ${kitBody()}
      else if (vAK.x > -0.5 && akV3.w > 0.5 && akV4.w < 0.01) {
        vec3 akO = akWear(diffuseColor.rgb, vAKP, vAKN, vAK.w, vAK.y, vAK.z, akEd);
        float akS = akBraces(vAKP, vAK.x, akEd) * (1.0 - step(0.5, vAK.w));
        diffuseColor.rgb = mix(akO, akStrap * akLook, akS * 0.85);
      }`);
    f = swap(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (akRough > 0.0) roughnessFactor = akRough;');
    f = swap(f, 'reflectedLight.indirectDiffuse *= vOpen * 1.25;', 'float akO2 = vKB.x > 0.5 ? akOpen : vOpen;\n reflectedLight.indirectDiffuse *= akO2 * 1.25;');
    return [v, f];
  }
  function shadeDepth(sh) {
    let v = sh.vertexShader;
    v = swap(v, '#include <common>', '#include <common>\nattribute vec4 look;\n' + VPARS);
    v = swap(v, skinOf(v), VFETCH + VSKIN);
    v = swap(v, A_MOVE, VMOVE);
    return [v, sh.fragmentShader];
  }

  const dressed = new WeakSet();
  const undo = [];
  let renderer = null, checked = 0;
  const wearU = { value: null };
  const wearTex = () => (D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.kitwear && D.FPAssets.tex.kitwear.arm) || null;
  function uniforms() {
    wearU.value = wearTex();
    return { akTex: texU, tWear: wearU, akButton: { value: NATIONS.map((n) => new T.Color(BUTTON[n])) },
      akStraps: { value: NATIONS.map((n) => new T.Vector3(...STRAP[n])) }, akBrace: { value: NATIONS.flatMap((n) => BRACES[n]) } };
  }
  const usable = () => !never && !api.failed && !!src() && !src().off && !src().failed && !!src()._ && !!src()._.shade;
  /** The same program, with room for the kit. Stock figures draw as before. */
  function dress(m, kind) {
    if (!m || dressed.has(m) || !usable()) return;
    if (!texU.value) {
      own(() => {
        const t = new T.DataTexture(new Float32Array(TW * 4), TW, 1, T.RGBAFormat, T.FloatType);
        t.needsUpdate = true; texU.value = t;
      });
    }
    dressed.add(m);
    if (D.AirHelm) D.AirHelm.undress(m);
    const was = m.onBeforeCompile, fn = kind === 'full' ? shadeFull : kind === 'light' ? shadeLight : shadeDepth;
    const u = uniforms();
    undo.push([m, was]);
    m.onBeforeCompile = function (sh, r) {
      was.call(this, sh, r);
      try {
        text = text || extract();
        wearU.value = wearTex();
        const [v, f] = fn(sh);
        Object.assign(sh.uniforms, u);
        sh.vertexShader = v; sh.fragmentShader = f;
        renderer = r || renderer;
        m.userData.akOk = true;
      } catch (e) { m.userData.akOk = false; drop(e); }
    };
    if (D.AirHelm) D.AirHelm.redress(m);
  }
  /** The full figure's material, from js/fp/airmen.js. */
  function paint(m, three) {
    try { if (three) T = T || three; if (T) dress(m, 'full'); } catch (e) { drop(e); }
    return m;
  }

  // ---------- figures ----------
  function fold(P, N, i, arm, pad) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (arm || y < 0.93 || y > 1.31 || Math.abs(x) > 0.18) return 0;
    const back = src()._.back, b = back(x, y) - pad;
    if (z >= b) return 0;
    const k = sm((b - z) / 0.03);
    P[i * 3 + 2] = b;
    const dx = (back(x + 0.02, y) - back(x - 0.02, y)) / 0.04, dy = (back(x, y + 0.02) - back(x, y - 0.02)) / 0.04;
    const nx = mix(N[i * 3], dx, k), ny = mix(N[i * 3 + 1], dy, k), nz = mix(N[i * 3 + 2], -1, k), l = Math.hypot(nx, ny, nz) || 1;
    N[i * 3] = nx / l; N[i * 3 + 1] = ny / l; N[i * 3 + 2] = nz / l;
    return k;
  }
  const trunk = (b, h, b1) => b < 3 && (h > 0.6 || b1 < 3);
  const trunkW = (y) => { const k = clamp((y - 0.95) / 0.25); return k < 0.5 ? [0, 1, 1 - k * 2] : [1, 2, 2 - k * 2]; };

  function figure(geo, nat, lo, info) {
    const A = geo.attributes, n = A.position.count, I = geo.index.array, N3 = NATIONS.indexOf(nat);
    const most = table.most[N3], seenN = lo ? most[1] : most[0], castN = lo ? 0 : most[1], all = n + seenN + castN;
    const out = {};
    for (const k in A) {
      if (A[k].isInstancedBufferAttribute) continue;
      const s = A[k].itemSize, a = new Float32Array(all * s);
      a.set(A[k].array);
      out[k] = a;
    }
    const P = out.position, N = out.normal, B = out.bones, H = out.hold;
    let bestUv = null;
    if (lo) {
      let best = -1, bd = 9;
      for (let i = 0; i < info.role.length; i++) {
        const r = info.role[i];
        if (r[1] > 0 || r[0] !== 0) continue;
        const d = Math.hypot(P[i * 3] - 0.04, P[i * 3 + 1] - 1.32) + (P[i * 3 + 2] > -0.05 ? 1 : 0);
        if (d < bd) { bd = d; best = i; }
      }
      for (let i = 0; i < info.role.length; i++) {
        const r = info.role[i], y = r[3];
        if (r[1] > 0) {
          // The shoulder band reaches a little further, for what the kit hides of it.
          if (r[1] > 0.65 && y > 1.34) out.team[i * 2] = 0.78;
          continue;
        }
        if (r[0] === 0 && y > 1.3 && y <= 1.34 && Math.abs(P[i * 3]) > 0.1 && B[i * 2] < 11) { out.team[i * 2] = 0.3; continue; }
        const k = fold(P, N, i, !trunk(B[i * 2], H[i], B[i * 2 + 1]) || r[0] === 1, 0.012);
        if (k > 0.3) { const w = trunkW(P[i * 3 + 1]); B[i * 2] = w[0]; B[i * 2 + 1] = w[1]; H[i] = w[2]; }
        if (r[0] === 2 && best >= 0) for (let j = 0; j < 3; j++) out.color[i * 3 + j] = out.color[best * 3 + j];
        if (y < 1.46 && (r[0] === 0 || r[0] === 2 || r[0] === 6 || (r[0] === 7 && nat !== 'ger'))) H[i] += 2;
      }
    } else {
      const R = out.region, uv = out.uv;
      let best = -1, bd = 9;
      for (let i = 0; i < n; i++) {
        if (B[i * 2] >= BONES || R[i * 4 + 2] > 0.5) continue;
        const d = Math.hypot(P[i * 3] - 0.04, P[i * 3 + 1] - 1.33) + (P[i * 3 + 2] > -0.08 ? 1 : 0);
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) bestUv = [uv[best * 2], uv[best * 2 + 1]];
      for (let i = 0; i < n; i++) {
        if (B[i * 2] >= BONES || R[i * 4 + 3] > 1.5) continue;
        const free = trunk(B[i * 2], H[i], B[i * 2 + 1]) && R[i * 4 + 3] < 0.5;
        const k = fold(P, N, i, !free, 0);
        if (free && P[i * 3 + 1] > 0.9 && P[i * 3 + 1] < 1.4 && Math.abs(P[i * 3]) < 0.2) {
          if ((R[i * 4 + 2] > 0.5 || k > 0.3) && best >= 0) { uv[i * 2] = uv[best * 2]; uv[i * 2 + 1] = uv[best * 2 + 1]; }
          R[i * 4 + 2] = 0;
        }
        if (k > 0) R[i * 4 + 1] = Math.max(R[i * 4 + 1], 0.75);
        if (k > 0.3) { const w = trunkW(P[i * 3 + 1]); B[i * 2] = w[0]; B[i * 2 + 1] = w[1]; H[i] = w[2]; }
      }
    }
    for (let j = 0; j < seenN + castN; j++) {
      const i = n + j;
      P[i * 3 + 1] = 1.2; P[i * 3 + 2] = -0.1; N[i * 3 + 2] = -1; H[i] = j < seenN ? (lo ? -1 : 1) * (j + 9) : -(j - seenN + 9);
      if (lo) out.team[i * 2 + 1] = 1.2;
      else { out.region[i * 4 + 1] = 1; if (bestUv) { out.uv[i * 2] = bestUv[0]; out.uv[i * 2 + 1] = bestUv[1]; } }
    }
    const g = new T.BufferGeometry();
    for (const k in out) g.setAttribute(k, new T.BufferAttribute(out[k], A[k].itemSize));
    const sp = geo.userData.split, seen = sp ? sp[0] : I.length;
    const idx = new (all > 65535 ? Uint32Array : Uint16Array)(I.length + seenN + castN);
    idx.set(I.subarray(0, seen), 0);
    for (let j = 0; j < seenN; j++) idx[seen + j] = n + j;
    idx.set(I.subarray(seen), seen + seenN);
    for (let j = 0; j < castN; j++) idx[I.length + seenN + j] = n + seenN + j;
    g.setIndex(new T.BufferAttribute(idx, 1));
    if (sp) { g.userData.split = [seen + seenN, sp[1] + castN]; g.setDrawRange(0, seen + seenN); }
    g.boundingSphere = new T.Sphere(new T.Vector3(0, 1, 0), 3);
    g.userData.airkit = true;
    for (const k in g.attributes) api.stats.bytes += g.attributes[k].array.byteLength;
    api.stats.bytes += idx.byteLength;
    api.stats.geometries++;
    return g;
  }

  const known = new WeakMap();
  /** A batch of flight figures, as it is made. */
  function add(S, key, geo, mat, depth, info, three) {
    if (!usable()) return;
    try {
      if (three) T = T || three;
      const lo = key.startsWith('l:'), nat = lo ? key.slice(2) : key.split(':')[0];
      if (!NATIONS.includes(nat)) return;
      if (!geo || !geo.index || !geo.attributes.bones || !geo.attributes.hold || !geo.attributes[lo ? 'team' : 'region'] || (lo && !info.role)) throw new Error('unknown flight figure');
      dress(mat, lo ? 'light' : 'full');
      dress(depth, 'depth');
      const E = { S, nat, lo, geo, mat, depth, info, mine: null, mesh: null, on: false, bs: null, as: null };
      known.set(S, E);
      sets.push(E);
      if (table) own(() => { E.mine = figure(geo, nat, lo, info); });
    } catch (e) { drop(e); }
  }

  const live = () => !api.off && !api.failed && !!table && !!wearTex();
  function wear(E) {
    const m = E.S.mesh;
    if (!E.mine) E.mine = own(() => figure(E.geo, E.nat, E.lo, E.info));
    if (E.mine.userData.airkit !== true) throw new Error('bad figure');
    for (const k of ['look', 'mixA', 'mixB']) if (E.geo.attributes[k] && E.mine.attributes[k] !== E.geo.attributes[k]) E.mine.attributes[k] = E.geo.attributes[k];
    if (E.mesh !== m) {
      E.mesh = m; E.bs = m.onBeforeShadow; E.as = m.onAfterShadow;
      const sp = E.mine.userData.split, g = E.mine;
      if (sp) {
        m.onBeforeShadow = function (...a) { if (this.geometry !== g) return E.bs.apply(this, a); g.setDrawRange(sp[0], sp[1]); };
        m.onAfterShadow = function (...a) { if (this.geometry !== g) return E.as.apply(this, a); g.setDrawRange(0, sp[0]); };
      }
    }
    m.geometry = E.mine;
    E.on = true;
  }
  function bare(E) {
    const m = E.S.mesh;
    if (!m) return;
    if (m.geometry === E.mine) m.geometry = E.geo;
    if (E.mesh === m && E.mine && E.mine.userData.split) { m.onBeforeShadow = E.bs; m.onAfterShadow = E.as; }
    E.mesh = null; E.on = false;
    const L = E.geo.attributes.look;
    if (L) {
      const a = L.array;
      for (let i = 3; i < a.length; i += 4) a[i] -= 2 * Math.floor(a[i] / 2);
      L.clearUpdateRanges(); L.needsUpdate = true;
    }
  }
  let broken = false;
  function drop(e) {
    on = false;
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    api.stats.men = api.stats.full = api.stats.light = api.stats.tris = 0;
    for (const E of sets) try { bare(E); } catch (err) { /* the next frame draws the stock figure */ }
    if (broken) for (const [m, was] of undo) {
      const key = m.customProgramCacheKey();
      m.onBeforeCompile = was; m.customProgramCacheKey = () => key + '-plain'; m.needsUpdate = true;
    }
    if (broken && D.AirHelm) D.AirHelm.restore();
    console.warn('air kit skipped', e);
  }

  // ---------- each frame ----------
  let on = false, full = 0, light = 0;
  function begin(three) {
    full = light = 0;
    try {
      if (!table && !api.off && usable() && (tries++ % 30) === 0) prepare(three, Infinity);
      on = live();
      if (on && !wearU.value) wearU.value = wearTex();
      if (!on) { for (const E of sets) if (E.on) bare(E); } else for (const E of sets) if (!E.on) grow(E);
    } catch (e) { on = false; drop(e); }
  }
  /** The kit of each man of a squad. */
  function squad(S, nat) {
    if (S.ak && S.akNat === nat) return S.ak;
    const L = new Float32Array(S.men.length);
    for (let i = 0; i < L.length; i++) L[i] = code(kitOf(nat, S.id, i));
    S.ak = L; S.akNat = nat;
    return L;
  }
  /** Called after man i of squad Q has been put in batch S. */
  function put(S, Q, i) {
    if (!on) return;
    try {
      const E = known.get(S);
      if (!E) return;
      const a = S.look.array, o = (S.n - 1) * 4 + 3;
      if (o < 0 || a[o] >= 2) return;
      if (!E.on || E.mesh !== S.mesh) grow(E);
      a[o] += (Q.ak && Q.akNat === E.nat ? Q.ak : squad(Q, E.nat))[i];
      if (E.lo) light++; else full++;
    } catch (e) { on = false; drop(e); }
  }
  function grow(E) {
    if (E.mine && E.mine.attributes.look && E.mine.attributes.look !== E.geo.attributes.look) E.mine.dispose();
    wear(E);
  }
  function end() {
    if (!on) { api.stats.men = api.stats.full = api.stats.light = 0; return; }
    try {
      for (const E of sets) {
        if (E.mat.userData.akOk === false || E.depth.userData.akOk === false) throw new Error('kit shader missing');
        if (!E.on || E.mesh !== E.S.mesh) grow(E);
      }
      if (D.AirHelm) D.AirHelm.check();
      const progs = renderer && renderer.info && renderer.info.programs;
      if (progs && progs.length !== checked) {
        checked = progs.length;
        for (const p of progs) if (p.diagnostics && p.diagnostics.runnable === false && /air-fight/.test(p.cacheKey)) { broken = true; throw new Error('kit shader did not compile'); }
      }
      api.stats.full = full; api.stats.light = light; api.stats.men = full + light;
      api.stats.tris = full * api.stats.fullTris + light * api.stats.lightTris;
    } catch (e) { on = false; drop(e); }
  }
  function leave() {
    on = false;
    api.stats.men = api.stats.full = api.stats.light = api.stats.tris = 0;
    for (const E of sets) try { bare(E); } catch (e) { drop(e); }
  }

  const api = (D.AirKit = {
    failed: false,
    get off() { return off; },
    set off(v) { off = !!v; if (off && on) leave(); },
    stats: { men: 0, full: 0, light: 0, tris: 0, prepared: 0, fullTris: 0, lightTris: 0, geometries: 0, bytes: 0, prepMs: 0, error: '' },
    prepare, paint, add, begin, put, end, leave, drop, kitOf,
    of(Q, i) { return Q && Q.ak ? Object.assign({ nat: Q.akNat }, decode(Q.ak[i])) : null; },
    _: { sets, code, decode, table: () => table, shadeFull, shadeLight, shadeDepth, dice, BRACES },
  });
})(typeof window !== 'undefined' ? window : globalThis);
