/* global Dune2 */
/**
 * Used and weathered foundation slabs in the ground view. Only the ground-view text of the slab
 * shader is patched: no geometry, draw calls or textures are added, so the ground under units
 * stays where it is and the other views keep what they had. Battle damage, blast marks and rain
 * are laid over it. Each building draws its own wind, cracks and stains from where it stands.
 * Paths out of gates and doors and spilled spice ride in the two spare channels of the plan atlas.
 * The sand is the terrain's own, and spice runs on over the banks around a refinery.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const U = { uSw: { value: 1 }, uSwBank: { value: 0 }, tSwSand: { value: null }, tSwSandN: { value: null } };
  const stats = { plans: 0, built: 0, failed: 0, prepared: 0 };
  const clamp = (v) => Math.max(0, Math.min(1, v));

  /** Where spice falls around a refinery, in metres from its middle: [x, z, radius, side of the way in]. */
  function spills(L) {
    const w = L.w / 30, d = L.d / 20;
    const at = D.FPUnload && D.FPUnload.STATIONS || [{ x: 3, z: 8.5, id: 'south' }, { x: 13.3, z: -0.6, id: 'east' }, { x: 3, z: -8.5, id: 'north' }, { x: -8.6, z: 8.75, id: 'southwest', wall: 1 }];
    const out = at.map((s) => [s.x * w, s.z * d, s.wall ? 2.4 : 4.0, s.id === 'east' ? 2 : s.id === 'north' ? 1 : 0]);
    for (const s of L.silos) out.push([s.x, s.z, s.r + 1.6, -1]);
    return out;
  }

  const spiceAt = (list, x, z) => {
    let a = 0;
    for (const [sx, sz, R, f] of list) {
      const q = Math.hypot(x - sx, z - sz);
      a = Math.max(a, f < 0 ? 0.5 * clamp(1 - Math.abs(q - R + 1.2) / 1.5) : clamp(1.15 - q / R));
    }
    return a;
  };

  /** B: 0..0.45 footpaths, 0.55..1 the two treads out of a gate. A: 1 - spilled spice. */
  function write(data, S, P, n, L, ways) {
    const cell = P.ext / n, at = (i, j) => ((P.oy + j) * S + P.ox + i) * 4;
    const solid = (x, z) => {
      const i = Math.floor((x + P.ext / 2) / cell), j = Math.floor((z + P.ext / 2) / cell);
      return i >= 0 && j >= 0 && i < n && j < n && data[at(i, j)] > 120;
    };
    const spice = L.type === 'refinery' ? spills(L) : [], yard = L.type === 'repairYard';
    const list = ways.slice();
    for (const [x, z, , f] of spice) if (f >= 0) list.push([f, f < 2 ? x : z, 1.5, 0]);
    if (L.type === 'silo') list.push([0, 0, 1.4, 0], [2, 0, 1.2, 0]);
    const runs = list.map(([f, u, hw, wide]) => {
      const sg = f & 1 ? -1 : 1, e = (f < 2 ? L.d : L.w) / 2;
      let k = 0.4;
      while (k < e && !solid(f < 2 ? u : sg * (e - k), f < 2 ? sg * (e - k) : u)) k += cell * 0.5;
      return { f, u, hw, wide, sg, e, k: k + 0.8 };
    });
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * cell - P.ext / 2, z = (j + 0.5) * cell - P.ext / 2;
      let b = yard ? 0.55 : 0;
      for (const r of runs) {
        const k = r.e - r.sg * (r.f < 2 ? z : x), c = Math.abs((r.f < 2 ? x : z) - r.u);
        if (k > r.k) continue;
        const end = clamp((r.k - k) / 0.8);
        if (r.wide) {
          const tread = Math.exp(-(((c - r.hw * 0.5) / (r.hw * 0.22)) ** 2));
          b = Math.max(b, (c < r.hw * 1.05 ? 0.55 + 0.45 * tread : 0.45 * clamp(1 - (c - r.hw) / 1.2)) * end);
        } else b = Math.max(b, 0.45 * clamp(1.3 - c / (r.hw * (1.1 - 0.3 * k / r.k))) * end);
      }
      const o = at(i, j);
      data[o + 2] = Math.round(b * 255); data[o + 3] = Math.round(255 * (1 - spiceAt(spice, x, z)));
    }
  }

  /** Never throws: a plan that fails is left as it was baked. */
  function plan(tex, P, n, L, ways) {
    if (!P) return false;
    let data, S, was;
    const at = (i, j) => ((P.oy + j) * S + P.ox + i) * 4;
    try {
      data = tex.image.data; S = tex.image.width;
      was = new Uint8Array(n * n * 2);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = at(i, j), k = (j * n + i) * 2; was[k] = data[o + 2]; was[k + 1] = data[o + 3]; }
      write(data, S, P, n, L, ways);
      tex.needsUpdate = true;
      stats.plans++;
      return true;
    } catch (e) {
      stats.failed++;
      try {
        if (was) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = at(i, j), k = (j * n + i) * 2; data[o + 2] = was[k]; data[o + 3] = was[k + 1]; }
      } catch (e2) { /* nothing left to restore */ }
      return false;
    }
  }

  /** Spice that ran off the docks onto the bank around a refinery, fading out before its toe. */
  function bank(B, rows) {
    const out = new Float32Array(B.n);
    try {
      const s = B.s;
      if (!s.b || s.b.type !== 'refinery') return out;
      const list = spills({ w: (s.hx + 0.3) * 2, d: (s.hz + 0.3) * 2, silos: [] });
      for (let c = 0; c < B.C; c++) {
        const q = B.cols[c], a = spiceAt(list, q.x, q.z);
        if (a <= 0) continue;
        for (let r = 0; r < rows.length; r++) {
          const t = rows[r], k = c * rows.length + r;
          const toe = clamp((0.85 - t) / 0.5);
          out[k] = Math.max(spiceAt(list, B.pos[k * 3] - s.x, B.pos[k * 3 + 2] - s.z), a * clamp(1 - (t * B.reach[c]) / 2.2)) * toe;
        }
      }
    } catch (e) { out.fill(0); stats.failed++; }
    return out;
  }

  const SPICE = `
    float swH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float swV(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(swH(i), swH(i + vec2(1, 0)), f.x), mix(swH(i + vec2(0, 1)), swH(i + vec2(1, 1)), f.x), f.y); }
    // Loose grains, one to a cell, thinning out with the spill.
    vec2 swGrains(vec2 p, float k, float px){
      vec2 c = floor(p), f = fract(p);
      float h = swH(c), h2 = swH(c + 17.3);
      float r = 0.18 + 0.18 * h2, s = min(px, 0.12);
      float d = length(f - 0.5 - (vec2(h2, swH(c + 5.1)) - 0.5) * 0.2);
      float g = (1.0 - smoothstep(r - s, r + s, d)) * step(h, k);
      return vec2(mix(g, 0.25 * k, smoothstep(0.2, 0.6, px)), h2);
    }
    // rgb: colour of the spice, a: how much of the ground it covers.
    vec4 swSpice(vec2 p, float a, float px){
      vec2 q = mat2(0.58, -0.81, 0.81, 0.58) * p;
      float clump = swV(q * vec2(1.1, 2.3)) * 0.55 + swV(q * vec2(3.1, 5.2) + 7.0) * 0.45;
      float k = clamp(a * 0.95 + (clump - 0.5) * 1.2 * min(1.0, a * 3.0), 0.0, 1.0) * smoothstep(0.0, 0.3, a);
      vec2 g1 = swGrains(p * 22.0, clamp(k * 1.3 + a * 0.15, 0.0, 1.0), px * 22.0);
      vec2 g2 = swGrains(mat2(0.8, 0.6, -0.6, 0.8) * p * 11.0 + 3.0, clamp(k * 0.8, 0.0, 1.0), px * 11.0);
      float dust = k * 0.55 + a * 0.15 * clump;
      float cov = clamp(dust + g1.x * 0.9 + g2.x * 0.8, 0.0, 0.85);
      vec3 c = mix(vec3(0.52, 0.22, 0.07), vec3(0.5, 0.13, 0.035), clamp(k * 1.2, 0.0, 1.0));
      c *= 0.85 + 0.3 * mix(0.5, g1.y, g1.x) + 0.15 * g2.x * g2.y;
      return vec4(c, cov);
    }`;

  const PARS = SPICE + `
    uniform float uSw; uniform float uSwBank; uniform sampler2D tSwSand; uniform sampler2D tSwSandN;
    float swZig(float x, float s){ float i = floor(x); return mix(bh(vec2(i, s)), bh(vec2(i + 1.0, s)), fract(x)) - 0.5; }
    float swIn(float d, float px){ return smoothstep(-px - 0.004, px + 0.004, d); }
    float swCrack(vec2 q, float s){ return q.y + swZig(q.x * 1.7, s) * 0.45 + swZig(q.x * 5.3, s + 3.1) * 0.14 + swZig(q.x * 13.0, s + 7.7) * 0.05; }
    // The terrain's own noise, so that the sand keeps its colour.
    float swH2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float swVn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(swH2(i), swH2(i + vec2(1.0, 0.0)), f.x), mix(swH2(i + vec2(0.0, 1.0)), swH2(i + vec2(1.0, 1.0)), f.x), f.y); }
    // One small chip to a cell along an edge, under 0.2 m across. x: depth inside it, y: sideways lean.
    vec2 swNicks(float a, float d, float s, float many){
      float c = floor(a / 0.6), h = bh(vec2(c, s));
      if (h > many) return vec2(-1.0, 0.0);
      float h2 = bh(vec2(c, s + 4.1)), h3 = bh(vec2(c, s + 9.3));
      float w = 0.06 + 0.035 * h2, r = 0.08 + 0.08 * h3;
      float t = (fract(a / 0.6) - 0.5 - (bh(vec2(c, s + 2.7)) - 0.5) * 0.4) * 0.6;
      float e = length(vec2(t / w, d / r));
      return vec2((1.0 - e) * min(w, r) + swZig(t * 40.0 + d * 25.0, c) * 0.012, -t / w);
    }`;
  const WEAR = `
    vec3 swT = vec3(0.0); float swOil = 0.0, swCov = 0.0;
    if (uSw > 0.5 && boxed && vPart.x < -1.0) {
      bool swB = vPlan.z > 0.5;
      vec4 swP = swB ? textureLod(tPlan, clamp(vPlan.xy, 0.0, 1.0), 0.0) : vec4(0.0, 0.0, 0.0, 1.0);
      vec2 swWp = cameraPosition.xz + (vec4(-vViewPosition, 0.0) * viewMatrix).xz;
      vec2 swS = swB ? vSeed : floor((swWp - vObj.xz) * 0.1 + 0.5) * 1.37;
      vec4 swK = vec4(bh(swS + 3.1), bh(swS + 7.7), bh(swS + 11.3), bh(swS + 17.9));
      vec2 swE = max(ex, 0.0);
      float swO = min(swE.x, swE.y), swD = max(fromTop, 0.0);
      float swTop = step(0.6, bN.y);
      vec2 swOut = swE.x < swE.y ? vec2(sign(vBox.x), 0.0) : vec2(0.0, sign(vBox.y));
      float swA = swE.x < swE.y ? vObj.z + swOut.x * 31.0 : vObj.x + swOut.y * 17.0;
      swA += swS.x * 3.0 + swS.y;
      float swPx = min(px, 0.12);
      float swPath = smoothstep(0.12, 0.36, swP.b + (meso - 0.5) * 0.12);
      float swGate = smoothstep(0.47, 0.55, swP.b);
      float swTread = smoothstep(0.66, 0.9, swP.b + mot * 0.2);
      float swAng = 0.95 + (swK.x - 0.5) * 1.3 + step(0.6, swK.z) * 3.14159;
      vec2 swW = vec2(cos(swAng), sin(swAng)), swC = vec2(-swW.y, swW.x);
      float swU = dot(vObj.xz, swW), swV2 = dot(vObj.xz, swC);
      vec3 swG = textureGrad(tGrit, gm * 0.8 + swS, gdx * 0.8, gdy * 0.8).rgb - 0.5;
      float swR = bh(pc + swS + 5.0), swR2 = bh(pc + swS * 1.7 + 9.0), swR3 = bh(pc + swS * 0.7 + 21.0);
      float swJ = min(jd.x, jd.y);
      float swJoint = bsLine(swJ, 0.014, px) * cast_;
      vec2 swN = jd.x < jd.y ? vec2(sign(pf.x), 0.0) : vec2(0.0, sign(pf.y));

      // Bays that settled a little, some recast. The joints stay as they were.
      float swNew = step(0.9, swR3) * swTop;
      float swSunk = step(0.75, swR2) * swTop;
      col *= 1.0 + ((swR - 0.5) * 0.1 + 0.05 * swNew) * swTop;
      float swLip = (1.0 - smoothstep(0.015, 0.06 + swPx, swJ)) * swSunk;
      col *= 1.0 - 0.06 * swLip;
      nb += (vec2(swR, swR2) - 0.5) * (0.04 + 0.05 * swSunk) * swTop + swN * swLip * 0.2;

      // A hairline crack across a few bays.
      float swCr = 0.0;
      if (swTop > 0.5 && swNew < 0.5 && bh(pc + swS * 2.3 + 41.0) < 0.1 + 0.05 * swK.y + 0.1 * swGate) {
        float swCa = swR2 * 6.283;
        vec2 swCd = vec2(cos(swCa), sin(swCa)), swCn = vec2(-swCd.y, swCd.x);
        vec2 swQ = vec2(dot(pf, swCd), dot(pf, swCn) + (swR3 - 0.5) * 0.9);
        float swCw = 0.005 + 0.004 * swR2;
        float swEnd = 1.0 - smoothstep(0.5, 1.4, swQ.x + swR * 0.5);
        float swC1 = swCrack(swQ, swR * 91.0);
        swCr = bsLine(swC1, swCw, swPx) * swEnd;
        if (swR2 > 0.65 && swQ.y > 0.0) swCr = max(swCr, bsLine(swCrack(vec2(swQ.y, swQ.x - 0.2 - swQ.y * 0.6), swR2 * 57.0), swCw * 0.7, swPx) * (1.0 - smoothstep(0.2, 0.6, swQ.y)) * swEnd);
        col *= 1.0 - 0.42 * swCr;
      }

      // Small chips along the arris and the joints, larger ones at a few corners.
      float swEd = max(swO - 0.1, 0.0) + max(swD - 0.1, 0.0) * 1.2;
      if (swEd < 0.5 || (swTop > 0.5 && swJ < 0.25)) {
        vec2 swAlong = vec2(abs(swOut.y), abs(swOut.x));
        vec2 swNk = swNicks(swA, swEd, 3.0, 0.6 + 0.15 * swGate);
        float swCh = swNk.x;
        vec2 swChN = normalize(swOut + swAlong * swNk.y * 0.8);
        float swCr2 = bh(sign(vBox.xy) * 3.0 + swS);
        if (swB && swCr2 > 0.4) {
          vec2 swCe = max(swE - 0.07, 0.0);
          float swCor = 0.22 + 0.2 * swCr2;
          float swCc = (swCor - swCe.x - swCe.y * 0.9 - max(swD - 0.07, 0.0) * 1.2) * 0.7 + swZig((swCe.x - swCe.y + swD) * 18.0, swCr2 * 9.0) * 0.03;
          if (swCc > swCh) { swCh = swCc; swChN = normalize(sign(vBox.xy)); }
        }
        if (swTop > 0.5) {
          vec2 swJn = swNicks(jd.x < jd.y ? gm.y : gm.x, swJ, dot(pc, vec2(3.0, 7.0)) + swS.x, 0.35);
          if (swJn.x > swCh) { swCh = swJn.x; swChN = normalize(swN + vec2(abs(swN.y), abs(swN.x)) * swJn.y * 0.8); }
          float swBc = (0.1 + 0.08 * swR) * step(0.75, bh(pc + sign(pf) * 0.3 + swS)) - jd.x - jd.y + swZig((jd.x - jd.y) * 30.0, swR * 9.0) * 0.02;
          if (swBc > swCh) { swCh = swBc; swChN = normalize(sign(pf)); }
        }
        float swChip = swIn(swCh, swPx);
        if (swChip > 0.0) {
          vec3 swF3 = swTop > 0.5 ? vec3(swChN.x, 0.0, swChN.y) : vec3(0.0, 1.0, 0.0) + vec3(swAlong.x, 0.0, swAlong.y) * swNk.y * 0.6;
          vec2 swFn = vec2(dot(swF3, gT), dot(swF3, gB));
          float swWall = 1.0 - smoothstep(0.005, 0.035 + swPx, swCh);
          float swLit = dot(swFn, gL / max(length(gL), 0.3));
          vec3 swAgg = col * (1.25 + swG.b * 0.7 + agg.b * 0.6) / (1.0 - 0.5 * swJoint);
          swAgg *= (1.0 + swWall * swLit * 0.3) * (1.0 - 0.5 * swJoint);
          col = mix(col, swAgg, swChip);
          nb = mix(nb, swG.rg * 0.8 + swFn * (0.25 + 0.6 * swWall), swChip);
        }
      }

      // Worn paths out of doors and the scuffed treads out of gates.
      float swScuff = bn(vec2(swA * 7.0, swO * 0.6));
      col *= 1.0 + swPath * (1.0 - swGate) * 0.1 * swTop;
      float swBar = bsLine(fract(swO * 5.0 + swR * 0.2) - 0.5, 0.16, swPx * 5.0) * step(0.35, bn(vec2(swA * 3.0, swO * 1.3)));
      col *= 1.0 - swTop * (swTread * (0.1 + 0.12 * swBar) + swGate * 0.05 * swScuff);

      // Oil soaked in where vehicles pass, drawn out along their way.
      if (swTop > 0.5 && (swGate > 0.01 || swR3 < 0.04)) {
        vec2 swOq = vec2(swA, swO);
        vec2 swOc = floor(swOq / 1.6), swOf = fract(swOq / 1.6) - 0.5;
        float swOh = bh(swOc + swS + 13.0);
        vec2 swOd = (swOf - (vec2(bh(swOc + 4.0), bh(swOc + 8.0)) - 0.5) * 0.3) * vec2(1.6, 1.1);
        float swOn = bn(swOq * vec2(4.0, 2.2) + swS) * 0.6 + bn(swOq * 7.0 + swS * 2.0) * 0.4;
        float swOs = 1.0 - smoothstep(0.05, 0.5, length(swOd) + (swOn - 0.5) * 0.5);
        swOs *= (1.0 - smoothstep(0.3, 0.48, max(abs(swOf.x), abs(swOf.y)))) * step(swOh, 0.8);
        float swDrip = smoothstep(0.62, 0.8, bn(swOq * vec2(6.0, 3.0) + 31.0)) * 0.4;
        float swWhere = max(swGate * (1.0 - 0.5 * swTread), (1.0 - swGate) * step(swR3, 0.04) * 0.4 * smoothstep(0.1, 0.6, swJ));
        swOil = clamp(swOs * (0.7 + 0.8 * swOn) + swDrip * swGate, 0.0, 1.0) * swWhere;
        col *= mix(vec3(1.0), vec3(0.6, 0.57, 0.54), swOil);
      }

      // Faint streaks of rust washed off the walls.
      float swRk2 = bn(vec2(swA * 9.0, 3.0)) * bn(vec2(swA * 1.3, 7.0));
      float swRs = smoothstep(0.3, 0.65, swRk2 + (bn(vec2(swA * 14.0, swO * 1.2)) - 0.5) * 0.2);
      swRs *= mix(1.0 - smoothstep(0.1, 0.5, swD), smoothstep(0.15, 0.6, swP.g), swTop);
      col *= mix(vec3(1.0), vec3(1.04, 0.86, 0.74), swRs * 0.7);

      // Tongues of wind-blown sand over the edges, heaped in corners and against walls.
      float swTg = bn(vec2(swV2 * 0.28, swU * 0.1) + swS) * 0.7 + bn(vec2(swV2 * 0.8, swU * 0.25) + swS) * 0.3;
      float swWw = 0.8 + 0.5 * max(-dot(swOut, swW), 0.0);
      float swReach = (smoothstep(0.38, 0.72, swTg) * (1.9 + 0.9 * swK.w) - 0.4) * swWw;
      float swCn2 = 0.8 + 1.5 * bh(sign(vBox.xy) * 5.0 + swS * 1.3);
      float swF = max(swReach - swO, (swCn2 - length(swE)) * 0.7 + (swTg - 0.5) * 1.6);
      if (!swB) swF = swReach * 0.5 - swO - 0.3;
      swF = max(swF, (swP.g * 1.2 + bn(vObj.xz * 0.5 + swS * 2.0) * 0.8 - 0.95) * 1.5);
      swF += (bn(vec2(swV2 * 2.5, swU * 1.1) + swS) - 0.5) * 0.7 + (gl - 0.22) * 1.2 + swG.r * 0.1;
      swF -= swPath * 0.7 + swGate * 0.5;
      float swWisp = smoothstep(0.45, 0.75, bn(vec2(swV2 * 4.0, swU * 0.9) + swS));
      float swSand = smoothstep(-0.6, 0.7, swF + swWisp * 0.15);
      swSand = max(swSand, smoothstep(-1.1, 0.0, swF) * swWisp * 0.3);
      // Over the lip and down to the bank below.
      float swSide = smoothstep(-0.6, 0.7, swF + swWisp * 0.15 + smoothstep(0.1, 0.5, swD) * 0.6 * smoothstep(-0.6, 0.2, swF));
      swSide = max(swSide, smoothstep(-1.1, 0.0, swF) * swWisp * 0.3);
      swSand = mix(swSide, swSand, swTop);
      float swFilm = bSand * (1.0 - 0.3 * swPath) * (1.0 - 0.2 * swGate);
      swFilm *= mix(1.0, 0.85, swTop);
      bSand = swFilm;
      if (swSand > 0.005) {
        mat3 swM = transpose(mat3(viewMatrix)) * toV;
        vec2 swWp2 = swWp + swOut * swD * 0.6;
        vec2 swDx = (swM * dpx).xz - swOut * dpx.y * 0.6, swDy = (swM * dpy).xz - swOut * dpy.y * 0.6;
        mat2 swMs = mat2(0.94, -0.34, 0.34, 0.94);
        bool swTwo = swVn(swWp * 0.025) > 0.5;
        vec2 swUv = swTwo ? swMs * swWp2 / 29.0 + 0.41 : swWp2 / 24.0;
        vec2 swUx = swTwo ? swMs * swDx / 29.0 : swDx / 24.0, swUy = swTwo ? swMs * swDy / 29.0 : swDy / 24.0;
        vec3 swSc = textureGrad(tSwSand, swUv, swUx, swUy).rgb;
        vec2 swSn = (textureGrad(tSwSandN, swUv, swUx, swUy).xy * 2.0 - 1.0) * 0.5;
        float swSh = clamp((dot(swSc, vec3(0.333)) - 0.396) / 0.069, -2.0, 2.0);
        swSc = max(vec3(0.0), vec3(0.5, 0.41, 0.27) + (swSc - vec3(0.5, 0.41, 0.27)) * 1.25);
        float swNear = 1.0 - smoothstep(6.0, 30.0, length(vViewPosition));
        swSc *= mix(1.0, clamp(gl / 0.213, 0.6, 1.4), 0.5 * swNear);
        float swMac = swVn(swWp * 0.02) * 0.6 + swVn(swWp * 0.09) * 0.4;
        swSc *= mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), swMac);
        swSand = clamp(swSand + swSh * 0.08 * swSand * (1.0 - swSand) * 4.0, 0.0, 1.0);
        float swDeep = smoothstep(0.0, 1.2, swF);
        vec3 swSn3 = vec3(swSn.x, 0.0, swSn.y) * swM * 1.1 * (0.6 + 0.4 * swDeep);
        swT = (swSn3 + vec3(swG.r, 0.0, swG.g) * 0.15 * swNear) * swSand * swTop;
        swT += vec3(swOut.x, 0.0, swOut.y) * 0.08 * (1.0 - swDeep) * swSand * swTop;
        swT += vec3(0.0, 0.5, 0.0) * (1.0 - bN.y) * swSand;
        bSand = swFilm + swSand * (1.0 - swFilm);
        sandC = (sandC * swFilm * (1.0 - swSand) + swSc * swSand) / max(bSand, 0.001);
        swCov = swSand;
        swOil *= 1.0 - swSand;
      }

      // Spice spilled at the refinery, scattered and thinning out.
      float swSp = 1.0 - swP.a;
      if (swSp > 0.01) {
        float swSk = mix(smoothstep(0.2, 1.4, swO), mix(0.85, 1.0, swTop), uSwBank);
        swSp *= swSk * (1.0 - 0.1 * swPath);
        vec4 swSm = swSpice(swWp + swOut * swD, swSp, swPx);
        col = mix(col, swSm.rgb, swSm.a);
        sandC = mix(sandC, swSm.rgb, swSm.a);
        swT += vec3(swG.g, 0.0, swG.r) * 0.2 * swSm.a * swTop;
        swOil *= 1.0 - swSm.a;
      }
    }`;

  const STEEL = `if (uSw > 0.5 && boxed && vPlan.z > 0.5 && tall < 0.03 && abs(y - 0.805) < 0.02 && min(vBox.z, vBox.w) < 0.05) discard;\n`;
  const MIX = 'col = mix(col, sandC, bSand);', TILT = 'bsTilt = (gT * nb.x + gB * nb.y) * keep * (1.0 - wPaint * 0.3) + bend;';
  const ROUGH = 'bsM *= (1.0 - max(bSand, bRust)) * (1.0 - max(wFlat, wPaint));', BOX = 'bool boxed = vBox.z > 0.0;';
  const AFTER = 'float thin = min(min(vBox.z, vBox.w) * 2.0, tall);', KEEP = 'float keep = 1.0 - max(wFlat, bSand * 0.75);';

  let made = new Map();
  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('slab wear: missing ' + at); return s.replace(at, () => to); };
  function build(G, name) {
    const c = G.frag.color_fragment, k = name + c.length;
    const hit = made.get(k);
    if (hit && hit.was === c) return hit.now;
    let now = c;
    if (name === 'slab') {
      now = put(now, MIX, WEAR + '\n' + MIX);
      now = put(now, KEEP, 'bAO = mix(bAO, 1.0, swCov * 0.6); bsOcc = mix(bsOcc, 1.0, swCov); bend *= 1.0 - swCov * 0.7; float keep = 1.0 - max(wFlat, max(bSand * 0.75, swCov));');
      now = put(now, TILT, TILT + ' bsTilt += swT * (1.0 - wFlat);');
      now = put(now, ROUGH, ROUGH + ' bsR = mix(bsR, 0.62, swOil * (1.0 - wFlat));');
    } else {
      if (!now.includes(BOX)) throw new Error('slab wear: missing box');
      now = put(now, AFTER, AFTER + '\n' + STEEL);
    }
    made.set(k, { was: c, now });
    stats.built++;
    return now;
  }

  /** G is the ground-view text of a building surface. Anything that does not fit comes back as it was. */
  function surface(G, name) {
    if (!G || (name !== 'slab' && name !== 'bsteel')) return G;
    try {
      const now = build(G, name), X = D.FPAssets && D.FPAssets.tex, ds = X && (X.dsand || X.sand);
      if (ds) { U.tSwSand.value = ds.diff; U.tSwSandN.value = ds.nor; }
      if (typeof G.frag.common !== 'string') throw new Error('slab wear: common');
      return Object.assign({}, G, { uniforms: Object.assign({}, G.uniforms, U), frag: Object.assign({}, G.frag, { common: G.frag.common + (name === 'slab' ? PARS : 'uniform float uSw;'), color_fragment: now }) });
    } catch (e) {
      made = new Map(); stats.failed++;
      return G;
    }
  }

  /** Ahead of the first tank entry. The building materials link it with the rest. */
  const sources = {};
  function prepare() {
    try {
      for (const n of ['slab', 'bsteel']) { const G = sources[n] && sources[n](); if (G && surface(G, n) === G) throw new Error('slab wear'); }
      stats.prepared++;
      return true;
    } catch (e) {
      made = new Map();
      throw e;
    }
  }

  /** The material of the banks, with spice carried over it. */
  const WET = 'if (uWet.x > 0.0) {\n             float wet = uWet.x';
  function footing(sh) {
    try {
      const v = put(put(sh.vertexShader, 'varying vec4 vBank;', 'varying vec4 vBank; attribute float swSpill; varying float vSwSpill;'), 'vBank = bank;', 'vBank = bank; vSwSpill = swSpill;');
      const f = put(put(sh.fragmentShader, 'varying vec4 vBank;', 'varying vec4 vBank; varying float vSwSpill; uniform float uSw;' + SPICE), WET,
        'if (uSw > 0.5 && vSwSpill > 0.01) { vec4 swSm = swSpice(vWPos.xz, vSwSpill, min(max(length(gWx), length(gWy)), 0.12)); col = mix(col, swSm.rgb * (0.85 + 0.15 * clamp(grain, 0.6, 1.4)), swSm.a); }\n' + WET);
      sh.vertexShader = v; sh.fragmentShader = f;
      sh.uniforms.uSw = U.uSw;
      U.uSwBank.value = 1;
    } catch (e) { stats.failed++; U.uSwBank.value = 0; }
  }

  D.FPSlabWear = {
    U, stats, plan, surface, prepare, spills, sources, bank, footing,
    get off() { return U.uSw.value < 0.5; },
    set off(v) { U.uSw.value = v ? 0 : 1; },
    ready: () => made.size,
    drop() { made = new Map(); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
