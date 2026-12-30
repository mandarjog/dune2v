/* global Dune2 */
/**
 * Spice fields seen from the ornithopter. The flight's own ground material swaps the even,
 * pebbly carpet of the shared terrain for a wind-sorted mineral deposit: broad lobed patches
 * and short drifts that lean with the prevailing wind, grains gathered in ripple troughs,
 * broken granular margins, tones from ochre through cinnamon to deep rust, and crumbly clots
 * in the thickest beds.
 * Every variation is centred on the average colour the shared look had at the same depth of
 * spice, so dust, stones and quicksand still match. Only textures already bound are read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // Average colour of the shared look's spice body against depth of deposit.
  const THIN = [0.515, 0.218, 0.096], MID = [0.348, 0.129, 0.058], DEEP = [0.252, 0.072, 0.034];
  const T = {
    cover: [0.0, 0.64], // depth over which the deposit closes over the sand
    dust: [-0.2, 0.5],
    thin: [0.2, 0.76], deep: [0.7, 1.15],
    heavy: [0.6, 1.25],
    fill: [0.74, 0.9], // share of the ground inside a field that the drifts hold
    patch: [170, 115], drift: [80, 52], lobe: [120, 80], // tile sizes in meters, along and across the wind
    grey: 1.07, // grain relief shades the deposit a little more under a high, overcast sun
    soft: 0.45, // half width of a drift's edge, in deviations
    fine: [0.2, 0.7], mid: [0.8, 2.6], crust: [0.35, 1.0], // pixel footprints (m) over which detail fades
  };

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const ss = ([a, b], x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4)));
  const v3 = (a) => `vec3(${a.map(f).join(', ')})`;
  const r2 = (a) => a.map(f).join(', ');

  // ---- the same curves as the shader, for tests ----
  /** Depth of deposit for a spice value of the map (0..1) and dune crest. */
  const depth = (spice, crest = 0.4) => spice * 1.3 - (crest - 0.4) * 0.25;
  /** Share of the ground the deposit covers on average. */
  const cover = (dep) => ss(T.cover, dep);
  const fill = (dep) => cover(dep) * mix(T.fill[0], T.fill[1], ss(T.heavy, dep));
  const body = (dep) => THIN.map((c, i) => mix(mix(c, MID[i], ss(T.thin, dep)), DEEP[i], ss(T.deep, dep)));
  /** Average albedo over sand of colour `sand`. */
  function mean(dep, sand = [0.47, 0.335, 0.21]) {
    const b = body(dep), du = ss(T.dust, dep) * 0.6, c = cover(dep) * 0.93;
    return sand.map((s, i) => mix(s * mix(1, [1.05, 0.72, 0.55][i], du), b[i], c));
  }
  /** Threshold on a unit-normal field so that a softened edge covers share m on average. */
  const threshold = (m, w) => (-Math.log(m / (1 - m)) / 1.7) * Math.sqrt(1 + 0.3 * w * w);
  /** Gain on the body for the sun's height (uSun.y): 1 at sunset, a touch more under overcast. */
  const sky = (sunY) => mix(1, T.grey, ss([0.31, 0.64], sunY));
  /** How much of each scale of detail survives at a pixel footprint of `foot` meters. */
  const detail = (foot) => ({ fine: 1 - ss(T.fine, foot), mid: 1 - ss(T.mid, foot), crust: 1 - ss(T.crust, foot) });

  const HEAD = `
    const vec2 ASP = vec2(-OWD.y, OWD.x);
    // Noise laid along the wind; c is the size of one tile along and across it.
    vec4 asWind(vec2 q, vec2 c, vec2 gx, vec2 gy, float o) { return textureGrad(tN, q / c + o, gx / c, gy / c); }
    vec3 asBody(float dep) {
      return mix(mix(${v3(THIN)}, ${v3(MID)}, smoothstep(${r2(T.thin)}, dep)), ${v3(DEEP)}, smoothstep(${r2(T.deep)}, dep));
    }
    float asEdge(float m, float w, float z) {
      m = clamp(m, 0.002, 0.998);
      float th = -log(m / (1.0 - m)) / 1.7 * sqrt(1.0 + 0.3 * w * w);
      return smoothstep(th - w, th + w, z);
    }`;

  const BODY = `if (spice > 0.01) {
        float dep0 = spice * 1.3 - (crest - 0.4) * 0.25;
        float on = smoothstep(0.01, 0.08, spice);
        float cov0 = smoothstep(${r2(T.cover)}, dep0);
        float heavy = smoothstep(${r2(T.heavy)}, dep0);
        float kF = 1.0 - smoothstep(${r2(T.fine)}, gFoot), kM = 1.0 - smoothstep(${r2(T.mid)}, gFoot), kC = 1.0 - smoothstep(${r2(T.crust)}, gFoot);
        vec2 gx = vec2(dot(odx, OWD), dot(odx, ASP)), gy = vec2(dot(ody, OWD), dot(ody, ASP));
        // Broad, irregular patches and shorter drifts that only lean with the wind.
        vec4 dA = (asWind(wp, vec2(${r2(T.patch)}), gx, gy, 0.13) - 0.5) * 5.0;
        vec4 dB = (asWind(wp, vec2(${r2(T.drift)}), gx, gy, 0.57) - 0.5) * 5.0;
        // Lobes taken from scanned ground at the scale of a field.
        const vec2 FS = vec2(${r2(T.lobe)});
        vec4 fe = (textureGrad(tA, vec3(wp / FS + 0.4, 3.0), gx / FS * 2.2, gy / FS * 2.2) - 0.5) * 4.9;
        // Clumps a few meters across break the lobes up.
        vec4 cl = (textureGrad(tA, vec3(p.yx / 40.0 + 0.63, 3.0), odx.yx / 40.0 * 1.8, ody.yx / 40.0 * 1.8) - 0.5) * 4.9;
        // Crisp, slightly clotted grain, a calmer and finer cousin of the shared look's.
        const mat2 GR = mat2(0.8, 0.6, -0.6, 0.8);
        const float GS = 12.0;
        vec2 gu = GR * p / GS + 0.21, gux = GR * odx / GS * 1.35, guy = GR * ody / GS * 1.35;
        vec4 gr = vec4(0.0); vec2 gn = vec2(0.0);
        if (kM > 0.0) {
          gr = (textureGrad(tA, vec3(gu, 3.0), gux, guy) - 0.5) * 4.9 * kM;
          gn = transpose(GR) * (tapN(3.0, gu, gux, guy) * vec2(1.0, -1.0)) * kM;
        }
        float grit = 0.0;
        if (kF > 0.0) grit = clamp((textureGrad(tN, p / 64.0, odx / 50.0, ody / 50.0).b - 0.5) * 3.0, -1.5, 1.5) * kF;
        float grain = clamp(gr.r * 0.8 + gr.g * 0.4 + grit * 0.45, -2.4, 2.4);
        float clump = clamp(cl.r * 0.6 + cl.g * 0.6, -2.2, 2.2);
        float rpz = clamp(rp.z * 26.0, -2.0, 2.0);
        float wA = 0.75, wB = 0.65, wB2 = 0.4, wFe = 0.75, wCl = 0.7, wG = 0.65, wR = mix(0.8, 0.45, heavy) * kF;
        float z = dA.r * wA + dB.r * wB + dB.g * wB2 + (fe.g * 0.75 + fe.r * 0.45) * wFe + clump * wCl + grain * wG - rpz * wR;
        z /= sqrt(wA * wA + wB * wB + wB2 * wB2 + wFe * wFe * 0.6 + wCl * wCl * 0.7 + wG * wG * 0.8 * kM * kM + wR * wR * 0.6);

        float inner = smoothstep(0.3, 0.7, dep0);
        float w = ${f(T.soft)} + 0.25 * inner + 0.3 * (1.0 - kM) + min(gFoot, 4.0) * 0.08;
        float m = cov0 * mix(${r2(T.fill)}, heavy);
        float c = asEdge(m, w, z) * smoothstep(0.0, 0.04, m);

        // The average the shared look had here.
        vec3 dusted = mix(col, col * vec3(1.05, 0.72, 0.55), smoothstep(${r2(T.dust)}, dep0) * 0.6);
        vec3 avg = mix(dusted, asBody(dep0) * mix(1.0, ${f(T.grey)}, smoothstep(0.31, 0.64, uSun.y)), cov0 * 0.93);
        // Sand shows through at the margin; inside a field the gaps are only a thinner dusting.
        vec3 lo = mix(avg, dusted, mix(0.95, mix(0.5, 0.3, heavy), inner));
        float mm = clamp(m, 0.02, 0.98);
        vec3 hi = max(avg + (avg - lo) * ((1.0 - mm) / mm), avg * vec3(0.75, 0.6, 0.55));
        lo = max(avg - (hi - avg) * (mm / (1.0 - mm)), vec3(0.0));
        vec3 outc = mix(lo, hi, c);

        // Ochre where thin, deep rust where the mineral gathers; cinnamon between.
        float tone = clamp(dA.g * 0.55 + dB.g * 0.45 + z * 0.5 + (n2.g - 0.5) * 1.5 + fe.g * 0.3 + clump * 0.35, -2.2, 2.2);
        outc *= vec3(1.0) - vec3(0.1, 0.2, 0.24) * tone * cov0;
        // Ripples carry the powder: richer in the troughs, paler on the crests.
        float rs = rpz * kF * cov0 * mix(1.0, 0.7, heavy);
        outc *= vec3(1.0) + vec3(0.07, 0.13, 0.15) * rs + rp.z * 0.6 * cov0;

        // Crumbly clots gather in the thickest beds; the same grain, a little coarser and darker.
        float crK = smoothstep(0.8, 1.2, dep0) * kC;
        float cr = smoothstep(-0.2, 0.8, dA.g * 0.4 + dB.r * 0.5 + (n3.r - 0.5) * 2.0 + clump * 0.8 + gr.g * 0.5) * crK;
        outc *= 1.0 + (grain * (0.24 + 0.08 * cr) + clump * 0.12 + fe.r * 0.06) * cov0;
        outc *= mix(vec3(1.0) + vec3(0.04, 0.07, 0.07) * crK, vec3(0.94, 0.89, 0.89), cr);
        vec2 sn2 = dn * (1.0 + 0.25 * cov0) + gn * (0.7 + 0.3 * cr) * cov0;
        col = mix(col, outc, on);
        gmask *= 1.0 - c * 0.85 * on;
        dn = mix(dn, sn2, on);
      }`;

  const A_START = 'if (spice > 0.01) {';
  const A_END = 'gE = vec3(1.0, 0.45, 0.15) * gl * 0.25;';
  const NEEDS = ['vec3 rp = ripples(', 'float gFoot;', 'const vec2 OWD'];

  /** Replace the shared spice block of a flight ground fragment shader. Null if an anchor is missing. */
  function splice(src) {
    const a = src.indexOf(A_START), b = src.indexOf(A_END, a);
    if (a < 0 || b < 0 || !src.includes('void main()') || NEEDS.some((n) => !src.includes(n))) return null;
    const e = src.indexOf('}', b);
    return (src.slice(0, a) + BODY + src.slice(e + 1)).replace('void main()', () => HEAD + '\nvoid main()');
  }

  /** Dress the flight ground material in place, before any twin is made from it. */
  function dress(mat) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      const out = splice(sh.fragmentShader);
      if (!out) { console.warn('airspice: shader anchor missing'); return; }
      sh.fragmentShader = out;
    };
    mat.customProgramCacheKey = () => key.call(mat) + '-airspice';
    api.plain = prev; // the undressed compile step, for side-by-side measurement
    return mat;
  }

  const api = (D.AirSpice = { dress, splice, depth, cover, fill, body, mean, threshold, sky, detail, T, plain: null });
})(typeof window !== 'undefined' ? window : globalThis);
