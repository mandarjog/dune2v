/* global Dune2 */
/**
 * Soft shadows that tall smoke columns cast on the battlefield in the tank view.
 *
 * Each column, whether over a burning wreck (js/fp/column.js), a burning building
 * (js/fp/breach.js) or a ruin (the plain puffs of fx.burn), is fitted every frame with a
 * short spine in the sun's own frame: where its smoke lies, how wide and how thick it is.
 * Every lit surface reads a compact form of that spine and loses part of its direct sunlight, and nothing
 * else. The spine travels in uniforms because the terrain shader has no sampler to spare.
 *
 * The code sits inside the two-shadow branch of js/fp/shadows.js, so the command view,
 * the flyover and the tactical inset never compile it. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;

  const MOST = 8; // columns shaded at once
  const KNOTS = 8; // points along each fitted spine
  const STRIDE = 4; // vec4s each column takes in the shader
  const FROM = 0.25, SPAN = 1.32; // where the shader's five steps lie on the fitted spine
  const OPEN = 1.05; // widens the shader's profile to match the fitted one
  const T = {
    most: 0.9, // largest share of direct sunlight one shadow takes
    gain: 1.15, // optical depth per unit of the parcels' own
    wide: 0.6, // radius of a parcel's shadow per metre of its card
    open: 0.022, // metres the edge softens per metre from the smoke
    sway: 0.14, swell: 0.3, // slow billows travelling up the shadow
    near: 150, far: 240, // metres from the eye over which shadows fade out
    grey: 0.4, over: 0.9, // share of the way to overcast over which they fade out
  };

  const U = {
    smkK: { value: new Float32Array(4) }, // columns, strength, most, 1 / reach
    smkBox: { value: new Float32Array(4) }, // centre of all shadows in the sun's frame, 1 / half size
    smkW: { value: new Float32Array([T.sway, T.swell, 0, 0]) }, // sway, swell, phase of the billows
    smkC: { value: new Float32Array(MOST * STRIDE * 4) },
  };

  // Per column, in steps along its axis (t runs from 0 to 5):
  // [0] foot xy, axis xy / step. [1] optical depth at t = 1..4, none at 0 and 5.
  // [2] across as a + b t + c t t, 1 / radius at t = 0. [3] its slope, depth toward the sun at t = 0, its slope, 1 / radius in metres.
  // Every fetch has a fixed index and the loop has no inner branches. Looking knots up by
  // position cost this shader far more on every pixel, shaded or not.
  const PARS = `
	#if NUM_DIR_LIGHT_SHADOWS == 2
	uniform vec4 smkK, smkBox, smkW;
	uniform vec4 smkC[ ${MOST * STRIDE} ];
	float smokeLit( vec3 p ) {
		vec2 g = abs( ( p.xy - smkBox.xy ) * smkBox.zw );
		if ( max( g.x, g.y ) > 1.0 ) return 1.0;
		// Billows carried up with the smoke; each edge swells on its own.
		vec3 w = sin( vec3( p.y * 0.37 + p.x * 0.19, p.y * 0.74 - p.x * 0.43, p.y * 1.11 + p.x * 0.61 ) - smkW.z * vec3( 1.0, 2.0, 3.0 ) );
		float sway = w.x * smkW.x, swell = 1.0 + smkW.x * ( w.y * 0.8 + w.z * 0.5 );
		float tau = 0.0;
		for ( int i = 0; i < ${MOST}; i ++ ) {
			if ( float( i ) >= smkK.x ) break;
			vec4 A = smkC[ i * 4 ], B = smkC[ i * 4 + 1 ], C = smkC[ i * 4 + 2 ], E = smkC[ i * 4 + 3 ];
			vec2 q = p.xy - A.xy;
			float t = dot( q, A.zw ), tc = clamp( t, 0.0, 5.0 );
			float k = dot( B, max( 1.0 - abs( t - vec4( 1.0, 2.0, 3.0, 4.0 ) ), 0.0 ) );
			float d = ( dot( q, vec2( -A.w, A.z ) ) - ( C.x + tc * ( C.y + tc * C.z ) ) ) * ( C.w + E.x * tc );
			d = ( d - sway ) * swell;
			float f = max( 1.0 - d * d, 0.0 );
			// Only what lies behind the smoke is shaded.
			float behind = clamp( ( E.y + E.z * tc - p.z ) * E.w + 0.43, 0.0, 1.0 );
			tau += k * f * f * behind;
		}
		return 1.0 - smkK.z * ( 1.0 - exp( -tau * smkK.y * ( 1.0 + smkW.y * dot( w, vec3( 0.3, 0.45, 0.25 ) ) ) ) );
	}
	#endif
`;
  const APPLY = `// Smoke between here and the sun (js/fp/smokeshade.js) takes direct sunlight only.
		if ( smkK.x > 0.0 && sunOn > 0.0 ) {
			vec3 sP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
			float smkL = smokeLit( vec3( dot( sP, sX ), dot( sP, sY ), dot( sP, sL ) ) );
			directLight.color *= mix( smkL, 1.0, smoothstep( ${T.near.toFixed(1)}, ${T.far.toFixed(1)}, far * smkK.w ) );
		}
		`;
  const ANCHOR = '// Sunlight thrown back up by the sand';

  function install(THREE) {
    const C = THREE.ShaderChunk;
    if (!C || !C.lights_fragment_begin || !C.shadowmap_pars_fragment) return false;
    if (C.lights_fragment_begin.includes('smokeLit')) return true;
    if (!C.lights_fragment_begin.includes(ANCHOR)) return false;
    C.shadowmap_pars_fragment += PARS;
    C.lights_fragment_begin = C.lights_fragment_begin.replace(ANCHOR, () => APPLY + ANCHOR);
    // Typed arrays survive uniform cloning by reference, so one write reaches every material.
    for (const key in THREE.ShaderLib) {
      const u = THREE.ShaderLib[key].uniforms;
      if (u.directionalShadowMap) Object.assign(u, U);
    }
    return true;
  }

  // ---------- sources ----------
  let host = null;
  const groups = new Map(); // source -> fitted column
  const loose = []; // columns of plain puffs
  let fresh = true, phase = 0;
  const stats = { columns: 0, seen: 0, strength: 0, ms: 0 };

  function group(x, y, z, g) {
    return { x, y, z, g, puffs: null, col: null, w: -1, want: 0, score: 0, live: false, slot: false,
      ax: 0, ay: 1, len: -1, k: new Float32Array(KNOTS * 4), mass: 0, hx: x, hy: y, hz: z };
  }

  /** js/fp/effects.js lends its columns and whether the tank view is looking. */
  function lend(o) { host = o; clear(); return api; }

  /** A plain puff `p` let go at (x, y, z) by a fire in a building or a ruin. */
  function puff(p, x, y, z) {
    if (!host || !p || p.age === undefined || p.lane === 1 || !(p.life > 3)) return p;
    let G = null, best = 7;
    for (const L of loose) {
      const d = Math.hypot(L.x - x, L.z - z) + Math.abs(L.y - y) * 0.5;
      if (d < best) { best = d; G = L; }
    }
    if (!G) {
      if (loose.length >= 24) return p;
      G = group(x, y, z, p.g != null ? p.g : y - 2); G.puffs = [];
      loose.push(G);
    }
    if (G.puffs.length < 80) G.puffs.push(p);
    return p;
  }

  function clear() { groups.clear(); loose.length = 0; fresh = true; U.smkK.value[0] = 0; stats.columns = 0; }

  // ---------- fitting ----------
  const CAP = 160;
  const P = new Float32Array(CAP * 6); // u, v, z, r, tau, h
  let n = 0;
  const L = { x: 0, y: 1, z: 0 }, X = { x: 1, y: 0, z: 0 }, Y = { x: 0, y: 0, z: 1 };

  function frame(lx, ly, lz) {
    const l = Math.hypot(lx, ly, lz) || 1;
    L.x = lx / l; L.y = ly / l; L.z = lz / l;
    // As in the shader: X = cross(up, L), Y = cross(L, X).
    const h = Math.hypot(L.x, L.z) || 1;
    X.x = L.z / h; X.y = 0; X.z = -L.x / h;
    Y.x = L.y * X.z - L.z * X.y; Y.y = L.z * X.x - L.x * X.z; Y.z = L.x * X.y - L.y * X.x;
  }
  const fu = (x, y, z) => x * X.x + y * X.y + z * X.z;
  const fv = (x, y, z) => x * Y.x + y * Y.y + z * Y.z;
  const fz = (x, y, z) => x * L.x + y * L.y + z * L.z;

  function add(x, y, z, size, tau, g) {
    if (n >= CAP || !(tau > 1e-4)) return;
    const o = n++ * 6;
    P[o] = fu(x, y, z); P[o + 1] = fv(x, y, z); P[o + 2] = fz(x, y, z);
    P[o + 3] = Math.max(0.6, size * T.wide); P[o + 4] = tau; P[o + 5] = Math.max(0, y - g);
  }
  const depthOf = (a, mass) => -Math.log(1 - Math.min(0.95, Math.max(0, a))) * mass;
  // Pale smoke lets more sun through than soot.
  const dark = (c) => mix(1, 0.6, smooth(0.08, 0.3, c));

  /** The parcels of one wreck column, as js/fp/column.js sizes and fades them. */
  function fromColumn(G) {
    const C = G.col, N = C.nodes;
    n = 0;
    if (!N.length) return;
    const fade = (D.FPColumn && D.FPColumn.T.fade) || 0.52;
    const loose0 = C.gone > 0 ? smooth(0, 3, C.gone) : 0, young = N[N.length - 1].age;
    for (let i = 0; i < N.length; i++) {
      const q = N[i], t = Math.min(1, q.age / q.ref), u = q.age / q.life;
      const cut = loose0 * (1 - smooth(0, 1.5, q.age - young));
      const a = q.a0 * Math.min(1, q.age / q.fin) * (1 - t * t * 0.55) * (1 - smooth(fade + 0.1, 1, u)) * (1 - 0.5 * cut);
      const size = (q.s0 + (q.s1 - q.s0) * Math.pow(Math.min(1.15, q.age / q.ref), 0.6)) * 1.15;
      add(q.x, q.y, q.z, size * (1 - 0.25 * t), depthOf(a, q.mass) * (1 - 0.35 * t) * dark(mix(q.c0[0], q.c1[0], t)), q.g);
    }
  }

  /** The plain puffs of one fire, as js/fp/effects.js sizes and fades them. */
  function fromPuffs(G) {
    n = 0;
    for (const p of G.puffs) {
      if (p.age < 0) continue;
      const t = Math.min(1, p.age / p.life);
      const a = p.a * Math.min(1, p.age / p.fin) * (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5);
      const size = (p.s0 + (p.s1 - p.s0) * Math.pow(t, 0.6)) * 1.15;
      add(p.x, p.y, p.z, size * (1 - 0.25 * t), depthOf(a, 1) * (1 - 0.35 * t) * dark(mix(p.c0[0], (p.c1 || p.c0)[0], t)), G.g);
    }
  }

  const acc = new Float64Array(KNOTS * 6);
  /** Fit the spine of G to the n parcels in P. */
  function fit(G, dt) {
    const K = G.k;
    const u0 = fu(G.x, G.y, G.z), v0 = fv(G.x, G.y, G.z);
    let mu = 0, mv = 0, mw = 0, mass = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 6, du = P[o] - u0, dv = P[o + 1] - v0, w = P[o + 4] * P[o + 3];
      const e = w * Math.sqrt(du * du + dv * dv);
      mu += du * e; mv += dv * e; mw += e; mass += w * P[o + 3];
    }
    G.mass = mass;
    if (!(mw > 1e-6)) { for (let j = 0; j < KNOTS; j++) K[j * 4 + 2] = 0; return false; }
    let ax = mu / mw, ay = mv / mw;
    // A column barely off the ground stands upright in the sun's frame.
    ay += 0.4;
    const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
    const ease = G.len < 0 ? 1 : 1 - Math.exp(-dt * 2.5);
    G.ax = mix(G.ax, ax, ease); G.ay = mix(G.ay, ay, ease);
    const bl = Math.hypot(G.ax, G.ay) || 1; G.ax /= bl; G.ay /= bl;
    ax = G.ax; ay = G.ay;

    // How far the smoke reaches: a soft maximum, so no single parcel moves the end.
    let top = 0, tw = 0, r0 = 0, rw = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 6, s = (P[o] - u0) * ax + (P[o + 1] - v0) * ay, r = P[o + 3];
      const e = Math.max(0, s) + r, w = (P[o + 4] + 0.02) * Math.pow(e, 4);
      top += e * w; tw += w;
      const f = P[o + 4] / (1 + Math.max(0, s)); r0 += r * f; rw += f;
    }
    const len = Math.max(8, (top / tw) * 1.18 + 2);
    G.len = G.len < 0 ? len : mix(G.len, len, 1 - Math.exp(-dt * 2));
    const back = Math.min(6, 1.5 + (r0 / rw) * 1.2);
    G.back = G.back === undefined ? back : mix(G.back, back, 1 - Math.exp(-dt * 2));
    const step = (G.len + G.back) / (KNOTS - 1);
    G.u = u0 - ax * G.back; G.v = v0 - ay * G.back; G.step = step;

    acc.fill(0);
    // Few puffs are spread further along the spine so that they hold together.
    const sparse = Math.min(2.2, Math.max(1, 14 / Math.max(4, n)));
    for (let i = 0; i < n; i++) {
      const o = i * 6, du = P[o] - G.u, dv = P[o + 1] - G.v, r = P[o + 3], tau = P[o + 4];
      const s = du * ax + dv * ay, c = -du * ay + dv * ax;
      const W = Math.max(r * 0.8 * sparse, step * 1.4);
      const amt = tau * (r / W);
      const j0 = Math.max(0, Math.ceil((s - W) / step)), j1 = Math.min(KNOTS - 1, Math.floor((s + W) / step));
      for (let j = j0; j <= j1; j++) {
        let f = (j * step - s) / W; f = 1 - f * f; f *= f;
        if (f <= 0) continue;
        const w = amt * f, a = j * 6;
        acc[a] += w; acc[a + 1] += c * w; acc[a + 2] += (r * r + c * c) * w;
        acc[a + 3] += P[o + 2] * w; acc[a + 4] += P[o + 5] * w;
      }
    }
    let lastJ = -1;
    for (let j = 0; j < KNOTS; j++) {
      const a = j * 6, w = acc[a], k = j * 4;
      if (w < 1e-5) { K[k + 2] = 0; acc[a + 5] = 0; continue; }
      const c = acc[a + 1] / w, r = Math.sqrt(Math.max(0.3, acc[a + 2] / w - c * c));
      // The farther the shadow falls, the wider and fainter it is.
      const soft = (acc[a + 4] / w / Math.max(L.y, 0.15)) * T.open;
      const R = Math.sqrt(r * r + soft * soft);
      K[k] = c; K[k + 1] = R; K[k + 2] = w * (r / R) * T.gain; K[k + 3] = acc[a + 3] / w;
      acc[a + 5] = 1;
      if (lastJ < j - 1) {
        for (let m = lastJ + 1; m < j; m++) {
          const q = m * 4, f = lastJ < 0 ? 1 : (m - lastJ) / (j - lastJ), b = Math.max(0, lastJ) * 4;
          K[q] = mix(K[b], K[k], f); K[q + 1] = mix(K[b + 1], K[k + 1], f); K[q + 3] = mix(K[b + 3], K[k + 3], f);
        }
      }
      lastJ = j;
    }
    if (lastJ < 0) return false;
    for (let m = lastJ + 1; m < KNOTS; m++) { const q = m * 4, b = lastJ * 4; K[q] = K[b]; K[q + 1] = K[b + 1]; K[q + 3] = K[b + 3]; }
    K[2] = 0; K[(KNOTS - 1) * 4 + 2] = 0;
    return true;
  }

  /** Strength of the effect under this sky: k runs from sunset (0) to overcast (1). */
  function strength(k, sunShare) {
    return (1 - smooth(T.grey, T.over, k)) * smooth(0.4, 0.85, sunShare);
  }

  /** Metres from the eye to the nearest point of G's shadow on the ground. */
  function reachOf(G, ex, ez) {
    const h = Math.max(0, G.hy - G.g) / Math.max(L.y, 0.15);
    const sx = G.hx - L.x * h - G.x, sz = G.hz - L.z * h - G.z;
    const l2 = sx * sx + sz * sz;
    const t = l2 > 1e-6 ? clamp01(((ex - G.x) * sx + (ez - G.z) * sz) / l2) : 0;
    return Math.hypot(G.x + sx * t - ex, G.z + sz * t - ez);
  }

  const list = [];
  const byScore = (a, b) => a.score - b.score;

  /**
   * Fill the uniforms for one tank-view frame. `dir` points at the sun, `eye` is the
   * camera, k the sky blend, sunShare the sun's intensity over its clear-sky value.
   */
  function update(dt, dir, eye, k, sunShare, stretch) {
    const H = U.smkK.value;
    H[0] = 0; stats.columns = 0; stats.seen = 0;
    dt = dt > 0 ? Math.min(dt, 0.25) : 0;
    const S = api.off ? 0 : strength(k, sunShare);
    stats.strength = S;
    if (!host) return 0;
    // Forget puffs that have died, even while the effect rests.
    for (let i = loose.length - 1; i >= 0; i--) {
      const A = loose[i].puffs; let m = 0;
      for (let j = 0; j < A.length; j++) if (A[j].age < A[j].life) A[m++] = A[j];
      A.length = m;
      if (!m) loose.splice(i, 1);
    }
    if (!host.on()) { if (groups.size || loose.length) clear(); return 0; }
    if (S <= 0.002) { fresh = true; return 0; }
    const t0 = api.timing ? performance.now() : 0;
    frame(dir.x, dir.y, dir.z);
    stretch = stretch || 1;

    list.length = 0;
    const cols = host.columns && host.columns.cols;
    for (const G of groups.values()) G.live = false;
    if (cols) for (const C of cols.values()) {
      if (!C.nodes.length) continue;
      let G = groups.get(C);
      if (!G) { G = group(C.x, C.y, C.z, C.g); G.col = C; groups.set(C, G); }
      G.live = true;
      const q = C.nodes[Math.floor(C.nodes.length * 0.3)];
      G.hx = q.x; G.hy = q.y; G.hz = q.z;
      list.push(G);
    }
    for (const [C, G] of groups) if (!G.live) groups.delete(C);
    for (const G of loose) {
      const q = G.puffs[Math.floor(G.puffs.length * 0.3)];
      G.hx = q.x; G.hy = q.y; G.hz = q.z;
      list.push(G);
    }
    stats.seen = list.length;
    const near = T.near * stretch, far = T.far * stretch;
    for (const G of list) G.score = reachOf(G, eye.x, eye.z) - (G.slot ? 12 : 0);
    list.sort(byScore);

    let held = 0;
    for (let i = 0; i < list.length; i++) {
      const G = list[i];
      G.want = i < MOST ? 1 - smooth(near, far, G.score) : 0;
      if (fresh) { G.w = G.want; G.slot = G.want > 0; if (!G.slot) G.len = -1, G.back = undefined; }
      if (G.slot) held++;
    }
    // Smoke first met already standing, as js/fp/aftermath.js lays it out, has its shadow at once.
    for (const G of list) if (G.w < 0) {
      G.w = 0;
      if (G.want > 0 && held < MOST) { G.slot = true; held++; G.w = G.want; }
    }
    // A newcomer waits for a slot to come free; one that gives way fades out first.
    for (const G of list) {
      if (!G.slot && G.want > 0 && held < MOST) { G.slot = true; held++; G.w = 0; G.len = -1; G.back = undefined; }
      if (!G.slot) { G.w = 0; continue; }
      G.w += Math.max(-dt * 1.2, Math.min(dt * 1.2, G.want - G.w));
      if (G.w <= 0 && G.want <= 0) { G.slot = false; held--; }
    }
    fresh = false;

    const A = U.smkC.value, B = U.smkBox.value;
    const reach = T.sway + 1 / (1 - 1.3 * T.sway);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, used = 0;
    for (const G of list) {
      if (!G.slot || G.w <= 0 || used >= MOST) continue;
      if (G.col) fromColumn(G); else fromPuffs(G);
      if (!n || !fit(G, dt)) continue;
      const o = used++ * STRIDE * 4, K = G.k;
      const at = (s, m) => { s = Math.max(0, Math.min(KNOTS - 1, s)); const j = Math.min(KNOTS - 2, Math.floor(s)); return mix(K[j * 4 + m], K[j * 4 + 4 + m], s - j); };
      const step = G.step * SPAN;
      A[o] = G.u + G.ax * G.step * FROM; A[o + 1] = G.v + G.ay * G.step * FROM; A[o + 2] = G.ax / step; A[o + 3] = G.ay / step;
      for (let j = 1; j <= 4; j++) {
        const s = FROM + j * SPAN;
        const v = 0.5 * at(s, 2) + 0.25 * (at(s - SPAN * 0.4, 2) + at(s + SPAN * 0.4, 2));
        A[o + 3 + j] = G.w < 1 ? -Math.log(1 - G.w * (1 - Math.exp(-v))) : v;
      }
      // Weighted least squares for the bend, the widening and the depth.
      let sw = 0, st = 0, stt = 0, sc = 0, sct = 0, sr = 0, srt = 0, sz = 0, szt = 0, sR = 0;
      for (let j = 0; j < KNOTS; j++) {
        const q = j * 4, w = K[q + 2] + 1e-4, t = (j - FROM) / SPAN, ir = 1 / (K[q + 1] * OPEN);
        sw += w; st += w * t; stt += w * t * t; sc += w * K[q]; sct += w * K[q] * t;
        sr += w * ir; srt += w * ir * t; sz += w * K[q + 3]; szt += w * K[q + 3] * t; sR += w * K[q + 1];
      }
      const mt = st / sw, vt = Math.max(0.05, stt / sw - mt * mt), mc = sc / sw, mr = sr / sw, mz = sz / sw;
      const dc = (sct / sw - mc * mt) / vt, dz = (szt / sw - mz * mt) / vt;
      const dr = Math.max(-mr / (2 * (5.5 - mt)), Math.min(mr / (2 * (mt + 0.5)), (srt / sw - mr * mt) / vt));
      let num = 0, den = 0;
      for (let j = 0; j < KNOTS; j++) {
        const q = j * 4, w = K[q + 2] + 1e-4, t = (j - FROM) / SPAN - mt, b = t * t - vt;
        num += w * b * (K[q] - mc - dc * t); den += w * b * b;
      }
      const bend = num / (den + sw * 0.5);
      // c(t) = mc + dc (t - mt) + bend ((t - mt)^2 - vt)
      A[o + 8] = (mc - dc * mt + bend * (mt * mt - vt)) / step; A[o + 9] = (dc - 2 * bend * mt) / step; A[o + 10] = bend / step;
      A[o + 11] = (mr - dr * mt) * step; A[o + 12] = dr * step;
      A[o + 13] = mz - dz * mt; A[o + 14] = dz; A[o + 15] = 1 / (1.4 * (sR / sw));
      for (let t = 0; t <= 5; t++) {
        const c = (A[o + 8] + t * (A[o + 9] + t * A[o + 10])) * step, ext = (reach * step) / (A[o + 11] + A[o + 12] * t);
        const cu = A[o] + G.ax * t * step - G.ay * c, cv = A[o + 1] + G.ay * t * step + G.ax * c;
        x0 = Math.min(x0, cu - ext); y0 = Math.min(y0, cv - ext); x1 = Math.max(x1, cu + ext); y1 = Math.max(y1, cv + ext);
      }
    }
    if (used) { B[0] = (x0 + x1) / 2; B[1] = (y0 + y1) / 2; B[2] = 2 / Math.max(1, x1 - x0); B[3] = 2 / Math.max(1, y1 - y0); }
    H[0] = used; H[1] = S; H[2] = T.most; H[3] = 1 / stretch;
    phase = (phase + dt * 3.2 * 0.37) % (2 * Math.PI);
    U.smkW.value[0] = T.sway; U.smkW.value[1] = T.swell; U.smkW.value[2] = phase;
    stats.columns = used;
    if (api.timing) stats.ms = performance.now() - t0;
    return used;
  }

  /** The same sum as the shader, without its billows, at a point in the world. */
  function litAt(x, y, z) {
    const H = U.smkK.value, A = U.smkC.value;
    const u = fu(x, y, z), v = fv(x, y, z), w = fz(x, y, z);
    let tau = 0;
    for (let i = 0; i < H[0]; i++) {
      const o = i * STRIDE * 4, du = u - A[o], dv = v - A[o + 1];
      const t = du * A[o + 2] + dv * A[o + 3];
      if (t <= 0 || t >= 5) continue;
      let k = 0;
      for (let j = 1; j <= 4; j++) k += A[o + 3 + j] * Math.max(0, 1 - Math.abs(t - j));
      const d = (-du * A[o + 3] + dv * A[o + 2] - (A[o + 8] + t * (A[o + 9] + t * A[o + 10]))) * (A[o + 11] + A[o + 12] * t);
      const f = Math.max(0, 1 - d * d);
      tau += k * f * f * clamp01((A[o + 13] + A[o + 14] * t - w) * A[o + 15] + 0.43);
    }
    return H[0] > 0 ? 1 - H[2] * (1 - Math.exp(-tau * H[1])) : 1;
  }

  /** Called by js/fp/shadows.js before each tank-view frame. */
  function begin(dt, dir, camera, k, sunShare) {
    const lens = D.FPSight && D.FPSight.now && D.FPSight.now();
    return update(dt, dir, camera.position, k, sunShare, lens ? Math.max(1, Math.min(3, lens.z)) : 1);
  }

  const api = (D.FPSmokeShade = { install, lend, puff, clear, update, begin, litAt, strength, U, T, MOST, KNOTS, stats, off: false, timing: false });
})(typeof window !== 'undefined' ? window : globalThis);
