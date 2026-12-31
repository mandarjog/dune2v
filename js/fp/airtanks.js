/* global Dune2 */
/**
 * The fittings and loads of js/fp/tankkit.js on combat and siege tanks seen from the
 * ornithopter. Each tank carries the load it carries in the tank view. The light model
 * keeps the deck loads, hatches, vents and the Mark I roof, which are what is seen from
 * above. For each model the five loads share one buffer of hull and fixed fittings, and
 * an index picks what each draws. Turrets, paint, damage and wrecks are those of the plain
 * model, and no shader is added. The command view and the inset keep the plain hull.
 * D.AirTanks.off = true or ?airtanks=0 restores the plain hull. A model that cannot be
 * rebuilt keeps it too.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const LATE = 2; // ms a frame
  const stats = { built: 0, failed: 0, ahead: 0, bytes: 0, ms: 0, longest: 0, longestFrame: 0, slices: 0, eased: 0, snapped: 0, hurtKinds: 0, wreckKinds: 0, models: {} };
  let off = false;
  try { if (global.location && /[?&]airtanks=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }
  let dice = 266;
  let owed = 0;
  const rnd = () => { owed++; return ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296); };
  rnd.__own = true;
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  /** What the plain detailed model would have drawn, drawn when it would have been built. */
  function repay(K, build, ahead) {
    const W = K.airOwe;
    if (W) {
      K.airOwe = null;
      const P = W.from;
      if (P && P !== K && P.near) { W.took = true; K.airHeld = { near: P.near, n: W.owed, extra: W.extra }; return repay(K, null, ahead); }
      if (P && P !== K && P.making) K.making = P.making;
      for (let i = 0; i < W.owed - (ahead ? 0 : W.extra); i++) Math.random();
      W.took = true;
      return build(K);
    }
    const H = K.airHeld;
    K.airHeld = null;
    for (let i = 0; i < H.n - (ahead ? 0 : H.extra); i++) Math.random();
    K.making = null;
    return (K.near = H.near);
  }
  /** Building in slices gives each gun part a stand-in, which building at once does not. */
  function standIns(K) {
    let n = 0;
    K.tree.traverse((o) => { if (o.name === 'turretBody' || o.name === 'barrel') n += 4; });
    return n;
  }
  const now = () => (global.performance ? performance.now() : Date.now());
  const T = () => D.FPTankKit && D.FPTankKit.parts;
  const kits = new Map(), kept = new WeakMap(), meshes = [];
  let THREE = null, air = null, frame = 0, helped = -9, worn = 0, shown = 0, begun = 0, flight = 0;

  const keyOf = (K) => K.info.nation + ':' + K.type;
  const fits = (K) => !!(K && K.info && K.parts && K.parts[0] && !K.airTank && !K.airGather && T() && T().PLANS[keyOf(K)] &&
    !K.parts[0].geo.index && K.parts[0].geo.attributes.surf && D.CmdUnits && D.CmdUnits.kit);
  const usable = () => !api.off && !api.broken && !!T() && T().ready();

  /** Before cmdunits.js strips the tracks of the detailed model, note them. */
  function keep(K, src) {
    try {
      if (!fits(K) || (kits.has(K) && !kits.get(K).took)) return;
      const lod = src.children[0], hull = lod && lod.isLOD ? lod.levels[0].object : null;
      if (!hull || !hull.geometry.attributes.run) return;
      const mounts = D.FPWW1.mounts(src), free = mounts.filter((m) => !m.arc);
      // The survey needs the guns as the tank view sees them.
      const o0 = owed, copy = own(() => src.clone(true));
      owed = o0;
      const g = copy.children[0].levels[0].object.geometry;
      kept.set(K, { copy, run: hull.geometry.attributes.run, count: g.attributes.position.count, free: free.length });
    } catch (e) { kept.delete(K); }
  }

  // ---------- fittings for the air ----------
  const LIFT = { burlap: 1.12, khaki: 1.15, drab: 1.2, brown: 1.2, plank: 1.15, plank2: 1.15, crate: 1.18, crate2: 1.2, bark: 1.2, bark2: 1.15, bark3: 1.2, tin: 1.15, tin2: 1.15 };

  function dress(S, F, low) {
    const use = F.use, mark = T().mark;
    for (const k in F.M) if (LIFT[k]) F.M[k] = Object.assign({}, F.M[k], { c: F.M[k].c.clone().multiplyScalar(LIFT[k]) });
    S.rivet = S.bolt = function () { return this; }; // too small from the air
    const beam = F.beam, hatch = F.hatch, lid = F.lid, vent = F.vent, load = F.load;
    F.beam = (a, b, w, h, side, m, tone, caps) => {
      const k = m === 'plank' || m === 'plank2' ? 1.3 : 1.15;
      return beam(a, b, w * k, h * k, side, m, tone, caps);
    };
    // A seam around each hatch, so that it reads from above.
    F.hatch = (x, y, w, h, o) => {
      if (!F.clear(x, y, w, h)) return false;
      const n0 = S.n / 3;
      use('well').plate(x, y, w + 0.16, h + 0.16, -0.01, 0.012, { r: 0.08, b: 0.004, plain: true });
      mark(S, n0, 1);
      const n1 = S.n / 3;
      hatch(x, y, w, h, o);
      for (let t = n1; t < S.n / 3; t++) S.tier[t] = 1;
      return true;
    };
    F.lid = (x, y, r) => {
      if (!F.clear(x, y, r * 2, r * 2, 0)) return false;
      const n0 = S.n / 3;
      use('well').turn([x, y, 0], [0, 0, 1], [[r + 0.1, -0.005, 0.9], [r + 0.1, 0.015, 1], [r, 0.015, 1]], 10);
      lid(x, y, r);
      for (let t = n0; t < S.n / 3; t++) S.tier[t] = 1;
      return true;
    };
    F.vent = (x, y, w, h, o) => vent(x, y, w, h, Object.assign({}, o, { pitch: Math.max(0.19, (o && o.pitch) || 0.16) }));
    if (low) {
      // What the light model can do without.
      const no = () => true;
      for (const k of ['rib', 'applique', 'tension', 'knee', 'slit', 'cover', 'chute', 'shackle', 'flange', 'drive', 'doorTrim', 'crew', 'hinge', 'handle']) F[k] = no;
      const v0 = F.vent;
      F.vent = (x, y, w, h, o) => (S.F.z[1] > 0.2 ? v0(x, y, w, h, o) : true);
      const h0 = F.hatch;
      F.hatch = (x, y, w, h, o) => (S.F.z[1] > 0.2 || Math.abs(S.F.z[2]) > 0.9 ? h0(x, y, w, h, o) : true);
    }
    F.load = (kind, x, y, w, h, flat, v) => {
      const n0 = S.n / 3, ok = load(kind, x, y, w, h, flat, v);
      if (!ok) return ok;
      if (low && (kind === 'crates' || kind === 'tarp' || kind === 'timber' || kind === 'rolls')) {
        const d = kind === 'timber' ? 0.27 : kind === 'rolls' ? Math.min(0.3, 1.75 * Math.min(0.16, h > 0.5 ? h / 4 : h / 2)) : 0.3;
        use(kind === 'rolls' ? 'leather' : 'rope', kind === 'rolls' ? 1.8 : 1.05);
        const wide = kind === 'rolls' ? Math.min(h, 0.64) : h * 0.92;
        for (const c of [-0.25, 0.25]) S.plate(x + w * c, y, 0.08, wide, d - 0.03, d + 0.025, { r: 0.01, b: 0.008, one: true });
      }
      for (let t = n0; t < S.n / 3; t++) S.tier[t] = 0;
      return true;
    };
    return F;
  }

  function* make(plan, N, C, low, dropped) {
    const P = T(), H = D.FPOwnHull.kit, st = H.STRIDE, S = new H.Sink(low ? 3000 : 9000);
    const F = dress(S, P.tools(S, N, C, low), low);
    F.dropped = dropped;
    const skipped = D.FPTankKit.stats.skipped;
    const far = plan.far;
    const steps = plan.make(S, F);
    try {
      for (;;) {
        const s = steps.next();
        if (s.done) break;
        yield;
      }
      if (far && low) {
        // The braces the tank view leaves out at a distance.
        const n1 = S.n / 3, at = P.ROOF.at;
        S.free();
        for (const s of [-1, 1]) F.safe(() => {
          F.beam(P.roofAt(s, 0.1, at[0] + 0.05), P.roofAt(s, 0.9, at[1] - 0.05), 0.09, 0.09, [s * 0.77, 0.64, 0], 'plank2', 1);
          F.beam(P.roofAt(s, 0.9, at[1] + 0.5), P.roofAt(s, 0.1, at[2] - 0.05), 0.09, 0.09, [s * 0.77, 0.64, 0], 'plank2', 1);
        });
        for (let t = n1; t < S.n / 3; t++) S.tier[t] = 0;
      }
      const take = (a, b) => {
        const l = [];
        for (let t = a / 3; t < b / 3; t++) {
          const tier = S.tier[t] === undefined ? 1 : S.tier[t];
          if (S.kind[t] === 2 || S.kind[t] === 3 || tier > (low ? 2 : 2)) continue;
          l.push(t);
        }
        return l;
      };
      const pack = (l) => {
        const d = new Float32Array(l.length * 3 * st), cast = [];
        const sorted = l.filter((t) => (S.tier[t] === undefined ? 1 : S.tier[t]) <= 0).concat(l.filter((t) => (S.tier[t] === undefined ? 1 : S.tier[t]) > 0));
        let c = 0;
        sorted.forEach((t, i) => {
          d.set(S.d.subarray(t * 3 * st, (t + 1) * 3 * st), i * 3 * st);
          if ((S.tier[t] === undefined ? 1 : S.tier[t]) <= 0) c += 3;
          cast.push(t);
        });
        for (let i = 0; i < l.length * 3; i++) {
          if (d[i * st + 11] < 2) d[i * st + 12] = 0;
          // The house band carries on over the Mark I roof.
          else if (far && d[i * st + 1] > 2.2 && Math.abs(d[i * st]) < 1 && d[i * st + 2] > -1.3 && d[i * st + 2] < 2.7 && d[i * st + 11] > 3.5 && d[i * st + 11] < 5.5) { d[i * st + 11] = 1; d[i * st + 12] = 0; d[i * st + 14] = 0; }
          if (!Number.isFinite(d[i * st] + d[i * st + 1] + d[i * st + 2])) throw new Error('bad vertex');
        }
        return { d, n: l.length * 3, cast: c, src: cast };
      };
      const n0 = S.n, p0 = S.pieces, seed = S.seed;
      const fixed = pack(take(0, n0)), loads = [];
      for (let v = 0; v < D.FPTankKit.LOADS; v++) {
        S.n = n0; S.kind.length = S.tier.length = S.piece.length = n0 / 3; S.heads.length = 0; S.pieces = p0; S.seed = seed + v;
        S.free();
        F.held = [];
        const was = F.low;
        if (low) F.low = false;
        const list = P.stow(S, F, plan, v);
        F.low = was;
        const l = pack(take(n0, S.n));
        l.list = list;
        l.held = [];
        for (let i = 0; i < F.held.length; i += 2) {
          const box = [9, 9, 9, -9, -9, -9];
          for (let k = F.held[i]; k < F.held[i + 1]; k++) for (let c = 0; c < 3; c++) {
            box[c] = Math.min(box[c], S.d[k * st + c]);
            box[c + 3] = Math.max(box[c + 3], S.d[k * st + c]);
          }
          l.held.push({ a: F.held[i], b: F.held[i + 1], box });
        }
        loads.push(l);
        yield;
      }
      return { fixed, loads };
    } finally { D.FPTankKit.stats.skipped = skipped; }
  }

  /** Triangles of the plain hull that the fittings replace. Guns, tracks and insignia stay. */
  function drops(geo, from, count, rules, dropped, run, hull) {
    const A = geo.attributes, P = A.position.array, Sf = A.surf.array, G = A.aGun ? A.aGun.array : null, out = new Uint8Array(count / 3);
    const door = rules.find((r) => r.door);
    for (let t = 0; t < out.length; t++) {
      const i = from + t * 3, k = Math.round(Sf[i * 4]);
      if (k === 3 || k === 7 || k === 0 || (G && G[i * 4 + 3]) || (t * 3 >= hull) || (run && run[i * 4 + 3 - from * 4])) continue;
      const x = (P[i * 3] + P[i * 3 + 3] + P[i * 3 + 6]) / 3, y = (P[i * 3 + 1] + P[i * 3 + 4] + P[i * 3 + 7]) / 3, z = (P[i * 3 + 2] + P[i * 3 + 5] + P[i * 3 + 8]) / 3;
      for (const r of rules) {
        if (r === door && !dropped.has(Math.sign(x))) continue;
        if (r(x, y, z, k) && r(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], k) && r(P[i * 3 + 3], P[i * 3 + 4], P[i * 3 + 5], k) && r(P[i * 3 + 6], P[i * 3 + 7], P[i * 3 + 8], k)) { out[t] = 1; break; }
      }
    }
    return out;
  }

  /** How each attribute is stored. Positions stay whole; the rest is as fine as it can be seen. */
  const store = (k) => (k === 'position' ? 0 : k === 'normal' ? 1 : k === 'occ' ? 2 : 3);
  function packed(k, arr, s) {
    const kind = store(k);
    if (kind === 1 || kind === 2) {
      const lo = kind === 1 ? -1 : 0;
      let fits = true;
      for (let i = 0; i < arr.length && fits; i++) fits = arr[i] >= lo - 0.01 && arr[i] <= 1.01;
      if (fits) {
        const m = kind === 1 ? 127 : 255, out = kind === 1 ? new Int8Array(arr.length) : new Uint8Array(arr.length);
        for (let i = 0; i < arr.length; i++) out[i] = Math.round(Math.max(lo, Math.min(1, arr[i])) * m);
        return new THREE.BufferAttribute(out, s, true);
      }
    }
    if (kind && THREE.Float16BufferAttribute && THREE.DataUtils) {
      const out = new Uint16Array(arr.length);
      for (let i = 0; i < arr.length; i++) out[i] = THREE.DataUtils.toHalfFloat(arr[i]);
      return new THREE.Float16BufferAttribute(out, s);
    }
    return new THREE.BufferAttribute(arr, s);
  }

  /** Vertices welded as they come, in the attributes of the plain flight hull. */
  function welder(geo, room) {
    const H = D.FPOwnHull.kit, names = [], sizes = [], offs = [], from = [], how = new Int8Array(32);
    let w = 0;
    for (const k in geo.attributes) {
      const a = geo.attributes[k];
      if (a.isInstancedBufferAttribute) continue;
      if (!(a.array instanceof Float32Array)) throw new Error('odd attribute');
      let q = 0, f = -1;
      for (const [n, s] of H.ATTR) { if (n === k && s === a.itemSize) f = q; q += s; }
      if (f < 0 && k !== 'aGun') throw new Error('unknown attribute ' + k);
      names.push(k); sizes.push(a.itemSize); offs.push(w); from.push(f);
      for (let c = 0; c < a.itemSize; c++) how[w + c] = store(k);
      w += a.itemSize;
    }
    const U = THREE.DataUtils, half = !!(U && THREE.Float16BufferAttribute);
    let d = new Float32Array(room * w), bits = new Uint32Array(d.buffer), cap = 1024;
    while (cap < room * 2) cap *= 2;
    const table = new Int32Array(cap).fill(-1), tmp = new Float32Array(w), tb = new Uint32Array(tmp.buffer);
    let n = 0;
    const add = () => {
      let h = 2166136261;
      for (let c = 0; c < w; c++) {
        const k = how[c], x = tmp[c];
        if (k === 1) tmp[c] = Math.round(x * 127) / 127;
        else if (k === 2) tmp[c] = Math.round(x * 255) / 255;
        else if (k === 3 && half) tmp[c] = U.fromHalfFloat(U.toHalfFloat(x));
        tmp[c] += 0;
        h = Math.imul(h ^ tb[c], 16777619);
      }
      h ^= h >>> 15;
      for (let s = h & (cap - 1); ; s = (s + 1) & (cap - 1)) {
        const j = table[s];
        if (j < 0) {
          d.set(tmp, n * w);
          table[s] = n;
          return n++;
        }
        let c = 0;
        while (c < w && bits[j * w + c] === tb[c]) c++;
        if (c === w) return j;
      }
    };
    const src = names.map((k) => geo.attributes[k].array);
    return {
      hull(i) {
        for (let a = 0; a < names.length; a++) for (let c = 0; c < sizes[a]; c++) tmp[offs[a] + c] = src[a][i * sizes[a] + c];
        return add();
      },
      kit(a, i) {
        for (let k = 0; k < names.length; k++) for (let c = 0; c < sizes[k]; c++) tmp[offs[k] + c] = from[k] < 0 ? 0 : a[i * H.STRIDE + from[k] + c];
        return add();
      },
      count: () => n,
      *done() {
        const out = {};
        let bytes = 0;
        for (let a = 0; a < names.length; a++) {
          const k = names[a], s = sizes[a], arr = new Float32Array(n * s);
          for (let i = 0; i < n; i++) for (let c = 0; c < s; c++) arr[i * s + c] = d[i * w + offs[a] + c];
          out[k] = packed(k, arr, s);
          bytes += out[k].array.byteLength;
          yield;
        }
        d = bits = null;
        return { out, bytes };
      },
    };
  }

  function* kitIndex(W, kit) {
    const fixed = new Int32Array(kit.fixed.n);
    for (let i = 0; i < fixed.length; i++) fixed[i] = W.kit(kit.fixed.d, i);
    yield;
    const loads = [];
    for (const l of kit.loads) {
      const I = new Int32Array(l.n);
      for (let i = 0; i < l.n; i++) I[i] = W.kit(l.d, i);
      loads.push(I);
      yield;
    }
    return { fixed, loads };
  }
  function* hullIndex(W, from, drop) {
    const I = [];
    for (let t = 0; t < drop.length; t++) {
      if (!drop[t]) for (let c = 0; c < 3; c++) I.push(W.hull(from + t * 3 + c));
      if (t % 2000 === 1999) yield;
    }
    return Int32Array.from(I);
  }

  /** The load over the engine, which the breach of a wreck tears away. */
  function torn(l, breach) {
    const out = new Uint8Array(l.n / 3);
    for (const h of l.held) {
      const b = h.box;
      if (b[1] < 1.7) continue;
      const dx = Math.max(b[0] - breach[0], 0, breach[0] - b[3]), dz = Math.max(b[2] - breach[1], 0, breach[1] - b[5]);
      if (Math.hypot(dx, dz) > breach[2]) continue;
      for (let t = 0; t < out.length; t++) if (l.src[t] * 3 >= h.a && l.src[t] * 3 < h.b) out[t] = 1;
    }
    return out;
  }
  const without = (I, cut) => { const o = []; for (let t = 0; t < cut.length; t++) if (!cut[t]) o.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]); return o; };

  function geoOf(attrs, list, plain, user, same) {
    const g = new THREE.BufferGeometry();
    for (const k in attrs) g.setAttribute(k, attrs[k]);
    if (same) g.setIndex(same.index);
    else {
      const n = list.reduce((s, l) => s + l.length, 0);
      const I = attrs.position.count < 65535 ? new Uint16Array(n) : new Uint32Array(n);
      let o = 0;
      for (const l of list) { I.set(l, o); o += l.length; }
      g.setIndex(new THREE.BufferAttribute(I, 1));
      stats.bytes += I.byteLength;
    }
    if (!plain.boundingBox) plain.computeBoundingBox();
    g.boundingBox = plain.boundingBox.clone().expandByScalar(0.5);
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    g.userData = user;
    // A batch that grows disposes of its geometry. The other loads keep drawing from the shared buffer.
    g.dispose = function () {
      const all = g.attributes, index = g.index, mine = {};
      for (const k in all) if (all[k].isInstancedBufferAttribute) mine[k] = all[k];
      g.attributes = mine; g.index = null;
      try { THREE.BufferGeometry.prototype.dispose.call(g); } finally { g.attributes = all; g.index = index; }
    };
    return g;
  }

  const grown = new Set();
  function batchOf(geo, plain, W, near) {
    const kit = D.CmdUnits.kit, B = kit.batch(geo, plain.batch.mesh.material, true, true);
    if (B.ap) B.ap.i = 0;
    const s = geo.userData.split, c = geo.userData.airKit.cast, add = B.add;
    const hook = (m) => {
      if (m.airKit) return;
      m.airKit = true;
      if (s) { m.onBeforeShadow = () => geo.setDrawRange(s[0], s[1]); m.onAfterShadow = () => geo.setDrawRange(0, s[0]); }
      else { m.onBeforeShadow = () => geo.setDrawRange(0, c); m.onAfterShadow = () => geo.setDrawRange(0, Infinity); }
    };
    hook(B.mesh);
    B.add = function (m4, col, dim, look) {
      if (B.n + (B.held || 0) >= B.cap) { own(() => add(m4, col, dim, look)); hook(B.mesh); } else add(m4, col, dim, look);
      // The plain batch grows when it would have, so that it draws on the shared random stream as before.
      const p = near ? W.K.near && W.K.near.parts[0].batch : W.K.parts[0].batch;
      if (!p) return;
      if (!p.airLent) { p.airLent = 0; grown.add(p); }
      p.airLent++;
      if (p.n + p.airLent > p.cap) {
        p.room(p.airLent);
        p.held = 0;
        if (near) kit.liteShadow(p);
      }
    };
    B.mesh.visible = false;
    meshes.push(B);
    stats.bytes += 64 * 76 + 1024;
    return B;
  }

  /** Stand-ins, since airsteady.js gives each batch one side of a dissolve for good. */
  const aliasOf = new WeakMap();
  function aliases(list) {
    return list.map((b) => {
      let a = aliasOf.get(b);
      if (!a) {
        a = Object.create(b);
        Object.defineProperty(a, 'n', { get: () => b.n, set: (n) => { b.n = n; } });
        aliasOf.set(b, a);
      }
      return a;
    });
  }

  function* build(K, W) {
    const P = T(), plan = P.PLANS[keyOf(K)], src = kept.get(W.from), N = D.FPWW1.livery(K.info.nation);
    const near = W.from.near.parts[0].geo, far = K.parts[0].geo, split = near.userData.split;
    if (!split) throw new Error('no light tail');
    const hull = src.copy.children[0].levels[0].object.geometry;
    const look = new THREE.BufferGeometry();
    for (const k in hull.attributes) look.setAttribute(k, hull.attributes[k]);
    look.setAttribute('run', src.run);
    const C = yield* P.survey(src.copy, look, plan);
    W.C = C;
    const dropped = new Set(), door = plan.drop.find((r) => r.door);
    if (door) for (const s of [-1, 1]) {
      const [x, y, z, w, h, skew] = door.door, zz = skew ? z * s : z;
      let ok = true;
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
        const py = y + (j / 4 - 0.5) * (h + 0.1), pz = zz + (i / 4 - 0.5) * (w + 0.1);
        if (C.onMark(s * (x + 0.04), py, pz, 0.07) || C.inGun(s * (x + 0.04), py, pz, 0.02)) ok = false;
      }
      if (ok) dropped.add(s);
    }
    const high = yield* make(plan, N, C, false, dropped);
    const low = yield* make(plan, N, C, true, dropped);
    const farRules = plan.drop.filter((r, i) => r.far || (keyOf(K) === 'ger:combatTank' && i === 0) || (keyOf(K) === 'ger:siegeTank' && i === plan.drop.length - 1));
    const farDrop = drops(far, 0, far.attributes.position.count, farRules, dropped, null, Infinity);
    const head = split ? split[0] : near.attributes.position.count;
    const nearDrop = drops(near, 0, head, plan.drop, dropped, src.run.array, src.count);
    const tur = K.parts[1] && K.tree.children[K.parts[1].path[0]].position, L = K.info.len, half = K.info.half || 1.5;
    const R = Math.max(0.7, Math.min(1.6, ((K.info.tread || half) + 0.4) * 0.9));
    let hz = L * 0.14;
    if (tur && Math.abs(tur.z - hz) < R * 1.3) hz = Math.min(L * 0.33, tur.z + R * 1.5);
    const breach = [0, hz, R * 0.8];
    const size = (k) => k.fixed.n + k.loads.reduce((s, l) => s + l.n, 0);

    const WF = welder(far, far.attributes.position.count + size(low));
    const fHull = yield* hullIndex(WF, 0, farDrop);
    const fKit = yield* kitIndex(WF, low);
    const fA = yield* WF.done();
    stats.bytes += fA.bytes;
    const WN = welder(near, near.attributes.position.count + size(high) + size(low));
    const nHull = yield* hullIndex(WN, 0, nearDrop);
    const nKit = yield* kitIndex(WN, high);
    const tHull = yield* hullIndex(WN, head, farDrop);
    const tKit = yield* kitIndex(WN, low);
    const nA = yield* WN.done();
    stats.bytes += nA.bytes;
    const spots = K.marks().filter((s) => !s.host), fP = fA.out.position.array;
    const covers = (j) => spots.some((s) => {
      const e = s.m.elements, x = fP[j * 3] - e[12], y = fP[j * 3 + 1] - e[13], z = fP[j * 3 + 2] - e[14], o = x * e[8] + y * e[9] + z * e[10];
      return o > -0.02 && o < 0.5 && Math.abs(x * e[0] + y * e[1] + z * e[2]) < s.w / 2 + 0.03 && Math.abs(x * e[4] + y * e[5] + z * e[6]) < s.h / 2 + 0.03;
    });
    const clear = (I) => without(I, Uint8Array.from({ length: I.length / 3 }, (_, t) => (covers(I[t * 3]) || covers(I[t * 3 + 1]) || covers(I[t * 3 + 2]) ? 1 : 0)));
    const fCast = clear(fKit.fixed.subarray(0, low.fixed.cast)), fRest = clear(fKit.fixed.subarray(low.fixed.cast));
    // A number the light model paints elsewhere moves to where the detailed model paints it.
    const moved = spots.filter((s) => fKit.loads.some((I) => I.some((j) => {
      const e = s.m.elements, x = fP[j * 3] - e[12], y = fP[j * 3 + 1] - e[13], z = fP[j * 3 + 2] - e[14], o = x * e[8] + y * e[9] + z * e[10];
      return o > 0 && o < 0.5 && Math.abs(x * e[0] + y * e[1] + z * e[2]) < s.w / 2 && Math.abs(x * e[4] + y * e[5] + z * e[6]) < s.h / 2;
    })));
    const farMarks = K.marks().map((s) => (moved.includes(s) ? W.from.near.marks.find((q) => !q.host && q.side === s.side) || s : s));
    const tCast = tKit.fixed.subarray(0, low.fixed.cast);
    const fLoads = low.loads.map((l) => l.list), nLoads = high.loads.map((l) => l.list);
    const kinds = [], near0 = W.from.near;
    for (let v = 0; v < D.FPTankKit.LOADS; v++) {
      const fc = torn(low.loads[v], breach), nc = torn(high.loads[v], breach);
      const farGeo = (I, same) => geoOf(fA.out, [fHull, fCast, I, fRest], far, { airKit: { load: v, list: fLoads[v], from: fHull.length, cast: fHull.length + fCast.length + I.length, deck: low.fixed.n / 3 } }, same);
      const nearGeo = (I, J, same) => {
        const n = nHull.length + nKit.fixed.length + I.length;
        const g = geoOf(nA.out, [nHull, nKit.fixed, I, tHull, tCast, J], near, { split: [n, tHull.length + tCast.length + J.length], airKit: { load: v, list: nLoads[v], from: nHull.length, cast: n, deck: high.fixed.n / 3 } }, same);
        g.setDrawRange(0, n);
        return g;
      };
      const fg = farGeo(fKit.loads[v]), ng = nearGeo(nKit.loads[v], tKit.loads[v]);
      const cutF = fc.includes(1), cutN = fc.includes(1) || nc.includes(1);
      const fw = farGeo(without(fKit.loads[v], fc), cutF ? null : fg);
      const nw = nearGeo(without(nKit.loads[v], nc), without(tKit.loads[v], fc), cutN ? null : ng);
      yield;
      W.made = true;
      const X = Object.create(K), N2 = { parts: [{ path: [], geo: ng, batch: batchOf(ng, near0.parts[0], W, true) }], marks: near0.marks, airLod: null, airWreck: null, airIn: null, airOf: null };
      Object.assign(X, {
        airTank: K, airLoad: v, airLod: null, making: null, airForm: true,
        parts: [{ path: [], geo: fg, batch: batchOf(fg, K.parts[0], W, false) }].concat(K.parts.slice(1)),
        airWreck: [{ path: [], geo: fw }].concat(K.parts.slice(1)),
        marks: () => farMarks,
        airNear: () => { D.CmdUnits.kit.nearKind(K); return X.near; },
      });
      X.airLod = X.parts.map((p) => p.batch);
      X.airIn = aliases(X.airLod);
      const adopt = () => {
        if (N2.airOf !== K.near) {
          N2.airOf = K.near;
          N2.parts = [N2.parts[0]].concat(K.near.parts.slice(1));
          N2.marks = K.near.marks;
          N2.airWreck = [{ path: [], geo: nw }].concat(K.near.parts.slice(1));
          N2.airLod = N2.parts.map((p) => p.batch);
          N2.airLod.airTwin = () => [lodOf(K.near), lodOf(K)];
          N2.airIn = aliases(N2.airLod);
        }
        return N2;
      };
      // The plain detailed model is still built when it would have been.
      Object.defineProperty(X, 'near', { get: () => (K.near ? adopt() : K.near), configurable: true });
      Object.defineProperty(X, 'airShade', { get: () => K.airShade, set: (s) => { K.airShade = s; }, configurable: true });
      Object.defineProperty(X, 'airGrip', { get: () => K.airGrip, set: (s) => { K.airGrip = s; }, configurable: true });
      kinds.push(X);
      yield;
    }
    return { kinds, loads: nLoads, farLoads: fLoads, before: [head / 3, far.attributes.position.count / 3], after: [nHull.length / 3 + nKit.fixed.length / 3 + nKit.loads[0].length / 3, kinds[0].parts[0].geo.index.count / 3], held: low.loads.map((l) => l.held) };
  }

  // ---------- building ahead ----------
  function release(W) {
    if (!W.from || W.from === W.K) return;
    W.from.making = null;
    if (W.took) { kept.delete(W.from); W.from = null; return; }
    if (W.from.near && W.K.near === undefined && !W.K.making) { W.K.airOwe = null; W.K.airHeld = { near: W.from.near, n: W.owed, extra: W.extra }; }
    else if (W.from.near) for (const p of W.from.near.parts) D.CmdUnits.kit.unbatch(p.batch);
    kept.delete(W.from);
    W.from = null;
  }
  function advance(K, ms) {
    THREE = THREE || D.CmdUnits.kit.three();
    let W = kits.get(K);
    if (!W) kits.set(K, (W = { K, from: null, job: null, out: null, bad: false, ms: 0, bytes: 0, slices: 0 }));
    if (W.out || W.bad) return true;
    const t0 = now();
    return own(() => {
      try {
        if (!W.from) {
          if (K.making) return ms !== Infinity ? false : (D.CmdUnits.nearAhead(K, ms), false);
          W.owed = 0; W.extra = standIns(K);
          W.from = K.near && kept.has(K) ? K : Object.assign(Object.create(K), { near: undefined, making: null, airNear: null, airHeld: null, airOwe: null });
          if (W.from !== K) K.airOwe = W;
        }
        if (W.took) {
          if (K.near === undefined) {
            if (ms !== Infinity) return false;
            D.CmdUnits.kit.nearKind(K);
          }
          if (kept.has(K)) kept.set(W.from, kept.get(K));
          W.from.near = K.near;
        }
        if (W.from.near === undefined) {
          const o0 = owed, ok = D.CmdUnits.nearAhead(W.from, ms);
          W.owed += owed - o0;
          if (!ok) return false;
        }
        if (!W.from.near || !kept.has(W.from)) { W.bad = true; release(W); return true; }
        if (!W.job) {
          if (K.marksAhead && !K.marksAhead(Math.max(0.5, ms - (now() - t0)))) return false;
          W.job = build(K, W);
        }
        for (;;) {
          const s0 = now(), b0 = stats.bytes, s = W.job.next(), dt = now() - s0;
          W.bytes += stats.bytes - b0;
          stats.longest = Math.max(stats.longest, dt);
          if (s.done) {
            W.out = s.value; W.job = null; W.ready = frame;
            release(W);
            kept.delete(K);
            stats.built++;
            if (!air) stats.ahead++;
            const o = W.out;
            stats.models[keyOf(K)] = { bytes: W.bytes, ms: +(W.ms + now() - t0).toFixed(1), slices: W.slices + 1, before: o.before, after: o.after, loads: o.loads, farLoads: o.farLoads };
            return true;
          }
          if (now() - t0 >= ms) return false;
        }
      } catch (e) {
        W.bad = true; W.job = null; W.out = null; stats.failed++;
        release(W);
        kept.delete(K);
        if (global.console) console.warn('air tank fittings skipped', e);
        return true;
      } finally {
        const dt = now() - t0;
        W.ms += dt; stats.ms += dt; W.slices++; stats.slices++;
        if (ms !== Infinity) stats.longestFrame = Math.max(stats.longestFrame, dt);
      }
    });
  }

  /** Chores for js/fp/airahead.js. Without `cam` they are for before takeoff. */
  function chores(units, cam, out) {
    if (!usable()) return;
    THREE = THREE || D.CmdUnits.kit.three();
    const seen = new Set(), known = !cam && D.CmdUnits.kit.kinds ? Array.from(D.CmdUnits.kit.kinds().values(), (K) => ({ obj: { crowd: { K } } })) : [];
    for (const v of [...units.values(), ...known]) {
      const K = v.obj && v.obj.crowd && v.obj.crowd.K;
      if (!K || seen.has(K) || !fits(K)) continue;
      seen.add(K);
      const W = kits.get(K);
      if (W && (W.out || W.bad)) continue;
      const fn = (ms) => { if (cam) helped = frame; return !usable() || advance(K, ms); };
      if (!cam) { out.push(fn); continue; }
      const p = v.obj.position;
      out.push({ rank: 10 + Math.hypot(p.x - cam.x, p.z - cam.z) * 0.1, fn });
    }
  }

  // ---------- wearing ----------
  const waiting = new Set();
  const bare = (K) => (K && K.airTank) || K;
  const loadOf = (id) => D.FPTankKit.loadOf(id);
  const idOf = (v, C) => (v.u && v.u.id != null ? v.u.id : C.apId != null ? C.apId : C.airHulk ? C.airHulk.id : Math.round(v.obj.position.x * 7 + v.obj.position.z * 13));

  const bareNow = (C) => { C.airBare = frame; C.airBareAt = D.AirSteady && D.AirSteady.clock ? D.AirSteady.clock() : undefined; };
  /** Lend this tank its kit for one draw. shed() puts the plain hull back. */
  function wear(v, C, dt) {
    const K = C.K;
    if (!usable() || !fits(K) || v.aloft) { if (C.airTank) C.airTank = null; return false; }
    try {
      const W = kits.get(K);
      if (!W || !W.out) {
        if (!W || !W.bad) waiting.add(K);
        bareNow(C);
        return false;
      }
      if (C.wreck && (!D.AirField || D.AirField.off || D.AirField.broken)) return false;
      const X = W.out.kinds[loadOf(idOf(v, C))];
      if (!C.airTank || C.airTank.flight !== flight) {
        const L = C.lod, seen = C.airBare !== undefined && frame - C.airBare <= 4 && !api.instant && (!D.AirSteady || !D.AirSteady.clock || C.airBareAt === undefined || D.AirSteady.clock() - C.airBareAt <= 4);
        // A wreck already seen bare stays so.
        if (seen && C.wreck && C.airHulk) { bareNow(C); return false; }
        const late = seen && !C.wreck, S = D.AirSteady;
        // Let a hand-over under way finish on the plain hull first, and wait for room to dissolve.
        if (late && L && ((L.k > 0 && L.k < 1) || (S && S.room && !S.off && S.clock() >= 0 && S.room() - begun < 3 && frame - W.ready < 240))) { bareNow(C); return false; }
        if (late) begun++;
        C.airTank = { lod: late ? { k: 1, at: -1 } : null, full: null, flight, begun: false };
      }
      if (D.AirForm && !K.airForm) D.AirForm.bake(K, THREE);
      if (C.wreck) C.airTank.lod = null;
      C.K = X;
      worn++;
      return true;
    } catch (e) { drop(e); C.K = K; return false; }
  }
  function shed(C) { C.K = bare(C.K); }

  /** The plain dissolve is made when it would have been, and the kit's with its own dice. */
  function twin(near, far, pairOf, set) {
    const [a, b] = near.airTwin();
    pairOf(a, b);
    const was = near.airTwin;
    near.airTwin = null;
    try { set(own(() => pairOf(near, far))); return pairOf(near, far); } finally { near.airTwin = was; }
  }

  const lodOf = (K) => K.airLod || (K.airLod = K.parts.map((p) => p.batch));
  /** Dissolve a kit built late over the plain hull. */
  function ease(C, N, hurt, dt, clock) {
    const E = C.airTank;
    if (!E || !E.lod) return null;
    try {
      const S = D.AirSteady, X = C.K, K = X.airTank, L = C.lod;
      if (api.instant || (E.full !== null && E.full !== !!N) || (L && L.k !== (N ? 0 : 1) && !E.begun)) { E.lod = null; return null; }
      E.full = !!N;
      E.lod.at = clock;
      let a, b;
      if (hurt) {
        a = D.AirHurt.side(N || null);
        const B = D.AirHurt.side(undefined);
        b = N ? B.near : B.parts;
        a = a.airIn || (a.airIn = aliases(a));
      } else {
        a = N ? X.near.airIn : X.airIn;
        b = N ? lodOf(K.near) : lodOf(K);
      }
      b = b.airOut || (b.airOut = aliases(b));
      own(() => S.pair(a, b));
      const r = S.take(E, true, dt, () => a, () => b);
      if (r) { if (!E.begun) { E.begun = true; stats.eased++; } return r; }
      if (!E.begun) stats.snapped++;
      E.lod = null;
      return null;
    } catch (e) { E.lod = null; return null; }
  }

  /** Damage or wreck batches of one load, sharing the survey and materials of the plain model. */
  function derive(K, B, make, cap, hurt) {
    const plain = K.airTank;
    const one = (parts, base, n) => own(() => {
      const l = make(hurt ? parts.slice(0, 1) : parts, hurt ? B.mats : B.mat, n);
      stats.bytes += n * (hurt ? 100 : 150) * l.length;
      return hurt ? l.concat(base.slice(1)) : l;
    });
    const X = Object.assign({}, B, { parts: one(hurt ? K.parts : K.airWreck, B.parts, cap), near: null });
    if (hurt) { X.K = K; stats.hurtKinds++; } else stats.wreckKinds++;
    X.airNear = (N) => {
      if (!B.near) B.near = make(plain.near.parts, hurt ? B.mats : B.mat, 12);
      const l = one(hurt ? N.parts : N.airWreck, B.near, 12);
      l.airTwin = () => [B.near, B.parts];
      return l;
    };
    X.airIn = aliases(X.parts);
    return X;
  }
  function hurtBare(B, make, K) {
    if (!B.near) B.near = make(K.airTank.near.parts, B.mats, 12);
    return B;
  }

  function end(dt) {
    shown = worn; worn = 0; begun = 0;
    for (const p of grown) p.airLent = 0;
    grown.clear();
    if (!(dt > 0)) return;
    frame++;
    if (!waiting.size) return;
    if (!usable()) { waiting.clear(); return; }
    if (frame - helped < 3) return;
    if (D.AirAhead && !D.AirAhead.off && !D.AirAhead.broken && frame - helped < 8) return;
    for (const K of waiting) {
      if (advance(K, LATE)) waiting.delete(K);
      break;
    }
  }
  function setAir(eye) {
    air = eye || null;
    if (!air) for (const B of meshes) { B.mesh.visible = false; }
    else for (const B of meshes) B.mesh.visible = B.mesh.count > 0;
  }
  function dropAhead() {
    for (const [K, W] of kits) if (!W.out && !W.bad && !W.made && !K.airOwe && !W.took) { release(W); stats.bytes -= W.bytes; kits.delete(K); }
    waiting.clear();
  }
  function drop(e) {
    if (!api.broken && global.console) console.warn('air tank fittings off', e);
    api.broken = true;
    for (const B of meshes) { B.n = 0; B.mesh.count = 0; B.mesh.visible = false; }
  }

  const api = (D.AirTanks = {
    off, broken: false, instant: false, keep, chores, wear, shed, ease, twin, repay, derive, hurtBare, end, setAir, dropAhead, drop, bare, loadOf, fits,
    /** Build the kit of K at once. */
    finish(K) { THREE = THREE || D.CmdUnits.kit.three(); if (!fits(K) || !usable()) return true; while (!advance(K, Infinity)); return true; },
    ahead(K, ms) { THREE = THREE || D.CmdUnits.kit.three(); return fits(K) && usable() ? advance(K, ms) : true; },
    kindOf: (K, id) => { const W = kits.get(K); return W && W.out ? W.out.kinds[loadOf(id)] : null; },
    clearance: (K) => { const W = kits.get(K); return W ? W.C : null; },
    stats: () => Object.assign({}, stats, { worn: shown, waiting: waiting.size, broken: api.broken }),
  });
})(typeof window !== 'undefined' ? window : globalThis);
