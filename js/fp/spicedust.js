/* global Dune2 */
/**
 * Spice dust and grit around working harvesters, seen from the tank view.
 * While a harvester gathers, low streams of grit and dust are drawn in across the
 * ground toward the intake under its bow, a low body of dust churns around the intake
 * and along both tracks, and a thin haze leaves it downwind, spreads and settles.
 * Unloading at a refinery lets out a brief, low spill of the same dust beside the dock.
 *
 * Everything is drawn as overlapping cards of the simulated dust of js/fp/dusttrail.js
 * by a branch of its own in the smoke shader of js/fp/effects.js, so other dust is
 * untouched and the command view, the flyover and the tactical inset never show it.
 * The simulation is only read. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 167;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const MOST = 360; // cards drawn in all
  const MANY = 6; // harvesters raising dust at once, nearest first
  const FAR = 150; // meters
  const TILE = 10;

  const T = {
    gain: 1.0, rich: 1.0, grey: 1.08, ash: 0.06, ease: 1.6, rest: 1.8,
    churn: 1.15, heave: 1.3, size: 1.05, high: 1.0, veil: 0.45, ceil: 2.2,
    draw: 1.2, grit: 1.0, reach: 4.2,
    haze: 0.3, life: 5.5, every: 0.5, blow: 0.8, rise: 0.8,
    spill: 1.2,
  };

  // Per nation, in meters: bow, stern, half width of the hull at the ground.
  const FIT = { usa: [3.3, 3.0, 1.6], ger: [3.9, 3.9, 1.7], uk: [4.3, 4.2, 1.65] };

  /** What a harvester is doing: 'dig', 'spill' or ''. */
  function phase(game, u) {
    const h = u.harvest;
    if (!h || u.pilot || u.hp <= 0) return '';
    if (h.state === 'harvest' || h.state === 'harvesting') return 'dig';
    if (h.state === 'unload') {
      if (D.FPUnload && D.FPUnload.claims(u.id)) return '';
      const cap = game.spiceCap && game.spiceCap[u.owner], cr = game.credits && game.credits[u.owner];
      return cap != null && cr >= cap ? '' : 'spill'; // full silos take nothing
    }
    return '';
  }

  // ---------- drawing, spliced into the smoke shaders ----------
  // One card, iD.x = -10. iPos middle; iA right x, right z, half length, half height;
  // iB lean of its top x, z, how far its inside has flowed, grit; iC cell, mirror, looseness, ceiling;
  // iCol colour, optical depth; iD.yzw streaking, sunlight reaching it, pull (below 0 pushes away);
  // iE ground, slope of the ground along `right`, height of the whole body, turn.
  const VERT = `
      if (iD.x < -9.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vec3 R = vec3(iA.x, 0.0, iA.y);
        vec3 U = normalize(vec3(iB.x, 1.0, iB.y));
        // Trimmed to the part of the card the dust can fill.
        float ox = position.x * 1.84 * iA.z;
        float gnd = iE.x + iE.y * ox;
        float top = clamp((gnd + iC.w * 1.3 - iPos.y) / max(0.2, U.y * iA.w), -0.8, 0.92);
        float low = clamp((gnd - 0.2 - iPos.y) / max(0.2, U.y * iA.w), -0.92, top);
        vec2 q = vec2(position.x * 1.84, mix(low, top, position.y + 0.5));
        vec3 p = iPos + R * ox + U * q.y * iA.w;
        float h = p.y - gnd;
        // Bring the foot of the card toward the eye along its own ray, so rising ground does not cut it.
        vec3 ray = cameraPosition - p;
        float rl = max(length(ray), 0.1);
        ray /= rl;
        float foot = (1.0 - smoothstep(0.0, 1.4, h)) * min(0.7 / max(ray.y, 0.08), 1.5 + iA.w * 0.8);
        float pull = iD.w < 0.0 ? iD.w * smoothstep(0.0, 1.0, h) : min(max(iD.w, foot), rl * 0.5);
        vec4 mv = viewMatrix * vec4(p + ray * pull, 1.0);
        float d = max(0.1, -mv.z);
        vQ = q;
        float c = cos(iE.w), s = sin(iE.w);
        vec2 tq = q * 0.45;
        vR = vec2(c * tq.x + s * tq.y, -s * tq.x + c * tq.y) * vec2(iC.y, 1.0);
        vSun = vec3(dot(sunDir, R), dot(sunDir, U), dot(sunDir, vd));
        vec2 ts = vec2(c * vSun.x + s * vSun.y, -s * vSun.x + c * vSun.y) * vec2(iC.y, 1.0);
        vT = vec4(ts, h / max(1.0, iE.z), h);
        vD = iD; vE = iE; vC = iC; vCol = iCol; vS = iB.zw; vUv = q * iA.zw; vUp = 0.0;
        vH = h / clamp(iA.w * 0.25, 0.25, 0.6);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const PARS = `
    float spiceHash(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    // Loose grains scattered on a jittered grid in meters, each drawn out a little along its flight.
    float spiceGrit(vec2 m, vec2 fw, float fill, float sd) {
      vec2 gp = m / vec2(0.24, 0.16);
      gp.x += spiceHash(vec2(floor(gp.y), sd)) * 9.0;
      vec2 cell = floor(gp);
      float a = spiceHash(cell + sd), b = spiceHash(cell + sd + 17.3), c = spiceHash(cell - sd + 41.7);
      vec2 o = fract(gp) - vec2(0.3 + a * 0.4, 0.3 + b * 0.4);
      o.y += o.x * (fract(a * 7.3) - 0.5) * 1.2;
      float rad = 0.07 + b * b * 0.17;
      float speck = (1.0 - smoothstep(rad * 0.3, rad + min(fw.y, 0.2) * 0.7, length(o * vec2(mix(0.8, 1.6, fract(b * 5.1)), 1.0)))) * step(c, fill) * (0.5 + 0.5 * fract(c * 13.1));
      return mix(speck, fill * 0.08, smoothstep(0.35, 0.9, fw.y));
    }`;

  const FRAG = `
      if (vD.x < -9.5) {
        float loose = vC.z, cell = floor(vC.x + 0.5);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        vec3 n = trailAt(vR, cell, gx, gy);
        float body0 = mix(n.r, n.b, loose);
        float grit = vS.y;
        vec2 gfw = fwidth(vUv / vec2(0.24, 0.16));
        float oval = 1.0 - smoothstep(0.25, 1.0, dot(vQ, vQ));
        if (body0 < 0.02 || dot(vQ, vQ) > 1.0) discard;
        // Swells and gaps from the heart of another billow flow through this one.
        float streak = vD.y;
        vec2 mq = vec2(vQ.x * mix(0.2, 0.1, streak) - vS.x, vQ.y * mix(0.16, 0.26, streak)) + vec2(0.03 * sin(cell * 7.0), 0.04 * cos(cell * 3.0));
        vec3 m = trailAt(mq, mod(cell + 5.0, 16.0), gx * 1.2 + vec2(0.0008, 0.0), gy * 1.2 + vec2(0.0, 0.0008));
        float swell = clamp((m.g - 0.5) * 3.0 + (m.b - 0.7) * 1.4, -1.0, 1.0);
        float body = max(0.0, body0 * (1.0 + swell * (0.7 + 0.4 * streak)) + swell * 0.12 * smoothstep(0.0, 0.3, body0));
        float den = body * (0.5 + 1.0 * body);
        float low = 1.0 - smoothstep(vC.w * 0.2, vC.w, vT.w + (swell * 0.45 + (n.g - 0.5) * 0.8) * min(vC.w, 3.0));
        float foot = smoothstep(-0.25, 1.0, vH);
        float rim = 1.0 - smoothstep(0.45, 1.0, dot(vQ, vQ));
        float a = min(0.95, (1.0 - exp(-den * vCol.a * rim)) * foot * low);
        float g = 0.0;
        if (grit > 0.0) {
          float near = (1.0 - smoothstep(0.6, 2.0, vT.w)) * oval * low;
          float fill = 0.6 * near * clamp(body * 1.1 + swell * 0.6 - 0.05, 0.0, 1.0);
          g = spiceGrit(vUv - vec2(vS.x * 14.0, 0.0), gfw, fill, cell * 3.7) * grit * smoothstep(-0.2, 0.6, vH);
          g = min(0.8, g * 1.2 * min(1.0, vCol.a * 2.5));
        }
        float tot = a + g * (1.0 - a);
        if (tot < 0.004) discard;
        float rel = (n.g - 0.5) * 2.5 + swell * 0.35;
        vec3 o = trailAt(vR + vT.xy * 0.08 + vec2(0.0, 0.03), cell, gx * 3.0 + vec2(0.0015, 0.0), gy * 3.0 + vec2(0.0, 0.0015));
        float occ = clamp((body0 - mix(o.r, o.b, loose)) * 1.4, -0.5, 0.5);
        float up = clamp(vT.z, 0.0, 1.2);
        vec3 N = normalize(vec3(vQ.x * 0.5, (up - 0.4) * 1.0 + vQ.y * 0.3, 0.8));
        float lit = clamp(0.45 + dot(N, vSun) * 0.55 + occ * 0.6 + rel * 0.5, 0.0, 1.15);
        vec3 sky = ambCol * max(0.5, 0.72 + up * 0.36 + rel * 0.36 + occ * 0.3);
        // Mineral dust: lit by sun and sky alone, with little light thrown through it.
        vec3 light = sky + (sunCol * lit * 0.8 + sunCol * vAhead * (1.0 - min(den, 1.0) * 0.6) * 0.25) * vD.z;
        vec3 col = vCol.rgb * light;
        // Coarser grains are darker and deeper in colour than the fine dust.
        vec3 grain = vCol.rgb * vec3(0.62, 0.48, 0.4) * (ambCol * 0.85 + sunCol * 0.45 * vD.z);
        col = mix(col, grain, min(1.0, g * (1.0 - a * 0.3) / max(tot, 0.001)));
        gl_FragColor = vec4(mix(col, fogCol, vK.w), tot);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function card() {
    return { spice: true, fuel: true, key: 0, x: 0, y: 0, z: 0, rx: 1, rz: 0, lx: 0, lz: 0, L: 1, W: 1, flow: 0, grit: 0, streak: 0,
      cell: Math.floor(rand() * 16), flip: rand() < 0.5 ? -1 : 1, loose: 0, ceil: 20, turn: rnd(0.3), spin: rnd(0.2),
      r: 0, g: 0, b: 0, a: 0, sun: 1, pull: 0, ground: 0, slope: 0, tall: 3, twin: null };
  }

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.rx; A.iA[j + 1] = p.rz; A.iA[j + 2] = p.L; A.iA[j + 3] = p.W;
    A.iB[j] = p.lx; A.iB[j + 1] = p.lz; A.iB[j + 2] = p.flow; A.iB[j + 3] = p.grit;
    A.iC[j] = p.cell; A.iC[j + 1] = p.flip; A.iC[j + 2] = p.loose; A.iC[j + 3] = p.ceil;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -10; A.iD[j + 1] = p.streak; A.iD[j + 2] = p.sun; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ground; A.iE[j + 1] = p.slope; A.iE[j + 2] = p.tall; A.iE[j + 3] = p.turn;
  }

  let last = null;

  /** host: { wind, budget, out, groundAt(x, z), kindAt(x, z), tint(kind) -> { dust, dust2, grain }, sun, sunDir } */
  function create(host) {
    const W = host.wind;
    const mills = new Map();
    const found = [];
    const cam = { x: 0, y: 0, z: 0 };
    let scan = 0, fresh = 1, fed = 0, drawn = 0, live = 0, game = null, views = null, me = null;
    let wx = 0, wz = 0, ws = 0, hx = 1, hz = 0;

    function mill(u, v) {
      const info = v.info || {}, ud = (v.obj && v.obj.userData) || {};
      const F = FIT[ud.nation || info.nation] || [(info.len || 8) * 0.48, (info.len || 8) * 0.46, Math.min(2.2, (info.tread || 1.3) + 0.35)];
      const M = { id: u.id, u, v, bow: F[0], stern: F[1], wide: F[2], x: 0, y: 0, z: 0, dx: 1, dz: 0, sx: 0, sz: 0,
        work: 0, spill: 0, want: '', on: true, d: 0, t: rand() * 20, ph: rand() * 100, rich: 1, warm: false,
        churn: [], streams: [], nodes: [], acc: 0, n: 0, ox: 0, oz: 0, tick: 0, show: 1, full: 1, lead: 1 };
      // The body of churned dust: around the intake and back along both tracks.
      // [ahead, aside, half height, weight, grit]
      const b = M.bow, w = M.wide, L = M.bow + M.stern;
      const spots = [
        [b + 0.9, 0, 1.6, 1.3, 1], [b + 0.5, w * 1.35, 1.55, 1.15, 0.9], [b + 0.5, -w * 1.35, 1.55, 1.15, 0.9],
        [b - L * 0.28, w + 0.8, 1.2, 0.6, 0.7], [b - L * 0.28, -w - 0.8, 1.2, 0.6, 0.7],
        [b - L * 0.56, w + 0.8, 1.05, 0.4, 0.5], [b - L * 0.56, -w - 0.8, 1.05, 0.4, 0.5],
        [b - L * 0.84, w + 0.7, 1.0, 0.34, 0.4], [b - L * 0.84, -w - 0.7, 1.0, 0.34, 0.4],
        [b + 2.0, 0.3, 1.2, 0.8, 0.9], [-M.stern - 0.6, 0, 1.05, 0.4, 0.3],
      ];
      for (const s of spots) M.churn.push({ f: s[0], s: s[1], h: s[2] * rr(0.9, 1.1), k: s[3], grit: s[4], ph: rand() * 50, c: card() });
      // Streams drawn in toward the intake, in lanes fanned out ahead of the bow.
      const lanes = 5;
      for (let i = 0; i < lanes * 2; i++) {
        const lane = i % lanes, a = mix(-1.75, 1.75, (lane + 0.5) / lanes) + rnd(0.15);
        M.streams.push({ a, t: ((i >= lanes ? 0.5 : 0) + lane * 0.37) % 1, life: rr(1.5, 2.1), r: rr(0.8, 1.2), k: rr(0.7, 1.2), curl: rnd(0.5), c: card(), lane });
      }
      // Spice heaved up at the intake in turns, rolling outward and falling back.
      M.heaves = [];
      for (let i = 0; i < 8; i++) M.heaves.push(heave(M, { t: i / 8, c: card(), aft: i >= 6 ? (i & 1 ? 1 : -1) : 0 }));
      mills.set(u.id, M);
      place(M);
      return M;
    }

    function heave(M, h) {
      const a = rnd(1.9);
      h.f = M.bow - 0.2 + Math.cos(a) * 0.6; h.s = Math.sin(a) * M.wide;
      h.vf = Math.cos(a) * rr(0.6, 1.6) - 0.4; h.vs = Math.sin(a) * rr(0.8, 1.8);
      h.up = rr(0.7, 1.5); h.life = rr(1.3, 2.0); h.k = rr(0.7, 1.25); h.big = rr(0.8, 1.2);
      if (h.aft) { h.f = rr(-M.stern * 0.8, 0); h.s = h.aft * (M.wide + 0.2); h.vf = rr(-1, 0.3); h.vs = h.aft * rr(0.8, 1.4); h.up *= 0.6; h.k *= 0.55; }
      h.c.cell = Math.floor(rand() * 16); h.spin = rnd(0.9);
      return h;
    }

    function place(M) {
      const o = M.v.obj.position, f = M.v.hull || 0;
      M.x = o.x; M.y = o.y; M.z = o.z;
      M.dx = Math.cos(f); M.dz = Math.sin(f);
    }
    const atX = (M, f, s) => M.x + M.dx * f - M.dz * s;
    const atZ = (M, f, s) => M.z + M.dz * f + M.dx * s;

    function ground(M) {
      const g = host.groundAt(M.x, M.z);
      M.g = g;
      M.sx = Math.max(-0.4, Math.min(0.4, (host.groundAt(M.x + 4, M.z) - host.groundAt(M.x - 4, M.z)) / 8));
      M.sz = Math.max(-0.4, Math.min(0.4, (host.groundAt(M.x, M.z + 4) - host.groundAt(M.x, M.z - 4)) / 8));
      // How much of the ground around is spice.
      let n = 0;
      for (let i = 0; i < 5; i++) {
        const a = i * 1.57, r = i < 4 ? 6 : 0;
        if (host.kindAt(M.x + Math.cos(a) * r, M.z + Math.sin(a) * r) === 'spice') n++;
      }
      M.rich = 0.55 + 0.45 * (n / 5);
    }

    function choose() {
      found.length = 0;
      const units = game.units || [];
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u.harvest || u === me) continue;
        const ph = phase(game, u);
        if (!ph) continue;
        const v = views.get(u.id);
        if (!v || !v.obj.visible || v.aloft || v.held) continue;
        const o = v.obj.position, d = Math.hypot(o.x - cam.x, o.z - cam.z);
        if (d > FAR) continue;
        const had = mills.get(u.id);
        found.push({ u, v, ph, d, rank: d - (had && had.on ? 20 : 0) });
      }
      if (found.length > MANY) { found.sort((a, b) => a.rank - b.rank); found.length = MANY; }
      for (const M of mills.values()) M.want = '';
      for (const f of found) {
        let M = mills.get(f.u.id);
        if (M && M.v !== f.v) { mills.delete(f.u.id); M = null; }
        if (!M) {
          M = mill(f.u, f.v);
          ground(M);
          // Work already under way when the view opens, or far off, is shown in full.
          M.warm = f.ph === 'dig' && (fresh > 0 || f.d > FAR * 0.8);
        }
        M.u = f.u; M.want = f.ph; M.on = true;
        if (f.ph === 'spill') {
          const b = (game.buildings || []).find((q) => q.id === f.u.harvest.refineryId);
          let ox = M.dx, oz = M.dz;
          if (b) { ox = (b.tileX + b.tileW / 2) * TILE - M.x; oz = (b.tileY + b.tileH / 2) * TILE - M.z; }
          const l = Math.hypot(ox, oz) || 1;
          M.ox = ox / l; M.oz = oz / l;
          M.rich = 0.9;
        }
      }
      live = found.length;
      if (found.length > 2) {
        const near = found.slice().sort((a, b) => a.d - b.d);
        near.forEach((f, i) => { mills.get(f.u.id).lead = i < 2 ? 1 : 0; });
      } else for (const f of found) mills.get(f.u.id).lead = 1;
    }

    /** Once a frame from the tank view. */
    function sync(g, vs, dt, eye, mine) {
      game = g; views = vs; me = mine; fed = 0;
      cam.x = eye.x; cam.y = eye.y; cam.z = eye.z;
      if ((scan -= dt) <= 0) { scan = 0.25; choose(); }
      fresh -= dt;
      for (const M of mills.values()) {
        if (M.u === me || M.u.pilot) { M.want = ''; M.mine = true; }
        if (views.get(M.id) !== M.v || !M.v.obj.visible) { M.want = ''; M.on = false; }
        else if (M.want && phase(game, M.u) !== M.want) { M.want = ''; scan = 0; }
      }
      return true;
    }

    function emit(M, spill) {
      const g = 0.5 + 0.5 * wander(M.t * 0.6, M.ph), g2 = 0.5 + 0.5 * wander(M.t * 0.8, M.ph + 9);
      let x, z, vx, vz;
      if (spill) {
        // Beside the hull on the side that faces the refinery.
        const f = M.ox * M.dx + M.oz * M.dz, s = -M.ox * M.dz + M.oz * M.dx;
        const reach = Math.abs(f) * M.bow * 0.7 + Math.abs(s) * (M.wide + 0.4) + 0.2;
        const sg = M.n & 1 ? 1 : -1, along = sg * rr(0.6, 2.2);
        x = M.x + M.ox * reach - M.oz * along; z = M.z + M.oz * reach + M.ox * along;
        // It rolls out to either side of the gap between hull and refinery.
        const side = sg * rr(1.8, 3.2);
        vx = -M.ox * 0.8 - M.oz * side; vz = -M.oz * 0.8 + M.ox * side;
      } else {
        const f = M.bow * rr(0.2, 0.9), s = rnd(M.wide);
        x = atX(M, f, s) + hx * 1.2; z = atZ(M, f, s) + hz * 1.2;
        vx = -M.dx * 0.5 + hx * 0.6; vz = -M.dz * 0.5 + hz * 0.6;
      }
      const gy = host.groundAt(x, z);
      const q = { x, z, g: gy, gt: gy, vx, vz, age: 0, t: 0, id: M.n++, spill, tick: rand() * 0.3, sx: M.sx, sz: M.sz,
        life: (spill ? 3.4 : T.life) * (0.85 + 0.3 * g), w0: spill ? 1.0 : 1.3, w1: (spill ? 2.4 : 2.3) * (0.8 + 0.45 * g2), w: 1, h: 0.6,
        tau: (spill ? T.spill * M.spill : (T.haze * M.work) / (0.6 + 0.4 * M.full)) * (0.6 + 0.8 * g), a: 0, lift: 0.5 + g2,
        sway: wander(M.t * 0.35, M.ph + 4), o: rnd(1), c: card() };
      M.nodes.push(q);
      return q;
    }

    function move(q, dt) {
      q.age += dt;
      const t = (q.t = Math.min(1, q.age / q.life)), dr = Math.exp(-1.2 * dt);
      q.vx *= dr; q.vz *= dr;
      const blow = T.blow * (0.3 + 0.7 * smooth(0, 1.5, q.age)) * (0.75 + 0.25 * q.lift);
      const sw = q.sway * 0.7 * smooth(0, 2, q.age);
      // Still air lets the haze creep out behind the machine.
      q.x += (q.vx + wx * blow - hz * sw) * dt;
      q.z += (q.vz + wz * blow + hx * sw) * dt;
      if ((q.tick += dt) > 0.4) { q.tick = 0; q.gt = host.groundAt(q.x, q.z); }
      q.g += (q.gt - q.g) * Math.min(1, dt * 3);
      q.w = q.w0 + (q.w1 - q.w0) * (0.4 * (1 - Math.exp(-q.age * 1.5)) + 0.6 * Math.sqrt(t));
      // Lifted a little, then settling back to the ground.
      q.h = 0.35 + q.w * 0.32 + T.rise * q.lift * (q.spill ? 0.9 : 1) * smooth(0, 0.35, t) * (1 - 0.75 * smooth(0.45, 1, t));
      q.a = q.tau * smooth(0, q.spill ? 0.35 : 0.9, q.age) * (1 - 0.5 * t) * (1 - smooth(0.35, 1, t));
    }

    function step(M, dt, rate) {
      M.t += dt;
      M.full += Math.max(-dt, Math.min(dt, M.lead - M.full));
      const dig = M.want === 'dig' ? 1 : 0, sp = M.want === 'spill' ? 1 : 0;
      M.work = dig ? Math.min(1, M.work + dt / T.ease) : Math.max(0, M.work - dt / T.rest);
      M.spill = sp ? Math.min(1, M.spill + dt / 0.4) : Math.max(0, M.spill - dt / 0.8);
      if (M.mine) M.show = Math.max(0, M.show - dt * 2);
      for (const s of M.streams) {
        s.t += (dt / s.life) * (0.4 + 0.6 * M.work);
        if (s.t >= 1) { s.t -= Math.floor(s.t); s.r = rr(0.75, 1.25); s.k = rr(0.6, 1.3); s.curl = rnd(0.5); s.c.cell = Math.floor(rand() * 16); }
      }
      for (const h of M.heaves) { h.t += dt / h.life; if (h.t >= 1) { h.t -= Math.floor(h.t); heave(M, h); } }
      if ((M.work > 0.05 && dig) || (M.spill > 0.05 && sp)) {
        M.acc += (dt * rate * (sp ? 1 : 0.6 + 0.4 * M.full)) / (sp ? 0.16 : T.every);
        let n = Math.min(3, Math.floor(M.acc));
        M.acc = Math.min(1, M.acc - n);
        while (n-- > 0) move(emit(M, !!sp), n * 0.1);
      }
      const N = M.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) { const q = N[i]; move(q, dt); if (q.age < q.life) N[m++] = q; }
      N.length = m;
    }

    // Frame and colour of what is being drawn.
    let rx = 1, rz = 0, vx = 0, vy = 0, vz = 1, lx = 0, lz = 0, dist = 1, fade = 1, cr = 0, cg = 0, cb = 0;
    const deep = [0, 0, 0], pale = [0, 0, 0], LUM = [0.3, 0.55, 0.15], WARM = [1.0, 1.08, 0.8];
    let sunx = 0, sunz = 0, sunl = 1, shadeK = 0;

    function colours(M) {
      const S = host.tint('sand'), P = host.tint('spice');
      const grey = host.sun ? 1 - smooth(0.32, 0.62, host.sun.x) : 0;
      const k = clamp01(T.rich * M.rich), gain = T.gain * mix(1, T.grey, grey);
      let l0 = 0, l1 = 0;
      for (let i = 0; i < 3; i++) {
        deep[i] = mix(S.dust[i], mix(P.dust[i], P.grain[i], 0.3) * WARM[i], k) * gain * 0.92;
        pale[i] = mix(S.dust2[i], P.dust[i] * WARM[i], k * 0.85) * gain * 1.15;
        l0 += deep[i] * LUM[i]; l1 += pale[i] * LUM[i];
      }
      // Fine dust in the air is paler and greyer than the ground it came from.
      for (let i = 0; i < 3; i++) { deep[i] = mix(deep[i], l0, T.ash); pale[i] = mix(pale[i], l1, T.ash * 1.5); }
    }
    const colour = (t) => { cr = mix(deep[0], pale[0], t); cg = mix(deep[1], pale[1], t); cb = mix(deep[2], pale[2], t); };

    function face(x, y, z) {
      vx = cam.x - x; vy = cam.y - y; vz = cam.z - z;
      dist = Math.hypot(vx, vy, vz) || 1;
      vx /= dist; vy /= dist; vz /= dist;
      const hl = Math.hypot(vx, vz);
      if (hl > 1e-3) { rx = vz / hl; rz = -vx / hl; } else { rx = 1; rz = 0; }
      const lean = smooth(0.25, 0.9, vy) * 1.2;
      lx = -vx * lean; lz = -vz * lean;
    }

    function fill(c, out, a, pull, d) {
      c.rx = rx; c.rz = rz; c.lx = lx; c.lz = lz; c.a = a; c.pull = pull;
      c.r = cr; c.g = cg; c.b = cb; c.key = d * d;
      out.push(c); drawn++;
    }

    /** Sunlight reaching a point beside the hull. */
    function shade(M, x, z, h) {
      if (shadeK <= 0) return 1;
      const ox = x - M.x, oz = z - M.z;
      const down = -(ox * sunx + oz * sunz); // meters down-sun of the hull's middle
      if (down < -1) return 1;
      const across = Math.abs(ox * sunz - oz * sunx);
      const along = Math.abs(M.dx * sunx + M.dz * sunz);
      const half = mix(M.bow, M.wide, along);
      const k = (1 - smooth(half * 0.6, half * 1.3, across)) * smooth(-0.5, 2, down) * (1 - smooth(sunl * 0.6, sunl * 1.3 + 2, down)) * (1 - smooth(1, 3, h));
      return 1 - 0.6 * k * shadeK;
    }

    /** Draw a card, keeping it wholly before or behind the hull so the hull does not slice it. */
    function show(M, c, out, x, g, h, z, half, L, a, loose, grit, flow, ceil, tall, front0, streak) {
      if (a < 0.01 || drawn >= MOST - 1) return;
      c.streak = streak || 0;
      c.x = x; c.y = g + h; c.z = z; c.L = L; c.W = half; c.loose = loose; c.grit = grit; c.flow = flow; c.ceil = ceil; c.tall = tall; c.ground = g;
      const d = Math.hypot(cam.x - x, cam.y - c.y, cam.z - z) || 1;
      a *= fade * smooth(2 + half * 0.5, 7 + half * 1.8, d);
      if (a < 0.005) return;
      c.sun = shade(M, x, z, h);
      c.slope = M.sx * rx + M.sz * rz;
      const ox = x - M.x, oz = z - M.z;
      const cr2 = Math.abs(M.dx * rx + M.dz * rz), sr2 = Math.abs(M.dx * rz - M.dz * rx), len = (M.bow + M.stern) / 2;
      const across = cr2 * len + sr2 * M.wide, depth = sr2 * len + cr2 * M.wide;
      const side = Math.abs(ox * rx + oz * rz), dep = oz * rx - ox * rz; // above 0: nearer the eye
      const edge = 1 - smooth(across * 0.7, across + L * 0.6, side);
      if (edge <= 0.01 || Math.abs(dep) > depth + 3) { fill(c, out, a, 0.3, d); return; }
      const inside = 1 - smooth(depth + 0.5, depth + 3, Math.abs(dep));
      const front = smooth(-depth * 0.8, depth * 0.8, dep + front0);
      const back = a * (1 - front);
      const fa = a * front;
      if (back > 0.06 && fa > 0.06) {
        const w = c.twin || (c.twin = card());
        Object.assign(w, c); w.twin = null;
        w.ceil = mix(ceil, Math.min(ceil, T.ceil), edge * inside);
        fill(w, out, fa * mix(1, T.veil, edge * inside), (depth * 1.15 - dep + 0.3) * edge, Math.max(0.1, d - depth));
        fill(c, out, back, -Math.max(0.01, (depth * 1.15 + dep) * edge), d);
      } else if (fa > back) {
        c.ceil = mix(ceil, Math.min(ceil, T.ceil), edge * inside);
        fill(c, out, a * mix(1, T.veil, edge * inside), (depth * 1.15 - dep + 0.3) * edge, Math.max(0.1, d - depth));
      } else fill(c, out, a, -Math.max(0.01, (depth * 1.15 + dep) * edge), d);
    }

    const gAt = (M, x, z) => M.g + M.sx * (x - M.x) + M.sz * (z - M.z);

    function draw(M, out, share) {
      face(M.x, M.g + 1, M.z);
      fade = M.show * share * (0.8 + 0.2 * smooth(10, 24, dist)) * (1 - 0.4 * smooth(50, 100, dist)) * (1 - smooth(FAR * 0.75, FAR, dist));
      if (fade <= 0.01) return;
      colours(M);
      const fine = 1 - smooth(40, 60, dist), close = (1 - smooth(55, 80, dist)) * M.full;
      const k = smooth(0, 1, M.work);
      // Fitted machinery draws its own streams; the plain dust thins to show it.
      const rig = api.gather && M.on && api.gather.calm(M.v), thin = rig ? api.gather.T.calm : 1, thin2 = rig ? api.gather.T.calmVeil : 1;
      if (rig) api.gather.draw(rig, Object.assign(GX, { M, cam, out, deep, pale, fade, dist, shade, gAt, wind: GW, live }));
      if (k > 0.005) {
        // The machine labours in slow surges.
        const surge = 0.8 + 0.35 * wander(M.t * 1.4, M.ph);
        colour(0.25);
        for (let i = 0; i < M.churn.length; i++) {
          const q = M.churn[i];
          const less = i > 2 && i < 9 && i & 1 ? close : 1;
          const boost = i > 2 && i < 9 ? 1 + 0.7 * (1 - close) : 1;
          if (less <= 0.01) continue;
          const w1 = wander(M.t * 1.3, q.ph), w2 = wander(M.t * 1.1, q.ph + 20);
          const x = atX(M, q.f + w1 * 0.6, q.s + w2 * 0.3) + wx * 0.15, z = atZ(M, q.f + w1 * 0.6, q.s + w2 * 0.3) + wz * 0.15;
          const half = q.h * T.size * (0.6 + 0.4 * k) * (1 + 0.18 * w2) * (0.9 + 0.15 * surge);
          q.c.turn = q.c.spin * 1.5 + 0.25 * Math.sin(M.t * 0.7 + q.ph);
          // Its inside rolls toward the hull.
          const inward = ((M.x - x) * rx + (M.z - z) * rz);
          const flow = 0.1 * Math.sin(M.t * 1.3 + q.ph) * (inward < 0 ? -1 : 1);
          colour(0.1 + 0.5 * (1 - q.k / 1.3));
          show(M, q.c, out, x, gAt(M, x, z), (0.25 + half * 0.4) * T.high, z, half * 1.1, half * 1.6, T.churn * thin * q.k * k * surge * (0.85 + 0.6 * w1) * less * boost,
            0.25 + 0.35 * (1 - q.k / 1.3), T.grit * q.grit * 0.35 * fine, flow, 4.5, 3, 0);
        }
        if (close > 0.01) {
          for (const h of M.heaves) {
            const t = h.t, e = 1 - (1 - t) * (1 - t);
            const f = h.f + h.vf * e * 1.4, sd = h.s + h.vs * e * 1.3;
            const x = atX(M, f, sd) + wx * t * 0.5, z = atZ(M, f, sd) + wz * t * 0.5;
            const half = mix(0.8, 1.7, Math.sqrt(t)) * h.big * T.size;
            const up = 0.4 + h.up * T.high * Math.sin(Math.PI * (t * 0.85 + 0.05));
            h.c.turn = h.spin * t;
            colour(t * 0.8);
            show(M, h.c, out, x, gAt(M, x, z), up, z, half, half * 1.35, T.heave * thin * h.k * surge * k * close * smooth(0, 0.2, t) * (1 - smooth(0.4, 1, t)), 0.2 + 0.6 * t, T.grit * (1 - t) * fine, (t - 0.5) * 0.12, 4.5, 3, 0.2);
          }
          colour(0.05);
          const mouth = M.bow - 0.6;
          for (const s of M.streams) {
            const t = s.t, e = t * t * 0.6 + t * 0.4; // gathering speed
            const r = mix(T.reach * s.r + 1.2, 0.3, e), a = s.a + s.curl * (1 - t);
            const f = mouth + Math.cos(a) * r, sd = Math.sin(a) * (r + M.wide * 0.5 * (1 - e));
            const x = atX(M, f, sd), z = atZ(M, f, sd);
            // Direction of travel across the view.
            const mx = atX(M, mouth, 0) - x, mz = atZ(M, mouth, 0) - z, ml = Math.hypot(mx, mz) || 1;
            const fl = (mx * rx + mz * rz) / ml;
            const half = mix(0.8, 0.8, e) * T.size;
            const env = smooth(0, 0.3, t) * (1 - smooth(0.7, 1, t));
            s.c.turn = 0.1 * s.curl;
            show(M, s.c, out, x, gAt(M, x, z), 0.35 + 0.45 * e, z, half, half * (1.3 + 1.8 * Math.abs(fl)), T.draw * thin2 * s.k * env * k * close, 0.4, T.grit * fine, fl * (t - 0.5) * 0.2, 3, 2.6, 0.3, Math.abs(fl));
          }
        }
      }
      const N = M.nodes, m = N.length;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.t;
        face(q.x, q.g + q.h, q.z);
        const f = Math.abs(hx * rx + hz * rz);
        const gap = Math.max(0.5, ws * T.blow * (q.spill ? 0.16 : T.every) / Math.max(0.5, rate0));
        const half = q.w * 1.35;
        const L = Math.min(half * 1.9, Math.max(half * (1.2 + 0.4 * f), gap * f * 1.6));
        const eff = q.spill ? 1 : Math.min(0.9, (gap * (0.45 + 0.55 * f)) / (0.3 * L)) * (1 - 0.35 * smooth(3, 8, ws));
        q.c.turn = q.c.spin * (2 + q.age);
        colour(q.spill ? 0.1 + 0.4 * t : 0.45 + 0.55 * t);
        const off = q.o * q.w * 0.4 * smooth(0, 0.6, t);
        show(M, q.c, out, q.x - hz * off, q.g, q.h, q.z + hx * off, half * 0.85, L, q.a * eff * (q.spill ? 0.7 : 1), clamp01(0.4 + t * 0.6), 0, (t - 0.5) * 0.1 * (hx * rx + hz * rz), q.spill ? 3.6 : 6, q.h + q.w, 0, 0.5 * f);
      }
    }
    let rate0 = 1;
    const GX = {}, GW = { x: 0, z: 0 }, UM = { rich: 1 };

    function update(dt, eye) {
      cam.x = eye.x; cam.y = eye.y; cam.z = eye.z;
      fed += dt;
      ws = Math.hypot(W.x, W.z);
      const cap = Math.min(1, 8 / Math.max(ws, 1e-3));
      wx = W.x * cap; wz = W.z * cap;
      if (ws > 0.05) { hx = W.x / ws; hz = W.z / ws; }
      ws *= cap;
      const S = host.sunDir;
      if (S) {
        const l = Math.hypot(S.x, S.z) || 1;
        sunx = S.x / l; sunz = S.z / l; sunl = Math.min(12, (2.5 * l) / Math.max(0.15, S.y));
        shadeK = host.sun ? smooth(0.3, 0.6, host.sun.x) : 1;
      }
      rate0 = Math.max(0.6, Math.min(1, 3 / Math.max(1, live))) * (0.7 + 0.3 * host.budget());
      const share = Math.max(0.6, Math.min(1, Math.sqrt(2.5 / Math.max(1, live))));
      drawn = 0;
      if (api.gather) { api.gather.begin(); GW.x = wx; GW.z = wz; }
      if (D.FPUnload && D.FPUnload.busy() && !api.hide && fed < 0.5) { colours(UM); D.FPUnload.draw(Object.assign(GX, { cam, out: host.out, deep, pale, wind: GW })); }
      for (const [id, M] of mills) {
        if (fed > 1) M.want = '';
        if (M.on) place(M);
        if (M.on && (M.tick -= dt) <= 0 && M.want === 'dig') { M.tick = 1; ground(M); }
        if (M.warm) {
          M.warm = false; M.work = 1; M.full = M.lead;
          for (let i = 0; i < 24; i++) step(M, 0.25, rate0);
        }
        if (dt > 0) step(M, dt, rate0);
        if ((!M.want && M.work <= 0 && M.spill <= 0 && !M.nodes.length) || M.show <= 0) { mills.delete(id); continue; }
        if (!api.hide) draw(M, host.out, share);
      }
    }

    const sys = {
      sync, update, mills,
      get busy() { return mills.size > 0 || (!!D.FPUnload && D.FPUnload.busy()); },
      get count() { return drawn; },
      get live() { return live; },
      clear() { mills.clear(); found.length = 0; drawn = live = 0; scan = 0; fresh = 1; game = views = me = null; },
    };
    last = sys;
    return sys;
  }

  const api = (D.FPSpiceDust = { VERT, PARS, FRAG, put, create, phase, T, FIT, MOST, MANY, FAR, off: false, hide: false,
    stats: () => (last ? { mills: last.mills.size, live: last.live, cards: last.count } : null),
    sys: () => last, reseed: (n) => { dice = n || 167; } });
})(typeof window !== 'undefined' ? window : globalThis);
