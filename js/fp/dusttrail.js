/* global Dune2 */
/**
 * Dust raised by moving tanks, seen from the tank view.
 * Each tank lays one connected trail along the path it has driven: sand thrown up low
 * off both tracks rolls together behind the hull into parcels that swell, drift with
 * the wind, thin and settle. Parcels are drawn as overlapping, upright billows of
 * simulated dust (assets/fp/dust_trail.jpg), each carrying its share of the trail's
 * depth and lit as part of one body, inside the smoke mesh of js/fp/effects.js.
 * Colour comes from the ground tints of js/fp/effects.js; concrete gives none.
 * The older puffs are kept for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 148;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const TRAILS = 22; // trails laid at once
  const MORE = 10; // further tanks that keep a minimal trail
  const NEAR = 3; // nearest tanks that keep full trails in a crowd
  const VEILS = 160; // veils drawn before hulls
  const FULL = 5; // trails at full strength together
  const MOST = 800; // billows drawn in all
  const FAR = 160; // meters
  const PUFFS = 60; // loose puffs off tracks turning in place or kicking up sand

  const T = {
    life: 5.0, w0: 1.3, w1: 3.1, tau: 0.78, rise: 1.0, blow: 0.5, carry: 0.35,
    step: 2.4, gain: 0.87, card: 1.5, sway: 1.1, kick: 1.0, crown: 0.85, along: 0.36, own: 0.5, veil: 1.0, wisp: 0.6, hero: 0.42, thin: 0.28, most: 0.2,
  };

  // How much dust each ground gives off and how long it hangs. Tints come from the host.
  const GROUNDS = {
    sand: { k: 1, life: 1 },
    spice: { k: 0.9, life: 1 },
    pebbles: { k: 0.38, life: 0.85 },
    soil: { k: 0.4, life: 0.85 },
    bedrock: { k: 0.32, life: 0.8 },
    paved: { k: 0, life: 0 },
  };

  // ---------- drawing, spliced into the smoke shaders ----------
  // One billow, iD.x = -7. iPos middle; iA right xyz, half length; iB up xyz, half height;
  // iC cell, turn, mirror (its size above 1: how far the card is a low veil), looseness; iCol colour, optical depth; iD.yzw age, exposure, pull (below 0 pushes away);
  // iE ground, height of the whole body, how far it is lit as its own body, slope of the ground along `right`.
  const VERT = `
      if (iD.x < -6.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        float ox = position.x * 2.0 * iA.w;
        float gnd = iE.x + iE.w * ox;
        // Cut the card off just under the ground; nothing is drawn there.
        float low = clamp((gnd - 0.25 - iPos.y) / max(0.2, iB.y * iB.w), -1.0, 0.9);
        vec2 q = vec2(position.x * 2.0, mix(low, 1.0, position.y + 0.5));
        vec3 p = iPos + iA.xyz * ox + iB.xyz * q.y * iB.w;
        float h = p.y - gnd;
        // Bring the foot of the card toward the eye along its own ray, so rising ground does not cut it.
        vec3 ray = cameraPosition - p;
        float rl = max(length(ray), 0.1);
        ray /= rl;
        float foot = (1.0 - smoothstep(0.0, 1.6, h)) * min(0.8 / max(ray.y, 0.08), 1.5 + iB.w * 0.8);
        float pull = iD.w < 0.0 ? iD.w * smoothstep(0.0, 1.2, h) : min(max(iD.w, foot), rl * 0.5);
        vec4 mv = viewMatrix * vec4(p + ray * pull, 1.0);
        float d = max(0.1, -mv.z);
        vQ = q;
        float c = cos(iC.y), s = sin(iC.y);
        vec2 tq = q * 0.5;
        float fl = sign(iC.z);
        vR = vec2(c * tq.x + s * tq.y, -s * tq.x + c * tq.y) * vec2(fl, 1.0);
        vSun = vec3(dot(sunDir, iA.xyz), dot(sunDir, iB.xyz), dot(sunDir, vd));
        vec2 ts = vec2(c * vSun.x + s * vSun.y, -s * vSun.x + c * vSun.y) * vec2(fl, 1.0);
        vT = vec4(ts, h / max(1.0, iE.y), h);
        vD = iD; vE = iE; vC = iC; vCol = iCol; vS = vec2(0.0); vUv = vec2(0.0); vUp = 0.0;
        vH = h / max(0.45, iB.w * 0.3);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const PARS = `
    uniform sampler2D trailTex;
    vec3 trailAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 4.0), floor(f / 4.0));
      return textureGrad(trailTex, (clamp(q + 0.5, 0.01, 0.99) + cell) / 4.0, dx, dy).rgb;
    }`;

  const FRAG = `
      if (vD.x < -6.5) {
        float loose = vC.w, cell = floor(vC.x + 0.5);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        vec3 n = trailAt(vR, cell, gx, gy);
        float body0 = mix(n.r, n.b, loose);
        if (body0 < 0.01) discard;
        // Broad swells and gaps from the heart of another billow, drifting slowly through this one.
        vec2 mq = vR * 0.42 + vec2(0.04 * sin(vC.x * 7.0 + vD.y * 3.0), 0.04 * cos(vC.x * 3.0 + vD.y * 2.0));
        vec3 m = trailAt(mq, mod(cell + 5.0, 16.0), gx * 2.0 + vec2(0.001, 0.0), gy * 2.0 + vec2(0.0, 0.001));
        float swell = clamp((m.g - 0.5) * 3.2 + (m.b - 0.65) * 1.2, -1.0, 1.0);
        body0 = max(0.0, body0 * (1.0 + swell * 0.45) + swell * 0.08 * smoothstep(0.0, 0.3, body0));
        float den = body0 * (0.55 + 0.95 * body0);
        // A veil before a hull clings to its lower half.
        float veil = abs(vC.z) - 1.0;
        float low = mix(1.0, 1.0 - smoothstep(0.7, 3.3, vT.w + swell * 1.2), veil);
        float a = (1.0 - exp(-den * vCol.a)) * smoothstep(-0.1, 1.0, vH) * low;
        if (a < 0.004) discard;
        float rel = (n.g - 0.5) * 2.1 + swell * 0.22;
        // Dust lying toward the sun shades what is behind it.
        vec3 o = trailAt(vR + vT.xy * 0.08 + vec2(0.0, 0.03), cell, gx * 3.0 + vec2(0.0015, 0.0), gy * 3.0 + vec2(0.0, 0.0015));
        float occ = clamp((mix(n.r, n.b, loose) - mix(o.r, o.b, loose)) * 1.5, -0.5, 0.5);
        // Lit as one body: the top of the whole trail sees more sky and sun than its foot.
        float up = clamp(vT.z, 0.0, 1.2);
        vec3 N = normalize(vec3(vQ.x * vE.z, (up - 0.45) * 1.1 + vQ.y * vE.z * 0.5, 0.8));
        float lit = clamp(0.42 + dot(N, vSun) * 0.62 + vD.z + occ * 0.7 + rel * 0.55, 0.0, 1.25);
        vec3 sky = ambCol * max(0.5, 0.74 + up * 0.36 + rel * 0.36 + occ * 0.3);
        vec3 light = sky + sunCol * lit * 0.82 + sunCol * vAhead * (1.1 - min(den, 1.0) * 0.6) * 0.45;
        gl_FragColor = vec4(mix(vCol.rgb * light, fogCol, vK.w), min(a, 0.97));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  let tex = null, asked = false;
  function fetchMap(THREE, tries) {
    new THREE.TextureLoader().load('assets/fp/dust_trail.jpg', (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      tex = t;
    }, undefined, () => { if (tries < 5) setTimeout(() => fetchMap(THREE, tries + 1), 300 * (tries + 1)); });
  }
  /** Until the billows arrive the older puffs are drawn. */
  function load(THREE) {
    if (asked || typeof document === 'undefined') return;
    asked = true;
    fetchMap(THREE, 0);
  }

  /** Share of strength each trail keeps when `n` are laid together. */
  const crowd = (n) => (n <= FULL ? 1 : Math.max(0.26, Math.pow(FULL / n, 0.9)));

  function card() {
    return { trail: true, fuel: true, key: 0, x: 0, y: 0, z: 0, rx: 1, rz: 0, ux: 0, uy: 1, uz: 0, L: 1, W: 1,
      cell: Math.floor(rand() * 16), turn: (rand() - 0.5) * 0.6, spin: (rand() - 0.5) * 0.24, flip: rand() < 0.5 ? -1 : 1, loose: 0,
      r: 0, g: 0, b: 0, a: 0, age: 0, expo: 0, pull: 0, ground: 0, tall: 4, own: 0.5, slope: 0, veil: 0, twin: null,
      o: rand() * 2 - 1, up: rand(), big: 0.8 + rand() * 0.4, t0: 0 };
  }

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.rx; A.iA[j + 1] = 0; A.iA[j + 2] = p.rz; A.iA[j + 3] = p.L;
    A.iB[j] = p.ux; A.iB[j + 1] = p.uy; A.iB[j + 2] = p.uz; A.iB[j + 3] = p.W;
    A.iC[j] = p.cell; A.iC[j + 1] = p.turn + p.spin * p.t0; A.iC[j + 2] = p.flip * (1 + p.veil); A.iC[j + 3] = p.loose;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -7; A.iD[j + 1] = p.age; A.iD[j + 2] = p.expo; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ground; A.iE[j + 1] = p.tall; A.iE[j + 2] = p.own; A.iE[j + 3] = p.slope;
  }

  let last = null;

  /** host: { wind, budget, out, groundAt(x, z), kindAt(x, z), tint(kind) -> { dust, dust2, grain }, look() -> camera elements } */
  function create(host) {
    const trails = new Map();
    const loose = []; // trails whose tank has gone
    const puffs = [];
    const W = host.wind;
    let pick = 0, share = 1, live = 0, drawn = 0, veils = 0, load = 0, ease = 1, rich = 1, fx0 = 0, fz0 = 0;
    const cam = { x: 0, y: 0, z: 0 };
    const order = [], hulls = [];

    function node(P, x, z, g) {
      const G = GROUNDS[P.kind] || GROUNDS.sand, sc = P.sc, s = P.s;
      const surge = clamp01(0.5 + 1.0 * wander(s * 0.5, P.ph));
      const carry = Math.min(3.5, P.speed * T.carry);
      const id = P.id++;
      // The nearest tanks keep a full trail in a crowd; those beyond the budget keep a slight one.
      const sh = P.slight ? share * 0.6 : mix(share, Math.max(share, T.hero), P.hero);
      const clump = clamp01(0.5 + 1.25 * wander(s * 0.55, P.ph + 9));
      const q = {
        x, z, g, gt: g, sx: 0, sz: 0, vx: P.dx * carry, vz: P.dz * carry, age: 0, t: 0, id, tick: 1,
        life: T.life * G.life * (0.88 + 0.24 * surge) * (0.65 + 0.35 * sh) * (P.slight ? 0.7 : 1),
        w0: T.w0 * sc, w1: T.w1 * sc * (0.62 + 0.8 * surge) * (0.8 + 0.2 * sh) * (0.75 + 0.25 * G.k),
        tau: T.tau * G.k * P.k * (0.45 + 1.2 * clump) * sh * mix(P.follow, Math.max(P.follow, 0.6), P.hero * (1 - rich)),
        r: P.tint[0], gr: P.tint[1], b: P.tint[2], w: T.w0 * sc, h: 0.5, a: 0, dx: P.dx, dz: P.dz,
        sway: wander(s * 0.25, P.ph + 4), lift: 0.4 + 1.3 * (0.5 + 0.5 * wander(s * 0.45, P.ph + 2)),
        gauge: P.gauge, c: card(), lobe: card(), k0: null, k1: null, wisp: rich > 0.3 || (P.hero > 0.5 && id % 2) ? (id % 3 === 1 ? card() : null) : null, side: id & 1 ? 1 : -1, run: P.run, P, hero: P.slight ? 0 : P.hero, slight: P.slight,
      };
      if (P.kick && !P.slight) { q.k0 = card(); q.k1 = card(); }
      return q;
    }

    /** A drawn tank at (x, y, z) moving along (dx, dz). */
    function feed(v, x, y, z, dx, dz, speed, speed01, isMe) {
      if (v.aloft || v.held || (v.obj && v.obj.visible === false && !isMe)) return false;
      let P = trails.get(v);
      if (!P) {
        const info = v.info || {}, len = info.len || 7;
        P = { v, x, y, z, dx, dz, speed, k: 0, fed: 0, on: false, moving: false, nodes: [], len, id: 0, run: 0, kick: false, me: !!isMe,
          gauge: info.tread || (info.half || 2.5) * 0.5, rad: info.radius || len * 0.35, tall: info.height || 3,
          sc: Math.max(0.75, Math.min(1.25, 0.5 + len * 0.068)),
          s: 0, ph: rand() * 100, kind: 'sand', tint: [1, 1, 1], follow: 1, want: 1, d: 0, ex: x, ez: z, lx: 0, lz: 0, laid: false, fresh: true, score: 0, hd: 0, hero: 0, lead: 0, was: 0, slight: false };
        P.d = Math.hypot(x - cam.x, z - cam.z);
        trails.set(v, P);
      }
      P.me = !!isMe;
      P.x = x; P.y = y; P.z = z; P.dx = dx; P.dz = dz; P.speed = speed; P.fed = 0;
      P.moving = speed01 > 0.15;
      if (P.moving) P.k = (0.4 + 0.6 * clamp01(speed01)) * (P.me ? T.own : 1);
      P.ex = x - dx * P.len * 0.48; P.ez = z - dz * P.len * 0.48;
      return true;
    }

    function tintOf(kind, out) {
      const a = host.tint(kind).dust, b = host.tint('sand').dust;
      for (let i = 0; i < 3; i++) out[i] = b[i] > 1e-4 ? a[i] / b[i] : 1;
      return out;
    }
    const want3 = [1, 1, 1];

    /** Sand thrown off the end of one track. A trail being laid has its own; this serves turns in place and heavier kicks. */
    function kick(x, y, z, vx, vz, k, kind, heavy) {
      if (puffs.length >= PUFFS * share || kind === 'paved') return;
      const d = Math.hypot(x - cam.x, z - cam.z);
      if (d < 7 || d > 55) return;
      if (!heavy) for (const P of trails.values()) if (P.on && P.moving && Math.abs(P.ex - x) < 5 && Math.abs(P.ez - z) < 5) return;
      const t = tintOf(kind, want3);
      puffs.push({ x, z, g: y, h: 0.4, vx: vx * 0.7, vz: vz * 0.7, vy: heavy ? 2.2 + k * 1.5 : 1.2, age: 0, t: 0,
        life: heavy ? 1.3 : 1.6, w0: 0.5, w1: heavy ? 1.5 + k * 0.5 : 1.5, w: 0.5, tau: (heavy ? 0.8 : 0.4 + k * 0.7) * share,
        r: t[0], gr: t[1], b: t[2], c: card(), sx: 0, sz: 0, heavy: !!heavy, P: null });
    }

    function choose() {
      order.length = 0;
      for (const P of trails.values()) {
        P.d = Math.hypot(P.x - cam.x, P.z - cam.z);
        if (P.moving && P.d < FAR) {
          // Near tanks in view come first.
          const ahead = P.d > 1 ? ((P.x - cam.x) * fx0 + (P.z - cam.z) * fz0) / P.d : 1;
          P.score = (15 + P.d) * (P.on ? 0.65 : 1) * (1.5 - 0.6 * P.k) * (ahead < 0.3 && !P.me ? 2.2 : 1);
          order.push(P);
        } else P.on = false;
      }
      order.sort((a, b) => a.score - b.score);
      live = Math.min(TRAILS, order.length);
      for (let i = 0; i < order.length; i++) {
        const P = order[i];
        P.on = i < TRAILS + MORE; P.slight = i >= TRAILS;
        P.was = P.lead; P.lead = 0;
      }
      // The nearest few in view keep fuller trails.
      for (let n = 0; n < NEAR; n++) {
        let top = null, bd = 40;
        for (let i = 0; i < live; i++) {
          const P = order[i], d = P.d * (P.was ? 0.8 : 1);
          if (P.me || P.lead || d >= bd || ((P.x - cam.x) * fx0 + (P.z - cam.z) * fz0) < P.d * 0.4) continue;
          bd = d; top = P;
        }
        if (!top) break;
        top.lead = 1;
      }
      for (let i = 0; i < order.length; i++) { const P = order[i]; P.kick = (i < 6 || P.lead) && P.d < 70 && !P.me; }
      // A tank driving in another's dust adds less of its own.
      for (let i = 0; i < live; i++) {
        const P = order[i];
        let near = 0;
        for (let j = 0; j < live; j++) {
          if (j === i) continue;
          const N = order[j].nodes;
          for (let k = N.length - 1; k >= 0; k -= 2) {
            const q = N[k];
            if (q.age > 3.5) break;
            if (Math.abs(q.x - P.ex) < 5 && Math.abs(q.z - P.ez) < 5) { near++; break; }
          }
        }
        P.want = 1 / (1 + 0.65 * near);
      }
    }

    function lay(P, dt) {
      P.kind = host.kindAt(P.ex, P.ez) || 'sand';
      const G = GROUNDS[P.kind] || GROUNDS.sand;
      P.follow += (P.want - P.follow) * Math.min(1, dt * 2);
      if (G.k <= 0) { P.laid = false; return; }
      tintOf(P.kind, want3);
      for (let i = 0; i < 3; i++) P.tint[i] = P.fresh ? want3[i] : P.tint[i] + (want3[i] - P.tint[i]) * Math.min(1, dt * 3);
      P.fresh = false;
      const N = P.nodes;
      const gap = P.laid ? Math.hypot(P.ex - P.lx, P.ez - P.lz) : 0;
      if (!P.laid || gap > 15) {
        P.run++;
        N.push(node(P, P.ex, P.ez, host.groundAt(P.ex, P.ez)));
        P.lx = P.ex; P.lz = P.ez; P.laid = true;
        return;
      }
      const step = T.step * P.sc * (1 + 0.8 * smooth(50, 140, P.d)) * (1 + (1 - share) * 0.8 * (1 - P.hero)) * (P.slight ? 1.6 : 1);
      if (gap >= step) {
        const n = Math.min(3, Math.floor(gap / step));
        for (let i = 1; i <= n; i++) {
          const f = i / n, x = mix(P.lx, P.ex, f), z = mix(P.lz, P.ez, f);
          P.s += gap / n;
          const q = node(P, x, z, host.groundAt(x, z));
          q.age = (1 - f) * Math.min(dt, 0.1);
          N.push(q);
        }
        P.lx = P.ex; P.lz = P.ez;
      }
    }

    function move(q, dt) {
      q.age += dt;
      const t = (q.t = Math.min(1, q.age / q.life));
      const dr = Math.exp(-1.3 * dt);
      q.vx *= dr; q.vz *= dr;
      const blow = T.blow * (0.25 + 0.75 * smooth(0, 1.5, q.age)) * (0.6 + 0.4 * q.lift);
      const sw = q.sway * T.sway * smooth(0, 1.5, q.age);
      q.x += (q.vx + W.x * blow - q.dz * sw) * dt;
      q.z += (q.vz + W.z * blow + q.dx * sw) * dt;
      if ((q.tick += dt) > 0.35) {
        q.tick = rand() * 0.1;
        q.gt = host.groundAt(q.x, q.z);
        q.sx = Math.max(-0.5, Math.min(0.5, (host.groundAt(q.x + 3, q.z) - q.gt) / 3));
        q.sz = Math.max(-0.5, Math.min(0.5, (host.groundAt(q.x, q.z + 3) - q.gt) / 3));
      }
      q.g += (q.gt - q.g) * Math.min(1, dt * 4);
      q.w = q.w0 + (q.w1 - q.w0) * (0.5 * (1 - Math.exp(-q.age * 2.2)) + 0.5 * Math.sqrt(t));
      // Thrown up, then settling back.
      q.h = 0.3 + q.w * 0.4 + T.rise * q.lift * smooth(0, 0.35, t) * (1 - 0.6 * smooth(0.5, 1, t));
      // Densest just behind the tracks.
      q.a = q.tau * smooth(0, 0.22, q.age) * (1 + 0.4 * (0.3 + 0.7 * Math.max(rich, q.hero)) * (1 - smooth(0.3, 2.0, q.age))) * (1 - 0.55 * t) * (1 - smooth(0.35, 1, t));
    }

    // Frame of the parcel being drawn.
    let rx = 1, rz = 0, ux = 0, uy = 1, uz = 0, vx = 0, vy = 0, vz = 1, dist = 1, cr = 0, cg = 0, cb = 0, tall = 4, slope = 0;
    const near = [];

    /** Face the eye from (x, y, z), staying upright. */
    function face(x, y, z) {
      vx = cam.x - x; vy = cam.y - y; vz = cam.z - z;
      dist = Math.hypot(vx, vy, vz) || 1;
      vx /= dist; vy /= dist; vz /= dist;
      const hl = Math.hypot(vx, vz);
      if (hl > 1e-3) { rx = vz / hl; rz = -vx / hl; } else { rx = 1; rz = 0; }
      // Lean back a little when looked down on.
      const lean = smooth(0.25, 0.9, vy) * 0.8;
      ux = -vx * lean; uy = 1 - vy * lean; uz = -vz * lean;
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    }

    function fill(c, q, out, half, L, a, lz, own, pull, d) {
      c.rx = rx; c.rz = rz; c.ux = ux; c.uy = uy; c.uz = uz;
      c.L = L; c.W = half; c.a = a; c.loose = lz; c.age = q.t; c.t0 = q.age;
      c.r = cr; c.g = cg; c.b = cb; c.ground = q.g + q.sx * (c.x - q.x) + q.sz * (c.z - q.z); c.pull = pull; c.own = own; c.tall = tall; c.slope = slope;
      c.key = d * d;
      // Roughly how much of the view this card fills.
      if ((c.x - cam.x) * fx0 + (c.z - cam.z) * fz0 > d * 0.5) load += Math.min(1.5, a) * Math.min(0.5, (L * half) / (d * d));
      out.push(c); drawn++;
    }

    function show(c, q, out, ox, oy, oz, half, L, a, lz, own, pull) {
      if (a < 0.004 || drawn >= MOST) return;
      c.x = q.x + ox; c.y = q.g + q.h + oy; c.z = q.z + oz;
      const d = Math.max(0.1, dist - (ox * vx + oy * vy + oz * vz));
      // Dust close to the eye thins away before the eye enters it.
      a *= smooth(1.2 + half * 0.35, 5 + half * 1.4, d) * mix(mix(1, T.thin, 1 - rich), 0.8, (q.hero || 0) * 0.8 * (1 - rich)) * ease;
      c.veil = 0;
      // A card that overlaps a hull is split in two, so the hull does not slice it: one part
      // behind the hull and a low, uneven veil before it. The split shifts smoothly with depth.
      let H = null, best = 0, bdep = 0, bdeep = 1;
      for (let i = 0; i < near.length; i++) {
        const K = near[i], hx = c.x - K.x, hz = c.z - K.z;
        // Half extents of the hull across the view and in depth.
        const cr2 = Math.abs(K.dx * rx + K.dz * rz), sr2 = Math.abs(K.dx * rz - K.dz * rx);
        const across = cr2 * K.len * 0.5 + sr2 * K.gauge * 1.4, deep = sr2 * K.len * 0.5 + cr2 * K.gauge * 1.4;
        const side = Math.abs(hx * rx + hz * rz);
        if (side > across + L * 0.6) continue;
        const dep = hx * vx + hz * vz; // above 0: nearer the eye than the hull
        if (Math.abs(dep) > deep + 3) continue;
        const edge = 1 - smooth(across * 0.8, across + L * 0.6, side);
        if (edge > best) { best = edge; H = K; bdep = dep; bdeep = deep; }
      }
      if (H && best > 0.01) {
        // Dust just raised by this same tank stays mostly behind it.
        const mine = H === q.P ? 1 - smooth(0.4, 1.6, q.age) : 0;
        const front = smooth(-bdeep * 1.1 + mine * bdeep * 1.3, bdeep + 2.5, bdep);
        if (front < 1) {
          const inside = 1 - smooth(bdeep, bdeep + 3, Math.abs(bdep));
          const wrap = T.veil * (1 - 0.8 * mine) * (0.4 + 1.1 * c.up) * (0.15 + 0.85 * share * share);
          const fa = a * (front + (1 - front) * Math.min(1, wrap) * inside * (0.4 + 0.6 * smooth(-bdeep - 2, 0, bdep)));
          const veil = inside * (1 - smooth(0.6, 1, front)) * best;
          if (fa > 0.01 && veils < VEILS && drawn < MOST - 1) {
            const w = c.twin || (c.twin = card());
            w.x = c.x; w.y = c.y; w.z = c.z; w.cell = c.cell; w.turn = c.turn; w.spin = c.spin; w.flip = c.flip; w.expo = c.expo; w.veil = veil;
            veils++;
            fill(w, q, out, half, L, fa * mix(1, 0.8, veil), lz, own, Math.max(pull, (bdeep * 1.2 - bdep) * best), Math.max(0.1, d - bdeep));
          }
          a *= 1 - front;
          pull = -Math.max(0.01, (bdeep * 1.2 + bdep) * best);
        }
      }
      if (a < 0.004) return;
      fill(c, q, out, half, L, a, lz, own, pull, d);
    }

    function gather(q, reach) {
      near.length = 0;
      if (dist > 90) return;
      for (let i = 0; i < hulls.length; i++) {
        const H = hulls[i];
        if (Math.abs(H.x - q.x) < reach + H.rad && Math.abs(H.z - q.z) < reach + H.rad) near.push(H);
      }
    }

    function colour(q, t) {
      const S = host.tint('sand'), A = S.dust, B = S.dust2;
      cr = mix(A[0], B[0], t) * q.r * T.gain; cg = mix(A[1], B[1], t) * q.gr * T.gain; cb = mix(A[2], B[2], t) * q.b * T.gain;
    }

    function draw(P, out) {
      const N = P.nodes, m = N.length;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.t;
        // As billows swell, every other one melts into its neighbours.
        const thin = smooth(0.35, 0.6, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        face(q.x, q.g + q.h, q.z);
        // Far dust is kept light, so distant units stay clear.
        let fade = (1 - 0.45 * smooth(45, 95, dist)) * (1 - smooth(FAR * 0.75, FAR * 1.1, dist));
        // The player's own dust stays well behind and out of the way ahead.
        if (P.me) {
          // Seen from a chase camera behind the hull, it may show nearer.
          const back = P.v ? smooth(6, 10, Math.hypot(P.x - cam.x, P.z - cam.z)) : 0;
          fade *= smooth(mix(12, 3, back), mix(30, 9, back), dist) * (1 - 0.8 * (1 - back) * smooth(0.3, 0.8, -(vx * fx0 + vz * fz0)) * (1 - smooth(30, 60, dist)));
        }
        if (fade <= 0.01) continue;
        let i0 = i, i1 = i;
        while (i0 > 0 && i - i0 < 2 && N[i0 - 1].run === q.run) i0--;
        while (i1 < m - 1 && i1 - i < 2 && N[i1 + 1].run === q.run) i1++;
        const segs = i1 - i0;
        let tx = N[i1].x - N[i0].x, tz = N[i1].z - N[i0].z;
        const len = Math.hypot(tx, tz);
        let gap = segs ? len / segs : T.step;
        if (len < 0.2) { tx = q.dx; tz = q.dz; gap = T.step * 0.6; } else { tx /= len; tz /= len; }
        gap = Math.max(T.step * 0.5, Math.min(gap, 7)) * (2 / (2 - thin));
        const f = Math.abs(tx * rx + tz * rz); // 1 seen from the side, 0 end-on
        colour(q, t);
        slope = q.sx * rx + q.sz * rz;
        tall = q.h + q.w * 0.8;
        const half = q.w * T.card * q.c.big;
        const sp = gap * f;
        const L = Math.min(half * 1.45, Math.max(half * (1.1 + 0.2 * f), sp * 1.4));
        // Each billow carries its share of the depth of the trail; seen end-on they stack, so each gives less.
        const eff = gap * (T.along + (1 - T.along) * f);
        const a = Math.min(3, (q.a * eff) / (0.5 * L)) * keep * fade;
        const lz = clamp01(0.15 + smooth(0.1, 0.95, t) * 0.75 + (1 - clamp01(q.tau / T.tau)) * 0.3);
        gather(q, L + 2);
        const pull = Math.min(1, q.w * 0.25) * smooth(0.05, 0.3, t);
        const hx = -tz, hz = tx;
        const spread = q.w * 0.45 * smooth(0.02, 0.5, t) * q.c.o;
        const lobes = q.slight ? 0 : Math.max(rich, q.hero * P.hero * 0.8) * (1 - smooth(70, 110, dist));
        q.c.expo = 0;
        show(q.c, q, out, hx * spread, 0, hz * spread, half * 0.9, L, a * (1 - 0.3 * lobes), lz, 0.7, pull);
        if (lobes > 0.02) {
          // A lesser billow rolls up over the top and out to one side.
          const b = q.lobe, k = smooth(0.1, 1.0, q.age);
          const off = q.side * q.w * (0.35 + 0.4 * Math.abs(b.o)) * (0.5 + 0.5 * k);
          const bh = half * (0.6 + 0.2 * b.up) * b.big;
          b.expo = 0.08;
          const along = (b.o * 0.5) * gap;
          show(b, q, out, hx * off + tx * along, q.w * (0.2 + 0.5 * b.up) * k * (0.7 + 0.4 * q.lift), hz * off + tz * along, bh, bh * (1.1 + 0.2 * f), a * T.crown * lobes * k, lz, 0.9, pull);
        }
        if (q.wisp && lobes > 0.02 && t > 0.15) {
          // A frayed wisp torn off the top and carried on.
          const w = q.wisp, k = smooth(0.15, 0.45, t), wh = half * 0.42 * w.big;
          const drift = q.w * (0.3 + 0.9 * t) * k;
          w.expo = 0.1;
          show(w, q, out, -tx * drift * 0.6 + W.x * drift * 0.25 + hx * w.o * q.w * 0.5, q.w * (0.7 + 0.5 * w.up) * (0.6 + 0.6 * k), -tz * drift * 0.6 + W.z * drift * 0.25 + hz * w.o * q.w * 0.5,
            wh * 0.8, wh * 1.6, (a + q.tau * 0.25 * keep * fade * (1 - smooth(0.7, 1, t))) * T.wisp * lobes * k, 1, 0.6, pull);
        }
        if (q.k0 && q.age < 1.2) {
          // Sand thrown up low off each track.
          const e = q.age / 1.2, ka = q.tau * T.kick * smooth(0, 0.1, q.age) * (1 - smooth(0.35, 1, e)) * fade;
          const kh = (1.2 + 1.7 * Math.sqrt(e)) * P.sc;
          const kl = Math.max(kh * 1.15, Math.min(kh * 1.6, sp * 1.1));
          const kk = Math.min(1.3, (ka * eff) / (0.7 * kl));
          const out2 = q.gauge * (1.15 + 0.6 * e), ky = 0.5 + 0.9 * e - q.h;
          for (let s = 0; s < 2; s++) {
            const c = s ? q.k1 : q.k0, sg = s ? 1 : -1;
            c.expo = -0.03;
            show(c, q, out, hx * out2 * sg, ky, hz * out2 * sg, kh, kl, kk, 0.35 + e * 0.5, 0.5, 0.3);
            c.r *= 0.97; c.g *= 0.95; c.b *= 0.94;
            if (c.twin) { c.twin.r = c.r; c.twin.g = c.g; c.twin.b = c.b; }
          }
        }
      }
    }

    function age(P, dt) {
      const N = P.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) {
        const q = N[i];
        move(q, dt);
        if (q.age < q.life) N[m++] = q;
      }
      N.length = m;
    }

    function update(dt, eye) {
      const out = host.out;
      cam.x = eye.x; cam.y = eye.y; cam.z = eye.z;
      const e = host.look && host.look();
      if (e) { const l = Math.hypot(e[8], e[10]) || 1; fx0 = -e[8] / l; fz0 = -e[10] / l; }
      hulls.length = 0;
      for (const [v, P] of trails) {
        P.fed += dt;
        if (P.fed > 0.25) {
          trails.delete(v); P.on = false; P.v = null;
          if (P.nodes.length) loose.push(P);
        } else if (!P.me && Math.abs(P.x - cam.x) < 100 && Math.abs(P.z - cam.z) < 100) hulls.push(P);
      }
      if ((pick -= dt) <= 0) { pick = 0.2; choose(); }
      const want = crowd(live) * (0.8 + 0.2 * host.budget());
      share += (want - share) * Math.min(1, dt * 3);
      rich += ((1 - smooth(6, 14, live)) - rich) * Math.min(1, dt * 1.5);
      drawn = veils = 0; load = 0;
      for (const P of trails.values()) {
        P.hero += (P.lead - P.hero) * Math.min(1, dt * 4);
        if (P.on && P.moving && P.fed < 0.1) lay(P, dt); else P.laid = false;
        if (!P.nodes.length) continue;
        age(P, dt);
        if (P.nodes.length) draw(P, out);
      }
      for (let i = loose.length - 1; i >= 0; i--) {
        const P = loose[i];
        age(P, dt);
        if (!P.nodes.length) { loose.splice(i, 1); continue; }
        draw(P, out);
      }
      let n = 0;
      for (let i = 0; i < puffs.length; i++) {
        const q = puffs[i];
        q.age += dt;
        if (q.age >= q.life) continue;
        puffs[n++] = q;
        const t = (q.t = q.age / q.life), dr = Math.exp(-1.6 * dt);
        q.vx *= dr; q.vz *= dr; q.vy = q.vy * dr - (q.heavy ? 2.5 : 0.3) * dt;
        q.x += (q.vx + W.x * 0.3) * dt; q.z += (q.vz + W.z * 0.3) * dt; q.h = Math.max(0.35, q.h + q.vy * dt);
        q.w = mix(q.w0, q.w1, Math.sqrt(t));
        face(q.x, q.g + q.h, q.z);
        colour(q, t * 0.5);
        if (q.heavy) { cr *= 0.92; cg *= 0.89; cb *= 0.87; }
        slope = 0; tall = 3;
        gather(q, 3);
        const half = q.w * 1.4;
        show(q.c, q, out, 0, 0, 0, half, half * 1.15, q.tau * smooth(0, 0.25, q.age) * (1 - smooth(0.3, 1, t)), 0.35 + t * 0.5, 0.5, 0.3);
      }
      puffs.length = n;
      // In a crowd, ease all dust back when it would fill too much of the view.
      const raw = load / Math.max(0.3, ease), goal = mix(1, Math.max(0.6, Math.min(1, T.most / Math.max(1e-3, raw))), 1 - rich);
      ease += (goal - ease) * Math.min(1, dt * 2);
    }

    const S = {
      feed, kick, update, trails, loose, puffs,
      get count() { return drawn; },
      get live() { return live; },
      get share() { return share; },
      get load() { return load; },
      get busy() { return trails.size > 0 || loose.length > 0 || puffs.length > 0; },
      clear() { trails.clear(); loose.length = 0; order.length = 0; puffs.length = 0; hulls.length = 0; drawn = live = 0; share = rich = ease = 1; pick = 0; },
    };
    last = S;
    return S;
  }

  D.FPDustTrail = {
    VERT, PARS, FRAG, put, load, create, crowd, T, GROUNDS, TRAILS, MOST, FAR,
    off: false,
    get asked() { return asked; },
    /** For comparison: `plain` draws the older puffs while both kinds of dust go on. */
    plain: false,
    get tex() { return tex; },
    reseed: (n) => { dice = n || 148; },
    stats: () => (last ? { trails: last.live, known: last.trails.size, cards: last.count, share: +last.share.toFixed(2) } : {}),
    debug: () => last,
  };
})(typeof window !== 'undefined' ? window : globalThis);
