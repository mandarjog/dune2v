/* global Dune2 */
/**
 * Smoke from working stacks in the tank view. Refineries breathe a pale vapour that
 * swells while a harvester unloads, heavy factories bank a thin grey smoke and pour
 * darker coal smoke while they build, and a barracks stovepipe trails a wisp.
 *
 * Each stack lays one connected plume of parcels. They leave the mouth fast, lose
 * their buoyancy as they cool, bend over into the wind and spread and thin with the
 * distance they have come. The parcels are drawn as soft, torn billows of simulated
 * smoke (assets/fp/smoke_wisps.jpg) by a branch of their own in the smoke shader of
 * js/fp/effects.js, so other smoke is untouched and the command view, the flyover
 * and the tactical inset never show them. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9157;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const BASE = 0.8; // top of a building's slab in js/fp/models.js
  const MOST = 420; // parcels of all stacks together
  const STACKS = 7; // stacks smoking at once, nearest first

  const T = { far: 340, near: 250, blow: 1.0, gain: 1.0, every: 0.22, warm: 0.25, ease: 0.22, hold: 6 };

  // Per kind of stack, at rest [0] and at work [1]: seconds aloft, half width at the mouth
  // and at the end, optical depth, exit speed (m/s), seconds of buoyancy, albedo at each end.
  // `dim` and `thin` scale brightness and depth under an overcast sky.
  const KINDS = {
    vapour: { life: [6.5, 8], w0: 0.65, w1: [2.8, 4.0], tau: [2.8, 5.0], up: [3.6, 4.6], lift: 2.6, c0: [0.7, 0.72], c1: [0.76, 0.76], tint: [1.0, 0.99, 0.98], tear: 0.0, fade: 0.35, dim: 0.78, thin: 0.9, every: 1, hold: 1 },
    coal: { life: [7, 9.5], w0: 0.65, w1: [2.4, 4.0], tau: [1.9, 4.5], up: [3.2, 4.2], lift: 3.0, c0: [0.27, 0.19], c1: [0.41, 0.35], tint: [1.0, 0.97, 0.94], tear: 0.05, fade: 0.45, dim: 0.9, thin: 1.15, every: 1 },
    wood: { life: [5, 6], w0: 0.25, w1: [1.5, 1.9], tau: [2.8, 3.8], up: [2.0, 2.4], lift: 2.2, c0: [0.46, 0.44], c1: [0.54, 0.54], tint: [0.96, 0.98, 1.03], tear: 0.15, fade: 0.4, dim: 0.85, thin: 1, every: 1, far: 0.45 },
  };

  /** The mouths of a building's stacks, in its own frame, matching js/fp/models.js and js/fp/dress.js. */
  function mouths(type, tileW, tileH, id) {
    const hw = tileW * 5, hd = tileH * 5;
    if (type === 'refinery') return [{ kind: 'vapour', at: [-hw * 0.6, BASE + 11.9, -hd * 0.5], s: 1, k: 1 }];
    if (type === 'heavyFactory') return [
      { kind: 'coal', at: [hw * 0.7, BASE + 9.9, -hd * 0.6], s: 1, k: 1 },
      { kind: 'coal', at: [hw * 0.45, BASE + 7.9, -hd * 0.6], s: 0.7, k: 0.6 },
    ];
    if (type === 'barracks') {
      const n = (id || 0) % 6;
      return [{ kind: 'wood', at: [((n % 3) - 1) * 4, BASE + 4.5, (n < 3 ? -hd : hd) * 0.4 + 1.2], s: 1, k: 1 }];
    }
    return [];
  }

  /** How hard a building works: -1 when its fires are out, 0 banked, 1 at full draught. */
  function load(game, b, unloading) {
    if (b.buildProgress < 1 || b.hp <= 0) return -1;
    if (b.hpMax && b.hp / b.hpMax < 0.5) return -1; // its own fires smoke instead
    const p = game.power && game.power[b.owner];
    if (p && p.ratio < 0.5) return 0; // short of power, the fires are banked
    if (b.type === 'refinery') return unloading && unloading.has(b.id) ? 1 : 0.1;
    return b.buildQueue && b.buildQueue.length ? 1 : 0;
  }

  function look(kind, work, s, k, out) {
    const K = KINDS[kind], o = out || {};
    o.life = mix(K.life[0], K.life[1], work) * (0.6 + 0.4 * s);
    o.w0 = K.w0 * s;
    o.w1 = mix(K.w1[0], K.w1[1], work) * s;
    o.tau = mix(K.tau[0], K.tau[1], work) * k * T.gain;
    o.up = mix(K.up[0], K.up[1], work) * (0.5 + 0.5 * s);
    o.lift = K.lift;
    o.c0 = mix(K.c0[0], K.c0[1], work);
    o.c1 = mix(K.c1[0], K.c1[1], work);
    return o;
  }

  // ---------- drawing, spliced into the smoke shaders ahead of every other kind ----------
  // One soft billow of chimney smoke, iD.x = -8. iPos middle; iA axis xyz, half length; iB side xyz, half width;
  // iC frame of the wisps, turn, mirror, tear; iCol colour, optical depth; iD.yzw age, exposure, pull;
  // iE offset of a broad swell xy, height above the plume's middle, height of the mouth.
  const VERT = `
      if (iD.x < -7.5) {
        vec3 toCam = cameraPosition - iPos;
        float dist = max(length(toCam), 0.1);
        vec3 vd = toCam / dist;
        vec3 off = iA.xyz * position.y * 2.0 * iA.w + iB.xyz * position.x * 2.0 * iB.w;
        vec4 mv = viewMatrix * vec4(iPos + off, 1.0);
        float d = max(0.1, -mv.z);
        mv.xyz *= max(0.3, 1.0 - iD.w / d);
        vQ = position.xy * 2.0;
        float c = cos(iC.y), s = sin(iC.y);
        vR = vec2(c * position.x + s * position.y, -s * position.x + c * position.y) * vec2(iC.z, 1.0);
        vSun = vec3(dot(sunDir, iB.xyz), dot(sunDir, iA.xyz), dot(sunDir, vd));
        vT = vec4(iB.y, iA.y, iE.xy);
        vE = iE; vS = vec2(0.0); vUv = vec2(0.0); vUp = 0.0;
        vD = iD; vC = iC; vCol = iCol;
        vH = (iPos.y + off.y - iE.w) / max(0.3, iB.w * 0.35);
        vCol.a *= smoothstep(1.0 + iB.w * 0.3, 4.0 + iB.w * 1.2, dist);
        vAhead = pow(max(dot(-vd, sunDir), 0.0), 5.0);
        vK = vec4(0.0, 0.0, 0.0, 1.0 - exp(-fogDen * fogDen * d * d));
        gl_Position = projectionMatrix * mv;
        return;
      }`;

  const FRAG = `
      if (vD.x < -7.5) {
        float r2 = dot(vQ, vQ);
        vec2 q = vR * 0.86;
        vec2 gx = dFdx(q) / 8.0, gy = dFdy(q) / 8.0;
        if (r2 > 1.0) discard;
        float tear = vC.w, f = vC.x;
        // The broad swell shared along the plume bends this billow and thins it.
        vec3 m = wispAt(vT.zw + q * 0.3, 20.0, gx * 0.3 + vec2(0.0012, 0.0), gy * 0.3 + vec2(0.0, 0.0012));
        float swell = clamp((m.b - 0.3) * 2.2 + (m.g - 0.5) * 1.2, -1.0, 1.0);
        vec2 wq = q + vec2(m.g - 0.5, m.b - 0.3) * (0.05 + 0.07 * tear);
        vec2 bx = gx + vec2(0.0003, 0.0), by = gy + vec2(0.0, 0.0003);
        vec3 w = mix(wispAt(wq, f, bx, by), wispAt(wq, f + 1.0, bx, by), fract(f));
        float body = w.r * (1.0 + swell * (0.35 + 0.4 * tear));
        // Thin smoke is eaten from the fringe inward and leaves strands.
        float cut = 0.03 + tear * 0.36 + (0.3 - w.b) * (0.2 + tear * 0.5);
        float den = clamp((body - cut) / 0.8, 0.0, 1.0);
        den = den * (0.7 + 0.5 * den);
        den = max(den, w.b * (0.3 + 0.7 * tear) * (1.0 + swell * 0.5));
        float rim = 1.0 - smoothstep(0.5, 1.0, r2);
        float a = (1.0 - exp(-max(den, 0.0) * rim * vCol.a)) * smoothstep(-0.6, 0.6, vH);
        if (a < 0.003) discard;
        float rel = (w.g - 0.5) * 1.0 + swell * 0.15;
        float across = dot(vQ, vSun.xy);
        float lit = clamp(0.55 + across * 0.3 + vD.z * 0.3 + vSun.z * 0.12 + rel * 0.7, 0.15, 1.3);
        float upness = dot(vQ, vT.xy);
        vec3 sky = ambCol * max(0.5, 0.86 + upness * 0.16 + vE.z * 0.15 + rel * 0.4);
        vec3 light = sky + sunCol * lit * 1.1 + sunCol * vAhead * (1.0 - min(den, 1.0) * 0.5) * 0.4;
        gl_FragColor = vec4(mix(vCol.rgb * light, fogCol, vK.w), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }`;

  function put(p, m, A) {
    if (p.chimney) { D.FPChimney.put(p, m, A); return; }
    const j = m * 4;
    A.iPos[m * 3] = p.x; A.iPos[m * 3 + 1] = p.y; A.iPos[m * 3 + 2] = p.z;
    A.iA[j] = p.ax; A.iA[j + 1] = p.ay; A.iA[j + 2] = p.az; A.iA[j + 3] = p.L;
    A.iB[j] = p.sx; A.iB[j + 1] = p.sy; A.iB[j + 2] = p.sz; A.iB[j + 3] = p.W;
    A.iC[j] = p.cell; A.iC[j + 1] = p.turn; A.iC[j + 2] = p.flip; A.iC[j + 3] = p.tear;
    A.iCol[j] = p.r; A.iCol[j + 1] = p.g; A.iCol[j + 2] = p.b; A.iCol[j + 3] = p.a;
    A.iD[j] = -8; A.iD[j + 1] = p.age; A.iD[j + 2] = p.glow; A.iD[j + 3] = p.pull;
    A.iE[j] = p.ox; A.iE[j + 1] = p.oy; A.iE[j + 2] = p.oz; A.iE[j + 3] = p.floor;
  }

  function card() {
    return { fuel: true, stack: true, stackOwn: true, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
      cell: 0, turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, pull: 0, flip: 1 };
  }

  let last = null;

  /** host: { wind, budget, out } where `out` is the list of cards drawn among the smoke. */
  function create(host) {
    const W = host.wind;
    const stacks = new Map();
    const unloading = new Set();
    const found = [];
    let count = 0, scan = 0, fresh = 1, fed = 0, live = 0, blowX = 0, blowZ = 0, blowS = 0, lastCam = null, drawing = false, again = false;

    function stack(key, b, v, M) {
      const o = v.obj.position;
      const S = { key, b, v, M, K: KINDS[M.kind], x: o.x + M.at[0], y: o.y + M.at[1], z: o.z + M.at[2], nodes: [], acc: rand(), ph: rand() * 100,
        t: 0, work: 0, want: 0, on: false, seen: 0, show: 0, far: 0, id: 0, L: {}, warm: false, hold: 0, reach: T.far * (KINDS[M.kind].far || 1) };
      stacks.set(key, S);
      return S;
    }

    /** Choose the stacks that smoke and read how hard each works. */
    function choose(game, views, cam) {
      unloading.clear();
      const units = game.units || [];
      for (let i = 0; i < units.length; i++) { const h = units[i].harvest; if (h && h.state === 'unload') unloading.add(h.refineryId); }
      found.length = 0;
      for (const b of game.buildings) {
        if (b.type !== 'refinery' && b.type !== 'heavyFactory' && b.type !== 'barracks') continue;
        const v = views.get(b.id);
        if (!v || !v.obj.visible || v.site) continue;
        const o = v.obj.position, d = Math.hypot(o.x - cam.x, o.z - cam.z);
        if (d > T.far + 20) continue;
        const work = load(game, b, unloading);
        if (work < 0) continue;
        const ms = v.stacks || (v.stacks = mouths(b.type, b.tileW, b.tileH, b.id));
        for (let i = 0; i < ms.length; i++) {
          const key = b.id * 4 + i, reach = T.far * (KINDS[ms[i].kind].far || 1);
          if (d > reach) continue;
          const had = stacks.get(key);
          // Stacks already smoking hold on a little, so two at the limit do not trade places.
          found.push({ key, b, v, M: ms[i], work, rank: d / reach - (had && had.on ? 0.15 : 0) });
        }
      }
      if (found.length > STACKS) { found.sort((p, q) => p.rank - q.rank); found.length = STACKS; }
      for (const S of stacks.values()) S.on = false;
      for (const f of found) {
        let S = stacks.get(f.key);
        if (S && S.v !== f.v) { stacks.delete(f.key); S = null; }
        if (!S) { S = stack(f.key, f.b, f.v, f.M); S.work = f.work; S.warm = fresh > 0 || (f.rank * S.reach > S.reach * 0.7); }
        S.b = f.b; S.on = true; S.want = f.work;
        // A harvester empties in two seconds; the refinery vents for a while after.
        if (S.K.hold) { if (f.work >= 1) S.hold = T.hold; else if (S.hold > 0 && f.work > 0) S.want = 1; }
      }
      live = found.length;
    }

    /** Once a frame from the tank view. */
    function sync(game, views, dt, cam) {
      fed = 0;
      if ((scan -= dt) <= 0) { scan = 0.4; choose(game, views, cam); }
      fresh -= dt;
      for (const S of stacks.values()) if (S.on && (views.get(S.b.id) !== S.v || !S.v.obj.visible)) { S.on = false; scan = 0; }
      return true;
    }

    function emit(S) {
      const L = S.L, t = S.t * 0.45;
      const g = surge(S.t * 0.7, S.ph), g2 = surge(S.t * 1.1, S.ph + 7);
      const c = card();
      c.f0 = Math.floor(rand() * 64); c.flip = rand() < 0.5 ? -1 : 1;
      const a = rand() * TAU, o = rr(0.3, 1);
      const n = { x: S.x, y: S.y, z: S.z, age: 0, run: 0, life: L.life * rr(0.94, 1.06), w0: L.w0, w1: L.w1 * (0.82 + 0.36 * g2) * rr(0.93, 1.07),
        tau: L.tau * (0.7 + 0.6 * g), up: L.up * (0.88 + 0.24 * g2), lift: L.lift, c0: L.c0, c1: L.c1, ph: S.t,
        mx: wander(t, S.ph), mz: wander(t, S.ph + 40), my: wander(t * 1.3, S.ph + 80),
        w: L.w0, a: 0, c, ox: Math.cos(a) * o, oy: rnd(0.7), oz: Math.sin(a) * o, turn: rnd(1.2), spin: rnd(0.12), id: S.id++ };
      S.nodes.push(n);
      count++;
      return n;
    }

    function drift(S, q, dt, wx, wz, ws) {
      q.age += dt;
      const t = q.age / q.life;
      // Buoyancy dies away as the plume takes in air; the wind takes hold of it.
      const up = q.up * Math.exp(-q.age / q.lift) * (1 / (1 + Math.max(0, ws - 3) * 0.02)) + 0.25 * S.M.s * (1 - t);
      const take = 0.15 + 0.85 * (1 - Math.exp(-q.age / 1.3));
      const sway = (0.25 + 0.5 * t) * (0.4 + q.w * 0.22);
      const roll = q.ph * 0.8 + q.age * 0.35 + S.ph;
      const vx = wx * take + (q.mx + 0.5 * Math.sin(roll)) * sway;
      const vy = up + (q.my * 0.6 + 0.4 * Math.sin(roll * 1.3 + 1)) * sway * 0.7;
      const vz = wz * take + (q.mz + 0.5 * Math.cos(roll * 0.9 + 2)) * sway;
      q.x += vx * dt; q.y += vy * dt; q.z += vz * dt;
      q.run += Math.hypot(vx, vy, vz) * dt;
      q.w = q.w0 + (q.w1 - q.w0) * Math.pow(Math.min(1, t), 0.62);
      q.a = q.tau * (1 - 0.5 * t) * (1 - smooth(S.K.fade, 1, t)) * smooth(0, 0.2, q.age + 0.12);
    }

    function step(S, dt, wx, wz, ws, rate) {
      S.t += dt;
      if (S.hold > 0) S.hold -= dt;
      S.work += Math.max(-dt * T.ease, Math.min(dt * T.ease * (S.K.hold ? 3 : 1.5), S.want - S.work));
      const L = look(S.M.kind, S.work, S.M.s, S.M.k, S.L);
      // A gale lays the plume flat and tears it up sooner.
      const gale = smooth(4, 14, ws);
      L.life *= 1 - 0.5 * gale; L.tau *= 1 - 0.25 * gale; L.w1 *= 1 + 0.15 * gale;
      if (S.on && count < MOST) {
        S.acc += (dt * rate * (1 + 0.9 * gale)) / (T.every * S.K.every);
        let n = Math.min(3, Math.floor(S.acc));
        S.acc = Math.min(1, S.acc - n);
        while (n-- > 0) drift(S, emit(S), (n * T.every) / rate, wx, wz, ws);
      }
      const N = S.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) {
        const q = N[i];
        if (q.age + dt >= q.life) { count--; continue; }
        drift(S, q, dt, wx, wz, ws);
        N[m++] = q;
      }
      N.length = m;
    }

    function draw(S, cam, out) {
      const N = S.nodes, m = N.length, K = S.K, tint = K.tint;
      const fade = S.show * (1 - smooth(S.reach * (T.near / T.far), S.reach, S.far));
      if (fade <= 0.003) return;
      // Under cloud, pale vapour is held down toward the lit cloud tops.
      const sun = host.sun, grey = sun ? 1 - smooth(0.32, 0.62, sun.x) : 0;
      const dim = mix(1, K.dim, grey), deep = mix(1, K.thin, grey);
      if (D.FPChimney && drawn(S, cam, out, fade, grey)) return; // js/fp/chimney.js
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.age / q.life;
        // As billows swell, every other one melts into its neighbours.
        const thin = smooth(0.3, 0.5, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        const o = N[Math.max(0, i - 2)], y = i < m - 1 ? N[Math.min(m - 1, i + 2)] : null;
        const yx = y ? y.x : S.on ? S.x : q.x, yy = y ? y.y : S.on ? S.y : q.y, yz = y ? y.z : S.on ? S.z : q.z;
        let tx = o.x - yx, ty = o.y - yy, tz = o.z - yz;
        const len = Math.hypot(tx, ty, tz), segs = Math.min(2, i) + (y ? Math.min(2, m - 1 - i) : S.on ? 1 : 0);
        if (len < 1e-4) { tx = 0; ty = 1; tz = 0; } else { tx /= len; ty /= len; tz /= len; }
        const gap = (segs ? len / segs : q.w * 0.5) * (2 / (2 - thin));
        let vx = cam.x - q.x, vy = cam.y - q.y, vz = cam.z - q.z;
        const dist = Math.hypot(vx, vy, vz) || 1;
        vx /= dist; vy /= dist; vz /= dist;
        let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
        const f = Math.hypot(sx, sy, sz);
        // Seen end on, the card turns upright instead of spinning.
        const end = 1 - smooth(0.1, 0.4, f);
        if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
        if (end > 0) {
          let rx = vz, rz = -vx; const rl = Math.hypot(rx, rz);
          if (rl > 1e-3) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
          if (rx * sx + rz * sz < 0) { rx = -rx; rz = -rz; }
          sx = mix(sx, rx, end); sy = mix(sy, 0, end); sz = mix(sz, rz, end);
          const dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
          const sl = Math.hypot(sx, sy, sz);
          if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = 0; sz = rz; }
        }
        let ax = vy * sz - vz * sy, ay = vz * sx - vx * sz, az = vx * sy - vy * sx;
        const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
        const c = q.c;
        const half = q.w * 1.75, sp = gap * f;
        // Drawn out along the flow, so neighbours melt into one body.
        const L = Math.min(half * 2.0, Math.max(half * 1.3, sp * 2.2));
        const spread = q.w * 0.4 * smooth(0.05, 0.6, t);
        const lead = L * 0.25 * (1 - smooth(0, 0.25, t));
        c.x = q.x + q.ox * spread + tx * lead; c.y = q.y + q.oy * spread + ty * lead; c.z = q.z + q.oz * spread + tz * lead;
        c.floor = S.y - 0.1 - 12 * smooth(0.15, 0.5, t);
        c.ax = ax; c.ay = ay; c.az = az; c.L = L; c.sx = sx; c.sy = sy; c.sz = sz; c.W = half;
        c.turn = q.turn + q.spin * q.age;
        c.cell = (q.c.f0 + q.age * 3) % 64;
        // Neighbours share one slow swell that travels with the smoke.
        const sw = q.ph * 0.55 + S.ph + q.age * 0.08;
        c.ox = 0.13 * Math.sin(sw); c.oy = 0.13 * Math.cos(sw * 0.73);
        c.oz = q.oy * 0.6;
        c.glow = q.oy * 0.6;
        const col = mix(q.c0, q.c1, Math.pow(t, 0.8)) * dim;
        c.r = col * tint[0]; c.g = col * tint[1]; c.b = col * tint[2];
        const eff = Math.max(sp, gap * 0.35);
        c.a = Math.min(4, (q.a * eff) / (0.6 * L)) * keep * fade * deep;
        c.age = t;
        c.tear = clamp01(K.tear + (1 - clamp01(q.tau / 5)) * 0.15 + smooth(0.2, 0.85, t) * 0.9);
        c.pull = Math.min(1.4, q.w * 0.9) * (1 - t) + 0.15;
        c.key = dist * dist;
        if (c.a > 0.003) out.push(c);
      }
    }

    function update(dt, cam) {
      if (!stacks.size) return;
      fed += dt;
      const ws = Math.hypot(W.x, W.z), cap = Math.min(1, 9 / Math.max(ws, 1e-3)) * T.blow;
      const wx = W.x * cap, wz = W.z * cap;
      blowX = wx; blowZ = wz; blowS = ws; lastCam = cam;
      const ch0 = D.FPChimney && D.FPChimney.stats ? D.FPChimney.stats.cards : 0;
      drawing = true; again = false;
      const rate = Math.max(0.6, Math.min(1, 5 / Math.max(1, live))) * (0.7 + 0.3 * host.budget());
      for (const [key, S] of stacks) {
        if (fed > 1) S.on = false;
        S.far = Math.hypot(S.x - cam.x, S.z - cam.z);
        if (S.warm) {
          S.warm = false;
          for (let i = 0; i < 48; i++) step(S, T.warm, wx, wz, ws, rate);
          S.show = 1;
        }
        if (dt > 0) {
          S.show = Math.min(1, S.show + dt);
          step(S, dt, wx, wz, ws, rate);
        }
        if (!S.on && !S.nodes.length) { stacks.delete(key); continue; }
        if (!api.hide) draw(S, cam, host.out);
      }
      drawing = false;
      if (again) { again = false; redraw(false); } // a failure part way through: every stack goes back to the old plumes
      if (D.FPChimney && D.FPChimney.stats && D.FPChimney.stats.cards > ch0) {
        try { if (D.FPChimney.on()) D.FPChimney.frame(D.FPChimney.stats.cards - ch0); } catch (e) { try { D.FPChimney.drop(e); } catch (e2) { /* the old plumes stay */ } }
      }
    }

    function drawn(S, cam, out, fade, grey) {
      const at = out.length;
      try { return D.FPChimney.plume(S, cam, out, blowX, blowZ, blowS, fade, grey, host.shown); } catch (e) {
        out.length = at;
        try { D.FPChimney.drop(e); } catch (e2) { /* the old plumes stay */ }
        return false;
      }
    }

    function redraw(send = true) {
      if (!lastCam || !stacks.size) return;
      if (drawing) { again = true; return; }
      const out = host.out;
      let n = 0;
      for (let i = 0; i < out.length; i++) if ((!out[i].chimney || out[i].aloft) && !out[i].stackOwn) out[n++] = out[i];
      out.length = n;
      if (!api.hide && !api.off) for (const S of stacks.values()) draw(S, lastCam, out);
      if (send && host.redraw) host.redraw();
    }
    if (D.FPChimney) try { D.FPChimney.attach(() => redraw()); } catch (e) { try { D.FPChimney.drop(e); } catch (e2) { /* the old plumes stay */ } }

    const sys = {
      sync, update, stacks,
      get busy() { return stacks.size > 0; },
      get count() { return count; },
      get live() { return live; },
      clear() { stacks.clear(); count = live = 0; scan = 0; fresh = 1; },
    };
    last = sys;
    return sys;
  }

  const api = (D.FPStacks = { VERT, FRAG, put, create, mouths, load, look, T, KINDS, MOST, STACKS, off: false, hide: false,
    stats: () => (last ? { stacks: last.stacks.size, live: last.live, parcels: last.count } : null),
    sys: () => last, reseed: (n) => { dice = n || 9157; } });
})(typeof window !== 'undefined' ? window : globalThis);
