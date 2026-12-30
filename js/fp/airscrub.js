/* global Dune2 */
/**
 * Sparse dry desert scrub seen from the ornithopter.
 *
 * The clumps stand where the tank view's scrub (js/fp/scrub.js) puts them, by the same rules and
 * at the same scale, and keep off bedrock, the stones around the shelves, spice, bases and their
 * lanes. Each clump is a ring of six cards on fixed bearings and one crown, all baked from the
 * same photo-scanned plant (assets/fp/airscrub_*.jpg). The cards keep their bearings, so a clump
 * holds its place in the world; neighbouring views dissolve into each other over a wide arc, and
 * the plants are alpha blended, so fine twigs stay calm in motion.
 *
 * One instanced draw for the plants and one for their shade. Both wear the flight's own terrain
 * dressing, so shadows, rain, haze and the veil over unscouted country fall on them too.
 * Hulls press plants down, shells scorch and clear them and quicksand swallows them.
 * Everything lives in a group of its own that the tactical inset never draws.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SCALE = 1.25; // tanks are drawn 1.1 and soldiers 1.35 times larger in flight
  const ASPECT = 0.85; // height over radius of the baked clumps
  const FILL = 0.3; // share of a clump's disc that foliage covers, seen from above
  const CHUNK = 64; // meters per cached block
  const FAR = 900; // nothing is drawn beyond this, even through zoom
  const HIGH = [110, 230]; // altitudes over which the scrub fades away
  const MAX = 6000;
  const STRIDE = 16;
  const HULLS = 16;
  const CLEAR = 8; // meters kept bare around buildings
  const STEP = 16;

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  /** Distance at which a clump of height h has faded out at the normal field of view. */
  const reachOf = (h) => 110 + 300 * h;
  /** How much of a clump shows at distance d, from altitude alt, magnified by zoom. Mirrors kShow below. */
  function shown(h, d, alt, zoom = 1) {
    const R = Math.min(FAR, reachOf(h) * zoom);
    return (1 - smooth(R * 0.5, R, d)) * (1 - smooth(HIGH[0], HIGH[1], alt / zoom));
  }

  // ---------- textures ----------
  let tex = null, asked = false;
  function load(THREE, tries = 0) {
    if ((asked && !tries) || typeof document === 'undefined' || !document.baseURI || !THREE || !THREE.TextureLoader) return;
    asked = true;
    const L = new THREE.TextureLoader();
    const get = (n) => L.loadAsync(new URL('assets/fp/airscrub_' + n + '.jpg', document.baseURI).href);
    Promise.all([get('diff'), get('mask')]).then(([diff, mask]) => {
      diff.colorSpace = THREE.SRGBColorSpace;
      mask.colorSpace = THREE.NoColorSpace;
      for (const t of [diff, mask]) { t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
      tex = { diff, mask };
      if (shared) { shared.tScC.value = diff; shared.tScM.value = mask; }
    }, () => { if (tries < 4) setTimeout(() => load(THREE, tries + 1), 500 * (tries + 1)); });
  }

  // ---------- the ground as scrub.js reads it ----------
  /** A reader over the command terrain with the fields scrub.js asks for. */
  function reader(ground, decode, heightAt) {
    const U = ground.U, F = U.uField.value, fw = F.x, fh = F.y, per = 8 / F.z, pad = F.w * F.z;
    const Fd = U.tF.value.image.data, Gd = U.tG.value.image.data, Rd = U.tRel.value.image.data;
    const M = U.tMap.value.image, md = M.data, mw = M.width, mh = M.height;
    const W = U.uMap.value.x, H = U.uMap.value.y, hAt = heightAt || ground.heightAt;
    const idx = (x, z) => (Math.max(0, Math.min(fh - 1, Math.floor((z + pad) * per))) * fw + Math.max(0, Math.min(fw - 1, Math.floor((x + pad) * per)))) * 4;
    const gapAt = (x, z) => decode(Rd[idx(x, z) + 1]);
    const rockOf = (o) => Math.max(smooth(-0.6, 0.1, decode(Rd[o + 1])), Fd[o] / 255);
    const spiceAt = (x, z) => {
      const fx = Math.max(0, Math.min(mw - 1.001, x / 10 - 0.5)), fz = Math.max(0, Math.min(mh - 1.001, z / 10 - 0.5));
      const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = (j * mw + i) * 4, p = o + mw * 4;
      return ((md[o] * (1 - u) + md[o + 4] * u) * (1 - v) + (md[p] * (1 - u) + md[p + 4] * u) * v) / 255;
    };
    const out = { y: 0, gx: 0, gz: 0, rock: 0, cliff: 0, spice: 0, swell: 0 };
    return {
      W, H, gapAt,
      screeAt: (x, z) => Fd[idx(x, z) + 1] / 255,
      at(x, z) {
        const o = idx(x, z);
        out.y = hAt(x, z);
        out.gx = (hAt(x + 1.5, z) - hAt(x - 1.5, z)) / 3;
        out.gz = (hAt(x, z + 1.5) - hAt(x, z - 1.5)) / 3;
        out.rock = rockOf(o);
        out.cliff = Gd[o] / 255;
        out.swell = Gd[o + 1] / 255;
        out.spice = spiceAt(x, z);
        return out;
      },
      rockAt: (x, z) => rockOf(idx(x, z)),
    };
  }

  /** Stones and plates of the terrain, binned so that clumps can keep clear of them. */
  function stones(props) {
    const B = 16, bins = new Map();
    for (const P of props || []) {
      if (P.gone) continue;
      let r = Math.max(P.sx || 1, P.sz || 1);
      if (P.kind === 1 && P.shape) {
        r = 0;
        for (let i = 0; i < P.shape.length; i += 5) r = Math.max(r, Math.hypot(P.shape[i][0] * (P.sx || 1), P.shape[i][2] * (P.sz || 1)));
      }
      if (r < 0.45) continue; // pebbles may lie among the stems
      const s = [P.x, P.z, r, P], e = r + 2;
      for (let j = Math.floor((P.z - e) / B); j <= Math.floor((P.z + e) / B); j++) for (let i = Math.floor((P.x - e) / B); i <= Math.floor((P.x + e) / B); i++) {
        const k = i * 4096 + j;
        let l = bins.get(k);
        if (!l) bins.set(k, (l = []));
        l.push(s);
      }
    }
    return (x, z, r) => {
      const l = bins.get(Math.floor(x / B) * 4096 + Math.floor(z / B));
      if (l) for (const s of l) if (!s[3].gone && Math.hypot(x - s[0], z - s[1]) < s[2] + r * 0.8) return true;
      return false;
    };
  }

  /** The clumps of one block, in the places scrub.js chooses, less those on rock or among stones. */
  function sow(G, tiles, stony, ci, cj) {
    const S = D.FPScrub, n = CHUNK / S.CELL, out = [];
    const blocked = (x, z, r) => {
      const e = r * SCALE;
      if (G.gapAt(x, z) > -0.5 || G.screeAt(x, z) > 0.55) return true;
      for (let k = 0; k < 4; k++) if (G.gapAt(x + Math.cos(k * 1.5708) * e, z + Math.sin(k * 1.5708) * e) > -0.25) return true;
      return stony(x, z, e);
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const c = S.scrubCell(G, ci * n + i, cj * n + j, blocked, tiles);
      const put = (x, y, z, h, kind, half, seed, gx, gz) => {
        // Keep the baked proportions, between the width and the height scrub.js asks for.
        const r = Math.sqrt(half * (h / ASPECT)) * SCALE;
        out.push(x, y, z, r * ASPECT, kind, r, seed, ((seed * 91.7) % 1) * 6.2832, gx, gz, reachOf(h), -100, 0, 0, 1, 0);
      };
      for (let o = 0; o < c.length; o += S.STRIDE) {
        const x = c[o], z = c[o + 2], h = c[o + 3], seed = c[o + 6], kind = Math.floor(c[o + 4] / 2);
        put(x, c[o + 1], z, h, kind, Math.abs(c[o + 5]), seed, c[o + 8], c[o + 9]);
        // From the air a lone tuft is a speck, so each leading shrub gathers a few more around it.
        if (h < 0.62) continue;
        let n = 0;
        const rnd = () => { const v = Math.sin(seed * 127.1 + ++n * 311.7) * 43758.5453; return v - Math.floor(v); };
        const more = Math.floor(rnd() * 4), spin = rnd() * 6.2832, ca = Math.cos(spin), sa = Math.sin(spin);
        for (let k = 0; k < more; k++) {
          const a = spin + k * 2.1 + rnd() * 1.2, d = 2 + 6 * rnd(), sd = rnd();
          const hh = 0.4 + 0.4 * rnd() * (1 - d / 14), kk = rnd() < 0.3 ? 5 + (rnd() < 0.5 ? 1 : 0) : rnd() < 0.7 ? kind : [0, 1, 2, 3, 4, 7][Math.floor(rnd() * 6)];
          const u = Math.cos(a) * d * 1.4, v = Math.sin(a) * d * 0.8, px = x + u * ca - v * sa, pz = z + u * sa + v * ca, half = hh * (0.8 + 0.3 * rnd());
          if (px < 4 || pz < 4 || px > G.W - 4 || pz > G.H - 4 || (tiles && tiles.bare(px, pz)) || blocked(px, pz, half)) continue;
          const g = G.at(px, pz);
          if (g.cliff > 0.03 || g.spice > 0.12 || Math.hypot(g.gx, g.gz) > 0.4) continue;
          put(px, g.y, pz, hh, kk, half, sd, g.gx, g.gz);
        }
      }
    }
    return new Float32Array(out);
  }

  // ---------- shaders ----------
  const COMMON = `
    attribute vec4 iA; // root, height
    attribute vec4 iB; // kind, radius, seed, heading
    attribute vec4 iC; // slope x, z, reach, born
    attribute vec4 iD; // crushed, scorched, kept, scorch to come
    uniform vec4 uScEye; // camera, magnification
    uniform vec4 uScK; // altitude, clock, overall fade, grey sky
    uniform vec4 uScH[${HULLS}]; // hull centre, heading
    uniform vec4 uScS[${HULLS}]; // half length, half width
    float kShow() {
      float R = min(iC.z * uScEye.w, ${FAR.toFixed(1)});
      float d = distance(iA.xyz, uScEye.xyz);
      float k = (1.0 - smoothstep(R * 0.5, R, d)) * (1.0 - smoothstep(${HIGH[0].toFixed(1)}, ${HIGH[1].toFixed(1)}, uScK.x / uScEye.w));
      k *= iD.z * uScK.z * (1.0 - smoothstep(0.75, 0.97, iD.y)) * clamp((uScK.y - iC.w) / 0.8, 0.0, 1.0);
      if (k > 0.0 && uPits > 0.5) for (int i = 0; i < 4; i++) {
        if (uPA[i].z <= 0.0) continue;
        vec2 o = iA.xz - uPA[i].xy;
        if (length(o) < uPA[i].z * 3.4) {
          float q = churnQ(i, o), on = smoothstep(0.0, 0.6, abs(uPB[i].x) + uPD[i].x);
          k *= 1.0 - on * (1.0 - smoothstep(1.15, 1.7, q));
        }
      }
      return k;
    }
    float kCrush() {
      float c = iD.x;
      for (int i = 0; i < ${HULLS}; i++) {
        if (uScS[i].x <= 0.0) break;
        vec2 d = iA.xz - uScH[i].xy, f = uScH[i].zw;
        if (dot(d, d) > 150.0) continue;
        vec2 q = abs(vec2(dot(d, f), dot(d, vec2(-f.y, f.x)))) - uScS[i].xy;
        c = max(c, 1.0 - smoothstep(-0.3, 1.2, max(q.x, q.y)));
      }
      return c;
    }
    // Atlas: a column per kind; the view from above on top, six oblique views below.
    vec2 kCell(float v) { return vec2(iB.x, 7.0 - v); }
    const vec2 KCELL = vec2(0.125, 0.125);
    vec2 kTurn(vec2 p) { float c = cos(iB.w), s = sin(iB.w); return vec2(c * p.x + s * p.y, -s * p.x + c * p.y); }
    // Each clump is drawn out along its own axis, so no two outlines match.
    vec2 kForm() { float e = 0.88 + 0.24 * fract(iB.z * 53.1); return vec2(e, 1.0 / e); }
  `;

  const VERT_HEAD = COMMON + `
    uniform vec4 uScT; // half width of the blend between views, lean, brightness, fill
    uniform vec4 uScW; // wind x, z, strength, clock
    varying vec4 vScU; varying vec4 vScQ; varying vec3 vScR; varying vec3 vScUp; varying vec3 vScL; varying vec4 vScC;
  `;
  const VERT_LIFT = `
    float show = kShow(), crush = show > 0.0 ? kCrush() : 0.0;
    float r = iB.y, h = iA.w, seed = iB.z, view = position.z;
    vec3 to = uScEye.xyz - iA.xyz; float dist = length(to); to /= max(dist, 1e-3);
    vec2 hz = normalize(to.xz + vec2(1e-4, 0.0));
    float grow = mix(0.7, 1.0, show) * (1.0 - 0.25 * smoothstep(0.5, 1.0, iD.y));
    float tall = h * grow * (1.0 - 0.72 * crush) * (1.0 - 0.4 * iD.y);
    float wide = r * grow * (1.0 + 0.15 * crush);
    vec3 p; float w;
    vec2 q = position.xy;
    float H = 1.15 * wide, sy = tall / (h * grow);
    vScU.xy = (kCell(view) + 0.5 + q * 0.5) * KCELL;
    float over = max(smoothstep(0.7, 0.93, to.y), crush);
    if (view < 0.5) {
      // The crown: the view from above over a shallow mound.
      vec2 l = vec2(q.x, -q.y);
      float rr = min(length(l), 1.0);
      vec2 o = kTurn(l * kForm() * H);
      p = vec3(o.x, (0.3 + 0.3 * (1.0 - rr * rr)) * tall, o.y);
      vec2 R = kTurn(vec2(1.0, 0.0)), Up = kTurn(vec2(0.0, -1.0));
      vScR = vec3(R.x, 0.0, R.y); vScUp = vec3(Up.x, 0.0, Up.y);
      w = over;
    } else {
      // One of six fixed views around the clump, each baked from 32 degrees up.
      float az = (view - 1.0) * 1.0472;
      vec2 n = kTurn(vec2(sin(az), cos(az))), l = vec2(cos(az), -sin(az)), R = kTurn(l);
      float off = acos(clamp(dot(n, hz), -1.0, 1.0));
      w = (1.0 - smoothstep(0.5236 - uScT.x, 0.5236 + uScT.x, off)) * (1.0 - over);
      // The card leans a little with the height of the eye, about its own fixed axis.
      float el = clamp(asin(clamp(to.y, 0.0, 1.0)), 0.5585 - uScT.y, 0.5585 + uScT.y);
      vec3 up = vec3(-n.x * sin(el), cos(el), -n.y * sin(el));
      vec2 o = kTurn(l * kForm() * q.x * H);
      p = vec3(o.x, 0.4 * tall, o.y) + up * q.y * H * vec3(1.0, mix(1.0, sy, 0.8), 1.0);
      vScR = vec3(R.x, 0.0, R.y); vScUp = up;
    }
    float lift = clamp(p.y / max(tall, 0.01), 0.0, 1.0);
    float ph = uScW.w * 1.7 + dot(iA.xz, uScW.xy) * 0.12 + seed * 6.28;
    p.xz += uScW.xy * (0.01 + 0.06 * uScW.z) * sin(ph) * lift * lift * h * (1.0 - crush);
    vScL = vec3(p.x / wide, lift, p.z / wide);
    float g0 = iC.x * p.x + iC.y * p.z;
    p.y += g0 - 0.05 * h;
    vec3 wp = iA.xyz + p;
    // Slide along the line of sight, which leaves the picture as it is, to stay clear of the sand.
    vec3 ray = normalize(uScEye.xyz - wp);
    float under = iA.y + g0 + 0.04 - wp.y;
    wp += ray * clamp(max(under, 0.0) / max(ray.y, 0.08) + 0.3 * r, 0.0, r * 3.0);
    transformed = show * w > 0.004 ? wp : iA.xyz;
    vScU.zw = vec2(show, w);
    vScQ = vec4(dist / uScEye.w, crush, iD.y, seed);
    float s2 = fract(seed * 7.31), s3 = fract(seed * 13.7), s4 = fract(seed * 29.3);
    // Dusty olive, straw and grey-brown.
    vec3 tint = s2 < 0.5 ? mix(vec3(0.95, 1.02, 0.94), vec3(1.06, 1.01, 0.92), s2 * 2.0) : mix(vec3(1.06, 1.01, 0.92), vec3(1.0, 0.96, 1.04), s2 * 2.0 - 1.0);
    vScC = vec4(tint * (0.82 + 0.36 * s3), s4);
  `;
  const FRAG_HEAD = `
    uniform sampler2D tScC, tScM; uniform vec4 uScT; uniform vec4 uScK;
    varying vec4 vScU; varying vec4 vScQ; varying vec3 vScR; varying vec3 vScUp; varying vec3 vScL; varying vec4 vScC;
    float kAO;
  `;
  const FRAG_BODY = `
    vec3 m = texture2D(tScM, vScU.xy, -0.4).rgb;
    float far = smoothstep(60.0, 320.0, vScQ.x);
    float burn = vScQ.z;
    float cov = m.r;
    // Fire takes the thin outer growth first.
    cov = clamp((cov - 0.45 * burn * (0.6 + 0.8 * vScC.w)) * (1.0 + 0.3 * burn), 0.0, 1.0);
    // Two views sharing a clump add up to the cover of one.
    float a = (1.0 - pow(1.0 - min(cov * 1.15, 0.97), pow(vScU.w, 0.7) * 1.1)) * vScU.z * mix(1.0, 0.85, far);
    if (a < 0.01) discard;
    vec3 col = texture2D(tScC, vScU.xy, -0.4).rgb * vScC.rgb * uScT.z;
    // Dust on the lower stems, and sand showing through far off.
    col = mix(col, uSand * 0.6, 0.22 * (1.0 - smoothstep(0.0, 0.35, vScL.y)));
    col = mix(col, uSand * 0.55, 0.3 * far);
    col = mix(col, uSand * 0.5 * vec3(0.9, 0.85, 0.8), 0.35 * vScQ.y);
    float patchy = clamp(burn * (0.55 + 1.3 * (0.5 - m.g) + 0.5 * (m.b - 0.3)), 0.0, 1.0);
    col = mix(col, vec3(0.075, 0.05, 0.032) * (0.6 + m.b), patchy * 0.9);
    diffuseColor = vec4(col, a);
    vec2 bn = m.gb * 2.0 - 1.0;
    vec3 body = normalize(vec3(vScL.x, 0.75 + 0.5 * vScL.y, vScL.z));
    gN = normalize(body + (vScR * bn.x + vScUp * bn.y) * 0.7 * (1.0 - 0.6 * far));
    gR = 1.0; gE = vec3(0.0);
    kAO = mix(0.7, 1.05, smoothstep(0.0, 0.8, vScL.y));
  `;

  const SHADE_HEAD = COMMON + `
    uniform vec4 uScSun; // direction of the cast shadow, length per meter, strength
    varying vec4 vScQ; varying vec4 vScO; varying vec4 vScA; varying vec4 vScB;
  `;
  const SHADE_LIFT = `
    float show = kShow(), crush = show > 0.0 ? kCrush() : 0.0;
    float grow = mix(0.7, 1.0, show);
    float r = iB.y * grow, h = iA.w * grow * (1.0 - 0.72 * crush) * (1.0 - 0.4 * iD.y);
    float len = min(h * uScSun.z * 0.7, 2.0);
    vec2 f = uScSun.xy, sd = vec2(-f.y, f.x);
    float along = mix(-1.25 * r, len + 1.25 * r, position.y), across = position.x * 1.25 * r;
    vec2 o = f * along + sd * across;
    float dist = distance(iA.xyz, uScEye.xyz);
    transformed = show > 0.004 ? iA.xyz + vec3(o.x, iC.x * o.x + iC.y * o.y + 0.05 + 0.0008 * dist, o.y) : iA.xyz;
    vScQ = vec4(across / r, along / r, len / r, show * (1.0 - 0.5 * crush) * (1.0 - 0.5 * iD.y));
    // The crown's own outline, turned as the clump stands.
    float c = cos(iB.w), s = sin(iB.w);
    vec2 l = vec2(c * o.x - s * o.y, s * o.x + c * o.y) / r, lf = vec2(c * f.x - s * f.y, s * f.x + c * f.y);
    vScO = vec4(l / kForm(), lf / kForm());
    vScA = vec4((kCell(0.0) + 0.5) * KCELL, KCELL / 2.3);
    float farK = smoothstep(50.0, 260.0, dist / uScEye.w);
    vScB = vec4(uScSun.w * (1.0 - 0.55 * farK), (0.42 + 0.1 * uScK.w) * (1.0 - 0.3 * farK), farK, 0.0);
  `;
  const SHADE_FHEAD = `
    uniform sampler2D tScM;
    varying vec4 vScQ; varying vec4 vScO; varying vec4 vScA; varying vec4 vScB;
    float kC, kS;
    float kTap(vec2 l, float lod) {
      float inside = 1.0 - smoothstep(0.85, 1.1, length(l));
      l = clamp(l, -1.0, 1.0);
      return inside * textureLod(tScM, vScA.xy + vec2(l.x, -l.y) * vScA.zw, lod).r;
    }
  `;
  const SHADE_BODY = `
    float len = vScQ.z;
    float lod = 2.6 + 1.5 * vScB.z;
    float d0 = length(vScO.xy);
    float here = kTap(vScO.xy, lod + 1.4);
    kC = (1.0 - smoothstep(0.15, 0.9, d0)) * mix(0.6, 1.15, clamp(here * 3.0, 0.0, 1.0)) * vScB.y;
    // The outline swept away from the sun, broken by the gaps in it and softer toward its tip.
    float acc = 0.0;
    for (int i = 0; i < 5; i++) {
      float t = float(i) / 4.0;
      float c = kTap((vScO.xy - vScO.zw * len * t) / (1.0 - 0.25 * t), lod + 1.6 * t);
      acc = max(acc, clamp(c * 3.0, 0.0, 1.0) * (1.0 - 0.65 * t));
    }
    kS = acc * vScB.x;
    gN = vec3(0.0, 1.0, 0.0); gR = 1.0; gE = vec3(0.0);
    diffuseColor = vec4(1.0);
  `;
  const SHADE_TAIL = `{
    // Where the ground already lies in shadow there is no sun left to block.
    float lit = 1.0;
    #if NUM_DIR_LIGHTS > 0
      float full = dot(directionalLights[0].color, vec3(0.333)) * max(dot(normal, directionalLights[0].direction), 0.05) * RECIPROCAL_PI;
      lit = clamp(dot(reflectedLight.directDiffuse, vec3(0.333)) / max(full, 1e-4), 0.0, 1.0);
    #endif
    float k = max(kC, kS * lit) * vScQ.w;
    if (uVeil > 0.0) k *= 1.0 - 0.4 * texture2D(tVeil, vW.xz / uMap).r * uVeil;
    k *= 1.0 - airDepth(distance(vW, cameraPosition));
    gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 1.0, 0.9), 1.0);
  }`;

  let shared = null;
  function uniforms(THREE) {
    if (shared) return shared;
    const vecs = () => ({ value: Array.from({ length: HULLS }, () => new THREE.Vector4()) });
    shared = {
      tScC: { value: tex ? tex.diff : null }, tScM: { value: tex ? tex.mask : null },
      uScEye: { value: new THREE.Vector4(0, 50, 0, 1) }, uScK: { value: new THREE.Vector4(50, 0, 0, 0) },
      uScSun: { value: new THREE.Vector4(1, 0, 2, 0.45) }, uScW: { value: new THREE.Vector4(1, 0, 0, 0) },
      uScT: { value: new THREE.Vector4(0.3, 0.3, 1.0, 1.4) },
      uScH: vecs(), uScS: vecs(),
    };
    return shared;
  }

  function wrap(m, U, lift, edit) {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev(sh, r); Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + lift);
      edit(sh);
    };
    m.side = 2; m.forceSinglePass = true; m.transparent = true; m.depthWrite = false;
    return m;
  }
  function materials(THREE, make) {
    const U = uniforms(THREE);
    const blend = (m, src, dst) => Object.assign(m, { blending: THREE.CustomBlending, blendSrc: src, blendDst: dst, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const plant = wrap(make('fly-airscrub', VERT_HEAD, '', FRAG_HEAD, FRAG_BODY), U, VERT_LIFT, (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= kAO * uScT.w;
        reflectedLight.indirectSpecular *= 0.2;
        reflectedLight.directSpecular *= 0.2;`);
    });
    blend(plant, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor);
    const shade = wrap(make('fly-airscrub-shade', SHADE_HEAD, '', SHADE_FHEAD, SHADE_BODY), U, SHADE_LIFT, (sh) => {
      const f = sh.fragmentShader, i = f.lastIndexOf('{\n      vec3 c = gl_FragColor.rgb;');
      const j = i < 0 ? -1 : f.indexOf('gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);', i);
      if (j < 0) { sh.fragmentShader = f.replace(/}\s*$/, SHADE_TAIL + '\n}'); return; }
      sh.fragmentShader = f.slice(0, i) + SHADE_TAIL + f.slice(f.indexOf('}', j) + 1);
    });
    blend(shade, THREE.ZeroFactor, THREE.SrcColorFactor);
    Object.assign(shade, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    return { plant, shade };
  }

  /** The fixed body of one clump: position.xy within a card, position.z the card (0 crown, 1-6 around). */
  function body() {
    const P = [], I = [];
    for (let v = 1; v <= 6; v++) {
      const b = P.length / 3;
      P.push(-1, -1, v, 1, -1, v, -1, 1, v, 1, 1, v);
      I.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    const b = P.length / 3;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) P.push(i - 1, j - 1, 0);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const k = b + j * 3 + i; I.push(k, k + 1, k + 4, k, k + 4, k + 3); }
    return { P, I };
  }

  // ---------- per map ----------
  let cur = null;

  function build(THREE, W) {
    if (!D.FPScrub || !W || !W.mats || !W.mats.land || !W.ground || !W.ground.U) return null;
    try {
      load(THREE);
      const ground = W.ground;
      const G = reader(ground, THREE.DataUtils.fromHalfFloat, W.tamed ? W.tamed.heightAt : ground.heightAt);
      const mats = materials(THREE, W.mats.land);
      const data = new Float32Array(MAX * STRIDE);
      const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
      const geo = (P, I) => {
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
        g.setIndex(I);
        ['iA', 'iB', 'iC', 'iD'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
        g.instanceCount = 0;
        return g;
      };
      const B = body(), sp = [], si = [];
      for (let j = 0; j <= 3; j++) { sp.push(-1, j / 3, 0, 1, j / 3, 0); if (j < 3) si.push(j * 2, j * 2 + 1, j * 2 + 3, j * 2, j * 2 + 3, j * 2 + 2); }
      const plants = new THREE.Mesh(geo(B.P, B.I), mats.plant), shade = new THREE.Mesh(geo(sp, si), mats.shade);
      plants.name = 'air-scrub-plants'; shade.name = 'air-scrub-shade';
      plants.renderOrder = -5; shade.renderOrder = -10;
      const group = new THREE.Group(); group.name = 'air-scrub';
      for (const m of [shade, plants]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true; group.add(m); }
      const nx = Math.ceil(G.W / CHUNK), nz = Math.ceil(G.H / CHUNK);
      const R = { W, G, mats, U: shared, data, buf, plants, shade, group, nx, nz, chunks: new Array(nx * nz).fill(null), sown: 0, next: 0,
        tiles: D.FPScrub.tilesOf(W.map), stony: stones(ground.props), tris: B.I.length / 3, stats: { ms: 0, clumps: 0, area: 0, drawn: 0 } };
      // Sow the map a little at a time, well before it is needed.
      if (typeof setTimeout !== 'undefined' && typeof document !== 'undefined') {
        const more = () => { if (R.dead || R.sown >= R.chunks.length) return; sowSome(R, 3); setTimeout(more, 30); };
        setTimeout(more, 50);
      }
      return R;
    } catch (e) { console.warn('airscrub unavailable', e); return null; }
  }

  function chunk(R, i, j, born = -100) {
    const k = j * R.nx + i;
    let c = R.chunks[k];
    if (!c) {
      const t = now();
      c = R.chunks[k] = sow(R.G, R.tiles, R.stony, i, j);
      for (let o = 0; o < c.length; o += STRIDE) { c[o + 11] = born; R.stats.area += Math.PI * c[o + 5] * c[o + 5] * FILL; }
      R.stats.clumps += c.length / STRIDE;
      R.stats.ms += now() - t;
      R.sown++;
      if (cur && cur.R === R) { clear(c); for (const s of cur.scars) scar(c, s, false); }
    }
    return c;
  }
  function sowSome(R, ms) {
    const t = now();
    while (R.next < R.chunks.length && now() - t < ms) { const k = R.next++; chunk(R, k % R.nx, Math.floor(k / R.nx)); }
  }
  /** Visit every sown clump within r of (x, z). */
  function each(R, x, z, r, fn) {
    for (let j = Math.max(0, Math.floor((z - r) / CHUNK) - 0); j <= Math.min(R.nz - 1, Math.floor((z + r) / CHUNK)); j++)
      for (let i = Math.max(0, Math.floor((x - r) / CHUNK)); i <= Math.min(R.nx - 1, Math.floor((x + r) / CHUNK)); i++) {
        const c = R.chunks[j * R.nx + i];
        if (c) for (let o = 0; o < c.length; o += STRIDE) if (Math.abs(c[o] - x) < r && Math.abs(c[o + 2] - z) < r) fn(c, o);
      }
  }

  /** Keep buildings and the worked ground and lanes around them bare. */
  function clear(c) {
    const Y = D.AirYard && D.AirYard.at && !D.AirYard.broken ? D.AirYard : null;
    const worn = (x, z) => Y.at(x, z, 0) > 0.06 || Y.at(x, z, 1) > 0.06 || Y.at(x, z, 2) > 0.06;
    for (let o = 0; o < c.length; o += STRIDE) {
      const x = c[o], z = c[o + 2], r = c[o + 5];
      let bare = false;
      for (const b of cur.blocks) if (Math.abs(x - b[0]) < b[2] + r && Math.abs(z - b[1]) < b[3] + r) { bare = true; break; }
      if (!bare && Y) bare = worn(x, z) || worn(x + r + 1, z) || worn(x - r - 1, z) || worn(x, z + r + 1) || worn(x, z - r - 1);
      c[o + 14] = bare ? 0 : 1;
    }
  }

  /** A burst clears the middle of its crater and scorches what stands around it. */
  function scar(c, s, ease) {
    for (let o = 0; o < c.length; o += STRIDE) {
      const d = Math.hypot(c[o] - s[0], c[o + 2] - s[1]) / s[2];
      if (d > 1.5) continue;
      const b = 1 - smooth(0.55, 1.5, d + (c[o + 6] - 0.5) * 0.3);
      if (b > c[o + 15]) { c[o + 15] = b; if (ease) cur.easing.push([c, o]); else c[o + 13] = b; }
    }
  }
  function blast(x, z, r) {
    if (!cur || !(r > 0)) return;
    const s = [x, z, r];
    cur.scars.push(s);
    if (cur.scars.length > 400) cur.scars.shift();
    const R = cur.R, e = r * 1.6 + 8;
    for (let j = Math.max(0, Math.floor((z - e) / CHUNK)); j <= Math.min(R.nz - 1, Math.floor((z + e) / CHUNK)); j++)
      for (let i = Math.max(0, Math.floor((x - e) / CHUNK)); i <= Math.min(R.nx - 1, Math.floor((x + e) / CHUNK)); i++) {
        const c = R.chunks[j * R.nx + i];
        if (c) scar(c, s, true);
      }
  }

  // ---------- per flight ----------
  function enter(THREE, ctx) {
    leave();
    const R = ctx.world && ctx.world.scrub;
    if (!R) return;
    cur = Object.assign({ R, T: THREE, clock: 0, fade: tex ? 1 : 0, at: null, dirty: true, blocks: [], sig: null, wait: 0, scars: [], hooks: [], list: [], near: [], frames: 0, easing: [] }, ctx);
    for (const c of R.chunks) if (c) for (let o = 0; o < c.length; o += STRIDE) { c[o + 11] = -100; c[o + 12] = 0; c[o + 13] = 0; c[o + 15] = 0; }
    ctx.scene.add(R.group);
    R.group.visible = !api.off;
    // Link both programs now rather than when the first clump comes into view.
    const r = ctx.renderer;
    if (r && r.compile && ctx.composer) {
      const g = new THREE.Group(), prev = r.getRenderTarget();
      for (const [geo, m] of probe(R)) { const o = new THREE.Mesh(geo, m); o.receiveShadow = true; g.add(o); }
      r.setRenderTarget(ctx.composer.readBuffer);
      try { r.compile(g, ctx.camera, ctx.scene); } finally { r.setRenderTarget(prev); }
      if (tex && r.initTexture) { r.initTexture(tex.diff); r.initTexture(tex.mask); }
    }
    const fx = ctx.fx;
    const hook = (name, after) => {
      const f = fx && fx[name];
      if (typeof f !== 'function') return;
      const w = function (...a) { const out = f.apply(this, a); if (cur) try { after(...a); } catch (e) { /* scenery only */ } return out; };
      cur.hooks.push([name, f, w]); fx[name] = w;
    };
    hook('impact', (p, kind, heavy, hit) => { if (kind !== 'bullet' && hit !== 'armor') blast(p.x, p.z, 3.6 * (kind === 'rocket' ? 0.65 : heavy ? 1.35 : 1)); });
    hook('explode', (p, s) => blast(p.x, p.z, 4.5 * Math.min(1.6, Math.max(0.6, s || 1))));
  }

  function leave() {
    if (!cur) return;
    for (const [name, f, w] of cur.hooks) if (cur.fx[name] === w) cur.fx[name] = f;
    const R = cur.R;
    if (R.group.parent) R.group.parent.remove(R.group);
    R.plants.geometry.instanceCount = R.shade.geometry.instanceCount = 0;
    cur = null;
  }

  function survey() {
    const bs = (cur.game && cur.game.buildings) || [], Y = D.AirYard && D.AirYard.stats;
    let s = Y ? Y.sites + '/' + Y.lanes + '/' + Y.baked + '/' + Y.uploads + ':' : ':';
    for (const b of bs) s += b.id + ',';
    if (s === cur.sig) return;
    cur.sig = s;
    cur.blocks = bs.map((b) => [(b.tileX + b.tileW / 2) * 10, (b.tileY + b.tileH / 2) * 10, b.tileW * 5 + CLEAR, b.tileH * 5 + CLEAR]);
    for (const c of cur.R.chunks) if (c) clear(c);
    cur.dirty = true;
  }

  let frus = null, fm = null, ball = null;
  function gather(p, zoom) {
    const R = cur.R, cam = cur.camera, T = cur.T;
    if (!frus) { frus = new T.Frustum(); fm = new T.Matrix4(); ball = new T.Sphere(); }
    frus.setFromProjectionMatrix(fm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const inView = (x, y, z, r) => { ball.center.set(x, y, z); ball.radius = r; return frus.intersectsSphere(ball); };
    const reach = Math.min(FAR, reachOf(1) * zoom) + STEP;
    const L = cur.list; L.length = 0;
    const t0 = now();
    let missing = false;
    const i0 = Math.max(0, Math.floor((p.x - reach) / CHUNK)), i1 = Math.min(R.nx - 1, Math.floor((p.x + reach) / CHUNK));
    const j0 = Math.max(0, Math.floor((p.z - reach) / CHUNK)), j1 = Math.min(R.nz - 1, Math.floor((p.z + reach) / CHUNK));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const mx = (i + 0.5) * CHUNK, mz = (j + 0.5) * CHUNK;
      if (Math.hypot(mx - p.x, mz - p.z) > reach + CHUNK * 0.75 || !inView(mx, 10, mz, CHUNK + 60)) continue;
      let c = R.chunks[j * R.nx + i];
      if (!c) {
        if (now() - t0 > (cur.frames < 3 ? 25 : 3)) { missing = true; continue; }
        c = chunk(R, i, j, cur.frames < 3 ? -100 : cur.clock);
      }
      for (let o = 0; o < c.length; o += STRIDE) {
        if (c[o + 14] <= 0 || c[o + 13] >= 0.97) continue;
        const d = Math.hypot(c[o] - p.x, c[o + 2] - p.z, c[o + 1] - p.y), lim = Math.min(FAR, c[o + 10] * zoom);
        if (d > lim + STEP * 1.5 || !inView(c[o], c[o + 1], c[o + 2], STEP + 8 + d * 0.25)) continue;
        L.push(Math.floor(d * 4) * 4194304 + (j * R.nx + i) * 1024 + o / STRIDE);
      }
    }
    // Farthest first, so that nearer clumps blend over them.
    const S = Float64Array.from(L).sort(), n = Math.min(MAX, S.length), data = R.data;
    for (let k = 0; k < n; k++) {
      const key = S[n - 1 - k] % 4194304, c = R.chunks[Math.floor(key / 1024)], o = (key % 1024) * STRIDE;
      for (let q = 0; q < STRIDE; q++) data[k * STRIDE + q] = c[o + q];
    }
    R.plants.geometry.instanceCount = R.shade.geometry.instanceCount = n;
    R.stats.drawn = n;
    R.buf.clearUpdateRanges();
    R.buf.addUpdateRange(0, Math.max(1, n) * STRIDE);
    R.buf.needsUpdate = true;
    cur.missing = missing;
  }

  /** The hulls nearest the middle of the view press plants down; those they pass over stay flattened. */
  function hulls(cx, cz, reach) {
    const N = cur.near, U = shared; N.length = 0;
    const add = (v) => {
      if (!v || !v.obj || !v.info || v.info.infantry || v.aloft || !v.obj.visible) return;
      const q = v.obj.position, d = Math.hypot(q.x - cx, q.z - cz);
      if (d < reach) N.push({ d, v });
    };
    if (cur.units) for (const v of cur.units.values()) add(v);
    if (cur.remains) for (const r of cur.remains) if (!r.man && r.v && !(cur.units && r.v.u && cur.units.get(r.v.u.id) === r.v)) add(r.v);
    N.sort((a, b) => a.d - b.d);
    for (let i = 0; i < HULLS; i++) {
      const v = N[i] && N[i].v;
      if (!v) { U.uScS.value[i].x = 0; break; }
      const a = v.obj.rotation.y, fx = -Math.sin(a), fz = -Math.cos(a), q = v.obj.position;
      const hl = (v.info.len || 7) / 2, hw = (v.info.half || 1.8) * 0.95;
      U.uScH.value[i].set(q.x, q.z, fx, fz);
      U.uScS.value[i].set(hl, hw, 0, 0);
      if (cur.frames % 6 === 0) each(cur.R, q.x, q.z, hl + 8, (c, o) => {
        if (c[o + 12] >= 1) return;
        const dx = c[o] - q.x, dz = c[o + 2] - q.z;
        if (Math.abs(dx * fx + dz * fz) < hl && Math.abs(dz * fx - dx * fz) < hw) { c[o + 12] = 1; cur.stale = true; }
      });
    }
  }

  function update(dt) {
    if (!cur) return;
    const R = cur.R, U = shared, cam = cur.camera, p = cam.position;
    R.group.visible = !api.off;
    if (api.off) return;
    dt = Math.max(0, dt || 0);
    cur.clock += dt; cur.frames++;
    if (tex) cur.fade = Math.min(1, cur.fade + dt / 1.2);
    if ((cur.wait -= dt) <= 0 || cur.frames === 8 || cur.frames === 20) { cur.wait = 1; survey(); }

    const lens = 0.7002 / Math.tan(((cam.fov || 70) * Math.PI) / 360);
    const zoom = 1 + (Math.min(lens, 5) - 1) * smooth(1.15, 1.6, lens);
    const alt = Math.max(0, p.y - R.G.at(p.x, p.z).y);
    const e = cam.matrixWorld.elements, fl = Math.hypot(e[8], e[10]);
    const fx = fl > 0.3 ? -e[8] / fl : 0, fz = fl > 0.3 ? -e[10] / fl : 0;

    const sun = cur.sun, s = R.W.U.uSun.value, hl = Math.hypot(s.x, s.z) || 1;
    const grey = sun ? smooth(0.5, 1.0, sun.color.b / Math.max(sun.color.r, 0.01)) : 0;
    const power = sun ? sat(sun.intensity / (4.2 - 2.2 * grey)) : 1;
    U.uScSun.value.set(-s.x / hl, -s.z / hl, Math.min(2.8, hl / Math.max(0.2, s.y)), (0.5 - 0.36 * grey) * (0.2 + 0.8 * power));
    U.uScEye.value.set(p.x, p.y, p.z, zoom);
    U.uScK.value.set(alt, cur.clock, tex ? cur.fade : 0, grey);
    const w = D.Weather && cur.game && cur.game.map ? D.Weather.forGame(cur.game) : null;
    if (w && w.dir) U.uScW.value.set(w.dir.x, w.dir.y, Math.min(1.5, (w.wind || 0) + (w.storm || 0) * 0.5), (w.clock || 0) % 6283.1853);

    if (!tex || alt / zoom > HIGH[1]) { R.plants.visible = R.shade.visible = false; return; }
    R.plants.visible = R.shade.visible = true;
    const ahead = Math.min(300, (alt / Math.max(0.2, e[9])) * fl);
    hulls(p.x + fx * ahead, p.z + fz * ahead, 160 + alt * 2);
    if (cur.stale && cur.frames % 30 === 0) cur.dirty = true;

    if (cur.easing.length) {
      cur.easing = cur.easing.filter(([c, o]) => (c[o + 13] = Math.min(c[o + 15], c[o + 13] + dt * 2.5)) < c[o + 15]);
      if (!cur.easing.length || cur.frames % 3 === 0) cur.dirty = true;
    }
    const at = cur.at, fov = cam.fov || 70;
    if (cur.dirty || cur.missing || !at || Math.hypot(p.x - at[0], p.z - at[1], p.y - at[2]) > STEP || zoom > at[3] || zoom < at[3] * 0.7 || fov > at[7] * 1.08 || e[8] * at[4] + e[9] * at[5] + e[10] * at[6] < 0.985) {
      const rz = zoom > 1 ? Math.min(5, zoom * 1.25) : 1;
      cur.at = [p.x, p.z, p.y, rz, e[8], e[9], e[10], fov];
      cur.dirty = cur.stale = false;
      gather(p, rz);
    }
  }

  const probe = (R) => (R ? [[R.plants.geometry, R.mats.plant], [R.shade.geometry, R.mats.shade]] : []);
  function dispose(R) {
    if (!R) return;
    if (cur && cur.R === R) leave();
    R.dead = true;
    for (const m of [R.plants, R.shade]) { m.geometry.dispose(); m.material.dispose(); }
  }

  /** Sow the whole map at once and report how much of it the scrub covers. */
  function census(R = cur && cur.R) {
    if (!R) return null;
    sowSome(R, 1e9);
    let kept = 0, area = 0;
    for (const c of R.chunks) for (let o = 0; o < c.length; o += STRIDE) if (c[o + 14] > 0) { kept++; area += Math.PI * c[o + 5] * c[o + 5] * FILL; }
    return { clumps: R.stats.clumps, kept, cover: area / (R.G.W * R.G.H), discs: area / FILL / (R.G.W * R.G.H), ms: R.stats.ms };
  }

  const api = (D.AirScrub = {
    off: false, STRIDE, CHUNK, SCALE, FAR, HIGH, reachOf, shown, reader, stones, sow, body, build, enter, update, leave, probe, dispose, census, blast,
    ready: () => !!tex,
    maps: () => (tex ? [tex.diff, tex.mask] : []),
    /** For tests: stand in for the loaded atlas. */
    use(t) { tex = t; if (shared && t) { shared.tScC.value = t.diff; shared.tScM.value = t.mask; } },
    debug: () => cur,
  });
})(typeof window !== 'undefined' ? window : globalThis);
