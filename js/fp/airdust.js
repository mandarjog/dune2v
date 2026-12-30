/* global Dune2 */
/**
 * Dust raised by moving tanks, seen from the ornithopter.
 * Each tank lays one connected trail along the path it has driven: a chain of parcels
 * that are dragged along at first, then swell, drift with the wind, thin and settle.
 * Parcels are drawn as overlapping billows of simulated dust (assets/fp/dust_field.jpg),
 * each carrying its share of the trail's depth and lit as part of one body, inside the
 * smoke mesh of js/fp/effects.js. Sand is thrown up low off both tracks, lesser billows
 * roll out to the sides, and in sunshine the trail shades the ground beside it.
 * Colour and amount follow the ground: sand, spice, gravel or rock, and none on concrete.
 * js/fp/view.js feeds it for drawn tanks only. The older puffs are kept for the
 * tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 145;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const TRAILS = 28; // trails laid at once
  const FULL = 6; // trails at full strength together
  const MOST = 900; // billows drawn in all
  const FAR = 380; // meters of apparent distance
  const BASE = 1 / Math.tan((35 * Math.PI) / 180);

  const T = {
    life: 6.4, w0: 1.6, w1: 5.4, tau: 0.8, rise: 2.2, blow: 0.75, carry: 0.4,
    step: 3.4, gain: 1.0, flat: 0.7, card: 1.45, sway: 1.8, kick: 0.9, shade: 0.32,
  };

  // What each ground gives off: amount, how long it hangs, and a tint on sand dust.
  const GROUNDS = {
    sand: { k: 1, life: 1, tint: [1, 1, 1] },
    spice: { k: 0.75, life: 1, tint: [0.98, 0.68, 0.52] },
    pebbles: { k: 0.65, life: 0.85, tint: [0.84, 0.86, 0.92] },
    soil: { k: 0.6, life: 0.85, tint: [0.74, 0.64, 0.56] },
    bedrock: { k: 0.4, life: 0.75, tint: [0.84, 0.92, 1.06] },
    paved: { k: 0, life: 0, tint: [1, 1, 1] },
  };

  // ---------- drawing, spliced into the smoke shaders ----------
  // One billow of a trail, iD.x = -6. iPos middle; iA axis xyz, half length; iB side xyz, half width;
  // iC cell, turn, mirror, looseness; iCol colour, optical depth; iD.yzw age, exposure to the sun, pull;
  // iE ground, offset of the billow within the trail in the card's frame xy, how far it is lit as its own body (below 0: shade on the ground).
  const VERT = `
      if (iD.x < -5.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vec3 off = iA.xyz * position.x * 2.0 * iA.w + iB.xyz * position.y * 2.0 * iB.w;
        vec3 p = iPos + off;
        float h = p.y - iE.x;
        // Lift what lies under the ground toward the eye along its own ray, so nothing is cut off hard.
        vec3 ray = cameraPosition - p;
        float rl = max(length(ray), 0.1);
        ray /= rl;
        float need = max(0.0, 0.6 - h) / max(ray.y, 0.15);
        float pull = min(max(iD.w, min(need, iB.w * 2.0 + 2.0)), rl * 0.6);
        vec4 mv = viewMatrix * vec4(p + ray * pull, 1.0);
        float d = max(0.1, -mv.z);
        vQ = position.xy * 2.0;
        float c = cos(iC.y), s = sin(iC.y);
        vR = vec2(c * position.x + s * position.y, -s * position.x + c * position.y) * vec2(iC.z, 1.0);
        vSun = vec3(dot(sunDir, iA.xyz), dot(sunDir, iB.xyz), dot(sunDir, vd));
        vec2 ts = vec2(c * vSun.x + s * vSun.y, -s * vSun.x + c * vSun.y) * vec2(iC.z, 1.0);
        vT = vec4(iA.y, iB.y, ts);
        vD = iD; vE = iE; vC = iC; vCol = iCol; vS = vec2(0.0); vUv = vec2(0.0); vUp = 0.0;
        vH = h / max(0.5, iB.w * 0.35);
        vCol.a *= smoothstep(4.0, 14.0, dist);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const PARS = `
    uniform sampler2D dustTex;
    vec3 dustAt(vec2 q, float f, vec2 dx, vec2 dy) {
      vec2 cell = vec2(mod(f, 4.0), floor(f / 4.0));
      return textureGrad(dustTex, (clamp(q + 0.5, 0.01, 0.99) + cell) / 4.0, dx, dy).rgb;
    }`;

  const FRAG = `
      if (vD.x < -5.5) {
        float loose = vC.w, cell = floor(vC.x + 0.5);
        vec2 gx = dFdx(vR) / 4.0, gy = dFdy(vR) / 4.0;
        vec3 n = dustAt(vR, cell, gx, gy);
        if (vE.w < 0.0) {
          // The soft shade the trail throws on the ground.
          float sh = (1.0 - exp(-n.b * vCol.a)) * smoothstep(0.8, 0.95, dot(sunCol, vec3(0.33)) / max(0.01, dot(ambCol, vec3(0.33)))) * (1.0 - vK.w);
          if (sh < 0.004) discard;
          gl_FragColor = vec4(vec3(0.08, 0.05, 0.04) * sh, sh);
          return;
        }
        float den = mix(n.r, n.b, loose);
        den = den * (0.5 + 0.85 * den);
        float a = (1.0 - exp(-den * vCol.a)) * smoothstep(-0.7, 0.6, vH);
        if (a < 0.004) discard;
        float rel = (n.g - 0.5) * 1.6;
        // Dust lying toward the sun shades what is behind it.
        vec3 o = dustAt(vR + vT.zw * 0.09, cell, gx * 3.0 + vec2(0.002, 0.0), gy * 3.0 + vec2(0.0, 0.002));
        float occ = clamp((mix(n.r, n.b, loose) - mix(o.r, o.b, loose)) * 1.3, -0.6, 0.6);
        // Lit as one body: the sunward side of the whole trail is brighter than its lee.
        vec2 body = (vE.yz + vQ * vE.w) * 1.1;
        vec3 N = normalize(vec3(body, 0.75));
        float lit = clamp(0.42 + dot(N, vSun) * 0.62 + vD.z + occ * 0.6 + rel * 0.5, 0.0, 1.2);
        float upness = clamp(dot(body, vT.xy), -1.0, 1.0);
        vec3 sky = ambCol * max(0.55, 0.9 + upness * 0.25 + rel * 0.36 + occ * 0.3);
        vec3 light = sky + sunCol * lit * 0.95 + sunCol * vAhead * (1.2 - min(den, 1.0) * 0.7) * 0.6;
        gl_FragColor = vec4(mix(vCol.rgb * light, fogCol, vK.w), min(a, 0.97));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  let tex = null, asked = false;
  function fetchMap(THREE, tries) {
    new THREE.TextureLoader().load('assets/fp/dust_field.jpg', (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.flipY = false;
      t.needsUpdate = true;
      tex = t;
    }, undefined, () => { if (tries < 5) setTimeout(() => fetchMap(THREE, tries + 1), 300 * (tries + 1)); });
  }
  /** Until the field arrives the older puffs are drawn. */
  function load(THREE) {
    if (asked || typeof document === 'undefined') return;
    asked = true;
    fetchMap(THREE, 0);
  }

  /** What a track throws up at a world point. */
  function groundOf(game, terrain, x, z, paved) {
    const tx = Math.floor(x / 10), tz = Math.floor(z / 10);
    if (paved && paved.size && paved.has(tx * 4096 + tz)) return 'paved';
    const s = terrain && terrain.surfaceAt ? terrain.surfaceAt(x, z) : 'sand';
    const map = game && game.map;
    if (map && tx >= 0 && tz >= 0 && tx < map.width && tz < map.height) {
      const sp = map.spiceAmount ? map.spiceAmount[tz * map.width + tx] : 0;
      if (s === 'sand' && sp > 60) return 'spice';
      if (s === 'sand' && D.Map && D.Map.tileAt && D.config && D.config.terrain) {
        const t = D.Map.tileAt(map, tx, tz), K = D.config.terrain;
        if (t === K.ROCK || t === K.CLIFF) return 'pebbles';
      }
    }
    return GROUNDS[s] ? s : 'sand';
  }

  /** Share of strength each trail keeps when `n` are laid together. */
  const crowd = (n) => (n <= FULL ? 1 : Math.max(0.58, Math.pow(FULL / n, 0.36)));

  function card() {
    return { dust: true, fuel: true, aloft: true, key: 0, x: 0, y: 0, z: 0, ax: 1, ay: 0, az: 0, L: 1, sx: 0, sy: 1, sz: 0, W: 1,
      cell: Math.floor(rand() * 16), turn: (rand() - 0.5) * 0.7 + (rand() < 0.5 ? Math.PI : 0), spin: (rand() - 0.5) * 0.3, flip: rand() < 0.5 ? -1 : 1, loose: 0,
      r: 0, g: 0, b: 0, a: 0, age: 0, expo: 0, pull: 0, ground: 0, ox: 0, oy: 0, own: 0.6,
      o: rand() * 2 - 1, up: rand(), big: 0.85 + rand() * 0.3, t0: 0 };
  }

  function put(p, m, A) {
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.sx; A.iB[j + 1] = p.sy; A.iB[j + 2] = p.sz; A.iB[j + 3] = p.W;
    A.iC[j] = p.cell; A.iC[j + 1] = p.turn + p.spin * p.t0; A.iC[j + 2] = p.flip; A.iC[j + 3] = p.loose;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -6; A.iD[j + 1] = p.age; A.iD[j + 2] = p.expo; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ground; A.iE[j + 1] = p.ox; A.iE[j + 2] = p.oy; A.iE[j + 3] = p.own;
  }

  /** host: { wind, budget, dust (rgb), groundAt(x, z), kindAt(x, z), wet(), zoom() } */
  function create(host) {
    const trails = new Map();
    const loose = []; // trails whose tank has gone
    const W = host.wind, sun = host.sun || null;
    let pick = 0, share = 1, live = 0, drawn = 0, zoom = 1, rich = 1;
    const cam = { x: 0, y: 0, z: 0 }, aim = { x: 0, z: 0 };
    const order = [];
    const far = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom;

    function node(P, x, z, g) {
      const G = GROUNDS[P.kind] || GROUNDS.sand;
      const s = P.s, sc = P.sc;
      const surge = clamp01(0.5 + 0.8 * wander(s * 0.3, P.ph));
      const carry = Math.min(5, P.speed * T.carry);
      const id = P.id++;
      const q = {
        x, z, g, gt: g, vx: P.dx * carry, vz: P.dz * carry, age: 0, t: 0, id, tick: rand() * 0.25,
        life: T.life * G.life * (0.88 + 0.24 * surge) * (0.7 + 0.3 * share),
        w0: T.w0 * sc, w1: T.w1 * sc * (0.74 + 0.55 * surge) * (0.8 + 0.2 * share) * (0.72 + 0.28 * G.k),
        tau: T.tau * G.k * P.k * (0.6 + 0.8 * (0.5 + 0.5 * wander(s * 0.25, P.ph + 9))) * share * P.follow * P.wet,
        r: P.tint[0], gr: P.tint[1], b: P.tint[2], w: T.w0 * sc, h: 0.5, a: 0, dx: P.dx, dz: P.dz,
        sway: wander(s * 0.2, P.ph + 4), lift: 0.6 + 0.8 * (0.5 + 0.5 * wander(s * 0.27, P.ph + 2)),
        gauge: P.gauge, c: card(), lobe: card(), sh: id & 1 ? null : card(), k0: null, k1: null, side: id & 1 ? 1 : -1,
      };
      if (P.kick) { q.k0 = card(); q.k1 = card(); }
      return q;
    }

    /** A drawn tank at (x, y, z) moving along (dx, dz). */
    function feed(v, x, y, z, dx, dz, speed, speed01) {
      if (v.aloft || v.held || (v.obj && v.obj.visible === false)) return false;
      let P = trails.get(v);
      if (!P) {
        if (speed01 <= 0.15) return false;
        const info = v.info || {}, len = info.len || 7;
        P = { v, x, y, z, dx, dz, speed, k: 0, fed: 0, on: false, moving: false, nodes: [], len, id: 0, kick: false, wet: 1,
          gauge: (info.tread || (info.half || 2.5) * 0.5) * 1.1,
          sc: Math.max(0.7, Math.min(1.25, 0.45 + len * 0.07)),
          s: 0, ph: rand() * 100, kind: 'sand', tint: [1, 1, 1], follow: 1, want: 1, d: 0, ex: x, ez: z, lx: 0, lz: 0, laid: false, fresh: true, score: 0 };
        P.d = far(x, y, z);
        trails.set(v, P);
      }
      P.x = x; P.y = y; P.z = z; P.dx = dx; P.dz = dz; P.speed = speed; P.fed = 0;
      P.moving = speed01 > 0.15;
      if (P.moving) P.k = 0.45 + 0.55 * clamp01(speed01);
      P.ex = x - dx * P.len * 0.42; P.ez = z - dz * P.len * 0.42;
      return true;
    }

    function choose() {
      order.length = 0;
      for (const P of trails.values()) {
        P.d = far(P.x, P.y, P.z);
        // Those near the middle of the view come first.
        if (P.moving && P.d < FAR) { P.score = (20 + P.d * 0.5 + Math.hypot(P.x - aim.x, P.z - aim.z) / zoom) * (P.on ? 0.6 : 1) * (1.5 - 0.6 * P.k); order.push(P); } else P.on = false;
      }
      order.sort((a, b) => a.score - b.score);
      live = Math.min(TRAILS, order.length);
      const wet = host.wet ? host.wet() : 1;
      for (let i = 0; i < order.length; i++) { order[i].on = i < TRAILS; order[i].wet = wet; order[i].kick = i < 6 && order[i].d < 130; }
      // A tank driving in another's dust adds less of its own.
      for (let i = 0; i < live; i++) {
        const P = order[i];
        let near = 0;
        for (let j = 0; j < live; j++) {
          if (j === i) continue;
          const N = order[j].nodes;
          for (let k = N.length - 1; k >= 0; k -= 2) {
            const q = N[k];
            if (q.age > 4) break;
            if (Math.abs(q.x - P.ex) < 6 && Math.abs(q.z - P.ez) < 6) { near++; break; }
          }
        }
        P.want = 1 / (1 + 0.6 * near);
      }
    }

    function lay(P, dt) {
      P.kind = host.kindAt(P.ex, P.ez);
      const G = GROUNDS[P.kind] || GROUNDS.sand;
      P.follow += (P.want - P.follow) * Math.min(1, dt * 2);
      if (G.k <= 0) { P.laid = false; return; }
      for (let i = 0; i < 3; i++) P.tint[i] = P.fresh ? G.tint[i] : P.tint[i] + (G.tint[i] - P.tint[i]) * Math.min(1, dt * 3);
      P.fresh = false;
      const N = P.nodes;
      let gap = P.laid ? Math.hypot(P.ex - P.lx, P.ez - P.lz) : 0;
      if (!P.laid || gap > 25) {
        N.push(node(P, P.ex, P.ez, host.groundAt(P.ex, P.ez)));
        P.lx = P.ex; P.lz = P.ez; P.laid = true;
        return;
      }
      const step = T.step * P.sc * (1 + 0.7 * smooth(120, 300, P.d)) * (1 + (1 - share) * 0.4);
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
      const dr = Math.exp(-1.4 * dt);
      q.vx *= dr; q.vz *= dr;
      const blow = T.blow * (0.2 + 0.8 * smooth(0, 2, q.age)) * q.lift;
      const sw = q.sway * T.sway * smooth(0, 1.5, q.age);
      q.x += (q.vx + W.x * blow - q.dz * sw) * dt;
      q.z += (q.vz + W.z * blow + q.dx * sw) * dt;
      if ((q.tick += dt) > 0.3) { q.tick = 0; q.gt = host.groundAt(q.x, q.z); }
      q.g += (q.gt - q.g) * Math.min(1, dt * 4);
      q.w = q.w0 + (q.w1 - q.w0) * (1 - Math.exp(-t * 2.4)) / 0.91;
      // Thrown up, then settling back.
      q.h = 0.7 + T.rise * q.lift * smooth(0, 0.4, t) * (1 - 0.5 * smooth(0.55, 1, t));
      q.a = q.tau * smooth(0, 0.35, q.age + 0.05) * (1 - 0.45 * t) * (1 - smooth(0.45, 1, t));
    }

    // Frame of the parcel being drawn.
    let fx = 1, fy = 0, fz = 0, gx = 0, gy = 1, gz = 0, vx = 0, vy = 1, vz = 0, dist = 1, cr = 0, cg = 0, cb = 0;

    function show(c, q, out, ox, oy, oz, half, L, a, loose, own, pull) {
      if (a < 0.004 || drawn >= MOST) return;
      c.x = q.x + ox; c.y = q.g + q.h + oy; c.z = q.z + oz;
      c.ax = fx; c.ay = fy; c.az = fz; c.sx = gx; c.sy = gy; c.sz = gz;
      c.L = L; c.W = half; c.a = a; c.loose = loose; c.age = q.t; c.t0 = q.age;
      c.r = cr; c.g = cg; c.b = cb; c.ground = q.g; c.pull = pull; c.own = own;
      const inv = 1 / Math.max(1, q.w);
      c.ox = (ox * fx + oy * fy + oz * fz) * inv * 0.6; c.oy = (ox * gx + oy * gy + oz * gz) * inv;
      const d = Math.max(0.1, dist - (ox * vx + oy * vy + oz * vz));
      c.key = d * d;
      out.push(c); drawn++;
    }

    function draw(P, out) {
      const N = P.nodes, m = N.length, base = host.dust;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.t;
        vx = cam.x - q.x; vy = cam.y - q.g - q.h; vz = cam.z - q.z;
        dist = Math.hypot(vx, vy, vz) || 1;
        const fade = 1 - smooth(FAR * 0.7, FAR * 1.05, dist / zoom);
        if (fade <= 0) continue;
        vx /= dist; vy /= dist; vz /= dist;
        // As billows swell, every other one melts into its neighbours.
        const thin = smooth(0.3, 0.55, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        const o = N[Math.max(0, i - 2)], y = N[Math.min(m - 1, i + 2)];
        const segs = Math.min(2, i) + Math.min(2, m - 1 - i);
        let tx = y.x - o.x, tz = y.z - o.z;
        let len = Math.hypot(tx, tz);
        let gap = segs ? len / segs : T.step;
        if (len < 0.2 || gap > 12) { tx = q.dx; tz = q.dz; gap = T.step; } else { tx /= len; tz /= len; }
        gap = Math.min(gap, 8) * (2 / (2 - thin));
        // side = axis x view, so that the card faces the eye.
        let sx = -tz * vy, sy = tz * vx - tx * vz, sz = tx * vy;
        const f = Math.hypot(sx, sy, sz);
        if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
        const up = 1 - smooth(0.1, 0.4, f);
        if (up > 0) {
          let rx = vz, rz = -vx; const rl = Math.hypot(rx, rz);
          if (rl > 1e-3) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
          if (rx * sx + rz * sz < 0) { rx = -rx; rz = -rz; }
          sx = mix(sx, rx, up); sy = mix(sy, 0, up); sz = mix(sz, rz, up);
          const dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
          const sl = Math.hypot(sx, sy, sz);
          if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = 0; sz = rz; }
        }
        // axis = side x view
        fx = sy * vz - sz * vy; fy = sz * vx - sx * vz; fz = sx * vy - sy * vx;
        const al = Math.hypot(fx, fy, fz) || 1; fx /= al; fy /= al; fz /= al;
        gx = sx; gy = sy; gz = sz;
        const pale = t * 0.6;
        cr = base[0] * q.r * T.gain * mix(1, 0.9, pale); cg = base[1] * q.gr * T.gain * mix(1, 0.94, pale); cb = base[2] * q.b * T.gain * mix(1, 1.0, pale);
        // A low, wide body looks flatter from the side.
        const flat = Math.sqrt(Math.max(0, 1 - sy * sy) + sy * sy * T.flat * T.flat);
        const grow = 1 + Math.min(0.3, Math.max(0, dist / zoom - 80) / 600);
        const half = q.w * T.card * flat * grow * q.c.big;
        const sp = gap * f;
        const L = Math.min(half * 1.7, Math.max(half * 1.15, sp * 1.6));
        // Each billow carries its share of the depth of the trail.
        const eff = Math.max(sp, gap * 0.3);
        const a = Math.min(4, (q.a * eff) / (0.5 * L)) * keep * fade;
        const lz = clamp01(0.12 + smooth(0.1, 0.85, t) * 0.8 + (1 - clamp01(q.tau / T.tau)) * 0.4);
        const pull = Math.min(1.2, q.w * 0.2) * smooth(0.03, 0.25, t) + 0.1;
        const hx = -tz, hz = tx;
        const spread = q.w * 0.3 * smooth(0.02, 0.5, t) * q.c.o;
        const lobes = rich * (1 - smooth(160, 240, dist / zoom));
        if (q.sh && sun && T.shade > 0 && lobes > 0.02) {
          const c = q.sh, sl = Math.hypot(sun.x, sun.z) || 1, reach = Math.min(7, ((q.h * 0.8 + q.w * 0.3) / Math.max(0.25, sun.y)) * sl);
          const g2 = (gap * (2 - thin)); const sa = Math.min(1.5, (q.a * g2) / (0.6 * q.w * 1.6)) * T.shade * fade * lobes;
          if (sa > 0.004 && drawn < MOST) {
            c.x = q.x - (sun.x / sl) * reach; c.z = q.z - (sun.z / sl) * reach; c.y = q.g + 0.3;
            c.ax = tx; c.ay = 0; c.az = tz; c.sx = tz; c.sy = 0; c.sz = -tx;
            c.W = q.w * 1.6; c.L = Math.max(c.W * 1.3, Math.min(c.W * 2.2, g2 * 1.8)); c.a = sa; c.loose = 1; c.age = t; c.t0 = 0;
            c.ground = q.g - 20; c.pull = 1.5; c.own = -1; c.ox = c.oy = 0; c.r = c.g = c.b = 0;
            c.key = (dist + q.w * 2 + 6) ** 2;
            out.push(c); drawn++;
          }
        }
        q.c.expo = 0;
        show(q.c, q, out, hx * spread, 0, hz * spread, half, L, a * (1 - 0.3 * lobes), lz, 0.85, pull);
        if (lobes > 0.02) {
          // A lesser billow rolls out to one side and over the top.
          const b = q.lobe, k = smooth(0.03, 0.3, t);
          const off = q.side * q.w * (0.35 + 0.3 * Math.abs(b.o)) * (0.5 + 0.5 * k);
          const bh = half * 0.68 * b.big;
          b.expo = 0.06;
          show(b, q, out, hx * off, q.w * 0.28 * b.up * k, hz * off, bh, Math.max(bh * 1.15, Math.min(bh * 1.5, sp * 1.6)), a * 0.9 * lobes * k, lz, 0.65, pull);
        }
        if (q.k0 && q.age < 1.1) {
          // Sand thrown up low off each track.
          const e = q.age / 1.1, ka = q.tau * T.kick * smooth(0, 0.08, q.age) * (1 - smooth(0.3, 1, e)) * fade;
          const kh = (1.1 + 1.8 * Math.sqrt(e)) * P.sc * grow;
          const kl = Math.max(kh * 1.2, Math.min(kh * 1.6, sp * 1.2));
          const kk = Math.min(2, (ka * eff) / (0.7 * kl));
          const out2 = q.gauge * (1 + 0.5 * e), ky = 0.45 + 0.9 * e - q.h;
          for (let s = 0; s < 2; s++) {
            const c = s ? q.k1 : q.k0, sg = s ? 1 : -1;
            c.expo = -0.04;
            show(c, q, out, hx * out2 * sg, ky, hz * out2 * sg, kh, kl, kk, 0.1 + e * 0.5, 0.6, 0.4);
            c.r *= 0.93; c.g *= 0.9; c.b *= 0.88;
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

    function update(dt, eye, out) {
      cam.x = eye.x; cam.y = eye.y; cam.z = eye.z;
      zoom = host.zoom ? host.zoom() : 1;
      aim.x = cam.x; aim.z = cam.z;
      if (host.aim) host.aim(aim);
      for (const [v, P] of trails) {
        P.fed += dt;
        if (P.fed > 0.25) {
          trails.delete(v); P.on = false; P.v = null;
          if (P.nodes.length) loose.push(P);
        }
      }
      if ((pick -= dt) <= 0) { pick = 0.2; choose(); }
      const want = crowd(live) * (0.75 + 0.25 * host.budget());
      share += (want - share) * Math.min(1, dt * 1.5);
      rich += ((1 - smooth(8, 18, live)) - rich) * Math.min(1, dt * 1.5);
      drawn = 0;
      for (const P of trails.values()) {
        if (P.on && P.moving && P.fed < 0.1) lay(P, dt); else P.laid = false;
        age(P, dt);
        if (P.nodes.length) draw(P, out);
      }
      for (let i = loose.length - 1; i >= 0; i--) {
        const P = loose[i];
        age(P, dt);
        if (!P.nodes.length) { loose.splice(i, 1); continue; }
        draw(P, out);
      }
    }

    return {
      feed, update, trails, loose,
      get count() { return drawn; },
      get live() { return live; },
      get share() { return share; },
      clear() { trails.clear(); loose.length = 0; order.length = 0; drawn = live = 0; share = rich = 1; pick = 0; },
    };
  }

  let C = null;
  const api = {
    VERT, PARS, FRAG, put, load, create, groundOf, crowd, T, GROUNDS, TRAILS, MOST, FAR,
    off: false,
    /** For comparison: `plain` draws the older puffs while both kinds of dust go on. */
    plain: false,
    get tex() { return tex; },
    reseed: (n) => { dice = n || 145; },

    enter(THREE, ctx) {
      if (C) api.leave();
      const fx = ctx.fx;
      if (!fx || !fx.airDust) return;
      const paved = new Set();
      const survey = () => {
        paved.clear();
        for (const b of (ctx.game && ctx.game.buildings) || []) if (b.type === 'concrete')
          for (let i = 0; i < (b.tileW || 1); i++) for (let j = 0; j < (b.tileH || 1); j++) paved.add((b.tileX + i) * 4096 + b.tileY + j);
      };
      survey();
      const out = [];
      const H = {
        old: false,
        update(dt, cam, into) {
          if (!C) return;
          H.old = api.plain;
          if ((C.again -= dt) <= 0) { C.again = 3; survey(); }
          out.length = 0;
          C.S.update(Math.max(0, dt || 0), cam, out);
          if (!api.plain) for (const c of out) into.push(c);
        },
        clear() { if (C) C.S.clear(); },
        on: () => !api.off && !!tex,
      };
      if (!fx.airDust(H)) return;
      load(THREE);
      const G = ctx.terrain;
      const S = create({
        wind: H.wind, budget: H.budget, sun: ctx.dir || null, dust: fx.dustColor || [0.75, 0.52, 0.32],
        groundAt: (x, z) => (G && G.heightAt ? G.heightAt(x, z) : 0),
        kindAt: (x, z) => groundOf(ctx.game, G, x, z, paved),
        zoom: () => { const e = ctx.camera && ctx.camera.projectionMatrix && ctx.camera.projectionMatrix.elements; return e ? Math.max(1, e[5] / BASE) : 1; },
        aim: (o) => {
          const e = ctx.camera && ctx.camera.matrixWorld && ctx.camera.matrixWorld.elements;
          if (!e) return;
          const up = Math.max(5, e[13] - (G && G.heightAt ? G.heightAt(e[12], e[14]) : 0));
          const l = Math.hypot(e[8], e[10]) || 1, r = Math.min(220, up / Math.max(0.3, e[9] + 0.2));
          o.x = e[12] - (e[8] / l) * r; o.z = e[14] - (e[10] / l) * r;
        },
        // Rain lays the dust.
        wet: () => { const w = D.Weather && D.Weather.forGame && ctx.game ? D.Weather.forGame(ctx.game) : null; return w && w.rain > 0 ? 1 - 0.5 * clamp01(w.rain) : 1; },
      });
      C = { fx, H, S, again: 3 };
    },
    feed(v, x, y, z, dx, dz, speed, speed01) { return C && !api.off ? C.S.feed(v, x, y, z, dx, dz, speed, speed01) : false; },
    leave() {
      if (!C) return;
      C.fx.airDust(null);
      C.S.clear();
      C = null;
    },
    stats() { return C ? { trails: C.S.live, known: C.S.trails.size, cards: C.S.count, share: +C.S.share.toFixed(2), on: !!C.fx.airDust() } : {}; },
    debug: () => C && C.S,
  };
  D.AirDust = api;
})(typeof window !== 'undefined' ? window : globalThis);
