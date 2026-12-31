/* global Dune2 */
/**
 * Keeps men on foot out of the stones drawn in the 3D views.
 *
 * `read` is the one adapter that knows where stones come from: the boulders and loose
 * stones laid with the ground terrain, the larger stones of the ground scatter, and the
 * broken rock of the command terrain, which the ornithopter's view shares. Everything
 * else works on plain ellipses in a grid. Presentation only: nothing here touches the
 * simulation.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 8;
  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Sizes in meters for each way of drawing men. `low` is the least height of a stone
  // worth going round, `pad` the room a man keeps from it, `roam` how far he strays.
  const KINDS = {
    ground: { low: 0.17, pad: 0.32, rest: 0.5, roam: 3.2, look: 0.75, back: 0.5, speed: 4.5, apart: 0.9 },
    air: { low: 0.3, pad: 0.45, rest: 0.6, roam: 6, look: 0.8, back: 0.55, speed: 5.5, apart: 1.1 },
    command: { low: 0.6, pad: 0.9, rest: 1.1, roam: 8, look: 0.8, back: 0.55, speed: 8, apart: 2.2 },
  };

  // ---------- the field of stones ----------

  /** An ellipse on the ground: half length `a` along (c, s), half breadth `b` across. */
  function stone(x, z, a, b, c, s, h, src) {
    a = Math.max(a, 0.05); b = Math.max(b, 0.05);
    return { x, z, a, b, c, s, h, r: Math.max(a, b), src: src || null, mark: 0, off: false };
  }

  /** Roughly how far (x, z) lies outside the stone; negative inside. */
  function gap(S, x, z) {
    const dx = x - S.x, dz = z - S.z;
    const u = (dx * S.c + dz * S.s) / S.a, v = (dz * S.c - dx * S.s) / S.b;
    const q = Math.sqrt(u * u + v * v);
    if (q < 1e-4) return -Math.min(S.a, S.b);
    return ((q - 1) * Math.sqrt(dx * dx + dz * dz)) / q;
  }
  /** Half the stone's breadth measured along unit (ux, uz). */
  function span(S, ux, uz) {
    const u = (ux * S.c + uz * S.s) * S.a, v = (uz * S.c - ux * S.s) * S.b;
    return Math.sqrt(u * u + v * v);
  }
  const gone = (S) => S.off || (S.src !== null && S.src.gone === true);

  function field(kind, list) {
    const K = typeof kind === 'string' ? KINDS[kind] : kind;
    const F = { K, cells: new Map(), count: 0, stamp: 0, fill: null, filled: null, floor: null, version: 0 };
    F.add = (S) => {
      F.count++;
      const R = S.r;
      for (let j = Math.floor((S.z - R) / CELL); j <= Math.floor((S.z + R) / CELL); j++) for (let i = Math.floor((S.x - R) / CELL); i <= Math.floor((S.x + R) / CELL); i++) {
        const k = i * 4096 + j, L = F.cells.get(k);
        if (L) L.push(S); else F.cells.set(k, [S]);
      }
      return S;
    };
    /** Stones that may touch the square of half side R about (x, z). */
    F.near = (x, z, R, out) => {
      out.length = 0;
      const i0 = Math.floor((x - R) / CELL), i1 = Math.floor((x + R) / CELL), j0 = Math.floor((z - R) / CELL), j1 = Math.floor((z + R) / CELL);
      const mark = ++F.stamp;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = i * 4096 + j;
        if (F.fill && !F.filled.has(k)) { F.filled.add(k); F.fill(i, j); }
        const L = F.cells.get(k);
        if (!L) continue;
        for (let n = 0; n < L.length; n++) {
          const S = L[n];
          if (S.mark === mark) continue;
          S.mark = mark;
          if (Math.abs(S.x - x) > R + S.r || Math.abs(S.z - z) > R + S.r || gone(S) || (F.swept && F.swept(S))) continue;
          out.push(S);
        }
      }
      return out;
    };
    if (list) for (const S of list) F.add(S.r ? S : stone(S.x, S.z, S.a, S.b === undefined ? S.a : S.b, Math.cos(S.yaw || 0), Math.sin(S.yaw || 0), S.h || 1, S.src));
    return F;
  }

  /** The stones about a squad, gathered again only once it has moved on. */
  function about(F, C, x, z, R) {
    if (C.F !== F || C.ver !== F.version || R > C.R || Math.abs(x - C.x) + Math.abs(z - C.z) > C.slack) {
      C.F = F; C.ver = F.version; C.x = x; C.z = z; C.slack = 2.5; C.R = R + 1;
      C.L = F.near(x, z, C.R + C.slack, C.L || []);
    }
    return C.L;
  }

  /** Least room about (x, z) among the stones in L. */
  function room(L, x, z, most = 9) {
    let m = most;
    for (let i = 0; i < L.length; i++) {
      const S = L[i], dx = x - S.x, dz = z - S.z, R = S.r + m;
      if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const g = gap(S, x, z);
      if (g < m) m = g;
    }
    return m;
  }
  const blocked = (L, x, z, pad) => room(L, x, z, pad) < pad;

  /** Whether a straight walk between two points stays clear. */
  function clear(L, x0, z0, x1, z1, pad) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / Math.max(0.25, pad)));
    for (let i = 1; i <= n; i++) if (blocked(L, x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n, pad)) return false;
    return true;
  }

  // ---------- one man's way round ----------

  function walker(seed = 0) {
    return { ox: 0, oz: 0, vx: 0, vz: 0, tx: 0, tz: 0, lane: 0, fx: 0, fz: 0, going: false, wait: (seed % 7) * 0.01, held: false, hx: 0, hz: 0, rx: 0, rz: 0, ver: -1, soft: 0, lean: seed % 2 ? 1 : -1, y: null };
  }
  function reset(W) { W.ox = W.oz = W.vx = W.vz = W.tx = W.tz = W.lane = 0; W.held = W.going = false; W.wait = 0; W.soft = 0; W.y = null; W.stuck = 0; }

  const lo = new Float64Array(64), hi = new Float64Array(64), t0s = new Float64Array(64), t1s = new Float64Array(64);

  /**
   * The lane to run in: the sideways shift from his place that keeps clear of the
   * stones just ahead. Returns NaN when every lane in reach is shut.
   */
  function lane(F, W, L, hx, hz, fx, fz, pace, cur, mates, nm) {
    const K = F.K, nx = -fz, nz = fx, pad = K.pad * 1.15;
    const ahead = clamp(pace * K.look, K.roam * 0.8, K.roam * 2.4), behind = clamp(pace * K.back * 0.6, pad, K.roam);
    let n = 0, hit = false;
    for (let i = 0; i < L.length && n < 64; i++) {
      const S = L[i], dx = S.x - hx, dz = S.z - hz;
      const t = dx * fx + dz * fz, E = span(S, fx, fz) + pad;
      if (t - E > ahead || t + E < -behind) continue;
      const l = dx * nx + dz * nz, B = span(S, nx, nz) + pad;
      if (l - B > K.roam || l + B < -K.roam) continue;
      lo[n] = l - B; hi[n] = l + B; t0s[n] = t - E; t1s[n] = t + E; n++;
      if (l - B < 0 && l + B > 0) hit = true;
    }
    if (!hit && Math.abs(cur) < 1e-3) return 0;
    for (let i = 0; i < nm && n < 64; i++) {
      const dx = mates[i * 2] - hx, dz = mates[i * 2 + 1] - hz, t = dx * fx + dz * fz;
      if (Math.abs(t) > K.apart) continue;
      const l = dx * nx + dz * nz;
      lo[n] = l - K.apart * 0.8; hi[n] = l + K.apart * 0.8; t0s[n] = 0; t1s[n] = 0; n++;
    }
    const stonesN = n;
    // Try the whole stretch first, then shorter ones, so a crowded field still lets him through.
    for (let pass = 0; pass < 3; pass++) {
      const reach = pass === 0 ? ahead : pass === 1 ? ahead * 0.5 : pad * 2, tail = pass === 0 ? behind : 0;
      let best = NaN, cost = 1e9;
      for (let c = -1; c < stonesN * 2; c++) {
        const o = c < 0 ? 0 : c & 1 ? hi[c >> 1] + 0.02 : lo[c >> 1] - 0.02;
        if (Math.abs(o) > K.roam) continue;
        // Prefer staying near his place and in the lane he has taken.
        let k = Math.abs(o) + Math.abs(o - cur) * 0.9 + (o * W.lean < 0 ? 0.01 : 0);
        if (o * cur < 0 && Math.abs(cur) > 0.1) k += K.roam * 0.25;
        if (k >= cost) continue;
        let free = true;
        for (let i = 0; i < stonesN; i++) {
          if (t0s[i] > reach || t1s[i] < -tail) continue;
          if (o > lo[i] && o < hi[i]) { free = false; break; }
        }
        if (free && W.hull) { k += W.hull(hx + nx * o, hz + nz * o, fx, fz); if (k >= cost) continue; }
        if (free) (cost = k), (best = o);
      }
      if (best === best) return best;
    }
    return NaN;
  }

  /** The nearest clear spot to stand on about (hx, hz). Leaves it in W.rx, W.rz. */
  function spot(F, W, L, hx, hz, px, pz, mates, nm) {
    const K = F.K;
    const taken = (x, z) => { for (let i = 0; i < nm; i++) if (hyp(mates[i * 2] - x, mates[i * 2 + 1] - z) < K.apart) return true; return false; };
    W.rx = hx; W.rz = hz;
    if (!blocked(L, hx, hz, K.rest * 0.85)) return true;
    let best = 1e9, found = false, roomiest = room(L, hx, hz, K.rest), bx = hx, bz = hz;
    const N = 16, stepR = K.roam / 8;
    for (let ring = 1; ring <= 8; ring++) {
      const r = ring * stepR;
      if (found && r > best) break;
      for (let i = 0; i < N; i++) {
        const a = ((i + (ring & 1) * 0.5) / N) * 6.2832, x = hx + Math.cos(a) * r, z = hz + Math.sin(a) * r;
        const g = room(L, x, z, K.rest);
        if (g < K.rest || taken(x, z)) {
          if (!found && g > roomiest + 0.05 && !taken(x, z)) (roomiest = g), (bx = x), (bz = z);
          continue;
        }
        // A spot on the side he already stands on is cheaper than one across the stone.
        const k = r + hyp(x - px, z - pz) * 0.6 + (W.hull ? W.hull(x, z, 0, 0) : 0);
        if (k < best) (best = k), (W.rx = x), (W.rz = z), (found = true);
      }
    }
    if (!found) (W.rx = bx), (W.rz = bz);
    return found;
  }

  /**
   * Advance one man whose place is (hx, hz) and whose squad moves at (vx, vz).
   * `mates` holds x, z pairs of squadmates already placed. W.ox, W.oz is his shift.
   */
  function step(F, W, L, hx, hz, vx, vz, dt, fresh, mates, nm) {
    const K = F.K, pace = hyp(vx, vz);
    const going = pace > (W.going ? 1.2 : 2.2);
    if (!L.length && !W.ox && !W.oz && !W.tx && !W.tz) { W.held = false; W.going = going; W.lane = 0; W.soft = 0; return W; }
    // Settled at rest, or running in his own lane until the next look ahead.
    if (!fresh && !W.ox && !W.oz && !W.tx && !W.tz && going === W.going && W.soft <= 0) {
      if (going) { if ((W.wait -= dt) > 0 && (vx * W.fx + vz * W.fz) / pace >= 0.97) return W; W.wait += dt; }
      else if (W.held && W.ver === F.version && Math.abs(hx - W.hx) + Math.abs(hz - W.hz) <= K.pad * 0.5) return W;
    }
    W.wait -= dt;
    if (going) {
      const fx = vx / pace, fz = vz / pace;
      const turned = !W.going || fx * W.fx + fz * W.fz < 0.97;
      if (W.wait <= 0 || turned || fresh) {
        W.wait = 0.08; W.fx = fx; W.fz = fz; W.held = false;
        const cur = -W.ox * fz + W.oz * fx, was = W.going ? -W.tx * fz + W.tz * fx : cur;
        let o = lane(F, W, L, hx, hz, fx, fz, pace, W.going ? was : cur, mates, nm || 0);
        if (o !== o) { o = clamp(cur, -K.roam, K.roam) * 0.7; W.soft = 0.6; }
        W.lane = o;
      }
      W.tx = -W.fz * W.lane; W.tz = W.fx * W.lane;
    } else {
      if (W.going || !W.held || W.ver !== F.version || Math.abs(hx - W.hx) + Math.abs(hz - W.hz) > K.pad * 0.5) {
        const px = hx + W.ox, pz = hz + W.oz;
        // Keep the spot he has while it still serves, so shuffles do not send him back and forth.
        const keep = W.held && W.ver === F.version && (W.rx !== W.hx || W.rz !== W.hz) && blocked(L, hx, hz, K.rest * 1.1) && hyp(W.rx - hx, W.rz - hz) < K.roam * 1.2 && !blocked(L, W.rx, W.rz, K.pad);
        if ((!keep || (W.hull && W.hull(W.rx, W.rz, 0, 0) > 0)) && !spot(F, W, L, hx, hz, px, pz, mates, nm || 0)) W.soft = 1;
        W.held = true; W.hx = hx; W.hz = hz; W.ver = F.version;
      }
      const still = W.rx === W.hx && W.rz === W.hz;
      W.tx = still ? 0 : W.rx - hx; W.tz = still ? 0 : W.rz - hz;
      W.lane = 0;
    }
    W.going = going;
    if (fresh) { W.ox = W.tx; W.oz = W.tz; W.vx = W.vz = 0; return W; }
    if (dt <= 0) return W;
    W.soft = Math.max(0, W.soft - dt);

    const ex = W.tx - W.ox, ez = W.tz - W.oz, e = hyp(ex, ez);
    const top = going ? Math.max(K.speed * 0.6, Math.min(K.speed * 1.6, pace * 0.75)) : K.speed * 0.7;
    const want = Math.min(top, e * (going ? 4 : 3) + (e > 0.01 ? 0.15 : 0));
    let ax = (e > 1e-6 ? (ex / e) * want : 0) - W.vx, az = (e > 1e-6 ? (ez / e) * want : 0) - W.vz;
    const a = hyp(ax, az), lim = K.speed * 6 * dt;
    if (a > lim) (ax *= lim / a), (az *= lim / a);
    W.vx += ax; W.vz += az;
    let sx = W.vx * dt, sz = W.vz * dt;
    if (e < 0.03 && hyp(W.vx, W.vz) < 0.6) { W.ox = W.tx; W.oz = W.tz; W.vx = W.vz = 0; }
    else { W.ox += sx; W.oz += sz; }

    // Held up on the way to a resting spot: stay where he is if that is clear, else squeeze through.
    if (!going && e > 0.1) {
      W.stuck = (W.stuck || 0) + dt;
      if (W.stuck > 1.2 + e / top) {
        W.stuck = 0;
        if (!blocked(L, hx + W.ox, hz + W.oz, K.pad * 0.6)) { W.rx = hx + W.ox; W.rz = hz + W.oz; W.tx = W.ox; W.tz = W.oz; W.vx = W.vz = 0; }
        else W.soft = 1.5;
      }
    } else W.stuck = 0;

    // Stones are solid: slide round their rims rather than cut across.
    if (W.soft <= 0 && L.length && (going || e > 0.03)) {
      let x = hx + W.ox, z = hz + W.oz, moved = false;
      const skin = K.pad * 0.8;
      for (let i = 0; i < L.length; i++) {
        const S = L[i], dx = x - S.x, dz = z - S.z, R = S.r + skin;
        if (dx > R || dx < -R || dz > R || dz < -R) continue;
        const g = gap(S, dx + S.x, dz + S.z);
        if (g >= skin) continue;
        let d = hyp(dx, dz), ux, uz;
        if (d < 1e-3) (ux = W.lean), (uz = 0); else (ux = dx / d), (uz = dz / d);
        if (!going && e > 0.05) {
          // Round the rim toward his spot.
          let sx2 = -uz, sz2 = ux;
          if (sx2 * ex + sz2 * ez < 0) (sx2 = -sx2), (sz2 = -sz2);
          ux += sx2 * 0.8; uz += sz2 * 0.8; d = hyp(ux, uz); ux /= d; uz /= d;
        } else if (going) {
          // Head on, bear away to the side of his lane.
          const into = -(ux * W.fx + uz * W.fz);
          if (into > 0.5) {
            const side = (-W.tx * W.fz + W.tz * W.fx) - (-W.ox * W.fz + W.oz * W.fx);
            const sg = Math.abs(side) > 0.05 ? Math.sign(side) : -ux * W.fz + uz * W.fx >= 0 ? 1 : -1;
            ux += -W.fz * sg * into; uz += W.fx * sg * into;
            d = hyp(ux, uz); ux /= d; uz /= d;
          }
        }
        x += ux * (skin - g); z += uz * (skin - g); moved = true;
      }
      if (moved) {
        let cx = x - hx - W.ox, cz = z - hz - W.oz;
        const cd = hyp(cx, cz), cap = Math.max(K.speed, pace * 0.9) * dt;
        if (cd > cap) (cx *= cap / cd), (cz *= cap / cd);
        W.ox += cx; W.oz += cz;
      }
    }
    const far = hyp(W.ox, W.oz), most = K.roam * 1.4;
    if (far > most) { W.ox *= most / far; W.oz *= most / far; W.soft = 0.8; }
    return W;
  }

  // ---------- the adapter: where stones are drawn ----------

  /** Fit an ellipse to the part of a drawn stone that stands above `cut`. */
  function fit(P, i0, i1, base, cut, c, s, src) {
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, top = -1e9;
    for (let i = i0; i < i1; i += 3) {
      const y = P[i + 1] - base;
      if (y > top) top = y;
      if (y < cut) continue;
      const u = P[i] * c + P[i + 2] * s, v = P[i + 2] * c - P[i] * s;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    if (u1 < u0) return null;
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
    return stone(u * c - v * s, v * c + u * s, (u1 - u0) / 2, (v1 - v0) / 2, c, s, top, src);
  }

  /** Stones laid with the ground terrain, and the larger ones scattered round the camera. */
  function readGround(terrain, game) {
    const F = field('ground'), K = F.K, meshes = [];
    for (const o of terrain.group.children) {
      if (o.name !== 'boulders' || !o.geometry || !o.geometry.attributes.position) continue;
      const P = o.geometry.attributes.position.array, seat = o.geometry.attributes.seat;
      if (o.isInstancedMesh) {
        const m = o.instanceMatrix.array, M = { o, ver: o.instanceMatrix.version, list: [] };
        meshes.push(M);
        for (let n = 0; n < o.count; n++) {
          const k = n * 16;
          if (m[k] === 0 && m[k + 5] === 0) { M.lost = true; continue; }
          const sc = Math.hypot(m[k], m[k + 1], m[k + 2]);
          if (sc < K.low) continue;
          const B = scratch(P.length);
          for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) B[i + a] = m[k + a] * P[i] + m[k + 4 + a] * P[i + 1] + m[k + 8 + a] * P[i + 2] + m[k + 12 + a];
          const hl = Math.hypot(m[k], m[k + 2]) || 1;
          const S = fit(B, 0, P.length, terrain.heightAt(m[k + 12], m[k + 14]), K.low * 0.5, m[k] / hl, m[k + 2] / hl);
          if (S && S.h >= K.low) { S.k = k; if (seat) S.at = [m[k + 12], m[k + 14], seat.array[n * 4 + 3] * 1.1]; M.list.push(F.add(S)); }
        }
      } else if (seat && seat.itemSize === 4) {
        // Boulders along the cliffs share one mesh; each run of one size and seed is one boulder.
        const A = seat.array, B = o.geometry.attributes.seat2 ? o.geometry.attributes.seat2.array : A, n = P.length / 3;
        for (let i = 0; i < n;) {
          let j = i + 1;
          while (j < n && A[j * 4 + 1] === A[i * 4 + 1] && B[j * 4 + 2] === B[i * 4 + 2]) j++;
          let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, top = 0;
          for (let q = i; q < j; q++) {
            if (A[q * 4] > top) top = A[q * 4];
            if (A[q * 4] < 0.1) continue;
            const x = P[q * 3], z = P[q * 3 + 2];
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
          }
          if (x1 > x0) F.add(stone((x0 + x1) / 2, (z0 + z1) / 2, ((x1 - x0) / 2) * 0.92, ((z1 - z0) / 2) * 0.92, 1, 0, top));
          i = j;
        }
      }
    }
    const Sc = D.FPScatter, geo = terrain.mesh && terrain.mesh.geometry;
    if (Sc && Sc.scatterCell && Sc.reader && geo && geo.parameters && geo.attributes.layers && Sc.CELL === CELL) {
      const G = Sc.reader(terrain);
      F.filled = new Set();
      F.fill = (i, j) => {
        if (i < 0 || j < 0 || i * CELL > G.W || j * CELL > G.H) return;
        const bs = (game && game.buildings) || [];
        const shut = (x, z, r) => bs.some((b) => Math.abs(x - (b.tileX + b.tileW / 2) * 10) < b.tileW * 5 + 0.3 + r && Math.abs(z - (b.tileY + b.tileH / 2) * 10) < b.tileH * 5 + 0.3 + r);
        const c = Sc.scatterCell(G, i, j, bs.length ? shut : null);
        for (let q = 0; q < c.length; q += Sc.STRIDE) {
          const r = c[q + 3], h = r * c[q + 6];
          if (h >= K.low) F.add(stone(c[q], c[q + 2], r * 0.95, r * c[q + 5] * 0.95, Math.cos(c[q + 4]), Math.sin(c[q + 4]), h)).at = [c[q], c[q + 2], r];
        }
      };
    }
    /** Follow stones cleared for buildings. False when the whole set must be read again. */
    let sweptV = -1;
    if (D.FPYard) F.swept = (S) => !!S.at && D.FPYard.cleared(S.at[0], S.at[1], S.at[2], terrain);
    F.check = () => {
      if (D.FPYard && sweptV !== D.FPYard.stones) { sweptV = D.FPYard.stones; F.version++; }
      let n = 0;
      for (const o of terrain.group.children) if (o.name === 'boulders' && o.isInstancedMesh) { if (!meshes[n] || meshes[n].o !== o) return false; n++; }
      if (n !== meshes.length) return false;
      for (const M of meshes) {
        const im = M.o.instanceMatrix;
        if (im.version === M.ver) continue;
        M.ver = im.version;
        if (M.lost) return false;
        for (const S of M.list) {
          const off = im.array[S.k] === 0 && im.array[S.k + 5] === 0;
          if (S.off && !off) return false;
          S.off = off;
        }
        F.version++;
      }
      return true;
    };
    return F;
  }
  let buf = new Float32Array(0);
  const scratch = (n) => (buf.length < n ? (buf = new Float32Array(n)) : buf);

  /** Tops of the bedrock plates, drawn into tiles of a height map as they are asked for. */
  function floors(plates) {
    const T = 16, R = 0.5, N = T / R, bins = new Map(), tiles = new Map();
    for (const P of plates) {
      for (let j = Math.floor(P.z0 / T); j <= Math.floor(P.z1 / T); j++) for (let i = Math.floor(P.x0 / T); i <= Math.floor(P.x1 / T); i++) {
        const k = i * 4096 + j, L = bins.get(k);
        if (L) L.push(P); else bins.set(k, [P]);
      }
    }
    function bake(i, j, L) {
      const H = new Float32Array(N * N).fill(-1e9), ox = i * T, oz = j * T;
      for (const P of L) {
        if (P.src.gone) continue;
        const A = P.src.arr;
        for (let o = P.src.start * 3, e = o + P.src.n * 3; o < e; o += 9) {
          const ax = A[o], ay = A[o + 1], az = A[o + 2], bx = A[o + 3], by = A[o + 4], bz = A[o + 5], cx = A[o + 6], cy = A[o + 7], cz = A[o + 8];
          const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
          if (Math.abs(det) < 0.02) continue;
          const a0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / R - 0.5)), a1 = Math.min(N - 1, Math.floor((Math.max(ax, bx, cx) - ox) / R - 0.5));
          const b0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - oz) / R - 0.5)), b1 = Math.min(N - 1, Math.floor((Math.max(az, bz, cz) - oz) / R - 0.5));
          for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
            const x = ox + (a + 0.5) * R, z = oz + (b + 0.5) * R;
            const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det, w = 1 - u - v;
            if (u < -0.02 || v < -0.02 || w < -0.02) continue;
            const y = u * ay + v * by + w * cy, k = b * N + a;
            if (y > H[k]) H[k] = y;
          }
        }
      }
      // Bridge the cracks between plates so feet do not drop into them.
      const B = H.slice();
      for (let b = 1; b < N - 1; b++) for (let a = 1; a < N - 1; a++) {
        const k = b * N + a, y = Math.max(Math.min(H[k - 1], H[k + 1]), Math.min(H[k - N], H[k + N]));
        if (y > B[k]) B[k] = y;
      }
      return B;
    }
    const at = (x, z) => {
      const i = Math.floor(x / T), j = Math.floor(z / T), k = i * 4096 + j;
      let t = tiles.get(k);
      if (t === undefined) { const L = bins.get(k); tiles.set(k, (t = L ? bake(i, j, L) : null)); }
      if (!t) return -1e9;
      return t[Math.min(N - 1, ((z - j * T) / R) | 0) * N + Math.min(N - 1, ((x - i * T) / R) | 0)];
    };
    at.drop = () => tiles.clear();
    return at;
  }

  /** Broken rock of the command terrain. `drop` tells where the flight has buried it. */
  function readCommand(ground, kind, drop) {
    const F = field(kind), K = F.K, props = ground.props || [];
    const U = ground.U && ground.U.uMap && ground.U.uMap.value, W = U ? U.x : 1e9, H = U ? U.y : 1e9;
    // Close up in flight men stand on the bare ground; otherwise on the smoothed ride over it.
    const under = kind === 'air' ? ground.heightAt : ground.rideAt || ground.heightAt;
    const plates = [], grid = new Map();
    for (const P of props) {
      if (!P.arr || P.x < -12 || P.z < -12 || P.x > W + 12 || P.z > H + 12) continue;
      if (drop && drop(P.x, P.z) > 0.05) continue;
      if (P.kind === 1) {
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (let i = P.start * 3, e = i + P.n * 3; i < e; i += 3) {
          const x = P.arr[i], z = P.arr[i + 2];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
        if (x1 < x0 || (x1 === 0 && x0 === 0)) continue;
        const Q = { src: P, x0, x1, z0, z1, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: (x1 - x0 + z1 - z0) / 4 };
        plates.push(Q);
        const k = Math.floor(Q.x / 16) * 4096 + Math.floor(Q.z / 16), L = grid.get(k);
        if (L) L.push(Q); else grid.set(k, [Q]);
        continue;
      }
      if (P.gone || P.sy < K.low) continue;
      // Yaw about the upright, as the terrain turned it.
      const c = Math.cos(P.yaw), s = -Math.sin(P.yaw);
      const S = fit(P.arr, P.start * 3, (P.start + P.n) * 3, under(P.x, P.z), K.low * 0.5, c, s, P);
      if (S && S.h >= K.low) { S.a *= 0.95; S.b *= 0.95; F.add(S); }
    }
    // Plates lying apart, alone or in a small group, are stones to go round. Those joined
    // into a shelf are walked over.
    const root = (Q) => { while (Q.up !== Q) Q = Q.up = Q.up.up; return Q; };
    for (const Q of plates) Q.up = Q;
    for (const Q of plates) {
      const ci = Math.floor(Q.x / 16), cj = Math.floor(Q.z / 16);
      for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
        const L = grid.get(i * 4096 + j);
        if (L) for (const O of L) if (O !== Q && Math.hypot(O.x - Q.x, O.z - Q.z) < (O.r + Q.r) * 0.8) root(O).up = root(Q);
      }
    }
    const groups = new Map();
    for (const Q of plates) { const R = root(Q), L = groups.get(R); if (L) L.push(Q); else groups.set(R, [Q]); }
    for (const L of groups.values()) {
      if (L.length > 4) continue;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const Q of L) (x0 = Math.min(x0, Q.x0)), (x1 = Math.max(x1, Q.x1)), (z0 = Math.min(z0, Q.z0)), (z1 = Math.max(z1, Q.z1));
      if (Math.min(x1 - x0, z1 - z0) / 2 > K.roam * 0.6 || Math.max(x1 - x0, z1 - z0) / 2 > K.roam * 1.1) continue;
      for (const Q of L) {
        const h = Q.src.y - under(Q.x, Q.z);
        if (h < K.low || Q.src.gone) continue;
        // Along the plate's own length.
        const A = Q.src.arr, i0 = Q.src.start * 3, i1 = i0 + Q.src.n * 3;
        let xx = 0, zz = 0, xz = 0;
        for (let i = i0; i < i1; i += 9) { const dx = A[i] - Q.x, dz = A[i + 2] - Q.z; xx += dx * dx; zz += dz * dz; xz += dx * dz; }
        const th = 0.5 * Math.atan2(2 * xz, xx - zz);
        const S = fit(A, i0, i1, Q.src.y - h, -1e9, Math.cos(th), Math.sin(th), Q.src);
        if (S) { S.a *= 0.95; S.b *= 0.95; S.r = Math.max(S.a, S.b); S.h = h; F.add(S); }
      }
    }
    F.floor = floors(plates);
    F.under = under;
    F.ride = ground.rideAt || ground.heightAt;
    F.drop = drop || null;
    return F;
  }

  /**
   * Height for a man's feet at (x, z), given `y` where he would otherwise stand.
   * Eased over time so that he climbs a ledge instead of jumping onto it.
   */
  function stand(F, W, x, z, y, dt, fresh) {
    if (!F.floor) return y;
    if (W.y !== null && !fresh && Math.abs(x - W.sx) + Math.abs(z - W.sz) < 0.05 && Math.abs(y - W.sy) < 0.02) {
      const want = W.want;
      if (W.y !== want && dt > 0) { W.y += (want - W.y) * (1 - Math.exp(-dt * (want > W.y ? 14 : 9))); if (Math.abs(want - W.y) < 0.005) W.y = want; }
      return y + W.y;
    }
    const top = F.floor(x, z);
    const want = top > y ? top - y : 0;
    W.sx = x; W.sz = z; W.sy = y; W.want = want;
    if (fresh || W.y === null) W.y = want;
    else if (dt > 0) W.y += (want - W.y) * (1 - Math.exp(-dt * (want > W.y ? 14 : 9)));
    return y + W.y;
  }

  // ---------- fields kept per terrain ----------

  const kept = new WeakMap();
  let given = null, checkedAt = 0;

  /** The field of stones for a terrain and a way of drawing men, or null. */
  function read(terrain, kind, game) {
    if (given) return given[kind] || null;
    if (!terrain) return null;
    let E = kept.get(terrain);
    if (!E) kept.set(terrain, (E = {}));
    if (kind === 'ground') {
      if (!terrain.group || !terrain.group.children || !terrain.heightAt) return null;
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (E.ground && now - checkedAt > 500) { checkedAt = now; if (!E.ground.check()) E.ground = null; }
      return E.ground || (E.ground = readGround(terrain, game));
    }
    if (!terrain.props) return null;
    if (!E[kind]) {
      let drop = null;
      if (kind === 'air' && D.Flyover && D.Flyover.debug) {
        const w = D.Flyover.debug().world;
        if (w && w.ground === terrain && w.tamed) drop = w.tamed.dropAt;
      }
      E[kind] = readCommand(terrain, kind, drop);
    }
    return E[kind];
  }

  /** The field under the command view or the flight now showing. */
  function overhead(air) {
    if (given) return given[air ? 'air' : 'command'] || null;
    const C = D.Command && D.Command.debug && D.Command.debug();
    return C && C.ground ? read(C.ground, air ? 'air' : 'command') : null;
  }

  D.FPDetour = {
    KINDS, CELL, field, about, stone, gap, room, blocked, clear, walker, reset, step, stand, read, overhead,
    /** For tests: use these fields whatever terrain is shown. */
    use(fields) { given = fields || null; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
