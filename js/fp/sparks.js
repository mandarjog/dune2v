/* global Dune2 */
/**
 * Fine sparks off armor, seen from the tank.
 * A spark is a fleck of burning metal a millimetre or two across, and the eye sees it as
 * a hair-thin streak. js/fp/gunfire.js and js/fp/smallarms.js draw every spark of a hit
 * with the same broad core. Once they have filled their instances, this reshapes those
 * sparks: narrow, of many widths, drawn out along the curve they flew, and joined by a
 * few finer ones. It adds no mesh and no shader and leaves their lists alone. Sparks
 * already near a pixel wide keep their size. Off (?sparks=0) or on any failure, the
 * instances are as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SPARK = 0, BLOOM = 2, ARMS_TAIL = 0.75;
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const fin = Number.isFinite;

  const T = {
    gun: { w0: 0.0065, w1: 0.022, floor: 0.75, tail0: 0.04, tail1: 0.065, slow: 0.12, reach: 1.6, gain: 1.2, cover: 0.8, extra: 400, more: 1.2, cap: 0, jit: 0.12 },
    arms: { w0: 0.0038, w1: 0.013, floor: 0.85, tail0: 0.035, tail1: 0.065, slow: 0.1, reach: 1.2, gain: 1.1, cover: 0.85, extra: 320, more: 1.2, cap: ARMS_TAIL, jit: 0.03 },
    css: 0.5, // least half width in css pixels
    glint: 0.65, // size of the glint of a bullet strike, up close
  };

  let salt = 17;
  /** The k-th of a spark's own numbers, 0..1. */
  function own(seed, k) {
    let h = Math.imul((seed * 16777216) | 0, 0x27d4eb2d) ^ Math.imul(k + 1, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // ---------- flight under drag and gravity ----------
  const F = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  /** Where a fleck is after t seconds; t may be negative. */
  function fly(x, y, z, vx, vy, vz, k, g, t) {
    const e = Math.exp(-k * t), a = (1 - e) / k, b = g / k;
    F.x = x + vx * a; F.y = y + (vy + b) * a - b * t; F.z = z + vz * a;
    F.vx = vx * e; F.vy = (vy + b) * e - b; F.vz = vz * e;
    return F;
  }

  /** Half width drawn for a spark of half width `old` at `px` metres per pixel. */
  function width(old, r, px, dpr, K, scale) {
    const thin = (K.w0 + (K.w1 - K.w0) * r * r) * scale;
    const least = Math.max(K.floor, T.css * dpr) * px;
    return Math.min(old, Math.max(least, Math.sqrt(thin * thin + 0.5 * least * least)));
  }

  const bound = new Set();

  function bind(sys, kind, host) {
    const geo = sys.mesh.geometry, at = geo.attributes, arms = kind === 'arms', K = T[kind];
    const names = arms ? ['iA', 'iB', 'iC', 'iD', 'iE'] : ['iA', 'iB', 'iC', 'iD'];
    const A = at.iA.array, B = at.iB.array, C = at.iC.array, E = at.iD.array, G = arms ? at.iE.array : null;
    const MAX = A.length >> 2;
    if (!(MAX > 0) || !Array.isArray(sys.list) || typeof sys.update !== 'function' || typeof at.iA.addUpdateRange !== 'function') throw new Error('sparks: unknown instances');
    const saved = names.map((k) => new Float32Array(at[k].array.length));
    const heatAt = arms ? 0 : 1, coverAt = arms ? 2 : 3;
    let seen = new WeakMap(), n0 = 0, n = 0, live = 0, dirty = false, was = false, eye = null, scale = 600, dpr = 1, fwd = null;
    const update = sys.update, clear = sys.clear;

    function upload(m) {
      geo.instanceCount = m;
      for (const k of names) { const a = at[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * a.itemSize); a.needsUpdate = true; }
    }
    function restore() {
      if (!dirty) return;
      dirty = false;
      if (geo.instanceCount === 0) return;
      for (let i = 0; i < names.length; i++) { const a = at[names[i]], m = n0 * a.itemSize; a.array.set(saved[i].subarray(0, m)); }
      upload(n0);
    }
    function pxAt(x, y, z) {
      const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
      const d = fwd ? dx * fwd[0] + dy * fwd[1] + dz * fwd[2] : Math.sqrt(dx * dx + dy * dy + dz * dz);
      return Math.max(0.5, d) / scale;
    }

    function born(p) {
      const k = Math.max(0.3, p.drag || 0), g = p.grav || 0, s = p.seed;
      fly(p.x, p.y, p.z, p.vx, p.vy, p.vz, k, g, -p.age);
      const sp = Math.sqrt(F.vx * F.vx + F.vy * F.vy + F.vz * F.vz);
      const ownHull = arms ? p.s0 <= 0.0101 : false;
      const grain = arms ? p.g < -1e5 : p.life < 0.23 && p.s0 < 0.03;
      const slow = sp < 11 && !ownHull;
      const S = {
        k, g, ownHull, slow, bounced: false, x: F.x, y: F.y, z: F.z,
        r: own(s, 0), heat: 0.95 + 0.1 * own(s, 1), gain: 0.75 + 0.4 * own(s, 2),
        tail: slow ? K.slow * (0.75 + 0.4 * own(s, 3)) : K.tail0 + (K.tail1 - K.tail0) * own(s, 3),
        land: 0,
        kids: [],
      };
      if (ownHull || sp < 1e-3) return S;
      const px = pxAt(p.x, p.y, p.z), far = Math.sqrt((p.x - eye.x) ** 2 + (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2);
      if (far < 7) S.tail = p.l0;
      // Chosen once, so that none of them appears later on.
      const room = clamp01(1 - (live / K.extra) * 1.2) * (host.budget ? 0.4 + 0.6 * host.budget() : 1);
      const big = smooth(1.0, 2.2, p.s0 / px);
      const want = (grain ? 0.4 : K.more) * (0.3 + 0.7 * big) * room * (far < 7 ? 0.3 : 1);
      const m = Math.floor(want + own(s, 4));
      const ux = F.vx / sp, uy = F.vy / sp, uz = F.vz / sp;
      for (let i = 0; i < m; i++) {
        const q = 10 + i * 12, r = (j) => own(s, q + j);
        const dx = ux + (r(0) - 0.5) * 0.6, dy = uy + (r(1) - 0.5) * 0.5, dz = uz + (r(2) - 0.5) * 0.6;
        const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const v = (slow ? Math.max(sp, 5) * (1.1 + 0.9 * r(3)) : sp * (0.5 + 0.6 * r(3))) / dl;
        const wait = 0.05 * r(4) * r(4);
        const life = Math.min(p.life - wait, (slow ? 0.5 : 1) * p.life * (0.55 + 0.45 * r(5)));
        if (life < 0.05) continue;
        S.kids.push({ x: S.x + (r(11) - 0.5) * 2 * K.jit, y: S.y + (r(10) - 0.5) * 2 * K.jit, z: S.z + (r(8) - 0.5) * 2 * K.jit, vx: dx * v, vy: dy * v, vz: dz * v, k: k * (1.1 + 0.6 * r(6)), wait, life,
          r: r(7) * 0.75, tail: 0.75 + 0.35 * r(8), gain: 0.55 + 0.35 * r(9), heat: 0.96 + 0.08 * r(10), fork: false });
      }
      // Now and then a burning fleck of steel splits in two.
      if (!grain && !slow && p.life > 0.15 && big > 0.3 && room > 0.4 && own(s, 5) < 0.3) {
        const wait = p.life * 0.55;
        fly(S.x, S.y, S.z, ux * sp, uy * sp, uz * sp, k, g, wait);
        const fx = F.x, fy = F.y, fz = F.z, vx = F.vx, vy = F.vy, vz = F.vz, v = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (fy > p.g + 0.3) for (let i = 0; i < 2; i++) {
          const q = 50 + i * 6, r = (j) => own(s, q + j) - 0.5;
          S.kids.push({ x: fx, y: fy, z: fz, vx: vx * 0.8 + r(0) * v * 0.7, vy: vy * 0.8 + r(1) * v * 0.6, vz: vz * 0.8 + r(2) * v * 0.7, k: k * 1.5,
            wait, life: Math.min(p.life - wait, 0.14), r: 0.3, tail: 0.7, gain: 0.7, heat: 1.05, fork: true });
        }
      }
      live += S.kids.length;
      return S;
    }

    function put(i, from, x, y, z, dx, dy, dz, w, t, seed, gain, heat, cover) {
      const j = i * 4, o = from * 4;
      if (i !== from) for (let c = 0; c < 4; c++) E[j + c] = E[o + c];
      if (G && i !== from) { G[i * 3] = G[from * 3]; G[i * 3 + 1] = G[from * 3 + 1]; G[i * 3 + 2] = G[from * 3 + 2]; }
      A[j] = x; A[j + 1] = y; A[j + 2] = z; A[j + 3] = w;
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l > 1e-5) { B[j] = dx / l; B[j + 1] = dy / l; B[j + 2] = dz / l; B[j + 3] = l; }
      else { B[j] = 1; B[j + 1] = 0; B[j + 2] = 0; B[j + 3] = 0; }
      C[j] = SPARK; C[j + 1] = t; C[j + 2] = seed; C[j + 3] = gain;
      E[j + heatAt] = heat; E[j + coverAt] = cover;
      if (!fin(x + y + z + dx + dy + dz + w + gain + heat)) throw new Error('sparks: bad instance');
    }

    /** One streak ending at (x, y, z), back along its flight for `tail` seconds. */
    function streak(i, from, x, y, z, vx, vy, vz, k, g, tail, w, t, seed, gain, heat, cover, ground) {
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (sp * tail > K.reach) tail = K.reach / sp;
      fly(x, y, z, vx, vy, vz, k, g, -tail);
      let dx = x - F.x, dy = y - F.y, dz = z - F.z;
      if (F.y < ground) dy = Math.min(dy, Math.max(0, y - ground));
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!K.cap || l <= K.cap) { put(i, from, x, y, z, dx, dy, dz, w, t, seed, gain, heat, cover); return; }
      // The shader of small arms stops a streak at 0.75 m: a dimmer one carries it on.
      const c = K.cap / l;
      put(i, from, x, y, z, dx * c, dy * c, dz * c, w, t, seed, gain, heat, cover);
      if (n >= MAX) return;
      const rest = Math.min(K.cap * 0.85, l - K.cap), e = rest / l, h = 0.85 * c;
      put(n++, from, x - dx * h, y - dy * h, z - dz * h, dx * (e + 0.15 * c), dy * (e + 0.15 * c), dz * (e + 0.15 * c),
        w * 0.85, t, seed, gain * 0.42 * smooth(0, 0.15, rest), heat * 0.78, cover);
    }

    function apply(eyeAt) {
      eye = eyeAt;
      scale = sys.mesh.material.uniforms.scale.value;
      if (!(scale > 0) || !fin(scale) || !eye || !fin(eye.x + eye.y + eye.z)) throw new Error('sparks: no view');
      const m = host.look ? host.look() : null;
      fwd = m ? [-m[8], -m[9], -m[10]] : null;
      dpr = Math.min(2, Math.max(1, global.devicePixelRatio || 1));
      const list = sys.list;
      n0 = n = geo.instanceCount;
      if (n0 !== list.length) throw new Error('sparks: instances out of step');
      if (!n0) { live = 0; return; }
      for (let i = 0; i < names.length; i++) { const a = at[names[i]]; saved[i].set(a.array.subarray(0, n0 * a.itemSize)); }
      dirty = true;
      live = 0;
      let any = false;
      for (let i = 0; i < n0; i++) {
        const p = list[i];
        if (p.kind === SPARK) { any = true; const S = seen.get(p); if (S) live += S.kids.length; }
      }
      for (let i = 0; i < n0; i++) {
        const p = list[i], j = i * 4;
        if (arms && p.kind === BLOOM && p.l0 === 0 && !p.on && !p.off) {
          const px = pxAt(p.x, p.y, p.z);
          A[j + 3] *= 1 - (1 - T.glint) * smooth(8, 20, p.s0 / px);
          any = true;
          continue;
        }
        if (p.kind !== SPARK) continue;
        let S = seen.get(p);
        if (!S) { S = born(p); seen.set(p, S); }
        const old = A[j + 3], t = C[j + 1], px = pxAt(p.x, p.y, p.z);
        const shrink = old / p.s0, w = width(old, S.r, px, dpr, K, 0.5 + 0.5 * shrink);
        const big = smooth(1.1, 2.5, old / px);
        const heat = E[j + heatAt] * S.heat, cover = E[j + coverAt] * (1 - (1 - K.cover) * big);
        const gain = p.gain * (1 - smooth(Math.min(p.hold, clamp01(1 - 0.1 / p.life)), 1, t)) * (1 + (K.gain * S.gain - 1) * big);
        if (!S.bounced && p.y <= p.g + 0.005) { S.bounced = true; S.land = p.age; }
        const tail = S.ownHull ? B[j + 3] : Math.min(Math.max(S.tail, p.l0), p.age + 0.004);
        if (S.bounced) streak(i, i, p.x, p.y, p.z, p.vx, p.vy, p.vz, S.k, 0, Math.min(tail, p.age - S.land + 0.02), w, t, p.seed, gain, heat, cover, p.g);
        else streak(i, i, p.x, p.y, p.z, p.vx, p.vy, p.vz, S.k, S.g, tail, w, t, p.seed, gain, heat, cover, p.g);
        for (let c = 0; c < S.kids.length; c++) {
          const q = S.kids[c], a = p.age - q.wait;
          if (a <= 0 || a >= q.life || n >= MAX - 1 || (q.fork && S.bounced)) continue;
          fly(q.x, q.y, q.z, q.vx, q.vy, q.vz, q.k, S.g, a);
          const x = F.x, y = F.y, z = F.z, vx = F.vx, vy = F.vy, vz = F.vz;
          const u = a / q.life;
          const f = smooth(0, 0.025, a) * (1 - smooth(0.4, 1, u)) * smooth(0, 0.25, y - p.g);
          if (f < 0.01) continue;
          const kw = width(old, q.r, pxAt(x, y, z), dpr, K, 0.8 - 0.25 * u);
          streak(n++, i, x, y, z, vx, vy, vz, q.k, S.g, Math.min(S.tail * q.tail, a), kw, u, p.seed, p.gain * q.gain * f,
            p.heat * q.heat * (1 - p.cool * u), cover, p.g);
        }
      }
      if (any) upload(n);
      else dirty = false;
    }

    const self = {
      kind, apply, restore, mesh: sys.mesh, was: () => was,
      get extra() { return dirty ? Math.max(0, geo.instanceCount - n0) : 0; },
      forget() { seen = new WeakMap(); live = 0; },
      refresh() {
        if (!eye || !n0 || geo.instanceCount === 0) return;
        restore();
        if (!api.on() || !was || sys.list.length !== n0) return;
        guard(self, eye);
      },
      unbind() { sys.update = update; sys.clear = clear; },
    };
    sys.update = (dt, e) => {
      dirty = was = false;
      const r = update(dt, e);
      eye = e; n0 = n = geo.instanceCount;
      try { was = host0(self); } catch (err) { drop(err); return r; }
      if (api.on()) guard(self, e);
      return r;
    };
    sys.clear = () => { dirty = was = false; n0 = n = 0; self.forget(); return clear(); };
    return self;
  }

  function guard(self, e) {
    try {
      if (!self.was()) { self.restore(); return; }
      self.apply(e);
      api.stats.frames++;
      api.stats.extra = Math.max(api.stats.extra, self.extra);
    } catch (err) { drop(err); }
  }
  const host0 = (self) => !self.shown || self.shown();

  function drop(err) {
    api.failed = true;
    if (err) api.error = String(err && err.message || err);
    for (const b of bound) { try { b.restore(); } catch (e) { /* its next update fills the instances again */ } }
  }

  /** host: { shown(), budget(), look() }. Returns false and leaves both as they were if it cannot. */
  function attach(gun, arms, host) {
    const made = [];
    try {
      for (const [sys, kind] of [[gun, 'gun'], [arms, 'arms']]) {
        if (!sys) continue;
        const b = bind(sys, kind, host || {});
        b.shown = host && host.shown;
        made.push(b);
      }
      for (const b of made) bound.add(b);
      return true;
    } catch (err) {
      for (const b of made) b.unbind();
      drop(err);
      return false;
    }
  }

  /** Ahead of boarding: the meshes whose shaders draw these sparks. */
  function prepare(group) {
    if (!api.on()) return [];
    fly(0, 0, 0, 1, 1, 1, 2, 11, 0.1);
    own(0.5, 3);
    width(0.03, 0.5, 0.01, 2, T.gun, 1);
    return ((group && group.children) || []).filter((o) => o.name === 'gunfire' || o.name === 'smallarms');
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('sparks') === '0'; } catch (e) { off = false; }
  const api = {
    T, attach, prepare, drop, fly, width, failed: false, error: '', stats: { frames: 0, extra: 0 },
    get off() { return off; },
    set off(v) {
      off = !!v;
      for (const b of bound) { try { b.refresh(); } catch (e) { drop(e); } }
    },
    on: () => !off && !api.failed,
    reseed(n) { salt = (n | 0) || 17; for (const b of bound) b.forget(); },
    bound: () => [...bound],
  };
  D.FPSparks = api;
})(typeof window !== 'undefined' ? window : globalThis);
