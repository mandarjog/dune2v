/* global Dune2 */
/**
 * Damaged and destroyed buildings as the ornithopter sees them.
 *
 * Standing buildings: sections of roof are blown in, showing the broken edge of the
 * slab, bent rebar, joists and the dim rooms and wreckage below; sheet roofs tear
 * away over their purlins; soot streams downwind across the roof. Each building
 * carries a private copy of its scars (js/fp/scars.js) with these openings added,
 * bound per draw in the same way and drawn only by the flight's own materials
 * (js/fp/airroofs.js). Whoever borrows the building gets the shared scars back.
 *
 * Destroyed buildings break apart and leave rubble through the tank view's ruins
 * (js/fp/ruins.js), with their limits and lifetimes, kept in a group of their own
 * that no other view draws. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SCARS = 16, HOLES = 4, BASE = 0.8, T = 10;
  const REACH = 520; // metres within which a destroyed building comes down in view
  let THREE = null, C = null, root = null, probe = null;
  let live = new Set();
  const sites = new WeakMap();
  const stats = { packed: 0, fallen: 0, ms: 0, worst: 0 };
  const U = { aSun: { value: null }, aAmb: { value: null }, aDir: { value: null } };

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------- shading ----------

  const PARS = `
    uniform vec3 aSun; uniform vec3 aAmb; uniform vec3 aDir;
    float aLit = 1.0; float aLod = 0.0; float aHole = 0.0;
    vec3 aTex(vec2 uv, float k){ return textureLod(tWear, uv, clamp(aLod + log2(k), 0.0, 9.0)).rgb; }
    vec3 aGrit(vec2 uv, float k){ return textureLod(tCast, uv, clamp(aLod + log2(k), 0.0, 9.0)).rgb - 0.5; }
    float aTurn(vec2 p){ vec2 a = abs(p); float t = a.y / (a.x + a.y + 1e-5); t = p.x < 0.0 ? 2.0 - t : t; return (p.y < 0.0 ? 4.0 - t : t) * 0.25; }
    float aRing(float a, float n, float sd){
      float t = fract(a) * n, i = floor(t);
      return mix(wh(vec2(i, sd)), wh(vec2(mod(i + 1.0, n), sd)), t - i);
    }
    // How far out in a break a point lies: 1 on its rim. p in radii.
    float aShape(vec2 p, float sd, float style){
      vec2 asp = style > 0.5 && style < 1.5 ? vec2(1.2, 0.9) : style > 2.5 ? vec2(0.9, 1.15) : vec2(0.88 + 0.24 * wh(vec2(sd, 13.0)), 0.88 + 0.24 * wh(vec2(sd, 14.0)));
      vec2 q = p * asp;
      float a = aTurn(q);
      float k = 0.8 + 0.36 * aRing(a, 7.0, sd) + 0.2 * (aRing(a + 0.16, 15.0, sd + 3.0) - 0.5);
      if (style > 0.5) {
        // Sheet tears in petals along its seams.
        float t = fract(a) * 9.0, i = floor(t), w = abs(fract(t) - 0.5) * 2.0;
        k = 0.85 + 0.25 * aRing(a, 5.0, sd) + (0.1 + 0.25 * wh(vec2(i, sd + 7.0))) * (w * w - 0.3);
        return mix(length(q), max(abs(q.x), abs(q.y)) * 1.12, style > 1.5 && style < 2.5 ? 0.0 : 0.4) / k;
      }
      return mix(length(q), max(abs(q.x), abs(q.y)) * 1.1, 0.25) / k;
    }
    // Nearest broken piece: x border distance, y its number, zw from its middle.
    vec4 aCell(vec2 x){
      vec2 i = floor(x), f = fract(x), best = vec2(0.0), bo = vec2(0.0); float a = 8.0, b = 8.0;
      for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
        vec2 o = vec2(float(k), float(j));
        vec2 r = o + vec2(wh(i + o), wh(i + o + 17.3)) * 0.8 + 0.1 - f;
        float d = dot(r, r);
        if (d < a) { b = a; a = d; best = r; bo = o; } else if (d < b) b = d;
      }
      return vec4(sqrt(b) - sqrt(a), wh(i + bo + 5.1), -best);
    }
    // A bar of half width w that thins out smoothly as pixels grow.
    float aBar(float d, float w, float px){ float s = max(px * 0.7, 0.005); return (1.0 - smoothstep(w - s, w + s, abs(d))) * min(1.0, w * 2.6 / (w * 2.0 + s)); }
    // What lies under a blown-in roof. m metres from the middle, ray metres across per metre down.
    vec3 aUnder(vec2 m, vec2 ray, vec2 lray, float R, float sd, float style, float px, float ember, float clock){
      bool steel = style > 0.5;
      float deep = steel ? 4.2 : 3.2;
      vec2 room = vec2(R * 1.25 + 1.2, R * 1.1 + 1.0) + vec2(wh(vec2(sd, 31.0)), wh(vec2(sd, 32.0))) * 1.5;
      vec2 rr = vec2(abs(ray.x) < 1e-3 ? 1e-3 : ray.x, abs(ray.y) < 1e-3 ? 1e-3 : ray.y);
      vec2 tw = max((sign(rr) * room - m) / rr, 0.0);
      float t = min(deep, min(tw.x, tw.y));
      vec2 h = m + ray * t;
      bool flr = t >= deep;
      vec2 uv = flr ? h : vec2(tw.x < tw.y ? h.y : h.x, t);
      vec3 n = aTex(uv * 0.21 + sd * 0.31, 0.21);
      vec3 g = aGrit(uv * 0.35 + sd * 0.17, 0.35);
      float alb = 0.8 + (n.b - 0.5) * 0.9 + g.b * 1.2;
      vec3 tint = vec3(0.24, 0.22, 0.2);
      if (flr) {
        // Wreckage of the roof heaped on the floor.
        vec4 c = aCell(h * 1.3 + sd * 2.0 + (n.g - 0.5) * 0.5);
        float heap = 1.0 - smoothstep(R * 0.5, R * 1.3, length(h) + (n.b - 0.5) * 2.0);
        float piece = (0.55 + 0.9 * c.y) * (0.75 + 0.5 * dot(c.zw, vec2(0.6, 0.8))) * (0.45 + 0.55 * smoothstep(0.0, 0.12 + px, c.x));
        alb *= mix(0.8, piece * 1.25, heap);
        tint = mix(tint, steel ? vec3(0.2, 0.17, 0.15) : vec3(0.32, 0.3, 0.275), heap);
      } else {
        // Walls of the room, with a doorway and piers.
        float door = abs(uv.x - (wh(vec2(sd, 33.0)) - 0.5) * 3.0);
        alb *= mix(0.3, 1.0, smoothstep(0.6, 0.7, door + step(t, deep - 2.2) * 9.0));
        alb *= 1.0 + 0.35 * step(abs(fract(uv.x / 3.0 + sd) - 0.5), 0.07);
        alb *= tw.x < tw.y ? 0.8 : 1.05;
      }
      // Daylight through the opening, and the patch the sun throws in.
      float sky = exp(-dot(h, h) / (R * R * 2.0)) * exp(-t * 0.2);
      float sunIn = 1.0 - smoothstep(0.55, 0.95, aShape((h + lray * t) / R, sd, style) + (n.b - 0.5) * 0.3);
      vec3 c = tint * max(alb, 0.1) * (aAmb * (0.1 + 0.95 * sky) + aSun * sunIn * (flr ? 0.5 : 0.3));
      if (ember > 0.0) {
        float fl = aTex(h * 0.4 + sd + vec2(0.0, clock * 0.05), 0.4).b;
        float glow = smoothstep(0.5, 0.8, fl + 0.05 * sin(clock * 2.3 + sd)) * (1.0 - smoothstep(0.2, 1.0, length(h) / R)) * (flr ? 1.0 : 0.4);
        c += vec3(1.1, 0.26, 0.03) * glow * glow * ember;
      }
      // A slab or sheet hanging down into the room from one edge.
      float ang = wh(vec2(sd, 35.0)) * 6.2832;
      vec2 ax = vec2(cos(ang), sin(ang)), ay = vec2(-ax.y, ax.x);
      float slope = 0.75;
      float u0 = dot(m, ax), du = dot(ray, ax);
      float den = 1.0 - slope * du;
      float ts = slope * (u0 + R * 0.9) / max(den, 0.15);
      if (den > 0.15 && ts > 0.0 && ts < t) {
        vec2 s = m + ray * ts;
        float su = dot(s, ax) + R * 0.9, sv = dot(s, ay) - (wh(vec2(sd, 36.0)) - 0.5) * R * 0.6;
        float len = R * (0.7 + 0.5 * wh(vec2(sd, 37.0)));
        vec3 sg = aGrit(vec2(su, sv) * 0.5 + sd, 0.5);
        vec4 sk = aCell(vec2(su, sv) * 1.6 + sd);
        float e = max(abs(sv) - R * (0.36 - 0.12 * su / R) - (n.g - 0.5) * 0.5 - (sk.y - 0.5) * 0.4, su - len - (aRing(sv * 0.3, 9.0, sd) - 0.5) * 1.0 - (sk.y - 0.5) * 0.5);
        float on = (1.0 - smoothstep(-px, px, e)) * step(0.15, wh(vec2(sd, 38.0)));
        float sl = 1.0 - smoothstep(0.75, 1.0, aShape((s + lray * ts) / R, sd, style));
        vec3 sc = (steel ? vec3(0.1, 0.085, 0.075) * (0.8 + 0.3 * sin(sv * 14.0) * (1.0 - smoothstep(0.05, 0.12, px))) : vec3(0.24, 0.225, 0.205) * (0.75 + 0.4 * sk.y) * (0.6 + 0.4 * smoothstep(0.0, 0.1, sk.x))) * (1.0 + sg.b * 1.6) * (aAmb * max(0.9 - ts * 0.3, 0.2) + aSun * sl * 0.4);
        c = mix(c, sc, on);
      }
      // Joists, or purlins under sheet, just below the roof; some sheared and sagging.
      float tj = steel ? 0.3 : 0.55;
      vec2 j = m + ray * tj;
      bool swap = style > 2.5 || (style < 0.5 && wh(vec2(sd, 39.0)) < 0.5);
      vec2 jq = swap ? j.yx : j;
      float pitch = steel ? 1.6 : 2.1;
      float inner = 1.0 - smoothstep(0.0, R, length(j));
      float jx = jq.x + sd * 0.7 + inner * (steel ? 0.4 : 0.15) * sin(jq.y * 1.1 + sd);
      float ji = floor(jx / pitch), jd = (fract(jx / pitch) - 0.5) * pitch;
      float jw = steel ? 0.07 : 0.15;
      float cutAt = (wh(vec2(ji, sd + 41.0)) - 0.5) * R;
      float whole = wh(vec2(ji, sd + 40.0));
      float held = whole < 0.35 ? 1.0 : step(R * (0.2 + 0.5 * whole), abs(jq.y - cutAt));
      float joist = aBar(jd, jw, px) * held * step(tj, t);
      if (steel) {
        float gx = jq.y + sd * 0.3 + inner * 0.25;
        float gi = floor(gx / 3.2), gd = (fract(gx / 3.2) - 0.5) * 3.2;
        joist = max(joist, aBar(gd, 0.12, px) * step(0.5, wh(vec2(gi, sd + 42.0))) * step(tj, t));
      }
      float jl = 1.0 - smoothstep(0.8, 1.05, aShape((j + lray * tj) / R, sd, style));
      vec3 jc = (steel ? vec3(0.11, 0.09, 0.08) : vec3(0.22, 0.205, 0.19)) * (0.75 + 0.5 * clamp(jd / jw, -1.0, 1.0) * 0.6 + 0.2) * (1.0 + g.b);
      c = mix(c, jc * (aAmb * 1.0 + aSun * (0.1 + 0.5 * jl)), joist);
      return c;
    }`;

  const ROOF = (kind) => `
      if (hK < 9.0) {
        vec4 S = hS, Q = hQ;
        float R = S.w, sd = mod(floor(Q.w), 97.0), style = floor((fract(Q.w) - 0.75) * 16.0);
        vec2 m = vObj.xz - S.xz;
        vec2 p = m / R;
        float r = length(p);
        float up = vObj.y - S.y;
        bool steel = style > 0.5;
        // The roof itself, and low fittings lying on it.
        float lim = style < 0.5 ? 0.45 : style < 1.5 ? 1.5 : 1.6;
        float on = 1.0 - smoothstep(lim, lim + 0.3, abs(up));
        ${kind === 0 ? 'if (steel && style < 1.5) on *= 0.0;' : ''}
        on *= smoothstep(style < 0.5 ? 0.5 : 0.15, style < 0.5 ? 0.8 : 0.4, bN.y) * (1.0 - smoothstep(2.0, 2.6, r));
        if (on > 0.0) {
          float e = max(apx / R, 0.01);
          float f0 = aShape(p, sd, style);
          vec3 n1 = aTex(m * 0.3 + sd * 0.29, 0.3);
          vec3 g1 = aGrit(m * 0.45 + sd * 0.37, 0.45);
          vec2 dir = p / max(r, 1e-3);
          float turn = aTurn(p);
          vec3 fresh = clamp(mix(base, vec3(bl), 0.4) * 1.3, vec3(0.2, 0.19, 0.175), vec3(0.32, 0.305, 0.28));
          if (!steel) {
            // Cracks running out across the deck.
            float ca = fract(turn + (n1.b - 0.5) * 0.12 + (g1.b) * 0.02) * 8.0;
            float ci = mod(floor(ca), 8.0);
            float len = 1.3 + 0.6 * wh(vec2(ci, sd + 4.0));
            float cd = abs(fract(ca) - 0.5) * 0.785 * r * R;
            float crack = aBar(cd, 0.035 * (1.0 - smoothstep(1.0, len, f0)) + 0.004, apx) * step(f0, len) * step(0.3, wh(vec2(ci, sd + 6.0)));
            col *= 1.0 - crack * 0.75 * on;
            // Cement dust and chips thrown round the break.
            float dust = (1.0 - smoothstep(1.1, 1.9, f0 + (n1.b - 0.5) * 0.8)) * on;
            col = mix(col, fresh * 0.8, dust * 0.2 * (1.0 - aSoot * 0.7));
            vec2 gq = m * 2.2 + sd;
            vec2 gi = floor(gq);
            float gh = wh(gi);
            if (gh < 0.5 - (f0 - 1.0) * 0.55 && rFar > 0.0) {
              vec2 go = fract(gq) - (0.3 + 0.4 * vec2(wh(gi + 3.1), wh(gi + 7.7)));
              float gs = 0.1 + 0.16 * wh(gi + 1.3);
              float gd = max(abs(go.x + go.y * 0.4), abs(go.y - go.x * 0.3)) + g1.b * 0.2;
              float k = on * (1.0 - smoothstep(0.08, 0.2, apx));
              col *= 1.0 - (1.0 - smoothstep(gs, gs * 1.6 + apx * 2.2, gd)) * 0.4 * k;
              col = mix(col, fresh * (0.7 + 0.5 * gh) * (1.0 - aSoot * 0.6), (1.0 - smoothstep(gs, gs + apx * 2.2, gd)) * k * 0.85);
            }
          } else {
            // Buckled, burnt sheet round the tear.
            float dish = (1.0 - smoothstep(0.95, 1.55, f0 + (n1.b - 0.5) * 0.4)) * on;
            float crease = aRing(turn, 13.0, sd + 5.0);
            vec2 tang = vec2(-dir.y, dir.x);
            vec2 tl = -dir * 0.4 + tang * (crease - 0.5) * 1.6 + g1.rg * 0.6;
            wTilt += vec3(tl.x, 0.0, tl.y) * dish;
            float off = smoothstep(0.35, 0.6, dish + (n1.g - 0.5) * 0.5 * dish) ;
            vec3 burnt = mix(vec3(0.12, 0.07, 0.045), vec3(0.04, 0.037, 0.035), smoothstep(0.4, 1.0, dish + g1.b)) * (1.0 + g1.b * 1.5) * detail;
            col = mix(col, burnt, off * 0.85);
            col *= mix(1.0, 0.7 + 0.6 * crease, dish * 0.7);
            wFlat = max(wFlat, off * 0.8);
          }
          if (f0 < 1.5) {
            vec4 K = aCell(m * 1.9 + sd * 3.0 + (n1.g - 0.5) * 0.3);
            float inv = f0 / max(r, 0.05);
            float fc = length(p - K.zw / (1.9 * R)) * inv;
            float f = steel ? f0 + g1.b * 0.15 : mix(f0, fc, 0.6) + g1.b * 0.1;
            if (!steel) {
              // Membrane torn back to the broken concrete of the slab.
              float rim = 1.06 + 0.22 * n1.b;
              float spall = (1.0 - smoothstep(rim - e, rim + e, f)) * on;
              float lip = (1.0 - smoothstep(rim, rim + 0.04 + e * 1.5, f)) * (1.0 - spall) * on;
              col *= 1.0 - lip * 0.5;
              vec3 raw = fresh * (0.75 + 0.4 * K.y) * clamp(1.0 + g1.b * 2.0, 0.55, 1.5) * (0.7 + 0.3 * smoothstep(0.0, 0.1 + apx, K.x));
              raw = mix(raw, vec3(0.05, 0.045, 0.04), clamp(aSoot * 0.7 + (n1.b - 0.5), 0.0, 0.8));
              col = mix(col, raw, spall);
              vec2 tl = -dir * 0.5 + (vec2(K.y, fract(K.y * 7.3)) - 0.5) * 1.2 + g1.rg * 1.5;
              wTilt = mix(wTilt, vec3(tl.x, 0.0, tl.y), spall);
              wFlat = max(wFlat, spall);
            } else {
              // Bare metal along the tear, and petals bent in.
              float bare = (1.0 - smoothstep(1.0, 1.04 + e, f)) * on * smoothstep(0.4, 0.6, n1.g);
              col = mix(col, vec3(0.22, 0.21, 0.2) * (0.8 + g1.b), bare * 0.5);
            }
            float hole = (1.0 - smoothstep(1.0 - e, 1.0 + e, f)) * on;
            if (hole > 0.0) {
              vec2 ray = -aV.xz / max(aV.y, 0.5);
              vec2 lray = aDir.xz / max(aDir.y, 0.8);
              float th = steel ? 0.12 : 0.45;
              vec2 m2 = m + ray * th;
              float f2 = length(m2) / R * inv;
              float thru = 1.0 - smoothstep(0.93 - e, 0.93 + e, f2);
              float ember = step(mod(sd, 2.0), 0.5) * smoothstep(0.5, 0.8, hurt);
              vec3 c = aUnder(m2, ray, lray, R, sd, style, apx, ember, clock);
              // The broken edge of the slab.
              float rl = 1.0 - smoothstep(0.8, 1.05, length(m + lray * th * 0.6) / R * inv);
              vec3 reveal = (steel ? vec3(0.06, 0.055, 0.05) : fresh * 0.7) * (0.7 + 0.5 * K.y) * clamp(1.0 + g1.b * 2.0, 0.5, 1.5) * (aAmb * 0.8 + aSun * rl * 0.6);
              c = mix(reveal, c, thru);
              if (!steel) {
                // Reinforcing bars, bowed down by the blast and mostly snapped.
                vec2 bq = m + ray * 0.2;
                float inner = 1.0 - smoothstep(0.0, 1.0, f0);
                vec2 bend = bq * (1.0 - 0.2 * inner) + sin(bq.yx * 2.3 + sd) * (0.04 + 0.14 * inner);
                vec2 bg = bend / 0.5 + sd * 0.37;
                vec2 bi = floor(bg + 0.5), bd = (bg - bi) * 0.5;
                float sx = step(0.0, m.x) * 7.0, sy = step(0.0, m.y) * 7.0;
                float cutX = max(step(0.93, wh(vec2(bi.y, sd))), step(0.6 + 0.5 * wh(vec2(bi.y, sd + 1.0 + sx)), f0));
                float cutY = max(step(0.95, wh(vec2(bi.x, sd + 5.0))), step(0.6 + 0.5 * wh(vec2(bi.x, sd + 2.0 + sy)), f0));
                float bar = max(aBar(bd.y, 0.04, apx) * cutX, aBar(bd.x, 0.04, apx) * cutY);
                c = mix(c, vec3(0.13, 0.09, 0.07) * (aAmb * 1.0 + aSun * 0.4), bar);
              }
              col *= 1.0 - hole;
              wGlow = mix(wGlow, c, hole);
              wTilt *= 1.0 - hole;
              wFlat = max(wFlat, hole);
              wShade = mix(wShade, 0.0, hole);
              aLit = mix(aLit, 0.0, hole);
              aHole = max(aHole, hole);
            }
          }
        }
      }`;

  const WALL = (kind) => `
      if (k0 < 9.0) {
        vec4 S = S0, Q = Q0;
        vec3 rel = vObj - S.xyz, N = Q.xyz, T, B; wFrame(N, T, B);
        float sd = mod(floor(Q.w), 97.0), type = fract(Q.w) * 4.0;
        float breach = step(1.5, type);
        float R = S.w * (0.95 + 0.35 * hurt + 0.15 * breach);
        float al = dot(rel, N);
        float keep = (1.0 - smoothstep(R * 0.6, R * 1.3, abs(al))) * smoothstep(-0.1, 0.5, dot(bN, N));
        vec2 p = vec2(dot(rel, T), dot(rel, B)) / R;
        float r = length(p);
        keep *= 1.0 - smoothstep(1.9, 2.3, r * (0.95 + 0.35 * hurt + 0.15 * breach));
        float e = clamp(apx / R, 0.01, 0.3);
        vec3 n1 = aTex(p * R * 0.4 + sd * 0.29, 0.4);
        if (type < 0.5) {
          vec2 gq = p * 3.2 + sd, ci = floor(gq);
          vec2 o = fract(gq) - (0.3 + 0.4 * vec2(wh(ci + 3.1), wh(ci + 7.7)));
          float on = step(wh(ci), 0.75 - r * 0.6) * keep * near;
          col = mix(col, vec3(0.02), (1.0 - smoothstep(0.08, 0.12 + e * 3.0, length(o))) * on);
        } else {
          float open = max(breach, smoothstep(0.0, 0.2, hurt - (0.45 + 0.6 * wh(vec2(sd, 17.0)))));
          float thin = boxed ? min(min(vBox.z, vBox.w) * 2.0, max(tall, 1.0)) : 2.0;
          float can = smoothstep(0.25, 0.6, thin) * (1.0 - smoothstep(0.45, 0.8, al)) * smoothstep(0.5, 0.8, dot(bN, N));
          ${kind === 2 ? 'can = 0.0;' : ''}
          open *= can;
          float f0 = aShape(p, sd, ${kind === 0 ? '0.0' : '2.0'}) + (n1.g - 0.5) * 0.2;
          vec3 g1 = aGrit(p * R * 0.6 + sd * 0.37, 0.6);
          vec2 dir = p / max(r, 1e-3);
          vec2 ray = -vec2(dot(aV, T), dot(aV, B)) / max(dot(aV, N), 0.35);
          float cr = ${kind === 0 ? '0.62 * open' : 'mix(0.3, 0.7, open) * can'};
          float pit = (1.0 - smoothstep(1.0 - e, 1.0 + e, f0)) * keep;
          ${kind === 0 ? `
          float bowl = clamp(1.0 - f0, 0.0, 1.0);
          vec3 fresh = clamp(mix(base, vec3(bl), 0.3) * 1.2, vec3(0.2, 0.19, 0.17), vec3(0.38, 0.36, 0.33));
          vec3 raw = fresh * clamp(1.0 + g1.b * 2.2, 0.5, 1.5) * (0.85 + 0.3 * n1.g);
          raw = mix(raw, vec3(0.05, 0.045, 0.04), smoothstep(0.2, 0.8, bowl + (n1.b - 0.5)) * 0.7);
          col = mix(col, raw, pit);
          vec2 tl = -dir * 0.9 + g1.rg * 1.5;
          wTilt = mix(wTilt, T * tl.x + B * tl.y, pit);
          wFlat = max(wFlat, pit);` : `
          float dd = 1.0 - smoothstep(0.6, 1.4, f0); float off = smoothstep(0.3, 0.5, dd + (n1.g - 0.5) * 0.5 * dd) * keep;
          col = mix(col, mix(vec3(0.11, 0.065, 0.04), vec3(0.04, 0.037, 0.035), pit) * (1.0 + g1.b * 1.5) * detail, off * 0.85);
          wTilt += (T * -dir.x + B * -dir.y) * off * 0.5;
          wFlat = max(wFlat, off * 0.8);`}
          float hole = (1.0 - smoothstep(cr - e, cr + e, f0)) * keep * step(0.02, cr);
          if (hole > 0.0) {
            float inv = f0 / max(r, 0.05);
            vec2 q2 = p + ray * 0.35 / R;
            float thru = 1.0 - smoothstep(cr * 0.92 - e, cr * 0.92 + e, length(q2) * inv);
            vec2 m = q2 * R + ray * 2.0;
            vec3 n2 = aTex(m * 0.25 + sd, 0.25);
            float flr = smoothstep(-0.8, -1.6, m.y);
            vec3 c = vec3(0.12, 0.11, 0.1) * (0.5 + n2.b) * aAmb * (0.25 + flr * 0.5);
            c = mix(vec3(0.2, 0.19, 0.175) * (1.0 + g1.b) * aAmb * 0.7, c, thru);
            vec2 bq = (p + ray * 0.12 / R) * R + (n1.b - 0.5) * 0.2;
            float pitch = ${kind === 0 ? '0.45' : '1.3'};
            vec2 bd = (fract(bq / pitch + sd * 0.37) - 0.5) * pitch;
            float bar = max(aBar(bd.x, 0.035, apx), aBar(bd.y, 0.035, apx)) * step(cr * 0.4, f0 + (n1.g - 0.5) * 0.6);
            c = mix(c, vec3(0.14, 0.09, 0.06) * (aAmb + aSun * 0.3), bar);
            if (breach > 0.5 && mod(sd, 2.0) < 1.0) {
              float glow = smoothstep(0.5, 0.8, aTex(vec2(m.x * 0.5 + sd, m.y * 0.4 - clock * 0.12), 0.5).b) * smoothstep(0.0, -1.4, m.y) * smoothstep(0.5, 0.85, hurt);
              c += vec3(0.9, 0.22, 0.03) * glow * glow * thru;
            }
            col *= 1.0 - hole;
            wGlow = mix(wGlow, c, hole);
            wTilt *= 1.0 - hole;
            wFlat = max(wFlat, hole);
            wShade = mix(wShade, 0.0, hole);
            aLit = mix(aLit, 0.0, hole);
            aHole = max(aHole, hole);
          }
        }
      }`;

  function DAMAGE(kind) {
    return `
    if (wState.w >= 0.0) {${D.FPScars.DAMAGE(kind)}}
    else if (wState.w < -1000.0) {
      // Rubble: soot over the heap and char where it burns.
      float hurt = wState.x;
      float sm = wf(vec2(sq.x * 0.3, y * 0.16 + sq.y * 0.12 * bTop) + 31.0);
      float k = smoothstep(0.72 - hurt * 0.42, 0.95 - hurt * 0.4, sm + grit.g * 0.25) * 0.8;
      for (int i = 0; i < 3; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        float r = length(vObj.xz - S.xz) / S.w;
        k = max(k, 1.0 - smoothstep(0.5, 2.2, r + (meso - 0.5) * 1.4));
        if (hurt > 0.5 && r < 0.8) wGlow += vec3(1.2, 0.26, 0.03) * smoothstep(0.55, 0.8, meso + grit.g) * (1.0 - smoothstep(0.2, 0.8, r)) * smoothstep(0.5, 0.75, hurt);
      }
      col *= 1.0 - hurt * 0.18;
      col = mix(col, vec3(0.025, 0.022, 0.02), k * 0.85);
      wFlat = k * 0.5; bSand *= 1.0 - wFlat;
    }
    else if (wState.x > 0.0 || wState.y > 0.0) {
      float hurt = wState.x, clock = -wState.w;
      float apx = max(mix(wpx, rpx, bTop), 0.004);
      aLod = log2(apx * 1024.0);
      vec3 aV = normalize((vec4(vViewPosition, 0.0) * viewMatrix).xyz);
      vec3 T0, B0; wFrame(bN, T0, B0);
      vec2 fp = vec2(dot(vObj, T0), dot(vObj, B0)) + vSeed;
      float above = smoothstep(0.75, 1.3, y);
      vec3 wn0 = aTex(fp * 0.08, 0.08);
      vec3 sn = aTex(fp * 0.16 + 0.5, 0.16);
      // Downwind across the roof, in the plan's frame.
      vec2 wind = vec2(0.8, -0.6), lee = vec2(0.6, 0.8);
      vec2 wq = vec2(dot(vObj.xz, wind), dot(vObj.xz, lee));
      float streak = bTop > 0.3 ? aTex(vec2(wq.y * 0.22, wq.x * 0.03) + vSeed, 0.12).r : aTex(vec2(fp.x * 0.3, fp.y * 0.035), 0.2).r;
      float grow = smoothstep(0.2, 0.9, hurt);
      // Soot settling over the roofs in streaks and gathering under the eaves.
      float aSoot = smoothstep(0.66 - grow * 0.22, 0.95 - grow * 0.22, macro * 0.5 + wn0.b * 0.45 + streak * 0.25) * bTop * above * grow * 0.7;
      aSoot = max(aSoot, (1.0 - smoothstep(0.0, 1.0 + 2.5 * streak + wn0.b * 2.0, drip)) * bSide * big * grow * 0.6 * smoothstep(0.3, 0.7, wn0.b + 0.1));
      col *= 1.0 - hurt * 0.1;
      float hK = 9.0, k0 = 9.0;
      vec4 hS = vec4(0.0, 0.0, 0.0, 1.0), hQ = vec4(0.0), S0 = vec4(0.0, 0.0, 0.0, 1.0), Q0 = vec4(0.0, 0.0, 1.0, 0.0);
      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        vec3 rel = vObj - S.xyz;
        float R = S.w, d2 = dot(rel, rel);
        if (d2 > R * R * 49.0) continue;
        vec4 Q = wScar[i * 2 + 1];
        float type = fract(Q.w) * 4.0;
        float sd = mod(floor(Q.w), 97.0);
        if (type > 2.9) {
          vec2 p = rel.xz / R;
          float r = length(p);
          float lvl = 1.0 - smoothstep(2.0, 3.5, abs(rel.y));
          if (lvl <= 0.0) continue;
          if (r < 2.6 && r < hK && abs(rel.y) < 2.0) { hK = r; hS = S; hQ = Q; }
          float along = dot(p, wind), across = dot(p, lee);
          float rays = aRing(aTurn(p), 19.0, sd) * 0.6 + sn.g * 0.4;
          float halo = 1.0 - smoothstep(1.0, 2.2 + 0.5 * hurt, r + (sn.b - 0.5) * 1.3 + (rays - 0.5) * 0.8);
          float len = 3.0 + 2.5 * hurt;
          float wid = 0.8 + max(along, 0.0) * 0.3;
          float plume = (1.0 - smoothstep(wid * 0.3, wid * 1.3, abs(across) + (sn.b - 0.5) * 1.2)) * smoothstep(-0.5, 0.8, along);
          plume *= 1.0 - smoothstep(len * 0.3, len, along + (0.5 - streak) * 2.5 + (sn.b - 0.5) * 1.5);
          plume *= (0.7 + 0.5 * streak) * (1.0 - smoothstep(5.5, 6.8, r));
          aSoot = max(aSoot, clamp(max(halo * 0.95, plume), 0.0, 1.0) * lvl * smoothstep(0.3, 1.2, R));
          continue;
        }
        vec3 N = Q.xyz;
        float al = abs(dot(rel, N));
        float face = dot(bN, N);
        float open = max(step(1.5, type), smoothstep(0.0, 0.2, hurt - (0.45 + 0.6 * wh(vec2(sd, 17.0)))));
        // Smoke from a breached wall rolls over the parapet onto the roof.
        if (bN.y > 0.6 && abs(N.y) < 0.6 && type > 0.5 && rel.y > 0.0 && rel.y < 6.0 && open > 0.0) {
          float inward = -dot(rel.xz, N.xz), side = abs(dot(rel.xz, vec2(-N.z, N.x)));
          float spill = (1.0 - smoothstep(0.5, 2.0 + 3.0 * hurt, inward + (sn.b - 0.5) * 2.5 + (0.5 - streak) * 1.5)) * (1.0 - smoothstep(0.8, 2.2 + inward * 0.4, side + (sn.g - 0.5)));
          aSoot = max(aSoot, spill * open * 0.8 * step(-0.5, inward) * (1.0 - smoothstep(6.0, 7.0, sqrt(d2) / R)));
        }
        if (al > R * 1.3 || face < -0.1) continue;
        vec3 T, B; wFrame(N, T, B);
        vec2 p = vec2(dot(rel, T), dot(rel, B)) / R;
        float r = length(p);
        if (type < 0.5) { if (r < 1.2 && r + 3.0 < k0) { k0 = r + 3.0; S0 = S; Q0 = Q; } continue; }
        if (r < 2.4) { float k = type > 1.5 ? r * 0.8 : r; if (k < k0) { k0 = k; S0 = S; Q0 = Q; } }
        float keep = (1.0 - smoothstep(R * 0.6, R * 1.3, al)) * smoothstep(-0.1, 0.5, face);
        float upw = 1.0 - step(0.6, abs(N.y));
        float s = 0.0;
        if (r < 3.0) {
          float rays = aRing(aTurn(p), 21.0, sd) * 0.6 + sn.g * 0.4;
          s = (1.0 - smoothstep(0.8, 1.9 + open * 0.5, r + (sn.b - 0.5) * 1.5 + (rays - 0.5) * 0.8)) * mix(0.5 + 0.2 * hurt, 0.9, open) * (1.0 - smoothstep(2.5, 3.0, r));
        }
        if (upw > 0.5 && p.y > -0.5) {
          float len = mix(2.0 + 1.5 * hurt, 4.0 + 2.5 * hurt, open);
          float wid = 0.7 + 0.25 * open + max(p.y, 0.0) * 0.36;
          float plume = (1.0 - smoothstep(wid * 0.35, wid * 1.25, abs(p.x) + (sn.b - 0.5) * 1.0)) * smoothstep(-0.5, 0.5, p.y);
          plume *= (1.0 - smoothstep(len * 0.45, len, p.y + (0.5 - streak) * 1.8)) * mix(0.4 + 0.35 * hurt, 1.0, open) * (1.0 - smoothstep(5.8, 7.0, r));
          s = max(s, plume);
        }
        aSoot = max(aSoot, clamp(s, 0.0, 1.0) * keep);
      }
      aSoot *= 1.0 - wPaint * 0.35;
      col = mix(col, vec3(0.024, 0.022, 0.02) * (0.7 + wn0.g * 0.7) * ${kind === 2 ? '1.5' : '1.0'}, aSoot * 0.9);
      wFlat = max(wFlat, aSoot * 0.6);
      ${WALL(kind)}
      ${ROOF(kind)}
      bSand *= 1.0 - wFlat;
      rTilt *= 1.0 - wFlat;
      rGlaze *= 1.0 - step(0.5, aHole);
    }`;
  }

  function uniforms() {
    if (!U.aSun.value) {
      U.aSun.value = new THREE.Vector3(1.2, 0.9, 0.6);
      U.aAmb.value = new THREE.Vector3(0.35, 0.33, 0.32);
      U.aDir.value = new THREE.Vector3(0.5, 0.5, 0.7).normalize();
    }
    return U;
  }

  /** Put this damage into a flight material's shader. Leaves it as it was if an anchor is missing. */
  function patch(s, kind, sh) {
    const old = D.FPScars.DAMAGE(kind), after = 'reflectedLight.directSpecular *= 1.0 - wFlat * 0.7;';
    if (!s.includes(old) || !s.includes(after) || !s.includes(D.FPScars.PARS)) return s;
    if (sh) Object.assign(sh.uniforms, uniforms());
    return s.replace(D.FPScars.PARS, () => D.FPScars.PARS + PARS).replace(old, () => DAMAGE(kind))
      .replace(after, () => after + ' reflectedLight.directDiffuse *= aLit; reflectedLight.directSpecular *= aLit;');
  }

  // ---------- where roofs give way ----------

  /** Height of whatever stands over each half metre of the plan. */
  function skyline(L, geos) {
    const cell = 0.5, ext = Math.max(L.w, L.d) + 2, n = Math.ceil(ext / cell), H = new Float32Array(n * n);
    for (const g of geos) {
      const P = g.attributes.position.array;
      for (let i = 0; i < P.length; i += 9) {
        const top = Math.max(P[i + 1], P[i + 4], P[i + 7]);
        if (top < 2.5) continue;
        const ax = (P[i] + ext / 2) / cell, az = (P[i + 2] + ext / 2) / cell, bx = (P[i + 3] - P[i]) / cell, bz = (P[i + 5] - P[i + 2]) / cell, cx = (P[i + 6] - P[i]) / cell, cz = (P[i + 8] - P[i + 2]) / cell;
        const i0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), i1 = Math.min(n - 1, Math.floor(ax + Math.max(0, bx, cx)));
        const j0 = Math.max(0, Math.floor(az + Math.min(0, bz, cz))), j1 = Math.min(n - 1, Math.floor(az + Math.max(0, bz, cz)));
        const d = bx * cz - cx * bz;
        if (Math.abs(d) < 0.5 || (i1 - i0 < 2 && j1 - j0 < 2)) {
          for (let k = 0; k < 9; k += 3) {
            const ci = Math.floor((P[i + k] + ext / 2) / cell), cj = Math.floor((P[i + k + 2] + ext / 2) / cell);
            if (ci >= 0 && cj >= 0 && ci < n && cj < n) H[cj * n + ci] = Math.max(H[cj * n + ci], P[i + k + 1]);
          }
          continue;
        }
        for (let j = j0; j <= j1; j++) for (let c = i0; c <= i1; c++) {
          const x = c + 0.5 - ax, z = j + 0.5 - az, u = (x * cz - cx * z) / d, v = (bx * z - x * bz) / d;
          if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
          const y = P[i + 1] + u * (P[i + 4] - P[i + 1]) + v * (P[i + 7] - P[i + 1]);
          if (y > H[j * n + c]) H[j * n + c] = y;
        }
      }
    }
    return (x, z) => {
      const i = clamp(Math.floor((x + ext / 2) / cell), 0, n - 1), j = clamp(Math.floor((z + ext / 2) / cell), 0, n - 1);
      return H[j * n + i];
    };
  }

  /** Places on a model's roofs that can be blown in: { x, y, z, r, style, cost }. */
  function sitesOf(L, geos, movers) {
    const key = geos[0];
    if (sites.has(key)) return sites.get(key);
    const out = [];
    const at = skyline(L, geos);
    const crowd = (x, z, r, yAt, tol) => {
      let c = 0, n = 0;
      for (let a = -r; a <= r; a += 0.6) for (let b = -r; b <= r; b += 0.6) {
        if (a * a + b * b > r * r) continue;
        n++;
        const h = at(x + a, z + b) - yAt(x + a, z + b);
        if (h > tol) c += h > 1.5 ? 1.5 : 0.8;
      }
      for (const m of movers) if (m.y < yAt(x, z) + 3 && Math.hypot(m.x - x, m.z - z) < r * 0.8 + 2.0) c += n * 2;
      return c / Math.max(1, n);
    };
    if (L.gate && L.blocks[0]) {
      const B = L.blocks[0], sw = L.w * 0.2, sl = L.d * 0.7, rise = L.type === 'heavyFactory' ? 2.3 : 1.9, ry = BASE + B.bh;
      for (let i = -1; i <= 1; i++) {
        const tx = i * L.w * 0.27, yAt = (x) => ry + 0.5 + ((x - tx + sw / 2) / sw) * (rise - 0.5);
        const r = Math.min(3.3, sw * 0.55);
        for (let z = -sl / 2 + r + 0.6; z <= sl / 2 - r - 0.5; z += 1.5) {
          if (L.stacks.some((S) => Math.hypot(S.x - tx, S.z - z) < S.r0 + r + 0.5)) continue;
          out.push({ x: tx, y: yAt(tx), z, r, style: 1, cost: crowd(tx, z, r, yAt, 0.6) * 0.5, grp: i });
        }
      }
    } else {
      L.blocks.forEach((B, gi) => {
        const y = BASE + B.bh + 0.2, hx = B.bw * 0.45, hz = B.bd * 0.45;
        if (Math.min(hx, hz) < 2) return;
        const full = clamp(Math.min(hx, hz) * 0.7, 1.8, 3.6);
        // Smaller openings fit between what the model carries on a crowded deck.
        for (const k of [1, 0.78, 0.62]) {
          const r = Math.max(1.5, full * k);
          const mx = Math.max(0, hx - r * 0.75), mz = Math.max(0, hz - r * 0.8);
          for (let x = -mx; x <= mx + 0.01; x += 0.7) for (let z = -mz; z <= mz + 0.01; z += 0.7) {
            const X = B.x + x, Z = B.z + z;
            if (L.funnels.some((F) => Math.hypot(F.x - X, F.z - Z) < 2.0 + r * 0.6)) continue;
            if (L.stacks.some((S) => Math.hypot(S.x - X, S.z - Z) < S.r0 + r * 0.8)) continue;
            const c = crowd(X, Z, r * 0.9, () => y, 0.25);
            if (c >= 0.6) continue;
            // Hemmed in by taller masses, an opening is hidden from most bearings.
            let hem = 0;
            for (let a = 0; a < 8; a++) if (at(X + Math.cos(a * 0.785) * (r + 2.5), Z + Math.sin(a * 0.785) * (r + 2.5)) > y + 1.5) hem += 0.12;
            out.push({ x: X, y, z: Z, r, style: 0, cost: c * 2 + hem + (1 - k) * 1.2, grp: gi });
          }
        }
      });
    }
    L.silos.forEach((S, gi) => {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * 6.283 + gi, d = S.r * 0.5;
        const y = BASE + S.h + S.r * 0.5 * Math.sqrt(1 - 0.25);
        out.push({ x: S.x + Math.cos(a) * d, y, z: S.z + Math.sin(a) * d, r: S.r * 0.62, style: 2, cost: 1.3, grp: 10 + gi, once: true });
      }
    });
    L.huts.forEach((H, gi) => {
      for (let x = -H.len / 2 + 2.6; x <= H.len / 2 - 2.5; x += 1.3) for (const s of [-1, 1]) {
        const o = 0.9 * s;
        out.push({ x, y: BASE + Math.sqrt(H.r * H.r - o * o), z: H.z + o, r: 2.3, style: 3, cost: 0, grp: 20 + gi });
      }
    });
    sites.set(key, out);
    return out;
  }

  /** The openings one building will take, in the order they appear. */
  function plan(list, id) {
    const R = rng(id * 13 + 5), out = [];
    const scored = list.map((s) => ({ s, k: s.cost + R() * 0.5 }));
    while (out.length < HOLES) {
      let best = null, bk = 1e9;
      for (const q of scored) {
        const s = q.s;
        let k = q.k, ok = true;
        for (const o of out) {
          if (Math.hypot(o.x - s.x, o.z - s.z) < (o.r + s.r) * 1.15 || (s.once && o.grp === s.grp)) { ok = false; break; }
          if (o.grp === s.grp) k += 0.4;
        }
        if (ok && k < bk) (bk = k), (best = s);
      }
      if (!best) break;
      const i = out.length;
      // The first is even-seeded, so that embers glow in it.
      out.push(Object.assign({}, best, { r: best.r * (i ? 0.8 + R() * 0.2 : 1), seed: 2 + 2 * Math.floor(R() * 40) + (i % 2), from: 0.15 + i * 0.15 }));
    }
    return out;
  }
  const sizeOf = (h, hurt) => h.r * (0.55 * smooth(h.from, h.from + 0.1, hurt) + 0.45 * smooth(h.from + 0.05, Math.min(1, h.from + 0.4), hurt));

  // ---------- each building's own scars ----------

  function wear(A, on) {
    A.on = on;
    for (const o of A.meshes) o.worn = on ? A.W : A.R.W;
    for (const F of A.fit) F.e.o.geometry = !A.S.on ? F.e.g0 : on && F.g ? F.g : F.e.g1;
  }

  /** The fittings js/fp/airroofs.js added to a geometry, grouped into the things they make up. */
  const fitted = new WeakMap();
  function fittings(g) {
    if (fitted.has(g)) return fitted.get(g);
    const A = g.attributes, P = A.position.array, n = A.position.count, s0 = n - g.userData.added * 3;
    const tag = A.bPart ? A.bPart.array : A.aux ? A.aux.array : null, parts = [];
    let i = s0;
    while (i < n) {
      const s = i, seed = tag ? tag[i * 4 + 2] : 0, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      while (i < n && (tag ? tag[i * 4 + 2] === seed : i - s < 6)) {
        for (let e = 0; e < 9; e++) { const v = P[i * 3 + e], a = e % 3; if (v < b[a]) b[a] = v; if (v > b[a + 3]) b[a + 3] = v; }
        i += 3;
      }
      parts.push({ s, e: i, x: (b[0] + b[3]) / 2, y: b[1], z: (b[2] + b[5]) / 2, w: Math.max(b[3] - b[0], b[5] - b[2]), top: b[4] });
    }
    const out = { s0, n, parts };
    fitted.set(g, out);
    return out;
  }

  /** Rooftop plant standing where the roof has gone in went with it. */
  function strip(A, hurt) {
    let mask = 0;
    A.holes.forEach((h, i) => { if (sizeOf(h, hurt) > h.r * 0.4) mask |= 1 << i; });
    if (mask === A.mask) return;
    A.mask = mask;
    for (const F of A.fit) {
      const { s0, n, parts } = fittings(F.e.g1);
      const gone = parts.filter((q) => q.w < 7 && !(q.s >= F.e.g1.userData.unload) && A.holes.some((h, i) => (mask >> i) & 1 && h.style < 2 && q.y > h.y - (h.style ? 1.4 : 0.3) && q.top < h.y + 3.5 && Math.hypot(q.x - h.x, q.z - h.z) < h.r * 0.85 + q.w * 0.25));
      if (!gone.length) { if (F.g) { F.g = null; } continue; }
      if (!F.own) {
        const g = (F.own = new THREE.BufferGeometry()), src = F.e.g1;
        for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
        g.boundingSphere = src.boundingSphere; g.boundingBox = src.boundingBox;
        F.idx = new Uint32Array(n);
        for (let i = 0; i < s0; i++) F.idx[i] = i;
        g.setIndex(new THREE.BufferAttribute(F.idx, 1));
      }
      let at = s0, from = s0;
      for (const q of gone.concat([{ s: n, e: n }])) { for (let i = from; i < q.s; i++) F.idx[at++] = i; from = q.e; }
      F.all = at; F.own.setDrawRange(0, F.e.g1.drawRange.count === F.e.g1.userData.arm ? at - (n - F.e.g1.userData.arm) : at); F.own.index.needsUpdate = true;
      F.g = F.own;
    }
    if (A.on) wear(A, true);
  }

  function pack(A, force) {
    const R = A.R, W = A.W, hurt = force || R.W.s.x;
    A.rev = R.rev; A.hurt = hurt;
    let n = 0;
    A.open = null;
    for (const h of A.holes) {
      const r = sizeOf(h, hurt);
      if (r < 0.15) continue;
      if (!A.open) A.open = h;
      W.scar[n * 2].set(h.x, h.y, h.z, r);
      W.scar[n * 2 + 1].set(0, 1, 0, h.seed + 0.75 + h.style / 16 + 0.02);
      n++;
    }
    const mine = n;
    for (let pass = 0; pass < 2; pass++) for (const s of R.scars) {
      if (n >= SCARS) break;
      if ((s.type === 0) !== (pass === 1)) continue;
      // A hit on a roof that has since caved in there is swallowed by the opening.
      if (mine && s.n[1] > 0.6 && A.holes.some((h) => hurt > h.from && Math.abs(h.y - s.p[1]) < 2 && Math.hypot(h.x - s.p[0], h.z - s.p[2]) < h.r + s.r)) continue;
      W.scar[n * 2].set(s.p[0], s.p[1], s.p[2], s.r);
      W.scar[n * 2 + 1].set(s.n[0], s.n[1], s.n[2], s.seed + s.type / 4 + 0.01);
      n++;
    }
    W.s.x = hurt; W.s.y = n;
    if (A.fit.length) strip(A, hurt);
    stats.packed++;
  }

  function attach(v) {
    const S = v.airRoof, obj = v.obj, R = v.worn;
    const body = obj.children.find((c) => c.name === 'body');
    if (!body || !body.children[0]) return null;
    const first = S.list.find((e) => e.o === body.children[0]);
    const g0 = first ? first.g0 : body.children[0].geometry;
    const L = D.FPModels.layout({ children: [{ name: 'body', children: [{ geometry: g0 }] }] });
    let holes = [];
    if (L) {
      // Placed clear of what the model itself carries; added fittings give way.
      const geos = body.children.map((o) => { const e = S.list.find((q) => q.o === o); return e ? e.g0 : o.geometry; });
      const movers = obj.children.filter((c) => c.name === 'mover' && c.userData.kind === 'spin').map((c) => c.position);
      holes = plan(sitesOf(L, geos, movers), R.id);
    }
    const W = { s: new THREE.Vector4(0, 0, 0, -1), num: R.W.num, mark: R.W.mark, scar: Array.from({ length: SCARS * 2 }, () => new THREE.Vector4()) };
    const A = { R, W, holes, meshes: body.children.filter((o) => o.worn === R.W), rev: -1, hurt: -1, on: false, open: null, S, mask: 0,
      fit: holes.length ? S.list.filter((e) => e.o.parent === body && e.g1.userData.added && !e.g1.index).map((e) => ({ e, g: null, own: null })) : [] };
    A.hook = () => wear(A, obj.parent === S.home && !api.off);
    obj.addEventListener('added', A.hook);
    live.add(v);
    pack(A);
    A.hook();
    return A;
  }

  function sync(three, b, v) {
    let A = v.airWreck;
    if (A === undefined) {
      if (v.airRoof === undefined || !v.worn) return;
      THREE = three;
      try { A = v.airWreck = v.airRoof ? attach(v) : null; } catch (e) { console.warn('air damage skipped', e); A = v.airWreck = null; }
    }
    if (!A) return;
    const s = A.R.W.s;
    if (A.rev !== A.R.rev || A.hurt !== s.x) pack(A);
    A.W.s.z = s.z;
    A.W.s.w = -1 - s.w;
  }

  /** Smoke rises from the first opening in the roof. */
  function smoke(game, fx, b, v, d) {
    const A = v.airWreck;
    if (A && A.on && A.open && b.hp < b.hpMax * 0.5 && b.buildProgress >= 1) {
      v.emit = (v.emit == null ? Math.random() : v.emit) - d;
      if (v.emit > 0) return;
      v.emit = 0.35;
      const p = v.obj.position, h = A.open;
      fx.burn(p.x + h.x, p.y + h.y + 0.8, p.z + h.z, 1 - b.hp / b.hpMax > 0.7 ? 0.7 : 0.4);
      return;
    }
    D.Command.smoke(game, fx, b, v, d);
  }

  // ---------- collapse and rubble ----------

  /** Broad pieces that read from the air: fallen roof bays, a buckled frame of girders. */
  function crown(r, P, bind, id) {
    const kit = D.FPRuins.kit(THREE), R = kit.rng(id * 29 + 1);
    const area = P.hx * P.hz * 4;
    if (area < 150) return;
    const k = clamp(Math.sqrt(area) / 20, 0.7, 1.3);
    const lum = (P.tone[0] + P.tone[1] + P.tone[2]) / 3, tone = (s, g) => P.tone.map((c) => (c + (lum - c) * g) * s);
    const metal = P.sheet ? smooth(0.5, 0.9, P.share) : 0;
    const K = new kit.Kit(P.stone, 9000);
    const at = (x, z) => C.ground(r.x + x, r.z + z) - r.y + r.tall * 0.55 * (1 - smooth(0.4, 1.1, Math.max(Math.abs(x) / P.hx, Math.abs(z) / P.hz)));
    const m = P.masses[0], cx = m ? (m.x0 + m.x1) / 2 : 0, cz = m ? (m.z0 + m.z1) / 2 : 0;
    const ex = m ? Math.max(2, (m.x1 - m.x0) / 2) : P.hx * 0.7, ez = m ? Math.max(2, (m.z1 - m.z0) / 2) : P.hz * 0.7;
    const box = (f, o, l, w, t, col, side) => {
      // A cast bay with one corner and one edge broken away.
      const j = () => 0.75 + R() * 0.3, cut = 0.3 + R() * 0.4;
      const O = [[-l, -w], [l * cut, -w], [l * 0.8, -w * 0.5 * j()], [l, w * 0.1], [l * j(), w * 0.6], [l * 0.5, w], [-l * 0.2, w * j()], [-l, w * 0.8]];
      const top = O.map(([u, v]) => f(u, t / 2, v)), bot = O.map(([u, v]) => f(u * 0.97, -t / 2, v * 0.97)), c = f(0, t / 2, 0);
      for (let i = 0; i < O.length; i++) {
        const n = (i + 1) % O.length;
        K.tri(c, top[i], top[n], col, o, 1, 0.92, 0.92);
        K.quad(bot[i], bot[n], top[n], top[i], side, o, 0.6, 1);
      }
      // Bars left sticking out of the broken end.
      for (let i = 0; i < 4; i++) {
        const v = (-0.6 + i * 0.4) * w, a = f(l * 0.6, 0, v), b = f(l * 1.05, 0.05, v), e = f(l * 1.25 + R() * 0.4, -0.3 - R() * 0.3, v + (R() - 0.5) * 0.5);
        kit.beam(K, a, b, e, 0.045, [0.1, 0.06, 0.04]);
      }
    };
    const n = Math.round(clamp(area / 110, 2, 5) * (1 - metal * 0.8));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + R(), x = cx + Math.cos(a) * ex * (0.3 + R() * 0.35), z = cz + Math.sin(a) * ez * (0.3 + R() * 0.35);
      const l = (2.0 + R() * 1.0) * k, w = l * (0.6 + R() * 0.25), tilt = 0.15 + R() * 0.3;
      const y = at(x, z) + 0.35 + l * tilt * 0.5;
      K.begin(y - 0.5, y + 0.5, R(), 3 - y);
      box(kit.frame(x, y, z, R() * 6.283, (R() - 0.5) * 0.4, tilt), [x, y, z], l, w, 0.4, tone(1.0 + R() * 0.3, 0.35), tone(1.35, 0.55));
    }
    // Twisted steel: a bent portal or a few girders thrown across.
    const iron = [0.12, 0.08, 0.06];
    for (let i = 0, g = Math.round(2 + metal * 4); i < g; i++) {
      const x = cx + (R() - 0.5) * ex * 1.2, z = cz + (R() - 0.5) * ez * 1.2, a = R() * 6.283, L = (3 + R() * 2.5) * k;
      const dx = Math.cos(a) * L * 0.5, dz = Math.sin(a) * L * 0.5, y = at(x, z);
      K.begin(y, y + 0.5, R(), 3 - y);
      kit.beam(K, [x - dx, at(x - dx, z - dz) + 0.1, z - dz], [x, y + 0.7 + R() * 0.6, z], [x + dx - dz * 0.5, at(x + dx, z + dz) + 0.3 + R() * 1.2, z + dz + dx * 0.5], 0.16, iron);
    }
    const mesh = K.mesh(r.W, bind);
    if (!mesh) return;
    // Drawn together with the rest of the heap's concrete.
    const host = r.grp.children.find((o) => o.material === P.stone && o.geometry.attributes.bPart);
    if (!host) { r.grp.add(mesh); return; }
    const g = host.geometry;
    for (const name in g.attributes) {
      const a = g.attributes[name], b = mesh.geometry.attributes[name];
      if (!b) continue;
      const out = new Float32Array(a.array.length + b.array.length);
      out.set(a.array); out.set(b.array, a.array.length);
      g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
    }
    g.computeBoundingSphere();
  }

  const blasts = new Map();
  let laying = []; // heaps still being laid out, with what goes on them once whole
  let readied = false;

  /** Work out ahead how building view `v` will break, about `ms` milliseconds at a time. True once done. */
  function prepare(v, ms) {
    if (!C || api.off || !D.FPRuins || !D.FPRuins.prepare || !D.FPRuins.claim) return true;
    const obj = v.obj, p = obj.position, cam = C.camera.position, A = v.airWreck;
    if (!v.airRoof || !v.airRoof.on || v.airRoof.fit || v.airSite || !obj.visible || (A && !A.on)) return true;
    if (v.airRoof.open) return true;
    const dx = cam.x - p.x, dz = cam.z - p.z, d = Math.hypot(dx, dz);
    if (d > REACH) return true;
    const s = Math.min(1, 150 / Math.max(d, 1));
    readied = true;
    // fall() puts the rooftop plant back before the building breaks.
    const fit = A ? A.fit : [];
    for (const F of fit) F.e.o.geometry = F.e.g1;
    try { return D.FPRuins.prepare(THREE, v, { x: p.x + dx * s, y: cam.y, z: p.z + dz * s }, ms); }
    finally { for (const F of fit) F.e.o.geometry = F.g || F.e.g1; }
  }
  function settle(L) {
    const { r, P, bind, id } = L;
    if (P && r.top >= P.top - 0.01) crown(r, P, bind, id);
    // Low sheet cladding adds little shadow from the air.
    for (const o of r.grp.children) if (o.material.userData && o.material.userData.kind === 1) { o.castShadow = false; o.userData.flat = true; }
  }
  function fall(v) {
    if (!C || api.off || !D.FPRuins || !D.FPRuins.kit) return false;
    const obj = v.obj, home = obj.parent, p = obj.position, cam = C.camera.position;
    if (!home || !obj.visible || !v.info || v.info.height < 1) return false;
    const dx = cam.x - p.x, dz = cam.z - p.z, d = Math.hypot(dx, dz);
    if (d > REACH) return false;
    const ev = (C.game.fx || []).find((e) => e.kill === 'building' && Math.abs(e.x * T - p.x) < 0.5 && Math.abs(e.y * T - p.z) < 0.5);
    if (!ev) return false;
    const A = v.airWreck;
    if (A) { obj.removeEventListener('added', A.hook); live.delete(v); for (const F of A.fit) if (A.on) F.e.o.geometry = F.e.g1; }
    if (v.airRoof && v.airRoof.hook) obj.removeEventListener('added', v.airRoof.hook);
    const body = obj.children.find((c) => c.name === 'body');
    const worn = body && body.children.find((c) => c.worn);
    const bind = worn && worn.onBeforeRender;
    const t0 = performance.now();
    if (body && readied && !v.site && obj.scale.y >= 1) D.FPRuins.claim(body);
    const P = body && D.FPRuins.kit(THREE).planOf(body);
    if (!root) { root = new THREE.Group(); root.name = 'air-ruins'; C.scene.add(root); }
    root.add(obj);
    // The tank view's ranges, stretched for the longer sight lines of flight.
    const s = Math.min(1, 150 / Math.max(d, 1));
    C.eye.set(p.x + dx * s, cam.y, p.z + dz * s);
    const crowd = D.FPRuins.stats().list.filter((r) => r.obj).length;
    // The heap stays hidden for a quarter second, so it is laid out over those frames.
    if (!D.FPRuins.fall(THREE, C.game, v, C.terrain, C.fx, C.eye, !v.site)) {
      home.add(obj);
      return false;
    }
    const list = D.FPRuins.stats().list, r = list[list.length - 1];
    if (A) { pack(A, 0.95); }
    const L = { r, P, bind, id: v.id };
    if (r.laying) laying.push(L); else settle(L);
    r.W.s.w = -2000;
    // The blast breaks out on the far flank, so that it does not hide the fall from the one watching.
    const turn = Math.atan2(-dz, -dx) + (v.id % 2 ? 0.7 : -0.7);
    blasts.set(ev, { r, crowd, bx: Math.cos(turn), bz: Math.sin(turn) });
    const ms = performance.now() - t0;
    stats.fallen++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    return true;
  }

  /** The blast of a building coming down. */
  function blast(ev) {
    const B = blasts.get(ev);
    if (!B) return false;
    blasts.delete(ev);
    const fx = C && C.real;
    if (!fx || !fx.caveIn) return false;
    const r = B.r;
    // Lighter dust, so the break-up stays in view.
    const l = Math.hypot(B.bx, B.bz) || 1, out = Math.max(r.hx, r.hz) * 0.9;
    fx.caveIn(r.x, r.y, r.z, r.hx, r.hz, r.top, r.dur, (B.bx / l) * out, (B.bz / l) * out, Math.max(2, B.crowd));
    return true;
  }

  /** Stand-ins for what first shows on a hit or a collapse, drawn once out of sight so their shaders are ready. */
  function warm() {
    gather();
    for (const m of probe.children) m.visible = true;
    C.scene.add(probe);
  }
  function gather() {
    if (!probe) {
      probe = new THREE.Group(); probe.name = 'air-wreck-probe';
      const tex = (srgb) => { const t = new THREE.DataTexture(new Uint8Array(16).fill(128), 2, 2, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
      g.setIndex([0, 1, 2]);
      // Matches the grit bed of ruins.js.
      const bed = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex(true), normalMap: tex(false), normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true, roughness: 0.95, metalness: 0 }));
      bed.receiveShadow = true;
      // Matches the rubble of scars.js.
      const ico = new THREE.IcosahedronGeometry(0, 0);
      const bits = new THREE.InstancedMesh(ico, new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), 1);
      bits.setColorAt(0, new THREE.Color(0, 0, 0));
      bits.receiveShadow = bits.castShadow = true;
      for (const m of [bed, bits]) {
        m.frustumCulled = false;
        m.onAfterRender = (r, sc) => { if (!(D.FPPrelink && D.FPPrelink.walking) && !sc.overrideMaterial) m.visible = false; };
        probe.add(m);
      }
    }
  }

  const safe = (fn, dflt) => (...a) => { try { return fn(...a); } catch (e) { console.warn('air ruin skipped', e); return dflt; } };

  const api = {
    stats, off: false, patch, sync, smoke, plan, sizeOf, sitesOf,
    fall: safe(fall, false), prepare: safe(prepare, true), blast: safe(blast, false),
    /** Those stand-ins, whose shaders and the ones `patch` dresses may be linked ahead of a flight. */
    probe(three) {
      if (C) return [];
      THREE = three; uniforms();
      gather();
      return probe.children.map((o) => [o.geometry, o.material, o]);
    },
    /** ctx: { game, scene, camera, ground(x, z), fx, sun, hemi, dir }. */
    enter(three, ctx) {
      THREE = three; uniforms();
      C = Object.assign({ eye: new THREE.Vector3(), terrain: { heightAt: ctx.ground }, real: ctx.fx, n: 0 }, ctx);
      let puffs = 0;
      // Fewer, darker columns than at ground level: from the air they would bury the base.
      C.fx = ctx.fx ? { burn: (x, y, z, k) => { if (!api.off && puffs++ % 2 === 0) ctx.fx.burn(x, y, z, Math.max(0.55, k * 0.85)); } } : null;
      warm();
    },
    update(dt) {
      if (!C) return;
      if (C.sun && C.dir) {
        const s = C.sun, k = s.intensity / Math.PI;
        U.aSun.value.set(s.color.r * k, s.color.g * k, s.color.b * k);
        U.aDir.value.copy(C.dir);
        const h = C.hemi, hk = h ? h.intensity / Math.PI + 0.25 : 0.5;
        if (h) U.aAmb.value.set(h.color.r * hk, h.color.g * hk, h.color.b * hk);
      }
      if (blasts.size && ++C.n % 120 === 0) blasts.clear();
      if (!D.FPRuins) return;
      const list = D.FPRuins.stats().list;
      if (list.length) {
        // Measured from the nearest ruin, so that none in sight drops out.
        const cam = C.camera.position;
        let best = list[0], bd = 1e9;
        for (const r of list) { const d = Math.hypot(r.x - cam.x, r.z - cam.z); if (d < bd) (bd = d), (best = r); }
        const s = Math.min(1, 100 / Math.max(bd, 1));
        C.eye.set(best.x + (cam.x - best.x) * s, cam.y, best.z + (cam.z - best.z) * s);
      }
      D.FPRuins.update(dt);
      if (laying.length) laying = laying.filter((L) => {
        if (L.r.laying) return true;
        if (list.includes(L.r)) try { settle(L); } catch (e) { console.warn('air ruin skipped', e); }
        return false;
      });
      for (const r of list) r.W.s.w = -2000;
    },
    leave() {
      for (const v of live) { const A = v.airWreck; wear(A, false); v.obj.removeEventListener('added', A.hook); delete v.airWreck; }
      live = new Set();
      blasts.clear();
      if (root) { if (D.FPRuins) D.FPRuins.clear(); root.removeFromParent(); root = null; }
      else if (readied) D.FPRuins.clear();
      readied = false; laying = [];
      if (probe) probe.removeFromParent();
      C = null;
    },
    /** The fittings of `v` have changed (js/fp/airunload.js). */
    refit(v) {
      const A = v.airWreck;
      if (!A) return;
      wear(A, false);
      const body = v.obj.children.find((c) => c.name === 'body');
      A.fit = A.holes.length ? A.S.list.filter((e) => e.o.parent === body && e.g1.userData.added && !e.g1.index).map((e) => ({ e, g: null, own: null })) : [];
      A.mask = 0; A.rev = -1;
      A.hook();
    },
    /** For comparison. */
    toggle(on) {
      api.off = !on;
      for (const v of live) v.airWreck.hook();
      if (root) root.visible = on;
    },
  };
  D.AirWreck = api;
})(typeof window !== 'undefined' ? window : globalThis);
