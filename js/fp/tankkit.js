/* global Dune2 */
/**
 * Engineered WWI fittings and a load of its own for each combat and siege tank the player
 * does not drive, in the tank view. Doors, louvres, axle bosses, mud chutes, stiffeners
 * and a braced grenade frame are merged into the hull mesh, and each tank carries one of
 * five loads fixed by its id. The five loads share one buffer of hull and fixed fittings,
 * and an index picks what each draws. No shader is added. The shared model that
 * flight, the command view and the inset draw stays as it was.
 * D.FPTankKit.off = true or ?tankkit=0 restores the plain hull. A model that cannot be
 * rebuilt keeps it too. One built late is built in slices and eased in by js/fp/detail.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, UP = [0, 1, 0], LOADS = 5;
  const stats = { built: 0, failed: 0, ahead: 0, late: 0, ms: 0, longest: 0, worn: 0, full: 0, skipped: 0, bytes: 0, waiting: 0, longestFrame: 0, longestFit: 0, eased: 0, snapped: 0, bare: 0, corners: 0, welded: 0, models: {} };
  let off = false;
  try { if (global.location && /[?&]tankkit=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }

  let dice = 259;
  const rnd = () => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** Run with dice of our own, leaving Math.random as it was. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const now = () => (global.performance ? performance.now() : Date.now());
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const both = (fn) => { fn(-1); fn(1); };
  let K = null, L = null;
  const kit = () => {
    K = (D.FPOwnHull && D.FPOwnHull.kit) || null;
    L = D.FPLightKit && D.FPLightKit.kit && D.FPLightKit.mark ? D.FPLightKit : null;
    return !!(K && L);
  };

  /** The load a tank carries. Five neighbouring ids carry five different loads, and the cycle is not that of the paint. */
  function loadOf(id) {
    const n = Math.abs(Math.round(Number(id) || 0));
    return (n + Math.floor(n / LOADS) * 2) % LOADS;
  }

  // ---------- keeping clear ----------
  const CELL = 0.05;
  const cellKey = (x, y, z) => (Math.floor(x / CELL) + 200) * 1000000 + (Math.floor(y / CELL) + 200) * 1000 + Math.floor(z / CELL) + 200;

  /** Everything the fittings must leave alone: gun sweeps, tracks, numbers, insignia and exhaust mouths. */
  function* survey(obj, geo, plan) {
    const A = geo.attributes, P = A.position.array, Sf = A.surf.array, R = A.run ? A.run.array : null;
    const tracks = new Map(), marks = [];
    let trackX = 0;
    for (let t = 0; t < P.length / 3; t += 3) {
      const k = Math.round(Sf[t * 4]);
      if (R && R[t * 4 + 3]) {
        const a = t * 3;
        trackX = Math.max(trackX, Math.abs(P[a]), Math.abs(P[a + 3]), Math.abs(P[a + 6]));
        const l = Math.max(Math.hypot(P[a + 3] - P[a], P[a + 4] - P[a + 1], P[a + 5] - P[a + 2]), Math.hypot(P[a + 6] - P[a], P[a + 7] - P[a + 1], P[a + 8] - P[a + 2]));
        const n = Math.max(1, Math.ceil(l / 0.04));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
          const u = i / n, v = j / n, w = 1 - u - v;
          const x = P[a] * w + P[a + 3] * u + P[a + 6] * v, c = cellKey(x, P[a + 1] * w + P[a + 4] * u + P[a + 7] * v, P[a + 2] * w + P[a + 5] * u + P[a + 8] * v);
          if (!(tracks.get(c) >= Math.abs(x))) tracks.set(c, Math.abs(x));
        }
      } else if (k === 7) {
        const x = (P[t * 3] + P[t * 3 + 3] + P[t * 3 + 6]) / 3, y = (P[t * 3 + 1] + P[t * 3 + 4] + P[t * 3 + 7]) / 3, z = (P[t * 3 + 2] + P[t * 3 + 5] + P[t * 3 + 8]) / 3;
        let b = marks.find((m) => x > m[0] - 0.15 && x < m[3] + 0.15 && y > m[1] - 0.15 && y < m[4] + 0.15 && z > m[2] - 0.15 && z < m[5] + 0.15);
        if (!b) marks.push((b = [x, y, z, x, y, z]));
        for (let i = 0; i < 3; i++) for (let c = 0; c < 3; c++) {
          const v = P[(t + i) * 3 + c];
          if (v < b[c]) b[c] = v;
          if (v > b[c + 3]) b[c + 3] = v;
        }
      }
      if (t % 6000 === 0) yield;
    }
    // Merge the pieces of one insignia.
    for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
      const a = marks[i], b = marks[j];
      if ([0, 1, 2].every((c) => a[c] - 0.12 < b[c + 3] && b[c] - 0.12 < a[c + 3])) {
        for (let c = 0; c < 3; c++) { a[c] = Math.min(a[c], b[c]); a[c + 3] = Math.max(a[c + 3], b[c + 3]); }
        marks.splice(j, 1); j = i;
      }
    }
    yield;
    const guns = [];
    for (const m of D.FPWW1.mounts(obj)) {
      let reach = 0, body = 0, up = 0, down = 0, wide = 0;
      const gun = m.gun, at = m.t.position;
      let gu = 0, gd = 0;
      m.t.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        const bb = o.geometry.boundingBox || (o.geometry.computeBoundingBox(), o.geometry.boundingBox);
        let og = false;
        for (let q = o; q && q !== m.t; q = q.parent) if (q === gun) og = true;
        if (og) { gu = Math.max(gu, bb.max.y + gun.position.y); gd = Math.max(gd, -bb.min.y - gun.position.y); }
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const b = o.geometry.boundingBox;
        let on = false;
        for (let q = o; q && q !== m.t; q = q.parent) if (q === gun) on = true;
        if (on) {
          reach = Math.max(reach, -b.min.z - gun.position.z);
          wide = Math.max(wide, b.max.x, -b.min.x);
          up = Math.max(up, b.max.y); down = Math.max(down, -b.min.y);
        } else {
          body = Math.max(body, Math.hypot(Math.max(b.max.x, -b.min.x), Math.max(b.max.z, -b.min.z)) * 0.85, b.max.x, -b.min.x);
          up = Math.max(up, b.max.y); down = Math.max(down, -b.min.y);
        }
      });
      const muzzle = gun.getObjectByName('muzzle');
      if (muzzle) reach = Math.max(reach, -muzzle.position.z - gun.position.z);
      const arc = m.arc || [0, Math.PI];
      guns.push({ x: at.x, y: at.y, z: at.z, c: arc[0], w: arc[1], reach: reach + 0.1, body: body + 0.06, wide: wide + 0.08, up: up + 0.06, down: down + 0.06, gu: gu + 0.06, gd: gd + 0.06, side: Math.abs(at.x) > 1 ? Math.sign(at.x) : 0 });
    }
    for (const f of plan.fixed || []) guns.push({ x: f[0], y: f[1], z: f[2], c: f[3], w: 0.05, reach: f[4] + 0.1, body: f[5] || 0.22, wide: f[5] || 0.18, up: f[5] || 0.18, down: f[5] || 0.18, gu: f[5] || 0.18, gd: f[5] || 0.18, fixed: true });
    const spots = D.FPWW1.numberSpots(obj).filter((s) => !s.host).map((s) => {
      const e = s.m.elements;
      return { o: [e[12], e[13], e[14]], x: [e[0], e[1], e[2]], y: [e[4], e[5], e[6]], z: [e[8], e[9], e[10]], hw: s.w / 2, hh: s.h / 2 };
    });
    const pipes = (obj.userData.pipes || []).map((p) => ({ at: p.at, dir: p.dir, r: p.r + 0.08 }));
    const staff = obj.userData.staff;
    const inGun = (x, y, z, pad, ignoreFixed) => {
      for (const g of guns) {
        if (ignoreFixed && g.fixed) continue;
        const dy = y - g.y, dx = x - g.x, dz = z - g.z, r = Math.hypot(dx, dz);
        if (r > g.reach + pad) continue;
        if (r < g.body + pad) { if (dy < g.up + pad && dy > -g.down - pad) return true; continue; }
        if (dy > g.gu + pad + r * 0.05 || dy < -g.gd - pad - r * 0.1) continue;
        if (g.side && dx * g.side < -g.wide - pad) continue;
        const yaw = Math.atan2(-dx, -dz), d = Math.abs(Math.atan2(Math.sin(yaw - g.c), Math.cos(yaw - g.c)));
        const out = Math.max(0, d - g.w);
        if (out < Math.PI / 2 && Math.sin(out) * r < g.wide + pad) return true;
      }
      return false;
    };
    const onMark = (x, y, z, pad) => {
      for (const m of marks) {
        const ex = m[3] - m[0] < 0.2 ? 0.35 : 0, ey = m[4] - m[1] < 0.2 ? 0.35 : 0, ez = m[5] - m[2] < 0.2 ? 0.35 : 0;
        if (x > m[0] - pad - ex && x < m[3] + pad + ex && y > m[1] - pad - ey && y < m[4] + pad + ey && z > m[2] - pad - ez && z < m[5] + pad + ez) return true;
      }
      for (const m of spots) {
        const dx = x - m.o[0], dy = y - m.o[1], dz = z - m.o[2];
        if (Math.abs(dx * m.z[0] + dy * m.z[1] + dz * m.z[2]) < 0.4 && Math.abs(dx * m.x[0] + dy * m.x[1] + dz * m.x[2]) < m.hw + pad && Math.abs(dx * m.y[0] + dy * m.y[1] + dz * m.y[2]) < m.hh + pad) return true;
      }
      return false;
    };
    const onPipe = (x, y, z, pad) => {
      for (const b of plan.keep || []) if (x > b[0] - pad && x < b[3] + pad && y > b[1] - pad && y < b[4] + pad && z > b[2] - pad && z < b[5] + pad) return true;
      for (const p of pipes) {
        const dx = x - p.at[0], dy = y - p.at[1], dz = z - p.at[2], t = dx * p.dir[0] + dy * p.dir[1] + dz * p.dir[2];
        if (t > -0.05 && t < 0.7 && Math.hypot(dx - p.dir[0] * t, dy - p.dir[1] * t, dz - p.dir[2] * t) < p.r + pad) return true;
      }
      return !!staff && y > staff[1] - 0.55 && Math.hypot(x - staff[0], z - staff[2]) < 0.08 + pad;
    };
    const inTrack = (x, y, z) => {
      if (Math.abs(x) > trackX + 0.01) return false;
      const c = tracks.get(cellKey(x, y, z));
      return c !== undefined && (Math.abs(x) <= c + 0.008 || tracks.has(cellKey(x + Math.sign(x) * CELL, y, z)));
    };
    const blocked = (x, y, z, o) => inTrack(x, y, z) || inGun(x, y, z, 0, o && o.fixed) || onMark(x, y, z, 0.05) || (!(o && o.pipe) && onPipe(x, y, z, 0));
    return { inGun, onMark, onPipe, inTrack, blocked, guns, marks, trackX };
  }

  // ---------- parts ----------
  // 0 casts a shadow, 1 is always drawn, 2 is drawn up to the middle distance, 3 up close.
  function tools(S, N, C, low) {
    const F = L.kit(S, N, [], low);
    if (!F) throw new Error('no kit');
    const paint = (kind, hex) => D.FPArmor.paint(kind, hex);
    Object.assign(F.M, {
      burlap: paint('cloth', '#84775c'),
      khaki: paint('cloth', '#7c7050'),
      drab: paint('cloth', '#5f6144'),
      brown: paint('cloth', '#6e5a44'),
      plank: paint('wood', '#7a6446'),
      plank2: paint('wood', '#6b563c'),
      crate: paint('wood', '#6c5a40'),
      crate2: paint('wood', '#5e4d37'),
      bark: paint('wood', '#5a4834'),
      bark2: paint('wood', '#6f5c41'),
      bark3: paint('wood', '#4b3d2e'),
      tin: paint('paint', '#7a5a40'),
      tin2: paint('paint', '#6f6a52'),
    });
    const use = F.use;
    S.occ = 0.95;
    const strap0 = F.strap;
    F.clear = (cx, cy, w, h, pad) => {
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
        const p = S.world([cx + (i / 4 - 0.5) * w, cy + (j / 4 - 0.5) * h, 0.04]);
        if (C.onMark(p[0], p[1], p[2], pad == null ? 0.07 : 0.05 + pad) || C.inGun(p[0], p[1], p[2], 0.02)) return false;
      }
      return true;
    };
    F.room = (cx, cy, w, h, d) => {
      for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) for (let k = 0; k <= 2; k++) {
        const p = S.world([cx + (i / 5 - 0.5) * w, cy + (j / 5 - 0.5) * h, 0.03 + (k * d) / 2]);
        if (C.blocked(p[0], p[1], p[2])) return false;
      }
      return true;
    };
    /** Build one fitting. If any of it would clip, it is taken back. */
    F.safe = (fn, o) => {
      const n0 = S.n, h0 = S.heads.length, keep = S.F;
      const r = fn();
      const st = K.STRIDE, d = S.d;
      for (let i = n0; i < S.n; i++) {
        const q = i * st;
        let hit = C.blocked(d[q], d[q + 1], d[q + 2], o);
        if (!hit && i % 3 === 0) {
          for (let e = 0; e < 3 && !hit; e++) {
            const a = q + e * st, b = q + ((e + 1) % 3) * st, l = Math.hypot(d[a] - d[b], d[a + 1] - d[b + 1], d[a + 2] - d[b + 2]), n = Math.ceil(l / 0.1);
            for (let j = 1; j < n && !hit; j++) hit = C.blocked(d[a] + ((d[b] - d[a]) * j) / n, d[a + 1] + ((d[b + 1] - d[a + 1]) * j) / n, d[a + 2] + ((d[b + 2] - d[a + 2]) * j) / n, o);
          }
          if (!hit) hit = C.blocked((d[q] + d[q + st] + d[q + 2 * st]) / 3, (d[q + 1] + d[q + st + 1] + d[q + 2 * st + 1]) / 3, (d[q + 2] + d[q + st + 2] + d[q + 2 * st + 2]) / 3, o);
        }
        if (!hit) continue;
        S.n = n0; S.kind.length = S.tier.length = S.piece.length = n0 / 3;
        S.heads.length = h0; S.F = keep;
        stats.skipped++;
        return false;
      }
      return r !== false;
    };
    F.rib = (x0, y0, x1, y1, w) => {
      const l = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(l / 0.3));
      let from = -1;
      for (let i = 0; i <= n; i++) {
        const p = S.world([x0 + ((x1 - x0) * (i + 0.5)) / n, y0 + ((y1 - y0) * (i + 0.5)) / n, 0.03]);
        const ok = i < n && !C.onMark(p[0], p[1], p[2], 0.2) && !C.inGun(p[0], p[1], p[2], 0.15) && !C.inTrack(p[0], p[1], p[2]);
        if (ok && from < 0) from = i;
        if (!ok && from >= 0) {
          const a = from / n, b = i / n;
          F.safe(() => strap0(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b, w || 0.12, { tone: 0.97, t: 0.035, gap: 0.2 }));
          from = -1;
        }
      }
    };
    /** Bolted applique plate, camouflaged with the hull. */
    F.applique = (x, y, w, h) => {
      if (!F.clear(x, y, w, h)) return false;
      const n0 = S.n / 3;
      use('paint', 1.04).plate(x, y, w, h, -0.01, 0.045, { r: 0.08, b: 0.02, one: true });
      L.mark(S, n0, 1);
      use('trim', 1.08);
      for (const a of [-1, 1]) for (const b of [-1, 1]) S.rivet(x + a * (w / 2 - 0.08), y + b * (h / 2 - 0.08), 0.045, 0.022);
      return true;
    };
    /** Final drive: a bolted ring and a domed axle cover. */
    F.drive = (x, y, r) => {
      const n0 = S.n / 3;
      use('paint', 0.96).turn([x, y, 0], [0, 0, 1], [[r + 0.07, -0.01, 0.75], [r + 0.05, 0.04, 1.03], [r, 0.045, 0.9], [r - 0.03, 0.1, 1.04], [r * 0.5, 0.13, 1.02]], 12);
      use('steel', 0.85).turn([x, y, 0.12], [0, 0, 1], [[r * 0.52, 0], [r * 0.38, 0.05, 1.05], [0, 0.055, 1.05]], 6);
      L.mark(S, n0, 1);
      use('trim', 1.08);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; S.bolt(x + Math.cos(a) * (r + 0.02), y + Math.sin(a) * (r + 0.02), 0.04, 0.02); }
      return true;
    };
    /** Track tensioner: a slide plate, a thick screw and its nut. */
    F.tension = (x, y, len, dir) => {
      if (!F.clear(x + (dir * len) / 2, y, len, 0.2)) return false;
      const n0 = S.n / 3;
      use('paint', 0.95).plate(x + (dir * len) / 2, y, len, 0.22, -0.01, 0.04, { r: 0.05, b: 0.015, one: true });
      use('well').plate(x + (dir * len) / 2, y, len - 0.12, 0.08, 0.038, 0.045, { r: 0.02, b: 0.003, plain: true });
      use('steel', 0.75).turn([x + dir * 0.08, y, 0.065], [dir, 0, 0], [[0.035, 0], [0.035, len - 0.16]], 5);
      L.mark(S, n0, 2);
      const n1 = S.n / 3;
      use('trim', 1.08).plate(x + dir * len * 0.75, y, 0.12, 0.18, 0.03, 0.11, { r: 0.02, b: 0.012, one: true });
      L.mark(S, n1, 3);
      return true;
    };
    /** Crew door with a vision slit, heavy hinges and a step. */
    F.crew = (x, y, w, h, side, step) => {
      if (!F.hatch(x, y, w, h, { side })) return false;
      const keep = S.F;
      S.F = { o: S.world([0, 0, 0.072]), x: keep.x, y: keep.y, z: keep.z };
      F.slit(x, y + h * 0.27, Math.min(0.26, w * 0.45));
      S.F = keep;
      const n0 = S.n / 3;
      use('paint', 0.98).plate(x, y + h / 2 + 0.09, w + 0.14, 0.07, -0.01, 0.1, { r: 0.02, b: 0.012, one: true });
      L.mark(S, n0, 2);
      if (step) F.rung(x, y - h / 2 - 0.1, 0.34);
      return true;
    };
    /** Hinges, handle and brow around a door that carries a number. */
    F.doorTrim = (x, y, w, h, side) => {
      for (const t of [-0.42, 0.42]) F.safe(() => F.hinge(x + side * (w / 2 + 0.02), y + h * t, 0.04, -side * 0.14));
      F.safe(() => {
        const n0 = S.n / 3;
        use('paint', 0.98).plate(x, y + h / 2 + 0.08, w + 0.14, 0.07, -0.01, 0.1, { r: 0.02, b: 0.012, one: true });
        L.mark(S, n0, 2);
      });
      F.safe(() => F.handle(x - side * (w / 2 - 0.06), y - h * 0.38, 0.04, 0.14, true));
    };
    /** Brackets under a sponson. */
    F.knee = (x, y, z, s, len, drop) => {
      const n0 = S.n / 3;
      S.free();
      F.beam([s * x, y - drop, z], [s * (x + len), y + 0.01, z], 0.12, 0.1, [0, 0, 1], 'paint', 0.95);
      F.beam([s * x, y - 0.03, z], [s * (x + len + 0.04), y - 0.03, z], 0.12, 0.08, [0, 0, 1], 'paint', 0.95);
      L.mark(S, n0, 2);
      return true;
    };

    // ---------- loads ----------
    const bed = (x, y, len, r, m, z0) => {
      const h = len / 2, z = (z0 || 0) + r * 0.88;
      const at = (a, q, f) => {
        const pinch = Math.min(Math.abs(a - len * 0.28), Math.abs(a + len * 0.28));
        const e = Math.max(0, Math.min(1, (h - Math.abs(a)) / 0.08));
        const k = r * f * (0.88 + 0.16 * Math.min(1, pinch / 0.12)) * (0.86 + 0.14 * e);
        return [x + a, y + Math.cos(q) * k * 1.05, Math.max((z0 || 0) - 0.005, z + Math.sin(q) * k * 0.9)];
      };
      const A = [-h, -h + 0.07, -len * 0.28, 0, len * 0.28, h - 0.07, h];
      const P = K.Sink.prototype, seg = low ? 5 : 7;
      const b0 = S.n / 3;
      use(m, 0.95);
      P.sheet.call(S, 6, seg, (i, j) => at(A[i], (j / seg) * TAU, 1).concat(i === 2 || i === 4 ? 0.88 : 1.02), (i) => [x + A[i], y, z], true);
      for (const e of [-1, 1]) {
        P.sheet.call(S, 2, seg, (i, j) => at(e * (h + (i === 1 ? 0.015 : 0)), (j / seg) * TAU, [1, 0.6, 0.05][i]).concat([1, 0.85, 0.72][i]), () => [x, y, z], true);
      }
      L.mark(S, b0, 0);
      if (low) return;
      const n0 = S.n / 3;
      use('leather', 1.7);
      for (const c of [-0.28, 0.28]) P.sheet.call(S, 1, seg, (i, j) => at(len * c + (i - 0.5) * 0.08, (j / seg) * TAU, 1.08), () => [x + len * c, y, z], true);
      L.mark(S, n0, 3);
    };
    const box = (x, y, w, h, d, z0, m, tone, flat) => {
      const n0 = S.n / 3, z = (z0 || 0) + d;
      use(m || 'crate', tone || 1.05).plate(x, y, w, h, (z0 || 0) - 0.01, z, { r: 0.02, b: 0.015 });
      L.mark(S, n0, 0);
      if (low) return;
      const n1 = S.n / 3;
      // A frame of battens around the face.
      use('plank2', 1.12);
      for (const s of [-1, 1]) {
        S.plate(x + s * (w / 2 - 0.04), y, 0.08, h, z - 0.01, z + 0.025, { r: 0.01, b: 0.008, one: true });
        S.plate(x, y + s * (h / 2 - 0.035), w - 0.15, 0.07, z - 0.01, z + 0.02, { r: 0.01, b: 0.008, one: true });
      }
      L.mark(S, n1, 2);
      const n2 = S.n / 3;
      // Seams between the boards, iron corners and a diagonal brace.
      use('bark3', 0.7);
      for (const s of [-1, 1]) S.plate(x, y + s * h * 0.13, w - 0.16, 0.035, z - 0.005, z + 0.006, { r: 0.005, b: 0.003, plain: true });
      use('gun', 1.5);
      for (const a of [-1, 1]) for (const b of [-1, 1]) S.plate(x + a * (w / 2 - 0.045), y + b * (h / 2 - 0.045), 0.1, 0.1, z + 0.01, z + 0.035, { r: 0.01, b: 0.008, one: true });
      if (flat) S.plate(x, y, 0.08, h * 0.7, z - 0.005, z + 0.02, { r: 0.01, b: 0.008, one: true });
      else F.beam(S.world([x - w / 2 + 0.09, y - h / 2 + 0.08, z + 0.006]), S.world([x + w / 2 - 0.09, y + h / 2 - 0.08, z + 0.006]), 0.025, 0.06, S.F.z, 'plank2', 1.05);
      L.mark(S, n2, 3);
    };
    const lash = (x, y, h, d) => {
      if (low) return;
      const n0 = S.n / 3;
      use('rope', 1.05).plate(x, y, 0.06, h + 0.03, -0.01, d + 0.015, { r: 0.01, b: 0.01, one: true });
      L.mark(S, n0, 3);
    };
    const shelf = (x, y, w, d) => {
      const n0 = S.n / 3;
      use('paint', 0.95).plate(x, y, w, 0.07, -0.01, d, { r: 0.01, b: 0.01, one: true });
      L.mark(S, n0, 1);
    };

    /** Loads on a face. flat: the face is a deck. w along x, h along y. */
    F.load = (kind, x, y, w, h, flat, v) => {
      const d = flat ? 0.3 : 0.28, n0 = S.n / 3;
      const cloth = ['khaki', 'drab', 'brown', 'burlap'][v % 4], cloth2 = ['drab', 'burlap', 'khaki', 'brown'][v % 4];
      const two = h > 0.5;
      switch (kind) {
        case 'rolls': {
          const r = Math.min(0.16, two ? h / 4 : h / 2);
          bed(x, two ? y - r : y, w, r, cloth);
          if (two) bed(x + 0.04, y + r * 1.05, w * 0.88, r * 0.95, cloth2);
          if (!flat) shelf(x, y - (two ? 2 * r : r) - 0.03, w * 0.8, r * 1.5);
          break;
        }
        case 'crates': {
          const a = w * 0.56, b = w * 0.4;
          box(x - w * 0.2, y, a, h * 0.9, d, 0, 'crate', 0.98, flat);
          box(x + w * 0.3, flat ? y + 0.02 : y - h * 0.08, b, h * 0.74, d * 0.82, 0, v % 2 ? 'tin2' : 'crate2', 1.0, true);
          if (!flat) shelf(x, y - h * 0.45 - 0.03, w * 0.9, d);
          lash(x - w * 0.2, y, h * 0.9, d + 0.02);
          break;
        }
        case 'tins': {
          // WWI two-gallon petrol tins in a steel rack.
          const n = Math.max(2, Math.min(3, Math.round(w / 0.35))), s = w / n, t = Math.min(h, 0.46);
          for (let i = 0; i < n; i++) {
            const c = x - w / 2 + (i + 0.5) * s;
            use(i === v % n ? 'tin' : i % 2 ? 'tin2' : 'paint', 0.95).plate(c, y, s - 0.04, t, -0.01, d * 0.85, { r: 0.03, b: 0.02 });
            if (!low) use('steel', 0.9).plate(c + s * 0.15, y + (flat ? t * 0.2 : t / 2), 0.09, 0.07, flat ? d * 0.8 : d * 0.4, flat ? d * 0.85 + 0.04 : d * 0.4 + 0.1, { r: 0.02, b: 0.01, one: true });
          }
          L.mark(S, n0, 0);
          if (!low) {
            const n1 = S.n / 3;
            use('gun', 1.6).plate(x, y - t * 0.12, w + 0.02, 0.1, d * 0.85 - 0.01, d * 0.85 + 0.03, { r: 0.01, b: 0.008, one: true });
            L.mark(S, n1, 2);
          }
          if (!flat) shelf(x, y - t / 2 - 0.03, w, d * 0.9);
          break;
        }
        case 'bags': {
          const rows = two ? 2 : 1, n = Math.max(1, Math.round(w / 0.55)), s = w / n, t = Math.min(0.26, h / rows);
          for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
            const c = x - w / 2 + (i + 0.5) * s + (j ? 0.03 : 0), e = y + (j - (rows - 1) / 2) * t;
            use(i % 2 ? 'burlap' : 'khaki', 0.85 + 0.06 * ((i + j + v) % 2)).plate(c, e, s - 0.02, t - 0.01, -0.01, d * (0.75 + 0.08 * ((i + j) % 2)), { r: 0.07, b: 0.06, foot: 0.8 });
          }
          if (!flat) shelf(x, y - (rows * t) / 2 - 0.03, w * 0.85, d * 0.8);
          break;
        }
        case 'timber': {
          const n = two ? 3 : 2, t = Math.min(0.16, h / n);
          for (let i = 0; i < n; i++) {
            const e = y + (i - (n - 1) / 2) * t, l = w * (i === 1 ? 0.92 : 1);
            use(i % 2 ? 'plank2' : 'plank', 0.95).sweep([[e - t / 2 + 0.005, -0.005, 0.8], [e - t / 2 + 0.005, 0.14, 1], [e + t / 2 - 0.005, 0.14, 1.05], [e + t / 2 - 0.005, -0.005, 0.85]], x - l / 2, x + l / 2);
          }
          use('plank', 1).sweep([[y - t / 2, 0.13, 0.85], [y - t / 2, 0.26, 1], [y + t / 2, 0.26, 1.05], [y + t / 2, 0.13, 0.85]], x - w * 0.45, x + w * 0.42);
          L.mark(S, n0, 0);
          for (const c of [-0.3, 0.3]) lash(x + w * c, y, n * t, 0.27);
          if (!flat) shelf(x, y - (n * t) / 2 - 0.03, w * 0.7, 0.2);
          break;
        }
        case 'drum': {
          const r = Math.min(0.22, h / 2), l = Math.min(w, 0.9) / 2;
          use(v % 2 ? 'tin' : 'paint', 1.08).turn([x, y, r * 0.92], [1, 0, 0], [[0, -l], [r * 0.92, -l], [r, -l * 0.9], [r, l * 0.9], [r * 0.92, l], [0, l]], low ? 6 : 8);
          L.mark(S, n0, 0);
          if (!low) {
            const n1 = S.n / 3;
            use('gun', 1.6);
            for (const c of [-0.5, 0.5]) S.turn([x + c * l, y, r * 0.92], [1, 0, 0], [[r, -0.04], [r + 0.015, 0], [r, 0.04]], 8);
            L.mark(S, n1, 3);
          }
          if (!flat) shelf(x, y - r - 0.03, l * 1.6, r * 1.5);
          break;
        }
        case 'tarp': {
          const P = K.Sink.prototype;
          use(cloth, 0.95);
          P.sheet.call(S, 4, 4, (i, j) => {
            const u = i / 2 - 1, q = j / 2 - 1, k = Math.max(Math.abs(u), Math.abs(q)) > 0.9 ? 0 : 1;
            return [x + (u * w) / 2, y + (q * h) / 2, k ? d * (1 - 0.12 * Math.abs(u + q * 0.5)) + 0.02 * Math.sin(i * 2 + v) : -0.005, k ? 1.04 : 0.82];
          }, () => [x, y, -0.1], false);
          L.mark(S, n0, 0);
          for (const c of [-0.22, 0.22]) lash(x + w * c, y, h * 0.95, d + 0.01);
          if (!flat) shelf(x, y - h / 2 - 0.02, w * 0.8, d * 0.7);
          break;
        }
        case 'spares': {
          const n = Math.max(1, Math.min(3, Math.floor(h / 0.22)));
          for (let i = 0; i < n; i++) {
            const e = y + (i - (n - 1) / 2) * 0.22;
            use('gun', 1.6).plate(x, e, Math.min(w, 0.75), 0.19, 0, 0.07, { r: 0.02, b: 0.012, one: true });
            use('steel', 0.8).plate(x, e + 0.02, Math.min(w, 0.75) * 0.85, 0.07, 0.06, 0.11, { r: 0.01, b: 0.01, one: true });
          }
          use('paint', 1.02);
          for (const s of [-1, 1]) S.plate(x + s * 0.2, y, 0.08, n * 0.22 + 0.04, 0, 0.13, { r: 0.01, b: 0.01, one: true });
          L.mark(S, n0, 1);
          break;
        }
        case 'locker': {
          use('paint', 1.02).plate(x, y, w, h * 0.85, -0.01, d, { r: 0.03, b: 0.02 });
          use('paint', 1.08).plate(x, y + (flat ? 0 : h * 0.3), w + 0.03, flat ? h * 0.88 : h * 0.3, flat ? d - 0.02 : -0.01, d + 0.02, { r: 0.02, b: 0.012, one: true });
          L.mark(S, n0, 0);
          if (!low) {
            const n1 = S.n / 3;
            use('gun', 1.6);
            for (const s of [-1, 1]) S.plate(x + s * w * 0.25, y + h * 0.1, 0.08, h * 0.3, d, d + 0.04, { r: 0.01, b: 0.006, one: true });
            L.mark(S, n1, 3);
          }
          break;
        }
        case 'fascine': {
          const r = Math.min(0.2, h / 2), l = w / 2;
          // A dark core under a bundle of uneven sticks.
          use('bark3', 0.8).turn([x, y, r * 0.9], [1, 0, 0], [[0, -l * 0.9], [r * 0.75, -l * 0.9], [r * 0.8, 0], [r * 0.75, l * 0.9], [0, l * 0.9]], low ? 6 : 8);
          const sticks = low ? 5 : 8;
          for (let i = 0; i < sticks; i++) {
            const a = -0.35 + ((i + 0.5) / sticks) * (Math.PI + 0.7), e = ((i * 5 + v) % 7) / 7, f = ((i * 3 + v) % 5) / 5, k = r * (low ? 0.3 : 0.23);
            const a0 = -l * (0.88 + 0.12 * e), a1 = l * (0.88 + 0.12 * f);
            use(['bark', 'bark2', 'plank2', 'bark'][i % 4], 0.92 + 0.1 * f).turn([x, y + Math.cos(a) * r * 0.74, r * 0.9 + Math.sin(a) * r * 0.74], [1, 0, 0],
              [[0, a0], [k, a0], [k, a1], [0, a1]], 4);
          }
          L.mark(S, n0, 0);
          if (!low) {
            const n1 = S.n / 3;
            use('gun', 1.7);
            for (const c of [-0.6, 0, 0.6]) S.turn([x + c * l, y, r * 0.9], [1, 0, 0], [[r * 0.97, -0.035], [r * 1.02, 0], [r * 0.97, 0.035]], 8);
            L.mark(S, n1, 2);
          }
          if (!flat) shelf(x, y - r - 0.03, w * 0.7, r * 1.5);
          break;
        }
        default:
          return false;
      }
      L.mark(S, n0, 0);
      contact(n0, y, h, flat);
      return true;
    };
    /** A little shade where the load meets the hull, and on its underside. */
    function contact(n0, y, h, flat) {
      const st = K.STRIDE, d = S.d, F0 = S.F, o = F0.o, Z = F0.z, Y = F0.y;
      for (let i = n0 * 3; i < S.n; i++) {
        const q = i * st, dx = d[q] - o[0], dy = d[q + 1] - o[1], dz = d[q + 2] - o[2];
        const out = Math.max(0, Math.min(1, (dx * Z[0] + dy * Z[1] + dz * Z[2]) / 0.16));
        const up = flat ? 1 : Math.max(0, Math.min(1, (dx * Y[0] + dy * Y[1] + dz * Y[2] - y) / h + 0.5));
        const k = (0.7 + 0.3 * out) * (0.9 + 0.1 * up);
        d[q + 23] *= k;
        d[q + 8] *= 0.5 + 0.5 * k; d[q + 9] *= 0.5 + 0.5 * k; d[q + 10] *= 0.5 + 0.5 * k;
      }
    }
    /** Deck face whose local x runs along the hull. */
    F.along = (x, y, z) => S.on([x, y, z], UP, [-1, 0, 0]);
    F.C = C;
    return F;
  }



  // ---------- shared by the rhomboids ----------
  const fx = (s, z) => -s * z;
  const rhomb = (L, H, gap, w) => {
    const f = -L / 2, b = L / 2, deck = H - 0.3;
    return {
      L, H, f, b, deck, hw: gap - w / 2, outer: gap + w / 2 + 0.035,
      axles: [[f + 0.45, H * 0.68], [b - 0.42, H * 0.42]],
      straps: [0, 1, 2, 3, 4, 5].map((i) => f + 2.4 + (i * (L - 4.4)) / 5),
      rear: [b - 1.3, deck, b - 0.7, 1.0],
    };
  };
  const axles = (list, outer) => list.map((a) => Object.assign((x, y, z, k) => (k === 1 || k === 2) && Math.abs(x) > outer - 0.05 && Math.abs(x) < outer + 0.15 && Math.hypot(z - a[0], y - a[1]) < 0.2, { axle: a }));
  const frameStraps = (R) => Object.assign((x, y, z, k) => k === 1 && Math.abs(x) > R.outer - 0.03 && Math.abs(x) < R.outer + 0.06 && y > 0.45 && y < R.H - 0.45 && R.straps.some((c) => Math.abs(z - c) < 0.06), { thin: true });
  const doorDrop = (x0, y, z, w, h) => Object.assign((x, yy, zz, k) => k !== 0 && Math.abs(Math.abs(x) - x0) < 0.12 && Math.abs(zz - z) < w / 2 + 0.05 && Math.abs(yy - y) < h / 2 + 0.04, { door: [x0, y, z, w, h] });

  /** Doors, brow and brackets of a pair of sponsons. */
  function sponsons(S, F, outer, o) {
    const len = o.len || 2.4, h = o.h || 1.3, x = outer + o.out, dz = o.z + 0.2, dy = o.y - 0.05;
    both((s) => {
      K.flank(S, s, x);
      if (F.dropped.has(s)) {
        if (!F.safe(() => F.crew(fx(s, dz), dy - 0.03, 0.56, h * 0.75 - 0.12, s))) { F.dropped.delete(s); F.doorTrim(fx(s, dz), dy, 0.6, h * 0.75, s); }
      } else F.doorTrim(fx(s, dz), dy, 0.6, h * 0.75, s);
      const z0 = o.z - len / 2 + 0.7, z1 = o.z + len / 2 - 0.55;
      if (dz - 0.4 - z0 > 0.35 && !o.busy) {
        const c = (z0 + dz - 0.4) / 2;
        F.safe(() => F.applique(fx(s, c), dy - 0.1, Math.min(0.7, dz - 0.45 - z0), 0.6));
      }
      if (z1 - dz - 0.4 > 0.35 && !o.busy) {
        const c = (z1 + dz + 0.4) / 2;
        F.safe(() => F.slit(fx(s, c), dy + 0.25, 0.22));
        F.safe(() => F.applique(fx(s, c), dy - 0.18, Math.min(0.5, z1 - dz - 0.45), 0.45));
      }
      F.rib(fx(s, z0), o.y - h / 2 + 0.07, fx(s, z1), o.y - h / 2 + 0.07, 0.1);
      for (const z of [z0 + 0.05, z1 - 0.05]) F.safe(() => F.knee(outer, o.y - h / 2, z, s, o.out * 0.8, 0.3));
    });
  }

  function trackFrame(S, F, R) {
    both((s) => {
      K.flank(S, s, R.outer);
      F.safe(() => F.drive(fx(s, R.axles[1][0]), R.axles[1][1], 0.22));
      F.safe(() => F.drive(fx(s, R.axles[0][0]), R.axles[0][1], 0.16));
      F.safe(() => F.tension(fx(s, R.axles[0][0] + 0.28), R.axles[0][1], 0.5, -s));
      F.rib(fx(s, R.f + 1.45), R.H - 0.18, fx(s, R.b - 1.5), R.H - 0.18, 0.12);
      
      F.rib(fx(s, R.f + 2.4), 0.32, fx(s, R.b - 2.05), 0.32, 0.08);
    });
  }

  function tail(S, F, R, y, h) {
    K.slope(S, R.rear[0], R.rear[1], R.rear[2], R.rear[3]);
    const l = Math.hypot(R.rear[2] - R.rear[0], R.rear[3] - R.rear[1]);
    both((s) => F.rib(s * (R.hw - 0.08), -0.04, s * (R.hw - 0.08), -l + 0.04, 0.1));
    F.safe(() => F.hatch(-0.36, y, 0.52, h, { side: -1 }));
    F.safe(() => F.vent(0.36, y, 0.56, h, { pitch: 0.15 }));
    K.slope(S, R.b - 0.7, 1.0, R.b - 1.6, 0.45);
    both((s) => F.safe(() => F.shackle(s * R.hw * 0.6, -0.18)));
  }

  // ---------- the grenade frame of the Mark I ----------
  const ROOF = { deck: 2.15, ridge: 3.2, w: 0.88, at: [-1.0, 0.5, 2.4] };
  const roofAt = (s, t, z, lift) => [s * ROOF.w * (1 - t) + s * (lift || 0) * 0.77, ROOF.deck + (ROOF.ridge - ROOF.deck) * t + (lift || 0) * 0.64, z];
  function roof(S, F) {
    const { at } = ROOF, n0 = S.n / 3, o = { pipe: true };
    S.free();
    F.safe(() => {
      F.beam([0, ROOF.ridge, -1.2], [0, ROOF.ridge, 2.6], 0.12, 0.12, [1, 0, 0], 'plank', 0.9, true);
      both((s) => {
        for (const z of at) F.beam(roofAt(s, -0.01, z), roofAt(s, 1, z), 0.11, 0.11, [0, 0, 1], 'plank', 0.85);
        F.beam(roofAt(s, 0.06, at[0] - 0.08), roofAt(s, 0.06, at[2] + 0.08), 0.1, 0.1, UP, 'plank2', 1);
      });
      L.mark(S, n0, 0);
      for (let t = n0; t < S.n / 3; t++) S.tier[t] = -1;
    }, o);
    both((s) => {
      const n1 = S.n / 3;
      F.safe(() => {
        F.beam(roofAt(s, 0.55, at[0]), roofAt(s, 0.55, at[2]), 0.09, 0.09, [s * 0.77, 0.64, 0], 'plank2', 1);
        L.mark(S, n1, 1);
      });
      if (F.low) return;
      F.safe(() => {
        const n2 = S.n / 3;
        F.beam(roofAt(s, 0.1, at[0] + 0.05), roofAt(s, 0.9, at[1] - 0.05), 0.09, 0.09, [s * 0.77, 0.64, 0], 'plank2', 1);
        F.beam(roofAt(s, 0.9, at[1] + 0.5), roofAt(s, 0.1, at[2] - 0.05), 0.09, 0.09, [s * 0.77, 0.64, 0], 'plank2', 1);
        L.mark(S, n2, 1);
      });
      for (const z of at) {
        F.safe(() => {
          const n2 = S.n / 3;
          F.beam(roofAt(s, -0.01, z), roofAt(s, 0.16, z), 0.15, 0.15, [0, 0, 1], 'paint', 0.95, true);
          F.beam(roofAt(s, 0.88, z), roofAt(s, 1, z), 0.14, 0.14, [0, 0, 1], 'paint', 0.95);
          L.mark(S, n2, 2);
        }, o);
      }
    });
    if (!F.low) for (const z of [at[0], at[2]]) F.safe(() => {
      const n2 = S.n / 3;
      F.beam(roofAt(-1, 0.65, z), roofAt(1, 0.65, z), 0.08, 0.08, [0, 0, 1], 'plank2', 1);
      L.mark(S, n2, 2);
    });
  }
  /** Canvas lashed over some bays of the grenade frame. */
  const SHEETS = [[[-1, 1], [1, 1]], [[-1, 0], [1, 1]], [[-1, 0]], [[1, 0], [1, 1]], [[-1, 1], [1, 0]]];
  function sheets(S, F, v) {
    const P = K.Sink.prototype;
    S.free();
    SHEETS[v].forEach(([s, bay], q) => {
      let z0 = ROOF.at[bay] + 0.06, z1 = ROOF.at[bay + 1] - 0.06;
      if (s > 0 && bay === 1) z0 = 1.05;
      F.safe(() => {
        const n0 = S.n / 3;
        F.use(['drab', 'brown', 'khaki', 'drab'][(v + q) % 4], 0.72);
        const at = (i, j) => {
          const t = 0.4 + (j / 2) * 0.56, sag = i === 1 && j === 1 ? 0.04 : 0;
          return roofAt(s, t, z0 + ((z1 - z0) * i) / 2, 0.07 - sag).concat(1.02 - sag * 2);
        };
        P.sheet.call(S, 2, 2, at, () => [0, ROOF.deck, (z0 + z1) / 2], false);
        P.sheet.call(S, 2, 2, at, () => [s * 3, ROOF.ridge + 2, (z0 + z1) / 2], false);
        F.use('khaki', 0.8).turn(roofAt(s, 0.4, z0, 0.1), [0, 0, 1], [[0, 0], [0.08, 0.01], [0.09, (z1 - z0) / 2], [0.08, z1 - z0 - 0.01], [0, z1 - z0]], 6);
        L.mark(S, n0, 0);
        if (F.low) return;
        const n1 = S.n / 3;
        for (const c of [0.25, 0.75]) F.beam(roofAt(s, 0.4, z0 + (z1 - z0) * c, 0.08), roofAt(s, 0.96, z0 + (z1 - z0) * c, 0.08), 0.08, 0.06, [0, 0, 1], 'plank2', 0.95);
        L.mark(S, n1, 2);
      });
    });
  }

  // ---------- each tank ----------
  // slots: ['f', side, x, z, y, w, h] on a flank, ['a', x, y, z, w, h] along a deck, ['d', x, y, z, w, h] across a deck.
  const pair = (x, z, y, w, h) => [['f', -1, x, z, y, w, h], ['f', 1, x, z, y, w, h]];
  const rhombDrops = (R, sp) => [...axles(R.axles, R.outer), frameStraps(R), doorDrop(R.outer + sp.out, sp.y - 0.05, sp.z + 0.2, 0.6, (sp.h || 1.3) * 0.75)];
  const liberty = rhomb(9.2, 2.6, 1.25, 0.66), libertySp = { y: 1.4, z: -0.9, out: 0.7, len: 2.6 };
  const kWagen = rhomb(9.6, 2.9, 1.4, 0.75), kSp = { y: 1.55, z: -0.6, out: 0.8, len: 3.6, h: 1.5, busy: true };
  const markV = rhomb(7.8, 2.35, 1.15, 0.66), vSp = { y: 1.3, z: -0.3, out: 0.7 };
  const markI = rhomb(8, 2.45, 1.2, 0.6), iSp = { y: 1.35, z: -0.4, out: 0.8, len: 2.7 };
  const steamSp = { y: 1.4, z: 0.2, out: 0.55, len: 2.2 };
  const mgSides = (x, y, z, len) => [-1, 1].map((s) => [s * x, y, z, (-s * Math.PI) / 2, len, 0.2]);
  const stackBox = (x, y, z) => [-1, 1].map((s) => [s * x - 0.2, y, z - 0.2, s * x + 0.2, y + 1.2, z + 0.2]);

  const PLANS = {
    'usa:combatTank': {
      fixed: [...mgSides(2.085, 1.5, 0.9, 0.6), [0, 1.75, -3.2, 0, 0.9, 0.28]],
      keep: stackBox(0.5, 2.7, 1.8),
      drop: [
        (x, y, z, k) => k === 1 && Math.abs(x) > 1.51 && Math.abs(x) < 1.58 && (Math.abs(z - 1.5) < 0.07 || Math.abs(z - 2.1) < 0.07) && y > 0.5 && y < 2.2,
        doorDrop(2.085, 1.35, 0.4, 0.6, 0.975),
      ],
      menu: ['crates', 'tins', 'rolls', 'drum', 'locker', 'bags', 'timber'],
      slots: [
        ...pair(1.535, 2.1, 1.2, 1.1, 0.55),
        ['d', 0, 2.7, 2.6, 1.5, 0.55],
        ['a', 0.4, 2.7, -0.75, 0.7, 0.5],
        ['a', -0.4, 2.7, -0.75, 0.7, 0.5],
      ],
      *make(S, F) {
        both((s) => {
          K.flank(S, s, 1.535);
          F.safe(() => F.drive(fx(s, 3.7), 1.1, 0.18));
          F.safe(() => F.drive(fx(s, -3.75), 1.75, 0.14));
          F.safe(() => F.tension(fx(s, -3.45), 1.75, 0.55, -s));
          F.safe(() => F.vent(fx(s, 2.1), 1.95, 1.2, 0.5, { pitch: 0.15 }));
          F.safe(() => F.applique(fx(s, -1.3), 1.1, 0.6, 0.7));
          F.rib(fx(s, 2.75), 0.75, fx(s, 2.75), 2.28, 0.12);
          F.safe(() => F.vent(fx(s, -1.25), 1.95, 0.5, 0.6, { pitch: 0.15 }));
          F.safe(() => F.cover(fx(s, 3.0), 1.35, 0.18));
          for (const z of [-1.4, 0.2, 1.9]) F.safe(() => F.chute(fx(s, z), 0.5, 0.45, 0.16));
          F.rib(fx(s, -2.9), 2.36, fx(s, 3.0), 2.36, 0.12);
          F.rib(fx(s, 1.42), 0.7, fx(s, 1.42), 2.28, 0.12);
                  });
        yield;
        sponsons(S, F, 1.535, steamSp);
        K.deck(S, 2.7);
        F.safe(() => F.vent(0.1, -1.05, 1.1, 0.8, { pitch: 0.16 }));
        F.safe(() => F.lid(0, -0.45, 0.1));
        both((s) => F.rib(s * 0.82, 1.2, s * 0.82, -1.5, 0.1));
        K.slope(S, 3.1, 2.7, 3.5, 1.2);
        F.safe(() => F.hatch(0.4, -0.72, 0.56, 0.8, { side: 1 }));
        F.safe(() => F.vent(-0.4, -1.2, 0.56, 0.4, { pitch: 0.15 }));
        both((s) => F.rib(s * 0.82, -0.05, s * 0.82, -1.5, 0.1));
      },
    },
    'usa:siegeTank': {
      fixed: mgSides(0.98, 2.8, -1.0, 0.7),
      keep: [-1, 1].map((s) => [s * 0.5 - 0.14, 2.3, 1.05, s * 0.5 + 0.14, 2.65, 2.9]),
      drop: rhombDrops(liberty, libertySp),
      menu: ['crates', 'rolls', 'tins', 'locker', 'tarp', 'drum', 'timber'],
      slots: [
        ...pair(1.615, 0.95, 1.35, 0.85, 0.6),
        ...pair(1.615, 3.05, 1.3, 0.8, 0.55),
        ['a', -1.96, 2.1, -0.7, 1.0, 0.45],
        ['a', 1.96, 2.1, -0.7, 1.0, 0.45],
        ['a', 0, 2.3, 2.0, 1.5, 0.55],
      ],
      *make(S, F) {
        trackFrame(S, F, liberty);
        both((s) => {
          K.flank(S, s, 1.615);
          F.safe(() => F.applique(fx(s, -2.85), 1.35, 0.85, 0.7));
          F.safe(() => F.vent(fx(s, -2.8), 2.0, 0.7, 0.35, { pitch: 0.15 }));
          F.safe(() => F.vent(fx(s, 2.0), 2.1, 0.8, 0.3, { pitch: 0.15 }));
          F.safe(() => F.applique(fx(s, 0.95), 1.85, 0.75, 0.25));
          F.safe(() => F.applique(fx(s, 3.05), 1.85, 0.6, 0.35));
          F.safe(() => F.cover(fx(s, 2.0), 0.75, 0.1));
          F.safe(() => F.cover(fx(s, 3.65), 1.45, 0.12));
          F.rib(fx(s, 0.48), 0.7, fx(s, 0.48), 2.0, 0.12);
          F.rib(fx(s, 1.45), 0.7, fx(s, 1.45), 2.3, 0.12);
          F.rib(fx(s, 2.58), 0.7, fx(s, 2.58), 2.3, 0.12);
          F.rib(fx(s, -2.3), 0.7, fx(s, -2.3), 2.3, 0.12);
        });
        yield;
        sponsons(S, F, 1.615, libertySp);
        both((s) => {
          S.on([s * 1.05, 2.3, 0], [s * 0.85, 0.1, 0], [-s * 0.1, 0.85, 0]);
          F.safe(() => F.vent(fx(s, -0.3), 0.42, 0.7, 0.5, { pitch: 0.15 }));
          F.safe(() => F.slit(fx(s, -1.5), 0.55, 0.25));
          K.flank(S, s, 1.05);
          F.safe(() => F.flange(fx(s, -1.0), 2.8, 0.2), { fixed: true });
        });
        tail(S, F, liberty, -1.02, 0.5);
      },
    },
    'ger:combatTank': {
      fixed: [-1, 1].flatMap((s) => [[s * 0.4, 1.6, 3.65, Math.PI, 0.6, 0.2], [s * 1.2, 1.6, -3.2, -0.9 * s, 0.6, 0.2], [s * 1.55, 1.65, -0.7 * s, (-s * Math.PI) / 2, 0.6, 0.2], [s * 1.55, 1.65, -2.2 * s, (-s * Math.PI) / 2, 0.6, 0.2]]),
      keep: [],
      drop: [
        (x, y, z, k) => (k === 6 || k === 1) && y > 2.72 && y < 2.83 && z > 1.15 && z < 2.25 && Math.abs(x) < 1.1,
        (x, y, z, k) => k === 1 && Math.abs(x) > 1.52 && Math.abs(x) < 1.59 && y > 0.85 && y < 2.0 && [0, 1, 2, 3, 4].some((i) => Math.abs(z + 2.65 - (i * 5.3) / 4) < 0.05),
        Object.assign((x, y, z, k) => k !== 0 && Math.abs(Math.abs(x) - 1.55) < 0.12 && Math.abs(z - 0.5 * Math.sign(x)) < 0.35 && Math.abs(y - 1.4) < 0.58, { door: [1.55, 1.4, 0.5, 0.6, 1.1, true] }),
      ],
      menu: ['crates', 'rolls', 'locker', 'tins', 'tarp', 'drum', 'timber'],
      slots: [
        ['f', -1, 1.55, 1.45, 1.3, 0.85, 0.5],
        ['f', 1, 1.55, -1.45, 1.3, 0.85, 0.5],
        ['f', -1, 1.55, -2.4, 1.4, 0.55, 0.5],
        ['f', 1, 1.55, 2.4, 1.4, 0.55, 0.5],
        ['d', 0, 2.75, -1.5, 1.5, 0.55],
        ['d', -0.2, 2.75, 2.5, 1.5, 0.4],
      ],
      *make(S, F) {
        both((s) => {
          K.flank(S, s, 1.55);
          const dz = 0.5 * s;
          if (F.dropped.has(s)) { if (!F.safe(() => F.crew(fx(s, dz), 1.42, 0.56, 0.85, s))) { F.dropped.delete(s); F.doorTrim(fx(s, dz), 1.4, 0.6, 1.0, s); } }
          else F.doorTrim(fx(s, dz), 1.4, 0.6, 1.0, s);
          F.safe(() => F.vent(fx(s, -1.45 * s), 1.8, 0.75, 0.28, { pitch: 0.15 }));
          F.safe(() => F.applique(fx(s, -0.15 * s), 1.45, 0.5, 0.8));
          F.safe(() => F.applique(fx(s, -2.5 * s), 1.4, 0.3, 0.8));
          F.rib(fx(s, -2.7), 0.95, fx(s, 2.7), 0.95, 0.1);
          for (const z of [0.98, -0.98]) F.rib(fx(s, z), 1.02, fx(s, z), 1.98, 0.12);
          S.on([s * 1.55, 2.05, 0], [s * 0.7, 0.3, 0], [-s * 0.3, 0.7, 0]);
          F.safe(() => F.vent(fx(s, 1.6), 0.38, 1.0, 0.45, { pitch: 0.15 }));
          F.safe(() => F.applique(fx(s, -1.5), 0.38, 1.1, 0.48));
          F.safe(() => F.slit(fx(s, -0.2), 0.45, 0.3));
        });
        yield;
        K.deck(S, 2.75);
        both((s) => F.safe(() => F.vent(s * 0.6, -1.75, 0.95, 0.9, { pitch: 0.16 }), { pipe: true }));
        both((s) => F.safe(() => F.lid(s * 0.55, 2.3, 0.22)));
        K.rear(S, 0.75);
        F.safe(() => F.hatch(0, 3.05, 0.8, 0.36, { side: -1 }));
        K.slope(S, 2.75, 2.75, 3.65, 2.2);
        F.safe(() => F.hatch(0, -0.52, 0.75, 0.5, { side: -1 }));
        K.rear(S, 3.65);
        F.safe(() => F.vent(0, 1.15, 0.5, 0.3, { pitch: 0.15 }));
      },
    },
    'ger:siegeTank': {
      fixed: [],
      keep: stackBox(0.5, 3.05, 2.2),
      drop: [...rhombDrops(kWagen, kSp), (x, y, z, k) => (k === 6 || k === 1) && y > 3.02 && y < 3.14 && z > 0.05 && z < 1.55 && Math.abs(x) < 0.9],
      menu: ['crates', 'drum', 'rolls', 'tins', 'timber', 'locker', 'tarp'],
      slots: [
        ...pair(1.81, 1.65, 1.5, 0.7, 0.6),
        ...pair(1.81, 3.55, 1.4, 0.65, 0.55),
        ...pair(2.61, 0.3, 1.4, 0.6, 0.55),
        ['d', -0.1, 3.05, 2.75, 1.4, 0.45],
        ['a', -2.2, 2.35, -0.6, 1.2, 0.45],
      ],
      *make(S, F) {
        trackFrame(S, F, kWagen);
        both((s) => {
          K.flank(S, s, 1.81);
          F.safe(() => F.vent(fx(s, 2.6), 2.35, 0.8, 0.3, { pitch: 0.15 }));
          F.safe(() => F.applique(fx(s, -3.1), 1.15, 0.7, 0.4));
          F.safe(() => F.cover(fx(s, 2.6), 0.85, 0.14));
          F.rib(fx(s, 2.05), 0.7, fx(s, 2.05), 2.6, 0.12);
          F.rib(fx(s, 3.15), 0.85, fx(s, 3.15), 2.6, 0.12);
          F.rib(fx(s, -2.55), 0.7, fx(s, -2.55), 2.6, 0.12);
          K.flank(S, s, 1.0);
          F.safe(() => F.vent(fx(s, 1.0), 2.85, 1.2, 0.25, { pitch: 0.15 }));
          F.safe(() => F.slit(fx(s, -1.2), 2.85, 0.3));
        });
        yield;
        sponsons(S, F, 1.81, kSp);
        both((s) => {
          K.flank(S, s, 2.61);
          F.safe(() => F.crew(fx(s, -1.15), 1.45, 0.5, 0.8, s));
        });
        K.deck(S, 3.05);
        both((s) => F.safe(() => F.vent(s * 0.5, -0.85, 0.75, 1.3, { pitch: 0.17 })));
        F.safe(() => F.lid(0.5, 0.75, 0.2));
        tail(S, F, kWagen, -1.25, 0.55);
      },
    },
    'uk:combatTank': {
      fixed: [[0, 1.85, -2.65, 0, 0.6, 0.2]],
      keep: [[0.36, 2.05, -0.95, 0.64, 2.35, 1.05], [-0.75, 2.05, -0.85, -0.65, 2.8, 0.85], [0.65, 2.05, -0.85, 0.75, 2.8, 0.85]],
      drop: [...rhombDrops(markV, vSp), Object.assign((x, y, z, k) => (k === 5 || k === 4) && Math.abs(x + 0.45) < 0.22 && y > 2.0 && y < 2.45 && Math.abs(z + 0.2) < 0.7, { far: true })],
      menu: ['rolls', 'fascine', 'crates', 'tins', 'bags', 'timber', 'tarp'],
      slots: [
        ...pair(1.515, 1.55, 1.3, 0.9, 0.55),
        ...pair(1.515, 2.5, 1.2, 0.7, 0.5),
        ['a', -0.3, 2.05, -0.1, 1.3, 0.5],
        ['a', -1.86, 2.0, -0.1, 0.9, 0.45],
        ['a', 1.86, 2.0, -0.1, 0.9, 0.45],
      ],
      *make(S, F) {
        trackFrame(S, F, markV);
        both((s) => {
          K.flank(S, s, 1.515);
          F.safe(() => F.applique(fx(s, -1.95), 1.4, 0.55, 0.8));
          F.safe(() => F.vent(fx(s, 1.55), 1.85, 0.8, 0.28, { pitch: 0.15 }));
          F.rib(fx(s, 1.0), 0.7, fx(s, 1.0), 2.05, 0.12);
          F.rib(fx(s, 2.08), 0.7, fx(s, 2.08), 2.05, 0.12);
          F.rib(fx(s, -1.62), 0.8, fx(s, -1.62), 2.05, 0.12);
        });
        yield;
        sponsons(S, F, 1.515, vSp);
        K.deck(S, 2.05);
        F.safe(() => F.vent(0, 1.15, 1.1, 0.35, { pitch: 0.15 }));
        F.safe(() => F.lid(0.15, -0.3, 0.14));
        both((s) => {
          S.free();
          F.safe(() => {
            const n0 = S.n / 3;
            F.beam([s * 0.7, 2.08, -0.75], [s * 0.7, 2.72, -0.3], 0.08, 0.08, [1, 0, 0], 'paint', 0.95);
            F.beam([s * 0.7, 2.08, 0.75], [s * 0.7, 2.72, 0.3], 0.08, 0.08, [1, 0, 0], 'paint', 0.95);
            L.mark(S, n0, 2);
          }, { pipe: true });
        });
        K.rear(S, -1.45);
        F.safe(() => F.hatch(0, 2.38, 0.55, 0.4, { side: -1 }));
        tail(S, F, markV, -0.6, 0.7);
      },
    },
    'uk:siegeTank': {
      fixed: [],
      keep: [[0.36, 2.15, -0.85, 0.64, 2.45, 0.75], [0.4, 2.2, 0.68, 0.6, 2.85, 0.9]],
      drop: [...rhombDrops(markI, iSp), Object.assign((x, y, z, k) => (k === 4 || (k === 2 && z > -1.05 && z < 2.45 && Math.abs(Math.abs(x) / 0.225 - Math.round(Math.abs(x) / 0.225)) < 0.06 && Math.abs(x) > 0.1 && Math.abs(x) < 0.75 && Math.abs(y - (3.2 - Math.abs(x) * 1.15)) < 0.03)) && Math.abs(x) < 1.0 && y > 2.1 && y < 3.3 && z > -1.3 && z < 2.7, { far: true })],
      menu: ['fascine', 'tins', 'rolls', 'crates', 'timber', 'bags', 'drum'],
      slots: [
        ...pair(1.535, 1.5, 1.25, 0.8, 0.55),
        ...pair(1.535, 2.45, 1.25, 0.75, 0.5),
        ['a', -0.25, 2.15, 1.5, 1.0, 0.5],
        ['a', -1.93, 2.05, -0.2, 1.0, 0.5],
        ['a', 1.93, 2.05, -0.2, 1.0, 0.5],
      ],
      *make(S, F) {
        trackFrame(S, F, markI);
        both((s) => {
          K.flank(S, s, 1.535);
          F.safe(() => F.applique(fx(s, -2.1), 1.45, 0.45, 0.8));
          F.safe(() => F.vent(fx(s, 1.6), 1.88, 0.9, 0.3, { pitch: 0.15 }));
          F.rib(fx(s, 1.03), 0.7, fx(s, 1.03), 2.15, 0.12);
          F.rib(fx(s, 2.0), 0.7, fx(s, 2.0), 2.15, 0.12);
          F.rib(fx(s, -1.82), 0.8, fx(s, -1.82), 2.15, 0.12);
        });
        yield;
        sponsons(S, F, 1.535, iSp);
        K.deck(S, 2.15);
        F.safe(() => F.vent(-0.25, 0.15, 0.7, 1.0, { pitch: 0.16 }));
        K.rear(S, -1.55);
        F.safe(() => F.hatch(0, 2.5, 0.6, 0.42, { side: -1 }));
        tail(S, F, markI, -0.95, 0.42);
        roof(S, F);
      },
      far: roof,
      extra: sheets,
    },
  };

  /** What each slot holds in load v. One slot stays empty. */
  function loadList(plan, v) {
    const n = plan.slots.length, empty = (v * 2 + 3) % n;
    return plan.slots.map((q, i) => (i === empty ? null : plan.menu[(v + i * 3) % plan.menu.length]));
  }
  function stow(S, F, plan, v) {
    const list = loadList(plan, v);
    plan.slots.forEach((q, i) => {
      if (!list[i]) return;
      let x = 0, y = 0, w, h;
      if (q[0] === 'f') { K.flank(S, q[1], q[2]); x = fx(q[1], q[3]); y = q[4]; w = q[5]; h = q[6]; } else {
        if (q[0] === 'a') F.along(q[1], q[2], q[3]); else { K.deck(S, q[2]); x = q[1]; y = -q[3]; }
        w = q[4]; h = q[5];
      }
      const flat = q[0] !== 'f', a = S.n;
      if (!F.room(x, y, w, h, 0.3) && !F.room(x, y, w * 0.8, h, 0.3)) { stats.skipped++; list[i] = null; return; }
      if (!F.safe(() => F.load(list[i], x, y, w, h, flat, v)) && !F.safe(() => F.load(list[i], x, y, w * 0.8, h * 0.9, flat, v))) list[i] = null;
      else if (F.held) F.held.push(a, S.n);
    });
    const a = S.n;
    if (plan.extra) plan.extra(S, F, v);
    if (F.held && S.n > a) F.held.push(a, S.n);
    return list;
  }

  // ---------- building ----------
  const scatter = (list) => list.map((q, i) => [((i + 1) * 0.618034) % 1, q]).sort((a, b) => a[0] - b[0]).map((q) => q[1]);
  /** Replaced frame, casters, core, then whole fittings one at a time, then rivets. */
  function sort(S) {
    const n = S.n / 3, out = new Uint32Array(n), tiers = [[], [], [], [], []], heads = [], seen = new Map();
    let o = 0;
    const put = (t) => { out[o++] = t; };
    for (let t = 0; t < n; t++) {
      if (S.kind[t] === 3) heads.push([t]);
      else if (S.kind[t] === 2) heads[heads.length - 1].push(t);
      else {
        const tier = S.tier[t] === undefined ? 1 : S.tier[t], id = tier < 2 ? -1 - tier : S.piece[t];
        if (!seen.has(id)) { const l = []; seen.set(id, l); tiers[tier + 1].push(l); }
        seen.get(id).push(t);
      }
    }
    const ends = [], cuts = [];
    for (let i = 0; i < 5; i++) {
      const c = [o * 3];
      for (const l of i < 3 ? tiers[i] : scatter(tiers[i])) { for (const t of l) put(t); c.push(o * 3); }
      ends.push(o * 3);
      if (i > 2) cuts.push(c);
    }
    const c = [o * 3];
    for (const l of scatter(heads)) { for (const t of l) put(t); c.push(o * 3); }
    cuts.push(c);
    return { order: out, ao: ends[0], cast: ends[1], core: ends[2], mid: ends[3], flat: ends[4], cuts };
  }

  const made = new WeakMap(), worn = new Map(), wrecks = new Set(), source = new WeakMap(), wreckKits = new WeakMap(), shares = new WeakMap();
  let THREE = null;
  const planOf = (obj) => {
    const key = obj && obj.userData && obj.userData.key;
    if (!key || /:p$/.test(key)) return null;
    const k = key.split(':');
    return PLANS[k[0] + ':' + k[1]] || null;
  };
  const usable = (m) => !!(m && m.isMesh && m.geometry && !m.geometry.index && K.ATTR.every(([n, s]) => (m.geometry.attributes[n] ? m.geometry.attributes[n].itemSize === s : n === 'run')) && Object.keys(m.geometry.attributes).every((n) => K.ATTR.some((a) => a[0] === n)));
  function hosts(obj) {
    const lod = obj.children[0];
    if (!lod || !lod.isLOD || lod.levels.length !== 2 || !usable(lod.levels[0].object) || !usable(lod.levels[1].object)) return null;
    return [lod.levels[0].object, lod.levels[1].object];
  }

  /**
   * For each corner, the first corner in the same stretch that is equal to it bit for bit. The index points
   * there, so the GPU shades it once. The shared buffer and the order of the triangles stay as they were.
   */
  function* twins(shared, cuts) {
    const arrs = [], sizes = [];
    for (const k in shared.attributes) {
      const a = shared.attributes[k], f = a.array;
      arrs.push(new Int32Array(f.buffer, f.byteOffset, f.length));
      sizes.push(a.itemSize);
    }
    const whole = cuts[cuts.length - 1], out = new Uint32Array(whole);
    let size = 1;
    while (size < whole * 2) size <<= 1;
    const table = new Int32Array(size).fill(-1), used = new Int32Array(whole), P = arrs[0], Q = arrs[1];
    const same = (a, b) => {
      for (let n = 0; n < arrs.length; n++) {
        const x = arrs[n], k = sizes[n];
        for (let c = 0; c < k; c++) if (x[a * k + c] !== x[b * k + c]) return false;
      }
      return true;
    };
    let welded = 0;
    for (let s = 0; s + 1 < cuts.length; s++) {
      const a = cuts[s], b = cuts[s + 1];
      let n = 0;
      for (let i = a; i < b; i++) {
        let h = Math.imul(P[i * 3], 0x9e3779b1) ^ Math.imul(P[i * 3 + 1], 0x85ebca6b) ^ Math.imul(P[i * 3 + 2], 0xc2b2ae35) ^ Math.imul(Q[i * 3] ^ (Q[i * 3 + 1] >>> 3) ^ (Q[i * 3 + 2] >>> 7), 0x27d4eb2f);
        h = (h ^ (h >>> 15)) & (size - 1);
        for (;; h = (h + 1) & (size - 1)) {
          const j = table[h];
          if (j < 0) { table[h] = i; used[n++] = h; out[i] = i; break; }
          if (same(i, j)) { out[i] = j; welded++; break; }
        }
        if ((i & 8191) === 8191) yield;
      }
      for (let i = 0; i < n; i++) table[used[i]] = -1;
    }
    stats.corners += whole; stats.welded += welded;
    return out;
  }

  function* rebuild(geo, plan, N, C, far) {
    const A = geo.attributes, P = A.position.array, Sf = A.surf.array, R = A.run ? A.run.array : null;
    const S = new K.Sink(far ? 4000 : 14000);
    const F = tools(S, N, C, far);
    const drop = new Uint8Array(P.length / 9);
    const rules = far ? plan.drop.filter((r) => r.far) : plan.drop;
    F.dropped = new Set();
    const door = rules.find((r) => r.door);
    if (door) both((s) => {
      const [x, y, z, w, h, skew] = door.door;
      K.flank(S, s, x);
      if (F.clear(fx(s, skew ? z * s : z), y, w + 0.1, h + 0.1, 0.02)) F.dropped.add(s);
    });
    for (let t = 0; t < drop.length; t++) {
      const i = t * 3, k = Math.round(Sf[i * 4]);
      if ((R && R[i * 4 + 3]) || k === 3 || k === 7 || k === 0) continue;
      const x = (P[i * 3] + P[i * 3 + 3] + P[i * 3 + 6]) / 3, y = (P[i * 3 + 1] + P[i * 3 + 4] + P[i * 3 + 7]) / 3, z = (P[i * 3 + 2] + P[i * 3 + 5] + P[i * 3 + 8]) / 3;
      for (let r = 0; r < rules.length; r++) {
        const rule = rules[r];
        if (!rule(x, y, z, k) || !rule(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], k) || !rule(P[i * 3 + 3], P[i * 3 + 4], P[i * 3 + 5], k) || !rule(P[i * 3 + 6], P[i * 3 + 7], P[i * 3 + 8], k)) continue;
        drop[t] = r + 1;
        break;
      }
    }
    yield;
    if (far) { if (plan.far) plan.far(S, F); } else yield* plan.make(S, F);
    let dropped = 0;
    for (let t = 0; t < drop.length; t++) {
      if (drop[t] && rules[drop[t] - 1] === door && !F.dropped.has(Math.sign(P[t * 9]))) drop[t] = 0;
      drop[t] = drop[t] ? 1 : 0;
      dropped += drop[t];
    }
    const from = P.length / 3 - dropped * 3;
    // The fixed fittings are built once and each load is laid over them.
    const n0 = S.n, h0 = S.heads.length, p0 = S.pieces, seed = S.seed;
    const base = yield* K.join(THREE, geo, drop, { n: 0, d: S.d });
    const st = K.STRIDE, loads = [];
    let total = n0;
    for (let v = 0; v < LOADS; v++) {
      S.n = n0; S.kind.length = S.tier.length = S.piece.length = n0 / 3; S.heads.length = h0; S.pieces = p0; S.seed = seed + v;
      S.free();
      F.held = [];
      const list = stow(S, F, plan, v);
      for (let i = v ? n0 : 0; i < S.n; i++) {
        if (S.d[i * st + 11] < 2) S.d[i * st + 12] = 0; // no bright flakes on small edges
        if (!Number.isFinite(S.d[i * st] + S.d[i * st + 1] + S.d[i * st + 2])) throw new Error('bad vertex');
      }
      if (far) for (let t = 0; t < S.n / 3; t++) if (S.tier[t] > 1) S.tier[t] = 1;
      const end = sort(S), at = from + total, held = [];
      for (let i = 0; i < F.held.length; i += 2) {
        const box = [9, 9, 9, -9, -9, -9];
        for (let k = F.held[i]; k < F.held[i + 1]; k++) for (let c = 0; c < 3; c++) {
          box[c] = Math.min(box[c], S.d[k * st + c]);
          box[c + 3] = Math.max(box[c + 3], S.d[k * st + c]);
        }
        held.push({ a: at + F.held[i] - n0, b: at + F.held[i + 1] - n0, box });
      }
      loads.push({ list, end, at, n: S.n - n0, d: S.d.slice(n0 * st, S.n * st), held });
      total += S.n - n0;
      yield;
    }
    // One buffer holds the hull, the fixed fittings and every load. Each load picks its own with an index.
    let bytes = 0, off = 0;
    const fixed = from + n0, whole = from + total, shared = new THREE.BufferGeometry(), core = new THREE.BufferGeometry();
    for (const [name, k] of K.ATTR) {
      const src = base.attributes[name];
      if (src) {
        const arr = new Float32Array(whole * k);
        arr.set(src.array);
        for (let i = 0, q = off, o = from * k; i < n0; i++, q += st, o += k) for (let c = 0; c < k; c++) arr[o + c] = S.d[q + c];
        for (const l of loads) for (let i = 0, q = off, o = l.at * k; i < l.n; i++, q += st, o += k) for (let c = 0; c < k; c++) arr[o + c] = l.d[q + c];
        shared.setAttribute(name, new THREE.BufferAttribute(arr, k));
        core.setAttribute(name, new THREE.BufferAttribute(arr.subarray(0, fixed * k), k));
        bytes += arr.byteLength;
        yield;
      }
      off += k;
    }
    core.computeBoundingBox();
    core.computeBoundingSphere();
    const Q = shared.attributes.position.array, out = [];
    const cuts = [0, from, fixed];
    for (const l of loads) { for (const h of l.held) cuts.push(h.a, h.b); cuts.push(l.at + l.n); }
    const twin = yield* twins(shared, cuts.sort((a, b) => a - b));
    for (let v = 0; v < LOADS; v++) {
      const { list, end, at, n, held } = loads[v], g = new THREE.BufferGeometry();
      const I = whole < 65535 ? new Uint16Array(fixed + n) : new Uint32Array(fixed + n);
      for (let i = 0; i < from; i++) I[i] = twin[i];
      for (let t = 0; t < end.order.length; t++) {
        const e = end.order[t] * 3, k = e < n0 ? from + e : at + e - n0, o = from + t * 3;
        I[o] = twin[k]; I[o + 1] = twin[k + 1]; I[o + 2] = twin[k + 2];
      }
      for (const name in shared.attributes) g.setAttribute(name, shared.attributes[name]);
      g.setIndex(new THREE.BufferAttribute(I, 1));
      bytes += I.byteLength;
      g.boundingBox = core.boundingBox.clone();
      for (let i = at * 3; i < (at + n) * 3; i += 3) {
        const b = g.boundingBox;
        if (Q[i] < b.min.x) b.min.x = Q[i]; else if (Q[i] > b.max.x) b.max.x = Q[i];
        if (Q[i + 1] < b.min.y) b.min.y = Q[i + 1]; else if (Q[i + 1] > b.max.y) b.max.y = Q[i + 1];
        if (Q[i + 2] < b.min.z) b.min.z = Q[i + 2]; else if (Q[i + 2] > b.max.z) b.max.z = Q[i + 2];
      }
      const ball = (g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere())), c = ball.center;
      let r2 = 0;
      for (let i = 0; i < fixed * 3; i += 3) r2 = Math.max(r2, (Q[i] - c.x) ** 2 + (Q[i + 1] - c.y) ** 2 + (Q[i + 2] - c.z) ** 2);
      for (let i = at * 3; i < (at + n) * 3; i += 3) r2 = Math.max(r2, (Q[i] - c.x) ** 2 + (Q[i + 1] - c.y) ** 2 + (Q[i + 2] - c.z) ** 2);
      ball.radius = Math.sqrt(r2);
      yield;
      g.userData = Object.assign({}, geo.userData, { tankKit: { load: v, list, from, dropped, ao: from + end.ao, cast: from + end.cast, core: from + end.core, mid: from + end.mid, flat: from + end.flat, cuts: end.cuts.map((c) => c.map((q) => q + from)) } });
      source.set(g, geo);
      shares.set(g, { core, shared, held });
      out.push(g);
    }
    return { out, bytes, fixed };
  }

  function* job(src, obj, plan) {
    const N = D.FPWW1.livery(obj.userData.nation);
    const C = yield* survey(obj, src[0], plan);
    const near = yield* rebuild(src[0], plan, N, C, false);
    const far = yield* rebuild(src[1], plan, N, C, true);
    return { near: near.out, far: far.out, C, bytes: near.bytes + far.bytes, fixed: near.fixed };
  }

  function advance(obj, ms) {
    const plan = planOf(obj), list = hosts(obj);
    if (!list) return { bad: true };
    const src = list[0].geometry;
    let B = made.get(src);
    if (!B) made.set(src, (B = { out: null, bad: false, ms: 0, longest: 0, src: list.map((m) => m.geometry) }));
    if (B.out || B.bad || ms < 0) return B;
    if (!B.job) B.job = job(B.src, obj, plan);
    const end = now() + ms;
    own(() => {
      try {
        for (;;) {
          const t0 = now(), s = B.job.next(), dt = now() - t0;
          B.ms += dt; B.longest = Math.max(B.longest, dt);
          stats.ms += dt; stats.longest = Math.max(stats.longest, dt);
          if (s.done) {
            B.out = s.value; B.job = null; stats.built++;
            if (B.late) stats.late++;
            const n = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
            stats.bytes += B.out.bytes;
            stats.models[obj.userData.key] = { ms: +B.ms.toFixed(2), longest: +B.longest.toFixed(2), bytes: B.out.bytes, before: B.src.map(n), after: [n(B.out.near[0]), n(B.out.far[0])], loads: B.out.near.map((g) => g.userData.tankKit.list) };
            break;
          }
          if (now() >= end) break;
        }
      } catch (e) {
        B.bad = true; B.job = null; B.out = null; stats.failed++;
        if (global.console) console.warn('tank fittings skipped', e);
      }
    });
    return B;
  }

  const ready = () => !api.off && !!kit() && !!D.FPWW1 && !!D.FPWW1.livery && !!D.FPArmor;
  const fits = (obj) => !!(planOf(obj) && obj.children[0] && obj.children[0].isLOD);

  /** Build ahead of need, about `ms` at a time. True once done. */
  function prepare(three, obj, ms) {
    THREE = three;
    try {
      if (!ready() || !fits(obj) || worn.has(obj) || wrecks.has(obj)) return true;
      if (D.FPWW1.prepareNumbers && !D.FPWW1.prepareNumbers(obj, ms)) return false;
      const had = made.get(obj.children[0].levels[0].object.geometry), done = had && had.out;
      const B = advance(obj, ms);
      if (B.out && !done && !B.late) stats.ahead++;
      return !!(B.out || B.bad);
    } catch (e) { stats.failed++; return true; }
  }

  /** With `later`, a model not yet built is left to sync() and the tank keeps its plain hull meanwhile. */
  function fit(three, obj, id, later) {
    THREE = three;
    if (!ready() || !fits(obj)) return false;
    if (worn.has(obj) || wrecks.has(obj)) return true;
    if (obj.broken) return false;
    const t0 = now();
    try {
      const list = hosts(obj);
      if (!list) return false;
      const had = made.get(list[0].geometry);
      if (later && (!had || (!had.out && !had.bad))) {
        const B = had || advance(obj, -1);
        if (!B.out && !B.bad) {
          B.late = true;
          if (!waiting.has(obj)) waiting.set(obj, { id, obj });
          return false;
        }
      }
      if (!had || (!had.out && !had.late)) stats.late++;
      const B = advance(obj, Infinity);
      if (!B.out || list.some((m, i) => m.geometry !== B.src[i])) return false;
      const v = loadOf(id);
      const W = { list: [[list[0], B.src[0], B.out.near[v]], [list[1], B.src[1], B.out.far[v]]], gone: () => strip(obj), obj, e: 0, seen: -9, full: false, k: -1 };
      worn.set(obj, W);
      for (const [m, , g] of W.list) { m.geometry = g; owner.set(m, W); thin(m); }
      if (worn.size === 1) fresh = true;
      obj.addEventListener('removed', W.gone);
      hook();
      stats.worn = worn.size;
      stats.longestFit = Math.max(stats.longestFit, now() - t0);
      return true;
    } catch (e) { stats.failed++; strip(obj); return false; }
  }

  // ---------- late builds ----------
  const LATE = 2; // ms a frame
  const waiting = new Map(), easing = new Map();
  function tend() {
    const t0 = now();
    let B = null;
    for (const w of waiting.values()) {
      if (!w.obj.parent || w.obj.charred || w.obj.broken) { waiting.delete(w.obj); continue; }
      if (!B) {
        const lod = w.obj.children[0], had = made.get(lod.levels[0].object.geometry);
        if (had && !had.out && !had.bad) {
          if (!had.numbered && D.FPWW1.prepareNumbers && !D.FPWW1.prepareNumbers(w.obj, LATE)) B = had;
          else { had.numbered = true; B = advance(w.obj, LATE); }
        }
      }
    }
    stats.waiting = waiting.size;
    stats.longestFrame = Math.max(stats.longestFrame, now() - t0);
  }

  // ---------- what each pass draws ----------
  // Meters, as seen without zoom, over which the flat fittings, the small ones and the rivets thin out.
  const THIN = [[26, 38], [18, 26], [14, 19]];
  const FULL = 4; // tanks that wear the whole kit at once
  const LESS = THIN[1][1]; // the others are drawn as if this far away
  const owner = new WeakMap();
  const cast = (r, o, c, sc, g) => { if (g && source.has(g)) g.setDrawRange(0, g.userData.tankKit.cast); };
  const castDone = (r, o, c, sc, g) => { if (g && source.has(g)) g.setDrawRange(0, Infinity); };
  const drawn = (r, s, c, g) => { if (g && source.has(g)) g.setDrawRange(0, Infinity); };
  function shown(g, e) {
    const k = g.userData.tankKit;
    for (let i = 2; i >= 0; i--) {
      const c = k.cuts[i], [a, b] = THIN[i];
      if (e <= a) return c[c.length - 1];
      if (e < b) return c[Math.round(((c.length - 1) * (b - e)) / (b - a))];
    }
    return k.core;
  }
  let frame = 0, eye = null, fresh = true, drew = false;
  const far = (m, c) => {
    const e = m.matrixWorld.elements, p = c.matrixWorld.elements;
    return (Math.hypot(e[12] - p[12], e[13] - p[13], e[14] - p[14]) * 1.73) / c.projectionMatrix.elements[5];
  };
  const crowd = [];
  const rank = (W) => W.e * (W.full ? 0.85 : 1);
  function choose(snap) {
    crowd.length = 0;
    for (const W of worn.values()) {
      if (snap) {
        const m = W.list[0][0], a = m.matrixWorld.elements, c = eye.matrixWorld.elements;
        const dx = a[12] - c[12], dy = a[13] - c[13], dz = a[14] - c[14], ahead = -(dx * c[8] + dy * c[9] + dz * c[10]);
        const side = Math.abs(dx * c[0] + dy * c[1] + dz * c[2]) - 4;
        if (!W.obj.visible || !W.obj.parent || ahead < -3 || side * eye.projectionMatrix.elements[0] > ahead + 4) { W.k = -1; W.full = false; continue; }
        W.e = far(m, eye); W.seen = frame;
      } else if (W.seen < frame - 2) { W.k = -1; W.full = false; continue; }
      crowd.push(W);
    }
    crowd.sort((a, b) => rank(a) - rank(b));
    for (let i = 0; i < crowd.length; i++) {
      const W = crowd[i];
      W.full = i < FULL;
      const to = W.full ? 0 : 1;
      W.k = W.k < 0 || snap ? to : W.k < to ? Math.min(to, W.k + 0.025) : Math.max(to, W.k - 0.025);
    }
    stats.full = Math.min(FULL, crowd.length);
  }
  /** vary() of js/fp/armor.js sets its own hook after fit(), so this one is laid over it. */
  function thin(m) {
    if (m.onBeforeRender === m.tankKitHook) return;
    const was = m.onBeforeRender;
    m.tankKitWas = was;
    m.onBeforeShadow = cast;
    m.onAfterShadow = castDone;
    m.onAfterRender = drawn;
    m.tankKitHook = m.onBeforeRender = function (r, s, c, g) {
      if (g && source.has(g) && c && c.projectionMatrix) {
        const W = owner.get(m);
        let e = far(m, c);
        if (W && c.isPerspectiveCamera && worn.get(W.obj) === W && !(D.FPPrelink && D.FPPrelink.walking)) {
          eye = c; drew = true;
          if (fresh) { fresh = false; choose(true); }
          if (W.list[0][0] === m || W.seen < frame) W.e = e;
          W.seen = frame;
          if (W.k < 0) {
            W.full = crowd.length < FULL;
            W.k = W.full ? 0 : 1;
            crowd.push(W);
          }
          if (W.k > 0 && e < LESS) e += (LESS - e) * W.k;
        }
        // The occlusion pass sees the hull as it was.
        g.setDrawRange(0, s && s.overrideMaterial ? g.userData.tankKit.ao : shown(g, e));
      }
      return was.apply(this, arguments);
    };
  }

  function strip(obj) {
    waiting.delete(obj);
    const W = worn.get(obj);
    if (!W) return;
    for (const [m, src, g] of W.list) if (m.geometry === g) m.geometry = src;
    easing.delete(obj);
    obj.removeEventListener('removed', W.gone);
    worn.delete(obj);
    stats.worn = worn.size;
    if (!worn.size) { fresh = true; crowd.length = 0; }
  }

  let hooked = false;
  function hook() {
    if (hooked) return;
    hooked = true;
    const was = D.FPWW1.wreck;
    D.FPWW1.wreck = function (obj) {
      waiting.delete(obj);
      const W = worn.get(obj);
      if (W) {
        // The load burns with the hull.
        obj.removeEventListener('removed', W.gone);
        worn.delete(obj);
        easing.delete(obj);
        wrecks.add(obj);
        W.k = -1;
        for (const [m] of W.list) thin(m);
        const gone = () => { obj.removeEventListener('removed', gone); wrecks.delete(obj); for (const [m, src, g] of W.list) if (m.geometry === g) m.geometry = src; };
        obj.addEventListener('removed', gone);
        W.gone = gone;
        wreckKits.set(obj, W);
        stats.worn = worn.size;
      }
      return was.apply(this, arguments);
    };
  }

  /** Once a frame in the tank view. `on` is false elsewhere. */
  function sync(three, views, on) {
    if (!on || api.off) {
      if (worn.size) for (const obj of [...worn.keys()]) strip(obj);
      waiting.clear();
      stats.waiting = 0;
      fresh = true; drew = false; crowd.length = 0; eye = null;
      if (wrecks.size) for (const obj of [...wrecks]) {
        const W = wreckKits.get(obj);
        if (W && !obj.broken) W.gone();
      }
      return;
    }
    if (waiting.size) tend();
    for (const v of views.values()) {
      if (v && v.obj && waiting.size && (v.driven || v.tankKit === false)) waiting.delete(v.obj);
      if (!v || !v.obj || v.tankKit === false) continue;
      let W = worn.get(v.obj);
      if (!W) {
        if (v.driven || !fits(v.obj)) { v.tankKit = false; continue; }
        const w = waiting.get(v.obj);
        if (!w) {
          if (!fit(three, v.obj, v.u && v.u.id, true)) {
            if (ready() && !waiting.has(v.obj)) v.tankKit = false;
            continue;
          }
        } else {
          const B = made.get(v.obj.children[0].levels[0].object.geometry);
          if (B && !B.out && !B.bad) continue;
          if (!fit(three, v.obj, w.id, true)) { if (ready() && !waiting.has(v.obj)) v.tankKit = false; waiting.delete(v.obj); continue; }
          waiting.delete(v.obj);
          if (!D.FPDetail || D.FPDetail.off || !D.FPDetail.eases) stats.snapped++;
          else easing.set(v.obj, { k: 0, list: worn.get(v.obj).list, waited: 0 });
        }
        W = worn.get(v.obj);
      }
      for (let i = 0; i < W.list.length; i++) thin(W.list[i][0]);
    }
    stats.waiting = waiting.size;
    if (drew) { frame++; drew = false; }
    if (!fresh && eye) choose(false);
  }

  const api = (D.FPTankKit = {
    off, stats, prepare, fit, strip, sync, fits, shown, loadOf, LOADS,
    wears: (obj) => worn.has(obj) || wrecks.has(obj),
    /** The plain geometry a rebuilt hull was made from. */
    plain: (geo) => source.get(geo) || null,
    /** The hull and fixed fittings all loads share, and where this load lies in the shared buffer. */
    share: (geo) => shares.get(geo) || null,
    /** Late kits on their way in, for js/fp/detail.js. */
    easing,
    eased: (obj, snapped) => { if (easing.delete(obj)) stats[snapped ? 'snapped' : 'eased']++; },
    waiting: (obj) => waiting.has(obj),
    /** The kit a tank will wear, also while js/fp/detail.js draws its plain hull before easing it in. */
    kitOf: (obj) => { const E = easing.get(obj); return E && obj.children[0].levels[0].object.geometry === E.list[0][1] ? E.list[0][2] : null; },
    /** Build what is waiting at once. */
    settle: () => { for (const w of waiting.values()) { const B = made.get(w.obj.children[0].levels[0].object.geometry); if (B && !B.out && !B.bad) advance(w.obj, Infinity); } },
    /** For a restored wreck, which has to stand there at once. If its kit is not built, it stays plain. */
    restore: (three, obj, id) => {
      if (fit(three, obj, id, true)) return true;
      if (!waiting.has(obj)) return false;
      waiting.delete(obj);
      stats.bare++;
      return false;
    },
    /** What the fittings of a built model were kept clear of. */
    clearance: (geo) => { const B = made.get(source.get(geo) || geo); return B && B.out ? B.out.C : null; },
    keys: Object.keys(PLANS),
    /** The plans and tools, for the kits seen in flight (js/fp/airtanks.js). */
    parts: { ready, survey, tools, PLANS, loadList, stow, roof, sheets, ROOF, roofAt, planOf, mark: (S, n, t) => D.FPLightKit.mark(S, n, t) },
  });
})(typeof window !== 'undefined' ? window : globalThis);
