/* global Dune2 */
/**
 * Battle damage and smoke on tanks still fighting, seen from the ornithopter.
 *
 * Damaged hulls are drawn in batches of their own, in the same paint as the rest,
 * with shell strikes, scoured steel, broken plate and soot laid over it in the
 * model's own frame. Each tank's layout follows from its id and the light model of
 * its kind, so it stays put as instances are reordered and across the switch to the
 * detailed model. The strikes are those of js/fp/wounds.js, drawn larger for the air.
 *
 * Smoke and flame come from a second set of the plumes of js/fp/plume.js, retuned for
 * flight and drawn among the smoke of js/fp/effects.js. The older puffs are kept for
 * the tactical inset. Everything here is taken down on landing. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const sat = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const sm = (a, b, v) => { const k = sat((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const HULLS = 32; // damaged hulls drawn at once
  const PLUMES = 10; // plumes smoking at once
  const HULL_FAR = 230, PLUME_FAR = 260; // apparent meters
  const FROM = 0.04; // damage below this leaves no mark
  const SMOKE_FROM = 0.3;
  const STRIKES = 6, ROW = 16;
  const BASE = 1 / Math.tan((35 * Math.PI) / 180);
  // Outward normal of each face a strike can lie on: deck, right, left, front, rear.
  const FACES = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1], [0, 0, 1]];
  // Damage at which each strike appears, and the baked shape it takes.
  const AT = [0.06, 0.16, 0.27, 0.38, 0.5, 0.64];

  // The plumes of js/fp/plume.js, fuller and a little darker so they read against sand from above.
  const AIR = {
    life0: 2.3, life1: 4.4, w0: 0.4, w1: 0.7, r0: 2.1, r1: 4.3,
    tau0: 0.8, tau1: 3.0, up0: 1.7, up1: 3.2, blow: 1.25, every: 0.22,
    pale: 0.32, pale2: 0.46, dark: 0.035, dark2: 0.13, flame: 3.0, glow: 1.0,
  };

  /** How much smoke a tank that has lost `hurt` of its health gives off. */
  const smokiness = (hurt) => (hurt <= SMOKE_FROM ? 0 : Math.min(1, 0.06 + Math.pow((hurt - SMOKE_FROM) / 0.62, 1.25) * 0.94));
  /** How badly hurt a tank looks. */
  const hurtOf = (u) => {
    const h = u.hpMax > 0 ? sat(1 - u.hp / u.hpMax) : 0;
    return u.critHits ? Math.max(h, 0.75) : h;
  };

  function rng(seed) {
    let s = (Math.imul(seed | 0, 2654435761) ^ 0x85ebca6b) >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  let THREE = null, C = null, root = null, kit = null;

  // ---------- shading ----------
  // Row of ahData: 0 vent and its radius; 1 seed, strikes in use, hull height, 1 on a turret;
  // 2..7 strike center and radius; 8..13 face, shape, turn, damage at which it appears.
  const PARS = `
          uniform sampler2D ahData; uniform sampler2D ahTex; uniform float ahT;
          varying vec4 vAh; varying vec3 vAhE; varying vec3 vAhS;
          vec3 ahGlow = vec3(0.0); float ahIn = 0.0;
          vec4 ahGet(int i) { return texelFetch(ahData, ivec2(i, int(vAh.x + 0.5)), 0); }
          vec3 ahAt(vec2 p, float c, float low, float lod) {
            vec2 o = vec2(mod(c, 4.0), 3.0 - floor(c / 4.0) - low * 2.0);
            return textureLod(ahTex, (o + clamp(p * 0.5 + 0.5, 0.015, 0.985)) * 0.25, lod).rgb;
          }
          vec3 ahFace(float f) { return f < 0.5 ? vec3(0.0, 1.0, 0.0) : f < 1.5 ? vec3(1.0, 0.0, 0.0) : f < 2.5 ? vec3(-1.0, 0.0, 0.0) : f < 3.5 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 0.0, 1.0); }`;

  const BODY = `
          if (vAh.z > 0.001 && kind != 6.0) {
            vec4 V = ahGet(0), I = ahGet(1);
            float lvl = vAh.y, fade = vAh.z, heat = vAh.w, seed = I.x * 37.0;
            float px = max(length(fwidth(vP)), 1e-4);
            float afar = smoothstep(0.03, 0.16, px);
            float fineK = 1.0 - smoothstep(0.04, 0.14, px);
            float plateK = kind < 1.5 ? 1.0 : 0.0, isMark = kind == 7.0 ? 1.0 : 0.0;
            // Insignia and the recognition band keep most of their paint.
            float keep = fade * mix(1.0, 0.35, isMark) * mix(1.0, 0.5, mark);
            vec3 E = normalize(vAhE), L = normalize(vAhS);
            vec3 q3 = vP + seed;
            float b1 = kn(q3 * 0.9) * 0.6 + kn(q3 * 2.3 + 3.0) * 0.4;
            float b2 = mix(0.5, kn(q3 * 5.5 + 11.0), 0.35 + 0.65 * fineK);
            float grain = det.r * 1.4 + det2.r * 0.8;

            float soot = 0.0, strip = 0.0, bare = 0.0, hole = 0.0, lip = 0.0, scorch = 0.0, relief = 0.0, thru = 1.0, rib = 0.0, hot = 0.0;

            // The engine deck: paint burnt off round the vent and soot drawn aft along the deck.
            float burnK = smoothstep(0.15, 0.8, lvl);
            if (burnK > 0.0 && V.w > 0.0) {
              vec3 o = (vP - V.xyz) / V.w;
              float aft = max(o.z, 0.0);
              float streak = kn(vec3(q3.x * 3.2, q3.y * 2.0, q3.z * 0.55)) - 0.5;
              float streak2 = det2.r * 1.5;
              vec3 s = vec3(o.x / (1.0 + aft * 0.35), o.y * 0.8, o.z < 0.0 ? o.z * 1.15 : o.z * 0.42);
              float reachV = 0.6 + 1.0 * burnK;
              float dv = length(s) / reachV + (b1 - 0.5) * 0.7 + streak * 0.75 + streak2 * 0.3;
              soot = (1.0 - smoothstep(0.35, 1.2, dv)) * (0.6 + 0.4 * burnK);
              float d0 = length(o * vec3(1.0, 0.9, 0.85));
              float ds = d0 / (0.5 + 0.7 * burnK) + (b1 - 0.5) * 0.6 + (b2 - 0.5) * 0.3;
              scorch = (1.0 - smoothstep(0.6, 0.95, ds)) * smoothstep(0.05, 0.45, burnK);
              // Near destruction the deck over the engine is torn open.
              float open = smoothstep(0.62, 0.8, lvl) * (1.0 - I.w);
              if (open > 0.0 && d0 < 1.2) {
                float ang = atan(o.z, o.x + 1e-4);
                float sec = (ang / 6.2832 + 0.5) * 8.0 + I.x * 8.0, si = floor(sec);
                float tear = (mix(kh(vec3(mod(si, 8.0), seed, 1.7)), kh(vec3(mod(si + 1.0, 8.0), seed, 1.7)), fract(sec)) - 0.5) * 0.24;
                float R = 0.3 * open;
                float dh = (length(o.xz * vec2(1.15, 0.85)) + tear * open + (b2 - 0.5) * 0.08) / max(R, 0.02);
                float on = (1.0 - smoothstep(0.35, 0.7, abs(o.y))) * smoothstep(0.2, 0.6, N0.y) * plateK;
                float aa = clamp(px / (V.w * max(R, 0.05)), 0.03, 0.4);
                hole = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, dh)) * on * open;
                lip = (1.0 - smoothstep(1.0, 1.25 + aa, dh)) * on * open * 0.7;
                vec2 par = -E.xz / max(E.y, 0.4) * 0.12;
                float back = length((o.xz + par) * vec2(1.15, 0.85)) / max(R, 0.02);
                thru = smoothstep(1.05, 0.8, back + tear / max(R, 0.02));
                vec2 m = (o.xz + par * 1.5) / max(R, 0.05);
                rib = 1.0 - smoothstep(0.08, 0.12 + aa, abs(m.y - 0.25 + m.x * 0.3));
                hot = heat;
                relief = dot(normalize(o.xz + 1e-4), L.xz) * (1.0 - smoothstep(1.0, 2.2, dh)) * on * open * 0.5;
              }
            }

            for (int i = 0; i < ${STRIKES}; i++) {
              if (float(i) >= I.y) break;
              vec4 A = ahGet(2 + i), B = ahGet(8 + i);
              float on = smoothstep(B.w - 0.05, B.w + 0.03, lvl);
              if (on <= 0.0) break;
              vec3 q = (vP - A.xyz) / A.w;
              if (dot(q, q) > 3.2) continue;
              vec3 F = ahFace(B.x);
              bool top = B.x < 0.5;
              vec3 T = top ? vec3(1.0, 0.0, 0.0) : vec3(F.z, 0.0, -F.x);
              vec3 U = top ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
              float off = dot(q, F), face = dot(N0, F);
              float reach = (1.0 - smoothstep(0.5, 1.1, abs(off))) * smoothstep(-0.4, 0.2, face) * on;
              if (reach <= 0.0) continue;
              vec2 p0 = vec2(dot(q, T), dot(q, U));
              float c = floor(B.y + 0.5), heavy = smoothstep(0.3, 0.7, B.w);
              // Soot trails aft over the deck and climbs the sides.
              if (p0.y > -0.3 && abs(p0.x) < 1.2) {
                float wid = 0.3 + 0.2 * max(p0.y, 0.0);
                float run = kn(vec3(p0.x * 5.0 + float(i) * 7.0, p0.y * 0.9, seed)) - 0.5;
                float pl = (1.0 - smoothstep(wid * 0.2, wid * 1.5, abs(p0.x) + run * 0.35)) * smoothstep(-0.3, 0.2, p0.y);
                pl *= (1.0 - smoothstep(0.4, 1.2 + heavy * 0.5, p0.y + run * 0.8 + (b1 - 0.5) * 0.5)) * (1.0 - smoothstep(1.5, 1.78, length(q)));
                soot = max(soot, pl * (0.5 + 0.4 * heavy) * reach);
              }
              float cs = cos(B.z), sn = sin(B.z);
              mat2 R2 = mat2(cs, sn, -sn, cs);
              vec2 p = R2 * p0;
              float aa = clamp(px / A.w, 0.003, 0.3), lod = clamp(log2(aa * 128.0), 0.0, 4.5);
              vec2 ps = p * 0.66;
              if (dot(ps, ps) < 1.0) soot = max(soot, min(1.0, ahAt(ps, c, 0.0, max(lod - 0.5, 0.0)).b * 1.5) * reach * (0.8 + 0.2 * heavy) * (1.0 - smoothstep(0.7, 1.0, dot(ps, ps))));
              // The break itself is drawn larger against its soot than in the tank view.
              vec2 pc = p * 0.7;
              if (abs(pc.x) >= 1.0 || abs(pc.y) >= 1.0) continue;
              float lc = max(lod - 0.5, 0.0);
              vec3 M = ahAt(pc, c, 0.0, lc), N = ahAt(pc, c, 1.0, lc);
              float flat_ = reach * smoothstep(0.25, 0.6, face) * (1.0 - smoothstep(0.35, 0.75, abs(off)));
              strip = max(strip, M.g * reach * smoothstep(-0.1, 0.4, face) * (1.0 - smoothstep(0.2, 0.5, length(pc) + (b2 - 0.5) * 0.2)));
              bare = max(bare, N.b * flat_);
              vec2 tl = ((N.rg - 0.5) * 2.0) * R2;
              vec2 l2 = vec2(dot(L, T), dot(L, U));
              relief += (dot(tl, l2) * 1.3 + (top ? 0.0 : tl.y * 0.4)) * flat_;
              float lim = c > 5.5 ? 0.25 : 0.17;
              float e = min(0.04 + aa * 1.5, 0.14), th = 0.5 - afar * 0.1;
              float o = smoothstep(th - e, th + e, M.r) * (1.0 - smoothstep(lim, lim + 0.06, length(pc))) * flat_ * plateK * step(1.5, c);
              lip = max(lip, smoothstep(0.36, 0.48, M.r) * 0.6 * flat_ * plateK * step(1.5, c) * (1.0 - smoothstep(lim, lim + 0.1, length(pc))));
              if (o > hole) {
                hole = o;
                vec2 ray = R2 * (-vec2(dot(E, T), dot(E, U)) / max(dot(E, F), 0.4));
                float back = ahAt(pc + ray * 0.05, c, 0.0, lc).r;
                thru = smoothstep(th, th + 0.1, min(back, M.r - 0.02));
                vec2 m = pc + ray * 0.1;
                rib = c > 5.5 ? 1.0 - smoothstep(0.012, 0.02 + aa * 0.6, abs(m.y + m.x * 0.4 - 0.04)) : 0.0;
                hot = c > 5.5 ? heat * 0.35 : 0.0;
              }
            }

                        float metal = keep * (kind < 3.5 ? 1.0 : 0.4) * (1.0 - isMark);
            // Paint browned by heat, then burnt to oxide and grey ash.
            col = mix(col, col * vec3(0.72, 0.58, 0.48), smoothstep(0.05, 0.6, soot) * 0.7 * keep);
            float sc = scorch * metal;
            vec3 oxide = mix(vec3(0.07, 0.05, 0.04), vec3(0.2, 0.105, 0.06), smoothstep(0.35, 0.68, b1 + det2.r));
            oxide = mix(oxide, vec3(0.24, 0.225, 0.205), smoothstep(0.5, 0.7, b2 * 0.5 + kn(q3 * 1.7) * 0.5) * 0.7 * up);
            col = mix(col, oxide * max(0.4, 1.0 + grain), sc * 0.85);
            kR = mix(kR, 0.9, sc); kM *= 1.0 - sc;
            // Paint scoured off round a strike.
            float sp = smoothstep(0.3 - afar * 0.2, 0.7 + afar * 0.2, strip + (b2 - 0.5) * 0.3 + det.r * 0.5) * metal * plateK;
            vec3 scoured = mix(vec3(0.19, 0.17, 0.15), vec3(0.17, 0.1, 0.06), clamp(b1 * 1.8 - 0.3 + det2.r * 2.0, 0.0, 1.0)) * max(0.5, 1.0 + grain);
            col = mix(col, scoured * (1.0 + afar * 0.3), sp * 0.8);
            kR = mix(kR, 0.65, sp); kM = mix(kM, 0.2, sp);
            float sk = clamp(soot * (0.8 + (b2 - 0.5) * 0.6 + det2.r * 0.6), 0.0, 1.0) * keep * mix(0.92, 0.5, max(sp, sc * 0.8));
            col = mix(col, vec3(0.014, 0.0125, 0.012) * max(0.3, 1.0 + grain) + col * 0.05, sk);
            kR = mix(kR, 0.95, sk); kM *= 1.0 - sk; kO *= 1.0 - sk * 0.35;
            // Fresh steel where the plate was scored or torn.
            float st = clamp(max(bare * (0.9 + afar * 0.5), lip * 0.8), 0.0, 1.0) * metal;
            col = mix(col, vec3(0.24, 0.225, 0.21) * max(0.6, 1.0 + grain * 0.7), st * 0.7);
            kR = mix(kR, 0.55, st); kM = mix(kM, 0.3, st);
            col *= clamp(1.0 + relief * keep, 0.55, 1.6);
            float ho = hole * fade;
            vec3 inside = mix(vec3(0.008, 0.007, 0.006), vec3(0.03, 0.025, 0.02), b2);
            inside = mix(inside, vec3(0.06, 0.052, 0.045), rib);
            col = mix(col, mix(vec3(0.12, 0.11, 0.1), inside, thru), ho);
            kR = mix(kR, 1.0, ho); kM *= 1.0 - ho; kN *= 1.0 - max(ho, sp * 0.5); kO *= 1.0 - ho * 0.7;
            ahIn = ho;
            if (hot > 0.01 && ho > 0.0) {
              float em = smoothstep(0.5, 0.9, kn(vec3(vP * 6.0 + vec3(0.0, -ahT * 0.8, 0.0))) * 0.7 + b2 * 0.3);
              ahGlow = mix(vec3(0.5, 0.07, 0.01), vec3(1.2, 0.32, 0.05), em) * (0.12 + em) * hot * ho * thru * (1.0 - rib * 0.8);
            }
          }`;

  const VARY = 'varying vec4 vAh; varying vec3 vAhE; varying vec3 vAhS;';
  const BURNT = /if \(burnt > 0\.5\) \{[\s\S]*?kR = 0\.85; kM = 0\.15;\s*\}/;

  /** A twin of a live batch's material, sharing its paint, that also carries damage. */
  function hurtMaterial(live) {
    const m = live.clone();
    m.onBeforeCompile = (sh, r) => {
      live.onBeforeCompile(sh, r);
      sh.uniforms.ahData = kit.data; sh.uniforms.ahTex = kit.tex; sh.uniforms.ahT = kit.clock; sh.uniforms.ahSun = kit.sun;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aHurt; uniform vec3 ahSun; ' + VARY)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vAh = aHurt;
          vAhE = (cameraPosition - (instanceMatrix * vec4(position, 1.0)).xyz) * mat3(instanceMatrix);
          vAhS = ahSun * mat3(instanceMatrix);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + PARS)
        .replace(BURNT, () => BODY)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += ahGlow;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.directSpecular *= 1.0 - ahIn; reflectedLight.directDiffuse *= 1.0 - ahIn * 0.6;');
    };
    m.customProgramCacheKey = live.userData && live.userData.airGather ? () => 'air-hurt-gather' : () => 'air-hurt';
    return m;
  }

  // ---------- where a model can be struck ----------
  const CELL = 0.25;
  /** The outermost surface of a model seen from each face, on a coarse grid. */
  function survey(geo) {
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox, lo = [bb.min.x, bb.min.y, bb.min.z], hi = [bb.max.x, bb.max.y, bb.max.z];
    const P = geo.attributes.position.array, S = geo.attributes.surf ? geo.attributes.surf.array : null;
    const I = geo.index ? geo.index.array : null, n = I ? I.length : P.length / 3;
    // Per face: depth axis and sign, then the two axes across it.
    const AX = [[1, 1, 0, 2], [0, 1, 2, 1], [0, -1, 2, 1], [2, -1, 0, 1], [2, 1, 0, 1]];
    const G = AX.map(([d, sg, a, b], f) => {
      const na = Math.max(1, Math.ceil((hi[a] - lo[a]) / CELL)), nb = Math.max(1, Math.ceil((hi[b] - lo[b]) / CELL));
      return { f, d, sg, a, b, na, nb, dep: new Float32Array(na * nb).fill(-1e9), kind: new Uint8Array(na * nb).fill(9) };
    });
    for (let i = 0; i < n; i += 3) {
      const i0 = I ? I[i] : i, i1 = I ? I[i + 1] : i + 1, i2 = I ? I[i + 2] : i + 2;
      const o0 = i0 * 3, o1 = i1 * 3, o2 = i2 * 3, kind = S ? Math.round(S[i0 * 4]) : 0;
      for (const g of G) {
        const a0 = P[o0 + g.a], b0 = P[o0 + g.b], a1 = P[o1 + g.a] - a0, b1 = P[o1 + g.b] - b0, a2 = P[o2 + g.a] - a0, b2 = P[o2 + g.b] - b0;
        const det = a1 * b2 - a2 * b1;
        if (Math.abs(det) < 1e-5) continue;
        const x0 = Math.max(0, Math.floor((a0 + Math.min(0, a1, a2) - lo[g.a]) / CELL)), x1 = Math.min(g.na - 1, Math.floor((a0 + Math.max(0, a1, a2) - lo[g.a]) / CELL));
        const y0 = Math.max(0, Math.floor((b0 + Math.min(0, b1, b2) - lo[g.b]) / CELL)), y1 = Math.min(g.nb - 1, Math.floor((b0 + Math.max(0, b1, b2) - lo[g.b]) / CELL));
        const d0 = P[o0 + g.d], d1 = P[o1 + g.d] - d0, d2 = P[o2 + g.d] - d0;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const pa = lo[g.a] + (x + 0.5) * CELL - a0, pb = lo[g.b] + (y + 0.5) * CELL - b0;
          const u = (pa * b2 - a2 * pb) / det, v = (a1 * pb - pa * b1) / det;
          if (u < -0.01 || v < -0.01 || u + v > 1.01) continue;
          const dep = (d0 + u * d1 + v * d2) * g.sg, k = y * g.na + x;
          if (dep > g.dep[k]) { g.dep[k] = dep; g.kind[k] = kind; }
        }
      }
    }
    const at = (g, x, y) => { const p = [0, 0, 0]; p[g.a] = lo[g.a] + (x + 0.5) * CELL; p[g.b] = lo[g.b] + (y + 0.5) * CELL; p[g.d] = g.dep[y * g.na + x] * g.sg; return p; };
    const cell = (g, a, b) => clamp(Math.floor((b - lo[g.b]) / CELL), 0, g.nb - 1) * g.na + clamp(Math.floor((a - lo[g.a]) / CELL), 0, g.na - 1);
    /** Spots on sound plate, each with the radius of clear plate round it. */
    const spots = (f, ok) => {
      const g = G[f], out = [];
      const good = (x, y, dep, tol) => x >= 0 && y >= 0 && x < g.na && y < g.nb && g.kind[y * g.na + x] < 2 && Math.abs(g.dep[y * g.na + x] - dep) < tol;
      for (let y = 0; y < g.nb; y++) for (let x = 0; x < g.na; x++) {
        const k = y * g.na + x;
        if (g.kind[k] > 1) continue;
        const p = at(g, x, y);
        if (ok && !ok(p)) continue;
        let r = 0;
        for (let s = 1; s <= 4; s++) {
          const tol = 0.12 + s * 0.12, dep = g.dep[k];
          if (!(good(x + s, y, dep, tol) && good(x - s, y, dep, tol) && good(x, y + s, dep, tol) && good(x, y - s, dep, tol))) break;
          r = s;
        }
        if (r >= 1) out.push({ p, f, room: (r + 0.5) * CELL });
      }
      return out;
    };
    const deck = (x, z, fall) => { const y = G[0].dep[cell(G[0], x, z)]; return y > lo[1] + 0.2 ? y : fall; };
    return { spots, deck, lo, hi };
  }

  // ---------- batches ----------
  function batch(geo, mat, cap) {
    const g = new THREE.BufferGeometry();
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    if (geo.index) g.setIndex(geo.index);
    g.setDrawRange(geo.drawRange.start, geo.drawRange.count);
    const A = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aHurt', A);
    const m = new THREE.InstancedMesh(g, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = m.receiveShadow = true;
    m.count = 0; m.visible = false;
    const cut = geo.userData && geo.userData.split;
    if (cut) { m.onBeforeShadow = () => g.setDrawRange(cut[0], cut[1]); m.onAfterShadow = () => g.setDrawRange(0, cut[0]); }
    root.add(m);
    const B = {
      m, n: 0, A, row: 0,
      add(m4, col) {
        if (B.n >= cap) return;
        const i = B.n++, R = C.cur;
        m4.toArray(m.instanceMatrix.array, i * 16);
        const c = m.instanceColor.array; c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
        const a = A.array; a[i * 4] = R.slot * 2 + B.row; a[i * 4 + 1] = R.lvl; a[i * 4 + 2] = R.fade * R.far; a[i * 4 + 3] = R.heat;
      },
      end() {
        m.count = B.n; m.visible = B.n > 0;
        if (B.n) {
          for (const a of [m.instanceMatrix, m.instanceColor, A]) { a.clearUpdateRanges(); a.addUpdateRange(0, B.n * a.itemSize); a.needsUpdate = true; }
          kit.used.push(B);
        }
        B.n = 0;
      },
    };
    return D.AirPaint ? D.AirPaint.batch(B, g, mat, cap) : B;
  }

  function batches(parts, mats, cap) {
    return parts.map((p, i) => { const b = batch(p.geo, mats[i], cap); b.row = i ? 1 : 0; if (b.ap) b.ap.i = i; if (p.gear) p.gear(b, cap); return b; });
  }

  function kindOf(K) {
    let B = kit.kinds.get(K);
    if (B) return B;
    if (K.airTank) { B = D.AirTanks.derive(K, kindOf(K.airTank), batches, HULLS, true); kit.kinds.set(K, B); return B; }
    const I = K.info, L = I.len || 6, H = I.height || 2.8, half = I.half || 1.5;
    const S = survey(K.parts[0].gear ? K.parts[0].gear.survey : K.parts[0].geo);
    const tur = K.parts[1] ? K.tree.children[K.parts[1].path[0]].position : null;
    let marks = [];
    try { marks = K.marks ? K.marks().map((s) => ({ p: [s.m.elements[12], s.m.elements[13], s.m.elements[14]], r: Math.max(s.w, s.h) * 0.5, host: s.host })) : []; } catch (e) { marks = []; }
    const clear = (p, host) => !marks.some((s) => (s.host ? 1 : 0) === host && Math.hypot(s.p[0] - p[0], s.p[1] - p[1], s.p[2] - p[2]) < s.r + 0.35);
    const size = clamp(0.85 + L * 0.1, 1.15, 1.85);
    // The vent over the engine, where the smoke leaves.
    let vz = L * 0.26;
    if (tur && Math.abs(tur.z - vz) < 1.4) vz = Math.min(L * 0.36, tur.z + 1.6);
    const top = S.spots(0, (p) => p[1] > H * 0.35 && (!tur || Math.hypot(p[0] - tur.x, p[2] - tur.z) > 1.3));
    let vent = [0, S.deck(0, vz, H * 0.75), vz], best = 1e9;
    const live = K.parts[0].batch.mesh.material, band = live.userData && live.userData.sideBand;
    for (const s of top) {
      // Keep clear of the recognition band, so the side still reads.
      const onBand = band && Math.abs(s.p[2] - band.x) < 0.9 ? 1.5 : 0;
      const d = Math.hypot(s.p[0] * 1.5, s.p[2] - vz) - s.room * 1.5 + onBand;
      if (d < best) { best = d; vent = s.p.slice(); }
    }
    const sides = [];
    for (let f = 1; f < 5; f++) sides.push(...S.spots(f, (p) => p[1] > H * (f < 3 ? 0.35 : 0.3) && clear(p, 0)));
    B = { K, L, H, half, size, vent, top: top.filter((s) => clear(s.p, 0)), sides, tur: null, parts: null, near: null };
    B.vr = clamp(Math.min(half, L * 0.25) * 0.85, 0.8, 1.6);
    if (tur) {
      const T = survey(K.parts[1].geo), th = T.hi[1];
      const list = T.spots(0, (p) => p[1] > th * 0.5 && clear(p, 1));
      for (let f = 1; f < 5; f++) list.push(...T.spots(f, (p) => p[1] > 0.25 && clear(p, 1)));
      B.tur = { list, vent: [0, T.deck(0, 0.3, th * 0.8), 0.3], th };
    }
    B.mats = K.parts.map((p) => hurtMaterial(p.batch.mesh.material));
    B.parts = batches(K.parts, B.mats, HULLS);
    kit.kinds.set(K, B);
    return B;
  }

  /** One tank's strikes, the same whenever it is seen. */
  function layout(B, id) {
    const r = rng(id * 131 + 17), out = [];
    const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const pick = (list, taken, apart, want) => {
      let best = null, bs = -1e9;
      for (let t = 0; t < 24 && list.length; t++) {
        const s = list[Math.floor(r() * list.length)];
        let d = 9;
        for (const q of taken) d = Math.min(d, gap(q.p, s.p));
        if (d < apart * 0.6) continue;
        const sc = Math.min(s.room, want) * 2 + Math.min(d, apart * 1.5) * 0.5 + r() * 0.6;
        if (sc > bs) { bs = sc; best = s; }
      }
      return best;
    };
    const shape = (i, room) => {
      if (i === 0) return r() < 0.5 ? 4 : 2;
      if (i >= 4 && room >= 0.6) return 6 + (i & 1);
      if (i === 1 && r() < 0.4) return 1;
      return 2 + Math.floor(r() * 4);
    };
    const make = (s, i, at, size) => {
      const c = shape(i, s.room);
      // An opening reaches about 0.4 of the radius at its widest.
      const R = clamp(s.room / (c > 5 ? 0.38 : 0.28), size * 0.7, size * (c > 5 ? 1.2 : 1.1));
      return { p: s.p, f: s.f, c, R, at, turn: s.f === 0 ? r() * TAU : (r() - 0.5) * 1.2 };
    };
    const taken = [{ p: B.vent }];
    const order = r() < 0.5 ? [0, 1, 0, 1, 0, 1] : [0, 0, 1, 1, 1, 0];
    for (let i = 0; i < STRIKES; i++) {
      const first = order[i] ? B.sides : B.top, other = order[i] ? B.top : B.sides, want = i >= 4 ? 0.9 : 0.6;
      const s = pick(first, taken, B.size * 1.1, want) || pick(other, taken, B.size * 1.1, want) || pick(first.concat(other), taken, B.size * 0.6, want);
      if (!s) break;
      const w = make(s, i, AT[i], B.size);
      out.push(w); taken.push(w);
    }
    const tur = [];
    if (B.tur) for (let i = 0; i < 2; i++) {
      const s = pick(B.tur.list, tur, 0.9, 0.5);
      if (s) tur.push(make(s, 2 + i, 0.25 + i * 0.25, 0.9));
    }
    return { seed: r(), hull: out, tur };
  }

  function write(R) {
    const a = kit.data.value.image.data, B = R.B, Y = R.lay;
    const row = (n, vent, vr, list, H, isTur) => {
      const o = (R.slot * 2 + n) * ROW * 4;
      a.fill(0, o, o + ROW * 4);
      a.set([vent[0], vent[1], vent[2], vr, Y.seed, list.length, H, isTur], o);
      list.forEach((w, i) => { a.set([w.p[0], w.p[1], w.p[2], w.R], o + 8 + i * 4); a.set([w.f, w.c, w.turn, w.at], o + 32 + i * 4); });
    };
    row(0, B.vent, B.vr, Y.hull, B.H, 0);
    if (B.tur) row(1, B.tur.vent, 0.8, Y.tur, B.tur.th, 1); else row(1, [0, -50, 0], 0, [], 1, 1);
    kit.data.value.needsUpdate = true;
  }

  // ---------- choosing ----------
  const apparent = (p) => {
    const c = C.camera.position, e = C.camera.projectionMatrix && C.camera.projectionMatrix.elements;
    return Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) / (e ? Math.max(1, e[5] / BASE) : 1);
  };

  function record(v, o, crowd) {
    const u = v.u;
    let R = C.tanks.get(u.id);
    if (R && R.o === o && R.K !== crowd.K && (R.K.airTank || crowd.K.airTank) && D.AirTanks.bare(R.K) === D.AirTanks.bare(crowd.K)) { R.K = crowd.K; if (R.B) R.B = kindOf(R.K); }
    if (R && (R.o !== o || R.K !== crowd.K)) { if (R.slot >= 0) release(R); drop(R); R = null; }
    if (!R) {
      R = { id: u.id, v, o, K: crowd.K, B: null, lay: null, slot: -1, lvl: hurtOf(u), fade: 0, far: 1, heat: 0, d: 0, seen: -9, want: false, smoke: false, W: null };
      C.tanks.set(u.id, R);
    }
    return R;
  }

  function drop(R) {
    if (R.slot >= 0) { C.free.push(R.slot); R.slot = -1; }
    if (R.W) { R.W.obj.wounds = null; R.W = null; }
    C.tanks.delete(R.id);
  }

  /** Called for each living hull drawn in flight. Returns the batches to draw it in, or null. */
  function take(v, o, crowd, N, dt) {
    if (!C || api.off || api.broken || !v.u || !crowd.K) return null;
    const hurt = hurtOf(v.u);
    if (hurt < FROM && !C.tanks.has(v.u.id)) return null;
    try {
      const R = record(v, o, crowd);
      dt = Math.max(0, dt || 0);
      const back = C.frame - R.seen > 2;
      R.seen = C.frame; R.hurt = hurt; R.d = apparent(o.position); R.held = !!(v.aloft || v.held);
      // A hit shows at once; repairs wear the damage away.
      if (back) R.lvl = hurt;
      else R.lvl = hurt > R.lvl ? Math.min(hurt, R.lvl + dt * 4) : Math.max(hurt, R.lvl - dt * 1.2);
      R.heat = sm(0.72, 0.92, R.lvl);
      if (back) {
        // Coming into view already damaged: no fading in.
        R.want = R.d < HULL_FAR && hurt >= FROM && C.free.length > 0 && C.held < HULLS;
        R.smoke = smokiness(hurt) > 0 && !v.u.critHits && R.d < PLUME_FAR && C.smoking < PLUMES;
        if (R.smoke) C.smoking++;
        if (R.want && R.slot < 0) grant(R);
        R.fade = R.want ? 1 : 0;
      }
      R.far = 1 - sm(HULL_FAR * 0.75, HULL_FAR, R.d);
      if (R.want && R.slot < 0) grant(R);
      if (R.slot < 0) return null;
      if (!back) R.fade = clamp(R.fade + (R.want ? dt * 2.5 : -dt * 2), 0, 1);
      if (!R.want && (R.fade <= 0 || R.lvl < FROM * 0.5)) { release(R); return null; }
      const B = R.B;
      if (N && !B.near) B.near = B.airNear ? B.airNear(N) : batches(N.parts, B.mats, 12);
      const parts = N ? B.near : B.parts;
      if (api.plain || parts[0].n >= parts[0].m.instanceMatrix.count) return null;
      C.cur = R;
      for (const b of parts) if (!b.n) kit.live.push(b);
      C.drawn++;
      return parts;
    } catch (e) { fail(e); return null; }
  }

  function grant(R) {
    if (!C.free.length) { R.want = false; return; }
    if (!R.B) { R.B = kindOf(R.K); R.lay = layout(R.B, R.id); }
    R.slot = C.free.pop(); C.held++;
    write(R);
  }
  function release(R) { if (R.slot >= 0) { C.free.push(R.slot); R.slot = -1; C.held--; } R.fade = 0; }

  /** Share out the budgets, nearest and worst hurt first, favoring those already shown. */
  function choose() {
    const list = [];
    for (const R of C.tanks.values()) {
      if (R.seen !== C.frame) {
        if (R.slot >= 0) release(R);
        R.want = R.smoke = false;
        if (C.frame - R.seen > 600 || R.v.u.hp <= 0) drop(R);
        continue;
      }
      list.push(R);
    }
    list.sort((a, b) => (a.d * (a.want ? 0.8 : 1) - a.hurt * 30) - (b.d * (b.want ? 0.8 : 1) - b.hurt * 30));
    let n = 0;
    for (const R of list) {
      R.want = R.hurt >= FROM && R.d < HULL_FAR && n < HULLS;
      if (R.want) n++;
    }
    list.sort((a, b) => (a.d * (a.smoke ? 0.75 : 1) - a.hurt * 80) - (b.d * (b.smoke ? 0.75 : 1) - b.hurt * 80));
    n = 0;
    for (const R of list) {
      R.smoke = smokiness(R.hurt) > 0 && !R.v.u.critHits && !R.held && R.d < PLUME_FAR * (R.smoke ? 1.05 : 1) && n < PLUMES;
      if (R.smoke) n++;
    }
    C.smoking = n;
  }

  // ---------- smoke ----------
  function feed(R) {
    const P = C.plume;
    if (!R.B) { R.B = kindOf(R.K); R.lay = layout(R.B, R.id); }
    if (!R.W) {
      const obj = { position: { x: 0, y: 0, z: 0 }, rotation: { y: 0 }, userData: R.o.userData };
      R.W = { obj, R: { gear: [], hull: [] }, at: [0, 0, 0], sc: clamp(0.7 + R.B.L * 0.06, 0.9, 1.25) };
      obj.wounds = R.W;
    }
    const W = R.W, e = R.o.matrixWorld.elements, a = R.B.vent;
    W.at[0] = e[0] * a[0] + e[4] * a[1] + e[8] * a[2];
    W.at[1] = e[1] * a[0] + e[5] * a[1] + e[9] * a[2];
    W.at[2] = e[2] * a[0] + e[6] * a[1] + e[10] * a[2];
    const q = W.obj.position; q.x = e[12]; q.y = e[13]; q.z = e[14];
    P.feed(W, R.v, smokiness(R.hurt));
  }

  function smokeHost() {
    const out = [];
    const H = {
      out,
      update(dt, cam, into) {
        if (!C || !C.plume) return;
        const P = C.plume;
        dt = Math.max(0, dt || 0);
        for (const R of C.tanks.values()) if (R.smoke && R.seen === C.frame - 1) feed(R);
        H.old = api.plain;
        if (!P.busy) { C.cards = 0; return; }
        out.length = 0;
        P.update(dt, cam);
        if (api.plain) return;
        // In a crowded sky each plume gives way a little, so the battle stays readable.
        const many = sm(3, PLUMES, C.smoking), busy = 1 - H.budget();
        const thin = (1 - 0.4 * many) * (1 - 0.3 * busy);
        C.thin += (thin - C.thin) * Math.min(1, dt * 1.5);
        const e = C.camera.projectionMatrix && C.camera.projectionMatrix.elements, zoom = e ? Math.max(1, e[5] / BASE) : 1;
        for (const c of out) {
          const dist = Math.sqrt(c.key), far = dist / zoom;
          const k = 1 - sm(PLUME_FAR * 0.75, PLUME_FAR * 1.05, far);
          if (k <= 0.01) continue;
          const grow = (1 + clamp((far - 70) / 400, 0, 0.3)) * (0.7 + 0.3 * C.thin);
          c.aloft = true;
          if (c.fire) {
            c.a *= k; c.w *= grow * 1.1; c.h *= grow;
            c.heat *= 0.88; c.pull = 1.8; c.veil = 0.8;
            const d = Math.max(0, dist - 3); c.key = d * d;
          } else {
            // Keep billows full rather than drawn out into strings.
            const most = c.W * 1.45;
            if (c.L > most) { c.a *= Math.min(1.6, c.L / most); c.L = most; }
            c.W *= grow; c.L *= grow;
            // Billows roll further off the path, so a trail keeps an uneven outline.
            const roll = c.W * 0.22 * sm(0.05, 0.5, c.age);
            c.x += c.ox * roll; c.y += c.oy * roll; c.z += c.oz * roll;
            c.a *= k * C.thin;
            c.tear = Math.min(1, c.tear + 0.15);
            c.pull += 0.6;
          }
          into.push(c);
        }
        C.cards = out.length;
      },
      clear() { if (C && C.plume) { C.plume.clear(); C.cards = 0; } },
    };
    return H;
  }

  // ---------- setting up ----------
  let warned = false;
  function fail(e) {
    if (!warned) { warned = true; console.warn('air damage skipped', e); }
    api.broken = true;
  }

  function build() {
    root = new THREE.Group();
    root.name = 'air-hurt';
    const t = new THREE.DataTexture(new Float32Array(ROW * HULLS * 2 * 4), ROW, HULLS * 2, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    const T = D.FPAssets.tex;
    kit = { kinds: new Map(), live: [], used: [], data: { value: t }, tex: { value: T.ww1strike.arm }, clock: { value: 0 }, sun: { value: new THREE.Vector3(0, 1, 0) } };
    // A stand-in drawn once with nothing to show, so that the first hit compiles no shader.
    const g = new THREE.BufferGeometry();
    for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['surf', 4], ['occ', 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(n * 3), n));
    const live = D.FPArmor.material({ side: { col: new THREE.Color(1, 1, 1), band: [0, 0, 0, 0] } });
    const probe = batch(g, hurtMaterial(live), 1).m;
    probe.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    probe.count = 1;
    probe.onAfterRender = (r, sc) => { if (!(D.FPPrelink && D.FPPrelink.walking) && !sc.overrideMaterial) probe.visible = false; };
    kit.probe = probe;
  }

  function flush() {
    for (const b of kit.used) { b.m.count = 0; b.m.visible = false; }
    kit.used.length = 0;
    for (const b of kit.live) b.end();
    kit.live.length = 0;
  }

  function prepare() {
    if (!C.units) return;
    C.seeking = false;
    for (const v of C.units.values()) {
      let K = v.obj && v.obj.crowd && v.obj.crowd.K;
      if (K && D.AirGather) K = D.AirGather.ready(K) || K;
      if (K && !kit.kinds.has(K)) {
        // Finding where its numbers go is most of the work, so that is spread over several frames.
        if (K.marksAhead && !K.marksAhead(1.5)) { C.seeking = true; return; }
        kindOf(K); return;
      }
    }
  }

  const api = {
    off: false, broken: false, take, smokiness, hurtOf, layout, survey, HULLS, PLUMES, AIR, AT,
    enter(three, ctx) {
      THREE = three;
      if (C) api.leave();
      try {
        const T = D.FPAssets && D.FPAssets.tex;
        if (!T || !T.ww1strike || !T.ww1strike.arm) return;
        if (!kit) build();
        api.broken = false;
        C = Object.assign({ tanks: new Map(), free: [], frame: 0, held: 0, smoking: 0, drawn: 0, shown: 0, cards: 0, thin: 1, cur: null, plume: null, host: null }, ctx);
        for (let i = HULLS - 1; i >= 0; i--) C.free.push(i);
        kit.probe.visible = true;
        root.visible = !api.off;
        C.scene.add(root);
        const H = smokeHost();
        if (D.FPPlume && C.fx && C.fx.airPlume && C.fx.airPlume(H)) {
          C.host = H;
          C.plume = D.FPPlume.create({ wind: H.wind, budget: () => 0.4 + 0.6 * H.budget(), out: H.out, T: AIR, most: 360, share: 6, reach: 1.8 });
        }
      } catch (e) { fail(e); api.leave(); }
    },
    /** Marks a living tank's older smoke, which is then kept for the inset alone. */
    tag() { return C && C.host && !api.off && !api.broken ? C.host : undefined; },
    update(dt) {
      if (!C) return;
      dt = Math.max(0, dt || 0);
      kit.clock.value = (kit.clock.value + dt) % 1000;
      if (C.dir) kit.sun.value.copy(C.dir);
      flush();
      C.shown = C.drawn; C.drawn = 0;
      if (api.broken) return;
      try {
        choose();
        C.frame++;
        if (C.frame % 5 === 0 || (C.seeking && C.frame > 5)) prepare();
      } catch (e) { fail(e); }
    },
    leave() {
      if (!C) return;
      if (C.host) { C.fx.airPlume(null); C.plume.clear(); }
      for (const R of [...C.tanks.values()]) drop(R);
      for (const b of kit.live) b.n = 0;
      kit.live.length = 0;
      flush();
      root.removeFromParent();
      C = null;
    },
    stats() { return C ? { hulls: C.shown, held: C.held, plumes: C.smoking, cards: C.cards, thin: +C.thin.toFixed(2), kinds: kit.kinds.size, broken: api.broken } : {}; },
    tanks: () => (C ? C.tanks : null),
    /** The batches of either model for the hull just taken, and the stand-in that warms their shader. */
    side(N) {
      if (N === undefined && C && C.cur && C.cur.K.airTank) return D.AirTanks.hurtBare(kindOf(C.cur.K.airTank), batches, C.cur.K);
      const B = C && C.cur && C.cur.B;
      if (!B) return null;
      if (N && !B.near) B.near = B.airNear ? B.airNear(N) : batches(N.parts, B.mats, 12);
      return N ? B.near : B.parts;
    },
    /** The stand-in of the first frame of a flight, or the hull of K, made ahead of it. */
    probeAhead(three, K) {
      const T = D.FPAssets && D.FPAssets.tex;
      if (!T || !T.ww1strike || !T.ww1strike.arm) return null;
      THREE = THREE || three;
      if (!kit) try { build(); } catch (e) { kit = root = null; throw e; }
      return K ? kindOf(K).parts[0].m : kit.probe;
    },
    probe: () => (C && kit ? kit.probe : null),
    sample: (K) => (C && kit ? kindOf(K).parts[0].m : null),
    /** For comparison: `plain` draws the older look while both kinds of smoke go on. */
    plain: false,
    toggle(on) {
      api.off = !on;
      if (root) root.visible = on;
      if (C && !on) { for (const R of [...C.tanks.values()]) drop(R); C.held = C.smoking = 0; if (C.plume) C.plume.clear(); }
    },
  };
  D.AirHurt = api;
})(typeof window !== 'undefined' ? window : globalThis);
