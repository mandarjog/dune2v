/* global Dune2 */
/**
 * Keeps men on foot seen from the ornithopter clear of tanks and wrecks.
 *
 * The simulation lets marching squads and vehicles pass through one another, and the
 * hulls drawn in flight may stand some meters off their units (js/fp/airtraffic.js).
 * Here each drawn man runs in a free lane round the hulls ahead, steps out of the way
 * of those bearing down on him, and stands and fights on clear ground beside them.
 * His shift rides in the dx, dz of his place in the squad (js/fp/cmdunits.js), so
 * shots, falls and stone avoidance follow him. Presentation only. World meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SIZE = { trike: [2.1, 1.05], quad: [2.55, 1.15], combatTank: [3.8, 1.9], siegeTank: [4.4, 2.2], harvester: [3.9, 1.75], mcv: [3.9, 1.9] };
  const FIT = 1.1; // flight draws hulls a tenth larger
  const PAD = 0.75; // room kept from a hull's side
  const SKIN = 0.4; // nearest a man comes to it
  const ROAM = 7; // how far he strays from his place
  const LEASH = 9.5; // beyond this he is let through
  const LOOK = 1.3; // seconds looked ahead
  const APART = 1.25; // room between men
  const CELL = 24;

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
  const yawOf = (dx, dz) => Math.atan2(-dx, -dz);

  // ---------- hulls ----------
  const hulls = [], cells = new Array(4096), used = [], fits = new WeakMap();
  let n = 0, frameNo = 1, game = null, views = null, remains = null, stale = false, pace = 1, unseen = false, flushing = false, lag = 0, slack = 1;
  const later = [], filled = new Int32Array(4096), bare = { type: '', l: 1, w: 1 };
  let nUsed = 0;
  const work = { gaps: 0, enters: 0, stones: 0, scans: 0 };
  const cell = (i, j) => ((i & 63) << 6) | (j & 63);

  function add(x, z, h, sp, type, v, wreck, fore) {
    const H = hulls[n] || (hulls[n] = { x: 0, z: 0, c: 1, s: 0, l: 1, w: 1, r: 1, sp: 0, vx: 0, vz: 0, fore: 0, aft: 0, v: null, wreck: false, mark: 0, x0: 0, x1: 0, z0: 0, z1: 0, bx: 0, bz: 0, h: 0 });
    n++;
    const C = v && v.obj && v.obj.crowd, I = C && C.K && C.K.info;
    let F = I ? fits.get(I) : null;
    if (!F || F.type !== type) {
      const S = (D.Crash && D.Crash.size && D.Crash.size(type)) || SIZE[type] || [3.4, 1.8];
      F = I ? { type, l: S[0], w: S[1] } : bare;
      F.l = S[0]; F.w = S[1];
      if (I) {
        F.l = Math.max(F.l, (I.len || 0) * 0.5);
        // Side guns reach past the body of some hulls; keep clear of most of that.
        if (I.half) F.w = Math.max(F.w, Math.min(I.half, F.w + 0.45));
        fits.set(I, F);
      }
    }
    const sc = I && v.obj.scale && v.obj.scale.x, k = sc > 0.5 ? clamp(sc, 1, 1.7) : FIT;
    H.x = x; H.z = z;
    if (H.h !== h) { H.h = h; H.c = Math.cos(h); H.s = Math.sin(h); }
    const l = F.l * k, w = F.w * k;
    if (H.l !== l || H.w !== w || H.r === 1) { H.l = l; H.w = w; H.r = hyp(l, w); }
    H.sp = sp; H.vx = H.c * sp * pace; H.vz = H.s * sp * pace;
    // The stretch of ground a moving hull is about to cover.
    const reach = Math.abs(sp) > 0.8 ? Math.min(16, Math.abs(sp) * 1.3 + 1) : 0;
    H.fore = fore > reach ? fore : sp > 0 ? reach : 0; H.aft = sp < 0 ? reach : 0;
    const ac = Math.abs(H.c), as = Math.abs(H.s), ex = H.l * ac + H.w * as, ez = H.l * as + H.w * ac;
    const mx = H.c * (H.fore - H.aft), mz = H.s * (H.fore - H.aft);
    H.x0 = x - ex + Math.min(0, mx); H.x1 = x + ex + Math.max(0, mx);
    H.z0 = z - ez + Math.min(0, mz); H.z1 = z + ez + Math.max(0, mz);
    H.bx = ex; H.bz = ez;
    H.v = v || null; H.wreck = !!wreck; H.mark = 0;
    const i0 = Math.floor(H.x0 / CELL), i1 = Math.floor(H.x1 / CELL), j0 = Math.floor(H.z0 / CELL), j1 = Math.floor(H.z1 / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const q = cell(i, j);
      let a = cells[q];
      if (!a) cells[q] = (a = []);
      const m = filled[q];
      if (!m) used[nUsed++] = q;
      a[m] = H; filled[q] = m + 1;
    }
    return H;
  }
  function clearHulls() {
    for (let i = 0; i < nUsed; i++) filled[used[i]] = 0;
    nUsed = 0;
    for (let i = 0; i < n; i++) hulls[i].v = null;
    n = 0;
  }

  /** Gather the hulls and wrecks of this frame. Hulls not yet driven stand where their units are. */
  function gather() {
    stale = false;
    clearHulls(); unseen = false;
    if (!game || api.off) return;
    const defs = D.config && D.config.units, U = game.units || [];
    pace = game.replay || game.multiplayer ? 1 : clamp(Number(game.speedMult) || 1, 0.25, 3);
    for (let i = 0; i < U.length; i++) {
      const u = U[i], d = defs && defs[u.type];
      if (!d || d.kind !== 'vehicle' || u.hp <= 0) continue;
      const v = views && views.get(u.id), s = v && v.drive;
      if (v && v.aloft) continue;
      if (s && s.airHide) continue;
      if (s) {
        // Not yet driven this frame: where it will be by the end of it.
        const k = s.berth === frameNo ? 0 : (s.speed || 0) * pace * lag;
        add(k ? s.x + Math.cos(s.heading) * k : s.x, k ? s.z + Math.sin(s.heading) * k : s.z, s.heading, s.speed || 0, u.type, v, false, s.airFore);
      } else if (!v || !v.drive) {
        if (v && v.obj && v.obj.visible === false) continue;
        unseen = true;
        if (D.AirRollout && D.AirRollout.coming(u)) continue;
        add(u.x * 10, u.y * 10, v && v.hull != null ? v.hull : u.facing || 0, 0, u.type, v, false);
      }
    }
    const R = remains || [];
    for (let i = 0; i < R.length; i++) {
      const r = R[i], v = r.v;
      if (r.man || r.sink > 0.35 || !v || !v.u || !v.obj || r.airClear) continue;
      const W = v.obj.crowd && v.obj.crowd.airHulk, t = clamp(((r.age || 0) - 0.1) / 1.2, 0, 1);
      add(v.obj.position.x, v.obj.position.z, (v.hull || 0) - (W && W.yaw ? W.yaw * t * t * (3 - 2 * t) : 0), 0, v.u.type, v, true);
    }
  }

  let mark = 0;
  function around(x, z, R, out) {
    if (!n) { out.length = 0; return out; }
    let m = 0;
    const x0 = x - R, x1 = x + R, z0 = z - R, z1 = z + R;
    const i0 = Math.floor(x0 / CELL), i1 = Math.floor(x1 / CELL), j0 = Math.floor(z0 / CELL), j1 = Math.floor(z1 / CELL);
    mark++;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = cell(i, j), e = filled[k];
      if (!e) continue;
      const a = cells[k];
      for (let q = 0; q < e; q++) {
        const H = a[q];
        if (H.mark === mark) continue;
        H.mark = mark;
        if (x1 > H.x0 && x0 < H.x1 && z1 > H.z0 && z0 < H.z1) out[m++] = H;
      }
    }
    if (out.length !== m) out.length = m;
    return out;
  }

  /** How far (x, z) lies outside hull H; negative inside. `swept` counts the ground it is about to cover. */
  function gap(H, x, z, swept) {
    const dx = x - H.x, dz = z - H.z;
    const a = dx * H.c + dz * H.s, b = dz * H.c - dx * H.s;
    const ea = (a > 0 ? a - (swept ? H.fore : 0) : -a - (swept ? H.aft : 0)) - H.l, eb = (b < 0 ? -b : b) - H.w;
    if (ea > 0 && eb > 0) return Math.sqrt(ea * ea + eb * eb);
    return ea > eb ? ea : eb;
  }
  function roomIn(L, x, z, swept, most, cnt) {
    let m = most;
    const e = cnt === undefined ? L.length : cnt;
    if (swept) {
      for (let i = 0; i < e; i++) {
        const H = L[i];
        if (x > H.x1 + m || x < H.x0 - m || z > H.z1 + m || z < H.z0 - m) continue;
        const g = gap(H, x, z, true);
        work.gaps++;
        if (g < m) m = g;
      }
      return m;
    }
    for (let i = 0; i < e; i++) {
      const H = L[i], ex = H.bx + m + 0.01, ez = H.bz + m + 0.01, dx = x - H.x, dz = z - H.z;
      if (dx > ex || dx < -ex || dz > ez || dz < -ez) continue;
      const g = gap(H, x, z, false);
      work.gaps++;
      if (g < m) m = g;
    }
    return m;
  }
  /** Where the way from (x0, z0) by (dx, dz) enters hull H grown by pad, as a share of it; 2 if it does not. */
  function enters(H, x0, z0, dx, dz, pad) {
    const rx = x0 - H.x, rz = z0 - H.z, a = rx * H.c + rz * H.s, b = rz * H.c - rx * H.s;
    const da = dx * H.c + dz * H.s, db = dz * H.c - dx * H.s, l = H.l + pad, w = H.w + pad;
    let t0 = 0, t1 = 1;
    if (da > 1e-6 || da < -1e-6) {
      const p = (-l - a) / da, q = (l - a) / da;
      if (p < q) { if (p > t0) t0 = p; if (q < t1) t1 = q; } else { if (q > t0) t0 = q; if (p < t1) t1 = p; }
    } else if (a <= -l || a >= l) return 2;
    if (db > 1e-6 || db < -1e-6) {
      const p = (-w - b) / db, q = (w - b) / db;
      if (p < q) { if (p > t0) t0 = p; if (q < t1) t1 = q; } else { if (q > t0) t0 = q; if (p < t1) t1 = p; }
    } else if (b <= -w || b >= w) return 2;
    return t0 < t1 ? t0 : 2;
  }
  /** Whether the straight way between two points stays clear of hulls. */
  function open(L, x0, z0, x1, z1, pad) {
    const dx = x1 - x0, dz = z1 - z0, e = (pad > 0 ? pad * 1.42 : 0) + 0.01;
    const ax = (x0 < x1 ? x0 : x1) - e, bx = (x0 < x1 ? x1 : x0) + e, az = (z0 < z1 ? z0 : z1) - e, bz = (z0 < z1 ? z1 : z0) + e;
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (H.x + H.bx < ax || H.x - H.bx > bx || H.z + H.bz < az || H.z - H.bz > bz) continue;
      work.enters++;
      if (enters(H, x0, z0, dx, dz, pad) < 1) return false;
    }
    return true;
  }

  // ---------- other men, so that they do not all take one spot ----------
  // Where men mean to be, kept over two frames so that those drawn later in the frame count too.
  const FCELL = 4;
  let folk = { cells: new Array(4096), n: new Int32Array(4096), used: [], k: 0 }, folkWas = { cells: new Array(4096), n: new Int32Array(4096), used: [], k: 0 };
  function note(B, x, z) {
    const q = cell(Math.floor(x / FCELL), Math.floor(z / FCELL));
    let a = folk.cells[q];
    if (!a) folk.cells[q] = (a = []);
    const m = folk.n[q];
    if (!m) folk.used[folk.k++] = q;
    B.nx = x; B.nz = z; B.noted = frameNo;
    a[m] = B; folk.n[q] = m + 1;
  }
  function clearFolk(F, all) {
    for (let i = 0; i < F.k; i++) { F.n[F.used[i]] = 0; if (all) F.cells[F.used[i]].length = 0; }
    if (all) for (let i = 0; i < 4096; i++) if (F.cells[i] && F.cells[i].length) F.cells[i].length = 0;
    F.k = 0;
  }
  function swapFolk() { const t = folkWas; folkWas = folk; folk = t; clearFolk(folk); }
  const folkNear = [];
  function gatherFolk(B, x, z, R) {
    let m = 0;
    const i0 = Math.floor((x - R) / FCELL), i1 = Math.floor((x + R) / FCELL), j0 = Math.floor((z - R) / FCELL), j1 = Math.floor((z + R) / FCELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const q = cell(i, j);
      let a = folk.cells[q], e = folk.n[q];
      for (let k = 0; k < e; k++) { const O = a[k]; if (O !== B && Math.abs(O.nx - x) < R && Math.abs(O.nz - z) < R) folkNear[m++] = O; }
      a = folkWas.cells[q]; e = folkWas.n[q];
      for (let k = 0; k < e; k++) { const O = a[k]; if (O !== B && O.noted !== frameNo && Math.abs(O.nx - x) < R && Math.abs(O.nz - z) < R) folkNear[m++] = O; }
    }
    if (folkNear.length !== m) folkNear.length = m;
    return folkNear;
  }
  /** How crowded (x, z) is with other men. */
  let apartOn = false, apartB = null, apartG = false, wayOn = false;
  function crowdAt(x, z) {
    let c = 0;
    for (let q = 0; q < folkNear.length; q++) {
      const O = folkNear[q], dx = O.nx - x, dz = O.nz - z;
      if (dx > APART || dx < -APART || dz > APART || dz < -APART) continue;
      const d = hyp(dx, dz);
      if (d < APART) c += APART - d;
    }
    return apartOn && apartB ? Math.max(c, D.AirApart.taken(apartB, x, z, apartG)) : c;
  }

  // ---------- one man ----------
  function man(seed) {
    const h = (k) => Math.abs(Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1;
    return {
      on: false, x: 0, z: 0, vx: 0, vz: 0, ox: 0, oz: 0, tx: 0, tz: 0, nx: 0, nz: 0, noted: 0, keep: 0, esc: 0, escH: null, escT: 0, q: null,
      lane: 0, fx: 0, fz: 0, running: false, held: false, home: true, wait: h(1) * 0.1, stuck: 0, soft: 0, calm: 0,
      go: false, sp: 0, wx: 0, wz: 0, apx: 0, apz: 0, turn: 0, face: null, side: 0, sideT: 0, hurry: false, rise: 0,
      seen: false, guess: false, gx: 0, gz: 0, rest: false, coast: false, lean: h(2) < 0.5 ? 1 : -1, pep: 0.9 + h(3) * 0.2, berth: h(4) * 0.5,
    };
  }

  const MAXB = 32;
  const lo = new Float64Array(MAXB), hi = new Float64Array(MAXB), t0s = new Float64Array(MAXB), abreast = new Float64Array(32), beside = new Float64Array(8), laneG = new Float64Array((MAXB * 4 + 2) * 4), laneStones = [], spotStones = [];

  /** The sideways shift from his place that takes a runner clear of the hulls he is about to meet. */
  function chooseLane(B, L, hx, hz, fx, fz, sp, mates, nm, F, Q) {
    const nx = -fz, nz = fx, pad = PAD + B.berth * 0.6;
    const cur = B.ox * nx + B.oz * nz, was = B.running ? B.lane : cur;
    let m = 0, hit = false;
    for (let i = 0; i < L.length && m < MAXB; i++) {
      const H = L[i], dx = H.x - hx, dz = H.z - hz;
      const ca = Math.abs(H.c * fx + H.s * fz), sa = Math.abs(H.s * fx - H.c * fz);
      const E = H.l * ca + H.w * sa + pad, W = H.l * sa + H.w * ca + pad;
      const a = dx * fx + dz * fz, b = dx * nx + dz * nz;
      // Where the hull is, seen from his moving place.
      const ra = H.vx * fx + H.vz * fz - sp, rb = H.vx * nx + H.vz * nz;
      let t0 = 0, t1 = LOOK;
      if (Math.abs(ra) < 0.3) { if (Math.abs(a) > E + 0.5) continue; }
      else {
        let p = (-E - a) / ra, q = (E + 0.3 - a) / ra;
        if (p > q) { const t = p; p = q; q = t; }
        if (q < 0 || p > LOOK) continue;
        t0 = Math.max(0, p); t1 = Math.min(LOOK, q);
      }
      const b0 = b + rb * t0, b1 = b + rb * t1;
      const l0 = Math.min(b0, b1) - W, l1 = Math.max(b0, b1) + W;
      if (l0 > ROAM + 1 || l1 < -ROAM - 1) continue;
      lo[m] = l0; hi[m] = l1; t0s[m] = t0; m++;
      if ((l0 < 0 && l1 > 0) || (l0 < was && l1 > was)) hit = true;
    }
    if (!hit) return B.keep > 0.2 ? was : 0;
    // Hold the lane he has while it stays open.
    if (B.keep > 0 && B.running) {
      let free = true;
      for (let i = 0; i < m; i++) if (t0s[i] < LOOK * 0.6 && was > lo[i] - 0.01 && was < hi[i] + 0.01) { free = false; break; }
      if (free) return was;
    }
    const R = F ? D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, ROAM + 5) : null;
    gatherFolk(B, hx, hz, ROAM + 1);
    let nAbreast = 0;
    for (let i = 0; i < folkNear.length && nAbreast < 32; i++) {
      const O = folkNear[i];
      if (O.q === B.q) continue;
      const dx = O.nx - hx, dz = O.nz - hz;
      if (Math.abs(dx * fx + dz * fz) <= 1.8) abreast[nAbreast++] = dx * nx + dz * nz;
    }
    let nM = 0;
    for (let i = 0; i < nm && i < 4; i++) {
      const dx = mates[i * 2] - hx, dz = mates[i * 2 + 1] - hz;
      if (Math.abs(dx * fx + dz * fz) > 1.6) continue;
      beside[nM++] = dx * nx + dz * nz;
    }
    let nS = 0;
    if (R && R.length) for (let i = 0; i < R.length; i++) {
      const r = R[i], e = r.r + 0.51, dx = r.x - hx, dz = r.z - hz, a = dx * fx + dz * fz, b = dx * nx + dz * nz;
      if (a < -e * 1.42 || a > 6 + e * 1.42 || Math.abs(b) > ROAM + e * 1.42) continue;
      laneStones[nS++] = r;
    }
    if (laneStones.length !== nS) laneStones.length = nS;
    if (nS) laneG.fill(NaN, 0, (m * 4 + 2) * 4);
    for (let pass = 0; pass < 3; pass++) {
      const reach = pass === 0 ? LOOK : pass === 1 ? LOOK * 0.5 : 0.15;
      let best = NaN, cost = 1e9;
      for (let c = -2; c < m * 4; c++) {
        // Beside each hull, and a body's width or two further out for a mate.
        let o = c === -2 ? was : 0;
        if (c >= 0) { const j = c >> 2, out = 0.05 + ((c & 3) >> 1) * APART; o = c & 1 ? hi[j] + out : lo[j] - out; }
        if (o > ROAM || o < -ROAM) continue;
        let k = Math.abs(o) + Math.abs(o - was) * 1.3 + Math.abs(o - cur) * 0.6 + (o * B.lean < 0 ? 0.05 : 0);
        if (o * was < 0 && Math.abs(was) > 0.3) k += 5;
        if (c === -2) k -= 1.5;
        if (k >= cost) continue;
        let free = true;
        for (let i = 0; i < m; i++) {
          if (t0s[i] > reach) continue;
          if (o > lo[i] && o < hi[i]) { free = false; break; }
          // Crossing in front of a hull already close costs dearly.
          if (t0s[i] < 0.5 && ((cur <= lo[i] + 0.3 && o >= hi[i]) || (cur >= hi[i] - 0.3 && o <= lo[i]))) k += 8 * (1 - t0s[i]);
        }
        if (!free || k >= cost) continue;
        for (let i = 0; i < nM; i++) {
          const g = Math.abs(beside[i] - o);
          if (g < APART) k += (APART - g) * 3.5;
        }
        if (nS) for (let j = 0; j < 4 && k < cost; j++) {
          let g = laneG[(c + 2) * 4 + j];
          if (g !== g) { g = laneG[(c + 2) * 4 + j] = D.FPDetour.room(laneStones, hx + fx * j * 2 + nx * o, hz + fz * j * 2 + nz * o, 0.5); work.stones++; }
          if (g < 0.5) k += 1.5 + 2 * (0.5 - g);
        }
        for (let i = 0; i < nAbreast; i++) {
          const g = Math.abs(abreast[i] - o);
          if (g < APART) k += (APART - g) * 2.5;
        }
        if (k < cost) { cost = k; best = o; }
      }
      if (best === best) return best;
    }
    return NaN;
  }

  const RING = 16, rc = new Float64Array(RING), rs = new Float64Array(RING);
  for (let i = 0; i < RING; i++) { rc[i] = Math.cos((i / RING) * Math.PI * 2); rs[i] = Math.sin((i / RING) * Math.PI * 2); }

  /** The best clear spot to stand on about (hx, hz), left in B.tx, B.tz. */
  function chooseSpot(B, L, hx, hz, rocks) {
    const pad = PAD + 0.25 + B.berth;
    const inside = roomIn(L, B.x, B.z, false, 1) < 0;
    let best = 1e9, found = false, roomiest = -1e9, rx = B.x, rz = B.z;
    gatherFolk(B, hx, hz, ROAM + 2);
    if (apartOn && apartB) D.AirApart.gather(apartB, hx, hz, ROAM + 3);
    let nS = 0;
    if (rocks && rocks.length) for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i], e = r.r + 8.7;
      if (Math.abs(r.x - hx) > e || Math.abs(r.z - hz) > e) continue;
      spotStones[nS++] = r;
    }
    if (spotStones.length !== nS) spotStones.length = nS;
    for (let ring = 1; ring <= 9; ring++) {
      const r = ring * 0.85;
      if (found && r * 0.8 > best) break;
      const tw = ring & 1 ? 0.98 : 1, ts = ring & 1 ? 0.1987 : 0;
      for (let i = 0; i < RING; i++) {
        const c = rc[i] * tw - rs[i] * ts, s = rs[i] * tw + rc[i] * ts;
        const x = hx + c * r, z = hz + s * r;
        let k = r * 0.8 + hyp(x - B.x, z - B.z) * 0.7;
        if (k >= best) continue;
        if (found) { if (crowded(L, x, z, pad)) continue; }
        else {
          const g = roomIn(L, x, z, true, pad);
          if (g < pad) {
            if (g - r * 0.05 > roomiest) { roomiest = g - r * 0.05; rx = x; rz = z; }
            continue;
          }
        }
        apartG = true; k += crowdAt(x, z) * 8; apartG = false;
        if (k >= best) continue;
        if (nS) { work.stones++; if (D.FPDetour.room(spotStones, x, z, 1) < 0.55) { k += 6; if (k >= best) continue; } }
        if (!inside && !open(L, B.x, B.z, x, z, 0.1)) { k += 5; if (k >= best) continue; }
        best = k; B.tx = x; B.tz = z; found = true;
      }
    }
    if (!found) {
      // Hemmed in: at least clear of the hulls themselves.
      for (let ring = 1; ring <= 11; ring++) for (let i = 0; i < RING; i++) {
        const r = ring * 0.85, x = hx + rc[i] * r, z = hz + rs[i] * r, g = roomIn(L, x, z, false, pad);
        if (g - r * 0.05 > roomiest) { roomiest = g - r * 0.05; rx = x; rz = z; }
      }
      B.tx = rx; B.tz = rz;
    }
    return found;
  }

  /** Whether some hull in L is nearer than pad. */
  function crowded(L, x, z, pad) {
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (x > H.x1 + pad || x < H.x0 - pad || z > H.z1 + pad || z < H.z0 - pad) continue;
      work.gaps++;
      if (gap(H, x, z, true) < pad) return true;
    }
    return false;
  }

  const rocks = [];

  function plan(B, L, hx, hz, vx, vz, sp, running, mates, nm, F, Q, M) {
    if (running) {
      const fx = vx / sp, fz = vz / sp;
      let o = chooseLane(B, L, hx, hz, fx, fz, sp, mates, nm, F && D.FPDetour && L.length ? F : null, Q);
      B.jam = wayOn && o !== o;
      if (o !== o) o = clamp(B.ox * -fz + B.oz * fx, -ROAM, ROAM);
      if (o !== 0 && Math.abs(o - B.lane) > 0.4) B.keep = 0.8;
      B.lane = o; B.fx = fx; B.fz = fz; B.held = false; B.home = o === 0;
    } else {
      if (M && M.sh && D.AirShock && D.AirShock.fire(B, L, M, hx, hz)) return;
      const free = roomIn(L, hx, hz, true, 2);
      // Pulled up beside a hull: stay there.
      if (B.running && hyp(B.ox, B.oz) > 0.5 && (free <= PAD + 0.5 || Q.aim > 0 || L.length) && roomIn(L, B.x, B.z, true, 1) > PAD && hyp(B.ox, B.oz) < ROAM) {
        gatherFolk(B, B.x, B.z, 2);
        if (crowdAt(B.x, B.z) < 0.3) { B.tx = B.x; B.tz = B.z; B.home = false; B.held = true; B.calm = 0; }
      }
      if (apartOn && B.ap && !B.running && !B.go && D.AirApart.frozen(M, B) && (B.home || B.held) && roomIn(L, B.x, B.z, true, 1) > PAD && hyp(B.ox, B.oz) < ROAM && (B.ap.x || B.ap.z || D.AirApart.taken(B, hx, hz) > 0.3)) {
        if (B.home && hyp(B.ox, B.oz) > 0.05) { B.home = false; B.held = true; B.tx = B.x; B.tz = B.z; }
        return;
      }
      if (B.held && !B.home && apartOn && B.ap && B.ap.stood && hyp(B.tx - hx, B.tz - hz) < ROAM + 1.5 && roomIn(L, B.tx, B.tz, true, 1) > PAD) { B.running = false; return; }
      if (B.held && !B.home) {
        const far = hyp(B.tx - hx, B.tz - hz);
        const ok = far < ROAM + 1.5 && roomIn(L, B.tx, B.tz, true, 1) > (Q.aim > 0 ? SKIN - 0.05 : SKIN + 0.1);
        // Go back to his place once it has stood clear for a moment.
        if (free > PAD + 0.5) B.calm += 0.25 * slack; else B.calm = 0;
        if (ok && B.calm >= 1 && (far < 4 || apartOn)) { gatherFolk(B, hx, hz, 2); if (crowdAt(hx, hz) > (apartOn ? 0.3 : 0.5)) B.calm = 0; }
        if (ok && B.calm < (Q.aim > 0 ? (roomIn(L, B.x, B.z, false, 5) < 5 ? 8 : 2.5) : 1.2)) { B.running = false; return; }
        if (ok && !open(L, B.x, B.z, hx, hz, 0.1) && far < 6 && B.calm < 12) { B.running = false; return; }
      }
      B.calm = 0; B.lane = 0; B.held = true;
      let taken = false, R = null;
      if (F && D.FPDetour) R = D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, ROAM + 5);
      if (free > PAD && !B.seen) { gatherFolk(B, hx, hz, 2); taken = (!apartOn && crowdAt(hx, hz) > 0.5) || (!!R && R.length > 0 && L.length > 0 && D.FPDetour.room(R, hx, hz, 1) < 0.5); }
      if (free > PAD && apartOn && !D.AirApart.frozen(M, B) && (!B.seen || hyp(B.ox, B.oz) > 1.5) && D.AirApart.taken(B, hx, hz) > 0.3) taken = true;
      if (free > PAD && !taken) { B.home = true; B.tx = hx; B.tz = hz; }
      else {
        B.home = false;
        chooseSpot(B, L, hx, hz, R);
      }
    }
    B.running = running;
  }

  /** Steer round the hull that stands across the way from (x, z) to (tx, tz). Leaves a waypoint in W. */
  const W = { x: 0, z: 0 };
  function round(B, L, tx, tz) {
    W.x = tx; W.z = tz;
    const dx = tx - B.x, dz = tz - B.z, len = hyp(dx, dz);
    if (len < 0.6) return false;
    const x0 = Math.min(B.x, tx) - 0.15, x1 = Math.max(B.x, tx) + 0.15, z0 = Math.min(B.z, tz) - 0.15, z1 = Math.max(B.z, tz) + 0.15;
    let hit = null, first = 1;
    for (let j = 0; j < L.length; j++) {
      const H = L[j];
      if (H.x + H.bx < x0 || H.x - H.bx > x1 || H.z + H.bz < z0 || H.z - H.bz > z1) continue;
      const t = enters(H, B.x, B.z, dx, dz, 0.12);
      if (t < first) { first = t; hit = H; }
    }
    if (!hit || gap(hit, B.x, B.z, false) < 0 || gap(hit, tx, tz, false) < 0) return false;
    const H = hit, el = H.l + PAD + 0.2, ew = H.w + PAD + 0.2;
    let best = 1e9, pick = -1;
    for (let c = 0; c < 4; c++) {
      const a = c & 1 ? el : -el, b = c & 2 ? ew : -ew;
      const x = H.x + a * H.c - b * H.s, z = H.z + a * H.s + b * H.c;
      const d1 = hyp(x - B.x, z - B.z);
      if (d1 < 0.7) continue;
      if (!clearOf(H, B.x, B.z, x, z)) continue;
      let cost = d1 + hyp(tx - x, tz - z) + (clearOf(H, x, z, tx, tz) ? 0 : 1.5);
      if (roomIn(L, x, z, false, 0.5) < 0.3) cost += 4;
      if (B.side === c + 1 && B.sideT > 0) cost -= 4;
      if (B.running && (x - B.x) * B.fx + (z - B.z) * B.fz < -0.3) cost += 3;
      if (cost < best) { best = cost; pick = c; W.x = x; W.z = z; }
    }
    if (pick < 0) return false;
    B.side = pick + 1; B.sideT = 1.2;
    return true;
  }
  function clearOf(H, x0, z0, x1, z1) {
    return enters(H, x0, z0, x1 - x0, z1 - z0, 0.05) >= 1;
  }

  /** Advance one man. Returns with B.ox, B.oz his shift from (hx, hz). */
  function step(B, L, hx, hz, vx, vz, sp, running, dt, fresh, mates, nm, F, Q, M) {
    if (fresh) {
      if (B.wy) D.AirWay.forget(B);
      B.x = hx; B.z = hz; B.ox = B.oz = B.vx = B.vz = B.apx = B.apz = 0; B.held = false; B.running = false; B.go = false; B.turn = 0; B.soft = 0; B.stuck = 0; B.lane = 0; B.keep = 0; B.sp = sp; B.seen = false; B.rest = false; B.coast = false;
      plan(B, L, hx, hz, vx, vz, sp, running, mates, nm, F, Q);
      B.seen = true;
      if (running) { B.x = hx - B.fz * B.lane; B.z = hz + B.fx * B.lane; }
      else { B.x = B.tx; B.z = B.tz; }
      // A lane chosen for what lies ahead may itself be taken here.
      const R = F && D.FPDetour && L.length ? D.FPDetour.about(F, Q.berthRocks || (Q.berthRocks = {}), Q.x, Q.z, ROAM + 5) : null;
      const stony = !!R && R.length > 0 && D.FPDetour.room(R, B.x, B.z, 1) < 0.5;
      if (stony || roomIn(L, B.x, B.z, false, 1) < SKIN) {
        if (roomIn(L, hx, hz, false, 1) >= SKIN && !(R && R.length && D.FPDetour.room(R, hx, hz, 1) < 0.5)) { B.x = hx; B.z = hz; }
        else { chooseSpot(B, L, hx, hz, R); B.x = B.tx; B.z = B.tz; }
      }
      B.ox = B.x - hx; B.oz = B.z - hz; B.vx = running ? vx : 0; B.vz = running ? vz : 0;
      B.wait = 0.1;
      return;
    }
    if (dt <= 0) { B.ox = B.x - hx; B.oz = B.z - hz; return; }
    const AP = B.ap && D.AirApart ? B.ap : null;
    if (AP) {
      if (!running && AP.ran && B.running) D.AirApart.halt(AP);
      B.apx = B.apz = 0;
      if (!running && !B.running && D.AirApart.stand(AP.P, B, L, hx, hz, dt, F, Q, M)) { B.rest = false; B.wait = Math.max(B.wait, 0.2); }
    }
    if (B.wait > dt && B.held && !running && !B.running && !B.go && !B.vx && !B.vz && B.soft <= 0 && B.rest) {
      B.wait -= dt; B.sideT -= dt; B.soft -= dt; B.keep -= dt; B.escT -= dt;
      B.ox = B.x - hx; B.oz = B.z - hz;
      return;
    }
    const turned = running !== B.running || (running && (vx * B.fx + vz * B.fz) / sp < 0.9);
    if (B.coast && !turned && running && B.wait > dt && B.soft <= 0 && dt < 0.04 && !(wayOn && D.AirWay.on(B))) {
      // Clear ground ahead: keep on for one more frame.
      B.coast = false;
      B.wait -= dt; B.sideT -= dt; B.soft -= dt; B.keep -= dt; B.escT -= dt;
      B.x += B.vx * dt; B.z += B.vz * dt;
      if (AP && (AP.x || AP.z || AP.want || D.AirApart.wake(AP.P, B, B.x, B.z, vx, vz, true, dt, M))) D.AirApart.steer(AP.P, B, L, hx, hz, hx - B.fz * B.lane, hz + B.fx * B.lane, vx, vz, sp, true, dt, F, Q, M, false, false);
      B.ox = B.x - hx; B.oz = B.z - hz;
      return;
    }
    B.wait -= dt; B.sideT -= dt; B.soft -= dt; B.keep -= dt; B.escT -= dt;
    if (B.wait <= 0 || turned) {
      if (running && B.running) B.lane = clamp((-B.fz * B.lane) * (-vz / sp) + (B.fx * B.lane) * (vx / sp), -ROAM, ROAM);
      else if (running) { B.lane = clamp(((B.ox - (AP ? AP.x : 0)) * -vz + (B.oz - (AP ? AP.z : 0)) * vx) / sp, -ROAM, ROAM); B.keep = 0; }
      B.wait = (running ? 0.18 : 0.25) * slack;
      plan(B, L, hx, hz, vx, vz, sp, running, mates, nm, F, Q, M);
    }
    let tx, tz;
    if (running) { tx = hx - B.fz * B.lane; tz = hz + B.fx * B.lane; }
    else if (B.home) { tx = hx; tz = hz; }
    else { tx = B.tx; tz = B.tz; }
    if (AP && !running && AP.ran) D.AirApart.halt(AP);
    if (AP) { tx += running ? AP.x : AP.dx; tz += running ? AP.z : AP.dz; }

    let here = 2, danger = false;
    for (let i = 0; i < L.length; i++) {
      const H = L[i];
      if (B.x > H.x1 + here || B.x < H.x0 - here || B.z > H.z1 + here || B.z < H.z0 - here) continue;
      const g = gap(H, B.x, B.z, false);
      if (g < here) here = g;
      if (!danger && (H.fore || H.aft) && gap(H, B.x, B.z, true) < 0.5) danger = true;
    }
    if (here < 1.2) danger = true;
    const ex = tx - B.x, ez = tz - B.z, e = hyp(ex, ez);

    // Setting off and pulling up, with some slack so that he does not dither.
    if (!running) {
      if (!B.go && e > (danger ? 0.35 : B.home ? 0.9 : 0.8) && !(Q.aim > 0 && here > SKIN && e < 1.2)) { B.go = true; B.stuck = 0; B.hurry = danger; }
      if (B.go && danger) B.hurry = true;
      if (B.go && e < 0.15) { B.go = false; B.hurry = false; }
    } else { B.go = false; B.hurry = danger; }

    let wx = 0, wz = 0, rounded = false, gx2 = tx, gz2 = tz;
    const K = pace;
    if (running || B.go) {
      let gx = tx, gz = tz;
      const wy = wayOn && D.AirWay.steer(B, L, hx, hz, vx, vz, sp, running, tx, tz, here, dt, F, Q, M);
      if (wy) { gx = D.AirWay.out.x; gz = D.AirWay.out.z; rounded = true; }
      else if (L.length && e > 0.8 && B.soft <= 0) {
        if (running) {
          // Aim a little down the lane, so that he swings out early.
          const ax = tx + vx * 0.35, az = tz + vz * 0.35;
          if (round(B, L, ax, az) || round(B, L, tx, tz)) { gx = W.x; gz = W.z; rounded = true; }
        } else if (round(B, L, tx, tz)) { gx = W.x; gz = W.z; }
      }
      gx2 = gx; gz2 = gz;
      let dx = gx - B.x, dz = gz - B.z;
      if (apartOn && running && B.home && !rounded) { dx -= vx * dt; dz -= vz * dt; }
      const d = hyp(dx, dz) || 1e-6;
      dx /= d; dz /= d;
      if (wy) { wx = D.AirWay.out.vx; wz = D.AirWay.out.vz; }
      else if (running) {
        const most = (B.hurry ? 5.5 : B.home ? 3 : 4.2) * K * B.pep;
        if (gx !== tx || gz !== tz) {
          const v = Math.max(sp, 4 * K) * 1.15;
          wx = dx * v; wz = dz * v;
          const fore = wx * B.fx + wz * B.fz;
          if (fore < 0) { wx -= B.fx * fore; wz -= B.fz * fore; }
        }
        else {
          const v = Math.min(most, d * (B.home ? 2 : 3));
          wx = vx + dx * v; wz = vz + dz * v;
          // Check his pace to swing out, rather than run into the hull.
          const side = Math.abs(dx * B.fz - dz * B.fx) * d;
          if (side > 1 && !B.home) { const k = clamp((side - 1) * 0.08, 0, 0.25); wx -= vx * k; wz -= vz * k; }
          // Never double back.
          const fore = wx * B.fx + wz * B.fz;
          if (fore < sp * 0.5) { wx += B.fx * (sp * 0.5 - fore); wz += B.fz * (sp * 0.5 - fore); }
        }
      } else {
        const most = (B.hurry ? 6.8 : e > 3 ? 4.6 : 3.2) * K * B.pep;
        let v = Math.min(most, e * 3.5 + 0.6);
        // Turn before setting off.
        if (AP && AP.step && e < 1.5 && !danger) v = Math.min(v, 1.8);
        else if (M && here > 0) v *= D.AirAbout && D.AirAbout.live() ? D.AirAbout.pace(M, yawOf(dx, dz), here, danger, v, dt) : clamp(0.2 + Math.cos(wrap(yawOf(dx, dz) - M.yaw)), 0.25, 1);
        wx = dx * v; wz = dz * v;
      }
      // A man lying down gets to his feet first.
      if (M && (M.u > 0.35 || M.seat > 0.4) && !running) { B.rise += dt; if (B.rise < 0.6) { const f = here < 0 ? 0.6 : 0.15; wx *= f; wz *= f; } }
      else B.rise = 0;
    } else if (wayOn && B.wy && B.wy.on) D.AirWay.steer(B, L, hx, hz, vx, vz, sp, running, tx, tz, here, dt, F, Q, M);

    // Caught under a hull: out by the nearest side, leaning toward where he is bound.
    if (B.soft <= 0 && here < SKIN) {
      for (let i = 0; i < L.length; i++) {
        const H = L[i];
        if (Math.abs(B.x - H.x) > H.bx + SKIN || Math.abs(B.z - H.z) > H.bz + SKIN) continue;
        const g = gap(H, B.x, B.z, false);
        if (g >= SKIN) continue;
        const rx = B.x - H.x, rz = B.z - H.z, a = rx * H.c + rz * H.s, b = rz * H.c - rx * H.s;
        const ea = Math.abs(a) - H.l, eb = Math.abs(b) - H.w;
        let na = 0, nb = 0;
        if (ea > 0 && eb > 0) { const l = hyp(ea, eb); na = (Math.sign(a) * ea) / l; nb = (Math.sign(b) * eb) / l; }
        else if (g >= 0) { if (ea > eb) na = a < 0 ? -1 : 1; else nb = b < 0 ? -1 : 1; }
        else {
          // Prefer the flank of a moving hull, and the side his goal lies on. Keep to the way out once chosen.
          const id = H.v || H;
          if (B.escH !== id || B.escT <= 0) {
            const ta = (tx - H.x) * H.c + (tz - H.z) * H.s, tb = (tz - H.z) * H.c - (tx - H.x) * H.s;
            const moving = Math.abs(H.sp) > 1.5;
            let low = 1e9;
            for (let c = 0; c < 4; c++) {
              const sg = c & 1 ? -1 : 1, along = c < 2;
              let k = along ? H.l - sg * a - (ta * sg > 0 ? 0.6 : 0) + (moving ? 2.5 : 0) : H.w - sg * b - (tb * sg > 0 ? 0.6 : 0);
              const oa = along ? sg * (H.l + 0.6) : a, ob = along ? b : sg * (H.w + 0.6);
              if (roomIn(L, H.x + oa * H.c - ob * H.s, H.z + oa * H.s + ob * H.c, false, 0.5) < 0.3) k += 2.5;
              if (k < low) { low = k; B.esc = c; }
            }
            B.escH = id;
          }
          B.escT = 0.3;
          if (B.esc < 2) na = B.esc & 1 ? -1 : 1; else nb = B.esc & 1 ? -1 : 1;
        }
        const ux = na * H.c - nb * H.s, uz = na * H.s + nb * H.c;
        const hv = H.vx * ux + H.vz * uz;
        const into = wx * ux + wz * uz - Math.max(0, hv);
        if (into < 0) { wx -= ux * into; wz -= uz * into; }
        const out = (g < 0 ? Math.min(7, 4 + -g * 3) * K : (SKIN - g) * 8) + Math.max(0, hv);
        const o2 = wx * ux + wz * uz;
        if (o2 < out) { wx += ux * (out - o2); wz += uz * (out - o2); }
        if (g < -0.1 && !running && !B.go) { B.go = true; B.hurry = true; B.wait = 0; }
      }
    }

    if (AP && AP.step && !running && D.AirApart.frozen(M, B) && here > SKIN) { wx = wz = 0; B.go = false; }
    if (AP && (running || B.go)) {
      if (running && (here <= SKIN || (wayOn && rounded && D.AirWay.on(B))) && !D.AirApart.frozen(M, B)) D.AirApart.yieldTo(AP, dt);
      else if (here > SKIN && (!running || AP.x || AP.z || AP.want || D.AirApart.wake(AP.P, B, B.x, B.z, vx, vz, true, dt, M))) D.AirApart.steer(AP.P, B, L, hx, hz, running ? tx - AP.x : tx - AP.dx, running ? tz - AP.z : tz - AP.dz, vx, vz, sp, running, dt, F, Q, M, danger, rounded || (!running && (gx2 !== tx || gz2 !== tz)));
    }
    // Keep a body's width from other men on the way.
    if (!apartOn && (running || B.go) && here > SKIN && (running || e > 0.8) && (B.go || e > 0.3 || !B.home)) {
      const q = cell(Math.floor(B.x / FCELL), Math.floor(B.z / FCELL)), a = folkWas.cells[q], e2 = folkWas.n[q];
      for (let i = 0; i < e2; i++) {
        const O = a[i];
        if (O === B) continue;
        const dx = B.x - O.x, dz = B.z - O.z;
        if (dx > 1 || dx < -1 || dz > 1 || dz < -1) continue;
        const d = hyp(dx, dz);
        if (d >= 1 || d < 1e-3) continue;
        const k = ((1 - d) / d) * 3 * K;
        wx += dx * k; wz += dz * k;
      }
    }
    const top = Math.max(running ? sp + 3 * K : 7.5 * K, 7.5 * K);
    B.wx = wx; B.wz = wz;
    if (AP) { B.wx += B.apx; B.wz += B.apz; }
    let v = hyp(wx, wz);
    if (v > top) { wx *= top / v; wz *= top / v; }
    let ax = wx - B.vx, az = wz - B.vz; const acc = hyp(ax, az), lim = (B.hurry || here < SKIN ? 45 : 24) * K * dt;
    if (acc > lim) { ax *= lim / acc; az *= lim / acc; }
    B.vx += ax; B.vz += az;
    if (!running && !B.go && here >= SKIN) { const f = Math.max(0, 1 - dt * 14); B.vx *= f; B.vz *= f; if (hyp(B.vx, B.vz) < 0.3) B.vx = B.vz = 0; }
    let sx = B.vx * dt, sz = B.vz * dt;
    if (!running && B.go && here >= SKIN && !(wayOn && D.AirWay.on(B))) { const s = hyp(sx, sz); if (s > e && e > 0 && sx * ex + sz * ez > 0) { sx = ex; sz = ez; } }
    const x0 = B.x, z0 = B.z;
    B.x += sx; B.z += sz;
    if (wayOn && apartOn && AP && here > 0 && L.length && (here < 1.6 || (running && D.AirWay.on(B))) && (running || (B.go && e > 1.5))) { D.AirWay.part(B, L, dt, M, running, F, Q); sx = B.x - x0; sz = B.z - z0; }
    if (wayOn && here < 1 && L.length && (sx || sz)) { D.AirWay.slide(B, L, x0, z0); sx = B.x - x0; sz = B.z - z0; }
    B.sp = hyp(sx, sz) / dt;

    // Held up too long: settle where he is, or squeeze through.
    if (!running && B.go) {
      B.stuck += dt;
      if (B.stuck > 2.5 + e / (3 * K)) {
        B.stuck = 0;
        if (here > SKIN) { B.tx = B.x; B.tz = B.z; B.home = false; B.held = true; B.calm = -4; B.go = false; if (AP) { AP.stood = false; AP.look = 0; } }
        else B.soft = 1.2;
      }
    }
    B.rest = !running && !B.go && here > 1.2 && !danger && !B.vx && !B.vz;
    B.ox = B.x - hx; B.oz = B.z - hz;
    const far = hyp(B.ox, B.oz);
    B.coast = running && here > 1.2 && !danger && far < LEASH - 0.5 && !rounded;
    if (wayOn && far > LEASH && B.soft <= 0 && D.AirWay.hold(B, far, L, hx, hz)) B.coast = false;
    else if (far > LEASH) {
      if (B.soft <= 0) { B.soft = 0.8; B.lane = 0; B.held = false; B.keep = 0; B.wait = 0.3; }
      if (far > LEASH + 2.5) { const f = (far - 3 * K * dt) / far; B.ox *= f; B.oz *= f; B.x = hx + B.ox; B.z = hz + B.oz; }
    } else if (B.soft > 0 && far < ROAM - 1 && here > PAD) B.soft = 0;
  }

  const near = [], mates = new Float64Array(8);
  const stats = { squads: 0, men: 0 };

  /**
   * Advance the men of squad Q (of crowd C) and set each one's dx, dz.
   * F: the field of stones, if any.
   */
  function squad(C, Q, dt, F, far) {
    if (stale) gather();
    slack = far ? 1.6 : 1;
    const men = Q.men, cnt = men.length;
    const fresh = !Q.berth || frameNo - Q.berth > 8;
    Q.berth = frameNo;
    if (dt > 0) lag = Math.min(dt, 0.05);
    const sp = Q.run ? hyp(Q.vx, Q.vz) : 0, running = sp > 1.2;
    const vx = running ? Q.vx : 0, vz = running ? Q.vz : 0;
    around(Q.x + vx * 0.5, Q.z + vz * 0.5, ROAM + 4 + sp * 0.6, near);
    Q.berthNear = near.length > 0;
    if (fresh) Q.sh = false;
    let any = near.length > 0 || !!Q.sh;
    const AP = D.AirApart || null;
    apartOn = !!AP && AP.live();
    wayOn = !!D.AirWay && D.AirWay.live();
    if (AP && AP.squad(C, Q, vx, vz, running, fresh)) any = true;
    if (!any) for (let i = 0; i < cnt; i++) if (men[i].b && men[i].b.on) { any = true; break; }
    if (!any) {
      for (let i = 0; i < cnt; i++) { const P = men[i]; P.dx = P.dz = 0; if (P.b) { P.b.turn = 0; P.b.go = false; P.b.ox = P.b.oz = 0; P.b.face = null; } }
      Q.adrift = false;
      return;
    }
    stats.squads++;
    const S = C.fight && C.fight.Q === Q ? C.fight : null;
    const close = roomIn(near, Q.x, Q.z, false, 5) < 5, way = running ? yawOf(vx, vz) : 0;
    let adrift = false;
    // Men first seen spread out a little (js/fp/airfight.js) after they are placed here.
    const spread = fresh && !S && cnt > 1 && D.AirFight && D.AirFight.logic ? (C.s || 1.3) * 0.42 : 0;
    let cx = 0, cz = 0;
    if (spread) for (let i = 0; i < cnt; i++) { cx += men[i].ox / cnt; cz += men[i].oz / cnt; }
    for (let i = 0; i < cnt; i++) {
      const P = men[i], M = S ? S.men[i] : null;
      const B = P.b || (P.b = man((P.id || 1) + i * 7));
      B.q = Q;
      if (AP) { B.ap = P.ap || null; apartB = B; }
      let hx = Q.x + P.ox + (M ? M.ex : 0) + (P.w ? P.w.ox : 0), hz = Q.z + P.oz + (M ? M.ez : 0) + (P.w ? P.w.oz : 0);
      if (spread) { const dx = P.ox - cx, dz = P.oz - cz, l = hyp(dx, dz) || 1; hx += (dx / l) * spread; hz += (dz / l) * spread; }
      if (M || !fresh) B.guess = false;
      if (fresh) { B.guess = spread > 0; B.gx = hx - Q.x - P.ox - (P.w ? P.w.ox : 0); B.gz = hz - Q.z - P.oz - (P.w ? P.w.oz : 0); }
      if (!B.on && !fresh) {
        if (B.wy) D.AirWay.forget(B);
        B.x = hx; B.z = hz; B.ox = B.oz = 0; B.vx = vx; B.vz = vz; B.held = false; B.running = running; B.lane = 0; B.home = true; B.go = false; B.soft = 0; B.turn = 0; B.keep = 0; B.wait = 0; B.seen = true; B.guess = false; B.rest = false; B.coast = false;
        if (running) { B.fx = vx / sp; B.fz = vz / sp; }
      }
      B.on = true;
      // While nothing calls him away he keeps to his place exactly.
      const held = !fresh && Q.sh && !!M && !!M.sh && !!D.AirShock && D.AirShock.hold(B, near, hx, hz, vx, vz, sp, running, dt, M, Q);
      B.sh = held;
      if (held && B.wy && B.wy.on) D.AirWay.forget(B);
      let idle = !held && !fresh && !B.go && B.home && B.ox === 0 && B.oz === 0;
      if (idle) {
        B.x = hx; B.z = hz; B.vx = vx; B.vz = vz; B.sp = sp; B.keep = 0;
        B.wait -= dt;
        let planned = false;
        if (B.wait <= 0 || running !== B.running) {
          B.wait = (running ? 0.18 : 0.25) * slack;
          plan(B, near, hx, hz, vx, vz, sp, running, mates, i, F, Q, M);
          planned = true;
          if (!B.home || (wayOn && B.jam && running)) idle = false;
        }
        if (idle && close && roomIn(near, hx, hz, false, 1) < SKIN) { idle = false; B.wait = 0; }
        const woke = idle && apartOn && B.ap && (running ? D.AirApart.wake(P, B, hx, hz, vx, vz, true, dt, M) : D.AirApart.stand(P, B, near, hx, hz, dt, F, Q, M));
        if (woke) idle = false;
        // He sets off from where he stood a frame ago.
        if (!idle) {
          B.x = hx - vx * dt; B.z = hz - vz * dt; B.coast = false; B.rest = false;
          if (planned) B.wait += dt;
        }
      }
      if (!idle && !held) {
        stats.men++;
        step(B, near, hx, hz, vx, vz, sp, running, dt, fresh, mates, i, F, Q, M);
        if (!fresh && B.home && !B.go && !(B.ap && running && (B.ap.x || B.ap.z || B.ap.want)) && !(wayOn && D.AirWay.on(B))) {
          const far = hyp(B.ox, B.oz);
          if (far < 0.05) { B.ox = B.oz = 0; B.x = hx; B.z = hz; }
          else if (!running && far < 0.2 && dt > 0) { const k = Math.max(0, 1 - (0.8 * dt) / far); B.ox *= k; B.oz *= k; B.x = hx + B.ox; B.z = hz + B.oz; }
          // Close the last stretch back into place.
          else if (!running && far < 1 && dt > 0) { if (Q.aim > 0 && roomIn(near, B.x, B.z, false, 5) < 5) { B.home = false; B.held = true; B.tx = B.x; B.tz = B.z; B.calm = 0; } else { B.go = true; B.stuck = 0; B.hurry = false; } }
        }
        if (fresh && B.home && Math.abs(B.ox) + Math.abs(B.oz) < 1e-6) { B.ox = B.oz = 0; B.guess = false; }
      }
      if (AP && B.ap) { if (idle || held) B.apx = B.apz = 0; D.AirApart.end(P, B, hx, hz, vx, vz, running, dt, M); }
      // Face the way he goes.
      let turn = 0;
      B.face = null;
      if (held) turn = 0;
      else if ((B.sp > 1.2 || (B.go && B.sp > 0.4)) && !idle) {
        if (running) {
          const yaw = AP && B.ap ? yawOf(B.vx + B.apx, B.vz + B.apz) : yawOf(B.vx, B.vz);
          turn = wrap(yaw - way);
          B.face = wrap(yaw + (C.men && C.men[i] ? (C.men[i].yaw || 0) * 0.3 : 0));
        } else if (B.go || B.sp > 2) { B.face = AP && B.ap ? yawOf(B.vx + B.apx, B.vz + B.apz) : yawOf(B.vx, B.vz); turn = wrap(B.face - P.yaw); }
      } else if (B.go) {
        turn = wrap(yawOf(B.wx, B.wz) - P.yaw);
        B.face = wrap(P.yaw + turn);
      }
      if (fresh) B.turn = 0;
      else if (dt > 0 && (turn || B.turn)) {
        const d = wrap(turn - B.turn), lim = Math.min(11, Math.abs(d) * 12 + 1) * dt;
        B.turn = wrap(B.turn + clamp(d, -lim, lim));
        if (!turn && Math.abs(B.turn) < 0.01) B.turn = 0;
      }
      if (!running && B.go) P.step = 1;
      P.dx = B.ox; P.dz = B.oz;
      if (B.ox || B.oz) adrift = true;
      const mx = running ? hx - B.fz * B.lane + (AP && B.ap ? B.ap.x : 0) : B.home ? hx : B.tx, mz = running ? hz + B.fx * B.lane + (AP && B.ap ? B.ap.z : 0) : B.home ? hz : B.tz;
      if (i < 4) { mates[i * 2] = mx; mates[i * 2 + 1] = mz; }
      note(B, mx, mz);
      if (!near.length && !held && B.ox === 0 && B.oz === 0 && !B.go && B.turn === 0 && !(B.ap && B.ap.want)) { B.on = false; if (B.wy) D.AirWay.forget(B); }
    }
    apartB = null;
    Q.adrift = adrift;
  }

  // ---------- shots at men who have stepped aside ----------
  const shift = { x: 0, z: 0 };
  function shiftOf(v) {
    const C = v && v.obj && v.obj.crowd, Q = C && C.q;
    if (!Q || !Q.adrift || api.off || !Q.berth || (frameNo - Q.berth > 30 && !(C.dead >= 0))) return null;
    const P = Q.men[0], M = C.fight && C.fight.Q === Q ? C.fight.men[0] : null;
    if (!P.b || (!P.b.ox && !P.b.oz)) return null;
    shift.x = P.ox + P.dx + (M ? M.ex + M.sx : 0); shift.z = P.oz + P.dz + (M ? M.ez + M.sz : 0);
    return shift;
  }

  /** The squad whose man has stepped aside, when it is the unit nearest map point (mx, my). */
  function squadAt(mx, my) {
      if (!views || api.off) return null;
      let best = null, bd = 0.3;
      for (const v of views.values()) {
        const u = v.u;
        if (!u || Math.abs(u.x - mx) >= 0.25 || Math.abs(u.y - my) >= 0.25) continue;
        const d = hyp(u.x - mx, u.y - my);
        if (d < bd) { bd = d; best = v; }
      }
      const R = remains || [];
      for (let i = R.length - 1; i >= 0; i--) {
        const r = R[i], u = r.v && r.v.u;
        if (!(r.age < 1) || !u || Math.abs(u.x - mx) >= 0.25 || Math.abs(u.y - my) >= 0.25) continue;
        const d = hyp(u.x - mx, u.y - my);
        if (d < bd) { bd = d; best = r.v; }
      }
      return best && best.info && best.info.infantry && shiftOf(best) ? best : null;
  }

  function room(x, z) {
      if (stale) gather();
      const fx = x / CELL - Math.floor(x / CELL), fz = z / CELL - Math.floor(z / CELL);
      if (fx < 0.21 || fx > 0.79 || fz < 0.21 || fz > 0.79) return roomIn(around(x, z, 5, rocks), x, z, false, 5);
      const q = cell(Math.floor(x / CELL), Math.floor(z / CELL));
      return filled[q] ? roomIn(cells[q], x, z, false, 5, filled[q]) : 5;
  }

  const api = {
    off: false, PAD, ROAM, LEASH, stats, work,
    /** This frame's hulls and wrecks, as view.js keeps them. */
    frame(g, units, left) {
      if (g !== game) { clearHulls(); clearFolk(folk, true); frameNo += 10; }
      game = g; views = units; remains = left; stale = true; unseen = false; later.length = 0;
      frameNo++;
      swapFolk();
      stats.squads = stats.men = 0;
      if (D.AirApart && !api.off) D.AirApart.frame(g, units, left);
      if (D.AirWay) { if (api.off) D.AirWay.clear(); else D.AirWay.frame(g); }
    },
    squad,
    /** A squad first seen waits until this frame's hulls have been set down. True if it was put off. */
    later(v, dt) {
      if (flushing || api.off || !game || v.held || v.aloft || v.fallen) return false;
      const C = v.obj.crowd, Q = C.q;
      if (!C.men || C.dead >= 0 || (Q && Q.berth && frameNo - Q.berth <= 8)) return false;
      if (stale) gather();
      if (!unseen) return false;
      later.push(v, dt);
      return true;
    },
    /** Draw the squads put off. */
    end() {
      if (!later.length) return;
      stale = true; flushing = true;
      try { for (let i = 0; i < later.length; i += 2) D.CmdUnits.draw(later[i], later[i + 1]); } finally { flushing = false; later.length = 0; }
    },
    /** Let go of a squad that another view now draws. */
    drop(Q) {
      Q.berth = 0; Q.adrift = false; Q.sh = false;
      for (let i = 0; i < Q.men.length; i++) {
        const P = Q.men[i], B = P.b;
        if (P.ap) { P.ap.gone = true; P.ap = null; }
        if (!B) continue;
        if (B.wy) D.AirWay.forget(B);
        P.dx -= B.ox; P.dz -= B.oz; P.b = null; P.step = 0;
      }
    },
    /** Whether hulls are known, so that `room` may be asked. */
    live: () => !!game && !api.off,
    /** Room about (x, z) clear of drawn hulls and wrecks. */
    room,
    /** What js/fp/airshock.js borrows to find room for thrown men. */
    kit: { about: (x, z, R, out) => { if (stale) gather(); return around(x, z, R, out); }, gap, room: roomIn, open, folk: gatherFolk, crowd: crowdAt, enters, pace: () => pace },
    /** How dearly a way round a stone that leads into a hull is to be paid for. */
    stoneCost(x, z, fx, fz) {
      let k = 0;
      if (stale) gather();
      const e = fx || fz ? 3 : 1;
      if (e > 1) {
        const ax = Math.min(x, x + fx * 5) - SKIN - 0.01, bx = Math.max(x, x + fx * 5) + SKIN + 0.01, az = Math.min(z, z + fz * 5) - SKIN - 0.01, bz = Math.max(z, z + fz * 5) + SKIN + 0.01;
        around((ax + bx) / 2, (az + bz) / 2, Math.max(bx - ax, bz - az) / 2, rocks);
        work.scans++;
        if (!rocks.length) return 0;
      }
      for (let i = 0; i < e; i++) {
        const px = x + fx * i * 2.5, pz = z + fz * i * 2.5;
        if (e === 1) { around(px, pz, SKIN, rocks); work.scans++; }
        const g = roomIn(rocks, px, pz, false, SKIN);
        if (g < SKIN) k += 4 + (SKIN - g) * 2;
      }
      return k;
    },
    /** Keep a man first seen where he was put, once his squad has spread out. */
    spread(P, ex, ez) {
      const B = P.b;
      if (!B || !B.guess) return;
      B.guess = false;
      const dx = B.gx - ex, dz = B.gz - ez;
      B.ox += dx; B.oz += dz; P.dx += dx; P.dz += dz;
      if (B.ox || B.oz) B.q.adrift = true;
    },
    /** Keep a man first seen clear of hulls, once he has been put clear of a stone. */
    placed(P, ox, oz) {
      const B = P.b, W2 = P.w, rx = W2.ox - ox, rz = W2.oz - oz;
      if (!rx && !rz) return;
      if (roomIn(around(B.x + rx, B.z + rz, SKIN, rocks), B.x + rx, B.z + rz, false, SKIN) < SKIN && roomIn(around(B.x, B.z, SKIN, rocks), B.x, B.z, false, SKIN) >= SKIN) {
        W2.ox = ox; W2.oz = oz; W2.tx = ox; W2.tz = oz; W2.wait = 0; W2.held = false;
        return;
      }
      B.x += rx; B.z += rz;
      if (!B.home && !B.running) { B.tx += rx; B.tz += rz; }
    },
    /** Share one stride between keeping clear of hulls and of stones. */
    settle(P, ox, oz, dt, R) {
      const B = P.b, W2 = P.w, rx = W2.ox - ox, rz = W2.oz - oz;
      if (!rx && !rz) return;
      const bx = B.vx * dt, bz = B.vz * dt, l = hyp(bx + rx, bz + rz), most = Math.max(hyp(rx, rz), hyp(bx, bz), 10 * pace * dt);
      if (l > most) {
        const k = most / l, ex = (bx + rx) * k - rx, ez = (bz + rz) * k - rz;
        B.x += ex - bx; B.z += ez - bz; B.ox += ex - bx; B.oz += ez - bz;
        P.dx = B.ox; P.dz = B.oz;
        if (B.ox || B.oz) B.q.adrift = true;
      }
      // The stone's way round led into a hull: let the hull have its say.
      const x = B.x + rx, z = B.z + rz;
      if (B.soft <= 0 && B.q.berthNear && roomIn(around(x, z, SKIN, rocks), x, z, false, SKIN) < SKIN && roomIn(around(B.x, B.z, SKIN, rocks), B.x, B.z, false, SKIN) >= SKIN && D.FPDetour.room(R, B.x, B.z, 1) > 0) {
        W2.ox = ox; W2.oz = oz; W2.vx = W2.vz = 0; W2.wait = 0; W2.held = false;
        return;
      }
      B.x = x; B.z = z;
    },
    /** The shift from a squad's place to where its first man is drawn, or null. Shared; read at once. */
    shiftOf,
    /** The same for a shot landing at map point (mx, my), when it is a squad that stands there. */
    shotAt(mx, my) { const v = squadAt(mx, my); return v ? shiftOf(v) : null; },
    squadAt,
    /** For tests: plain hulls { x, z, h, sp, type, wreck }. */
    set(list, left) {
      game = game || { units: [] }; stale = false; unseen = false; frameNo++; swapFolk(); clearHulls();
      if (D.AirApart) D.AirApart.frame(game, views, left || remains);
      if (D.AirWay) D.AirWay.frame(game);
      for (const h of list) add(h.x, h.z, h.h || 0, h.sp || 0, h.type || 'combatTank', h, h.wreck);
    },
    leave() { later.length = 0; clearHulls(); clearFolk(folk, true); clearFolk(folkWas, true); folkNear.length = 0; laneStones.length = spotStones.length = 0; game = views = remains = null; stale = false; frameNo += 10; apartOn = apartG = false; apartB = null; if (D.AirApart) D.AirApart.clear(); wayOn = false; if (D.AirWay) D.AirWay.leave(); },
    count: () => { if (stale) gather(); return n; },
  };

  // Hulls are gathered with the traffic of the flight, before any unit is drawn.
  if (D.AirTraffic && D.AirTraffic.frame) {
    const was = D.AirTraffic.frame;
    D.AirTraffic.frame = function (g, units, left) { api.frame(g, units, left); return was.apply(this, arguments); };
    const drove = D.AirTraffic.step;
    D.AirTraffic.step = function (u, s) {
      const isNew = !s.lane;
      const out = drove.apply(this, arguments);
      s.berth = frameNo;
      if (isNew && unseen && s.lane) stale = true;
      else if (s.airFore > 0) stale = true;
      return out;
    };
  }
  D.AirBerth = api;
})(typeof window !== 'undefined' ? window : globalThis);
