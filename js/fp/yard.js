/* global Dune2 */
/**
 * Worked ground around the buildings of a base in the tank view.
 *
 * Around every building the wild ground gives way to graded, compacted gravel and packed
 * earth, with worn track lanes leading out of gates and docks and between buildings.
 * How far it reaches is kept per vertex of the terrain mesh. The cells it touches are drawn
 * in place of the terrain's own with a variant of the terrain material, so it adds one draw
 * call and no sampler, takes the same light, shadows and rain, and lies under ruts, craters
 * and scorch. The nearest lanes are handed over as uniforms, and each vertex names the few
 * that pass near it. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const LANES = 32; // lanes shaded at once
  const EACH = 3; // lanes that may cross one spot
  const LANE_FAR = 130; // meters from the eye at which lanes have faded
  const FADE = 2.5; // seconds the ground of a fallen building takes to go
  const GAUGE = 1.25; // half the distance between the two tracks of a lane

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  function hash(x, y, s) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // How far worked ground reaches from each kind of building: a worked margin out to `core`,
  // patchy fill thinning away by `far`.
  const REACH = {
    constructionYard: [5, 26], heavyFactory: [5, 24], lightFactory: [4.5, 22], refinery: [5, 24], repairYard: [4.5, 22],
    barracks: [4, 19], radar: [3.5, 17], windtrap: [3.5, 17], silo: [3.5, 17],
    gunTurret: [2, 8], longRangeTower: [2, 8], wall: [1.5, 6], concrete: [1.5, 6],
  };
  const BUSY = { constructionYard: 1, heavyFactory: 1, lightFactory: 1, refinery: 1, repairYard: 1, barracks: 0.7, silo: 0.6, radar: 0.5, windtrap: 0.4 };
  const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]]; // f: 0 +z, 1 -z, 2 +x, 3 -x

  /** What a building asks of the ground around it. */
  function siteOf(b, v) {
    const T = D.FPFrame.TILE;
    const hx = (b.tileW * T) / 2, hz = (b.tileH * T) / 2;
    const x = b.tileX * T + hx, z = b.tileY * T + hz;
    const R = REACH[b.type] || [3, 13];
    const ways = ((v && v.obj && v.obj.userData && v.obj.userData.ways) || []).slice();
    if (b.type === 'refinery') {
      // Harvesters come and go at the dock.
      const dx = b.dockTileX != null ? (b.dockTileX + 0.5) * T - x : 0, dz = b.dockTileY != null ? (b.dockTileY + 0.5) * T - z : hz + 5;
      if (Math.abs(dz) > hz) ways.push([dz > 0 ? 0 : 1, dx, 3, 1]);
      else ways.push([dx > 0 ? 2 : 3, dz, 3, 1]);
    }
    return { id: b.id, type: b.type, x, z, hx, hz, core: R[0], far: R[1], busy: BUSY[b.type] || 0, ways, seed: (b.tileX * 131 + b.tileY * 977) | 0 };
  }

  const gapTo = (s, x, z) => Math.hypot(Math.max(Math.abs(x - s.x) - s.hx, 0), Math.max(Math.abs(z - s.z) - s.hz, 0));
  const edgeOf = (s, f, u, out) => {
    const [nx, nz] = SIDES[f];
    return nx ? [s.x + nx * (s.hx + out), s.z + u] : [s.x + u, s.z + nz * (s.hz + out)];
  };

  /** Point `u` meters along a lane. */
  function laneAt(L, u) {
    const v = L.bend * u * u;
    return [L.x + L.dx * u - L.dz * v, L.z + L.dz * u + L.dx * v];
  }

  /** A lane from (x, z) heading (dx, dz), cut short where it would run into a building. */
  function lane(x, z, dx, dz, len, bend, k, seed, gate, others, ok) {
    const L = { x, z, dx, dz, len, bend, k, seed, gate };
    for (let u = gate ? 4.5 : 0; u <= len; u += 1.5) {
      const [px, pz] = laneAt(L, u);
      if ((ok && !ok(px, pz)) || others.some((o) => gapTo(o, px, pz) < 2.6)) { L.len = u - 2; break; }
    }
    if (L.len < 9) return null;
    const m = laneAt(L, L.len / 2);
    L.mx = m[0]; L.mz = m[1]; L.r = L.len / 2 + Math.abs(bend) * L.len * L.len * 0.3 + 4;
    return L;
  }

  const near2 = (s, o) => o.type !== 'concrete' && Math.abs(o.x - s.x) < s.hx + o.hx + 45 && Math.abs(o.z - s.z) < s.hz + o.hz + 45;

  /** Where traffic gathers at a site: before its gate, else off the side facing (tx, tz). */
  function muster(s, tx, tz, out, plain) {
    const w = !plain && s.ways.find((q) => q[3]);
    if (w) return edgeOf(s, w[0], w[1], out + 6);
    const dx = tx - s.x, dz = tz - s.z;
    const k = Math.min((s.hx + out) / Math.max(Math.abs(dx), 1e-3), (s.hz + out) / Math.max(Math.abs(dz), 1e-3));
    return [s.x + dx * k, s.z + dz * k];
  }

  /** A gently bowed lane from a to b. */
  function between(a, b, bow, k, seed, others, ok) {
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    if (len < 14) return null;
    const tx = ex / len, tz = ez / len, bend = (4 * bow) / (len * len);
    // Leave at an angle so the curve comes back to b.
    const sl = -bend * len, inv = 1 / Math.hypot(1, sl);
    const dx = (tx - tz * sl) * inv, dz = (tz + tx * sl) * inv;
    return lane(a[0], a[1], dx, dz, len * inv, bend / inv, k, seed, false, others, ok);
  }

  /** The worn lanes of one site among its neighbors. */
  function lanesOf(s, all, ok) {
    const out = [];
    if (!s.busy) return out;
    const others = all.filter((o) => near2(s, o));
    const rnd = (k) => hash(s.seed, k, 7);
    const add = (L) => { if (L) out.push(L); };
    let n = 0;
    for (const w of s.ways) {
      if (!w[3]) continue;
      const [nx, nz] = SIDES[w[0]];
      const hand = rnd(w[0] + 300) < 0.5 ? -1 : 1, room = Math.max(0, w[2] - 1.8);
      const [x, z] = edgeOf(s, w[0], w[1] + (rnd(n + 4) - 0.5) * room * 0.6, -0.5);
      const len = 38 + rnd(n + 5) * 12, turn = hand * (0.003 + rnd(n + 1) * 0.005);
      let L = lane(x, z, nx, nz, len, turn, 1, rnd(n + 6), true, others, ok);
      for (const t of [-turn, hand * 0.03, -hand * 0.03]) {
        if (L && L.len >= 18) break;
        const M = lane(x, z, nx, nz, len, t, 1, rnd(n + 6), true, others, ok);
        if (M && (!L || M.len > L.len)) L = M;
      }
      if (!L) {
        // Hemmed in before the gate: swing out sideways at once.
        for (const sg of [hand, -hand]) {
          const [sx, sz] = edgeOf(s, w[0], w[1], 4.5), dx = -nz * sg, dz = nx * sg;
          const M = lane(sx, sz, dx * 0.94 + nx * 0.34, dz * 0.94 + nz * 0.34, 30, 0.01 * sg, 0.9, rnd(n + 6), true, others, ok);
          if (M && (!L || M.len > L.len)) L = M;
        }
      }
      add(L);
      // One fainter pass that overlaps the first and wanders off it.
      if (L && (s.type === 'heavyFactory' || s.type === 'refinery')) {
        const a = (L.bend > 0 ? -1 : 1) * (0.08 + rnd(n + 7) * 0.1), c = Math.cos(a), sn = Math.sin(a);
        const [x2, z2] = edgeOf(s, w[0], w[1] + (rnd(n + 8) - 0.5) * room, -0.5);
        add(lane(x2, z2, nx * c - nz * sn, nz * c + nx * sn, 16 + rnd(n + 9) * 10, (rnd(n + 2) - 0.5) * 0.02, 0.6, rnd(n + 3), true, others, ok));
      }
      n += 10;
    }
    // Routes to the nearest neighbors that see traffic. The busier of each pair lays it.
    if (s.busy < 0.6) return out;
    const rank = (o) => o.busy * 1e6 - o.id;
    const mates = others.filter((o) => o !== s && o.busy >= 0.6)
      .map((o) => [Math.hypot(Math.max(Math.abs(o.x - s.x) - o.hx - s.hx, 0), Math.max(Math.abs(o.z - s.z) - o.hz - s.hz, 0)), o])
      .filter(([g]) => g >= 0).sort((p, q) => p[0] - q[0]).slice(0, 3);
    let laid = 0;
    for (const [, o] of mates) {
      if (laid >= 1) break;
      if (rank(o) > rank(s)) continue;
      const r = hash(s.seed, o.seed, 11);
      const bow = (r < 0.5 ? -1 : 1) * (1.5 + 3 * ((r * 7) % 1));
      let L = null;
      for (const plain of [false, true]) {
        const a = muster(s, o.x, o.z, 5, plain), b = muster(o, s.x, s.z, 5, plain), span = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (const t of [bow, -bow, bow * 2.2, -bow * 2.2]) {
          const M = between(a, b, t, 0.6 + 0.35 * Math.min(s.busy, o.busy), r, others, ok);
          if (M && (!L || M.len > L.len)) L = M;
          if (L && L.len > span * 0.8) break;
        }
        if (L && L.len >= 14) break;
      }
      // Too close to cross between: go round the outside, bowing away from both.
      if (!L || L.len < 14) {
        const ex = o.x - s.x, ez = o.z - s.z, el = Math.hypot(ex, ez) || 1;
        for (const sg of [r < 0.5 ? 1 : -1, r < 0.5 ? -1 : 1]) {
          const px = (-ez / el) * sg, pz = (ex / el) * sg;
          const a = muster(s, s.x + px * 50 - (ex / el) * 25, s.z + pz * 50 - (ez / el) * 25, 7, true);
          const b = muster(o, o.x + px * 50 + (ex / el) * 20, o.z + pz * 50 + (ez / el) * 20, 8 + 5 * r, true);
          const M = between(a, b, -sg * (4 + 4 * r), 0.6 + 0.35 * Math.min(s.busy, o.busy), r, others, ok);
          if (M && M.len > 18) { L = M; break; }
        }
      }
      if (L && L.len >= 14) { add(L); laid++; }
    }
    // Where no route reaches a busy building, one comes in obliquely from open ground.
    if (!laid && s.busy >= 0.7 && !s.ways.some((q) => q[3])) {
      const first = Math.floor(rnd(90) * 4);
      for (let q = 0; q < 8; q++) {
        const f = (first + q) % 4, [nx, nz] = SIDES[f], half = nx ? s.hz : s.hx;
        const hand = (q < 4) === (rnd(91) < 0.5) ? 1 : -1;
        const a = edgeOf(s, f, -hand * half * 0.7, 5.5);
        const tx = nx ? 0 : hand, tz = nx ? hand : 0;
        const out = 16 + rnd(92) * 10, along = 22 + rnd(93) * 12;
        const b = [a[0] + nx * out + tx * along, a[1] + nz * out + tz * along];
        const L = between(b, a, (rnd(94) - 0.5) * 9, 0.6 + 0.3 * s.busy, rnd(95), others, ok);
        if (L && L.len > 22) { add(L); break; }
      }
    }
    return out;
  }

  /** The ground of one site, stamped onto the vertices around it: [cover, traffic, closeness to a wall, unused]. */
  function stamp(G, s, lanes, all) {
    const N = D.FPTerrain.noise;
    const ext = s.far + 8;
    let x0 = s.x - s.hx - ext, x1 = s.x + s.hx + ext, z0 = s.z - s.hz - ext, z1 = s.z + s.hz + ext;
    for (const L of lanes) { x0 = Math.min(x0, L.mx - L.r - 8); x1 = Math.max(x1, L.mx + L.r + 8); z0 = Math.min(z0, L.mz - L.r - 8); z1 = Math.max(z1, L.mz + L.r + 8); }
    const i0 = Math.max(0, Math.floor(x0 / G.cell)), i1 = Math.min(G.nx - 1, Math.ceil(x1 / G.cell));
    const j0 = Math.max(0, Math.floor(z0 / G.cell)), j1 = Math.min(G.ny - 1, Math.ceil(z1 / G.cell));
    const w = i1 - i0 + 1, h = j1 - j0 + 1, A = new Float32Array(Math.max(0, w * h) * 4);
    const paths = s.ways.map((wy) => {
      const [nx, nz] = SIDES[wy[0]], [px, pz] = edgeOf(s, wy[0], wy[1], 0);
      return { x: px, z: pz, nx, nz, half: wy[2], wide: !!wy[3] };
    });
    const mates = (all || []).filter((o) => o !== s && o.type !== 'concrete' && Math.abs(o.x - s.x) < s.hx + o.hx + 30 && Math.abs(o.z - s.z) < s.hz + o.hz + 30);
    // How strongly the lanes around work each vertex.
    const LA = new Float32Array(Math.max(0, w * h));
    for (const L of lanes) for (let u = 0; u <= L.len + 0.01; u += 2) {
      const [px, pz] = laneAt(L, u), t = u / L.len, along = (L.gate ? 1 : 0.4 + 0.6 * smooth(0, 0.2, t)) * (1 - smooth(0.65, 1.05, t)) * (0.5 + 0.5 * L.k);
      const a0 = Math.max(0, Math.floor((px - 8) / G.cell) - i0), a1 = Math.min(w - 1, Math.ceil((px + 8) / G.cell) - i0);
      const b0 = Math.max(0, Math.floor((pz - 8) / G.cell) - j0), b1 = Math.min(h - 1, Math.ceil((pz + 8) / G.cell) - j0);
      for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) {
        const e = Math.hypot((i0 + i) * G.cell - px, (j0 + j) * G.cell - pz), q = j * w + i;
        const c = (1 - smooth(3, 8.5, e)) * along;
        if (c > LA[q]) LA[q] = c;
      }
    }
    const weight = s.busy ? 0.6 + 0.4 * s.busy : 0.6;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = (i0 + i) * G.cell, z = (j0 + j) * G.cell, k = ((j0 + j) * G.nx + i0 + i) * 4;
      const keep = (1 - smooth(0.02, 0.3, G.L[k + 1])) * (1 - smooth(0.02, 0.25, G.L[k + 2])) * (G.Q ? 1 - smooth(0.05, 0.4, G.Q[(k / 4) * 3]) : 1);
      if (keep <= 0) continue;
      const d = gapTo(s, x, z), hard = 0.55 + 0.45 * G.L[k];
      const wob = (N(x / 13 + 3.3, z / 13 + 8.1) - 0.5) * 0.7 + (N(x / 6 + 1.7, z / 6 + 4.4) - 0.5) * 0.4;
      const e = d + wob * s.far * 0.6 * smooth(0, s.core + 2, d);
      // A worked margin at the walls, and thinner fill in patches beyond it.
      let cover = Math.max(0.85 * (1 - smooth(s.core, s.core + 7, e)), 0.5 * weight * (1 - smooth(s.core + 6, s.far, e)));
      let traffic = 0;
      // Ground squeezed between two buildings carries more traffic.
      if (d > 0 && d < 22 && mates.length) {
        let g = 1e9;
        for (const o of mates) g = Math.min(g, gapTo(o, x, z));
        const pass = (1 - smooth(12, 30, d + g)) * smooth(1, 5, Math.min(d, g)) * weight;
        cover = Math.max(cover, pass * 0.62);
        traffic = pass * 0.45;
      }
      cover *= hard;
      const wall = s.type === 'concrete' ? 0 : 1 - smooth(1, 6, d);
      for (const p of paths) {
        const rx = x - p.x, rz = z - p.z, u = rx * p.nx + rz * p.nz, v = Math.abs(rz * p.nx - rx * p.nz);
        if (u < -3) continue;
        if (p.wide) {
          const spread = p.half + 0.5 + Math.max(u, 0) * 0.2;
          const t = (1 - smooth(spread * 0.6, spread + 3.5, v)) * (1 - smooth(10, 24, u));
          traffic = Math.max(traffic, t);
          cover = Math.max(cover, (1 - smooth(spread * 0.8, spread + 6, v + wob * 4)) * (1 - smooth(10, 26, u)) * hard);
        } else {
          const t = (1 - smooth(0.8, 3.2, v)) * (1 - smooth(3, 11, u));
          traffic = Math.max(traffic, t * 0.7);
          cover = Math.max(cover, t * 0.9 * hard);
        }
      }
      const q = j * w + i;
      traffic = Math.max(traffic, LA[q] * 0.9);
      cover = Math.max(cover, Math.min(1, LA[q] * 1.05) * hard);
      const o = q * 4;
      A[o] = cover * keep; A[o + 1] = traffic * keep; A[o + 2] = wall * keep;
    }
    return { i0, j0, w, h, A };
  }

  // ---------- shading ----------
  const HEAD = `
          varying vec4 vYard;
          flat varying vec4 vLanes;
          uniform vec4 uLaneA[${LANES}]; uniform vec4 uLaneB[${LANES}]; uniform vec4 uLaneK;
          float yUnder = 0.0; vec3 yBase = vec3(1.0); vec3 yTint = vec3(1.0); vec2 yGN = vec2(0.0); float yGH = 0.0;
          // Worn lanes at p: x rut, y band, z shoulder, w tread. lean is the slope of the ruts,
          // aux holds scuffs along the lane and oil dripped down its middle.
          vec4 yardLanes(vec2 p, float foot, float wob, float brk, out vec2 lean, out vec2 aux) {
            vec4 acc = vec4(0.0); lean = vec2(0.0); aux = vec2(0.0);
            float best = 0.0, bu = 0.0, bv = 0.0, bs = 0.0;
            for (int s = 0; s < ${EACH}; s++) {
              int i = int(vLanes[s] + 0.5) - 1;
              if (i < 0) continue;
              vec4 A = uLaneA[i], B = uLaneB[i];
              vec2 o = p - A.xy;
              float u = dot(o, A.zw);
              if (u < 0.0 || u > B.x) continue;
              vec2 side = vec2(-A.w, A.z);
              float v = dot(o, side) - B.y * u * u;
              if (abs(v) > 8.0) continue;
              float sl = 2.0 * B.y * u;
              float inv = inversesqrt(1.0 + sl * sl);
              v *= inv;
              if (abs(v) > 5.5) continue;
              float gate = step(1.0, B.w), sd = fract(B.w) * 97.0;
              float t = u / B.x;
              float k = B.z * mix(smoothstep(0.0, 0.25, t), 1.0, gate) * (1.0 - smoothstep(0.6, 1.0, t));
              // Before a gate many passes merge into one broad, scuffed apron.
              float apron = gate * (1.0 - smoothstep(4.0, 16.0, u));
              v += (0.7 * sin(u * 0.16 + sd * 2.3) + 0.25 * sin(u * 0.43 + sd)) * (1.0 - 0.7 * apron) + wob;
              float g = ${GAUGE.toFixed(2)} + (fract(sd * 3.7) - 0.5) * 0.3 + 0.12 * sin(u * 0.3 + sd);
              float lr = step(0.0, v) * 17.0;
              // Each rut comes and goes on its own, wider and deeper in places.
              float on = vn(vec2(u * 0.22, sd + lr));
              float deep = (mix(0.2, 0.45, gate) + 0.85 * smoothstep(0.25, 0.6, on + brk * 0.2)) * (1.0 - 0.35 * apron);
              float w0 = 0.36 + 0.35 * vn(vec2(u * 0.5, sd + lr + 5.0)) + 0.3 * apron;
              float hw = w0 + foot * 0.5, keep = 0.6 + 0.4 * w0 / hw;
              float e = abs(v) - g;
              float rut = (1.0 - smoothstep(hw * 0.5, hw + 0.18, abs(e))) * k * keep * deep;
              // Stray passes to either side.
              float v2 = v - 1.1 * sin(u * 0.12 + sd * 1.3) - 0.4;
              float e2 = abs(v2) - g * 0.95;
              float rut2 = (1.0 - smoothstep(hw * 0.3, hw + 0.25, abs(e2))) * k * keep * 0.6 * smoothstep(0.35, 0.7, vn(vec2(u * 0.18, sd + 13.0 + lr)) + brk * 0.2);
              float bw = 2.2 + 1.6 * apron + 0.6 * sin(u * 0.2 + sd);
              float band = (1.0 - smoothstep(bw * 0.5, bw + 1.4, abs(v) + brk * 0.6)) * k;
              float sh = (1.0 - smoothstep(0.0, 0.7 + foot, abs(e - hw - 0.5))) * k * deep;
              float r = max(rut, rut2);
              if (r > acc.x) {
                float ee = rut > rut2 ? e : e2, vv = rut > rut2 ? v : v2;
                lean = (side - A.zw * sl) * inv * sign(vv) * clamp(ee / hw, -1.0, 1.0) * r;
                float tr = abs(fract(u / 0.28 + sd + abs(ee) * 0.4) - 0.5) * 2.0;
                acc.w = (smoothstep(0.3, 0.8, tr) - 0.45) * (1.0 - smoothstep(0.02, 0.06, foot)) * smoothstep(0.5, 0.8, on);
              }
              if (band > best) { best = band; bu = u; bv = v; bs = sd; }
              if (gate > 0.5 && u < 14.0 && abs(v) < 0.9) {
                float dr = vn(vec2(v * 2.4, u * 1.1 + sd)) * 0.6 + vn(vec2(v * 6.0, u * 4.0 + sd)) * 0.4;
                aux.y = max(aux.y, smoothstep(0.64, 0.8, dr) * (1.0 - smoothstep(0.2, 0.9, abs(v))) * (1.0 - smoothstep(5.0, 14.0, u)) * smoothstep(2.0, 5.0, u) * min(B.z, 1.0));
              }
              acc.x = max(acc.x, r); acc.y = max(acc.y, band); acc.z = max(acc.z, sh);
            }
            if (best > 0.0 && foot < 0.5) aux.x = ((vn(vec2(bv * 1.6, bu * 0.3 + bs)) - 0.5) * 1.3 * (1.0 - smoothstep(0.15, 0.5, foot)) + (vn(vec2(bv * 6.0, bu * 0.9 + bs)) - 0.5) * (1.0 - smoothstep(0.03, 0.12, foot))) * min(best, 1.0);
            return min(acc, vec4(1.0));
          }`;

  // Before the sand is shaded: ripples are trodden out.
  const EARLY = `
           float yCover = vYard.x * uLaneK.y;
           #ifdef RELIEF
           float yTrod = smoothstep(0.2, 0.6, yCover) * (1.0 - wG);
           if (yTrod > 0.0) { rutK = max(rutK, yTrod * 0.8); sand = mix(sand, vec3(0.512, 0.409, 0.271), 0.8 * yTrod); }
           #endif`;

  const BASE = 'mix(mix(vec3(1.0), vec3(0.8, 0.72, 0.65), wSoil * 0.8), vec3(1.16, 1.3, 2.0), smoothstep(0.48, 0.68, pC))';
  // Where the fill hides the stony ground entirely, only its broad pattern is worked out.
  const SKIP = `
           #ifdef RELIEF
           bool yHid = yCover >= 0.93 && wG >= 1.0 && vLayers.x >= 1.0;
           if (yHid) {
             pA = pn(wp * 0.06 + 21.0) * 0.6 + pn(wp * 0.2 + 4.0) * 0.4;
             float pC = pn(wp * 0.05 + 83.0) * 0.65 + pn(wp * 0.18 + 31.0) * 0.35;
             wSoil = smoothstep(0.48, 0.66, pA);
             yBase = ${BASE};
             wSoil = 0.0; gl = 0.19;
             if (uWet.x > 0.0) { pB = vn(wp * 0.09 + 57.0) * 0.6 + vn(wp * 0.3 + 9.0) * 0.4; mottle = pn(wp * 0.35 + 7.0) * 0.6 + pn(wp * 1.1 + 3.0) * 0.4; }
           }
           if (wG > 0.0 && !yHid) {
           #else
           if (wG > 0.0) {
           #endif`;

  const BODY = `
           #ifdef RELIEF
           if (yCover > 0.003) {
             float yFoot = max(length(gWx), length(gWy));
             float yFine = min(length(gWx), length(gWy));
             float yNear = 1.0 - smoothstep(20.0, 50.0, rDist);
             float yFar = smoothstep(25.0, 120.0, rDist);
             vec2 yp = vWPos.xz;
             float yA = vn(yp * 0.13 + 401.0), yB = vn(yp * 0.42 + 211.0);
             float yC = yFoot < 0.8 ? mix(vn(yp * 1.4 + 57.0), 0.5, smoothstep(0.2, 0.8, yFoot)) : 0.5;
             // Earth read broadly, for patches a meter or two across.
             float yM = clamp((dot(textureGrad(tRock, MR * yp / 23.0, MR * gWx / 23.0 + vec2(0.008, 0.0), MR * gWy / 23.0 + vec2(0.0, 0.008)).rgb, vec3(0.333)) - 0.204) / 0.055, -2.0, 2.0);

             vec2 yLean = vec2(0.0), yAux = vec2(0.0); vec4 yL = vec4(0.0);
             float yLaneK = 1.0 - smoothstep(${(LANE_FAR * 0.65).toFixed(1)}, ${LANE_FAR.toFixed(1)}, rDist);
             if (vLanes.x > 0.5 && yLaneK > 0.0) {
               yL = yardLanes(yp, yFine + yFoot * 0.2, (yC - 0.5) * 0.3 + yM * 0.08, yM * 0.6 + (yC - 0.5), yLean, yAux);
               yL *= yLaneK; yLean *= yLaneK; yAux *= yLaneK;
             }
             float yRut = yL.x, yOil = yAux.y;

             // Fill gathers in irregular patches, settles first into hollows and cracks, and leaves
             // the higher stone of the old ground standing clear.
             float yK = 1.0;
             if (!yHid) {
               float yN = (yA - 0.5) * 0.75 + (yB - 0.5) * 0.6 + (yC - 0.5) * 0.3 + yM * 0.13;
               float ends = smoothstep(0.0, 0.3, yCover) * (1.0 - smoothstep(0.8, 0.93, yCover));
               float lvl = yCover + 0.12 * yL.y * ends + (yN - (yUnder - 0.2 - 0.4 * wBed) * 0.16 * wG) * ends;
               float aa = mix(0.07, 0.25, yFar);
               yK = smoothstep(0.5 - aa, 0.5 + aa, lvl) * smoothstep(0.0, 0.12, yCover);
               yK = max(yK, smoothstep(0.86, 0.93, yCover));
               // A thin veil of fines in the low spots around each patch.
               float veil = smoothstep(0.28, 0.5, lvl) * 0.4 * (1.0 - smoothstep(-0.5, 1.2, yUnder)) * smoothstep(0.05, 0.25, yCover);
               yK = max(yK, veil) * (1.0 - wC);
             }
             if (yK > 0.003) {
             // Coarse crushed stone, finer grit, and the clods and fines of packed earth.
             const mat2 MY = mat2(0.28, 0.96, -0.96, 0.28);
             vec2 yU = MY * yp / 8.5, yUx = MY * gWx / 8.5, yUy = MY * gWy / 8.5;
             vec3 yG = textureGrad(tGround, yU, yUx, yUy).rgb;
             float yH = clamp((dot(yG, vec3(0.333)) - 0.196) / 0.079, -2.0, 3.0);
             vec2 yV = MG * yp / 6.0 + 0.37, yVx = MG * gWx / 6.0, yVy = MG * gWy / 6.0;
             float yF = clamp((dot(textureGrad(tRock, yV, yVx, yVy).rgb, vec3(0.333)) - 0.204) / 0.082, -2.0, 2.5);
             // Finer grit comes from the gravel already read for the ground beneath.
             vec2 yW = MB * yp / 4.0 + 0.11, yWx = MB * gWx / 4.0, yWy = MB * gWy / 4.0;
             float yS = yGH * yNear;
             bool yOwn = yHid || wG <= 0.0;
             if (yOwn && yNear > 0.0) yS = clamp((dot(textureGrad(tGround, yW, yWx, yWy).rgb, vec3(0.333)) - 0.196) / 0.079, -2.0, 3.0) * yNear;

             // Scuffed sweeps left by turning vehicles.
             vec2 yq = yp + (vec2(yA, yB) - 0.5) * 5.0;
             float ySweep = vn(vec2(yq.x * 0.12 + yq.y * 0.05, yq.y * 0.6) + 151.0) * 0.75 + yC * 0.25;
             float trod = clamp(vYard.y * 0.75 + yL.y * 0.6 + (yB - 0.5) * 0.6 + (ySweep - 0.5) * 1.3 + yM * 0.15 - vYard.z * 0.3, 0.0, 1.0);
             // Churned ground: clods turned up where wheels have dug in.
             float churn = smoothstep(0.5, 0.75, yB * 0.6 + yA * 0.4 + yM * 0.12 + vYard.y * 0.15) * (1.0 - 0.6 * yRut);
             // Share of loose stone: less where traffic has ground it in, more on the shoulders.
             float loose = clamp(0.66 - trod * 0.65 + (yA - 0.5) * 1.0 + (yB - 0.5) * 0.7 + yM * 0.25 + yL.z * 0.6 - yRut * 0.8 + vYard.z * 0.15, 0.0, 1.0);
             float stone = smoothstep(0.0, 0.7, yH + (loose - 0.55) * 3.4) * (1.0 - 0.6 * yRut);
             float grit = clamp(grain, 0.65, 1.35);

             vec3 earth = vec3(0.315, 0.198, 0.104), dustC = vec3(0.385, 0.268, 0.168), dark = vec3(0.25, 0.152, 0.08);
             float dusty = smoothstep(0.4, 0.72, yA * 0.45 + yB * 0.55 + yM * 0.15 - trod * 0.12 + vYard.z * 0.15);
             float tone = 1.0 + yF * (0.24 + 0.14 * churn) * (1.0 - 0.45 * yRut) + yS * 0.16 * (1.0 - 0.4 * yRut) + yM * 0.1 + (yC - 0.5) * 0.14;
             vec3 yc = mix(mix(earth, dustC, dusty * 0.8), dark, churn * 0.6) * tone * mix(1.0, grit, 0.9 - 0.3 * yRut);
             vec3 sc = mix(yG, vec3(dot(yG, vec3(0.333))) * vec3(1.5, 1.0, 0.62), 0.4) * (1.1 + 0.08 * yH);
             yc = mix(yc, sc * (1.0 + yM * 0.08), stone * 0.95);
             // Traffic leaves a firmer, slightly deeper track, scuffed along its length.
             yc *= mix(vec3(1.08), vec3(0.92, 0.91, 0.91), trod);
             yc *= (1.0 - 0.36 * yRut * (0.85 + 0.2 * yF) + yAux.x * 0.3 + yL.w * 0.12 * yRut) * (1.0 + 0.08 * yL.z);
             yc *= mix(vec3(1.0), vec3(0.5, 0.48, 0.47), yOil * 0.8);
             // The fill takes after the ground it was graded from and the broad shifts of the country.
             yc *= mix(vec3(1.0), yBase / vec3(1.02, 1.05, 1.24), 0.7) * 0.99;
             if (yHid || wG <= 0.0) yTint = mix(vec3(1.14, 0.9, 0.78), vec3(0.84, 0.92, 1.02), smoothstep(0.3, 0.7, vn(wp * 0.03 + 140.0) * 0.7 + vn(wp * 0.12 + 160.0) * 0.3));
             yc *= yTint * (0.8 + macro * 0.45) * 1.1;
             if (wG < 1.0) {
               // On sand the same wear shows as churned, firmer sand with a little grit worked in.
               vec3 ys = vec3(0.512, 0.409, 0.271) * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
               ys *= (1.0 + yF * 0.1 + yM * 0.05) * mix(1.0, grit, 0.8) * (1.0 - 0.04 * trod - 0.12 * yRut + yAux.x * 0.14 + yL.w * 0.1 * yRut);
               ys = mix(ys, yc * 1.3, stone * 0.3 * (1.0 - trod * 0.5));
               ys *= mix(vec3(1.0), vec3(0.6, 0.58, 0.56), yOil * 0.8);
               yc = mix(ys, yc, wG);
             }
             yc *= mix(0.86, 1.08, vLayers.w);

             vec2 yn = vec2(0.0);
             if (yNear > 0.0) {
               vec2 ng = (textureGrad(nGround, yU, yUx, yUy).xy * 2.0 - 1.0) * MY;
               vec2 ne = (textureGrad(nRock, yV, yVx, yVy).xy * 2.0 - 1.0) * MG;
               vec2 ns = yOwn ? (textureGrad(nGround, yW, yWx, yWy).xy * 2.0 - 1.0) * MB : yGN;
               float soft = 1.0 - 0.5 * yRut;
               yn = (ng * (0.25 * soft + 1.0 * stone) + (ne * (0.7 + 0.6 * churn) + ns * 0.6) * soft * (1.0 - 0.7 * stone)) * yNear * mix(0.5, 1.0, wG);
             }
             // The walls of each rut face gently into it.
             yn -= yLean * 0.18 * (1.0 - smoothstep(0.1, 0.5, yFoot));

             col = mix(col, yc, yK);
             gNrm = normalize(mix(gNrm, normalize(vec3(yn, 1.0)), yK));
             gRough = mix(gRough, 0.9 - 0.1 * yRut - 0.06 * trod - 0.2 * yOil, yK);
             float yRel = mix(clamp(yF * 0.8 + yS * 0.5, -1.8, 1.8) * (0.7 + 0.6 * churn), clamp(yH, -1.5, 2.0), stone);
             gDirect = mix(gDirect, 1.0 - 0.08 * yRut + 0.16 * yRel * rNear * rLow, yK);
             gAmb = mix(gAmb, 1.0 + 0.13 * yRel * rNear - 0.08 * yRut, yK);
             gSheen *= 1.0 - yK;
             // Rain: packed ground holds a sheen and water stands in the ruts.
             wBed *= 1.0 - yK; wDrift *= 1.0 - yK; wSoil = mix(wSoil, 0.5 + 0.5 * trod, yK);
             gl = mix(gl, 0.19 + yH * 0.05 - yRut * 0.3, yK);
             sH *= 1.0 - yK;
             }
           }
           #endif`;

  // [anchor in the terrain shader, what replaces it]
  const A0 = 'float wetCloud = 1.0;', A1 = 'sand *= mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);';
  const A2 = '// Open sand shows none of the stony ground, so skip it there.\n           if (wG > 0.0) {';
  const A3 = 'float stH = mix(gH * (1.0 - 0.5 * wSoil), bH + 0.4, wBed);', A4 = 'if (uWet.x > 0.0) {\n             float wet = uWet.x';
  const A5 = 'groundCol *= tintG * (0.8 + macro * 0.45) * 1.1;', A6 = 'float gH = clamp((gl - 0.196) / 0.079, -2.0, 3.0);';
  const ANCHORS = [[A0, A0 + HEAD], [A1, EARLY + '\n' + A1], [A2, SKIP], [A3, A3 + ' yUnder = stH; yBase = ' + BASE + ';'], [A5, A5 + ' yTint = tintG;'], [A6, A6 + ' yGN = nG.xy; yGH = gH;'], [A4, BODY + '\n' + A4]];

  const U = { uLaneA: { value: new Float32Array(LANES * 4) }, uLaneB: { value: new Float32Array(LANES * 4) }, uLaneK: { value: new Float32Array([0, 1, 0, 0]) } };

  /** Put the worked ground into a compiled terrain shader. Leaves it alone if an anchor is missing. */
  function patch(sh) {
    let f = sh.fragmentShader;
    if (!ANCHORS.every(([a]) => f.includes(a)) || !f.includes('float rutK')) return false;
    for (const [a, b] of ANCHORS) f = f.replace(a, () => b);
    sh.fragmentShader = f;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 yard; varying vec4 vYard; attribute vec4 lanes; flat varying vec4 vLanes;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvYard = yard; vLanes = lanes;');
    Object.assign(sh.uniforms, U);
    return true;
  }

  // ---------- upkeep ----------
  const live = new WeakMap();
  let now = null; // the state of the terrain last synced

  function create(THREE, terrain) {
    const geo = terrain && terrain.mesh && terrain.mesh.geometry;
    if (!geo || !geo.parameters || !geo.attributes.layers) return null;
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1;
    const attr = new THREE.BufferAttribute(new Float32Array(nx * ny * 4), 4);
    if (attr.setUsage && THREE.DynamicDrawUsage) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('yard', attr);
    const ids = new THREE.BufferAttribute(new Float32Array(nx * ny * 4), 4);
    geo.setAttribute('lanes', ids);
    const G = { cell: geo.parameters.width / (nx - 1), nx, ny, L: geo.attributes.layers.array, Q: geo.attributes.apron ? geo.attributes.apron.array : null };
    return { THREE, G, attr, ids, slots: new Array(LANES).fill(null), marked: [], sites: new Map(), key: null, stamp: '', wait: 0, first: true, version: 0, dirty: null, lanes: [], bank: null, bankV: -1, eye: null, clock: 0, ms: 0 };
  }

  function install(THREE, terrain) {
    const mat = terrain.mesh && terrain.mesh.material;
    if (!mat || live.has(terrain)) return;
    const S = create(THREE, terrain);
    if (!S) return;
    live.set(terrain, S);
    // Only the cells around buildings are drawn with the worked ground's shader; the rest of
    // the map keeps the terrain's own, so open country costs nothing more.
    const m = new THREE.MeshStandardMaterial({ roughness: mat.roughness, metalness: mat.metalness });
    m.onBeforeCompile = (sh, r) => { mat.onBeforeCompile(sh, r); patch(sh); };
    m.customProgramCacheKey = () => 'fp-yard';
    const src = terrain.mesh.geometry, geo = new THREE.BufferGeometry();
    for (const k in src.attributes) geo.setAttribute(k, src.attributes[k]);
    const mesh = new THREE.Mesh(geo, m);
    mesh.name = 'yard';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    // Drawn in the same turn as the terrain, also while quicksand opens the ground.
    Object.defineProperty(mesh, 'renderOrder', { get: () => terrain.mesh.renderOrder, set: () => {} });
    terrain.group.add(mesh);
    Object.assign(S, { mat: m, mesh, src, whole: src.index, cells: new Uint8Array((S.G.nx - 1) * (S.G.ny - 1)) });
    split(S);
  }

  /** Hand the cells under worked ground to their own mesh. */
  function split(S) {
    const { nx, ny } = S.G, cw = nx - 1, C = S.cells;
    C.fill(0);
    let n = 0;
    if (U.uLaneK.value[1] > 0) for (const e of S.sites.values()) {
      const st = e.st;
      if (!st) continue;
      for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) {
        if (st.A[(j * st.w + i) * 4] <= 0) continue;
        const x = st.i0 + i, z = st.j0 + j;
        for (let b = Math.max(0, z - 1); b <= Math.min(ny - 2, z); b++) for (let a = Math.max(0, x - 1); a <= Math.min(cw - 1, x); a++) {
          const c = b * cw + a;
          if (!C[c]) (C[c] = 1), n++;
        }
      }
    }
    const T = S.THREE, I = S.whole.array, g = S.mesh.geometry;
    if (!S.mine) {
      S.mine = new T.BufferAttribute(new I.constructor(I.length), 1);
      S.rest = new T.BufferAttribute(new I.constructor(I.length), 1);
      g.setIndex(S.mine);
    }
    if (n) {
      const mine = S.mine.array, rest = S.rest.array;
      let p = 0, q = 0;
      for (let c = 0; c < C.length; c++) {
        const o = c * 6;
        if (C[c]) { for (let k = 0; k < 6; k++) mine[p++] = I[o + k]; } else { for (let k = 0; k < 6; k++) rest[q++] = I[o + k]; }
      }
      for (const [a, len] of [[S.mine, p], [S.rest, q]]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, len)); a.needsUpdate = true; }
      S.src.setIndex(S.rest); S.src.setDrawRange(0, q); g.setDrawRange(0, p);
    } else {
      // With nothing to draw, one empty triangle keeps the shader ready.
      S.mine.array.fill(0, 0, 3); S.mine.clearUpdateRanges(); S.mine.addUpdateRange(0, 3); S.mine.needsUpdate = true;
      S.src.setIndex(S.whole); S.src.setDrawRange(0, Infinity); g.setDrawRange(0, 3);
    }
    S.split = n;
  }

  const grow = (b) => (b.buildProgress >= 1 ? 1 : Math.floor(smooth(0.15, 1, b.buildProgress || 0) * 10) / 10);

  function touch(S, st) {
    if (!st) return;
    const d = S.dirty;
    const r = [st.i0, st.j0, st.i0 + st.w - 1, st.j0 + st.h - 1];
    S.dirty = d ? [Math.min(d[0], r[0]), Math.min(d[1], r[1]), Math.max(d[2], r[2]), Math.max(d[3], r[3])] : r;
  }

  function compose(S) {
    const d = S.dirty;
    if (!d) return;
    S.dirty = null;
    const A = S.attr.array, nx = S.G.nx;
    for (let j = d[1]; j <= d[3]; j++) A.fill(0, (j * nx + d[0]) * 4, (j * nx + d[2] + 1) * 4);
    for (const e of S.sites.values()) {
      const st = e.st, k = e.k;
      if (!st || k <= 0) continue;
      const i0 = Math.max(d[0], st.i0), i1 = Math.min(d[2], st.i0 + st.w - 1), j0 = Math.max(d[1], st.j0), j1 = Math.min(d[3], st.j0 + st.h - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const o = (j * nx + i) * 4, q = ((j - st.j0) * st.w + i - st.i0) * 4;
        // Ground between two buildings is worked from both sides.
        const c = st.A[q] * k;
        A[o] = Math.min(1, Math.max(A[o], c) + 0.25 * Math.min(A[o], c));
        for (let c2 = 1; c2 < 3; c2++) A[o + c2] = Math.max(A[o + c2], st.A[q + c2] * k);
      }
    }
    if (S.attr.addUpdateRange) {
      // Keep rows still waiting to be sent.
      let a = d[1] * nx * 4, b = (d[3] + 1) * nx * 4;
      for (const r of S.attr.updateRanges) (a = Math.min(a, r.start)), (b = Math.max(b, r.start + r.count));
      S.attr.clearUpdateRanges(); S.attr.addUpdateRange(a, b - a);
    }
    S.attr.needsUpdate = true;
    S.version++;
  }

  function read(S, x, z, c) {
    const G = S.G, A = S.attr.array;
    const fx = Math.max(0, Math.min(G.nx - 1.001, x / G.cell)), fz = Math.max(0, Math.min(G.ny - 1.001, z / G.cell));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = (j * G.nx + i) * 4 + c, p = o + G.nx * 4;
    return (A[o] * (1 - u) + A[o + 4] * u) * (1 - v) + (A[p] * (1 - u) + A[p + 4] * u) * v;
  }

  function relay(S, shown, views) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const all = shown.map((b) => siteOf(b, views.get(b.id)));
    const G = S.G;
    const ok = (x, z) => {
      const i = Math.round(x / G.cell), j = Math.round(z / G.cell);
      if (i < 2 || j < 2 || i > G.nx - 3 || j > G.ny - 3) return false;
      const k = (j * G.nx + i) * 4;
      return G.L[k + 1] < 0.1 && G.L[k + 2] < 0.15;
    };
    const seen = new Set();
    all.forEach((s, n) => {
      seen.add(s.id);
      let key = s.ways.length + ':';
      if (s.type !== 'concrete') for (const o of all) if (o !== s && near2(s, o)) key += o.id + ',';
      let e = S.sites.get(s.id);
      if (!e) S.sites.set(s.id, (e = { s, b: shown[n], k: S.first ? grow(shown[n]) : 0, gone: false, key: null, st: null, lanes: [] }));
      e.b = shown[n]; e.gone = false;
      e.want = key; e.s = s;
    });
    S.all = all; S.ok = ok; S.todo = true;
    for (const e of S.sites.values()) if (!seen.has(e.s.id)) e.gone = true;
    lay(S, S.first ? 1e9 : 4);
    if (t0) S.ms = performance.now() - t0;
  }

  /** Lay out sites whose neighbors changed, a few each frame. */
  function lay(S, budget) {
    const t0 = performance.now();
    S.todo = false;
    for (const e of S.sites.values()) {
      if (e.gone || e.key === e.want) continue;
      if (performance.now() - t0 > budget) { S.todo = true; break; }
      touch(S, e.st);
      // When neighbors only fall away, the lanes already worn stay as they were.
      const was = e.key && new Set(e.key.split(':')[1].split(',')), now2 = e.want.split(':')[1].split(',');
      const fewer = was && e.key.split(':')[0] === e.want.split(':')[0] && now2.every((id) => was.has(id));
      e.key = e.want;
      if (!fewer) e.lanes = lanesOf(e.s, S.all, S.ok);
      e.st = stamp(S.G, e.s, e.lanes, S.all);
      touch(S, e.st);
    }
    S.lanes = [];
    for (const e of S.sites.values()) for (const L of e.lanes) { L.e = e; S.lanes.push(L); }
    S.eye = null;
    if (!S.todo) { split(S); S.moved = true; }
  }

  /** The vertices whose triangles a lane may touch. */
  function reach(G, L) {
    if (L.cells) return L.cells;
    const R = 10, set = new Map();
    for (let u = -2; u <= L.len + 2; u += 2) {
      const [px, pz] = laneAt(L, Math.max(0, Math.min(L.len, u)));
      for (let j = Math.max(0, Math.floor((pz - R) / G.cell)); j <= Math.min(G.ny - 1, Math.ceil((pz + R) / G.cell)); j++)
        for (let i = Math.max(0, Math.floor((px - R) / G.cell)); i <= Math.min(G.nx - 1, Math.ceil((px + R) / G.cell)); i++) {
          const d = Math.hypot(i * G.cell - px, j * G.cell - pz), k = j * G.nx + i;
          if (d < R && !(set.get(k) <= d)) set.set(k, d);
        }
    }
    return (L.cells = set);
  }

  /** Tell each vertex which few lanes pass near it, the nearest first. */
  function mark(S) {
    const I = S.ids.array;
    for (const k of S.marked) I.fill(0, k * 4, k * 4 + 4);
    const best = new Map();
    S.slots.forEach((L, s) => {
      if (!L) return;
      for (const [k, d] of reach(S.G, L)) {
        let l = best.get(k);
        if (!l) best.set(k, (l = []));
        l.push([(d < 8 ? 0 : 10) - L.k - (L.gate ? 1 : 0) + L.seed * 0.1, s + 1]);
      }
    });
    S.marked = [];
    for (const [k, l] of best) {
      if (l.length > 1) l.sort((a, b) => a[0] - b[0]);
      for (let c = 0; c < EACH && c < l.length; c++) I[k * 4 + c] = l[c][1];
      S.marked.push(k);
    }
    S.ids.needsUpdate = true;
    S.idsV = (S.idsV || 0) + 1;
  }

  function pickLanes(S, x, z) {
    const list = [];
    for (const L of S.lanes) {
      if (L.e.k <= 0) continue;
      const d = Math.max(0, Math.hypot(L.mx - x, L.mz - z) - L.len / 2);
      if (d < LANE_FAR) list.push([d, L]);
    }
    list.sort((a, b) => a[0] - b[0]);
    const cut = list.length > LANES ? list[LANES][0] : 1e9;
    const n = Math.min(LANES, list.length), A = U.uLaneA.value, B = U.uLaneB.value;
    const want = new Map(list.slice(0, n).map(([d, L]) => [L, d]));
    let moved = false;
    for (let s = 0; s < LANES; s++) if (S.slots[s] && !want.has(S.slots[s])) (S.slots[s] = null), (moved = true);
    const held = new Set(S.slots);
    for (const L of want.keys()) if (!held.has(L)) (S.slots[S.slots.indexOf(null)] = L), (moved = true);
    if (moved) mark(S);
    for (let i = 0; i < LANES; i++) {
      const L = S.slots[i];
      if (!L) { B[i * 4 + 2] = 0; continue; }
      const d = want.get(L);
      A[i * 4] = L.x; A[i * 4 + 1] = L.z; A[i * 4 + 2] = L.dx; A[i * 4 + 3] = L.dz;
      B[i * 4] = L.len; B[i * 4 + 1] = L.bend;
      B[i * 4 + 2] = L.k * L.e.k * clamp01((cut - d) / 12) * (1 - smooth(LANE_FAR - 30, LANE_FAR, d));
      B[i * 4 + 3] = Math.min(0.99, L.seed) + (L.gate ? 1 : 0);
    }
    U.uLaneK.value[0] = n;
  }

  /** Carry the same values onto the banks around foundations, so no seam shows at their toe. */
  function banks(S, terrain) {
    const kids = terrain.group ? terrain.group.children : [];
    let m = S.foot;
    if (!m || m.parent !== terrain.group) m = S.foot = kids.find((o) => o.name === 'footing');
    if (!m || !m.geometry.attributes.position) return;
    const g = m.geometry;
    if (g === S.bank && S.bankV === S.version && S.bankI === S.idsV) return;
    S.bank = g; S.bankV = S.version; S.bankI = S.idsV;
    carry(S, g);
  }
  function carry(S, g) {
    const P = g.attributes.position.array, I = g.attributes.bank && g.attributes.bank.array, n = P.length / 3;
    let a = g.attributes.yard;
    if (!a) g.setAttribute('yard', (a = new S.THREE.BufferAttribute(new Float32Array(n * 4), 4)));
    for (let i = 0; i < n; i++) {
      // Loose fill high on the bank keeps some of its own look.
      const t = I ? I[i * 4 + 3] : 1, k = 0.6 + 0.4 * smooth(0.1, 0.7, t);
      for (let c = 0; c < 3; c++) a.array[i * 4 + c] = read(S, P[i * 3], P[i * 3 + 2], c) * k;
    }
    a.needsUpdate = true;
    let l = g.attributes.lanes;
    if (!l) g.setAttribute('lanes', (l = new S.THREE.BufferAttribute(new Float32Array(n * 4), 4)));
    const G = S.G, Q = S.ids.array;
    for (let i = 0; i < n; i++) {
      const k = (Math.max(0, Math.min(G.ny - 1, Math.round(P[i * 3 + 2] / G.cell))) * G.nx + Math.max(0, Math.min(G.nx - 1, Math.round(P[i * 3] / G.cell)))) * 4;
      for (let c = 0; c < 4; c++) l.array[i * 4 + c] = Q[k + c];
    }
    l.needsUpdate = true;
  }

  D.FPYard = {
    LANES, U, ANCHORS, stones: 0, siteOf, lanesOf, laneAt, stamp, patch, install,
    /** Keep the worked ground in step with the buildings standing on this terrain. */
    sync(THREE, game, terrain, views, dt, eye) {
      const S = live.get(terrain);
      if (S && now !== S) S.eye = null;
      now = S || null;
      if (!S) { U.uLaneK.value[0] = 0; return null; }
      const list = game.buildings;
      const stampNow = list.length + ':' + (list.length ? list[list.length - 1].id : 0);
      if (stampNow !== S.stamp || --S.wait <= 0) {
        S.stamp = stampNow; S.wait = 20;
        let key = '';
        const shown = [];
        for (const b of list) {
          if (!views.get(b.id) || (D.Renderer && !D.Renderer.shouldDrawBuilding(game, b))) continue;
          shown.push(b); key += b.id + (b.dockTileX != null ? 'd,' : ',');
        }
        if (key !== S.key) { S.key = key; relay(S, shown, views); }
      }
      if (S.todo) lay(S, 3);
      S.clock += dt || 0;
      const step = S.clock >= 0.1 || S.first;
      let changed = false;
      for (const [id, e] of S.sites) {
        const want = e.gone ? 0 : grow(e.b);
        if (e.k === want) { if (e.gone) { S.sites.delete(id); S.lanes = S.lanes.filter((L) => L.e !== e); } continue; }
        if (!step) continue;
        const r = S.clock / (e.gone ? FADE : 1.2);
        e.k = want > e.k ? Math.min(want, e.k + r) : Math.max(want, e.k - r);
        touch(S, e.st); changed = true;
        if (e.k === want) S.moved = true;
        if (e.gone && e.k <= 0) { S.sites.delete(id); S.lanes = S.lanes.filter((L) => L.e !== e); }
      }
      if (step) S.clock = 0;
      compose(S);
      if (S.moved && (S.first || !changed)) {
        S.moved = false;
        D.FPYard.stones++;
      }
      S.first = false;
      if (eye && (changed || !S.eye || Math.hypot(eye.x - S.eye[0], eye.z - S.eye[1]) > 2)) { S.eye = [eye.x, eye.z]; pickLanes(S, eye.x, eye.z); }
      banks(S, terrain);
      return S;
    },
    /** Start over on ground taken up again. */
    renew(terrain) {
      const S = live.get(terrain);
      if (!S) return;
      S.sites.clear(); S.lanes = []; S.todo = false; S.moved = false; S.key = null; S.stamp = ''; S.wait = 0; S.first = true; S.dirty = null; S.eye = null; S.clock = 0; S.bank = null;
      S.attr.array.fill(0);
      if (S.attr.clearUpdateRanges) S.attr.clearUpdateRanges();
      S.attr.needsUpdate = true; S.version++;
      split(S); S.slots.fill(null); mark(S);
      U.uLaneK.value[0] = 0; D.FPYard.stones++;
      if (now === S) now = null;
    },
    /** How worked the ground is at a point, 0 to 1. */
    at(x, z) { return now && U.uLaneK.value[1] > 0 ? read(now, x, z, 0) : 0; },
    /** Whether a loose stone of radius r has been cleared from worked ground. */
    cleared(x, z, r, terrain) {
      const S = terrain ? live.get(terrain) : now;
      if (!S || U.uLaneK.value[1] <= 0) return false;
      const c = read(S, x, z, 0);
      if (c < 0.2) return false;
      const t = read(S, x, z, 1);
      // Traffic clears its lanes; elsewhere most small stones stay and some larger ones go.
      const p = smooth(0.4, 0.7, t) * 0.97 + smooth(0.4, 0.9, c) * (r > 0.25 ? 0.6 : 0.2);
      return hash(Math.floor(x * 7), Math.floor(z * 7), 3) < p;
    },
    /** What lies underfoot on worked ground. */
    under(kind, x, z) { return (kind === 'bedrock' || kind === 'sand') && D.FPYard.at(x, z) > 0.7 ? 'soil' : kind; },
    /** Give a bank settling away the look it had. */
    carry(terrain, geo) { const S = live.get(terrain); if (S) carry(S, geo); },
    /** Switch the worked ground off and on, for comparison. */
    toggle(on) { U.uLaneK.value[1] = on ? 1 : 0; D.FPYard.stones++; if (now) split(now); },
    /** The material for ground drawn around buildings. */
    material(terrain) { const S = live.get(terrain); return S ? S.mat : terrain.mesh.material; },
    get state() { return now; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
