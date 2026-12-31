/* global Dune2 */
/**
 * Men in shell craters in the tank view. They walk down into the bowls that js/fp/craterride.js opens in the
 * depth buffer, plant each boot on them, kneel, go prone and fall into them. Their contact shade
 * (js/fp/stood.js, js/fp/lain.js) follows.
 *
 *   D.FPCraterMen.seek(three, units, remains, camera, zoom, terrain)   before FPCraterRide.end(): who is near a crater
 *   D.FPCraterMen.pose(dt)        after the men and the fallen have been posed
 *   D.FPCraterMen.undo()          before anything else poses or draws them: all is as it was
 *   D.FPCraterMen.under(s)        0, or a number that changes with the bowl under that man; shade(x, z) is its height
 *   D.FPCraterMen.off = true      or ?cratermen=0: men walk over the craters as before
 *
 * Hulls choose their bowls first. Men take those that are left and use those of the hulls. What is done here is laid
 * over the pose of the frame and taken off again, so strides, stances, falls, kitbag and grip go on as before.
 * Presentation only: nothing is drawn, compiled or written to the simulation.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const RISE = 0.3, DROP = 0.3, GONE = 0.4;   // s to open a bowl for men, to close it, to rise out of an erased one
  const REACH = 140, FAR = 50;                // apparent m: bowls opened for men, men whose limbs are posed
  const ROOM = 2.5;                           // m around a crater in which a man may reach into it
  const NAMES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand',
    'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
  const UP = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
  const B = NAMES.length, HIP = 0, SPINE = 1, CHEST = 2, NECK = 3, HEAD = 4, LA = 5, RA = 8, LL = 11, RL = 14;
  const END = [B, 11, 11, 5, 5, 8, 8, 8, 11, 11, 11, 14, 14, 14, B, B, B];
  const HEEL = [0.01, -0.1, -0.04], TOE = [0.02, -0.1, 0.18];

  let rootQ = null, chest0 = null, T = null, failed = false, v = null, q = null, inv = null, terrain = null, zoom = 1, P = null;
  let seeked = false, picked = false, cur = null, apron = null, tick = 0, full = false;
  const men = [], posed = [], muzzles = [], live = [], ghosts = [], ranked = [], near = [], spare = [], open = [], local = [], lost = [];
  let localN = 0;
  const ob = [0, 0, 0, 0];
  let ids = 0, spent = 0;
  const MOST = 4;   // men fitted anew in a frame, once they have been fitted
  let nearN = 0;
  const state = new WeakMap();
  const stats = { men: 0, posed: 0, bowls: 0, cached: 0, ghosts: 0, errors: 0, error: '' };
  const d = new Float64Array(B), y0 = new Float64Array(B), g0 = new Float64Array(B);

  function init(three) {
    T = three;
    v = Array.from({ length: 18 }, () => new T.Vector3());
    q = Array.from({ length: 8 }, () => new T.Quaternion());
    inv = new T.Matrix4();
    chest0 = new T.Quaternion(); rootQ = new T.Quaternion();
    v.P = Array.from({ length: B }, () => new T.Vector3());
    v.W = Array.from({ length: B }, () => new T.Quaternion());
    v.s = new T.Vector3();
    v.up = new T.Vector3(0, 1, 0);
    v.gun = new T.Vector3();
    v.tip = new T.Vector3();
    v.t0 = new T.Vector3();
    v.t1 = new T.Vector3();
    v.t2 = new T.Vector3();
  }

  function stateOf(s) {
    let o = state.get(s);
    if (o !== undefined) return o;
    const bones = NAMES.map((n) => s.model.getObjectByName(n));
    if (bones.some((b) => !b)) { state.set(s, null); return null; }
    for (let i = 1; i < B; i++) if (bones[i].parent !== bones[UP[i]]) { state.set(s, null); return null; }
    const chain = [];
    for (let o = bones[0].parent; o && o !== s.holder; o = o.parent) chain.unshift(o);
    let reach = 0.8;
    if (s.rifle && s.rifle.geometry) {
      if (!s.rifle.geometry.boundingBox) s.rifle.geometry.computeBoundingBox();
      reach = Math.min(1.2, s.rifle.geometry.boundingBox.max.z - (s.heavy ? 0.05 : 0.25));
    }
    const rifle = [];
    for (let o = s.rifle; o && o !== bones[RA + 2] && o !== s.holder; o = o.parent) rifle.unshift(o);
    o = { s, bones, chain, rifle, reach, on: false, ver: 0, key: NaN, was: new Float64Array(B * 4 + 16), now: new Float64Array(B * 4 + 16),
      kept: new Float64Array(B * 4 + 16), from: new Float64Array(B * 4 + 16), del: new Float64Array(B * 4 + 16), at0: new Float64Array(8), grid: null, gridVer: 0, gridX: 0, gridZ: 0, age: 0, id: ids++, hip0: 0, drop: false, x: 0, z: 0, far: 0, plain: false, squad: null, seen: 0, wasFar: false, wasDrop: false, foot: new Float64Array(4), upright: false };
    state.set(s, o);
    return o;
  }

  // ---------- who is near ----------
  const usable = (p) => p.amp > 0 && !p.paved && p.c.kind !== 5 && !p.funnel;
  function consider(s, squad, eye, dead) {
    if (!s || !s.holder || !s.holder.visible || !s.model || !s.shade || (s.idle && s.idle.gone && !s.lain && !dead)) return;
    const h = s.holder.position, r = s.holder.parent;
    let x = h.x, z = h.z;
    if (r) {
      const e = r.matrixWorld.elements;
      x = e[0] * h.x + e[4] * h.y + e[8] * h.z + e[12];
      z = e[2] * h.x + e[6] * h.y + e[10] * h.z + e[14];
    }
    const far = Math.sqrt((x - eye.x) * (x - eye.x) + (z - eye.z) * (z - eye.z)) / zoom;
    if (far > REACH) return;
    let any = false;
    for (let i = 0; i < localN; i++) {
      const p = local[i], k = p.reach + ROOM, dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz > k * k) continue;
      p.footWant = p.footScore;
      any = true;
    }
    for (let i = 0; i < lost.length && !any; i++) {
      const g = lost[i], k = g.reach + ROOM, dx = x - g.x, dz = z - g.z;
      any = dx * dx + dz * dz < k * k;
    }
    if (!any) return;
    const o = stateOf(s);
    if (!o || o.seen === tick) return;
    o.seen = tick; o.far = far; o.squad = squad;
    men.push(o);
  }

  function gather(u, eye, dead) {
    const ss = u.parts && u.parts.soldiers;
    if (!ss || !ss.length || !u.obj || (!dead && !u.obj.visible) || u.indoors || (u.sunk && u.sunk.k > 0)) return;
    const p = u.obj.position;
    if (!lost.length && (p.x < ob[0] - 15 || p.x > ob[2] + 15 || p.z < ob[1] - 15 || p.z > ob[3] + 15)) return;
    localN = 0;
    let spread = 0;
    for (let i = 0; i < ss.length; i++) {
      if (!ss[i] || !ss[i].holder) continue;
      const h = ss[i].holder.position, r = Math.abs(h.x) + Math.abs(h.z);
      if (r > spread) spread = r;
    }
    for (let i = 0; i < open.length; i++) {
      const q = open[i], k = q.reach + ROOM + spread * 1.5 + 1, dx = p.x - q.x, dz = p.z - q.z;
      if (dx * dx + dz * dz < k * k) local[localN++] = q;
    }
    if (!localN && !lost.length) return;
    u.obj.updateMatrix();
    if (u.obj.parent) u.obj.matrixWorld.multiplyMatrices(u.obj.parent.matrixWorld, u.obj.matrix);
    else u.obj.matrixWorld.copy(u.obj.matrix);
    for (let i = 0; i < ss.length; i++) consider(ss[i], u, eye, dead);
  }

  function seek(three, units, remains, camera, zm, terr) {
    if (failed) return;
    try {
      const R = D.FPCraterRide;
      if (api.off) { if (R && R.foot === hook) { stop(); R.foot = null; } return; }
      if (!R || !R.on || !R.pits) return;
      if (!T) init(three);
      if (R.foot !== hook) R.foot = hook;
      P = R.pits;
      terrain = terr;
      zoom = Math.max(1, zm || 1);
      men.length = 0;
      seeked = true; picked = false;
      tick++;
      const list = P.list;
      if (!list.length && !live.length && !ghosts.length) return;
      const eye = camera.position;
      open.length = 0;
      ob[0] = ob[1] = Infinity; ob[2] = ob[3] = -Infinity;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.footWant = Infinity; p.footScore = 0; p.footSeen = tick;
        if (!usable(p)) continue;
        const k = p.reach + ROOM, far = Math.hypot(p.x - eye.x, p.z - eye.z);
        if ((far - k) / zoom > REACH) continue;
        p.footScore = (far / zoom + 4) * (p.foot > 0 ? 0.75 : 1);
        open.push(p);
        if (p.x - k < ob[0]) ob[0] = p.x - k;
        if (p.z - k < ob[1]) ob[1] = p.z - k;
        if (p.x + k > ob[2]) ob[2] = p.x + k;
        if (p.z + k > ob[3]) ob[3] = p.z + k;
      }
      if (!open.length && !live.length && !ghosts.length) return;
      lost.length = 0;
      for (let i = 0; i < ghosts.length; i++) lost.push(ghosts[i]);
      for (let i = 0; i < live.length; i++) { const k = live[i]; if (!k.p.footScore || k.p.footSeen !== tick || k.p.c !== k.c) lost.push(k.g); }
      for (const u of units.values()) gather(u, eye, false);
      for (let i = 0; i < remains.length; i++) if (remains[i].man) gather(remains[i].v, eye, true);
    } catch (err) { fail(err); }
  }

  // ---------- the bowls that the hulls left ----------
  const byWant = (a, b) => a.footWant - b.footWant || a.slot - b.slot;
  function bury() {
    const list = P.list;
    for (let i = live.length - 1; i >= 0; i--) {
      const k = live[i], p = k.p;
      if (p.footSeen === tick && p.c === k.c && Math.abs(p.x - k.g.x) + Math.abs(p.z - k.g.z) < 1) continue;
      if (k.w > 0 && k.g.amp > 0.05) { k.g.w = k.w; k.g.t = 1; k.g.w0 = k.w; k.g.moved = true; ghosts.push(k.g); } else spare.push(k.g);
      k.used = false;
      if (p.footK === k) { p.footK = null; p.foot = 0; }
      live.splice(i, 1);
    }
  }

  function pick(list, opened, max, dt) {
    if (failed) return;
    const hulls = opened.length;
    try {
      if (!seeked) for (let i = 0; i < list.length; i++) list[i].footWant = Infinity;
      for (let i = 0; i < list.length; i++) list[i].footSeen = tick;
      picked = true;
      bury();
      const soon = P.since < 0.6;
      ranked.length = 0;
      for (let i = 0; i < hulls; i++) opened[i].footHull = tick;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.foot === undefined) p.foot = 0;
        if (p.footWant === undefined) p.footWant = Infinity;
        if (!usable(p)) { p.foot = 0; continue; }
        const to = p.footWant < Infinity ? 1 : 0;
        if (p.footHull === tick) {
          // A hull holds it. Men who stood in it keep it open.
          p.foot = to ? Math.min(1, Math.max(p.foot, p.open)) : Math.max(0, p.foot - dt / DROP);
          continue;
        }
        if (to || p.foot > 0) ranked.push(p);
      }
      let free = max - hulls;
      for (let i = ghosts.length - 1; i >= 0; i--) {
        const g = ghosts[i];
        g.t -= dt / GONE;
        if (g.t <= 0) { ghosts.splice(i, 1); spare.push(g); continue; }
        g.w = g.w0 * smooth(0, 1, g.t);
        g.foot = g.w;
        if (free > 0) { opened.push(g); free--; g.footHull = -tick; }
      }
      if (ranked.length > 1) ranked.sort(byWant);
      let n = 0;
      for (let i = 0; i < ranked.length; i++) {
        const p = ranked[i];
        const to = p.footWant < Infinity ? 1 : 0;
        if (n >= free) { p.foot = 0; continue; }
        p.foot = soon ? to : clamp(p.foot + (to ? dt / RISE : -dt / DROP), 0, 1);
        if (p.foot > 0) { opened.push(p); p.footHull = -tick; n++; }
      }
      stats.bowls = n;
      weigh(list, dt, soon);
    } catch (err) { opened.length = hulls; fail(err); }
  }

  let mixSig = NaN;
  function weigh(list, dt, soon) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const to = usable(p) ? (p.footHull === tick ? Math.max(p.open, p.foot) : p.footHull === -tick ? p.foot : 0) : 0;
      let k = p.footK;
      if (!k) {
        if (to <= 0) continue;
        k = p.footK = { p, c: p.c, w: soon ? to : 0, t: soon ? to : 0, g: spare.pop() || {}, used: true, open: 0 };
        live.push(k);
      }
      k.open = to;
      if (soon) k.t = k.w = to;
      else {
        k.t = to > 0 ? Math.min(1, k.t + dt / RISE) : Math.max(0, k.t - dt / DROP);
        const e = smooth(0, 1, k.t);
        k.w = to > 0 ? Math.min(to, e) : Math.min(k.w, e);
      }
      if (k.w <= 0 && to <= 0) {
        k.used = false; p.footK = null; spare.push(k.g);
        live.splice(live.indexOf(k), 1);
        continue;
      }
      P.ghost(p, k.g);
      k.g.footK = null;
    }
    let sig = P.version + list.length * 0.01;
    for (let j = 0; j < live.length; j++) sig += live[j].p.slot * 1.31 + live[j].p.x * 0.7 + 3;
    if (sig === mixSig) { stats.ghosts = ghosts.length; return; }
    mixSig = sig;
    for (let j = 0; j < live.length; j++) {
      const k = live[j], a = k.p;
      k.mixed = false;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.footK) continue;
        const r = p.reach + a.reach + 2 * ROOM + 1, dx = p.x - a.x, dz = p.z - a.z;
        if (dx * dx + dz * dz < r * r) { k.mixed = true; break; }
      }
    }
    stats.ghosts = ghosts.length;
  }

  // ---------- the bowl under one man ----------
  function collect(x, z) {
    nearN = 0;
    let sig = 0;
    full = ghosts.length === 0;
    for (let i = 0; i < live.length; i++) {
      const f = live[i], p = f.p, k = p.reach + ROOM + 0.5, dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz > k * k) continue;
      if (f.w < 1 || f.mixed) full = false;
      near[nearN++] = f;
      sig += Math.round(f.w * p.amp * 100) * 0.01 * (p.slot + 1.7) + p.x * 0.37 + p.z * 0.11 + p.cut * 0.13 + Math.round(f.open * 50) * 0.01;
    }
    for (let i = 0; i < ghosts.length; i++) {
      const g = ghosts[i], k = g.reach + ROOM + 0.5, dx = x - g.x, dz = z - g.z;
      if (dx * dx + dz * dz > k * k) continue;
      if (!g.k) g.k = { p: g, w: 0, open: 0 };
      g.k.w = g.w; g.k.open = g.footHull === -tick ? g.w : 0;
      near[nearN++] = g.k;
      sig += g.w * g.amp * (g.slot + 2.3) + g.x * 0.31 + g.z * 0.17;
    }
    return nearN ? sig || 1 : 0;
  }
  function sum(x, z) {
    let h = 0, low = 0, high = 0;
    for (let i = 0; i < nearN; i++) {
      const k = near[i], e = P.at(k.p, x, z) * k.w;
      h += e;
      if (e < low) low = e; else if (e > high) high = e;
    }
    return h < low ? low : h > high ? high : h;
  }
  function at(x, z) {
    let h = full ? D.FPCraterRide.at(x, z) : sum(x, z);
    if (h < -0.02) {
      let deep = 0, lost = false;
      for (let i = 0; i < nearN; i++) {
        const k = near[i];
        if (k.open < k.w - 1e-3) lost = true;
        if (k.open > 0) { const e = P.deep(k.p, x, z, k.open); if (e > deep) deep = e; }
        if (deep >= -h) return h !== 0 && apron && apron(x, z) > terrain.heightAt(x, z) + 0.03 ? 0 : h;
      }
      // Boots stay above the opened depth. Where a hull took the bowl away, the man rises out of it in his own time.
      if (!lost && h < -deep - 0.02) h = -deep - 0.02;
    }
    if (h !== 0 && apron && apron(x, z) > terrain.heightAt(x, z) + 0.03) return 0;
    return h;
  }
  function under(s) { const o = state.get(s); return o && o.on ? o.ver : 0; }
  // The shade asks for hundreds of points: a small map of the bowl is kept for each man.
  const GN = 13, GW = 0.25, GH = (GN - 1) * GW * 0.5;
  function shadeAt(x, z) {
    const o = shadeOf;
    if (!o.grid) o.grid = new Float32Array(GN * GN);
    const g = o.grid;
    if (o.gridVer !== o.ver || Math.abs(o.gridX - o.x) > 0.3 || Math.abs(o.gridZ - o.z) > 0.3) {
      collect(o.x, o.z); cur = o; apron = o.squad.apron || null;
      o.gridVer = o.ver; o.gridX = o.x; o.gridZ = o.z;
      for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) g[j * GN + i] = at(o.x - GH + i * GW, o.z - GH + j * GW);
    }
    const u = (x - o.gridX + GH) / GW, w = (z - o.gridZ + GH) / GW;
    if (u < 0 || w < 0 || u >= GN - 1 || w >= GN - 1) {
      if (cur !== o) { collect(o.x, o.z); cur = o; apron = o.squad.apron || null; }
      return at(x, z);
    }
    const i = u | 0, j = w | 0, c = j * GN + i, a = u - i, b = w - j;
    return (g[c] + (g[c + 1] - g[c]) * a) * (1 - b) + (g[c + GN] + (g[c + GN + 1] - g[c + GN]) * a) * b;
  }
  let shadeOf = null;
  function underMan(s) { const o = state.get(s); if (!o || !o.on) return 0; shadeOf = o; return o.ver; }

  // ---------- keep and give back ----------
  const MP = B * 4, SP = MP + 3, SR = MP + 6, RP = MP + 9, RQ = MP + 12;
  function save(o, a) {
    const s = o.s, b = o.bones;
    for (let i = 0; i < B; i++) { const r = b[i].quaternion; a[i * 4] = r.x; a[i * 4 + 1] = r.y; a[i * 4 + 2] = r.z; a[i * 4 + 3] = r.w; }
    const m = s.model.position, h = s.shade.position, e = s.shade.rotation;
    a[MP] = m.x; a[MP + 1] = m.y; a[MP + 2] = m.z;
    a[SP] = h.x; a[SP + 1] = h.y; a[SP + 2] = h.z;
    a[SR] = e.x; a[SR + 1] = e.y; a[SR + 2] = e.z;
    if (o.drop) {
      const r = s.rifle.position, t = s.rifle.quaternion;
      a[RP] = r.x; a[RP + 1] = r.y; a[RP + 2] = r.z;
      a[RQ] = t.x; a[RQ + 1] = t.y; a[RQ + 2] = t.z; a[RQ + 3] = t.w;
    }
  }
  function load(o, a) {
    const s = o.s, b = o.bones;
    for (let i = 0; i < B; i++) {
      const r = b[i].quaternion, j = i * 4;
      if (r.x !== a[j] || r.y !== a[j + 1] || r.z !== a[j + 2] || r.w !== a[j + 3]) r.set(a[j], a[j + 1], a[j + 2], a[j + 3]);
    }
    s.model.position.set(a[MP], a[MP + 1], a[MP + 2]);
    s.shade.position.set(a[SP], a[SP + 1], a[SP + 2]);
    s.shade.rotation.set(a[SR], a[SR + 1], a[SR + 2]);
    if (o.drop) { s.rifle.position.set(a[RP], a[RP + 1], a[RP + 2]); s.rifle.quaternion.set(a[RQ], a[RQ + 1], a[RQ + 2], a[RQ + 3]); }
  }
  function back3(p, a, b, i) { if (p.x === b[i] && p.y === b[i + 1] && p.z === b[i + 2]) p.set(a[i], a[i + 1], a[i + 2]); }
  function back4(r, a, b, i) { if (r.x === b[i] && r.y === b[i + 1] && r.z === b[i + 2] && r.w === b[i + 3]) r.set(a[i], a[i + 1], a[i + 2], a[i + 3]); }
  function giveBack(o) {
    const s = o.s, b = o.bones, a = o.was, c = o.now;
    for (let i = 0; i < B; i++) { const j = i * 4; if (a[j] !== c[j] || a[j + 1] !== c[j + 1] || a[j + 2] !== c[j + 2] || a[j + 3] !== c[j + 3]) back4(b[i].quaternion, a, c, j); }
    back3(s.model.position, a, c, MP);
    back3(s.shade.position, a, c, SP);
    back3(s.shade.rotation, a, c, SR);
    if (o.drop && s.rifle.parent === s.holder) { back3(s.rifle.position, a, c, RP); back4(s.rifle.quaternion, a, c, RQ); }
    o.on = false;
    refresh(o);
  }
  /** What shots and the next pose read. The renderer brings the rest up to date. */
  function refresh(o) {
    const s = o.s, b = o.bones;
    for (let i = 0; i < o.chain.length; i++) { const n = o.chain[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    for (let i = 0; i < B; i++) { const n = b[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    s.shade.updateMatrix(); s.shade.matrixWorld.multiplyMatrices(s.holder.matrixWorld, s.shade.matrix);
    if (o.drop) { s.rifle.updateMatrix(); s.rifle.matrixWorld.multiplyMatrices(s.holder.matrixWorld, s.rifle.matrix); }
    else for (let i = 0; i < o.rifle.length; i++) { const n = o.rifle[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
  }
  // The crater decal is blended over the ground. While men stand in bowls it is drawn before them, so that it does not cover their legs.
  let early = null;
  const EARLY = -0.45;
  function decalFirst() {
    const m = P && P.decal;
    if (early || !m || !m.material || m.material.transparent !== true || m.material.blending !== 5) return;
    const mat = m.material, R = D.FPCraterRide, was = m.renderOrder;
    const first = () => R.G.uCrN.value > 0;
    early = { m, mat, was };
    Object.defineProperty(mat, 'transparent', { configurable: true, enumerable: true, get: () => !first(), set() {} });
    Object.defineProperty(m, 'renderOrder', { configurable: true, enumerable: true, get: () => (first() ? EARLY : was), set(v) { if (early) early.was = v; } });
  }
  function decalBack() {
    if (!early) return;
    const { m, mat, was } = early;
    early = null;
    Object.defineProperty(mat, 'transparent', { configurable: true, enumerable: true, writable: true, value: true });
    Object.defineProperty(m, 'renderOrder', { configurable: true, enumerable: true, writable: true, value: was });
  }
  function undo() {
    if (early) decalBack();
    if (!posed.length && !muzzles.length) return;
    try {
      for (let i = 0; i < posed.length; i++) giveBack(posed[i]);
      for (let i = 0; i < muzzles.length; i += 7) {
        const m = muzzles[i], p = m.position;
        if (p.x === muzzles[i + 4] && p.y === muzzles[i + 5] && p.z === muzzles[i + 6]) p.set(muzzles[i + 1], muzzles[i + 2], muzzles[i + 3]);
        m.updateMatrixWorld(true);
      }
    } catch (err) { posed.length = muzzles.length = 0; fail(err); return; }
    posed.length = muzzles.length = 0;
  }

  // ---------- the bones ----------
  function fk(o, i, end, only) {
    const b = o.bones;
    for (let k = i; k < end; k++) {
      const n = b[k], u = UP[k];
      if (!only || k === i) n.updateMatrix();
      n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix);
      const e = n.matrixWorld.elements;
      v.P[k].set(e[12], e[13], e[14]);
      v.W[k].multiplyQuaternions(u < 0 ? rootQ : v.W[u], n.quaternion);
    }
  }
  function read(o) {
    const s = o.s;
    s.holder.updateWorldMatrix(true, false);
    for (let i = 0; i < o.chain.length; i++) { const n = o.chain[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    o.bones[0].parent.matrixWorld.decompose(v[17], rootQ, v.s);
    fk(o, 0, B);
  }
  /** Turns bone i, and what hangs on it, by the world rotation w. */
  function turn(o, i, w) {
    const b = o.bones[i];
    q[7].copy(UP[i] < 0 ? rootQ : v.W[UP[i]]);
    q[6].copy(q[7]).invert().multiply(w).multiply(q[7]);
    b.quaternion.premultiply(q[6]).normalize();
    fk(o, i, END[i], true);
  }
  function aim(o, i, from, to) {
    if (from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) return;
    q[0].setFromUnitVectors(from.normalize(), to.normalize());
    turn(o, i, q[0]);
  }
  const ground = (x, z) => terrain.heightAt(x, z);
  const so = [0, 0, 0, 0, 0];
  function sole(o, n) {
    const m = o.bones[n ? RL + 2 : LL + 2].matrixWorld, k = n ? -1 : 1;
    const h = v[1].set(HEEL[0] * k, HEEL[1], HEEL[2]).applyMatrix4(m), t = v[2].set(TOE[0] * k, TOE[1], TOE[2]).applyMatrix4(m);
    so[0] = at(h.x, h.z); so[1] = at(t.x, t.z);
    so[2] = Math.hypot(t.x - h.x, t.z - h.z);
    so[3] = Math.min(h.y - ground(h.x, h.z), t.y - ground(t.x, t.z));
    so[4] = 0.5 * (h.y + t.y);
    return so;
  }

  /** Two bones: the ankle goes to `to`, the knee keeps the side it bent to. */
  function leg(o, i, to, kneeY, kneeW) {
    const W = v.P, a = v[3].copy(W[i]), b = v[4].copy(W[i + 1]), c = v[5].copy(W[i + 2]);
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c);
    const dir = v[6].subVectors(to, a);
    let l = dir.length();
    if (l < 1e-5 || l1 < 1e-5 || l2 < 1e-5) return;
    dir.multiplyScalar(1 / l);
    const l0 = a.distanceTo(c);
    l = clamp(l, Math.min(l0, Math.abs(l1 - l2) + 1e-3), Math.max(l0, l1 + l2 - 1e-4));
    const along = (l1 * l1 - l2 * l2 + l * l) / (2 * l), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const was = v[8].subVectors(c, a).normalize();
    const side = v[7].subVectors(b, a);
    side.addScaledVector(was, -side.dot(was));
    if (side.lengthSq() < 1e-6) { side.set(0, 0, 1).applyQuaternion(v.W[i]); side.addScaledVector(was, -side.dot(was)); }
    side.applyQuaternion(q[1].setFromUnitVectors(was, dir));
    side.addScaledVector(dir, -side.dot(dir)).normalize();
    if (kneeW > 0.01 && out > 1e-4) {
      // The knee of a kneeling man lies on the bowl: swing it about the line from hip to ankle.
      const w = v[8].crossVectors(dir, side), amp = Math.hypot(side.y, w.y);
      if (amp > 1e-3) {
        const want = clamp((kneeY - a.y - dir.y * along) / out, -1, 1);
        const ph = Math.atan2(w.y, side.y), arc = Math.acos(clamp(want / amp, -1, 1));
        let ang = Math.atan2(Math.sin(ph - arc), Math.cos(ph - arc));
        const alt = Math.atan2(Math.sin(ph + arc), Math.cos(ph + arc));
        if (Math.abs(alt) < Math.abs(ang)) ang = alt;
        ang = clamp(ang, -0.6, 0.6) * kneeW;
        side.multiplyScalar(Math.cos(ang)).addScaledVector(w, Math.sin(ang));
      }
    }
    const k = v[9].copy(a).addScaledVector(dir, along).addScaledVector(side, out);
    const e = v[10].copy(a).addScaledVector(dir, l);
    const keepQ = q[2].copy(v.W[i + 2]);
    aim(o, i, v[11].subVectors(b, a), v[12].subVectors(k, a));
    aim(o, i + 1, v[11].subVectors(W[i + 2], W[i + 1]), v[12].subVectors(e, W[i + 1]));
    q[3].copy(keepQ).multiply(q[4].copy(v.W[i + 2]).invert());
    turn(o, i + 2, q[3]);
  }

  /** Lays bone i so that joint j is dy higher than it is. */
  function lay(o, i, j, dy) {
    if (Math.abs(dy) < 1e-5) return;
    const b = v[4].subVectors(v.P[j], v.P[i]), l = b.length();
    if (l < 1e-5) return;
    const h = Math.hypot(b.x, b.z);
    const k0 = smooth(0.1, 0.4, h / l);
    if (k0 <= 0) return;
    const y = clamp(b.y + dy * k0, Math.min(b.y, -l * 0.95), Math.max(b.y, l * 0.95));
    const k = Math.sqrt(Math.max(0, l * l - y * y)) / h;
    aim(o, i, b, v[5].set(b.x * k, y, b.z * k));
  }
  const drape = (o, i, j, w) => lay(o, i, j, (y0[j] + d[j] - v.P[j].y) * w);

  function tipOf(o, out) { return out.set(0, 0.06, o.reach).applyMatrix4(o.s.rifle.matrixWorld); }
  function gunNow(o) { if (o.s.rifle) o.s.rifle.updateWorldMatrix(true, false); }
  function lift(n, dy) { n.position.x += inv.elements[4] * dy; n.position.y += inv.elements[5] * dy; n.position.z += inv.elements[6] * dy; }

  const F = [0, 0], FS = [0, 0], FR = [0, 0], FW = [0, 0], KN = [0, 0], FX = [0, 0], FZ = [0, 0], FY = [0, 0];
  function man(o) {
    const s = o.s, W = v.P;
    read(o);
    chest0.copy(v.W[CHEST]);
    let any = 0;
    for (let i = 0; i < B; i++) { d[i] = i === LA || i === RA || i === LL || i === RL ? d[UP[i]] : at(W[i].x, W[i].z); y0[i] = W[i].y; if (Math.abs(d[i]) > any) any = Math.abs(d[i]); }
    const he = s.holder.matrixWorld.elements;
    const hd = at(he[12], he[14]);
    gunNow(o);
    if (o.drop) { const e = s.rifle.matrixWorld.elements; any = Math.max(any, Math.abs(at(e[12], e[14]))); }
    if (any < 1e-5 && Math.abs(hd) < 1e-5) return false;
    for (let i = 0; i < B; i++) g0[i] = y0[i] - ground(W[i].x, W[i].z);
    inv.copy(s.holder.matrixWorld).invert();

    const tl = W[NECK].distanceTo(W[HIP]) || 1;
    const upright = smooth(0.35, 0.6, (W[NECK].y - W[HIP].y) / tl);
    const lying = 1 - upright;
    const stand = upright * smooth(0.3, 0.48, g0[HIP]);
    for (let n = 0; n < 2; n++) {
      const i = n ? RL : LL;
      sole(o, n);
      FW[n] = 1 - smooth(0.06, 0.22, so[3]);
      F[n] = 0.5 * (so[0] + so[1]);
      FS[n] = so[1] - so[0]; FR[n] = so[2];
      KN[n] = 1 - smooth(0.13, 0.25, g0[i + 1]);
      FX[n] = W[i + 2].x; FZ[n] = W[i + 2].z; FY[n] = so[4];
    }
    let up = 0;
    if (stand > 0) {
      const air = 0.5 * (F[0] + F[1]);
      up = (F[0] * FW[0] + F[1] * FW[1] + 0.15 * air) / (FW[0] + FW[1] + 0.15);
      for (let n = 0; n < 2; n++) {
        const i = n ? RL : LL;
        const l0 = W[i].distanceTo(W[i + 2]);
        const reach = Math.max((W[i].distanceTo(W[i + 1]) + W[i + 1].distanceTo(W[i + 2])) * 0.98, l0);
        const dx = W[i + 2].x - W[i].x, dz = W[i + 2].z - W[i].z, dy = W[i].y - W[i + 2].y;
        const top = Math.sqrt(Math.max(0, reach * reach - dx * dx - dz * dz)) - dy + F[n];
        if (up > top) up -= (up - top) * FW[n];
      }
      const kneel = Math.max(KN[0], KN[1]);
      if (kneel > 0) up += ((KN[0] * d[LL + 1] + KN[1] * d[RL + 1]) / (KN[0] + KN[1]) - up) * kneel;
      for (let n = 0; n < 2; n++) {
        const i = n ? RL : LL;
        const reach = Math.max(W[i].distanceTo(W[i + 1]) + W[i + 1].distanceTo(W[i + 2]) - 1e-3, W[i].distanceTo(W[i + 2]));
        const dx = W[i + 2].x - W[i].x, dz = W[i + 2].z - W[i].z;
        const top = Math.sqrt(Math.max(0, reach * reach - dx * dx - dz * dz)) - (W[i].y - W[i + 2].y) + F[n];
        if (up > top) up -= (up - top) * FW[n];
      }
    }
    const dy = stand * up + (1 - stand) * d[HIP];
    o.hip0 = d[HIP];
    if (!Number.isFinite(dy)) throw new Error('no bowl');
    const held = !!s.rifle && !o.drop;
    let tip0 = 0, tipD = 0, tipH = 0;
    if (held) { tipOf(o, v.t0); tip0 = v.t0.y; tipD = at(v.t0.x, v.t0.z); tipH = tip0 - ground(v.t0.x, v.t0.z); }

    lift(s.model, dy);
    for (let i = 0; i < o.chain.length; i++) { const n = o.chain[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    for (let i = 0; i < B; i++) { W[i].y += dy; o.bones[i].matrixWorld.elements[13] += dy; }
    o.upright = lying <= 0.001;
    o.mx = 0; o.my = dy; o.mz = 0;
    shade(o);

    const fine = 1 - smooth(FAR - 8, FAR, o.far);
    if (fine > 0 && lying > 1e-3) {
      const w = lying * fine;
      // The hips roll with the slope across the body.
      const ax = v[13].subVectors(W[NECK], W[HIP]), sd = v[14].subVectors(W[LL], W[RL]);
      const sl = Math.hypot(sd.x, sd.z);
      if (sl > 0.05) {
        sd.x /= sl; sd.z /= sl; sd.y = 0;
        const cr = (at(W[HIP].x + sd.x * 0.3, W[HIP].z + sd.z * 0.3) - at(W[HIP].x - sd.x * 0.3, W[HIP].z - sd.z * 0.3)) / 0.6;
        const ah = Math.hypot(ax.x, ax.z) || 1;
        const axis = v[15].set(ax.x / ah, 0, ax.z / ah);
        const sg = axis.z * sd.x - axis.x * sd.z;
        q[1].setFromAxisAngle(axis, clamp(Math.atan(cr), -0.45, 0.45) * sg * w);
        turn(o, HIP, q[1]);
      }
      drape(o, HIP, CHEST, w);
      drape(o, SPINE, NECK, w);
      if (held) {
        // Rifle and both arms go with the chest, which keeps the way he aimed. Elbows and barrel must not dig in.
        q[3].copy(chest0).multiply(q[4].copy(v.W[CHEST]).invert());
        q[5].identity().slerp(q[3], w);
        turn(o, CHEST, q[5]);
        gunNow(o);
        tipOf(o, v.tip);
        const ax2 = v[13].set(v.tip.x - W[CHEST].x, 0, v.tip.z - W[CHEST].z), l2 = ax2.length();
        if (l2 > 0.2) {
          ax2.multiplyScalar(1 / l2);
          let need = ((tip0 + tipD - v.tip.y) * (1 - smooth(0.4, 0.7, tipH))) / l2;
          for (let i = LA + 1; i <= RA + 2; i++) {
            if (i === RA) continue;
            const e = (y0[i] + d[i] - W[i].y) * (1 - smooth(0.15, 0.35, g0[i]));
            const r = Math.max(0.25, (W[i].x - W[CHEST].x) * ax2.x + (W[i].z - W[CHEST].z) * ax2.z);
            if (e / r > need) need = e / r;
          }
          if (need > 0) { q[1].setFromAxisAngle(v[12].set(-ax2.z, 0, ax2.x), Math.min(0.3, Math.atan(need)) * w); turn(o, CHEST, q[1]); }
        }
      }
      drape(o, NECK, HEAD, w * 0.8);
      if (!held) for (let i = LA; i <= RA; i += 3) { drape(o, i, i + 1, w); drape(o, i + 1, i + 2, w); }
    }

    if (fine > 0) for (let n = 0; n < 2; n++) {
      const i = n ? RL : LL;
      if (lying > 1e-3) {
        drape(o, i, i + 1, lying * fine); drape(o, i + 1, i + 2, lying * fine);
        drape(o, i + 1, i + 2, lying * fine * 0.5);
      }
      if (lying >= 0.999) continue;
      const w = upright * fine;
      const t = v.t1.set(W[i + 2].x + (FX[n] - W[i + 2].x) * upright, W[i + 2].y + (y0[i + 2] + F[n] - W[i + 2].y) * w, W[i + 2].z + (FZ[n] - W[i + 2].z) * upright);
      leg(o, i, t, y0[i + 1] + d[i + 1], KN[n] * w);
      const ws = FW[n] * w;
      if (ws > 0.01 && FR[n] > 0.05) {
        const e = o.bones[i + 2].matrixWorld.elements;
        const fx = e[8] * 0.22, fz = e[10] * 0.22, fh = Math.hypot(fx, fz) || 1;
        const ux = fx / fh, uz = fz / fh, c = W[i + 2];
        const cr = (at(c.x + uz * 0.08, c.z - ux * 0.08) - at(c.x - uz * 0.08, c.z + ux * 0.08)) / 0.16;
        q[1].setFromAxisAngle(v[11].set(-uz, 0, ux), clamp(Math.atan(FS[n] / FR[n]), -0.5, 0.5) * ws);
        q[0].setFromAxisAngle(v[12].set(ux, 0, uz), clamp(Math.atan(cr), -0.35, 0.35) * ws).multiply(q[1]);
        turn(o, i + 2, q[0]);
        sole(o, n);
        const fix = clamp(FY[n] + F[n] - so[4], -0.08, 0.08) * ws;
        if (Math.abs(fix) > 0.003) {
          const t2 = v.t1.set(W[i + 2].x, W[i + 2].y + fix, W[i + 2].z);
          leg(o, i, t2, y0[i + 1] + d[i + 1], KN[n] * w);
        }
      }
    }
    for (let n = 0; n < 2; n++) {
      const i = n ? RL : LL;
      o.foot[n * 2] = W[i + 2].y - y0[i + 2];
      o.foot[n * 2 + 1] = at(FX[n], FZ[n]);
    }

    if (held) {
      gunNow(o);
      tipOf(o, v.tip);
      o.mx = v.tip.x - v.t0.x; o.my = v.tip.y - v.t0.y; o.mz = v.tip.z - v.t0.z;
    } else if (o.drop) {
      const r = s.rifle, e = r.matrixWorld.elements;
      const al = Math.hypot(e[8], e[10]);
      if (al > 0.1) {
        const ux = e[8] / al, uz = e[10] / al, x = e[12], z = e[14];
        const a = at(x - e[8] * 0.3, z - e[10] * 0.3), c = at(x + e[8] * o.reach, z + e[10] * o.reach);
        const mid = at(x + e[8] * (o.reach - 0.3) * 0.5, z + e[10] * (o.reach - 0.3) * 0.5);
        const w = smooth(0.1, 0.5, al);
        const ang = Math.atan((c - a) / ((o.reach + 0.3) * al)) * w;
        lift(r, a + (c - a) * (0.3 / (o.reach + 0.3)) + Math.max(0, mid - 0.5 * (a + c)));
        q[1].setFromAxisAngle(v[12].set(-uz, 0, ux), ang);
        s.holder.matrixWorld.decompose(v[17], q[7], v.s);
        q[6].copy(q[7]).invert().multiply(q[1]).multiply(q[7]);
        r.quaternion.premultiply(q[6]).normalize();
      } else lift(r, at(e[12], e[14]));
    }
    return true;
  }

  function shade(o) {
    const s = o.s, sh = s.shade, e = s.holder.matrixWorld.elements, p = sh.position;
    const x = e[0] * p.x + e[4] * p.y + e[8] * p.z + e[12], z = e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14];
    lift(sh, at(x, z));
    const gx = (at(x + 0.4, z) - at(x - 0.4, z)) / 0.8, gz = (at(x, z + 0.4) - at(x, z - 0.4)) / 0.8;
    const l = Math.hypot(e[0], e[2]) || 1, cs = e[0] / l, sn = -e[2] / l;
    sh.rotation.x -= Math.atan(gx * sn + gz * cs) * 0.8;
    sh.rotation.z += Math.atan(gx * cs - gz * sn) * 0.8;
  }

  function keyOf(o) {
    const s = o.s, b = o.bones, e = s.holder.matrixWorld.elements, mr = s.model.quaternion, hp = b[0].position;
    let k = e[12] * 1.3 + e[13] * 2.1 + e[14] * 0.7 + e[0] * 1.9 + e[2] * 2.3 + e[1] * 1.1 + mr.x * 3 + mr.y * 5 + mr.z * 7 + mr.w * 11 + hp.x * 1.3 + hp.y * 2.9 + hp.z * 0.3;
    const a = o.was;
    for (let i = 0; i < MP + 9; i++) k += a[i] * (1.1 + 0.07 * i);
    if (o.drop) for (let i = RP; i < RQ + 4; i++) k += a[i] * (0.9 + 0.05 * i);
    else if (s.rifle) k += s.rifle.position.y * 1.7 + s.rifle.quaternion.x * 0.9;
    return k;
  }

  function deltas(o) {
    const a = o.from, b = o.kept, c = o.del;
    a.set(o.was);
    for (let i = 0; i < MP; i += 4) {
      q[0].set(a[i], a[i + 1], a[i + 2], a[i + 3]).invert();
      q[1].set(b[i], b[i + 1], b[i + 2], b[i + 3]).multiply(q[0]);
      c[i] = q[1].x; c[i + 1] = q[1].y; c[i + 2] = q[1].z; c[i + 3] = q[1].w;
    }
    for (let i = MP; i < RQ; i++) c[i] = b[i] - a[i];
    q[0].set(a[RQ], a[RQ + 1], a[RQ + 2], a[RQ + 3]).invert();
    q[1].set(b[RQ], b[RQ + 1], b[RQ + 2], b[RQ + 3]).multiply(q[0]);
    c[RQ] = q[1].x; c[RQ + 1] = q[1].y; c[RQ + 2] = q[1].z; c[RQ + 3] = q[1].w;
    const e = o.s.holder.matrixWorld.elements, h = o.bones[0].position, r = o.s.model.quaternion, t = o.at0;
    t[0] = e[12]; t[1] = e[14]; t[2] = e[0]; t[3] = e[2]; t[4] = e[13]; t[5] = h.y; t[6] = h.x + h.z; t[7] = r.x + r.y * 2 + r.z * 3;
  }
  /** Whether what was laid over him a moment ago still fits. */
  let bentLegs = 0;
  function fits(o) {
    const e = o.s.holder.matrixWorld.elements, h = o.bones[0].position, r = o.s.model.quaternion, t = o.at0;
    const moved = Math.abs(e[12] - t[0]) + Math.abs(e[14] - t[1]) + Math.abs(e[0] - t[2]) + Math.abs(e[2] - t[3]) + Math.abs(e[13] - t[4]) + Math.abs(h.y - t[5]) + Math.abs(h.x + h.z - t[6]) + Math.abs(r.x + r.y * 2 + r.z * 3 - t[7]);
    const a = o.from, b = o.was;
    let bent = 0;
    for (let i = 0; i < 12; i++) bent += Math.abs(a[i] - b[i]);
    for (let i = LL * 4; i < MP; i++) bent += Math.abs(a[i] - b[i]);
    bentLegs = bent;
    if (moved < 0.015 && bent < 0.1) return 1;
    // Farther off, or when many are on the move, every other frame or so will do. Walking boots are put back in place.
    const every = o.far > 30 ? 3 : o.far > 16 ? 2 : 1;
    if (o.upright) return (o.age < every - 1 || (spent >= MOST && o.age < 4)) && moved < 0.4 && bent < 2 ? 2 : 0;
    return (o.age < every - 1 || (spent >= MOST && o.age < 4)) && moved < 0.2 && bent < 0.8 ? 2 : 0;
  }
  function relay(o, shift) {
    const s = o.s, b = o.bones, c = o.del;
    for (let i = 0; i < B; i++) {
      const j = i * 4;
      if (Math.abs(c[j + 3]) < 0.99999999) b[i].quaternion.premultiply(q[0].set(c[j], c[j + 1], c[j + 2], c[j + 3]));
    }
    s.model.position.set(o.was[MP] + c[MP], o.was[MP + 1] + c[MP + 1] + shift, o.was[MP + 2] + c[MP + 2]);
    s.shade.position.set(o.was[SP] + c[SP], o.was[SP + 1] + c[SP + 1] + shift, o.was[SP + 2] + c[SP + 2]);
    s.shade.rotation.set(o.was[SR] + c[SR], o.was[SR + 1] + c[SR + 1], o.was[SR + 2] + c[SR + 2]);
    if (o.drop) {
      s.rifle.position.set(o.was[RP] + c[RP], o.was[RP + 1] + c[RP + 1] + shift, o.was[RP + 2] + c[RP + 2]);
      s.rifle.quaternion.premultiply(q[0].set(c[RQ], c[RQ + 1], c[RQ + 2], c[RQ + 3]));
    }
  }

  const ank = new Float64Array(6);
  function ankles(o) {
    const h = o.bones[0];
    for (let i = 0; i < o.chain.length; i++) { const n = o.chain[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    h.updateMatrix(); h.matrixWorld.multiplyMatrices(h.parent.matrixWorld, h.matrix);
    for (let i = LL; i < B; i++) { const n = o.bones[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    for (let n = 0; n < 2; n++) { const e = o.bones[(n ? RL : LL) + 2].matrixWorld.elements; ank[n * 3] = e[12]; ank[n * 3 + 1] = e[13]; ank[n * 3 + 2] = e[14]; }
  }
  /** After a kept fit was laid over a walking man: each boot goes back over the spot it was planted on. */
  function replant(o) {
    const h = o.bones[0], W = v.P;
    for (let i = 0; i < o.chain.length; i++) { const n = o.chain[i]; n.updateMatrix(); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); }
    h.parent.matrixWorld.decompose(v[17], rootQ, v.s);
    fk(o, 0, 1);
    fk(o, LL, B);
    for (let n = 0; n < 2; n++) {
      const i = n ? RL : LL, x = ank[n * 3], z = ank[n * 3 + 2];
      const y = ank[n * 3 + 1] + o.foot[n * 2] + at(x, z) - o.foot[n * 2 + 1];
      if (Math.abs(W[i + 2].x - x) + Math.abs(W[i + 2].y - y) + Math.abs(W[i + 2].z - z) < 0.004) continue;
      leg(o, i, v.t1.set(x, y, z), 0, 0);
    }
  }

  function pose() {
    if (!seeked) return;
    seeked = false;
    if (failed || api.off) return;
    stats.men = men.length;
    stats.posed = stats.cached = 0;
    if (!picked) stats.bowls = 0;
    if (!live.length && !ghosts.length) { men.length = 0; return; }
    spent = 0;
    try {
      const n = men.length, from = n ? (tick * MOST) % n : 0;
      for (let j = 0; j < n; j++) {
        const o = men[(j + from) % n], s = o.s, u = o.squad;
        if (!s.holder.visible) continue;
        s.holder.updateWorldMatrix(true, false);
        const he = s.holder.matrixWorld.elements;
        o.x = he[12]; o.z = he[14];
        const ver = collect(o.x, o.z);
        cur = o;
        apron = u.apron || null;
        if (!ver) continue;
        o.drop = !!s.rifle && s.rifle.parent === s.holder;
        save(o, o.was);
        const key = keyOf(o), far = o.far > FAR ? 1 : o.far > FAR - 8 ? Math.round(o.far * 4) / 4 : 0;
        let ok;
        const same = o.key === o.key && (o.ver === ver || (spent >= MOST && o.age < 3 && !o.plain)) && o.drop === o.wasDrop && o.wasFar === far;
        const fit = same ? (o.ver !== ver ? 2 : key === o.key ? 3 : fits(o)) : 0;
        if (fit === 3) {
          ok = !o.plain;
          if (ok) { load(o, o.kept); o.mx = o.kmx; o.my = o.kmy; o.mz = o.kmz; stats.cached++; o.now.set(o.kept); }
        } else if (fit) {
          ok = !o.plain;
          if (ok) {
            let shift = 0;
            const fix = o.upright && o.far < FAR && (fit === 2 || bentLegs > 0.03);
            if (fix) ankles(o);
            doing = o;
            if (fit === 2) {
              o.age++;
              o.bones[0].updateWorldMatrix(true, false);
              const e = o.bones[0].matrixWorld.elements;
              shift = at(e[12], e[14]) - o.hip0;
              const k = he[0] * he[0] + he[1] * he[1] + he[2] * he[2];
              relay(o, k > 1e-6 ? shift / Math.sqrt(k) : shift);
            }
            if (fit === 1) relay(o, 0);
            if (fix) replant(o);
            doing = null;
            o.mx = o.kmx; o.my = o.kmy + shift; o.mz = o.kmz; stats.cached++;
            save(o, o.now);
          }
        } else {
          cur = o;
          doing = o;
          ok = man(o);
          doing = null;
          spent++;
          o.key = key; o.ver = ver; o.wasDrop = o.drop; o.wasFar = far; o.plain = !ok;
          if (ok) { save(o, o.kept); o.kmx = o.mx; o.kmy = o.my; o.kmz = o.mz; o.now.set(o.kept); }
          else { o.kept.set(o.was); }
          o.age = o.age > 0 ? 0 : o.id % 2 && o.far > 16 && !o.seen2 ? 1 : 0; o.seen2 = true;
          deltas(o);
        }
        if (!ok) continue;
        o.on = true;
        posed.push(o);
        stats.posed++;
        s.holder.updateMatrixWorld(true);
        const mz = u.parts.muzzle;
        if (mz && u.parts.soldiers[0] === s && mz.parent && !s.lain) {
          const p = mz.position;
          inv.copy(mz.parent.matrixWorld).invert();
          const e = inv.elements;
          muzzles.push(mz, p.x, p.y, p.z);
          p.set(p.x + e[0] * o.mx + e[4] * o.my + e[8] * o.mz, p.y + e[1] * o.mx + e[5] * o.my + e[9] * o.mz, p.z + e[2] * o.mx + e[6] * o.my + e[10] * o.mz);
          muzzles.push(p.x, p.y, p.z);
          mz.updateMatrixWorld(true);
        }
      }
      men.length = 0;
      if (posed.length) decalFirst();
    } catch (err) { fail(err); }
  }
  let doing = null;

  function stop() {
    undo();
    for (let i = 0; i < live.length; i++) { const k = live[i]; k.p.footK = null; k.p.foot = 0; k.used = false; }
    live.length = ghosts.length = men.length = spare.length = 0;
    const R = D.FPCraterRide;
    if (R && R.pits) for (let i = 0; i < R.pits.list.length; i++) { R.pits.list[i].foot = 0; R.pits.list[i].footK = null; }
    seeked = false;
    cur = shadeOf = null;
    nearN = 0;
    mixSig = NaN;
    stats.men = stats.posed = stats.bowls = stats.ghosts = stats.cached = 0;
  }
  function fail(err) {
    failed = true;
    stats.errors++;
    stats.error = String((err && err.stack) || err);
    try {
      if (doing) { load(doing, doing.was); doing.key = NaN; doing.on = false; doing.s.holder.updateMatrixWorld(true); doing = null; }
      stop();
    } catch (e) { posed.length = muzzles.length = 0; decalBack(); }
    const R = D.FPCraterRide;
    if (R && R.foot === hook) R.foot = null;
    if (global.console) global.console.warn('crater men skipped', err);
  }

  const hook = { pick, stop, left: () => live.length > 0 || ghosts.length > 0 };
  let off = false;
  try { off = new URLSearchParams(global.location.search).get('cratermen') === '0'; } catch (e) { off = false; }
  const api = (D.FPCraterMen = {
    seek, pose, undo, under: underMan, shade: shadeAt, stats, off,
    /** How far down the man is drawn, so that the driver can aim at him there. */
    drop(s) { const o = state.get(s); return o && o.on ? Math.min(0, o.now[MP + 1] - o.was[MP + 1]) : 0; },
    get broken() { return failed; },
    /** The height over the terrain that men stand on at (x, z). */
    at(x, z) { if (!P || failed || api.off) return 0; cur = null; apron = null; return collect(x, z) ? at(x, z) : 0; },
    _: { under, stop, hook, state, live, ghosts, posed, reset() { failed = false; stats.errors = 0; stats.error = ''; stop(); } },
  });
})(typeof window !== 'undefined' ? window : globalThis);
