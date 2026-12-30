/* global Dune2 */
/**
 * Battle damage on tanks still fighting in the ground view. Shell strikes, scorch and
 * soot are drawn inside the armor shader of js/fp/armor.js, so no geometry is touched
 * and no shader is compiled on the first hit. A damaged tank gets its own copies of the
 * armor material, which carry where its strikes are. Smoke grows with the damage.
 * Purely visual.
 */
(function (global) {
  const D = (global.Dune2 = global.Dune2 || {});

  const SLOTS = 12; // strikes one tank can carry
  const HULL = 8; // of those, strikes from lost health
  const KEEP = 4; // painted numbers kept clear
  const SMOKE_FROM = 0.25;
  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]]; // outward x, z: right, left, front, rear

  const PARS = `
          uniform vec4 wdA[${SLOTS}]; uniform vec4 wdB[${SLOTS}]; uniform vec4 wdK[${KEEP}]; uniform vec4 wdS; uniform mat3 wdV;
          vec3 wdGlow = vec3(0.0); vec3 wdTilt = vec3(0.0);
          float wdN(vec2 p, float s) { return kn(vec3(p, s)); }`;

  // wdS: x strikes in use, y how badly hurt, z how hot inside.
  // wdA: center and radius. wdB: outward normal, w = 0..1 depth of the strike, 2..3 on the running gear.
  const BODY = `
          if (wdS.x > 0.5 && kind != 6.0) {
            float wdPx = length(fwidth(vP));
            float wdKeep = 1.0;
            for (int i = 0; i < ${KEEP}; i++) {
              vec4 K = wdK[i];
              if (K.w <= 0.0) break;
              vec3 q = vP - K.xyz;
              wdKeep = min(wdKeep, mix(0.25, 1.0, smoothstep(K.w * 0.8, K.w * 2.8, length(q * vec3(1.0, 1.7, 1.0)) + mid * 1.2 + det2.r)));
            }
            float isMark = kind == 7.0 ? 1.0 : 0.0;
            float plateK = kind < 1.5 ? 1.0 : 0.0;
            float soot = 0.0, scald = 0.0, steel = 0.0, hole = 0.0, glow = 0.0, bare = 0.0;
            vec3 tilt = vec3(0.0);
            float rag = det.r * 0.5 + det2.r * 0.5 + mid * 1.2;
            for (int i = 0; i < ${SLOTS}; i++) {
              if (float(i) >= wdS.x) break;
              vec4 A = wdA[i];
              vec3 q = (vP - A.xyz) / A.w;
              if (dot(q, q) > 7.0) continue;
              vec4 B = wdB[i];
              float gear = step(1.5, B.w), deep = B.w - gear * 2.0;
              float off = dot(q, B.xyz);
              float reach = (1.0 - smoothstep(0.4 + gear * 0.4, 1.0 + gear * 0.4, abs(off))) * mix(smoothstep(-0.5, 0.1, dot(N0, B.xyz)), 1.0, gear * 0.7);
              if (reach <= 0.0) continue;
              vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), B.xyz));
              vec3 U = cross(B.xyz, T);
              vec2 p = vec2(dot(q, T), dot(q, U));
              float r = length(p);
              float seed = fract(dot(A.xyz, vec3(3.17, 7.31, 5.13))) * 40.0;
              float aa = clamp(wdPx / A.w, 0.008, 0.25);
              vec2 dir = p / max(r, 1e-3);
              float lobe = wdN(dir * 1.3, seed) - 0.5;
              float rays = wdN(dir * 4.0 + r * 1.5, seed + 3.0) - 0.5;
              rays *= 1.0 - smoothstep(0.08, 0.25, aa);
              float mottle = wdN(p * 3.5, seed + 11.0) - 0.5;
              // Soot thrown out by the burst, drawn upward where fire has breathed through.
              float lift = deep * (0.9 + gear * 0.6);
              vec2 ps = vec2(p.x * (1.0 - 0.2 * clamp(p.y, 0.0, 1.5)) * (1.0 - gear * 0.25), p.y > 0.0 ? p.y / (1.0 + lift) : p.y * 1.1);
              float rs = length(ps) + lobe * 0.45 + rays * 0.3 + mottle * 0.35 + rag * 0.4;
              float s = (1.0 - smoothstep(0.3, 1.1 + deep * 0.3, rs)) * reach;
              soot = max(soot, s * (0.85 + 0.15 * deep) * mix(1.0, 0.75, gear));
              // Paint scorched brown at the fringe.
              scald = max(scald, (1.0 - smoothstep(0.8, 1.5 + deep * 0.2, rs)) * reach);
              if (gear > 0.5) {
                // Torn bright ends of broken links and gouged running gear.
                float torn = smoothstep(0.05, 0.3, mottle + rays * 0.4) * (1.0 - smoothstep(0.3, 0.9, r)) * reach;
                steel = max(steel, torn * 0.45);
                continue;
              }
              float cr = mix(0.1, 0.17, deep);
              float rc = r + lobe * 0.16 * (0.5 + deep) + mottle * 0.1 + rag * 0.04;
              float face = reach * smoothstep(0.2, 0.6, dot(N0, B.xyz));
              float core = (1.0 - smoothstep(cr - aa, cr + aa, rc)) * face;
              // A broken rim of bared steel, and a halo of scoured, flaked paint.
              float brk = smoothstep(-0.05, 0.3, mottle + lobe * 0.6 + rag * 0.4);
              float lip = (1.0 - smoothstep(cr + 0.03, cr + 0.09 + aa, rc)) * face * (1.0 - core) * brk;
              float scour = (1.0 - smoothstep(cr + 0.02, cr + 0.34, rc + mottle * 0.25 + rays * 0.3 + lobe * 0.15)) * face * (1.0 - core);
              // Short splits running out from the deeper holes.
              float split = (1.0 - smoothstep(0.0, 0.035 + aa * 0.5, abs(wdN(dir * 2.2 + r * 2.0, seed + 5.0) - 0.5))) * (1.0 - smoothstep(cr, cr + 0.25 * deep + 0.05, r + lobe * 0.2)) * face * smoothstep(0.3, 0.6, deep) * (1.0 - smoothstep(0.04, 0.12, aa));
              hole = max(hole, split * 0.8);
              hole = max(hole, core);
              steel = max(steel, lip);
              bare = max(bare, scour * (0.15 + 0.6 * brk));
              // The plate is dished in around the strike.
              vec3 out3 = T * dir.x + U * dir.y;
              float dish = (1.0 - smoothstep(cr, cr + 0.4, r)) * (1.0 - core) * face;
              tilt -= out3 * dish * 0.8;
              float hot = wdS.z * smoothstep(0.6, 0.9, deep);
              glow = max(glow, core * hot * smoothstep(cr * 0.95, 0.0, rc + p.y * 0.08 + mottle * 0.1));
            }
            // A general film of soot high on a badly hurt hull, in patches.
            float film = smoothstep(0.35, 0.95, wdS.y) * smoothstep(-0.02, 0.1, broad + mid * 0.6 + (height - 1.5) * 0.03) * 0.4;
            float k = wdKeep * mix(1.0, 0.35, isMark);
            float metal = k * (1.0 - isMark) * (kind < 3.5 ? 1.0 : 0.3);
            col = mix(col, col * vec3(0.6, 0.42, 0.3), scald * 0.75 * k);
            float sk = clamp(max(soot, film), 0.0, 1.0) * k;
            vec3 char_ = vec3(0.014, 0.0125, 0.012) * (1.0 + det.r * 1.5) + col * 0.05;
            col = mix(col, char_, sk * 0.94);
            kR = mix(kR, 0.95, sk); kM *= 1.0 - sk; kGl *= 1.0 - sk * 0.85;
            float ba = bare * metal * plateK;
            col = mix(col, mix(vec3(0.11, 0.1, 0.095), vec3(0.12, 0.065, 0.04), clamp(0.5 + mid * 4.0, 0.0, 1.0)) * (1.0 + det.r), ba * 0.75);
            kR = mix(kR, 0.6, ba); kM = mix(kM, 0.3, ba); kGl = mix(kGl, 0.8, ba);
            float st = steel * metal;
            col = mix(col, vec3(0.15, 0.14, 0.13) * (1.0 + det.r), st * 0.7);
            kR = mix(kR, 0.5, st); kM = mix(kM, 0.4, st); kGl = mix(kGl, 1.0, st);
            float ho = hole * smoothstep(0.5, 1.0, k) * (1.0 - isMark);
            col = mix(col, vec3(0.004, 0.0035, 0.0035), ho);
            kR = mix(kR, 1.0, ho); kM *= 1.0 - ho; kGl *= 1.0 - ho; kO *= 1.0 - ho * 0.9; kN *= 1.0 - ho;
            wdTilt = tilt * k;
            wdGlow = vec3(0.9, 0.2, 0.03) * glow * glow * 0.6 * k * (1.0 - isMark);
          }`;
  const NORMAL = `
           if (wdS.x > 0.5) normal = normalize(normal + wdV * wdTilt);`;
  // wdG: side, z, half length and top of the stretch of track blown away.
  const VPARS = '\nuniform vec4 wdG;';
  const VBODY = `
           if (wdG.z > 0.0 && run.w > 0.5 && run.w < 1.5 && position.x * wdG.x > 0.0 && runTo.y < wdG.w && abs(runTo.x - wdG.y) < wdG.z) transformed = vec3(position.x, runTo.y, runTo.x);`;
  const GLOW = '\ntotalEmissiveRadiance += wdGlow;';

  let NONE = null;
  const blank = () => ({ A: new Float32Array(SLOTS * 4), B: new Float32Array(SLOTS * 4), K: new Float32Array(KEEP * 4), S: [0, 0, 0, 0], G: [0, 0, 0, 0], V: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
  /** Uniforms for an armor material; without `W` they draw no damage. */
  function uniforms(U, W) {
    const w = W || NONE || (NONE = blank());
    U.wdA = { value: w.A }; U.wdB = { value: w.B }; U.wdK = { value: w.K }; U.wdS = { value: w.S }; U.wdV = { value: w.V }; U.wdG = { value: w.G };
    return U;
  }

  function rng(seed) {
    let s = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // ---------- where a model can be struck ----------
  const surveys = new Map();
  const CELL = 0.2;

  /** The armored parts of a model: the hull, then the body of each mount. */
  function hostsOf(obj) {
    const out = [{ t: null, lod: obj.children[0], at: [0, 0, 0] }];
    for (const m of D.FPWW1.mounts(obj)) {
      const lod = m.t.children.find((c) => c.isLOD);
      if (lod) out.push({ t: m.t, lod, at: m.t.position.toArray(), free: !m.arc });
    }
    return out;
  }

  function survey(obj, marks) {
    const U = obj.userData, key = U.key;
    if (surveys.has(key)) return surveys.get(key);
    const hosts = hostsOf(obj);
    const keep = [];
    const turret = hosts.findIndex((h) => h.t && h.t.name === 'turret');
    for (const s of marks || []) {
      const e = s.m.elements, h = s.host ? turret : 0;
      if (h < 0) continue;
      const o = hosts[h].at;
      keep.push({ h, p: [e[12], e[13], e[14]], w: [e[12] + o[0], e[13] + o[1], e[14] + o[2]], r: Math.max(0.3, Math.max(s.w, s.h) * 0.55) });
    }
    const ext = Math.max(U.len || 6, (U.half || 2) * 2) * 0.5 + 1.5, top = (U.height || 3) + 1;
    const nu = Math.ceil((ext * 2) / CELL), nv = Math.ceil(top / CELL);
    const G = SIDES.map(() => ({ d: new Float32Array(nu * nv).fill(-1e9), k: new Int8Array(nu * nv).fill(-1), h: new Int8Array(nu * nv) }));
    const track = { z0: 1e9, z1: -1e9, top: 0 };
    hosts.forEach((H, hi) => {
      const g = H.lod.levels[H.lod.levels.length - 1].object.geometry, A = g.attributes;
      if (!A.surf || g.index) return;
      const P = A.position.array, S = A.surf.array, o = H.at;
      for (let i = 0, n = P.length / 3; i < n; i += 3) {
        const kind = Math.round(S[i * 4]);
        const a = [P[i * 3] + o[0], P[i * 3 + 1] + o[1], P[i * 3 + 2] + o[2]];
        const b = [P[i * 3 + 3] + o[0], P[i * 3 + 4] + o[1], P[i * 3 + 5] + o[2]];
        const c = [P[i * 3 + 6] + o[0], P[i * 3 + 7] + o[1], P[i * 3 + 8] + o[2]];
        for (let s = 0; s < 4; s++) {
          const ax = s < 2 ? 0 : 2, ua = 2 - ax, sg = SIDES[s][0] + SIDES[s][1];
          const au = (a[ua] + ext) / CELL, av = a[1] / CELL, bu = (b[ua] + ext) / CELL, bv = b[1] / CELL, cu = (c[ua] + ext) / CELL, cv = c[1] / CELL;
          const det = (bu - au) * (cv - av) - (cu - au) * (bv - av);
          if (Math.abs(det) < 1e-4) continue;
          const u0 = Math.max(0, Math.floor(Math.min(au, bu, cu))), u1 = Math.min(nu - 1, Math.ceil(Math.max(au, bu, cu)));
          const v0 = Math.max(0, Math.floor(Math.min(av, bv, cv))), v1 = Math.min(nv - 1, Math.ceil(Math.max(av, bv, cv)));
          const g2 = G[s];
          for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
            const x = u + 0.5 - au, y = v + 0.5 - av;
            const wb = (x * (cv - av) - (cu - au) * y) / det, wc = ((bu - au) * y - x * (bv - av)) / det, wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const d = (a[ax] * wa + b[ax] * wb + c[ax] * wc) * sg, j = v * nu + u;
            if (d > g2.d[j]) { g2.d[j] = d; g2.k[j] = kind; g2.h[j] = hi; }
          }
        }
      }
    });
    const run = hosts[0].lod.levels[0].object.geometry.attributes.run;
    if (run) for (let i = 0, A = run.array; i < A.length; i += 4) if (A[i + 3] === 1) { track.z0 = Math.min(track.z0, A[i]); track.z1 = Math.max(track.z1, A[i]); track.top = Math.max(track.top, A[i + 1]); }
    if (track.z0 > track.z1) Object.assign(track, { z0: -(U.len || 6) * 0.4, z1: (U.len || 6) * 0.4, top: 0.9 });
    const at = (s, u, v) => {
      const d = G[s].d[v * nu + u] * (SIDES[s][0] + SIDES[s][1]), w = (u + 0.5) * CELL - ext, y = (v + 0.5) * CELL;
      return s < 2 ? [d, y, w] : [w, y, d];
    };
    const spots = SIDES.map((_, s) => {
      const g = G[s], good = [], any = [];
      for (let v = 3; v < nv - 2; v++) for (let u = 2; u < nu - 2; u++) {
        const j = v * nu + u;
        if (g.k[j] < 0 || g.k[j] > 1) continue;
        const p = at(s, u, v), h = g.h[j];
        if (keep.some((K) => Math.hypot(K.w[0] - p[0], K.w[1] - p[1], K.w[2] - p[2]) < K.r + 0.6)) continue;
        // Room on the same stretch of plate, clear of insignia.
        let room = 0, near = false;
        for (let dv = -2; dv <= 2; dv++) for (let du = -2; du <= 2; du++) {
          const q = j + dv * nu + du;
          if (g.k[q] === 7) near = true;
          if (g.k[q] >= 0 && g.k[q] <= 1 && Math.abs(g.d[q] - g.d[j]) < 0.25) room++;
        }
        // Keep off the outline of the hull.
        const open = (du, dv) => { const uu = u + du, vv = v + dv; return uu < 0 || vv < 0 || uu >= nu || vv >= nv || g.k[vv * nu + uu] < 0; };
        if (open(3, 0) || open(-3, 0) || open(0, 2) || open(0, -2)) room -= 8;
        const spot = { s, h, p, room };
        if (!near && room >= 21) good.push(spot);
        else if (!near && room >= 8) any.push(spot);
      }
      return good.length >= 6 ? good : good.concat(any);
    });
    /** Depth of the outermost surface seen from side s at (along, y). */
    const surface = (s, w, y) => {
      const u = Math.floor((w + ext) / CELL), v = Math.floor(y / CELL);
      let best = null, bd = 1e9;
      for (let dv = -3; dv <= 3; dv++) for (let du = -3; du <= 3; du++) {
        const uu = u + du, vv = v + dv;
        if (uu < 0 || vv < 0 || uu >= nu || vv >= nv || G[s].k[vv * nu + uu] < 0) continue;
        const d = du * du + dv * dv;
        if (d < bd) { bd = d; best = { p: at(s, uu, vv), h: G[s].h[vv * nu + uu] }; }
      }
      return best;
    };
    const R = { spots, keep, track, surface, at: hosts.map((h) => h.at), size: Math.max(0.7, Math.min(1.15, (U.len || 6) / 7)) };
    surveys.set(key, R);
    return R;
  }

  // ---------- one tank's record ----------
  const records = new WeakMap(); // game -> unit id -> record
  function recordOf(game, id, key) {
    let M = records.get(game);
    if (!M) records.set(game, (M = new Map()));
    if (M.size > 300 && game.units) { const on = new Set(game.units.map((q) => q.id)); for (const k of M.keys()) if (!on.has(k)) M.delete(k); }
    let R = M.get(id);
    if (!R || R.key !== key) M.set(id, (R = { key, hull: [], gear: [], crew: null, rnd: rng(id * 31 + 7), made: 0, from: null }));
    return R;
  }

  /** How many strikes a tank that has lost `hurt` of its health shows. */
  const wanted = (hurt) => (hurt > 0.005 ? Math.min(HULL, 1 + Math.floor(hurt * 9)) : 0);
  /** Strength of the smoke, 0..1. */
  const smokiness = (hurt) => (hurt <= SMOKE_FROM ? 0 : Math.min(1, (hurt - SMOKE_FROM) / 0.7));

  const sideOf = (x, z) => (Math.abs(x) * 1.6 > Math.abs(z) ? (x > 0 ? 0 : 1) : z < 0 ? 2 : 3);
  const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  function choose(S, R, from) {
    const taken = R.hull.concat(R.crew ? [R.crew] : []);
    let order;
    if (from && from.at) order = [sideOf(from.at[0], from.at[2] * 0.8)];
    else if (from) order = [sideOf(from.x, from.z)];
    else {
      // Spread around the hull, flanks and bow first.
      const turn = [0, 1, 2, 0, 1, 0, 3, 1, 2], flip = R.flip;
      order = [turn[R.made % turn.length]];
      if (flip && order[0] < 2) order[0] = 1 - order[0];
    }
    order = order.concat([0, 1, 2, 3]);
    for (const s of order) {
      const L = S.spots[s];
      if (!L.length) continue;
      let best = null, bs = -1e9;
      const aim = from && from.at && s === order[0] ? from.at : null;
      const tries = aim ? L.length : 10;
      for (let i = 0; i < tries; i++) {
        const c = L[aim ? i : Math.floor(R.rnd() * L.length)];
        let room = 2.5;
        for (const t of taken) room = Math.min(room, gap(t.p, c.p));
        const score = aim ? -gap(c.p, aim) - Math.max(0, 0.7 - room) * 3 : Math.min(room, 1.8) + c.room * 0.05 + R.rnd() * 0.4;
        if (score > bs) { bs = score; best = c; }
      }
      if (best) return best;
    }
    return null;
  }

  function strike(S, R, c, deep, scale) {
    R.made++;
    return { s: c.s, h: c.h, p: c.p, r: (0.95 + R.rnd() * 0.3) * S.size * (scale || 1), deep, gear: false, k: 0 };
  }

  function gearStrike(S, R, id, n, from) {
    // The hull sags onto the side whose track is gone (see syncUnits in view.js).
    const side = id % 2 ? -1 : 1;
    const T = S.track, len = T.z1 - T.z0;
    let z = T.z0 + len * (n ? 0.12 : 0.5 + R.rnd() * 0.25);
    if (!n && from && from.at && Math.sign(from.at[0]) === side) z = Math.max(T.z0 + 0.4, Math.min(T.z1 - 0.4, from.at[2]));
    for (const g of R.gear) if (Math.abs(g.p[2] - z) < 1) z = T.z0 + len * 0.88;
    const y = Math.max(0.45, Math.min(n ? 0.9 : 0.7, T.top * 0.6));
    const s = side > 0 ? 0 : 1;
    const hit = S.surface(s, z, y);
    if (!hit) return null;
    return { s, h: 0, p: hit.p, r: 1.0 * S.size, deep: n ? 1 : 0.6, gear: true, k: 0 };
  }

  /** Bring a record in line with the unit. True if anything was added or dropped. */
  function settle(S, R, u, fresh) {
    const hurt = Math.max(0, Math.min(1, 1 - u.hp / u.hpMax));
    if (R.flip == null) R.flip = R.rnd() < 0.5;
    let changed = false;
    const from = R.from;
    R.from = null;
    const add = (w) => { if (w) { w.k = fresh ? 1 : 0; changed = true; } return w; };
    const gear = Math.min(2, u.trackHits || 0);
    while (R.gear.length < gear) { const w = add(gearStrike(S, R, u.id, R.gear.length, from)); if (!w) break; R.gear.push(w); }
    if (R.gear.length > gear) { R.gear.length = gear; changed = true; }
    if (u.critHits && !R.crew) { const c = choose(S, R, from); if (c) R.crew = add(strike(S, R, c, 1, 1.35)); }
    else if (!u.critHits && R.crew) { R.crew = null; changed = true; }
    const want = Math.max(0, wanted(hurt) - R.gear.length - (R.crew ? 1 : 0));
    while (R.hull.length < want) {
      const c = choose(S, R, from);
      if (!c) break;
      const i = R.hull.length;
      // Later strikes bite deeper.
      R.hull.push(add(strike(S, R, c, Math.min(1, 0.15 + i * 0.11 + R.rnd() * 0.3), 0.9 + i * 0.05)));
      if (from) from.at = null;
    }
    if (R.hull.length > want) { R.hull.length = want; changed = true; }
    return changed;
  }

  // ---------- drawing ----------
  const live = new Set();

  function dress(v, S, R) {
    const obj = v.obj, scheme = D.FPWW1.livery(obj.userData.nation).scheme;
    const W = { obj, S, R, hosts: [], hp: -1, gear: -1, crew: -1, hurt: -1, moving: true, puff: Math.random() * 0.2, puff2: 0, vent: null };
    hostsOf(obj).forEach((H, i) => {
      const U = blank();
      S.keep.filter((K) => K.h === i).slice(0, KEEP).forEach((K, j) => U.K.set([K.p[0], K.p[1], K.p[2], K.r], j * 4));
      const mat = D.FPArmor.material(Object.assign({}, scheme, { ground: true, wounds: U }));
      const host = { H, U, mat, base: H.lod.levels[0].object.material, run: null };
      if (host.base.userData.runBy) host.base = D.FPWW1.livery(obj.userData.nation).ground;
      const turn = (renderer, scene, camera, geometry, mesh) => {
        const e = mesh.modelViewMatrix.elements, V = U.V;
        V[0] = e[0]; V[1] = e[1]; V[2] = e[2]; V[3] = e[4]; V[4] = e[5]; V[5] = e[6]; V[6] = e[8]; V[7] = e[9]; V[8] = e[10];
      };
      mat.onBeforeRender = turn;
      host.turn = turn;
      for (const l of H.lod.levels) if (l.object.material === host.base) l.object.material = mat;
      W.hosts[i] = host;
    });
    W.gone = () => strip(obj);
    obj.addEventListener('removed', W.gone);
    obj.wounds = W;
    live.add(obj);
    return W;
  }

  /** Follow the hull onto the material its running tracks use. */
  function follow(W) {
    const h = W.hosts[0], mesh = h.H.lod.levels[0].object, m = mesh.material;
    if (m === h.mat || m === h.run || !m.userData.wounds) return;
    uniforms(m.userData.wounds, h.U);
    m.onBeforeRender = h.turn;
    h.run = m;
  }

  /** Take the damage off a model and free its materials. */
  function strip(obj) {
    const W = obj.wounds;
    if (!W) return;
    obj.wounds = null;
    live.delete(obj);
    obj.removeEventListener('removed', W.gone);
    for (const h of W.hosts) {
      for (const l of h.H.lod.levels) if (l.object.material === h.mat) l.object.material = h.base;
      h.mat.dispose();
    }
  }

  function fill(W, hurt, dt) {
    const R = W.R;
    let moving = false;
    const n = W.hosts.map(() => 0);
    const all = R.crew ? R.gear.concat([R.crew], R.hull) : R.gear.concat(R.hull);
    for (const w of all) {
      if (w.k < 1) { w.k = Math.min(1, w.k + dt * 6); moving = true; }
      const h = W.hosts[w.h];
      if (!h || n[w.h] >= SLOTS) continue;
      const o = h.H.at, j = n[w.h]++ * 4, d = SIDES[w.s];
      h.U.A[j] = w.p[0] - o[0]; h.U.A[j + 1] = w.p[1] - o[1]; h.U.A[j + 2] = w.p[2] - o[2]; h.U.A[j + 3] = w.r * (0.4 + 0.6 * w.k);
      h.U.B[j] = d[0]; h.U.B[j + 1] = 0; h.U.B[j + 2] = d[1]; h.U.B[j + 3] = w.deep + (w.gear ? 2 : 0);
    }
    const heat = Math.max(R.crew ? 0.8 : 0, Math.max(0, Math.min(1, (hurt - 0.6) / 0.3)));
    W.hosts.forEach((h, i) => {
      // A part without strikes of its own still takes the film of soot.
      h.U.S[0] = n[i] || (hurt > 0.35 ? 1 : 0);
      if (!n[i]) { h.U.A[1] = -1e4; h.U.A[3] = 1; }
      h.U.S[1] = hurt;
      h.U.S[2] = heat;
    });
    const gone = R.gear[1], G = W.hosts[0].U.G;
    if (gone) { G[0] = gone.s ? -1 : 1; G[1] = gone.p[2]; G[2] = 0.6 * W.S.size; G[3] = W.S.track.top > 2 ? 1.3 : W.S.track.top + 0.2; } else G[2] = 0;
    W.hurt = hurt;
    W.moving = moving;
  }

  // ---------- where fire came from ----------
  const inbound = new Map(); // unit id -> { x, z, at, t }
  let clock = 0;

  /** Note the player's aimed shot at a unit; `at` is in that model's frame. */
  function aim(id, at) {
    if (!at) return;
    inbound.set(id, { at: [at.x, at.y, at.z], t: clock });
  }

  function watch(game, dt) {
    clock += dt;
    const L = game.projectiles;
    if (!L) return;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (s.targetId == null || s.ground) continue;
      const was = inbound.get(s.targetId);
      if (was && was.at && clock - was.t < 4) continue;
      if (was && was.id === s.id) { was.t = clock; continue; }
      inbound.set(s.targetId, { id: s.id, x: s.x, y: s.y, t: clock });
    }
    if (inbound.size > 200) for (const [k, q] of inbound) if (clock - q.t > 5) inbound.delete(k);
  }

  function source(game, u, obj) {
    let q = inbound.get(u.id);
    if (q && clock - q.t > 4) q = null;
    if (q && q.at) { inbound.delete(u.id); return { at: q.at.slice() }; }
    let x, y;
    if (q) { x = q.x; y = q.y; inbound.delete(u.id); }
    else {
      for (const f of game.fx || []) if (f.type === 'tracer' && Math.abs(f.x1 - u.x) < 0.3 && Math.abs(f.y1 - u.y) < 0.3) { x = f.x0; y = f.y0; break; }
      if (x == null) return null;
    }
    const dx = x - u.x, dz = y - u.y, r = obj.rotation.y, c = Math.cos(r), s = Math.sin(r);
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  }

  function emit(fx, obj, p, k, ox, oz) {
    const r = obj.rotation.y, c = Math.cos(r), s = Math.sin(r), o = obj.position;
    fx.fume(o.x + p[0] * c + p[2] * s, o.y + p[1], o.z - p[0] * s + p[2] * c, k, (ox || 0) * c + (oz || 0) * s, -(ox || 0) * s + (oz || 0) * c);
  }

  /**
   * Each frame for a drawn tank in the ground view. Returns true when this has taken
   * over the tank's smoke.
   */
  function sync(game, u, v, dt, dist, isMe, fx) {
    const obj = v.obj;
    const hurt = Math.max(0, Math.min(1, 1 - u.hp / u.hpMax));
    let W = obj.wounds;
    if (!W && hurt <= 0.005 && !u.trackHits && !u.critHits) {
      v.whole = true;
      const M = records.get(game);
      if (M) M.delete(u.id);
      return false;
    }
    if (!obj.children[0] || !obj.children[0].isLOD || !obj.userData.key) return false;
    const gear = u.trackHits || 0, crew = u.critHits || 0;
    if (!W || W.hp !== u.hp || W.gear !== gear || W.crew !== crew) {
      const S = W ? W.S : survey(obj, v.marks);
      const known = records.has(game) && records.get(game).has(u.id);
      const R = W ? W.R : recordOf(game, u.id, obj.userData.key);
      if (!W) W = dress(v, S, R);
      if (W.hp < 0 ? v.whole : u.hp < W.hp || gear > W.gear || crew > W.crew) R.from = source(game, u, obj);
      settle(S, R, u, !v.whole && !known);
      W.hp = u.hp; W.gear = gear; W.crew = crew; W.moving = true;
      v.whole = false;
      if (!R.hull.length && !R.gear.length && !R.crew) {
        strip(obj);
        records.get(game).delete(u.id);
        v.whole = true;
        return false;
      }
    }
    // Links are torn out one by one, which needs the material that knows each link.
    if (W.R.gear.length > 1 && !obj.running) D.FPWW1.run(obj, 0.001, 0, 1);
    follow(W);
    if (W.moving) fill(W, hurt, dt);
    if (isMe || !fx || !fx.fume) return false;

    if (dt > 0 && dist < 180) {
      // Many smoking tanks share the budget.
      const k = smokiness(hurt), far = (dist < 90 ? 1 : 0.5) / Math.max(1, live.size / 6);
      if (k > 0 && !crew) {
        W.puff -= dt;
        if (W.puff <= 0) {
          W.puff = (0.32 - 0.16 * k) / far * (0.8 + Math.random() * 0.4);
          if (!W.vent) {
            const P = D.FPWreckFire && D.FPWreckFire.plan(obj);
            W.vent = P && P.vents[0] ? P.vents[0].at : [0, v.info.height * 0.75, v.info.len * 0.2];
          }
          emit(fx, obj, [W.vent[0], W.vent[1] + 0.15, W.vent[2]], k);
        }
      }
      // A wisp from a struck track, and from the deepest hole once the inside burns.
      const R = W.R;
      let w = R.gear[R.gear.length - 1], k2 = R.gear.length > 1 ? 0.3 : 0.12;
      if (!w && k > 0.55 && !crew && live.size <= 6) { for (const q of R.hull) if (!q.h && (!w || q.deep > w.deep)) w = q; k2 = k * 0.45; }
      if (w && dist < 90 && (W.puff2 -= dt) <= 0) {
        W.puff2 = 0.4 + Math.random() * 0.2;
        const d = SIDES[w.s];
        emit(fx, obj, [w.p[0] + d[0] * 0.6, w.p[1] + 0.1, w.p[2] + d[1] * 0.6], k2, d[0], d[1]);
      }
    }
    return !crew;
  }

  D.FPWounds = { PARS, VPARS, VBODY, BODY, NORMAL, GLOW, uniforms, sync, aim, strip, watch, wanted, smokiness, survey, live };
})(typeof window !== 'undefined' ? window : globalThis);
