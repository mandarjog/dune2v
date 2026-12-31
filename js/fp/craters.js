/* global Dune2 */
/**
 * Shell craters seen from the tank view. Each is a patch draped over the terrain
 * that darkens and lightens the ground beneath. The eye's ray is walked down into
 * a baked height field, so the near lip hides the floor and the far wall stands
 * up; the rim throws its shadow across the bowl. A newer crater digs away the
 * older ones under it, so a shelled field does not stack into black.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

  const MAX = 48, LIFE = 120, G = 8, V = (G + 1) * (G + 1), CUTS = 4;
  // Quads of the grid wholly outside the round mark are left out.
  const inDisc = (i, j) => { const f = (a) => Math.max(0, Math.abs(((a + 0.5) / G) * 2 - 1) - 1 / G); return Math.hypot(f(i), f(j)) < 1; };
  let I = 0;
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) if (inDisc(i, j)) I += 6;
  const S = 256, COLS = 3, ROWS = 2, HS = 128, HMAX = 1.6;
  const LOW = -0.3, HIGH = 0.125; // range of the height channel, in half-widths of the mark; zero falls on a whole step

  // Three craters in sand, two in gravel and soil, one scar on rock.
  // R: rim radius; deep, lip: in half-widths; push: how one-sided the throw is.
  const KINDS = [
    { R: 0.42, deep: 0.16, lip: 0.06, push: 0.35, long: 1.06, rough: 1, lumps: 110, soot: 1.1, off: 0.03 },
    { R: 0.41, deep: 0.145, lip: 0.068, push: 0.7, long: 1.16, rough: 1.15, lumps: 130, soot: 1.0, off: 0.07 },
    { R: 0.43, deep: 0.175, lip: 0.055, push: 0.5, long: 1.0, rough: 1.05, lumps: 100, soot: 1.2, off: 0.05 },
    { R: 0.4, deep: 0.125, lip: 0.058, push: 0.45, long: 1.08, rough: 1.6, lumps: 260, soot: 1, stony: true, off: 0.04 },
    { R: 0.41, deep: 0.115, lip: 0.055, push: 0.7, long: 1.15, rough: 1.6, lumps: 240, soot: 0.85, stony: true, off: 0.07 },
    { R: 0.26, deep: 0.035, lip: 0.01, push: 0.4, long: 1.1, rough: 1.5, lumps: 110, soot: 1, rock: true },
  ];
  const PICK = [[0, 1, 2], [0, 1, 2], [3, 4], [5]];

  /**
   * The first map holds slopes, height and soot; the second how much thrown ground
   * covers the old surface, a breakup noise, sky seen from the hollow and the
   * shading of small creases. Yields every few rows.
   */
  function* bake() {
    const W = S * COLS, HT = S * ROWS;
    let seed = 71;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const L = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) L[i] = r();
    const N = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ix & 63, b = (ix + 1) & 63, c = (iy & 63) << 6, d = ((iy + 1) & 63) << 6;
      const p = L[c + a] + (L[c + b] - L[c + a]) * u, q = L[d + a] + (L[d + b] - L[d + a]) * u;
      return p + (q - p) * v;
    };
    const T = new Float32Array(256 * 256);
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const x = i / 8, y = j / 8;
      T[j * 256 + i] = (N(x, y) * 0.5 + N(x * 2 + 17, y * 2 + 5) * 0.28 + N(x * 4 + 3, y * 4 + 29) * 0.15 + N(x * 8 + 11, y * 8 + 7) * 0.07 - 0.5) * 2.8;
    }
    const F = (x, y) => {
      const u = x * 8 + 4096, v = y * 8 + 4096, i = u | 0, j = v | 0, fu = u - i, fv = v - j;
      const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const p = T[c + a] + (T[c + b] - T[c + a]) * fu, q = T[d + a] + (T[d + b] - T[d + a]) * fu;
      return p + (q - p) * fv;
    };
    const map = new Uint8Array(W * HT * 4), map2 = new Uint8Array(W * HT * 4);
    const hor = [new Uint8Array(HS * COLS * HS * ROWS * 4), new Uint8Array(HS * COLS * HS * ROWS * 4)], low = new Float32Array(HS * HS);
    const H = new Float32Array(S * S), Hs = new Float32Array(S * S), clod = new Float32Array(S * S), crack = new Float32Array(S * S), blur = new Float32Array(S * S), tmp = new Float32Array(S * S);
    const byte = (v) => Math.round(clamp01(v) * 255);
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / 2.0) * 127)));
    const zero = byte(-LOW / (HIGH - LOW));

    for (let k = 0; k < KINDS.length; k++) {
      const K = KINDS[k], { R, deep, lip, push, stony, rock } = K, o = k * 11.7 + 40;
      const ph = [r() * TAU, r() * TAU, r() * TAU, r() * TAU];
      const cx0 = k % COLS, cy0 = Math.floor(k / COLS);
      const at0 = (i, j) => ((cy0 * S + j) * W + cx0 * S + i) * 4;
      clod.fill(0); crack.fill(0);
      const A = 720, lobe = new Float32Array(A + 1), heaps = new Float32Array(A + 1), reachA = new Float32Array(A + 1);
      const breach = r() * TAU;
      for (let i = 0; i <= A; i++) {
        const a = (i / A) * TAU - Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        lobe[i] = 1 + 0.06 * Math.sin(a * 2 + ph[0]) + 0.055 * Math.sin(a * 3 + ph[1]) + 0.03 * Math.sin(a * 5 + ph[2]) + 0.018 * Math.sin(a * 8 + ph[3]);
        // The throw runs toward +x; one stretch of the rim has slumped.
        const gap = Math.exp(-((Math.atan2(Math.sin(a - breach), Math.cos(a - breach)) / 0.35) ** 2));
        heaps[i] = Math.max(0.25, (1 + push * 0.6 * ca) * (0.5 + 1.0 * clamp01(0.5 + F(ca * 1.5 + o, sa * 1.5 + 50))) * (1 - 0.6 * gap));
        reachA[i] = 1 + push * 0.3 * ca;
      }
      // Clods: thick on the lip, strewn beyond it, a few rolled back to the floor.
      for (let i = 0; i < K.lumps; i++) {
        let a = r() * TAU;
        if (r() < push * 0.6) a = (r() - 0.5) * 3.2;
        if (i % 10 === 9) yield 1;
        const inside = i % 5 === 0;
        const e = inside ? r() * 0.75 : 0.92 + r() * r() * 1.15;
        const d = Math.min(0.88, R * e);
        const big = r() * r();
        const rad = rock ? 0.008 + big * 0.022 : stony ? 0.012 + big * 0.035 : 0.02 + big * 0.05;
        const ht = rad * (rock || stony ? 0.45 : 0.3) * (inside ? 0.8 : 1 - 0.4 * sm(1.2, 2, e));
        const cx = (Math.cos(a) * d * K.long * 0.5 + 0.5) * S, cy = (Math.sin(a) * d * 0.5 + 0.5) * S;
        const n = Math.ceil((rad * 1.4 * S) / 2), el = 0.7 + r() * 0.6, rot = r() * TAU, cr = Math.cos(rot), sr = Math.sin(rot), wob = r() * 50;
        for (let j = -n; j <= n; j++) for (let m = -n; m <= n; m++) {
          const x = Math.round(cx) + m, y = Math.round(cy) + j;
          if (x < 2 || y < 2 || x >= S - 2 || y >= S - 2) continue;
          const u = ((m * cr + j * sr) * 2) / S / (rad * el), v = ((j * cr - m * sr) * 2) / S / rad;
          const q = 1 - (u * u + v * v) * (0.75 + 0.5 * N(x * 0.5 + wob, y * 0.5));
          if (q > 0) clod[y * S + x] = Math.max(clod[y * S + x], ht * (rock || stony ? Math.pow(q, 0.7) : q * q * (1.6 - 0.6 * q)));
        }
      }
      if (rock) {
        for (let i = 0; i < 8; i++) {
          let a = (i / 8) * TAU + r() * 0.5, x = Math.cos(a) * 0.1, y = Math.sin(a) * 0.1;
          const len = 0.2 + r() * 0.35;
          for (let t = 0; t < len; t += 0.004) {
            a += (r() - 0.5) * 0.35; x += Math.cos(a) * 0.004; y += Math.sin(a) * 0.004;
            const px = Math.floor((x * 0.5 + 0.5) * S), py = Math.floor((y * 0.5 + 0.5) * S), w = 1 - t / len;
            for (let j = -1; j <= 1; j++) for (let m = -1; m <= 1; m++) {
              const at = (py + j) * S + px + m;
              if (at >= 0 && at < S * S) crack[at] = Math.max(crack[at], (0.35 + 0.65 * w) * (j || m ? 0.4 : 1));
            }
          }
        }
      }
      for (let y = 0; y < S; y++) {
        if (y % 48 === 47) yield;
        else if (y % 4 === 3) yield 1;
        for (let x = 0; x < S; x++) {
          const i = y * S + x, px = ((x + 0.5) / S) * 2 - 1, py = ((y + 0.5) / S) * 2 - 1;
          const d0 = Math.sqrt(px * px + py * py), j = at0(x, y);
          if (d0 >= 0.97) { H[i] = Hs[i] = 0; map[j + 2] = zero; map2[j + 1] = 128; map2[j + 2] = 255; map2[j + 3] = 128; continue; }
          const qx = px / K.long + (K.off || 0) * sm(0.6, 0, d0), d = Math.sqrt(qx * qx + py * py) + 1e-6;
          const ai = (((Math.atan2(py, qx) + Math.PI) / TAU) * A) | 0, ca = qx / d, sa = py / d;
          const edge = sm(0.97, 0.8, d0);
          const n1 = F(px * 3 + o, py * 3 + o), n2 = F(px * 8 + o, py * 8 + 20), n3 = F(px * 20 + 5, py * 20 + o);
          const e0 = d / R;
          const e = rock ? d / (R * (lobe[ai] + n1 * 0.3)) : e0 / (1 + ((lobe[ai] - 1) + n1 * 0.16) * sm(0.1, 0.8, e0));
          const heap = heaps[ai];
          // Tongues of thrown ground, drawn out along the throw.
          const ray = F(ca * 2.6 + d * 1.0 + o, sa * 2.6 - d * 1.0 + 30) * 0.8 + (N(ca * 9 + d * 2.5 + o, sa * 9 + 11) - 0.5) * 0.9;
          const reach = (rock ? 2.4 : 1.65) * reachA[ai] + ray * (rock ? 0.7 : 0.22) + n1 * (rock ? 0.15 : 0.3);
          const thrown = sm(reach, reach - (rock ? 1.2 : 0.5), e + n2 * 0.2 + n3 * 0.1);
          let h, hs = 0, soot, cover, sky;
          if (rock) {
            const spall = sm(1.06, 0.9, e + n2 * 0.35 + n3 * 0.15);
            h = -deep * spall * (0.6 + 0.4 * sm(1, 0.2, e)) + (n2 * 0.008 + n3 * 0.006) * spall + clod[i] - crack[i] * 0.008;
            cover = clamp01(spall * (0.8 + n2 * 0.3 + n3 * 0.4) + clod[i] * 60);
            soot = clamp01(thrown * (0.9 + ray * 0.5 + n3 * 0.3) * (1 - spall * 0.9) + sm(0.7, 0.1, e + n2 * 0.5 + n3 * 0.4) * clamp01(0.5 + n2) * 0.35);
            soot = Math.max(soot, crack[i] * 0.55);
            sky = 1 - spall * 0.12;
          } else {
            const lump = F(px * 5 + 60, py * 5 + o);
            const top = lip * (1 + (heap - 1) * sm(0.3, 0.95, e)) * (1 + 0.35 * lump);
            // A bowl slumped round at the floor, rolling over a crumbled crest.
            const ew = clamp01(e / 1.06), wall = 0.55 * sm(0.1, 1.0, ew) + 0.45 * Math.pow(ew, 1.7);
            const inner = -deep + (deep + top) * wall;
            const t = Math.max(0, e - 0.98) / (0.85 * reachA[ai]);
            const outer = top * Math.pow(Math.max(0, 1 - t), 2.2);
            const kk = 0.03, hh = clamp01(0.5 + (0.5 * (outer - inner)) / kk);
            const base = e < 0.7 ? inner : e > 1.3 ? outer : outer + (inner - outer) * hh - kk * hh * (1 - hh) * sm(0.7, 0.85, e) * sm(1.3, 1.15, e);
            // Slumps where sand ran back down the wall, drawn a little downhill.
            const chute = (N(ca * 2.4 + o, sa * 2.4 + e * 2.6) - 0.5) + (F(px * 3.5 + 90, py * 3.5 + o)) * 0.6;
            const onWall = sm(0.35, 0.7, e) * sm(1.1, 0.9, e);
            const body = Math.max(thrown, sm(1.1, 0.95, e));
            const rough = (0.01 * lump + 0.009 * n2 + 0.003 * n3) * K.rough * body * (1 - 0.4 * onWall);
            hs = base + chute * 0.014 * K.rough * onWall + 0.008 * lump * body;
            h = hs + rough + clod[i] + ray * 0.004 * thrown * sm(1.1, 1.4, e);
            cover = body;
            sky = 1 - 0.5 * Math.pow(clamp01(1 - e * e), 0.9) * (deep / 0.17);
            // Burnt fines settle on the floor and streak a little way up the walls.
            const streak = clamp01(0.6 + lump * 0.5 + n2 * 0.5);
            soot = clamp01(K.soot * (sm(1.0, 0.3, e + n1 * 0.25 + n2 * 0.15) * (0.6 + 0.4 * streak) + sm(reach, 1.0, e) * sm(0.9, 1.15, e) * clamp01(ray * 0.7 + n2 * 0.5) * 0.4));
          }
          H[i] = Math.max(LOW, Math.min(HIGH, h * edge));
          Hs[i] = Math.max(LOW, Math.min(HIGH, (rock ? h : hs) * edge));
          map[j + 2] = byte((Hs[i] - LOW) / (HIGH - LOW));
          map[j + 3] = byte(soot * edge);
          map2[j] = byte(cover * edge);
          map2[j + 1] = byte(0.5 + F(px * 5 + 7, py * 5 + o) * 0.8);
          map2[j + 2] = byte(1 - (1 - sky) * edge);
        }
      }
      // Creases: how far each point lies below its surroundings.
      const B = 4;
      // How steeply the ground rises around each point, in eight directions, for the rim's shadow.
      if (!rock) {
        for (let y = 0; y < HS; y++) for (let x = 0; x < HS; x++) { const i = y * 2 * S + x * 2; low[y * HS + x] = (Hs[i] + Hs[i + 1] + Hs[i + S] + Hs[i + S + 1]) / 4; }
        const STEPS = [2, 3, 5, 7, 10, 14, 19, 25];
        for (let dir = 0; dir < 8; dir++) {
          const ca = Math.cos((dir / 8) * TAU), sa = Math.sin((dir / 8) * TAU), out = hor[dir >> 2];
          const off = STEPS.map((t) => [Math.round(ca * t), Math.round(sa * t), HS / 2 / Math.hypot(Math.round(ca * t), Math.round(sa * t))]);
          for (let y = 8; y < HS - 8; y++) for (let x = 8; x < HS - 8; x++) {
            if (x === 8 && !(y & 15)) yield 1;
            const h0 = low[y * HS + x];
            let best = 0;
            for (let n = 0; n < 8; n++) {
              const X = x + off[n][0], Y = y + off[n][1];
              if (X < 0 || Y < 0 || X >= HS || Y >= HS) break;
              const v = (low[Y * HS + X] - h0) * off[n][2];
              if (v > best) best = v;
            }
            out[((cy0 * HS + y) * HS * COLS + cx0 * HS + x) * 4 + (dir & 3)] = Math.round(Math.min(1, best / HMAX) * 255);
          }
          if (dir % 4 === 3) yield;
          else yield 1;
        }
      }
      for (let i = 0; i < S * S; i++) Hs[i] = H[i] - Hs[i];
      const Hc = Hs;
      for (let y = 0; y < S; y++) { if (!(y & 31)) yield 1; let s = 0; for (let x = -B; x <= B; x++) s += Hc[y * S + Math.max(0, x)]; for (let x = 0; x < S; x++) { tmp[y * S + x] = s / (2 * B + 1); s += Hc[y * S + Math.min(S - 1, x + B + 1)] - Hc[y * S + Math.max(0, x - B)]; } }
      yield 1;
      for (let x = 0; x < S; x++) { if (!(x & 31)) yield 1; let s = 0; for (let y = -B; y <= B; y++) s += tmp[Math.max(0, y) * S + x]; for (let y = 0; y < S; y++) { blur[y * S + x] = s / (2 * B + 1); s += tmp[Math.min(S - 1, y + B + 1) * S + x] - tmp[Math.max(0, y - B) * S + x]; } }
      yield 1;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        if (x === 0 && y % 32 === 31) yield 1;
        const i = y * S + x, j = at0(x, y);
        const inb = x > 0 && y > 0 && x < S - 1 && y < S - 1;
        map[j] = enc(inb ? ((H[i + 1] - H[i - 1]) * S) / 4 : 0); map[j + 1] = enc(inb ? ((H[i + S] - H[i - S]) * S) / 4 : 0);
        map2[j + 3] = byte(0.5 + (Hc[i] - blur[i]) * 30);
      }
      yield;
    }
    return [map, map2, hor[0], hor[1]];
  }

  let baked = null, baking2 = [];

  const VERT = `attribute vec4 mark; attribute vec4 turn; attribute vec4 form;
    uniform float time, laid, fogDen, overhead; uniform vec3 sunDir;
    varying vec4 vM; varying vec3 vSun; varying vec3 vEye; varying vec4 vF; varying vec3 vW; varying vec2 vCell;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(-mv.z, 0.0);
      mat2 toMark = mat2(turn.x, -turn.y, turn.y, turn.x);
      // form: stretch along the mark's x, mirror, slot, size in meters.
      vec2 sc = vec2(1.0 / form.x, form.y);
      vec2 s2 = (toMark * sunDir.xz) * sc;
      vSun = vec3(s2, sunDir.y);
      vec3 to = cameraPosition - position; float l = max(length(to), 1e-3);
      vEye = vec3((toMark * to.xz) * sc, to.y) / l;
      float since = time - mark.z;
      float age = clamp(since / ${LIFE}.0, 0.0, 1.0);
      float crowd = 1.0 - smoothstep(0.0, 12.0, ${MAX}.0 - (laid - turn.z));
      float vis = (overhead > 0.5 ? 1.0 : 1.0 - smoothstep(150.0, 260.0, d)) * exp(-fogDen * fogDen * d * d) * smoothstep(0.0, 0.25, since);
      float cell = floor(mark.w + 0.01);
      vCell = vec2(mod(cell, ${COLS}.0), floor(cell / ${COLS}.0 + 0.01));
      vM = vec4(mark.xy, max(age, crowd), vis * turn.w);
      vF = vec4(form.z, form.w, l / max(projectionMatrix[1][1] * 0.7002, 1.0), smoothstep(0.0, 0.25, since));
      vW = position;
      float pull = min(min(0.07 / max(to.y / l, 0.05), 1.2), l * 0.5);
      gl_Position = vM.z < 1.0 ? projectionMatrix * viewMatrix * vec4(position + to / l * pull, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;

  const FRAG = `#include <packing>
    uniform sampler2D relief, info, cuts, hor0, hor1, tSoil, nSoil, shade0, shade1; uniform mat4 shadeM0, shadeM1; uniform vec4 shadeK;
    uniform float sunK;
    varying vec4 vM; varying vec3 vSun; varying vec3 vEye; varying vec4 vF; varying vec3 vW; varying vec2 vCell;
    const vec2 CELL = vec2(1.0 / ${COLS}.0, 1.0 / ${ROWS}.0);
    vec2 at(vec2 q){ return (clamp(q, -0.98, 0.98) * 0.5 + 0.5 + floor(vCell + 0.5)) * CELL; }
    float high(float b){ return (b * 255.0 - 180.0) / 600.0; }
    float depthAt(sampler2D t, vec2 q, float z){ return step(z, unpackRGBAToDepth(textureLod(t, q, 0.0))); }
    float litIn(sampler2D t, vec4 c, float bias, float r){
      vec2 o = vec2(r, r * 0.4); float z = c.z + bias;
      return 0.5 * (depthAt(t, c.xy + o, z) + depthAt(t, c.xy - o, z)); }
    float sunlit(vec3 w){
      vec4 p = vec4(w + vec3(0.0, 0.05, 0.0), 1.0);
      if (shadeK.y > 0.0) { vec4 c = shadeM1 * p; vec2 e = abs(c.xy - 0.5) * 2.0;
        if (max(e.x, e.y) < 0.85 && c.z > 0.0 && c.z < 1.0) return litIn(shade1, c, shadeK.w, 2.0 / 2048.0); }
      if (shadeK.x > 0.0) { vec4 c = shadeM0 * p;
        if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) return litIn(shade0, c, shadeK.z, 1.0 / 2048.0); }
      return 1.0; }
    float hAt(vec2 q, float lod){ return high(textureLod(relief, at(q), lod).b); }

    void main(){
      vec2 q0 = vM.xy;
      vec2 gx = dFdx(q0), gy = dFdy(q0);
      if (dot(q0, q0) > 0.98) discard;
      vec2 dx = gx * 0.5 * CELL, dy = gy * 0.5 * CELL;
      float age = vM.z;
      float left = (1.0 - smoothstep(0.35, 1.0, age)) * vM.w;
      if (left < 0.004) discard;
      float kind = floor(vCell.x + 0.5) + floor(vCell.y + 0.5) * ${COLS}.0;
      bool rock = kind > 4.5, stony = kind > 2.5 && !rock;
      float clear = smoothstep(0.35, 1.0, sunK);
      float dist = vF.z;

      // Newer craters have dug this one away.
      float keep = 1.0, buried = 0.0;
      float slot = floor(vF.x + 0.5);
      if (slot > 63.5) for (int i = 0; i < ${CUTS}; i++) {
        vec4 c = texelFetch(cuts, ivec2(i, int(slot) - 64), 0);
        if (c.w <= 0.0) break;
        float e = length(q0 - c.xy) / c.z;
        keep *= 1.0 - c.w * (1.0 - smoothstep(0.8, 1.45, e));
        buried = max(buried, c.w * (1.0 - smoothstep(1.1, 1.9, e)));
      }
      if (keep < 0.01) discard;

      // Wind fills the bowl in as it ages.
      float fill = mix(0.35, 1.0, left) * vF.w;
      vec3 E = normalize(vEye);
      float lod = clamp(log2(max(length(gx), length(gy)) * ${(S / 2).toFixed(1)}) - 0.5, 0.0, 5.0);

      // Walk the line of sight from above the rim down to where it meets the ground.
      vec2 q = q0;
      float par = (1.0 - smoothstep(40.0, 80.0, dist)) * (rock ? 0.0 : 1.0);
      if (par > 0.0) {
        vec2 ray = -E.xy / max(E.z, 0.3) * par;
        float top = 0.085 * fill, bot = -0.18 * fill;
        // Only the stretch of the ray over the relief is walked.
        float rr = max(dot(ray, ray), 1e-6), qr = dot(q0, ray), disc = qr * qr - rr * (dot(q0, q0) - 0.45);
        if (disc > 0.0) {
          float sq = sqrt(disc);
          float h1 = min(top, (qr + sq) / rr), h2 = max(bot, min((qr - sq) / rr, 0.0));
          if (h1 > 0.0) {
            float ml = max(lod, 1.0);
            // Three steps down to the level of the ground, then on into the bowl if need be.
            float dh = h1 / 3.0, h = h1, gap = h1, prev = h1;
            bool hit = false;
            for (int i = 0; i < 11; i++) {
              if (i == 3) dh = max(-h2, 0.01) / 8.0;
              prev = gap; h -= dh;
              if (i == 2) h = 0.0;
              gap = h - hAt(q0 - ray * h, ml) * fill;
              if (gap <= 0.0005 || (i == 2 && h2 > -0.01)) {
                float lo = h, hi = h + dh, gl = min(gap, 0.0), gh = prev;
                if (i > 2 || gl < -0.004) for (int j = 0; j < 2; j++) {
                  float mid = mix(lo, hi, clamp(-gl / max(gh - gl, 1e-5), 0.25, 0.75)), g = mid - hAt(q0 - ray * mid, ml) * fill;
                  if (g <= 0.0) { lo = mid; gl = g; } else { hi = mid; gh = g; }
                }
                h = mix(lo, hi, -gl / max(gh - gl, 1e-5));
                hit = true;
                break;
              }
            }
            q = q0 - ray * (hit ? h : h2);
          }
        }
      }

      vec4 m = textureGrad(relief, at(q), dx, dy), n = textureGrad(info, at(q), dx, dy);
      if (n.r + m.a < 0.004 && (kind > 2.5 || dot(q0, q0) > 0.72)) discard;
      float worn = clamp(left * 1.25 - (n.g - 0.3) * 0.5 * (1.0 - left), 0.0, 1.0) * smoothstep(0.0, 0.3, left);
      worn *= keep;
      if (worn < 0.004) discard;
      float cover = n.r, crease = (n.a - 0.5) * 2.0;
      vec2 s = (m.xy - 128.0 / 255.0) * (2.0 * 255.0 / 127.0) * mix(0.5, 1.0, fill);

      // Crumbled soil over the turned ground.
      float grain = 0.0; vec2 gs = vec2(0.0);
      float nearK = 1.0 - smoothstep(25.0, 55.0, dist);
      if (nearK > 0.0 && cover + m.a > 0.01) {
        float sc = vF.y / (stony || rock ? 3.6 : 5.0);
        vec2 u1 = q * sc + vec2(mod(slot, 64.0) * 0.37, mod(slot, 64.0) * 0.61);
        gs = -(textureGrad(nSoil, u1, gx * sc, gy * sc).xy * 2.0 - 1.0) * 1.15 * nearK;
        grain = clamp((dot(textureGrad(tSoil, u1, gx * sc, gy * sc).rgb, vec3(0.333)) - 0.204) / 0.09, -2.5, 2.5) * nearK;
      }
      float facing = smoothstep(0.05, 0.5, dot(normalize(vec3(-s, 1.0)), E));
      float amp = (rock ? 0.8 : stony ? 0.6 : 0.45) * cover * (1.0 - 0.5 * age) * mix(0.45, 1.15, facing);
      s += gs * amp;

      float flatL = max(length(vSun.xy), 0.01);
      vec2 toSun = vSun.xy / flatL;
      float rise = clamp(vSun.z / flatL, 0.42, 0.7);
      vec3 L = normalize(vec3(toSun, rise));
      vec3 N = normalize(vec3(-s, 1.0));
      float sun = max(dot(N, L), 0.0) / L.z;

      // The rim toward the sun throws its shadow across the bowl and the ground behind.
      float shade = 0.0;
      if (!rock && dot(q, q) < 0.7) {
        float sr = mix(0.6, 0.5, clear), pen = mix(0.45, 0.16, clear);
        float ang = fract(atan(toSun.y, toSun.x) / 6.2831853 + 1.0) * 8.0;
        vec4 i0 = vec4(0.0, 1.0, 2.0, 3.0), i1 = i0 + 4.0;
        vec4 d0 = abs(mod(i0 - ang + 4.0, 8.0) - 4.0), d1 = abs(mod(i1 - ang + 4.0, 8.0) - 4.0);
        vec2 uv = at(q);
        float hz = dot(textureLod(hor0, uv, 0.0), max(1.0 - d0, 0.0)) + dot(textureLod(hor1, uv, 0.0), max(1.0 - d1, 0.0));
        shade = smoothstep(-pen, pen, hz * ${HMAX.toFixed(2)} * fill - sr);
      }
      float lit = sunlit(vW);
      sun *= 1.0 - shade * mix(0.75, 0.95, clear);
      float afar = smoothstep(15.0, 50.0, dist);
      if (sun > 1.0) sun = 1.0 + (stony ? 0.8 : 1.4) * mix(0.6, 1.0, clear) * ((sun - 1.0) / (sun + 0.4));

      float sky = mix(0.5, 0.38, clear);
      sky = mix(0.82, sky, lit);
      float ao = mix(1.0, n.b, mix(1.15 + 0.3 * afar, 0.8 + 0.3 * afar, clear));
      ao *= 1.0 + crease * mix(0.3, 0.2, clear) + grain * 0.06 * cover;
      // Under a dull sky the far wall, seen square on, stands apart from the near lip.
      float face = dot(N, E) - E.z;
      float form = 1.0 + clamp(face, -0.4, 0.6) * mix(0.12, 0.1, clear);
      float direct = (1.0 - sky) * sun;
      float amb = sky * ao;
      float k = (amb + direct) * form;
      // Light bounced off the sunlit wall warms the shaded one.
      k += (1.0 - n.b) * 0.25 * clear * lit * (1.0 - min(sun, 1.0));

      // Albedo: turned subsoil is a shade deeper and warmer.
      float hollow = clamp((1.0 - n.b) * 2.8, 0.0, 1.0);
      float soot = m.a * (1.0 - 0.45 * age) * (1.0 - 0.6 * buried);
      soot = clamp(soot * (1.0 + grain * 0.25) - crease * 0.15 * step(0.01, soot), 0.0, 1.0);
      vec3 alb = vec3(1.0);
      if (rock) {
        alb *= 1.0 + cover * (0.75 + grain * 0.12);
        alb *= mix(vec3(1.0), vec3(0.97, 1.0, 1.06), cover);
        alb *= 1.0 - soot * 0.8;
      } else {
        float thrown = cover * (1.0 - hollow) * (1.0 - 0.5 * buried);
        // Sand stripped of its ripples reads paler than the rippled ground around it.
        float bared = stony ? 0.0 : (1.0 - smoothstep(0.5, 0.85, length(q0))) * (1.0 - hollow);
        alb *= 1.0 - bared * mix(0.12, 0.05, clear) * (1.0 - buried);
        alb *= 1.0 - thrown * (stony ? 0.04 : 0.0) + (n.g - 0.5) * 0.18 * cover + grain * 0.05 * cover;
        alb *= mix(vec3(1.0), stony ? vec3(0.78, 0.74, 0.72) : mix(vec3(0.78, 0.74, 0.71), vec3(0.88, 0.84, 0.81), clear), hollow);
        alb *= 1.0 - soot * (stony ? 0.58 : mix(0.62, 0.52, clear));
      }
      // Shade takes the colour of the sky.
      float sh = clamp(1.0 - sun, 0.0, 1.0) * clear * lit;
      vec3 c = k * alb * mix(vec3(1.0), vec3(0.93, 0.98, 1.1), sh);
      c = mix(vec3(1.0), c, worn * (1.0 - smoothstep(0.9, 0.99, length(q0))));
      gl_FragColor = vec4(clamp(c, 0.25, 1.9) * 0.5, 1.0);
    }`;

  /** `hard`: only the tank view passes what lies underfoot, for js/fp/blastmark.js. */
  function create(THREE, group, shared, hard) {
    const T = D.FPAssets && D.FPAssets.tex;
    if (!T || !T.drock || !T.drock.diff || !T.drock.nor || !shared.shade0) return null;
    const pos = new Float32Array(MAX * V * 3), mark = new Float32Array(MAX * V * 4), turn = new Float32Array(MAX * V * 4), form = new Float32Array(MAX * V * 4);
    const idx = new Uint16Array(MAX * I);
    for (let n = 0, q = 0; n < MAX; n++) for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      if (!inDisc(i, j)) continue;
      const o = n * V + j * (G + 1) + i;
      idx.set([o, o + 1, o + G + 1, o + G + 1, o + 1, o + G + 2], q); q += 6;
    }
    const geo = new THREE.BufferGeometry();
    const attrs = [['position', pos, 3], ['mark', mark, 4], ['turn', turn, 4], ['form', form, 4]].map(([k, a, n]) => {
      const at = new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(k, at);
      return at;
    });
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const cutData = new Float32Array(MAX * CUTS * 4);
    const cuts = new THREE.DataTexture(cutData, CUTS, MAX, THREE.RGBAFormat, THREE.FloatType);
    cuts.needsUpdate = true;
    const U = { relief: { value: null }, info: { value: null }, hor0: { value: null }, hor1: { value: null }, cuts: { value: cuts }, tSoil: { value: T.drock.diff }, nSoil: { value: T.drock.nor }, time: { value: 0 }, laid: { value: 0 } };
    for (const k of ['sunK', 'fogDen', 'sunDir', 'overhead', 'shade0', 'shade1', 'shadeM0', 'shadeM1', 'shadeK']) U[k] = shared[k];
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }));
    mesh.name = 'craters';
    const blast = hard && D.FPBlastMark ? D.FPBlastMark.attach(THREE, mesh.material, hard) : null;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.visible = false;
    group.add(mesh);
    // The ruts read the frame's shadows; make sure they have.
    const ruts = group.children.find((o) => o.material && o.material.uniforms === shared);
    if (ruts) mesh.onBeforeRender = (r, scene, cam) => { if (!ruts.visible) ruts.onBeforeRender(r, scene, cam); };

    const baking = baked ? null : bake();
    const run = (all) => {
      while (!U.relief.value) {
        if (!baked) {
          const r = baking.next();
          if (!r.done) { if (all) continue; if (all === 0) return true; if (r.value) continue; return setTimeout(run, 20); }
          baked = r.value.map((m, i) => {
            const z = i < 2 ? S : HS, t = new THREE.DataTexture(m, z * COLS, z * ROWS);
            t.magFilter = THREE.LinearFilter; t.minFilter = i < 2 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
            t.generateMipmaps = i < 2; t.anisotropy = i < 2 ? 4 : 1; t.needsUpdate = true;
            return t;
          });
        }
        [U.relief.value, U.info.value, U.hor0.value, U.hor1.value] = baked;
      }
    };

    let seed = 977;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let laid = 0, last = -1e9, begun = false, quiet = false, lastKind = -1;
    const spots = [], pits = D.FPTerrain && D.FPTerrain.pits;
    const ageOf = (c) => Math.max((U.time.value - c.t) / LIFE, 1 - (MAX - (laid - c.n)) / 12);
    const strength = (c) => turn[(c.n % MAX) * V * 4 + 3];
    const leftOf = (c) => (1 - sm(0.35, 1, ageOf(c))) * clamp01((U.time.value - c.t) / 0.25) * strength(c);

    /** Tell the terrain where ripples are buried: the nearest craters in sand. */
    function wipe(cam) {
      if (!pits) return;
      const A = pits.uPits.value, B = pits.uPitBox.value;
      A.fill(0); B.set([1, 1, 0, 0]);
      if (!mesh.visible) return;
      const near = [];
      for (const c of spots) {
        if (!c || c.kind > 2) continue;
        const d = Math.hypot(c.x - cam.x, c.z - cam.z);
        if (ageOf(c) >= 1 || d > 160) continue;
        c.k = leftOf(c) * clamp01((160 - d) / 40);
        if (c.k <= 0) continue;
        c.d = d;
        near.push(c);
      }
      if (near.length > A.length / 4) {
        near.sort((p, q) => p.d - q.d);
        const cut = near[A.length / 4].d;
        near.length = A.length / 4;
        for (const c of near) c.k *= clamp01((cut - c.d) / 8);
      }
      if (!near.length) return;
      B.set([1e9, 1e9, -1e9, -1e9]);
      near.forEach((c, i) => {
        const r = c.r * 0.9;
        A.set([c.x, c.z, r, c.k], i * 4);
        B[0] = Math.min(B[0], c.x - r); B[1] = Math.min(B[1], c.z - r); B[2] = Math.max(B[2], c.x + r); B[3] = Math.max(B[3], c.z + r);
      });
    }

    /** Keep each crater's list of the newer ones over it up to date. */
    function cut() {
      let dirty = false;
      for (let n = 0; n < MAX; n++) {
        const c = spots[n];
        if (!c || !c.over.length) continue;
        for (let i = 0; i < c.over.length; i++) {
          const o = c.over[i], w = Math.max(0.001, Math.round(clamp01((U.time.value - o.by.t) / 0.25) * (o.by.n > laid - MAX ? strength(o.by) : 1) * 255) / 255);
          const at = (n * CUTS + i) * 4 + 3;
          if (Math.abs(cutData[at] - w) > 1e-4) { cutData[at] = w; dirty = true; }
        }
      }
      if (dirty) cuts.needsUpdate = true;
    }
    function writeCuts(n) {
      const c = spots[n];
      if (c.over.length && form[n * V * 4 + 2] < 64) {
        for (let v = 0; v < V; v++) form[(n * V + v) * 4 + 2] = n + 64;
        attrs[3].addUpdateRange(n * V * 4, V * 4); attrs[3].needsUpdate = true;
      }
      for (let i = 0; i < CUTS; i++) {
        const o = c.over[i];
        cutData.set(o ? [o.x, o.y, o.r, 0.001] : [0, 0, 1, 0], (n * CUTS + i) * 4);
      }
      cuts.needsUpdate = true;
    }

    const going = [];
    const api = {
      /** Fill in the craters within r of (x, z) for good. */
      erase(x, z, r) {
        for (let n = 0; n < Math.min(MAX, laid); n++) {
          const c = spots[n], t = n * V * 4;
          if (!c || turn[t + 3] <= 0 || U.time.value - c.t > LIFE) continue;
          const d = Math.hypot(c.x - x, c.z - z);
          if (d > r) continue;
          const keep = clamp01((d - r * 0.75) / (r * 0.25));
          const g = going.find((e) => e[0] === n);
          if (g) g[2] = Math.min(g[2], keep);
          else if (keep < turn[t + 3]) going.push([n, turn[t + 2], keep]);
        }
      },
      prepare() { if (!begun) { begun = true; if (!quiet) baking2.push(api); setTimeout(run, 100); if (blast) blast.prepare(); } },
      /** Bake without timers. True once done. */
      prepareAhead(ms) {
        if (!begun && !quiet) { quiet = true; baking2.push(api); }
        return api.prepareSlice(ms);
      },
      /** Carry on with that bake for about `ms`. True once it is done. */
      prepareSlice(ms) {
        if (!begun && !quiet) return true;
        const end = performance.now() + ms;
        let worked = false;
        while (!U.relief.value) { worked = true; if (run(0) && performance.now() >= end) return false; }
        if (worked && quiet && blast && !blast.ready) return false;
        return !blast || !blast.prepareSlice || blast.prepareSlice(Math.max(0, end - performance.now()), quiet);
      },
      get ready() { return !!U.relief.value && (!blast || blast.ready); },
      /** `age`: seconds since it was dug, for one laid down again (js/fp/aftermath.js). */
      add(x, z, r, cell, ground, age) {
        run(true);
        const born = age > 0 ? U.time.value - age : U.time.value;
        const n = laid % MAX;
        let a = Math.random() * TAU;
        const set = PICK[cell] || PICK[0];
        let kind = set[Math.floor(rnd() * set.length)];
        if (kind === lastKind && set.length > 1) kind = set[(set.indexOf(kind) + 1) % set.length];
        lastKind = kind;
        const r0 = r;
        r *= 0.92 + rnd() * 0.16;
        let st = 0.94 + rnd() * 0.16, mir = rnd() < 0.5 ? -1 : 1;
        let w1 = rnd() * TAU, w2 = rnd() * TAU, wa = 0.03 + rnd() * 0.04;
        // The draws above are kept so that craters in sand fall as before.
        if (blast && cell === 3) ({ kind, a, r, st, mir, w1, w2, wa, ground } = blast.lay(x, z, r0, ground));
        const c = Math.cos(a), s = Math.sin(a);
        for (let j = 0, v = n * V; j <= G; j++) for (let i = 0; i <= G; i++, v++) {
          const u = (i / G) * 2 - 1, w = (j / G) * 2 - 1;
          // A gentle warp, so no two outlines quite agree.
          const ang = Math.atan2(w, u), k = 1 + wa * Math.sin(ang * 2 + w1) + wa * 0.6 * Math.sin(ang * 3 + w2);
          const lu = u * st * k, lw = w * mir * k;
          const px = x + (lu * c - lw * s) * r, pz = z + (lu * s + lw * c) * r;
          pos[v * 3] = px; pos[v * 3 + 1] = ground(px, pz) + 0.01; pos[v * 3 + 2] = pz;
          mark[v * 4] = u; mark[v * 4 + 1] = w; mark[v * 4 + 2] = born; mark[v * 4 + 3] = kind;
          turn[v * 4] = c; turn[v * 4 + 1] = s; turn[v * 4 + 2] = laid; turn[v * 4 + 3] = 1;
          form[v * 4] = st; form[v * 4 + 1] = mir; form[v * 4 + 2] = n; form[v * 4 + 3] = r;
        }
        for (const at of attrs) { at.addUpdateRange(n * V * at.itemSize, V * at.itemSize); at.needsUpdate = true; }
        const me = { x, z, r, st, mir, c, s, kind, t: born, n: laid, k: 0, d: 0, over: [], w1, w2, wa };
        const rim = r * (kind >= KINDS.length ? D.FPBlastMark.rim(kind) : KINDS[kind].R * (KINDS[kind].rock ? 1.6 : 1));
        for (let o = 0; o < MAX; o++) {
          const old = spots[o];
          if (!old || o === n || ageOf(old) >= 1) continue;
          const dx = x - old.x, dz = z - old.z, d = Math.hypot(dx, dz);
          if (d > old.r * 0.8 + rim * 1.3) continue;
          const lx = ((dx * old.c + dz * old.s) / old.r) / old.st, ly = ((-dx * old.s + dz * old.c) / old.r) * old.mir;
          old.over.push({ x: lx, y: ly, r: rim / old.r, by: me, w: d / (old.r + rim) });
          if (old.over.length > CUTS) { old.over.sort((p, q) => p.w - q.w); old.over.length = CUTS; }
          writeCuts(o);
          // One dug over almost wholly gives way.
          if (d + old.r * (old.kind >= KINDS.length ? KINDS[5].R : KINDS[old.kind].R) * 0.9 < rim * 1.05 && !going.some((e) => e[0] === o)) going.push([o, old.n, 0]);
        }
        spots[n] = me;
        writeCuts(n);
        cut();
        laid++;
        last = age > 0 ? Math.max(laid > 1 ? last : -1e9, born) : U.time.value;
        U.laid.value = laid;
        geo.setDrawRange(0, Math.min(MAX, laid) * I);
        mesh.visible = true;
      },
      update(dt, cam) {
        U.time.value += dt;
        for (let i = going.length - 1; i >= 0; i--) {
          const [n, id, keep] = going[i], t = n * V * 4;
          if (turn[t + 2] !== id) { going.splice(i, 1); continue; }
          const k = Math.max(keep, turn[t + 3] - dt / 0.5);
          for (let v = 0; v < V; v++) turn[t + v * 4 + 3] = k;
          attrs[2].addUpdateRange(t, V * 4); attrs[2].needsUpdate = true;
          if (k <= keep) going.splice(i, 1);
        }
        const was = mesh.visible;
        mesh.visible = laid > 0 && U.time.value - last < LIFE;
        if (mesh.visible) cut();
        if (was || mesh.visible) wipe(cam);
      },
      clear() {
        laid = 0; last = -1e9; U.laid.value = 0; spots.length = 0; going.length = 0;
        cutData.fill(0); cuts.needsUpdate = true;
        geo.setDrawRange(0, 0);
        mesh.visible = false;
        wipe(null);
      },
    };
    Object.defineProperty(api, 'live', { value: { spots, turn, cutData, U, mesh, MAX, LIFE, V, CUTS } });
    return api;
  }

  D.FPCraters = { create, bake, KINDS, prepareSlice(ms) {
      const end = performance.now() + ms;
      while (baking2.length) {
        if (!baking2[0].prepareSlice(Math.max(0, end - performance.now()))) return false;
        baking2.shift();
      }
      return true;
    } };
})(typeof window !== 'undefined' ? window : globalThis);
