/* global Dune2 */
/**
 * World detail through the gun sight of the tank view.
 *
 * Through a 2x to 4.5x sight, ground 100 m off looks as near as ground 30 m off. While the
 * sight is in use this module finds how far down the line of sight the player is looking
 * and lends that stretch the detail kept for the ground around the tank: both shadow maps
 * move out to it, men standing there cast shadows, the mask that presses ripples flat under
 * ruts follows, and buildings in view keep their ladders, rails and fine fittings.
 *
 * Only how things are drawn follows the zoom. Everything is lent for the length of one
 * ground-view frame and handed back afterwards; without zoom nothing here acts.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const MOST = 3; // the most the sight stretches the reach of shadows
  const FARTHEST = 150; // metres out to which the sight looks for its subject
  const EASE = 0.3; // seconds the extra reach takes at least to come or go
  const GLIDE = 5; // how quickly the focus follows a new subject, per second
  const HOLD = 8; // metres the subject may move before the focus follows
  const MEN = 16; // squads beyond their usual 50 m that cast shadows
  const MEN_NEAR = 50, BLOB_NEAR = 70;
  const HULLS = 170; // metres out to which hulls in view shade the ground beneath
  const FITTED = 10; // buildings beyond their usual reach that keep fine fittings
  const FIT_MOST = 2.5, FIT_FAR = 220;
  const RUT_SPAN = 176; // metres across the rut mask while the sight is in use

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

  /** How far the sight stretches distances at magnification `zoom`. */
  const stretch = (zoom) => clamp(zoom || 1, 1, MOST);
  /** Share of the extra detail wanted at magnification `zoom`. */
  const share = (zoom) => smooth(1.02, 1.9, zoom || 1);

  /** Where a ray from (x, y, z) along unit (dx, dy, dz) meets the ground, in metres along the ground. */
  function meet(heightAt, x, y, z, dx, dy, dz, most) {
    const fl = Math.hypot(dx, dz) || 1e-6;
    for (let t = 4; t <= most; t += t < 40 ? 2 : 4) {
      const s = t / fl;
      if (y + dy * s <= heightAt(x + dx * s, z + dz * s)) return t;
    }
    return most;
  }

  // What the shadow maps and the rut mask read while a frame is drawn.
  const lens = { on: false, k: 0, z: 1, x: 0, y: 0, z0: 0, fx: 0, fz: -1, focus: 0, ahead: 13, wide: 0, wideY: 0, cos: 0, rut: 14, span: 112 };

  let fwd = null, k = 0, z = 1, focus = -1, goal = 0, low = 0, lowGoal = 0;
  const held = new WeakMap();
  const cands = [], fits = [], casters = [], blobs = [], swapped = [];
  const meshesOf = new WeakMap();
  const byRank = (a, b) => a.rank - b.rank;
  const pool = [];
  let used = 0;
  const cand = (v, d, rank, dead) => { const c = pool[used] || (pool[used] = { v: null, d: 0, rank: 0, dead: false }); used++; c.v = v; c.d = d; c.rank = rank; c.dead = !!dead; return c; };

  function castersOf(v) {
    let L = meshesOf.get(v);
    if (!L || L.n !== v.obj.children.length) {
      L = { n: v.obj.children.length, list: [] };
      v.obj.traverse((o) => { if (o.isMesh && o !== v.ring && o !== v.parts.contact && o.name !== 'soldierShade') L.list.push(o); });
      meshesOf.set(v, L);
    }
    return L.list;
  }
  function cast(v) {
    const L = castersOf(v);
    for (let i = 0; i < L.length; i++) if (!L[i].castShadow) { L[i].castShadow = true; casters.push(L[i]); }
  }

  /** Distance of the nearest thing worth looking at near the crosshair, or -1. */
  let best = -1, bestScore = 0, aim = null;
  function weigh(v, r, h, half, tanV, pitch, limit, was) {
    const p = v.obj.position, dx = p.x - lens.x, dz = p.z - lens.z0, d = Math.hypot(dx, dz);
    if (d < 12 || d > limit) return;
    const along = dx * lens.fx + dz * lens.fz;
    if (along <= 0) return;
    const side = Math.abs(dx * lens.fz - dz * lens.fx);
    const off = Math.max(0, side - r) / along / half;
    if (off > 0.7) return;
    // How far above or below the crosshair it stands, as a share of the half height.
    const up = (p.y + h * 0.5 - lens.y) / along, slack = (h * 0.5 + 1) / along;
    const vert = Math.max(0, Math.abs(up - pitch) - slack) / tanV;
    if (vert > 0.8) return;
    const score = off * 1.5 + vert + d / 400 - (v === was ? 0.25 : 0);
    if (best < 0 || score < bestScore) { best = d; bestScore = score; aim = v; }
  }

  let subject = null;

  const api = {
    MOST, FARTHEST, EASE, MEN, FITTED, RUT_SPAN, stretch, share, meet,
    off: false,
    stats: { k: 0, z: 1, focus: 0, men: 0, fitted: 0 },

    /** The lens of the frame being drawn, or null. */
    now() { return lens.on ? lens : null; },

    /** How far off a hull at (x, z) counts for the shade beneath it, `d` being its true distance. */
    hull(x, zz, d, reach) {
      const dx = x - lens.x, dz = zz - lens.z0, along = dx * lens.fx + dz * lens.fz;
      const side = Math.abs(dx * lens.fz - dz * lens.fx);
      const out = side * lens.cos - along * lens.sin - 8;
      if (d > HULLS + 20) return d;
      // In view it counts as nearer; outside, it gives way to those in view.
      const seen = 1 - smooth(0, 12, out);
      const inside = Math.min(d, Math.max(d / lens.z, reach * smooth(HULLS - 50, HULLS, d)));
      const outside = d + 40;
      return d + ((outside + (inside - outside) * seen) - d) * lens.k;
    },

    /** Before a ground-view frame is drawn. */
    begin(three, camera, units, buildings, remains, terrain, zoom, dt, target) {
      if (D.FPSightGravel) D.FPSightGravel.begin(camera, zoom, dt);
      if (api.off) { k = 0; z = 1; focus = -1; return; }
      dt = clamp(dt || 0, 0, 0.1);
      const want = share(zoom), step = dt / EASE;
      k = want > k ? Math.min(want, k + step) : Math.max(want, k - step);
      const wz = stretch(zoom);
      z = wz > z ? Math.min(wz, z + step * 2) : Math.max(wz, z - step * 2);
      if (k <= 0) { z = 1; focus = -1; subject = null; api.stats.k = 0; api.stats.z = 1; api.stats.men = api.stats.fitted = 0; return; }
      if (!fwd) fwd = new three.Vector3();
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z);
      if (fl < 0.3) return;
      const c = camera.position, P = camera.projectionMatrix.elements;
      const tanH = 1 / P[0], tanV = 1 / P[5], half = Math.atan(tanH);
      lens.x = c.x; lens.y = c.y; lens.z0 = c.z; lens.fx = fwd.x / fl; lens.fz = fwd.z / fl;
      lens.cos = Math.cos(half); lens.sin = Math.sin(half);
      lens.k = k; lens.z = Math.max(1, 1 + (z - 1) * Math.min(1, k * 1.5));
      const pitch = fwd.y / fl, H = terrain.heightAt;

      // The subject: what the sight rests on, else the ground under the crosshair.
      const ground = meet(H, c.x, c.y, c.z, fwd.x, fwd.y, fwd.z, FARTHEST + 20);
      const down = Math.atan(pitch) - Math.atan(tanV);
      const bottom = meet(H, c.x, c.y, c.z, lens.fx * Math.cos(down), Math.sin(down), lens.fz * Math.cos(down), 80);
      best = -1; aim = null;
      const limit = Math.min(FARTHEST + 10, ground + 25);
      used = 0; cands.length = fits.length = 0;
      const tv = target && (units.get(target) || (buildings && buildings.get(target)));
      for (const v of units.values()) {
        if (!v.obj.visible || !v.parts) continue;
        const p = v.obj.position, dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
        if (d < 10) continue;
        const man = !!(v.info && v.info.infantry);
        weigh(v, man ? 2 : 3.5, man ? 1.8 : 3, tanH, tanV, pitch, limit, subject);
        if (man && !v.shadow && d >= MEN_NEAR - 2 && d / lens.z < 75) {
          const along = dx * lens.fx + dz * lens.fz, side = Math.abs(dx * lens.fz - dz * lens.fx);
          // Room beside the view for a shadow thrown into it.
          if (side * lens.cos - along * lens.sin < 9) cands.push(cand(v, d, d * (0.6 + side / Math.max(along, 1) / tanH) * (held.get(v) ? 0.8 : 1)));
        }
      }
      if (remains) for (let i = 0; i < remains.length; i++) {
        const r = remains[i], v = r.v;
        if (!r.man || !v.obj.visible || v.shadow || !v.parts) continue;
        const p = v.obj.position, dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
        const along = dx * lens.fx + dz * lens.fz, side = Math.abs(dx * lens.fz - dz * lens.fx);
        if (d / lens.z < 75 && side * lens.cos - along * lens.sin < 6) cands.push(cand(v, d, d * 1.5, true));
      }
      if (buildings) for (const v of buildings.values()) {
        if (!v.obj.visible) continue;
        const r = (v.info && v.info.radius) || 12;
        weigh(v, r * 0.7, (v.info && v.info.height) || 8, tanH, tanV, pitch, limit + r, subject);
        const S = v.dress;
        if (!S || !S.on || !S.far) continue;
        const p = v.obj.position, dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
        // Chosen as the zoom begins and let go as it ends, while the whole picture is moving.
        const was = !!held.get(v), e = d / FIT_MOST;
        if (d > FIT_FAR + (was ? 10 : 0) || e > (was ? S.lod + 10 : S.lod)) { if (was) held.delete(v); continue; }
        const along = dx * lens.fx + dz * lens.fz, side = Math.abs(dx * lens.fz - dz * lens.fx);
        if (side * lens.cos - along * lens.sin > r + (was ? 12 : 4)) { if (was) held.delete(v); continue; }
        fits.push(cand(v, d, d * (0.6 + side / Math.max(along, 1) / tanH) * (was ? 0.8 : 1)));
      }
      let to = ground;
      if (tv && tv.obj) {
        const d = Math.hypot(tv.obj.position.x - c.x, tv.obj.position.z - c.z);
        if (d > 12 && d < FARTHEST + 20) { to = d; aim = tv; } else if (best > 0) to = best;
      } else if (best > 0) to = best;
      subject = aim;
      to = clamp(to, 13, FARTHEST);
      if (focus < 0) { focus = goal = to; low = lowGoal = bottom; }
      else {
        if (Math.abs(to - goal) > HOLD) goal = to;
        if (Math.abs(bottom - lowGoal) > 4) lowGoal = bottom;
        const g = 1 - Math.exp(-dt * GLIDE);
        focus += (goal - focus) * g; low += (lowGoal - low) * g;
        if (Math.abs(goal - focus) < 0.05) focus = goal;
        if (Math.abs(lowGoal - low) < 0.05) low = lowGoal;
      }
      lens.focus = focus;
      // The fine map sits on the subject; the wide one spans from the foot of the picture outward.
      lens.ahead = 13 + (focus - 13) * k;
      const reach = clamp(Math.max(low + 62, focus - 30), 0, Math.min(100, low + 72));
      lens.wide = reach * k;
      lens.wideY = H(c.x + lens.fx * reach, c.z + lens.fz * reach) * k;
      // The rut mask likewise.
      const half2 = RUT_SPAN * 0.4;
      lens.span = RUT_SPAN;
      lens.rut = 14 + (clamp(Math.max(low + half2 - 4, focus - 25), 14, low + half2 + 25) - 14) * k;

      if (cands.length > MEN) cands.sort(byRank);
      const n = Math.min(MEN, cands.length);
      for (let i = 0; i < cands.length; i++) {
        const v = cands[i].v;
        if (i >= n) { held.delete(v); continue; }
        held.set(v, true);
        cast(v);
        const ss = v.parts.soldiers, at = ss && ss[0] && ss[0].at;
        if (!cands[i].dead && at && at.near === false && at.x != null && ss[0].farLife && cands[i].d / lens.z < BLOB_NEAR) {
          for (let j = 0; j < ss.length; j++) { const b = ss[j].shade; if (b && !b.visible && ss[j].holder.visible) { b.visible = true; blobs.push(b); } }
        }
      }
      if (fits.length > FITTED) fits.sort(byRank);
      const m = Math.min(FITTED, fits.length);
      for (let i = 0; i < fits.length; i++) {
        const v = fits[i].v;
        if (i >= m) { held.delete(v); continue; }
        held.set(v, true);
        const sw = v.dress.swap;
        for (let j = 0; j < sw.length; j++) {
          const o = sw[j][0], g = sw[j][2];
          if (g.userData.far && o.geometry === g.userData.far) { o.geometry = g; swapped.push(o); }
        }
      }
      for (let i = 0; i < used; i++) pool[i].v = null;
      cands.length = fits.length = 0;
      aim = null;
      const st = api.stats; st.k = k; st.z = lens.z; st.focus = focus; st.men = n; st.fitted = m;
      lens.on = true;
    },

    /** After that frame: hand everything back. */
    end() {
      if (D.FPSightGravel) D.FPSightGravel.end();
      if (!lens.on) return;
      lens.on = false;
      for (let i = 0; i < casters.length; i++) casters[i].castShadow = false;
      for (let i = 0; i < blobs.length; i++) blobs[i].visible = false;
      for (let i = 0; i < swapped.length; i++) swapped[i].geometry = swapped[i].geometry.userData.far;
      casters.length = blobs.length = swapped.length = 0;
    },
  };
  D.FPSight = api;
})(typeof window !== 'undefined' ? window : globalThis);
