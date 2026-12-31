/* global Dune2 */
/**
 * The gathering gear of harvesters, seen from the ornithopter.
 *
 * The gear of js/fp/gather.js is merged into copies of the light and the detailed hull
 * that js/fp/cmdunits.js draws in flight. Each harvester carries its own pose in one
 * instanced vector, so the drum, the elevator and the heap move inside the hull's own
 * draw and take its paint, damage, form shading and smoke shadows. Seen from above the
 * heap spreads out from the spouts over a dark floor, so empty, half and full loads read
 * apart. The streams of spice are drawn among the smoke cards of js/fp/effects.js.
 *
 * The plain hulls are left as they were and are drawn in the command view and the inset.
 * The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;
  const LINING = -4; // surf.w of the inside of a hold
  const SPREAD = 0.24; // share of the floor over which the heap slopes down
  const FAR = 150; // apparent meters within which streams are drawn
  const CODE = -13; // iD.x of a stream card, ahead of the flight smoke codes
  const T = { wide: 1.45, draw: 1.8, grain: 1.3, calm: 1, rise: 0.18, lane: 1.3, tone: 0.82 };

  let THREE = null, C = null;
  let seed = 211;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  /** [reach over the floor, height] of the heap for a fill of 0..1. */
  function loadPose(f, out) {
    f = clamp01(f);
    out[0] = 0.1 * smooth(0, 0.06, f) + 0.86 * f + (SPREAD + 0.04) * smooth(0.6, 1, f);
    out[1] = mix(0.55, 1, smooth(0.05, 1, f));
    return out;
  }
  /** How far up the heap stands at `rank` on the floor. */
  const cover = (reach, rank) => smooth(0, SPREAD, reach - rank);
  /** Height of the heap at one point of the floor. */
  const heapAt = (floor, full, reach, level, rank) => floor + (full - floor) * level * cover(reach, rank);

  // ---------- shaders ----------
  const G = () => D.FPGather;
  let PARS = '', BODY = '';
  function gearCode() {
    if (PARS) return;
    const run = G().RUN_PARS.replace('uniform vec4 runGear; ', '');
    const body = G().RUN_BODY.replace(/if \(run\.w > 5\.5\) \{[\s\S]*?\} else if/, 'if');
    PARS = `
      attribute vec4 run; attribute vec4 look; uniform highp sampler2D runPath; uniform float agFloor;
      vec4 agLook() { return vec4(look.xyz, look.w - 2.0 * floor(look.w * 0.5)); } // js/fp/airpaint.js
      vec2 runTurn(vec2 p, vec2 c) { return vec2(p.x * c.x - p.y * c.y, p.x * c.y + p.y * c.x); }
      #define runGear agLook()
      ${run}`;
    BODY = `
      vec2 runTo = position.zy; vec2 runC = vec2(1.0, 0.0);
      float agK = 1.0;
      if (run.w > 5.5) {
        float agT = clamp((look.z - run.x) / ${SPREAD.toFixed(2)}, 0.0, 1.0);
        agK = agT * agT * (3.0 - 2.0 * agT);
        float agH = position.y - surf.y - agFloor;
        runTo = vec2(position.z, agFloor + agH * agLook().w * agK + surf.y * agK - 0.14 * (1.0 - smoothstep(0.0, 0.12, agK)));
        vec2 agG = vec2(0.0);
        ${'#ifndef AG_DEPTH'}
        agG = -objectNormal.xz / max(objectNormal.y, 0.25);
        agG = agLook().w * (agK * agG - agH * (6.0 * agT * (1.0 - agT) / ${SPREAD.toFixed(2)}) * run.yz);
        objectNormal = surf.y != 0.0 ? normalize(objectNormal) : normalize(vec3(-agG.x, 1.0, -agG.y));
        ${'#endif'}
      } else if (run.w > 2.5) {
        ${body}
      }
      ${'#ifndef AG_DEPTH'}
      objectNormal.zy = runTurn(objectNormal.zy, runC);
      ${'#endif'}
    `;
  }
  const MOVE = `
      if (run.w > 5.5) transformed.y = runTo.y;
      else if (run.w > 2.5) transformed.zy = runTo + runTurn(position.zy - run.xy, runC);
    `;
  const FINISH = `} else if (kind > 4.5 && kind < 5.5 && vS.w > 1.5) {
            // Loose mineral: clods and crumbs, calming with distance.
            vec2 agS = vP.xz + vP.y * vec2(0.6, -0.4);
            float agCalm = smoothstep(0.02, 0.09, agPx);
            vec3 agA = texture2D(tDet, agS * 0.55).rgb - 0.5;
            vec3 agB = texture2D(tDet, agS.yx * 1.9 + 0.37).rgb - 0.5;
            float agC = texture2D(tDet, agS * 0.9 + 0.61).r - 0.5;
            float agCrust = smoothstep(-0.1, 0.25, agC + agA.r * 1.5 + det2.r * 0.6);
            col = mix(col * vec3(1.14, 1.14, 1.12), col * vec3(0.8, 0.68, 0.62), agCrust * 0.75);
            col *= max(0.45, 1.0 + agA.r * 1.6 + (agB.r * 1.5 + det.r * 0.8) * (1.0 - agCalm * 0.8));
            kR = 1.0; kM = 0.0; kN = 0.0; dusty = 0.0; agMatte = 1.0;
            agBump = (agA.gb * 2.2 + agB.gb * 1.6 * (1.0 - agCalm)) ;
          `;
  const ANCHOR = 'vS = surf; vOcc = occ; vP = position; vN = objectNormal;';
  const CLOTH = '} else if (kind < 5.5) {';

  function splice(sh, U) {
    gearCode();
    if (!sh.vertexShader.includes(ANCHOR) || !sh.fragmentShader.includes(CLOTH)) return false;
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + BODY)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + MOVE)
      .replace(ANCHOR, ANCHOR + `
        vS.z += transformed.y - position.y;
        if (run.w > 3.5 && run.w < 5.5) { vN.zy = runTurn(vN.zy, runC); vOcc = mix(vOcc, 0.95, 0.85); }
        if (run.w > 5.5) vOcc = mix(0.75, 1.0, agK);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nfloat agMatte = 0.0; vec2 agBump = vec2(0.0);')
      .replace('float kind = floor(vS.x + 0.5);', 'float kind = floor(vS.x + 0.5); float agPx = length(fwidth(vP));')
      .replace('if (sideBand.w > 0.0) {', 'if (sideBand.w > 0.0 && vS.w > -3.5) {')
      .replace(CLOTH, () => FINISH + CLOTH)
      .replace('mapN.xy *= kN;', 'mapN.xy = mapN.xy * kN + agBump;')
      .replace('reflectedLight.indirectSpecular *= kO;', 'reflectedLight.indirectSpecular *= kO * (1.0 - 0.8 * agMatte); reflectedLight.directSpecular *= 1.0 - 0.8 * agMatte;');
    return true;
  }

  function material(live, B) {
    const m = live.clone();
    const F = { lo: { value: new Float32Array([0, 0, 0, 0]) }, hi: { value: new Float32Array([1, 1, 1, 0]) } };
    m.userData = Object.assign({}, live.userData, { airGather: true });
    if (live.userData.airForm) m.userData.airForm = F;
    m.onBeforeCompile = (sh, r) => {
      live.onBeforeCompile(sh, r);
      if (D.AirPaint) D.AirPaint.geared(sh);
      if (sh.uniforms.afLo) { sh.uniforms.afLo = F.lo; sh.uniforms.afHi = F.hi; }
      if (!splice(sh, B.U)) api.broken = true;
    };
    m.customProgramCacheKey = () => live.customProgramCacheKey() + '-airgather';
    return m;
  }

  function depthMaterial(B) {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    m.onBeforeCompile = (sh) => {
      gearCode();
      Object.assign(sh.uniforms, B.U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n#define AG_DEPTH\nattribute vec4 surf;\n' + PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BODY + MOVE);
    };
    m.customProgramCacheKey = () => 'airgather-depth';
    return m;
  }

  // ---------- building the gear ----------
  /** Broad paddles in a helix, so that the turn of the light drum reads. */
  function lightDrum(k, N, M, z, y, R, W) {
    const core = R * 0.58, rows = 5, cols = k.low ? 5 : 7, pitch = (W * 2) / cols;
    G().kit.spin(k, z, y, 1, () => {
      k.axle(N.link, core, W * 2, 0, y, z, 16);
      if (!k.low) for (let i = 0; i <= 2; i++) k.axle(N.pin, core + 0.035, 0.05, -W + 0.03 + (i * (W * 2 - 0.06)) / 2, y, z, 12);
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
        const x = -W + (j + 0.5) * pitch, a = ((i + Math.abs(x) * 0.8) / rows) * TAU;
        const cz = Math.cos(a), cy = Math.sin(a), rx = Math.atan2(-cy, cz), len = R - core, mid = core + len * 0.45;
        k.tint = i % 2 ? 0.85 : 1.45;
        k.box(i === 0 ? N.grouser : i % 2 ? N.link : M.worn, pitch * 0.85, 0.12, len, x, y + cy * mid, z + cz * mid, rx, 0, 0, 0);
        if (k.low) continue;
        k.bit(N.grouser, 0.16, 0.1, len * 0.4, x + (j % 2 ? 0.15 : -0.15) * pitch, y + cy * (R - len * 0.15), z + cz * (R - len * 0.15), rx);
        if (hash(i * 31 + j) < 0.3) { k.tint = 0.8; k.bit(M.spice, pitch * 0.6, 0.05, len * 0.5, x, y + cy * mid - cz * 0.08, z + cz * mid + cy * 0.08, rx); }
      }
    });
  }

  function lightElevator(k, N, M, loop) {
    const W = 0.62, n = Math.round(loop.total / 0.42);
    k.list.shift();
    for (let i = 0; i < n; i++) {
      const s = (i / n) * loop.total, [z, y, dz, dy] = loop.sample(s), rx = Math.atan2(-dy, dz);
      k.run = [z, y, s, 1];
      k.box(N.link, W * 2, 0.05, 0.38, 0, y, z, rx, 0, 0, 0);
      k.tint = 0.9 + 0.3 * hash(i);
      k.box(M.worn, W * 2 - 0.06, 0.22, 0.08, 0, y - dz * 0.11 + dy * 0.05, z + dy * 0.11 + dz * 0.05, rx, 0, 0, 0);
      k.tint = 0.8;
      k.box(M.spice, W * 2 - 0.16, 0.1, 0.12, 0, y - dz * 0.08 - dy * 0.06, z + dy * 0.08 - dz * 0.06, rx, 0, 0, 0);
      k.tint = null;
    }
    k.run = null;
  }

  function lightWheels(k, N) {
    const list = k.list.slice();
    for (const e of list) {
      if (!e.run || e.run[3] !== 2 || e.mat !== N.trim) continue;
      e.g.computeBoundingBox();
      const b = e.g.boundingBox, r = (b.max.y - b.min.y) / 2, x = (b.min.x + b.max.x) / 2, w = b.max.x - b.min.x + 0.03;
      k.run = e.run;
      k.box(N.trackIn, w, 0.09, r * 1.7, x, e.run[1], e.run[0], 0, 0, 0, 0);
      k.box(N.steel, w, 0.09, r * 0.8, x, e.run[1], e.run[0], 1.2, 0, 0, 0);
      k.run = null;
    }
  }

  /** Bare the top of the drum a little, so that it is seen turning from above. */
  function openCowl(k, N, z, y, R, W) {
    for (const e of k.list) {
      if (e.run || !(e.mat === N.plate || e.mat === N.trackIn || e.mat === N.strap || e.mat === N.gun)) continue;
      const P = e.g.attributes.position.array, Nn = e.g.attributes.normal.array;
      let cowl = true;
      for (let i = 0; i < P.length && cowl; i += 3) {
        const r = Math.hypot(P[i + 2] - z, P[i + 1] - y);
        cowl = r > R + 0.05 && r < R + 0.2 && Math.abs(P[i]) < W + 0.07;
      }
      if (!cowl) continue;
      for (let i = 0; i < P.length; i += 3) {
        const dz = P[i + 2] - z, dy = P[i + 1] - y, r = Math.hypot(dz, dy), a = Math.atan2(dy, dz);
        const b = a > 0.3 ? 0.3 + (a - 0.3) * 0.5 : a, c = Math.cos(b - a), s = Math.sin(b - a);
        P[i + 2] = z + Math.cos(b) * r; P[i + 1] = y + Math.sin(b) * r;
        const nz = Nn[i + 2], ny = Nn[i + 1];
        Nn[i + 2] = nz * c - ny * s; Nn[i + 1] = nz * s + ny * c;
      }
    }
  }

  function make(id, low) {
    const A = D.FPArmor, N = A && D.FPWW1.livery(id), M = G().kit.finishes(N);
    M.lining = A.paint('paint', '#2f2a26', { camo: LINING, wear: 0.1 });
    const rib = A.paint('paint', '#6a6258', { camo: LINING, wear: 0.15 });
    const holds = [], heaps = [];
    const watch = {
      drum(k, N2, M2, z, y, R, W) {
        lightDrum(k, N2, M2, z, y, R, W);
        return true;
      },
      hold(k, N2, M2, b) {
        holds.push(b);
        const n = Math.max(3, Math.round((b.z1 - b.z0) / 0.5));
        for (let i = 0; i < n; i++) k.box(rib, b.x1 - b.x0 - 0.12, 0.05, 0.12, (b.x0 + b.x1) / 2, b.y0 + 0.04, mix(b.z0, b.z1, (i + 0.5) / n), 0, 0, 0, 0);
      },
      heap(k, M2, b, level, peaks, s) { heaps.push({ b, level, peaks, s, from: k.list.length }); },
      heaped(k, H, ni, nj) { Object.assign(heaps[heaps.length - 1], { H, ni, nj, at: k.list.length }); },
    };
    const kit = (l) => { const k = A.kit(N.ground, 0, l); k.watch = watch; return k; };
    // The heap is the same on both hulls.
    const P = { N, M, k: kit(low), H: kit(low), L: kit(false), spouts: [] };
    // Rivets and chamfers are smaller than a pixel from the air.
    for (const k of [P.k, P.H]) {
      const box = k.box;
      k.rivets = () => {};
      k.box = function (mat, w, h, d, x, y, z, rx, ry, rz) { return box.call(this, mat, w, h, d, x, y, z, rx, ry, rz, 0); };
    }
    G().PLANS[id].make(P);
    const [Z, Y, R, W] = P.mouth;
    if (low) {
      if (P.loop) lightElevator(P.H, N, M, P.loop);
      lightWheels(P.H, N);
    }
    if (P.loop) {
      for (const e of P.H.list) if (e.run && e.run[3] === 2 && e.run[0] === Z) e.run = [Z, Y, 0.45, 2];
    } else openCowl(P.H, N, Z, Y, R, W);
    return { P, holds, heaps };
  }

  /** Where spice falls: the second riser of the Mark IX feeds the rear of its hold. */
  const feedsOf = (id, P) => (id === 'uk' ? P.spouts.concat([[-0.57, 3.2, 2.45, 0.5]]) : P.spouts);

  function rankHeap(g, heaps, feeds, id) {
    const P = g.attributes.position.array, S = g.attributes.surf.array, Nn = g.attributes.normal.array;
    const R = new Float32Array((P.length / 3) * 4);
    const score = (x, z) => {
      let best = 1e9;
      for (let i = 0; i < feeds.length; i++) {
        const f = feeds[i], d = Math.hypot(x - f[0] - f[3] * 0.5, (z - f[2]) * 0.85) + (id === 'ger' ? i * 0.5 : id === 'uk' ? i * 0.6 : i * 1.1);
        best = Math.min(best, d);
      }
      return best + (id === 'usa' ? Math.abs(z - 0.85) * 0.5 + (z > 0.85 ? -0.5 * (z - 0.85) : 0) : 0) + 0.12 * Math.sin(x * 3.1 + z * 2.3) + 0.08 * Math.sin(z * 4.7 - x * 1.9);
    };
    const all = [];
    for (const h of heaps) {
      const b = h.b;
      for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) all.push(score(mix(b.x0, b.x1, (j + 0.5) / 24), mix(b.z0, b.z1, (i + 0.5) / 24)));
    }
    all.sort((a, b) => a - b);
    const rank = (x, z) => {
      const s = score(x, z);
      let lo = 0, hi = all.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (all[m] < s) lo = m + 1; else hi = m; }
      return lo / all.length;
    };
    let v = 0;
    for (const h of heaps) {
      const b = h.b, e = 0.04, sheet = h.ni * h.nj * 6;
      const full = (x, z) => {
        const edge = Math.min(x - b.x0 - e, b.x1 - e - x, z - b.z0 - e, b.z1 - e - z);
        return h.level + h.H(x, z)[0] + T.rise * smooth(0, 0.5, edge);
      };
      h.full = full; h.rank = rank;
      const put = (i, x, z, clod) => {
        const d = 0.15;
        R[i * 4] = rank(x, z);
        R[i * 4 + 1] = (rank(x + d, z) - rank(x - d, z)) / (2 * d);
        R[i * 4 + 2] = (rank(x, z + d) - rank(x, z - d)) / (2 * d);
        R[i * 4 + 3] = 6;
        P[i * 3 + 1] = full(x, z) + clod;
        S[i * 4 + 1] = clod;
        S[i * 4 + 2] = P[i * 3 + 1];
      };
      for (let i = v; i < v + sheet; i++) {
        const x = P[i * 3], z = P[i * 3 + 2], d = 0.05;
        put(i, x, z, 0);
        const gx = (full(x + d, z) - full(x - d, z)) / (2 * d), gz = (full(x, z + d) - full(x, z - d)) / (2 * d), l = Math.hypot(gx, 1, gz);
        Nn[i * 3] = -gx / l; Nn[i * 3 + 1] = 1 / l; Nn[i * 3 + 2] = -gz / l;
      }
      for (let i = v + sheet; i < h.end; i += 60) {
        let x = 0, z = 0;
        for (let j = 0; j < 60; j++) { x += P[(i + j) * 3]; z += P[(i + j) * 3 + 2]; }
        x /= 60; z /= 60;
        const base = h.level + h.H(x, z)[0];
        for (let j = 0; j < 60; j++) {
          const o = (i + j) * 3, dy = P[o + 1] - base;
          // Clods a little larger, so that they hold still at a distance.
          P[o] = x + (P[o] - x) * 1.4; P[o + 2] = z + (P[o + 2] - z) * 1.4;
          put(i + j, x, z, dy * 1.4 || 0.001);
        }
      }
      v = h.end;
    }
    g.setAttribute('run', new THREE.BufferAttribute(R, 4));
    g.attributes.occ.array.fill(1);
  }

  /** A copy of the hull with the gear merged in. `count` vertices of the hull are read. */
  function join(geo, count, adds, drop, live) {
    const A = geo.attributes, P = A.position.array, S = A.surf.array;
    const keep = []; let kept = 0;
    for (let t = 0; t < count; t += 3) {
      const q = t * 3;
      if (A.aGun && A.aGun.array[t * 4 + 3] > 0) { keep.push(t); kept += 3; continue; }
      if (drop(Math.round(S[t * 4]), (P[q] + P[q + 3] + P[q + 6]) / 3, (P[q + 1] + P[q + 4] + P[q + 7]) / 3, (P[q + 2] + P[q + 5] + P[q + 8]) / 3)) continue;
      keep.push(t); kept += 3;
    }
    let m = kept;
    for (const a of adds) m += a.attributes.position.count;
    const g = new THREE.BufferGeometry();
    const names = Object.keys(A).filter((k) => k !== 'run' && k !== 'rim' && !A[k].isInstancedBufferAttribute);
    if (live) names.push('run');
    for (const name of names) {
      const k = name === 'run' ? 4 : A[name].itemSize, out = new Float32Array(m * k);
      let o = 0;
      if (name !== 'run') {
        const src = A[name].array;
        for (let i = 0; i < keep.length; i++) out.set(src.subarray(keep[i] * k, (keep[i] + 3) * k), i * 3 * k);
      }
      o = kept * k;
      for (const a of adds) {
        const n = a.attributes.position.count;
        if (a.attributes[name]) out.set(a.attributes[name].array, o);
        o += n * k;
      }
      g.setAttribute(name, new THREE.BufferAttribute(out, k));
    }
    if (!live) {
      const s = g.attributes.surf.array, c = g.attributes.color.array;
      for (let i = kept; i < m; i++) {
        if (Math.round(s[i * 4]) === 5 && s[i * 4 + 3] > 1.5) { c[i * 3] *= 0.2; c[i * 3 + 1] *= 0.2; c[i * 3 + 2] *= 0.2; s[i * 4 + 3] = 0; }
        if (s[i * 4 + 3] < -3.5) s[i * 4 + 3] = 0;
      }
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    g.boundingSphere.radius += 1;
    g.userData.kept = kept;
    return g;
  }

  const plans = new Map();
  function* gearOf(id, low, hull, count) {
    const A = D.FPArmor, { P, holds, heaps } = make(id, low);
    heaps.forEach((h, i) => {
      const to = i + 1 < heaps.length ? heaps[i + 1].from : P.L.list.length;
      let gone = 0;
      for (let j = to - 1; j > h.at; j -= 2) { P.L.list.splice(j, 1); gone++; }
      for (let q = i + 1; q < heaps.length; q++) { heaps[q].from -= gone; heaps[q].at -= gone; }
    });
    heaps.forEach((h, i) => {
      const to = i + 1 < heaps.length ? heaps[i + 1].from : P.L.list.length;
      h.n = 0;
      for (let j = h.from; j < to; j++) h.n += P.L.list[j].g.attributes.position.count;
      h.end = (i ? heaps[i - 1].end : 0) + h.n;
    });
    yield;
    const fixed = yield* P.k.building('fixed'), head = yield* P.H.building('gatherHead'), load = yield* P.L.building('gatherLoad');
    for (const o of [fixed, head, load]) o.geometry.deleteAttribute('rim');
    const feeds = feedsOf(id, P);
    rankHeap(load.geometry, heaps, feeds, id);
    const shell = join(hull, count, [], G().PLANS[id].drop, false);
    const root = new THREE.Group(), sm = new THREE.Mesh(shell, P.N.ground);
    root.add(sm, fixed, head);
    yield* A.baking(root);
    for (const g of [fixed.geometry, head.geometry]) { const o = g.attributes.occ.array; for (let i = 0; i < o.length; i++) o[i] = Math.max(0.45, o[i]); }
    G().kit.coded(head.geometry, false);
    shell.dispose();
    return { P, holds, heaps, feeds, fixed: fixed.geometry, head: head.geometry, load: load.geometry };
  }

  function pathOf(loop) {
    const a = new Float32Array(256 * 4);
    for (let i = 0; i < 256; i++) a.set(loop.sample((i / 256) * loop.total), i * 4);
    const t = new THREE.DataTexture(a, 256, 1, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  }

  function planOf(id, B) {
    let Q = plans.get(id);
    if (Q) return Q;
    const P = B.P, loop = P.loop || D.FPArmor.loop([[0, 0], [1, 0], [1, 1], [0, 1]]), floor = B.holds[0].y0 + 0.03;
    Q = {
      id, hinge: P.hinge, lift: P.lift, mouth: P.mouth, rate: P.rate, floor, heaps: B.heaps, feeds: B.feeds,
      U: { runPath: { value: pathOf(loop) }, runHinge: { value: new THREE.Vector4(P.hinge[0], P.hinge[1], loop.total, 0) }, agFloor: { value: floor } },
      stream: { mouth: P.mouth, Ld: { base: P.load.base, drop: P.load.drop }, spouts: B.feeds, vent: P.vent || null, base: P.load.base, drop: P.load.drop },
    };
    Q.depth = depthMaterial(Q);
    plans.set(id, Q);
    return Q;
  }

  // ---------- twins of the hull ----------
  const twins = new WeakMap(), jobs = new WeakMap(), built = [];
  const pose = [0, 0, 0, 0.62];
  const stats = { drawn: 0, cards: 0, ms: 0, built: 0, onSpot: 0, ahead: 0, worst: 0 };

  function livePart(path, geo, mat, Q, survey, lite) {
    const kit = D.CmdUnits.kit;
    const B = kit.batch(geo, mat, true, true, true);
    const dress = () => {
      const m = B.mesh;
      if (m.customDepthMaterial === Q.depth) return;
      m.customDepthMaterial = Q.depth;
      if (lite) kit.liteShadow(B);
      else m.onAfterShadow = () => { Q.shaded = true; };
    };
    dress();
    B.mesh.visible = false;
    const add = B.add;
    B.add = (m4, col, dim) => {
      const w = pose[3], k = D.AirPaint ? D.AirPaint.pack(B) : 0;
      if (k) pose[3] = w + k;
      add(m4, col, dim, pose); pose[3] = w; dress();
    };
    const gear = (b, cap) => {
      const m = b.m, L = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      m.geometry.setAttribute('look', L);
      m.customDepthMaterial = Q.depth;
      const a = b.add, e = b.end;
      b.add = (m4, col) => { const i = b.n; a(m4, col); if (b.n > i) { L.array.set(pose, i * 4); if (D.AirPaint) L.array[i * 4 + 3] += D.AirPaint.pack(b); } };
      b.end = () => {
        if (b.n) { L.clearUpdateRanges(); L.addUpdateRange(0, b.n * 4); L.needsUpdate = true; }
        e();
      };
    };
    gear.survey = survey;
    return { path, geo, batch: B, gear };
  }

  const deadPart = (path, geo, mat) => ({ path, geo, batch: { n: 0, mesh: { material: mat }, add() {}, end() {} } });

  function spots(K, geo, key) {
    const kept = geo.userData.kept;
    const grade = (at, i) => (i < kept ? D.FPNumbers.armorGrade(at, i) : 0);
    return {
      key,
      src: () => ({
        at: K.parts[1] && K.tree.children[K.parts[1].path[0]].position.toArray(),
        parts: K.parts.map((p, i) => ({ geo: i ? p.geo : geo, host: i ? 1 : 0, m: i ? new THREE.Matrix4().makeTranslation(K.tree.children[p.path[0]].position) : null, grade: i ? D.FPNumbers.armorGrade : grade })),
      }),
    };
  }

  const fits = (K) => !!(K && K.type === 'harvester' && K.parts && K.parts[0] && G() && G().kit && G().PLANS[K.info.nation] &&
    K.parts[0].geo && !K.parts[0].geo.index && K.parts[0].geo.attributes.surf && D.FPWW1 && D.FPWW1.livery && D.CmdUnits && D.CmdUnits.kit);

  const halves = new Set();
  function* twinOf(K, hold = {}) {
    const id = K.info.nation, hull = K.parts[0].geo, drop = G().PLANS[id].drop;
    const B = yield* gearOf(id, true, hull, hull.attributes.position.count);
    const Q = planOf(id, B);
    const dead = join(hull, hull.attributes.position.count, [B.fixed, B.head], drop, false);
    const geo = join(hull, hull.attributes.position.count, [B.fixed, B.head, B.load], drop, true);
    yield;
    const mat = material(K.parts[0].batch.mesh.material, Q);
    const live = Object.assign({}, K, { airGather: true, airForm: true, near: undefined, making: null, broken: null, airLod: null, airShade: undefined });
    const burnt = Object.assign({}, live);
    live.parts = [livePart(K.parts[0].path, geo, mat, Q, dead, false)].concat(K.parts.slice(1));
    hold.mesh = live.parts[0].batch.mesh;
    burnt.parts = [deadPart(K.parts[0].path, dead, mat)].concat(K.parts.slice(1));
    const form = { type: 'harvester-gather', info: K.info, owner: K.owner, tree: K.tree, parts: burnt.parts };
    if (D.AirForm) {
      while (!D.AirForm.prepare(form, 1)) yield;
      form.parts = burnt.parts.slice(0, 1); // the plain hull bakes its own gun
      D.AirForm.bake(form, THREE);
    }
    const S = spots(K, geo, 'far:' + id + ':harvester-gather');
    live.marks = burnt.marks = () => D.FPNumbers.tank(S.key, K.info, S.src);
    live.marksAhead = burnt.marksAhead = (ms) => !D.FPNumbers.prepare || D.FPNumbers.prepare(S.key, K.info, S.src, ms);
    const W = { K, id, Q, B, mat, live, burnt, geo, dead, nearJob: null, probe: 2, warmed: false };
    live.airNear = () => nearNow(W);
    burnt.airNear = () => { nearNow(W); return burnt.near; };
    return W;
  }

  function* nearOf(W) {
    const kit = D.CmdUnits.kit, K = W.K, drop = G().PLANS[W.id].drop;
    const N = kit.nearKind(K);
    if (!N) { W.live.near = W.burnt.near = null; return; }
    const hull = N.parts[0].geo, count = hull.userData.split ? hull.userData.split[0] : hull.attributes.position.count;
    const B = yield* gearOf(W.id, false, hull, count);
    const dead = join(hull, count, [B.fixed, B.head], drop, false);
    yield;
    const geo = join(hull, count, [B.fixed, B.head, B.load], drop, true);
    const kept = geo.userData.kept;
    yield;
    const both = kit.withLite(geo, W.geo), bothDead = kit.withLite(dead, W.dead);
    geo.userData.kept = kept;
    const S = spots(K, geo, 'near:' + W.id + ':harvester-gather');
    while (D.FPNumbers.prepare && !D.FPNumbers.prepare(S.key, K.info, S.src, 1)) yield;
    const marks = D.FPNumbers.tank(S.key, K.info, S.src);
    const live = { parts: [livePart(N.parts[0].path, both, W.mat, W.Q, W.dead, true)].concat(N.parts.slice(1)), marks };
    const burnt = { parts: [deadPart(N.parts[0].path, bothDead, W.mat)].concat(N.parts.slice(1)), marks };
    W.live.near = live; W.burnt.near = burnt;
  }

  function advance(it, ms) {
    const t0 = performance.now();
    return own(() => {
      let r;
      do r = it.next(); while (!r.done && performance.now() - t0 < ms);
      const spent = performance.now() - t0;
      if (ms !== Infinity) stats.worst = Math.max(stats.worst, spent);
      return r;
    });
  }

  function fail(e) {
    if (!api.broken) console.warn('air gathering gear skipped', e);
    api.broken = true;
  }

  function ahead(K, ms) {
    if (twins.has(K)) return true;
    if (!fits(K)) return true;
    let job = jobs.get(K);
    if (!job) {
      // This can run before the tank view has been prepared.
      if (G().init) G().init(THREE);
      const hold = {};
      jobs.set(K, (job = twinOf(K, hold)));
      job.hold = hold;
      halves.add(K);
    }
    let r;
    try { r = advance(job, ms); } catch (e) { unmake(K); throw e; }
    if (!r.done) return false;
    jobs.delete(K); halves.delete(K);
    twins.set(K, r.value);
    built.push(r.value);
    stats.built++;
    if (ms === Infinity) stats.onSpot++; else stats.ahead++;
    return true;
  }
  function unmake(K) {
    const job = jobs.get(K);
    if (job && job.hold.mesh) job.hold.mesh.removeFromParent();
    jobs.delete(K); halves.delete(K);
  }
  /** Let go of what was left half built. */
  function dropAhead() {
    for (const K of [...halves]) unmake(K);
    for (const W of built) {
      W.nearJob = null;
      if (W.K.making && W.K.near === undefined && W.nearAhead) W.K.making = null;
      W.nearAhead = false;
    }
  }
  function nearAhead(W, ms) {
    if (W.live.near !== undefined) return true;
    if (ms !== Infinity && W.K.near === undefined) W.nearAhead = true;
    if (ms !== Infinity && !D.CmdUnits.nearAhead(W.K, ms)) return false;
    if (!W.nearJob) W.nearJob = nearOf(W);
    try { if (!advance(W.nearJob, ms).done) return false; } catch (e) { W.nearJob = null; throw e; }
    W.nearJob = null;
    return true;
  }
  function nearNow(W) {
    try { nearAhead(W, Infinity); } catch (e) { fail(e); W.live.near = W.burnt.near = null; }
    return W.live.near;
  }

  /** The twin of K if it is ready. */
  function ready(K, dead) {
    if (api.off || api.broken) return null;
    const W = twins.get(K);
    return W ? (dead ? W.burnt : W.live) : null;
  }

  function samples(W) {
    const m = W.live.parts[0].batch.mesh;
    return [[m.geometry, m.material, m]];
  }

  /** Chores for js/fp/airahead.js. Without `cam` they are for before takeoff. */
  function chores(units, cam, out, then) {
    if (api.off || api.broken || !D.CmdUnits || !D.CmdUnits.kit) return;
    THREE = THREE || D.CmdUnits.kit.three();
    const seen = new Set();
    for (const v of units.values()) {
      const K = v.obj && v.obj.crowd && v.obj.crowd.K;
      if (!K || seen.has(K) || !fits(K)) continue;
      seen.add(K);
      const W = twins.get(K);
      const far = (ms) => {
        try {
          if (!ahead(K, ms)) return false;
          const X = twins.get(K);
          if (!X.live.marksAhead(ms)) return false;
          X.marked = true;
          warm(X);
          return true;
        } catch (e) { fail(e); return true; }
      };
      if (!cam) { if (!W) out.push(then ? then(() => (twins.has(K) ? samples(twins.get(K)) : []), far) : far); continue; }
      const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
      if (!W || !W.marked) {
        const link = () => { const X = twins.get(K); return X ? samples(X) : []; };
        out.push({ rank: 20 + d * 0.2, fn: then ? then(link, far) : far });
        if (d <= 150) out.push({ rank: 90 + d, fn: (ms) => {
          const X = twins.get(K);
          try { return !X || api.broken || nearAhead(X, ms); } catch (e) { fail(e); return true; }
        } });
      } else if (W.live.near === undefined && d < 450) out.push({ rank: 90 + d, later: d > 150, fn: (ms) => {
        try { return nearAhead(W, ms); } catch (e) { fail(e); return true; }
      } });
    }
    if (D.FPDustTrail && D.FPDustTrail.load && THREE) D.FPDustTrail.load(THREE);
  }

  /** Ahead of a flight: the shaders of the gear, and later the close-up gear. */
  function choresAhead(three, view, out, close) {
    if (api.off || api.broken) return;
    for (const W of built) {
      if (close) {
        if (W.live.near === undefined) out.push((ms) => { try { return nearAhead(W, ms); } catch (e) { fail(e); return true; } });
        continue;
      }
      if (W.ahead) continue;
      out.push((ms) => {
        if (!W.marked) { if (!W.live.marksAhead(ms)) return false; W.marked = true; return false; }
        const m = W.live.parts[0].batch.mesh;
        if (!W.hurt) { W.hurt = D.AirHurt && D.AirHurt.probeAhead ? D.AirHurt.probeAhead(three, W.live) : null; if (W.hurt) return false; }
        if (D.AirSteady && D.AirSteady.prepareAhead) { D.AirSteady.prepareAhead(three, m, view); if (W.hurt) D.AirSteady.prepareAhead(three, W.hurt, view); }
        W.ahead = true;
        return true;
      });
    }
  }
  const hurtAhead = () => built.map((W) => W.hurt).filter(Boolean);

  function warm(W) {
    if (!C) return;
    const m = W.live.parts[0].batch.mesh;
    const hurt = D.AirHurt && D.AirHurt.sample ? D.AirHurt.sample(W.live) : null;
    if (D.AirSteady && D.AirSteady.prepare) { D.AirSteady.prepare(m); if (hurt) D.AirSteady.prepare(hurt); }
    if (W.warmed) return;
    W.warmed = true;
    W.probe = 2;
    const r = C.renderer;
    if (!r || !r.compileAsync || !C.scene) return;
    W.probe = 120; // until a frame is drawn and the shadow linked
    W.Q.shaded = false;
    own(() => {
      const g = new THREE.Group(), prev = r.getRenderTarget();
      for (const o of [m, hurt]) {
        if (!o) continue;
        const s = new THREE.InstancedMesh(o.geometry, o.material, 1);
        s.setColorAt(0, new THREE.Color(1, 1, 1));
        s.receiveShadow = true; s.frustumCulled = false;
        g.add(s);
      }
      try {
        if (C.composer) r.setRenderTarget(C.composer.readBuffer);
        r.compileAsync(g, C.camera, C.scene).catch(() => {});
      } catch (e) { /* linked at first use */ } finally { r.setRenderTarget(prev); }
    });
  }

  // ---------- each harvester ----------
  const rigs = new Map();
  let frame = 0, clock = 0, drawn = 0, live = 1.5, zero = null;
  const stowed = { id: 0, hp: 1, harvest: { state: 'idle' }, cargo: 0, cargoMax: 700 };
  const lp = [0, 0];

  function advanceRig(R, u, v, dt) {
    const S = R.S, h = u.harvest || {}, away = !!(v.aloft || v.held || v.fallen);
    let src = u, gap = 1e9;
    if (away) {
      stowed.id = u.id; stowed.cargo = u.cargo; stowed.cargoMax = u.cargoMax; stowed.hp = u.hp;
      src = stowed;
      S.idle = 99;
    } else if (h.tileX != null && u.x != null) gap = Math.hypot(h.tileX + 0.5 - u.x, h.tileY + 0.5 - u.y) * 10;
    if (D.AirUnload) D.AirUnload.hold(R, u, v);
    G().step(S, src, dt, gap);
    S.go += dt * smooth(0, 1, S.spin) * (0.92 + 0.08 * Math.sin(S.t * 1.3));
    if (S.go > 4000) S.go -= 4000;
  }

  function rigOf(u, v, W) {
    let R = rigs.get(u.id);
    if (!R) {
      R = { S: G().state(u), B: W.Q.stream, W, v: { u }, seen: -1, at: -99, show: 0,
        obj: { visible: true, matrixWorld: new THREE.Matrix4(), updateMatrixWorld() {} },
        M: { x: 0, z: 0, g: 0, sx: 0, sz: 0, dx: 1, dz: 0, bow: 3, wide: 1.6, rich: 1, lit: 1 } };
      rigs.set(u.id, R);
    }
    if (clock - R.at > 2) {
      const go = R.S.go;
      Object.assign(R.S, G().state(u));
      R.S.go = go;
      if (v.aloft || v.held || v.fallen) R.S.down = R.S.spin = R.S.feed = 0;
    }
    R.W = W; R.B = W.Q.stream; R.v.u = u;
    return R;
  }

  function poseOf(R, out) {
    const Q = R.W.Q, S = R.S, e = smooth(0, 1, S.down);
    out[0] = S.go * Q.rate;
    out[1] = Q.lift * (1 - e) + (0.006 * Math.sin(S.t * 2.3) + 0.003 * Math.sin(S.t * 5.1)) * S.feed + 0.006 * S.feed;
    loadPose(S.fill, lp);
    out[2] = lp[0]; out[3] = lp[1];
    return out;
  }

  function burntOf(parts, lite) {
    const kit = D.CmdUnits.kit;
    return parts.map((p) => {
      const b = kit.batch(p.geo, kit.burnt(), true);
      if (lite) kit.liteShadow(b);
      b.mesh.visible = false;
      return b;
    });
  }

  /** Lend the geared hull to one harvester for this draw. cmdunits.js puts the plain one back. */
  function swap(v, o, crowd, dt) {
    if (api.off || api.broken) return false;
    const K = crowd.K;
    try {
      let W = twins.get(K);
      if (!W) {
        if (!fits(K)) return false;
        THREE = THREE || D.CmdUnits.kit.three();
        ahead(K, Infinity);
        W = twins.get(K);
      }
      if (!W.warmed) warm(W);
      if (K.parts.length > 1 && !K.airForm && D.AirForm) D.AirForm.bake(K, THREE);
      if (crowd.wreck) {
        if (!W.burnt.fallback) W.burnt.fallback = own(() => burntOf(W.burnt.parts, false));
        crowd.K = W.burnt;
        crowd.burnt = W.burnt.fallback;
        crowd.nearBurnt = W.burnt.fallbackNear || null;
        return true;
      }
      if (!v.u) return false;
      const R = rigOf(v.u, v, W);
      if (R.seen !== frame) {
        advanceRig(R, v.u, v, clamp01(dt));
        R.seen = frame; R.at = clock;
        drawn++;
      }
      R.o = o; R.aloft = !!(v.aloft || v.held || v.fallen);
      poseOf(R, pose);
      crowd.K = W.live;
      return true;
    } catch (e) { fail(e); return false; }
  }

  /** Once the hulls of a flight frame have been placed. */
  function end(dt) {
    if (api.off || api.broken) return;
    if (!dt && !drawn) return; // the inset clearing up after itself
    for (const R of rigs.values()) {
      if (R.seen === frame && R.o) R.obj.matrixWorld.copy(R.o.matrixWorld);
      else if (clock - R.at > 60) rigs.delete(R.v.u.id);
    }
    for (const W of built) {
      if (W.probe <= 0) continue;
      W.probe--;
      const m = W.live.parts[0].batch.mesh;
      if (m.count || W.Q.shaded) { W.probe = 0; continue; }
      // Nothing to see: links the shader of the gear's shadow.
      if (!zero) zero = new THREE.Matrix4().makeScale(0, 0, 0);
      m.setMatrixAt(0, zero);
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.needsUpdate = true;
      m.count = 1; m.visible = true;
    }
    stats.drawn = drawn; drawn = 0;
    frame++;
    clock += clamp01(dt);
  }

  // ---------- streams ----------
  let VERT = '', FRAG = '';
  function streamCode() {
    const g = G();
    if (!g || VERT) return;
    VERT = g.VERT.replace('if (iD.x < -10.5)', 'if (iD.x < -12.5)')
      .replace('float least = dist * 0.0013;', 'float least = dist * 0.0016 * iB.y;')
      .replace('vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);', 'vAhead = 0.3 * pow(max(dot(-vd, sunDir), 0.0), 5.0);');
    FRAG = g.FRAG.replace('if (vD.x < -10.5)', 'if (vD.x < -12.5)')
      .replace('smoothstep(-0.05, 0.3, vT.x)', 'smoothstep(-0.05, 0.15, vT.x)')
      .replace('vec3 grain = vCol.rgb * vec3(0.7, 0.52, 0.44)', 'vec3 grain = vCol.rgb * vec3(0.82, 0.72, 0.66)')
      .replace('mix(0.7, 1.35, clamp(g2 * 1.5, 0.0, 1.0))', 'mix(0.85, 1.15, clamp(g2 * 1.5, 0.0, 1.0))');
  }
  streamCode();

  function put(p, m, A) {
    G().put(p, m, A);
    A.iD[m * 4] = CODE;
    A.iB[m * 4 + 1] = p.lens;
  }

  const pool = [], raw = [], order = [];
  const deep2 = [0, 0, 0], pale2 = [0, 0, 0];
  let sunx = 0, sunz = 0, sunl = 1, shadeK = 0, texIn = 0;
  const gAt = (M, x, z) => M.g + M.sx * (x - M.x) + M.sz * (z - M.z);
  function shade(M, x, z, h) {
    if (shadeK <= 0) return M.lit;
    const ox = x - M.x, oz = z - M.z, down = -(ox * sunx + oz * sunz);
    if (down < -1) return M.lit;
    const across = Math.abs(ox * sunz - oz * sunx), along = Math.abs(M.dx * sunx + M.dz * sunz), half = mix(M.bow, M.wide, along);
    return M.lit * (1 - 0.55 * shadeK * (1 - smooth(half * 0.6, half * 1.3, across)) * smooth(-0.5, 2, down) * (1 - smooth(sunl * 0.6, sunl * 1.3 + 2, down)) * (1 - smooth(1, 3, h)));
  }
  const X = { M: null, cam: null, out: raw, deep: deep2, pale: pale2, fade: 1, dist: 0, shade, gAt, wind: { x: 0, z: 0 }, live: 1 };

  /** How much of the plain dust around a harvester gives way to its streams. */
  function calm(id, d) {
    if (api.off || api.broken) return 0;
    const R = rigs.get(id);
    if (!R || frame - R.seen > 2) return 0;
    return T.calm * texIn * (1 - smooth(FAR * 0.6, FAR, d));
  }

  /** The heap's height under the first spout, told to gather.js as a hold of its own. */
  function pourAt(R) {
    const Q = R.W.Q, h = Q.heaps[0], s = Q.feeds[0], f = R.S.fill;
    loadPose(f, lp);
    const x = s[0] + s[3] * 0.5, z = s[2];
    const top = heapAt(Q.floor, h.full(x, z), lp[0], lp[1], h.rank(x, z));
    const Ld = Q.stream.Ld;
    Ld.base = Q.stream.base; Ld.drop = Q.stream.drop;
    const [sy, oy] = G().loadPose(Ld, f);
    // loadPose is affine in base, so the drop alone can place the top.
    const now = (Ld.base + 0.45) * sy + oy, e = Math.pow(f, 0.6);
    if (1 - e > 0.01) Ld.drop -= (top - now) / (1 - e);
  }

  function streams(dt, cam, out, host, zoom, mills, colours, deep, pale, unseen, share) {
    stats.cards = 0;
    if (api.off || api.broken || !G()) return;
    const tex = D.FPDustTrail && D.FPDustTrail.tex;
    if (!tex) { texIn = 0; return; }
    texIn = Math.min(1, texIn + Math.max(dt, 0.02) * 2);
    const t0 = performance.now();
    const sun = host.sunDir;
    if (sun) { const l = Math.hypot(sun.x, sun.z) || 1; sunx = sun.x / l; sunz = sun.z / l; sunl = Math.min(6, (2.5 * l) / Math.max(0.2, sun.y)); }
    shadeK = host.sun ? smooth(0.3, 0.6, host.sun.x) : 1;
    order.length = 0;
    for (const R of rigs.values()) {
      if (R.seen !== frame - 1 || R.S.feed < 0.01) continue;
      const e = R.obj.matrixWorld.elements, d = Math.hypot(e[12] - cam.x, e[13] - cam.y, e[14] - cam.z) / zoom;
      if (d >= FAR || (unseen && unseen(e[12], e[13], e[14], 14))) continue;
      R.d = d;
      order.push(R);
    }
    if (order.length > 1) order.sort((a, b) => a.d - b.d);
    const edge = order.length > 5 ? order[5].d : 1e9;
    if (order.length > 5) order.length = 5;
    live += (Math.max(1.5, order.length * 1.05) - live) * Math.min(1, dt * 2 + (dt ? 0 : 1));
    G().begin();
    raw.length = 0;
    X.cam = cam; X.wind = host.wind; X.live = live;
    let n = 0;
    for (const R of order) {
      const e = R.obj.matrixWorld.elements, M = R.M, mill = mills.get(R.v.u.id), sc = Math.hypot(e[0], e[1], e[2]) || 1;
      M.x = e[12]; M.z = e[14];
      M.g = host.groundAt(M.x, M.z);
      M.sx = (host.groundAt(M.x + 3, M.z) - host.groundAt(M.x - 3, M.z)) / 6;
      M.sz = (host.groundAt(M.x, M.z + 3) - host.groundAt(M.x, M.z - 3)) / 6;
      const fl = Math.hypot(e[8], e[10]) || 1;
      M.dx = -e[8] / fl; M.dz = -e[10] / fl;
      M.bow = 3.5 * sc; M.wide = 1.6 * sc;
      M.rich = mill ? mill.rich : 1;
      M.lit = D.AirSmokeShade && D.AirSmokeShade.litAt ? D.AirSmokeShade.litAt(M.x + M.dx * 6, M.g + 0.5, M.z + M.dz * 6) : 1;
      colours(M);
      // Undo the deeper tint of gather.js, so that the streams stay close to the ground.
      deep2[0] = deep[0] * 0.97 * T.tone; deep2[1] = deep[1] * 1.02 * T.tone; deep2[2] = deep[2] * 1.05 * T.tone;
      pale2[0] = pale[0] * T.tone; pale2[1] = pale[1] * 0.95 * T.tone; pale2[2] = pale[2] * 0.9 * T.tone;
      X.M = M;
      X.fade = texIn * (mill ? smooth(0, 1, mill.show) : 1) * (share || 1) * smooth(0, 6, edge - R.d);
      X.dist = Math.max(R.d * (G().FAR / FAR), R.d * 0.8);
      pourAt(R);
      const from = raw.length;
      G().draw(R, X);
      for (let i = from; i < raw.length; i++) {
        if (raw[i].mode === 1 || (raw[i].mode === 2 && (raw[i].seed & 1))) continue; // single grains are lost from the air
        const c = raw[i], p = pool[n] || (pool[n] = {});
        Object.assign(p, c);
        p.aloft = true; p.airGather = true; p.lens = 1 / zoom;
        const low = c.y - M.g < 1.6;
        if (low) {
          p.W *= sc * (c.mode === 0 ? T.wide : T.lane);
          p.L *= sc * T.lane;
          p.a *= c.mode === 0 ? T.draw : T.grain;
          p.pull += 0.3;
        } else { p.W *= sc * 1.2; p.L *= sc * 1.1; }
        // Bring the brightest and darkest cards toward the dust around them.
        p.r = mix(p.r, pale2[0], 0.2); p.g = mix(p.g, pale2[1], 0.2); p.b = mix(p.b, pale2[2], 0.2);
        out.push(p);
        n++;
      }
    }
    if (D.AirUnload) n = D.AirUnload.streams(cam, out, host, zoom, colours, deep, pale, unseen, share, pool, n, texIn);
    raw.length = 0;
    G().begin();
    stats.cards = n;
    stats.ms = performance.now() - t0;
  }

  const api = (D.AirGather = {
    off: false, broken: false, T, FAR, CODE, VERT, FRAG, put, swap, end, streams, calm, chores, ready, loadPose, heapAt, cover, poseOf, splice, advanceRig,
    dropAhead, choresAhead, hurtAhead,
    prepare: (K, ms) => { THREE = THREE || D.CmdUnits.kit.three(); return ahead(K, ms == null ? Infinity : ms); },
    twin: (K) => twins.get(K) || null,
    rig: (id) => rigs.get(id) || null,
    built: () => built,
    shown: (id) => { const R = rigs.get(id); return R && R.seen === frame - 1 ? R : null; },
    stats: () => Object.assign({}, stats),
    /** ctx: { game, camera, scene, renderer, composer, units }. */
    enter(three, ctx) {
      THREE = three;
      C = ctx || {};
      api.broken = false;
      if (G() && G().init) G().init(three);
      rigs.clear();
      texIn = 0; live = 1.5;
      if (D.FPDustTrail && D.FPDustTrail.load) D.FPDustTrail.load(three);
      try { for (const W of built) { W.warmed = false; warm(W); } } catch (e) { fail(e); }
    },
    leave() {
      C = null;
      dropAhead();
      rigs.clear();
      stats.cards = stats.drawn = drawn = 0;
      for (const W of built) {
        W.probe = 0;
        for (const K of [W.live, W.live.near]) if (K) { const m = K.parts[0].batch.mesh; m.count = 0; m.visible = false; }
      }
    },
    toggle(on) { api.off = !on; },
  });
})(typeof window !== 'undefined' ? window : globalThis);
