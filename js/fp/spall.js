/* global Dune2 */
/**
 * Battle damage on standing buildings as the tank view draws it. The scars are
 * those of js/fp/scars.js, bound per draw in the same way; only their look in the
 * ground view's branch of the building shaders (js/fp/models.js) is new.
 * Concrete spalls into deep, faceted craters of fresh aggregate and breaks through
 * to bent rebar and the rooms behind; sheet steel dishes, buckles and tears open in
 * petals over its framing; soot climbs the wall above each breach. What was knocked
 * out of the wall lies in a low heap at its foot. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SCARS = 16, BASE = 0.8;

  // ---------- shading ----------

  const PARS = `
    float dSun = 1.0;
    // Pieces of broken stuff: x distance to the nearest border, y the piece's own number, zw from its middle.
    vec4 dCell(vec2 x){
      vec2 i = floor(x), f = fract(x), best = vec2(0.0), bo = vec2(0.0); float a = 8.0, b = 8.0;
      for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
        vec2 o = vec2(float(k), float(j));
        vec2 r = o + vec2(wh(i + o), wh(i + o + 17.3)) * 0.8 + 0.1 - f;
        float d = dot(r, r);
        if (d < a) { b = a; a = d; best = r; bo = o; } else if (d < b) b = d;
      }
      return vec4(sqrt(b) - sqrt(a), wh(i + bo + 5.1), -best);
    }
    float dLod;
    // Wounds spread as the building weakens.
    float dGrow(float hurt, float type){ return 0.85 + 0.3 * hurt + 0.1 * step(1.5, type); }
    vec3 dTex(vec2 uv, float k){ return textureLod(tWear, uv, clamp(dLod + log2(k), 0.0, 9.0)).rgb; }
    vec3 dGrit(vec2 uv, float k){ return textureLod(tGrain, uv, clamp(dLod + log2(k), 0.0, 9.0)).rgb - 0.5; }
    // Angle round a point as 0..1, without trigonometry.
    float dTurn(vec2 p){ vec2 a = abs(p); float t = a.y / (a.x + a.y + 1e-5); t = p.x < 0.0 ? 2.0 - t : t; return (p.y < 0.0 ? 4.0 - t : t) * 0.25; }
    float dRingT(float a, float n, float sd){
      float t = fract(a) * n, i = floor(t);
      return mix(wh(vec2(i, sd)), wh(vec2(mod(i + 1.0, n), sd)), t - i);
    }
    // How far out in the break a point lies: 1 on its rim. p in radii.
    float dShape(vec2 p, float sd, vec2 asp){
      vec2 q = p * asp;
      float a = dTurn(q);
      return length(q) / (0.78 + 0.42 * dRingT(a, 7.0, sd) + 0.16 * (dRingT(a + 0.16, 17.0, sd + 3.0) - 0.5));
    }
    // Torn sheet: petals left pointing inward between splits. Returns the distance in radii past the tear; flap gets (across, along, id).
    float dTear(vec2 p, float sd, float cr, vec2 asp, out vec3 flap){
      vec2 q = p * asp;
      float r = length(q), a = dTurn(q);
      float n = 5.0 + floor(wh(vec2(sd, 1.0)) * 4.0);
      a += (dRingT(a, 5.0, sd + 8.0) - 0.5) * 0.09;
      float t = fract(a) * n, i = floor(t), f = t - i;
      float id = wh(vec2(i, sd + 2.0)), id2 = wh(vec2(i, sd + 9.0));
      float tip = 0.25 + 0.5 * id2;
      float w = f < tip ? f / tip : (1.0 - f) / (1.0 - tip);   // 0 in a split, 1 at the tip
      float root = cr * (1.0 + 0.5 * id), len = cr * (0.2 + 0.65 * id2);
      float edge = root - len * pow(w, 0.8);
      flap = vec3(w, clamp((root + 0.12 - r) / (len + 0.12), 0.0, 1.0), id);
      return r - edge;
    }
    // What is seen through a hole: a dim room with its floor, ceiling and the things in it. m, ray in metres.
    vec3 dRoom(vec2 m, vec2 ray, float sd, float lod, float steel, out float deep){
      float fl = -1.25 - 0.5 * wh(vec2(sd, 4.0)), ce = 1.5 + 0.6 * wh(vec2(sd, 5.0)) + steel, bk = 4.5, sx = 3.2;
      float ty = ray.y < 0.0 ? (fl - m.y) / min(ray.y, -1e-3) : (ce - m.y) / max(ray.y, 1e-3);
      float tx = ((ray.x < 0.0 ? -sx : sx) - m.x) / (abs(ray.x) < 1e-3 ? 1e-3 : ray.x);
      ty = max(ty, 0.0); tx = max(tx, 0.0);
      float t = min(bk, min(tx, ty));
      vec3 h = vec3(m + ray * t, t);
      deep = t;
      vec2 uv = t >= bk ? h.xy : ty < tx ? h.xz : h.zy;
      vec3 n = textureLod(tWear, uv * 0.23 + sd * 0.31, lod + 1.0).rgb;
      float k = t >= bk ? 0.8 : ty < tx ? (ray.y < 0.0 ? 1.5 : 0.45) : 0.65;
      // Daylight falling in through the hole.
      float pool = exp(-dot(h.xy - vec2(0.0, -0.35 * t), h.xy - vec2(0.0, -0.35 * t)) * 0.45) * exp(-t * 0.45);
      vec3 c = vec3(0.05, 0.045, 0.04) * k * (0.35 + pool * 2.6) * (0.6 + n.b * 0.8 + (n.g - 0.5) * 0.5);
      if (t >= bk) {
        // A doorway and a pier on the far wall, wreckage heaped before it.
        float dx = abs(h.x - (wh(vec2(sd, 6.0)) - 0.5) * 3.0);
        c *= mix(0.35, 1.0, smoothstep(0.55, 0.65, dx + step(fl + 2.2, h.y) * 9.0));
        c *= 1.0 + 0.6 * step(abs(fract(h.x / 2.6 + sd) - 0.5), 0.08);
        float heap = fl + 0.3 + 1.2 * n.b;
        c = mix(c, c * 1.5 + 0.004, step(h.y, heap) * (0.6 + n.g * 0.6));
      }
      // A fallen beam or slab slanting across, part way in.
      float tm = 1.3 + wh(vec2(sd, 7.0));
      vec2 s = m + ray * tm;
      float sl = (wh(vec2(sd, 8.0)) - 0.5) * 1.6;
      float beamD = abs(s.y - s.x * sl + 0.5 - wh(vec2(sd, 3.0)) * 0.6);
      float on = (1.0 - smoothstep(0.07, 0.12, beamD + (n.g - 0.5) * 0.08)) * step(tm, t) * step(0.4, wh(vec2(sd, 15.0)));
      float post = (1.0 - smoothstep(0.12, 0.15, abs(s.x - (wh(vec2(sd, 2.0)) - 0.5) * 2.4))) * step(tm, t) * step(0.6, wh(vec2(sd, 11.0)));
      c = mix(c, vec3(0.06, 0.054, 0.048) * (0.5 + n.g * 0.9) * (0.7 + 0.6 * smoothstep(-0.1, 0.12, s.y - s.x * sl + 0.5 - wh(vec2(sd, 3.0)) * 0.6)), max(on, post * 0.8));
      return c;
    }`;

  /** The old overall scorch, kept for rubble and machinery that carry no scars. */
  const plain = (kind) => {
    const s = D.FPScars.DAMAGE(kind), i = s.indexOf('for (int i = 0;');
    return s.slice(0, i).replace('if (wState.x > 0.0 || wState.y > 0.0) {', 'if (wState.x > 0.0 && wState.y <= 0.0) {') + '}';
  };

  const CONCRETE = `
        // Cracks running out from the hit, and the pocks of fragments.
        float turn = dTurn(p);
        if (dR < 2.2 && dR > 0.6) {
          float wob = (dTex(p * 0.35 + sd * 0.21, 0.25).b - 0.5) * 0.9 + (n1.g - 0.5) * 0.06;
          float ca = fract(turn + wob * 0.1) * 7.0;
          float ci = mod(floor(ca), 7.0), cf = fract(ca) - 0.5;
          float len = 1.3 + 0.9 * wh(vec2(ci, sd + 4.0));
          float cd = abs(cf) * 6.2831853 / 7.0 * dR * R;          // metres off the crack
          float cw = 0.016 * (1.0 - smoothstep(0.8, len, dR)) + 0.002;
          float crack = (1.0 - smoothstep(cw, cw + px * 1.2, cd)) * step(dR, len) * min(1.0, 0.012 / (px + 0.004) + 0.25) * dKeep;
          crack *= step(0.25, wh(vec2(ci, sd + 6.0)));
          col *= 1.0 - crack * 0.8;
          wShade = min(wShade, 1.0 - crack * 0.5);
          // Powdered cement thrown round the spall, most of it below.
          float dusting = (1.0 - smoothstep(0.95, 1.9, dR + (n1.g - 0.5) * 0.9)) * dKeep * mix(1.0, 0.45, up * smoothstep(-0.2, 0.8, p.y));
          col = mix(col, fresh * 0.95, dusting * 0.3);
          if (dR < 2.0 && near > 0.0) {
            vec2 gq = p * R * 3.4 + sd;
            vec2 gi = floor(gq);
            if (wh(gi) < 0.4 - dR * 0.19) {
            vec2 go = fract(gq) - (0.25 + 0.5 * vec2(wh(gi + 3.1), wh(gi + 7.7)));
            float gs = 0.08 + 0.14 * wh(gi + 1.3);
            float on = step(wh(gi), 0.4 - dR * 0.19) * dKeep * near;
            float gd = length(go * vec2(1.0, 0.7 + wh(gi + 2.2) * 0.7)) + (n1.g - 0.5) * 0.2;
            float chip = (1.0 - smoothstep(gs, gs + 0.03 + px * 3.4, gd)) * on;
            col = mix(col, fresh * (0.7 + 0.4 * clamp(-go.y / gs, -1.0, 1.0)), chip * 0.7);
            col *= 1.0 - (1.0 - smoothstep(gs * 0.3, gs * 0.45 + px * 3.4, gd)) * on * 0.6;
            }
          }
        }
        if (dR < 1.75) {
          // Broken in chunks: the outline follows the pieces that came away.
          float warp = (dTex(p * 0.21 + sd * 0.137, 0.15).g - 0.5) * 0.3;
          float f0 = dShape(p, sd, asp) + warp;
          if (f0 < 1.45) {
          vec2 cq = p * R * 2.6 + sd * 3.0 + (n1.g - 0.5) * 0.25;
          vec4 C = dCell(cq);
          vec2 cc = p - C.zw / (2.6 * R);
          float f = mix(f0, dShape(cc, sd, asp) + warp, 0.55) + (n1.g - 0.5) * 0.12;
          float e = max(aa * 0.8, 0.012);
          float pit = (1.0 - smoothstep(1.0 - e, 1.0 + e, f)) * dKeep;
          // The lip: a dark hairline where the face broke off.
          float lip = (1.0 - smoothstep(1.0, 1.0 + 0.03 + e * 1.5, f)) * (1.0 - pit) * dKeep;
          col *= 1.0 - lip * 0.45;
          if (pit > 0.0) {
            float depth = (0.3 + 0.12 * open) * min(R, 1.6);       // metres
            // Walk down into the crater.
            float inv = f0 / max(dR, 0.05);   // the outline's scale, held across the short walk
            float t = clamp((1.0 - f0) * 1.7, 0.0, 1.0);
            vec2 q = p + ray * (depth * t) / R;
            t = clamp((1.0 - length(q) * inv) * 1.7, 0.0, 1.0);
            q = p + ray * (depth * t) / R;
            t = 0.5 * (t + clamp((1.0 - length(q) * inv) * 1.7, 0.0, 1.0));
            q = p + ray * (depth * t) / R;
            float fq = length(q) * inv;
            vec2 mq = q * R;
            vec4 F = dCell(mq * 4.5 + sd + (n1.g - 0.5) * 0.3);
            vec3 g1 = dGrit(mq * 0.9 + sd * 0.37, 0.9), g2 = dGrit(mq * 0.31 + sd * 0.11, 0.31);
            vec2 dir = q / max(length(q), 1e-3);
            float bowl = clamp((1.0 - fq) * 1.7, 0.0, 1.0);
            // Each broken face leans its own way inside the bowl.
            vec2 facet = (vec2(F.y, fract(F.y * 7.31)) - 0.5) * 1.3 + (vec2(C.y, fract(C.y * 5.17)) - 0.5) * 0.7;
            vec2 tilt = -dir * (1.3 - 0.7 * bowl) + facet * (0.4 + 0.6 * mid) + (g1.rg * 1.6 + g2.rg * 1.4) * (0.4 + 0.6 * mid);
            // Aggregate: stones of several tones in a paler matrix.
            vec3 rawC = fresh * (0.82 + 0.3 * F.y) * (0.9 + 0.2 * C.y);
            rawC *= clamp(1.0 + g1.b * 1.5 + g2.b * 1.2, 0.55, 1.5);
            rawC *= 0.72 + 0.28 * smoothstep(0.0, 0.12, F.x + (1.0 - mid));
            // Scorched toward the middle and on the upper side.
            float burnK = smoothstep(0.3, 1.0, bowl + (n1.b - 0.5) * 1.2 + (n1.g - 0.5) * 0.3 + dir.y * 0.4 * up + dSoot * 0.25) * (0.6 + 0.3 * open);
            rawC = mix(rawC, vec3(0.05, 0.045, 0.04) * (1.0 + g1.b * 2.0), burnK);
            // The rim's shadow across the crater.
            float lit = 1.0;
            if (ln > 0.0) {
              float fs = length(q + lray * (depth * t) / R) * inv;
              float fs2 = length(q + lray * (depth * t * 0.5) / R) * inv;
              lit = 1.0 - smoothstep(0.85, 1.1, max(fs, fs2 + 0.25)) * smoothstep(0.0, 0.15, t);
              lit = mix(0.12, 1.0, lit);
            }
            // Faces turned to the sky take more of its light.
            float sky = clamp(0.92 + tilt.y * 0.55 * up, 0.4, 1.35) * mix(1.05, 0.55, bowl);
            rawC *= clamp(0.9 + tilt.y * 0.25 * up, 0.6, 1.12);
            vec3 inC = rawC;
            float hole = 0.0, bar = 0.0;
            if (open > 0.01) {
              float cr = mix(0.0, 0.58 + 0.12 * breach, open);
              vec2 hq = q - (vec2(wh(vec2(sd, 21.0)), wh(vec2(sd, 22.0))) - 0.5) * 0.15;
              float h0 = dShape(hq, sd + 40.0, asp) + warp, hinv = h0 / max(length(hq), 0.05);
              float hf = mix(h0, length(hq - F.zw / (4.5 * R)) * hinv, 0.6);
              hole = 1.0 - smoothstep(cr - e, cr + e, hf);
              if (hole > 0.0) {
                // Through the thickness of the wall.
                float th = 0.32;
                vec2 q2 = hq + ray * th / R;
                float hf2 = length(q2) * hinv;
                float thru = 1.0 - smoothstep(cr * 0.92 - e, cr * 0.92 + e, hf2);
                vec3 reveal = fresh * (0.55 + 0.4 * F.y) * clamp(1.0 + g1.b * 1.5, 0.6, 1.4);
                reveal *= mix(0.75, 0.3, clamp((hf2 - cr) * 3.0, 0.0, 1.0) * 0.5 + 0.4);
                float deep;
                vec3 room = dRoom(q2 * R, ray, sd, dLod, 0.0, deep);
                if (up < 0.5) room *= 0.6;
                vec3 hc = mix(reveal, room, thru);
                // Reinforcing bars, bowed in by the blast and some snapped.
                vec2 bq = (q + ray * 0.1 / R) * R;
                float inner0 = 1.0 - smoothstep(0.0, cr, hf);
                vec2 bend = bq - (hq * R) * 0.22 * inner0 + vec2(0.0, 0.1 * inner0);
                bend += sin(bq.yx * 3.1 + sd) * (0.015 + 0.04 * inner0);
                vec2 bg = bend / 0.32 + sd * 0.37;
                vec2 bi = floor(bg + 0.5), bd = (bg - bi) * 0.32;
                float bw = 0.02;
                float cov = min(1.0, bw * 2.0 / (px + bw * 2.0) * 1.3);
                float sideX = step(0.0, hq.x) * 7.0, sideY = step(0.0, hq.y) * 7.0;
                float cutX = step(0.78, wh(vec2(bi.y, sd))) + step(cr * (0.35 + 0.6 * wh(vec2(bi.y, sd + 1.0 + sideX))), hf);
                float cutY = step(0.82, wh(vec2(bi.x, sd + 5.0))) + step(cr * (0.35 + 0.6 * wh(vec2(bi.x, sd + 2.0 + sideY))), hf);
                float bx = (1.0 - smoothstep(bw, bw + px, abs(bd.y))) * min(cutX, 1.0);
                float by = (1.0 - smoothstep(bw, bw + px, abs(bd.x))) * min(cutY, 1.0);
                bar = max(bx, by) * cov;
                float rnd = bx > by ? bd.y / bw : -bd.x / bw;
                float rib = 0.85 + 0.15 * sin((bq.x + bq.y) * 160.0) * close;
                vec3 barC = vec3(0.13, 0.075, 0.05) * (0.75 + 0.55 * clamp(rnd, -1.0, 1.0)) * rib;
                hc = mix(hc, barC, bar);
                inC = mix(inC, hc, hole);
                float inner = hole * thru * (1.0 - bar);
                lit = mix(lit, mix(0.5, 0.0, thru) + bar * 0.5 * thru, hole);
                sky = mix(sky, mix(0.7, 1.0, thru), hole);
                tilt = mix(tilt, tilt * 0.3 * (1.0 - thru), hole);
                if (ember > 0.0) {
                  vec2 em = (q + ray * 1.5 / R) * R;
                  float fl = dTex(vec2(em.x * 0.5 + sd, em.y * 0.4 - wState.w * 0.12), 0.5).b;
                  float glow = smoothstep(-0.2, -1.4, em.y) * smoothstep(0.45, 0.8, fl + 0.06 * sin(wState.w * 3.0 + sd)) * (0.4 + 0.8 * dTex(em * 1.3 + sd, 1.3).g);
                  wGlow += vec3(0.9, 0.22, 0.03) * glow * glow * inner * ember * pit * 0.6;
                }
              }
            }
            col = mix(col, inC, pit);
            wTilt = mix(wTilt, T * tilt.x + B * tilt.y, pit);
            wFlat = max(wFlat, pit);
            wShade = mix(wShade, sky, pit);
            dSun = mix(dSun, lit, pit);
          }
          }
        }`;

  const METAL = `
        if (dR < 1.9) {
          vec2 dir = p / max(dR, 1e-3);
          float a = dTurn(p);
          float cr = mix(0.36 + 0.05 * hurt, 0.55, open) * (0.85 + 0.3 * wh(vec2(sd, 12.0)));
          vec3 flap;
          vec3 g0 = dGrit(p * R * 0.12 + sd * 0.7, 0.12);
          float td = dTear(p, sd, cr, asp, flap) + (n1.g - 0.5) * 0.1;
          // Splits run on past the root of each petal.
          float split = (1.0 - smoothstep(0.0, 0.05 + aa, flap.x * max(dR, 0.2) * 0.8)) * (1.0 - smoothstep(cr * 1.2, cr * (1.5 + 0.7 * flap.z), dR));
          float e = max(aa, 0.008);
          float hole = max(1.0 - smoothstep(-e, e, td), split * 0.85 * near) * dKeep * dOpen * smoothstep(0.55, 0.75, dot(bN, N));
          // The dish pressed into the sheet, creased in rays.
          float dish = (1.0 - smoothstep(cr, 1.5, dR + (n1.b - 0.5) * 0.6)) * dKeep * (1.0 - smoothstep(1.6, 1.9, dR));
          float crease = dRingT(a, 11.0, sd + 5.0), crease2 = dRingT(a + 0.013, 11.0, sd + 5.0);
          float wave = g0.r, wave2 = g0.g;
          vec2 tang = vec2(-dir.y, dir.x);
          vec2 tilt = -dir * dish * 0.55 + tang * (crease - crease2) * 5.0 * dish + vec2(0.0, (wave - wave2) * 1.2) * dish;
          // Each petal curls its own way.
          float curl = flap.y * dOpen;
          float way = flap.z > 0.45 ? 1.0 : -1.0;
          tilt += (dir * way * 1.1 + tang * (flap.z - 0.5) * 1.6) * curl * dKeep;
          // Paint burnt off round the hole, blistered beyond.
          float heat = (1.0 - smoothstep(cr * 0.9, cr + 0.75, dR + (n1.g - 0.5) * 0.7 + (n1.b - 0.5) * 0.6)) * dKeep * (1.0 - smoothstep(1.6, 1.9, dR));
          vec3 g1 = dGrit(p * R * 0.8 + sd * 0.3, 0.8);
          vec3 burnt = mix(vec3(0.11, 0.065, 0.04), vec3(0.045, 0.042, 0.04), smoothstep(0.3, 0.8, heat + g1.b)) * (1.0 + g1.b * 1.5) * detail;
          float paintOff = smoothstep(0.25, 0.4, heat + (n1.g - 0.5) * 0.4);
          vec3 mc = mix(col, col * vec3(0.75, 0.62, 0.55), smoothstep(0.0, 0.3, heat) * 0.7);
          mc = mix(mc, burnt * BURN, paintOff * 0.92);
          // Creases catch and lose the sky.
          float sky = clamp(1.0 + (tilt.y * 0.5 + tilt.x * 0.15) * up, 0.55, 1.5);
          mc *= mix(1.0, 0.8 + 0.4 * crease, dish * 0.6);
          // Bare, bright metal along the tear and on the curled faces.
          float bare = (1.0 - smoothstep(0.0, 0.025 + e, td)) * dKeep * dOpen;
          float scrape = curl * step(0.45, flap.z) * smoothstep(0.35, 0.6, n1.g + 0.2) * dKeep;
          mc = mix(mc, vec3(0.3, 0.29, 0.28) * BARE * (0.8 + g1.b), max(bare * 0.8, scrape * 0.6));
          // Outward petals show their dull inner face; inward ones fall into shade.
          mc = mix(mc, way > 0.0 ? mix(col, vec3(0.15, 0.125, 0.105) * BARE, 0.6) * (0.55 + 0.7 * flap.x + g1.b * 1.5) * (1.1 - 0.5 * curl) : mc * 0.45, smoothstep(0.05, 0.4, curl) * dKeep * 0.8);
          mc *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.12, flap.x)) * smoothstep(0.0, 0.2, curl) * dKeep;
          // Shrapnel holes.
          if (near > 0.0) {
            vec2 gq = p * R * 3.0 + sd;
            vec2 gi = floor(gq);
            if (wh(gi) < 0.3 - dR * 0.14) {
            vec2 go = fract(gq) - (0.25 + 0.5 * vec2(wh(gi + 3.1), wh(gi + 7.7)));
            float gs = 0.05 + 0.08 * wh(gi + 1.3);
            float on = step(wh(gi), 0.3 - dR * 0.14) * dKeep * near * dOpen;
            float gd = length(go * vec2(1.0, 0.8 + wh(gi + 4.4) * 0.8)) + (n1.g - 0.5) * 0.06;
            mc *= 1.0 - (1.0 - smoothstep(gs, gs * 2.6 + px * 3.0, gd)) * on * 0.45;
            mc = mix(mc, vec3(0.2, 0.19, 0.18) * BARE, (1.0 - smoothstep(gs * 1.2, gs * 1.4 + px * 3.0, gd)) * on * 0.5 * step(go.y, 0.0));
            mc = mix(mc, vec3(0.01), (1.0 - smoothstep(gs, gs + px * 3.0, gd)) * on);
            tilt -= go / gs * (1.0 - smoothstep(gs, gs * 2.5, gd)) * on * 0.5;
            }
          }
          float lit = 1.0 - 0.35 * dish * clamp(dot(dir, lray / max(length(lray), 1e-3)), 0.0, 1.0) * step(0.0, ln);
          if (hole > 0.0) {
            vec2 m = p * R;
            float deep;
            vec3 room = dRoom(m, ray, sd, dLod, 1.0, deep);
            // Girts and studs just behind the skin, one of them sheared.
            vec2 s = m + ray * 0.28;
            float gy = (fract((s.y + sd * 0.3) / 1.5) - 0.5) * 1.5;
            float gx = (fract((s.x + sd * 0.7) / 1.7) - 0.5) * 1.7;
            float sag = 0.25 * sin(s.x * 1.7 + sd) * exp(-dot(s, s) * 0.8);
            float girt = (1.0 - smoothstep(0.05, 0.06 + px, abs(gy + sag))) * step(0.35, abs(s.x - (wh(vec2(sd, 3.3)) - 0.5)) + 0.3 * step(0.5, wh(vec2(floor((s.y + sd * 0.3) / 1.5), sd))));
            float stud = (1.0 - smoothstep(0.045, 0.055 + px, abs(gx + sag))) * step(0.4, wh(vec2(sd, 4.4)));
            vec3 frameC = vec3(0.085, 0.07, 0.06) * (0.7 + 0.6 * smoothstep(-0.07, 0.07, girt > stud ? gy + sag : -gx)) * (1.0 + g1.b);
            float fr = max(girt, stud) * (0.55 + 0.45 * n1.g);
            room = mix(room, frameC, fr);
            if (ember > 0.0) {
              vec2 em = m + ray * 1.5;
              float fl = dTex(vec2(em.x * 0.5 + sd, em.y * 0.4 - wState.w * 0.12), 0.5).b;
              float glow = smoothstep(-0.2, -1.4, em.y) * smoothstep(0.45, 0.8, fl + 0.06 * sin(wState.w * 3.0 + sd)) * (0.4 + 0.8 * dTex(em * 1.3 + sd, 1.3).g);
              wGlow += vec3(0.9, 0.22, 0.03) * glow * glow * hole * (1.0 - fr) * ember * 0.6;
            }
            mc = mix(mc, room * INSIDE, hole);
            lit = mix(lit, fr * 0.35, hole);
            sky = mix(sky, 1.0, hole);
            tilt *= 1.0 - hole;
          }
          col = mc;
          wTilt += T * tilt.x + B * tilt.y;
          wFlat = max(wFlat, max(hole, paintOff * 0.8));
          wShade = min(wShade, sky);
          if (sky > 1.0) col *= 1.0 + (sky - 1.0) * 0.5;
          dSun = min(dSun, lit);
        }`;

  function DAMAGE(kind) {
    const body = kind === 0 ? CONCRETE : METAL
      .replace(/BURN/g, kind === 2 ? '2.0' : '1.0').replace(/BARE/g, kind === 2 ? '1.6' : '1.0').replace(/INSIDE/g, kind === 2 ? '2.2' : '1.0');
    return `
    if (vPlan.w < -6.5) {
      // Broken stuff lying at the foot of a wall.
      dLod = log2(max(px, 1e-4) * 1024.0);
      vec3 g1 = dGrit(gm * 1.3, 1.3), g2 = dGrit(gm * 0.45 + 0.3, 0.45), g3 = dTex(gm * 0.6, 0.6);
      ${kind === 0 ? `col = base * clamp(1.05 + g1.b * 1.8 + g2.b * 1.4 + (g3.b - 0.5) * 0.8, 0.5, 1.6);
      nb = (g1.rg * 2.2 + g2.rg * 1.8) * (0.4 + 0.6 * mid); bsR = 1.0; bSand *= 0.3;` : `col = mix(col, vec3(0.05, 0.04, 0.035), smoothstep(0.4, 0.7, g3.g) * 0.7);`}
    }` + plain(kind) + `
    if (wState.y > 0.0) {
      float hurt = wState.x;
      dLod = log2(max(px, 1e-4) * 1024.0);
      vec3 T0, B0; wFrame(bN, T0, B0);
      vec2 fp = vec2(dot(vObj, T0), dot(vObj, B0)) + vSeed;
      float above = smoothstep(0.75, 1.3, y);
      vec3 wn0 = dTex(fp * 0.09, 0.09);
      // Smoke that got out under the eaves and through the joints blackens the wall in rising plumes.
      float dSoot = 0.0;
      if (hurt > 0.2) {
        float grow = smoothstep(0.2, 0.9, hurt);
        vec2 cq = vec2(fp.x / 5.5, 0.0);
        float ci = floor(cq.x);
        float ch = wh(vec2(ci, 3.7 + floor(dot(vObj, bN) * 0.2)));
        float src = 1.5 + 4.0 * wh(vec2(ci, 8.1));
        float rise = y - src;
        float cx = (fract(cq.x) - 0.5 + (ch - 0.5) * 0.3) * 5.5;
        float streak = dTex(vec2(fp.x * 0.35, fp.y * 0.04), 0.35).r;
        float wid = 0.5 + max(rise, 0.0) * 0.32;
        float col1 = (1.0 - smoothstep(wid * 0.3, wid * 1.3, abs(cx) + (wn0.b - 0.5) * 2.5)) * smoothstep(-0.4, 0.8, rise + (wn0.g - 0.5)) * (1.0 - smoothstep(2.0, 5.0 + 5.0 * grow, rise - streak * 2.0));
        col1 *= step(ch, grow * 0.75) * bSide * (1.0 - smoothstep(2.2, 2.75, abs(cx)));
        // Gathered under the head of each wall and over the roofs.
        float eaves = (1.0 - smoothstep(0.0, 1.0 + 2.5 * streak + wn0.b * 2.0, topD)) * bSide * big * grow;
        float roofS = smoothstep(0.62 - grow * 0.3, 0.85 - grow * 0.3, macro * 0.6 + wn0.b * 0.5) * bTop * above * grow;
        dSoot = max(col1 * (0.7 + 0.3 * streak) * grow, max(eaves * 0.75 * smoothstep(0.3, 0.7, wn0.b + 0.1), roofS * 0.8));
      }
      col *= 1.0 - hurt * 0.1;
      ${kind === 0 ? `
      vec3 fresh = mix(base, vec3(bl), 0.25) * vec3(1.12, 1.1, 1.07);
      fresh = clamp(fresh, vec3(0.22, 0.21, 0.19), vec3(0.42, 0.4, 0.37));
      if (hurt > 0.3 && near > 0.0 && (!boxed || min(vBox.z, vBox.w) > 1.0)) {
        float zone = smoothstep(0.68 - hurt * 0.2, 0.76 - hurt * 0.2, wn(fp * 0.4 + 4.0));
        if (zone > 0.0) {
          vec2 cp = fp * 0.7 + (vec2(wn(fp * 2.3), wn(fp * 2.3 + 9.0)) - 0.5) * 0.35 + (wn(fp * 11.0) - 0.5) * 0.04;
          float crack = (1.0 - smoothstep(0.003, 0.009 + px * 0.8, wcell(cp))) * zone * near * smoothstep(0.3, 0.6, hurt) * above;
          col *= 1.0 - crack * 0.7;
        }
      }
      // Arrises knocked away to fresh stone.
      if (boxed && hurt > 0.2) {
        float knock = (1.0 - smoothstep(0.0, 0.06 + hurt * 0.3, edgeD + (wn0.g - 0.5) * 0.35 + (flake - 0.5) * 0.3)) * (1.0 - smoothstep(0.25, 0.5, edgeD)) * smoothstep(0.2, 0.7, hurt) * smoothstep(0.3, 1.0, thin) * above;
        knock = smoothstep(0.4, 0.5, knock);
        col = mix(col, fresh * clamp(0.95 + agg.b * 1.5, 0.6, 1.3), knock * 0.85);
        nb = mix(nb, agg.rg * 2.0 * mid, knock);
      }` : ''}

      // Soot from every hit.
      float k0 = 9.0; vec4 S0 = vec4(0.0, 0.0, 0.0, 1.0), Q0 = vec4(0.0, 0.0, 1.0, 0.0);
      vec3 sn = dTex(fp * 0.13 + 0.5, 0.13);
      float streak0 = dTex(vec2(fp.x * 0.3, fp.y * 0.035), 0.3).r;
      float growR = dGrow(hurt, 2.0);
      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        vec3 rel = vObj - S.xyz;
        float R = S.w, d2 = dot(rel, rel);
        if (d2 > R * R * 64.0) continue;
        vec4 Q = wScar[i * 2 + 1];
        vec3 N = Q.xyz;
        float al = abs(dot(rel, N));
        if (al > R * 1.3) continue;
        float face = dot(bN, N);
        if (face < -0.1) continue;
        float type = fract(Q.w) * 4.0;
        vec3 T, B; wFrame(N, T, B);
        vec2 p = vec2(dot(rel, T), dot(rel, B)) / R;
        float r = length(p);
        if (type < 0.5) { if (r < 1.2 && r + 3.0 < k0) { k0 = r + 3.0; S0 = S; Q0 = Q; } continue; }
        if (r < ${kind === 0 ? '2.2' : '1.9'} * growR) {
          float k = type > 1.5 ? r * 0.8 : r;
          if (k < k0) { k0 = k; S0 = S; Q0 = Q; }
        }
        float up = 1.0 - step(0.6, abs(N.y));
        bool inHalo = r < 3.2, inPlume = up > 0.5 && p.y > -0.5 && abs(p.x) < 1.6 + p.y * 0.65;
        if (!inHalo && !inPlume) continue;
        float dKeep = (1.0 - smoothstep(R * 0.6, R * 1.3, al)) * smoothstep(-0.1, 0.5, face);
        float sd = mod(floor(Q.w), 97.0);
        float open = max(step(1.5, type), smoothstep(0.0, 0.2, hurt - (0.42 + 0.6 * wh(vec2(sd, 17.0)))));
        float s = 0.0;
        // Thrown out round the hit.
        if (inHalo) {
          float rays = dRingT(dTurn(p), 23.0, sd) * 0.6 + sn.g * 0.4;
          s = (1.0 - smoothstep(0.7, ${kind === 0 ? '1.7' : '2.0'} + open * 0.5, r + (sn.b - 0.5) * 1.6 + (rays - 0.5) * 0.8)) * mix(${kind === 0 ? '0.45' : '0.6'} + 0.2 * hurt, 0.9, open);
          s *= mix(1.0, mix(0.45, 1.0, smoothstep(-1.2, 0.6, p.y)), up) * (1.0 - smoothstep(2.6, 3.2, r));
        }
        // Drawn up the wall in a widening plume.
        if (inPlume) {
          float len = mix(2.0 + 1.5 * hurt, 4.5 + 3.0 * hurt, open);
          float lean = (fract(sd * 0.618) - 0.5) * 0.35;
          float x = p.x - lean * p.y + (sn.b - 0.5) * 0.9;
          float wid = 0.65 + 0.25 * open + max(p.y, 0.0) * 0.36;
          float plume = (1.0 - smoothstep(wid * 0.35, wid * 1.25, abs(x) + (sn.g - 0.5) * 0.5)) * smoothstep(-0.5, 0.5, p.y);
          plume *= 1.0 - smoothstep(len * 0.45, len, p.y + (0.5 - streak0) * 1.8 + (sn.b - 0.5) * 1.5);
          plume *= mix(0.4 + 0.35 * hurt, 1.0, open) * (0.8 + 0.3 * streak0);
          plume *= (1.0 - smoothstep(6.5, 7.8, r)) * (1.0 - smoothstep(1.0 + p.y * 0.65, 1.6 + p.y * 0.65, abs(p.x)));
          s = max(s, plume);
        }
        dSoot = max(dSoot, clamp(s, 0.0, 1.0) * dKeep);
      }
      dSoot *= 1.0 - wPaint * 0.35;
      col = mix(col, vec3(0.022, 0.02, 0.018) * (0.7 + wn0.g * 0.7) * ${kind === 2 ? '1.8' : '1.0'}, dSoot * 0.93);
      wFlat = max(wFlat, dSoot * 0.6);

      // One wound per pixel, kept in registers: a second pass here costs far more than it shows.
      if (k0 < 9.0) {
        vec4 S = S0, Q = Q0;
        vec3 rel = vObj - S.xyz, N = Q.xyz, T, B; wFrame(N, T, B);
        float R = S.w * (fract(Q.w) > 0.1 ? dGrow(hurt, fract(Q.w) * 4.0) : 1.0);
        float sd = mod(floor(Q.w), 97.0), type = fract(Q.w) * 4.0;
        float al = dot(rel, N);
        float dKeep = (1.0 - smoothstep(R * 0.6, R * 1.3, abs(al))) * smoothstep(-0.1, 0.5, dot(bN, N));
        vec2 p = vec2(dot(rel, T), dot(rel, B)) / R;
        float dR = length(p);
        float aa = clamp(px / R, 0.006, 0.3);
        vec3 n1 = dTex(p * R * 0.45 + sd * 0.291, 0.45);
        if (type < 0.5) {
          vec2 gq = p * 3.2 + sd;
          vec2 ci = floor(gq);
          vec2 o = fract(gq) - (0.3 + 0.4 * vec2(wh(ci + 3.1), wh(ci + 7.7)));
          float on = step(wh(ci), 0.75 - dR * 0.6) * dKeep;
          float d = length(o) + (n1.g - 0.5) * 0.1;
          float chip = (1.0 - smoothstep(0.16, 0.2 + aa * 3.0, d)) * on;
          float hole = (1.0 - smoothstep(0.05, 0.08 + aa * 3.0, d)) * on;
          col = mix(col, ${kind === 0 ? 'fresh * (0.8 - o.y * 2.0)' : 'vec3(0.2, 0.19, 0.18)'}, chip * 0.85);
          col = mix(col, vec3(0.015), hole);
        } else {
        float breach = step(1.5, type);
        float up = 1.0 - step(0.6, abs(N.y));
        float open = max(breach, smoothstep(0.0, 0.2, hurt - (0.42 + 0.6 * wh(vec2(sd, 17.0)))));
        // Thin members and fittings standing proud of the wall are scorched and chipped, never holed.
        float dOpen = (boxed ? smoothstep(0.25, 0.6, thin) : 1.0) * (1.0 - smoothstep(0.45, 0.8, al)) * smoothstep(0.5, 0.8, dot(bN, N));
        ${kind === 0 ? 'open *= dOpen; dKeep *= mix(0.6, 1.0, boxed ? smoothstep(0.1, 0.3, thin) : 1.0);' : 'if (vBox.z < 0.0 && vBox.w == 0.6 && -vBox.z < 0.4) dOpen *= 0.0;'}
        float ember = breach * step(mod(sd, 2.0), 0.5) * smoothstep(0.5, 0.85, hurt);
        vec2 asp = vec2(0.9 + 0.25 * wh(vec2(sd, 13.0)), 0.9 + 0.25 * wh(vec2(sd, 14.0)));
        vec2 ray = -vec2(dot(V, T), dot(V, B)) / max(dot(V, N), 0.3);
        float ln = dot(L, N);
        vec2 lray = vec2(dot(L, T), dot(L, B)) / max(ln, 0.25);
        ${body}
        }
      }
      bSand *= 1.0 - wFlat;
    }`;
  }

  /** Soot on painted trim: lighter overall, so that house colours still read. */
  const TRIM = `
    if (wState.x > 0.0 || wState.y > 0.0) {
      float k = wState.x * (wState.y > 0.0 ? 0.3 : 0.55) * (0.5 + wf(vObj.xy * 0.6 + vObj.z * 0.4));
      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        float ty = fract(wScar[i * 2 + 1].w) * 4.0;
        if (ty < 0.5) continue;
        vec3 rel = vObj - S.xyz;
        if (ty > 1.5 && rel.y > 0.0) rel.y *= 0.45;
        k = max(k, (1.0 - smoothstep(S.w * 0.6, S.w * 1.9, length(rel))) * (ty > 1.5 ? 1.0 : 0.75));
      }
      diffuseColor.rgb *= 1.0 - clamp(k, 0.0, 1.0) * 0.85;
    }`;

  /** Fire behind blown windows sits low in the room. */
  const GLASS = `
    if (wGlow.r > 0.0 && vBAux.z > 0.0) wGlow *= 0.15 + 0.6 * smoothstep(0.6, -1.0, vBAux.y / max(vBAux.w, 0.1));`;

  const AFTER = 'reflectedLight.directDiffuse *= dSun; reflectedLight.directSpecular *= dSun;';

  // ---------- what fell from the wall ----------

  let THREE = null;
  const stats = { built: 0, ms: 0, worst: 0, verts: 0 };
  const grounds = new WeakMap();

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** The height of whatever lies over each quarter metre of the footprint, and the model's stuff. */
  function groundOf(R, hx, hz) {
    let G = grounds.get(R.shape);
    if (G && G.hx === hx) return G;
    const C = 0.25, nx = Math.ceil((hx * 2) / C), nz = Math.ceil((hz * 2) / C);
    // Lowest and highest surface in each cell: something overhead with room beneath lets debris lie under it.
    const H = new Float32Array(nx * nz).fill(BASE), Lo = new Float32Array(nx * nz).fill(99);
    for (const f of R.shape.list) {
      if (f.area < 0.02) continue;
      const t = f.t;
      const x0 = Math.min(t[0], t[3], t[6]), x1 = Math.max(t[0], t[3], t[6]), z0 = Math.min(t[2], t[5], t[8]), z1 = Math.max(t[2], t[5], t[8]);
      const i0 = Math.max(0, Math.floor((x0 + hx) / C)), i1 = Math.min(nx - 1, Math.floor((x1 + hx) / C));
      const j0 = Math.max(0, Math.floor((z0 + hz) / C)), j1 = Math.min(nz - 1, Math.floor((z1 + hz) / C));
      const ylo = Math.min(t[1], t[4], t[7]), yhi = Math.max(t[1], t[4], t[7]);
      const det = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]);
      const flat = Math.abs(f.n[1]) > 0.3 && Math.abs(det) > 1e-6;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        let hi = yhi, lo = ylo;
        if (flat) {
          const x = (i + 0.5) * C - hx, z = (j + 0.5) * C - hz;
          const a = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / det, b = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / det, c = 1 - a - b;
          if (a < -0.02 || b < -0.02 || c < -0.02) continue;
          hi = lo = a * t[1] + b * t[4] + c * t[7];
        } else {
          // An upright face: only the cells along it.
          const x = (i + 0.5) * C - hx, z = (j + 0.5) * C - hz;
          if (Math.abs((x - t[0]) * f.n[0] + (z - t[2]) * f.n[2]) > C) continue;
        }
        const k = j * nx + i;
        if (hi > H[k]) H[k] = hi;
        if (lo < Lo[k]) Lo[k] = lo;
      }
    }
    G = { C, nx, nz, hx, hz, H, Lo };
    grounds.set(R.shape, G);
    return G;
  }

  function stuffOf(body) {
    let stone = null, slab = null, sheet = null;
    for (const o of body.children) {
      const u = o.material.userData;
      if (!u.bldg || !o.geometry.attributes.color) continue;
      if (u.kind === 0) { if (u.uvScale === 5.5) slab = o; else stone = stone || o; } else if (u.kind === 1) sheet = o;
    }
    const tone = (o, d) => {
      if (!o) return d;
      const c = o.geometry.attributes.color.array, n = c.length / 3, s = [0, 0, 0];
      let m = 0;
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 200))) { s[0] += c[i * 3]; s[1] += c[i * 3 + 1]; s[2] += c[i * 3 + 2]; m++; }
      return m ? s.map((v) => v / m) : d;
    };
    const src = stone || slab;
    if (!src) return null;
    return { stone: src.material, sheet: sheet && sheet.material, tone: tone(src, [0.3, 0.25, 0.18]), paint: tone(sheet, [0.2, 0.2, 0.2]) };
  }

  /** Where debris from one scar comes to rest, or null. */
  function restOf(G, s) {
    const l = Math.hypot(s.n[0], s.n[2]);
    if (l < 0.5) return null;
    const ox = s.n[0] / l, oz = s.n[2] / l;
    const cell = (x, z) => {
      const i = Math.floor((x + G.hx) / G.C), j = Math.floor((z + G.hz) / G.C);
      return i < 0 || j < 0 || i >= G.nx || j >= G.nz ? -1 : j * G.nx + i;
    };
    // Step out past piers, sills and ledges to the lowest floor near by.
    let best = null;
    for (let o = 0.3; o < 3.4; o += 0.2) {
      const x = s.p[0] + ox * o, z = s.p[2] + oz * o, k = cell(x, z);
      if (k < 0) break;
      const floor = G.Lo[k] > BASE + 1.6 ? BASE : G.H[k];
      if (floor > s.p[1] - 0.6 || floor > BASE + 1.3) { if (best && o > best.o + 0.6) break; continue; }
      if (best && (floor > best.floor - 0.3 || o > best.o + 1.2)) { if (o > best.o + 1.2) break; continue; }
      best = { x, z, ox, oz, floor, cell, o };
      if (floor < BASE + 0.1) break;
    }
    return best;
  }

  /** A broken block: one flat cast face, rough fractured sides and a snapped corner. */
  function chunk(K, R, f, o, len, wid, th, col, raw) {
    const n = 5 + Math.floor(R() * 2), top = [], mid = [], bot = [], turn = R() * 3;
    for (let i = 0; i < n; i++) {
      const a = turn + ((i + (R() - 0.5) * 0.5) / n) * 6.2832, c = Math.cos(a), s = Math.sin(a);
      const m = Math.max(Math.abs(c), Math.abs(s)), r = (0.75 + R() * 0.3) / (0.4 + 0.6 * m);
      const u = c * len * r, w = s * wid * r, e = 0.95 + R() * 0.25, g = 0.7 + R() * 0.3;
      top.push(f(u * 0.9, th * 0.5, w * 0.9));
      mid.push(f(u * e, th * (R() - 0.3) * 0.5, w * e));
      bot.push(f(u * g, -th * 0.6, w * g));
    }
    for (let i = 1; i < n - 1; i++) K.tri(top[0], top[i], top[i + 1], col, o);
    const side = col.map((c, i) => c * 0.5 + raw[i] * 0.5);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, k = 0.7 + R() * 0.4;
      K.quad(mid[i], mid[j], top[j], top[i], side, o, k * 0.9, k);
      K.quad(bot[i], bot[j], mid[j], mid[i], side, o, k * 0.45, k * 0.85);
    }
  }

  /** One heap, laid into the kits. */
  function heap(kit, K, M, G, s, at, tone, paint, size) {
    const room = Math.min(1, Math.min(G.hx, G.hz) / 9);
    const R = rng(s.seed * 31 + Math.round(s.p[0] * 10) * 7 + Math.round(s.p[2] * 10));
    const metal = s.kind !== 0;
    const reach = (1.0 + 1.1 * size) * Math.min(1.2, s.r / 1.3) * room, wide = (1.1 + 1.3 * size) * Math.min(1.2, s.r / 1.3) * room, high = metal ? 0.08 + 0.1 * size : 0.14 + 0.32 * size;
    const lim = (v, h) => Math.max(-h + 0.45, Math.min(h - 0.45, v));
    const free = (x, z) => {
      if (Math.abs(x) > G.hx - 0.5 || Math.abs(z) > G.hz - 0.5) return false;
      const k = at.cell(x, z);
      return k >= 0 && (Math.abs(G.H[k] - at.floor) < 0.3 || (at.floor === BASE && G.Lo[k] > BASE + 1.6));
    };
    const spot = (o, w) => [at.x + at.ox * o - at.oz * w, at.z + at.oz * o + at.ox * w];
    const mound = (o, w) => { const d = Math.hypot(Math.max(o, 0) / reach, w / wide); return d >= 1 ? 0 : high * (1 - d) * (1 - d * 0.6); };
    const grey = (tone[0] + tone[1] + tone[2]) / 3;
    const fresh = tone.map((c) => (c * 0.7 + grey * 0.3) * 1.2);
    const pick = () => { const q = R(), k = 0.75 + R() * 0.4; const c = q < 0.45 ? fresh : q < 0.85 ? tone : [0.08, 0.075, 0.07]; return c.map((v) => v * k); };

    // The bed of crushed stuff.
    if (!metal) {
      const NA = 12, NR = 5, grid = [];
      const bed = tone.map((c) => c * 0.85);
      for (let a = 0; a <= NA; a++) {
        const row = [], ang = (a / NA - 0.5) * Math.PI;
        const rag = 0.8 + R() * 0.4;
        for (let r = 0; r <= NR; r++) {
          const d = (r / NR) * (r === NR ? rag : 1);
          let o = Math.cos(ang) * d * reach * 0.75 - 0.25, w = Math.sin(ang) * d * wide * 0.75;
          let [x, z] = spot(o, w);
          let hgt = mound(Math.max(o, 0) / 0.75, w / 0.75) * (0.5 + R() * 0.8);
          if (r === NR || !free(x, z)) hgt = -0.06;
          if (r > 0 && r < NR && !free(x, z)) { o *= 0.5; w *= 0.7; [x, z] = spot(o, w); }
          row.push([lim(x, G.hx), at.floor + hgt, lim(z, G.hz)]);
        }
        grid.push(row);
      }
      K.begin(at.floor - 1, at.floor + 3, R(), 1.2);
      const below = [at.x, at.floor - 20, at.z];
      for (let a = 0; a < NA; a++) for (let r = 0; r < NR; r++) {
        const k = 0.65 + R() * 0.6;
        K.quad(grid[a][r], grid[a + 1][r], grid[a + 1][r + 1], grid[a][r + 1], bed, below, k, k * 0.95);
      }
    }
    const place = (spread) => {
      for (let t = 0; t < 4; t++) {
        const o = 0.1 + Math.pow(R(), 1.5) * reach * spread, w = (R() + R() - 1) * wide * spread;
        const [x, z] = spot(o, w);
        if (free(x, z)) return [x, at.floor + (metal ? 0 : mound(o / 0.75, w / 0.75) * 0.7), z];
      }
      return null;
    };
    // Broken slabs of the wall's face.
    const slabs = metal ? 0 : Math.round((3 + 11 * size) * room);
    for (let i = 0; i < slabs; i++) {
      const c = place(1.15); if (!c) continue;
      const len = (0.12 + R() * R() * 0.28) * (0.8 + 0.6 * size), th = 0.1 + R() * 0.16;
      c[1] = Math.min(c[1] + th * 0.3, at.floor + 0.5);
      K.begin(c[1] - 1, c[1] + 3, R(), 1.2);
      chunk(K, R, kit.frame(c[0], c[1], c[2], R() * 6.28, (R() - 0.5) * 1.1, (R() - 0.5) * 1.1), c, len, len * (0.6 + R() * 0.4), th, pick(), fresh);
    }
    const chips = Math.round(((metal ? 6 : 12) + (metal ? 6 : 24) * size) * room);
    K.begin(at.floor - 1, at.floor + 3, R(), 1.2);
    for (let i = 0; i < chips; i++) {
      const c = place(1.5); if (!c) continue;
      kit.chip(K, R, c[0], c[1], c[2], 0.05 + R() * R() * 0.16, pick());
    }
    // A length of bent bar.
    if (!metal && size > 0.6) {
      const c = place(0.8);
      if (c) {
        const a = R() * 6.28, dx = Math.cos(a) * 0.5, dz = Math.sin(a) * 0.5;
        kit.beam(K, [lim(c[0] - dx, G.hx), c[1] + 0.05, lim(c[2] - dz, G.hz)], [c[0], c[1] + 0.16, c[2]], [lim(c[0] + dx * 0.8 - dz * 0.4, G.hx), c[1] + 0.08, lim(c[2] + dz * 0.8 + dx * 0.4, G.hz)], 0.018, [0.08, 0.04, 0.025]);
      }
    }
    // Torn, buckled sheet.
    if (metal && M) {
      const n = Math.round(2 + 4 * size);
      for (let i = 0; i < n; i++) {
        const c = place(1.2); if (!c) continue;
        const len = (0.22 + R() * 0.28) * (0.8 + 0.5 * size), k = 0.5 + R() * 0.5;
        c[1] += 0.1 + i * 0.015;
        M.begin(c[1] - 1, c[1] + 3, R(), 1.5);
        const pg = (paint[0] + paint[1] + paint[2]) / 3;
        kit.panel(M, R, kit.frame(c[0], c[1], c[2], R() * 6.28, (R() - 0.5) * 0.3, (R() - 0.5) * 0.3), c, len, len * 0.6, paint.map((v, q) => (v * 0.5 + pg * 0.5) * k * [1.05, 0.95, 0.85][q]));
      }
    }
  }

  function holder(v) {
    const g = new THREE.Group();
    g.name = 'spall';
    const home = v.obj.parent;
    const hook = () => { g.visible = v.obj.parent === home && !api.off; };
    v.obj.addEventListener('added', hook);
    g.clearAll = () => { for (const m of g.children.slice()) { g.remove(m); m.geometry.dispose(); } };
    g.dispose = () => { g.clearAll(); v.obj.removeEventListener('added', hook); g.removeFromParent(); };
    g.spall = true;
    v.obj.add(g);
    return g;
  }

  let frameAt = -1, spent = 0;

  const api = {
    PARS, DAMAGE, TRIM, GLASS, AFTER, stats, off: false,

    /** Lay the debris of a building seen from the ground. Call after its scars are synced. */
    sync(three, b, v, dist) {
      const R = v.worn;
      if (!R || !D.FPRuins || !D.FPRuins.kit) return;
      THREE = three;
      if (!v.spall) {
        const body = v.obj.children.find((c) => c.name === 'body');
        const S = body && stuffOf(body);
        v.spall = { S, key: '', rest: new Map() };
        if (S) {
          if (v.rubble) { v.rubble.removeFromParent(); v.rubble.dispose(); }
          v.rubble = holder(v);
        }
      }
      const W = v.spall;
      if (!W.S || dist > 200) return;
      const level = Math.min(4, Math.floor(R.W.s.x * 5));
      const key = R.rev + ':' + level;
      if (key === W.key) return;
      const now = performance.now();
      if (now - frameAt > 12) (frameAt = now), (spent = 0);
      if (spent > 3) return;
      W.key = key;
      const g = v.rubble;
      g.clearAll();
      const piles = R.scars.filter((s) => s.type > 0 && Math.abs(s.n[1]) < 0.6);
      if (piles.length) {
        const T = D.FPFrame ? D.FPFrame.TILE : 10, hx = (b.tileW * T) / 2, hz = (b.tileH * T) / 2;
        const G = groundOf(R, hx, hz), kit = D.FPRuins.kit(THREE), S = W.S;
        const K = new kit.Kit(S.stone, piles.length * 2600), M = S.sheet ? new kit.Kit(S.sheet, piles.length * 6 * 80) : null;
        const laid = [];
        for (const s of piles) {
          let at = W.rest.get(s);
          if (at === undefined) W.rest.set(s, (at = restOf(G, s)));
          if (!at) continue;
          // Heaps that fall on one another spread rather than stack.
          const crowd = laid.filter((q) => Math.hypot(q.x - at.x, q.z - at.z) < 2).length;
          laid.push(at);
          heap(kit, K, M, G, s, at, S.tone, S.paint, Math.min(1, (s.type === 2 ? 0.65 : 0.1) + level * 0.09) / (1 + crowd * 0.7));
        }
                for (const k of [K, M]) {
          if (k) for (let i = 0; i < k.n; i++) k.plan[i * 4 + 3] = -7;
          const m = k && k.mesh(); // unbound: drawn clean, its own soot is in its colours
          if (!m) continue;
          m.castShadow = v.shadow !== false;
          g.add(m);
          stats.verts += k.n;
        }
      }
      const ms = performance.now() - now;
      spent += ms; stats.built++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    },

    /** For comparison. */
    toggle(views, on) { api.off = !on; for (const v of views.values()) if (v.rubble && v.rubble.spall) v.rubble.visible = on; },
  };
  D.FPSpall = api;
})(typeof window !== 'undefined' ? window : globalThis);
