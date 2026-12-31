/* global Dune2 */
/**
 * Fine sparks off armor, seen from the ornithopter. It brings the fix of js/fp/sparks.js to
 * js/fp/airguns.js and js/fp/airrounds.js: once they have filled their instances, it reshapes
 * the sparks that glance off armor. They are narrow, of many widths, drawn out along the chord
 * of their flight and joined by a few finer ones. It adds no mesh and no shader and leaves
 * their lists alone. Sparks near a pixel wide keep their size, and flashes, glints, fire and
 * tracers are untouched. Off (?airsparks=0) or on any failure, the instances are as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const fin = Number.isFinite;

  // w0, w1: half widths (m). floor: the shader's least half width (px). tail, slow: seconds of flight.
  // reach: longest tail (m). far: least tail at a distance (css px). gain, gainFar: brightness.
  const T = {
    gun: { spark: 0, heat: 1, names: ['iA', 'iB', 'iC', 'iD', 'iE', 'iF'], w0: 0.006, w1: 0.034, floor: 0.8, tail0: 0.045, tail1: 0.08, slow: 0.12, reach: 1.8, far: 7, gain: 1.05, gainFar: 0.8, extra: 300, more: 0.7, jit: 0.15 },
    arms: { spark: 1, heat: 0, names: ['iA', 'iB', 'iC', 'iD', 'iE'], w0: 0.005, w1: 0.02, floor: 1.0, tail0: 0.06, tail1: 0.1, slow: 0.14, reach: 1.5, far: 7, gain: 1.02, gainFar: 0.85, extra: 240, more: 0.7, jit: 0.04 },
    css: 0.5, // least half width in css pixels
    most: 1.1, // the most a spark may gain in brightness
  };

  let salt = 41;
  /** The k-th of a spark's own numbers, 0..1. */
  function own(seed, k) {
    let h = Math.imul((seed * 16777216) | 0, 0x27d4eb2d) ^ Math.imul(k + 1, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  const F = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  /** Where a fleck is after t seconds under drag and gravity; t may be negative. */
  function fly(x, y, z, vx, vy, vz, k, g, t) {
    const e = Math.exp(-k * t), a = (1 - e) / k, b = g / k;
    F.x = x + vx * a; F.y = y + (vy + b) * a - b * t; F.z = z + vz * a;
    F.vx = vx * e; F.vy = (vy + b) * e - b; F.vz = vz * e;
    return F;
  }

  /** Half width drawn for a spark of half width `old` at `px` metres per pixel. Never wider, never under the floor. */
  function width(old, r, px, dpr, K, scale) {
    const thin = (K.w0 + (K.w1 - K.w0) * r * r) * scale;
    const least = Math.max(K.floor, T.css * dpr) * px;
    return Math.min(old, Math.sqrt(thin * thin + least * least * (1 + 0.8 * r * r)));
  }

  const bound = new Set();

  function bind(sys, kind, host) {
    const geo = sys.mesh.geometry, at = geo.attributes, K = T[kind], names = K.names, SPARK = K.spark, arms = kind === 'arms';
    for (const k of names) if (!at[k] || at[k].itemSize !== 4 || typeof at[k].addUpdateRange !== 'function') throw new Error('airsparks: unknown instances');
    const A = at.iA.array, B = at.iB.array, C = at.iC.array, E = at.iD.array, MAX = A.length >> 2;
    if (!(MAX > 0) || !Array.isArray(sys.list) || typeof sys.update !== 'function' || typeof sys.clear !== 'function') throw new Error('airsparks: unknown instances');
    const arrs = names.map((k) => at[k].array), saved = arrs.map((a) => new Float32Array(a.length));
    const seen = new Map(), sparks = [], slots = [];
    let n0 = 0, n = 0, live = 0, dirty = false, was = false, eye = null, scale = 600, dpr = 1, fx = 0, fy = 0, fz = 0, look = false, frame = 0, end = 0;
    const update = sys.update, clear = sys.clear;

    function upload(m) {
      geo.instanceCount = m;
      for (const k of names) { const a = at[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * 4); a.needsUpdate = true; }
    }
    function restore() {
      if (!dirty) return;
      dirty = false;
      if (geo.instanceCount === 0) return;
      for (let i = 0; i < arrs.length; i++) arrs[i].set(saved[i].subarray(0, n0 * 4));
      upload(n0);
    }
    function pxAt(x, y, z) {
      const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
      return Math.max(1, look ? dx * fx + dy * fy + dz * fz : Math.sqrt(dx * dx + dy * dy + dz * dz)) / scale;
    }

    /** Which instances hold sparks off armor. Smoke and tracers share the mesh. */
    function map() {
      sparks.length = slots.length = 0;
      const list = sys.list;
      let j = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== SPARK || p.age < 0) continue;
        while (j < n0 && C[j * 4] !== SPARK) j++;
        if (j >= n0 || C[j * 4 + 2] !== Math.fround(p.seed)) throw new Error('airsparks: instances out of step');
        if (p.plate) { sparks.push(p); slots.push(j); }
        j++;
      }
      for (; j < n0; j++) if (C[j * 4] === SPARK) throw new Error('airsparks: instances out of step');
      end = n0;
      if (arms) while (end > 0 && C[(end - 1) * 4] === 0) end--;
    }

    /** Keeps a direction on the outer side of the plate. */
    function outward(v, pl) {
      const o = v[0] * pl[0] + v[2] * pl[2], h = pl[0] * pl[0] + pl[2] * pl[2];
      if (h > 1e-4 && o < 0.15) { const k = (0.15 - o) / h; v[0] += pl[0] * k; v[2] += pl[2] * k; }
      return v;
    }
    const V = [0, 0, 0];

    function born(p) {
      const k = Math.max(0.3, p.drag || 0), g = p.grav || 0, s = p.seed, pl = p.plate;
      fly(p.x, p.y, p.z, p.vx, p.vy, p.vz, k, g, -p.age);
      const sp = Math.sqrt(F.vx * F.vx + F.vy * F.vy + F.vz * F.vz), slow = sp < (arms ? 8 : 12);
      const S = {
        k, g, slow, bounced: false, land: 0, vy: p.vy, x: F.x, y: F.y, z: F.z, frame,
        r: own(s, 0), heat: 0.95 + 0.08 * own(s, 1), gain: 0.8 + 0.3 * own(s, 2), len: 0.8 + 0.4 * own(s, 6),
        tail: slow ? K.slow * (0.8 + 0.35 * own(s, 3)) : K.tail0 + (K.tail1 - K.tail0) * own(s, 3),
        kids: [],
      };
      if (sp < 1e-3) return S;
      // Chosen once, so that none of them appears later on.
      const px = pxAt(p.x, p.y, p.z), big = smooth(0.9, 2.4, p.s0 / px);
      const crowd = arms ? 1 / (1 + Math.max(0, (sys.load || 0) - 8) / 22) : 1 / (1 + Math.max(0, (sys.load || 0) - 3) * 0.12);
      const room = clamp01(1 - (live / K.extra) * 1.2) * (0.4 + 0.6 * (host.budget ? clamp01(host.budget()) : 1)) * Math.max(0.4, crowd);
      const m = Math.floor(K.more * (0.25 + 0.75 * big) * room + own(s, 4));
      const ux = F.vx / sp, uy = F.vy / sp, uz = F.vz / sp;
      for (let i = 0; i < m; i++) {
        const q = 10 + i * 12, r = (j) => own(s, q + j);
        V[0] = ux + (r(0) - 0.5) * 0.7; V[1] = uy + (r(1) - 0.5) * 0.5; V[2] = uz + (r(2) - 0.5) * 0.7;
        outward(V, pl);
        const dl = Math.sqrt(V[0] * V[0] + V[1] * V[1] + V[2] * V[2]) || 1;
        const v = (slow ? Math.max(sp, 5) * (1.1 + 0.8 * r(3)) : sp * (0.55 + 0.55 * r(3))) / dl;
        const wait = 0.04 * r(4) * r(4);
        const life = Math.min(p.life - wait, (slow ? 0.5 : 1) * p.life * (0.55 + 0.45 * r(5)));
        if (life < 0.06) continue;
        S.kids.push({ x: S.x + (r(11) - 0.5) * 2 * K.jit, y: S.y + (r(10) - 0.5) * 2 * K.jit, z: S.z + (r(8) - 0.5) * 2 * K.jit, vx: V[0] * v, vy: V[1] * v, vz: V[2] * v,
          k: k * (1.1 + 0.6 * r(6)), wait, life, r: r(7) * 0.75, tail: 0.75 + 0.35 * r(8), gain: 0.45 + 0.3 * r(9), heat: 0.96 + 0.06 * r(10) });
      }
      // Now and then a burning fleck of steel splits in two.
      if (!slow && p.life > 0.15 && big > 0.3 && room > 0.4 && own(s, 5) < 0.3) {
        const wait = p.life * 0.55, life = Math.min(p.life - wait, 0.15);
        if (fly(S.x, S.y, S.z, ux * sp, uy * sp, uz * sp, k, g, wait + life).y > p.g + 0.3) {
          fly(S.x, S.y, S.z, ux * sp, uy * sp, uz * sp, k, g, wait);
          const x = F.x, y = F.y, z = F.z, vx = F.vx, vy = F.vy, vz = F.vz, v = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
          for (let i = 0; i < 2; i++) {
            const q = 50 + i * 6, r = (j) => own(s, q + j) - 0.5;
            V[0] = vx / v * 0.8 + r(0) * 0.7; V[1] = vy / v * 0.8 + r(1) * 0.6; V[2] = vz / v * 0.8 + r(2) * 0.7;
            outward(V, pl);
            S.kids.push({ x, y, z, vx: V[0] * v, vy: V[1] * v, vz: V[2] * v, k: k * 1.5, wait, life, r: 0.3, tail: 0.7, gain: 0.65, heat: 1.04 });
          }
        }
      }
      live += S.kids.length;
      return S;
    }

    /** One streak ending at (x, y, z), back along its flight for `tail` seconds. */
    function streak(i, from, x, y, z, vx, vy, vz, k, g, tail, reach, least, w, t, seed, gain, heat, ground) {
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (sp * tail > reach) tail = reach / sp;
      if (tail < least) tail = least;
      fly(x, y, z, vx, vy, vz, k, g, -tail);
      const dx = x - F.x, dz = z - F.z;
      let dy = y - F.y;
      if (F.y < ground) dy = Math.min(dy, Math.max(0, y - ground));
      if (!fin(x + y + z + dx + dy + dz + w + gain + heat)) throw new Error('airsparks: bad instance');
      const j = i * 4, o = from * 4, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (i !== from) for (let c = 3; c < arrs.length; c++) for (let e = 0; e < 4; e++) arrs[c][j + e] = arrs[c][o + e];
      A[j] = x; A[j + 1] = y; A[j + 2] = z; A[j + 3] = w;
      if (l > 1e-5) { B[j] = dx / l; B[j + 1] = dy / l; B[j + 2] = dz / l; B[j + 3] = l; }
      else { B[j] = 1; B[j + 1] = 0; B[j + 2] = 0; B[j + 3] = 0; }
      C[j] = SPARK; C[j + 1] = t; C[j + 2] = seed; C[j + 3] = gain;
      E[j + K.heat] = heat;
    }

    function apply(eyeAt) {
      eye = eyeAt;
      scale = sys.mesh.material.uniforms.scale.value;
      if (!(scale > 0) || !fin(scale) || !eye || !fin(eye.x + eye.y + eye.z)) throw new Error('airsparks: no view');
      const m = host.look ? host.look() : null;
      look = !!m;
      if (look) { fx = -m[8]; fy = -m[9]; fz = -m[10]; }
      dpr = Math.min(2, Math.max(1, global.devicePixelRatio || 1));
      n = n0;
      live = 0;
      if (!sparks.length) { seen.clear(); return; }
      for (let i = 0; i < arrs.length; i++) saved[i].set(arrs[i].subarray(0, n0 * 4));
      dirty = true;
      frame++;
      for (let i = 0; i < sparks.length; i++) { const S = seen.get(sparks[i]); if (S) { live += S.kids.length; S.frame = frame; } }
      if (seen.size) seen.forEach((S, p) => { if (S.frame !== frame) seen.delete(p); });
      for (let i = 0; i < sparks.length; i++) {
        const p = sparks[i], at0 = slots[i], j = at0 * 4;
        let S = seen.get(p);
        if (!S) { S = born(p); seen.set(p, S); }
        const old = A[j + 3], t = C[j + 1], px = pxAt(p.x, p.y, p.z);
        const w = width(old, S.r, px, dpr, K, 0.5 + 0.5 * (old / p.s0));
        const big = smooth(1.0, 2.5, old / px), css = px * dpr, far = smooth(0.05, 0.14, css);
        const lift = Math.min(T.most, K.gainFar + (K.gain - K.gainFar) * big + (S.gain - 0.95) * (0.5 + 0.5 * big));
        const gain = p.gain * (1 - smooth(Math.min(p.hold, clamp01(1 - 0.1 / p.life)), 1, t)) * lift;
        const heat = E[j + K.heat] * (1 + (S.heat - 1) * (0.5 + 0.5 * big));
        const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) || 1e-3;
        const least = K.far * S.len * css * smooth(0.015, 0.05, css), reach = Math.max(K.reach, least * 1.3);
        const want = Math.max(S.tail, least / sp), grow = p.age + 0.008 + 0.03 * far;
        const kidLift = Math.min(1, 0.85 + 0.15 * big);
        const was0 = Math.min(p.l0, B[j + 3]);
        if (p.y <= p.g + 0.005 || p.vy > S.vy + 0.01) { S.bounced = true; S.land = p.age; }
        S.vy = p.vy;
        if (S.bounced) streak(at0, at0, p.x, p.y, p.z, p.vx, p.vy, p.vz, S.k, 0, Math.min(want, p.age - S.land + 0.03), reach, was0, w, t, p.seed, gain, heat, p.g);
        else streak(at0, at0, p.x, p.y, p.z, p.vx, p.vy, p.vz, S.k, S.g, Math.min(want, grow), reach, was0, w, t, p.seed, gain, heat, p.g);
        for (let c = 0; c < S.kids.length; c++) {
          const q = S.kids[c], a = p.age - q.wait;
          if (a <= 0 || a >= q.life || n >= MAX) continue;
          fly(q.x, q.y, q.z, q.vx, q.vy, q.vz, q.k, S.g, a);
          const x = F.x, y = F.y, z = F.z, vx = F.vx, vy = F.vy, vz = F.vz, u = a / q.life;
          const f = smooth(0, 0.035, a) * (1 - smooth(0.4, 1, u)) * smooth(0, 0.25, y - p.g);
          if (f < 0.005) continue;
          const kw = width(old, q.r, pxAt(x, y, z), dpr, K, 0.8 - 0.25 * u);
          streak(n++, at0, x, y, z, vx, vy, vz, q.k, S.g, Math.min(want * q.tail, a + 0.03 * far), reach, 0, kw, u, p.seed, p.gain * q.gain * f * kidLift, p.heat * q.heat * (1 - p.cool * u), p.g);
        }
      }
      // Tracers stay over the sparks.
      if (n > n0 && end < n0) {
        const more = (n - n0) * 4, over = (n0 - end) * 4;
        for (let i = 0; i < arrs.length; i++) { arrs[i].copyWithin(end * 4, n0 * 4, n * 4); arrs[i].set(saved[i].subarray(end * 4, end * 4 + over), end * 4 + more); }
      }
      upload(n);
    }

    function forget() { seen.clear(); sparks.length = slots.length = 0; live = 0; eye = null; n0 = n = 0; dirty = was = false; }
    const self = {
      kind, apply, restore, mesh: sys.mesh, sys, was: () => was, shown: host.shown, owner: host.owner,
      get extra() { return dirty ? Math.max(0, geo.instanceCount - n0) : 0; },
      get count() { return dirty ? seen.size : 0; },
      get kept() { return dirty ? sparks.length : 0; },
      forget() { seen.clear(); live = 0; },
      land() { restore(); forget(); },
      refresh() {
        if (!eye || !n0 || geo.instanceCount === 0) return;
        if (!api.on()) { restore(); return; }
        if (dirty || !was) return;
        if (sys.mesh.visible === false || !host0(self)) return;
        guard(self, eye);
      },
      unbind() { if (sys.update === upd) sys.update = update; if (sys.clear === clr) sys.clear = clear; },
    };
    const upd = (dt, e) => {
      dirty = was = false;
      const r = update(dt, e);
      eye = e; n0 = n = geo.instanceCount;
      if (api.failed) return r;
      try {
        was = host0(self);
        if (!was) { forget(); return r; }
        map();
      } catch (err) { was = false; drop(err); return r; }
      if (api.on()) guard(self, e); else { seen.clear(); live = 0; }
      return r;
    };
    const clr = () => { forget(); return clear(); };
    sys.update = upd; sys.clear = clr;
    return self;
  }

  function guard(self, e) {
    try {
      self.apply(e);
      api.stats.frames++;
      api.stats.extra = Math.max(api.stats.extra, self.extra);
    } catch (err) { drop(err); }
  }
  const host0 = (self) => !self.shown || !!self.shown();

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const b of bound) { try { b.land(); } catch (e) { /* its next update fills the instances again */ } }
  }

  /** host: { shown(), budget(), look() }. Returns false and leaves both as they were if it cannot. */
  function attach(gun, arms, host) {
    const made = [];
    try {
      const h = Object.assign({}, host, { owner: gun && gun.mesh });
      for (const [sys, kind] of [[gun, 'gun'], [arms, 'arms']]) {
        if (!sys) continue;
        for (const b of bound) if (b.sys === sys) throw new Error('airsparks: attached twice');
        made.push(bind(sys, kind, h));
      }
      for (const b of made) bound.add(b);
      return true;
    } catch (err) {
      for (const b of made) b.unbind();
      drop(err);
      return false;
    }
  }

  /** Runs the reshaping once on scratch instances, so that the first hit finds it ready. */
  function rehearse(kind) {
    const K = T[kind], attributes = {};
    for (const k of K.names) attributes[k] = { itemSize: 4, array: new Float32Array(32), clearUpdateRanges() {}, addUpdateRange() {}, needsUpdate: false };
    const list = [{ kind: K.spark, x: 0, y: 2, z: 0, vx: 15, vy: 5, vz: 3, s0: 0.05, l0: 0.03, age: 0.05, life: 0.3, gain: 1, heat: 1.1, cool: 0.6, drag: 2, grav: 11, g: 0, seed: 0.5, hold: 0.45, plate: [1, 0.5, 0] }];
    const geometry = { attributes, instanceCount: 0 };
    const sys = { list, load: 0, mesh: { geometry, material: { uniforms: { scale: { value: 2000 } } } }, clear() {},
      update() {
        attributes.iA.array.set([0, 2, 0, 0.05]); attributes.iB.array.set([15, 5, 3, 0.03]); attributes.iC.array.set([K.spark, 0.2, 0.5, 1]);
        attributes.iD.array.set([1, 1, 1, 0.5]);
        geometry.instanceCount = 1;
      } };
    const b = bind(sys, kind, {}), keep = [api.stats.frames, api.stats.extra], o = off;
    try {
      off = false;
      sys.update(0.01, { x: 0, y: 5, z: 15 });
      if (api.failed || !(attributes.iA.array[3] < 0.05)) throw new Error('airsparks: rehearsal failed');
    } finally { off = o; api.stats.frames = keep[0]; api.stats.extra = keep[1]; b.land(); }
  }

  /** Ahead of takeoff: the two meshes whose shaders draw these sparks. */
  function prepare(group) {
    if (!api.on()) return [];
    try {
      rehearse('gun'); rehearse('arms');
      const out = ((group && group.children) || []).filter((o) => o.name === 'airguns' || o.name === 'airrounds');
      api.stats.prepared++;
      api.stats.meshes = out.length;
      return out;
    } catch (err) { drop(err); return []; }
  }

  /** On landing: nothing is kept. */
  function land(owner) {
    for (const b of bound) if (!owner || b.owner === owner) { try { b.land(); } catch (e) { drop(e); } }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airsparks') === '0'; } catch (e) { off = false; }
  const api = {
    T, attach, prepare, drop, land, fly, width, failed: false, error: '', stats: { frames: 0, extra: 0, prepared: 0, meshes: 0 },
    get off() { return off; },
    set off(v) {
      off = !!v;
      for (const b of bound) { try { b.refresh(); } catch (e) { drop(e); } }
    },
    on: () => !off && !api.failed,
    reseed(n) { salt = (n | 0) || 41; for (const b of bound) b.forget(); },
    bound: () => [...bound],
    held: () => { let k = 0; for (const b of bound) k += b.count + b.kept + b.extra; return k; },
  };
  D.AirSparks = api;
})(typeof window !== 'undefined' ? window : globalThis);
