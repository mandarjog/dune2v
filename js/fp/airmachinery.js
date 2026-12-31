/* global Dune2 */
/**
 * Base machinery seen from the ornithopter that works when its building does. The repair
 * gantry parks until a vehicle is repaired, the yard crane lifts while its owner builds,
 * roof fans draw harder while a factory builds or a refinery unloads, windtraps follow the
 * load on them and the radar sweeps faster with enemies near. The motion is that of
 * js/fp/machinery.js. Flight only: the inset gets the old motion back, landing clears
 * everything and a failure leaves the old motion. The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const toward = (v, to, d) => (v < to ? Math.min(to, v + d) : Math.max(to, v - d));
  const hash = (n) => { const s = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return s - Math.floor(s); };
  // three.js draws on the global random source for its ids.
  let seed = 232;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) { const r = Math.random; Math.random = ownRandom; try { return fn(); } finally { Math.random = r; } }

  const T = { idleFan: 0.32, workFan: 1.1, factoryHold: 4, refineryHold: 8, siloHold: 6, yardHold: 6, tidy: 24, radar: 0.7, alert: 1.1, watch: 14, trap: 0.65, carry: 8.9, pace: 1.5 };
  const stats = { kits: 0, ahead: 0, spot: 0, slices: 0, worst: 0, lifts: 0, fallen: 0, handed: 0, failed: 0 };
  let THREE = null, C = null, live = new Map(), kits = new WeakMap(), halves = new Set(), done = new WeakSet(), fallen = [];
  const handed = new Map();
  const K = () => D.FPMachinery.kit;
  const usable = () => !api.off && !api.broken && !!D.FPMachinery && !!D.FPMachinery.kit && !!D.AirRoofs && !!D.AirRoofs.kit;
  const rigged = (type) => type === 'constructionYard' || type === 'repairYard';

  function fail(e) {
    api.broken = true; stats.failed++;
    console.warn('air machinery skipped', e);
    try { clear(); } catch (e2) { live = new Map(); handed.clear(); fallen = []; }
  }
  const safe = (fn, dflt) => (...a) => { try { return fn(...a); } catch (e) { fail(e); return dflt; } };

  // ---------- kits ----------

  /** Keep the crane's landing spots on the yard roof clear (js/fp/airroofs.js). */
  function reserve(L, V, blocks, kit) {
    if (!usable() || !L.crane || L.w !== 20 || L.d !== 20) return;
    for (const [x, z, floor] of D.FPMachinery.CRANE.spots) {
      if (floor < 2) continue;
      const a = Math.atan2(z - L.crane.z, L.crane.x - x), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      blocks.push({ x, z, hx: c * 0.75 + s * 1.4, hz: s * 0.75 + c * 1.4 });
    }
    V.craneKit = Object.assign({ L }, kit);
  }

  function* build(b, V) {
    const k = K(), { CRANE } = D.FPMachinery;
    k.use(THREE);
    const L = V.craneKit ? V.craneKit.L : V.gantryL;
    const root = L.body.parent, i = root.children.findIndex((c) => c.name === 'mover'), body = root.children[i].children[0];
    const have = new Map(body.children.map((o) => [o.material, o.geometry]));
    const fallback = body.children[0].material;
    const remap = (m) => (have.has(m.m) ? m : Object.assign({}, m, { m: fallback }));
    const out = { kind: V.craneKit ? 'crane' : 'gantry', L, i, V, done: false };
    const lists = L.body.children.map((o, j) => (V.swap[j] || o.geometry).attributes.position.array);
    let part;
    if (V.craneKit) {
      const Q = V.craneKit, M = L.mats;
      const of = (m, c) => ({ m, c: new THREE.Color(c) });
      const P = {};
      for (const n in Q.C) P[n] = remap(Q.C[n]);
      P.wood = remap(of(M.clad, '#7a6448'));
      P.ochre = { m: have.has(M.armor) ? M.armor : fallback, c: L.P.hazard.c };
      part = function* (lift, fn) {
        const J = new Q.Kit(L, lift), W = Object.create(J);
        W.box = (m, w, h, d, x, y, z) => J.hexa(m, [x, y, z], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], 'plain', true);
        W.bar = (m, a, c, t, t2) => J.bar(m, a, c, Math.max(t, 0.09), t2 && Math.max(t2, 0.09));
        W.cyl = (m, a, c, r0, r1, seg) => J.cyl(m, a, c, r0, r1, seg);
        fn(W, J);
        yield;
        const l = [];
        for (const [m, B] of J.out) if (have.has(m)) l.push({ m, g: Q.merge(Q.blank(have.get(m)), B) });
        return l;
      };
      const y = L.crane.y;
      out.frame = yield* part(y, (W, J) => Q.jib(J, CRANE.tip));
      out.trolley = yield* part(y, (W) => k.craneTrolley(W, P));
      out.ropes = yield* part(y, (W) => { for (const x of [-0.2, 0.2]) W.box(P.steel, 0.12, 1, 0.12, x, -0.5, 0); });
      out.hook = yield* part(y - 4, (W) => k.craneHook(W, P));
      out.loads = [yield* part(y - 6, (W) => k.craneLoad(W, P, 0)), yield* part(y - 6, (W) => k.craneLoad(W, P, 1))];
      out.F = yield* Q.raising(L, lists, 0.5, 1e9);
      out.carry = carryOf(out);
    } else {
      const Q = V.gantryKit, P = Q.C;
      const small = { small: 0.2, thin: 0.1, minor: null, sift: null };
      part = function* (lift, fn, own2) {
        const J = Q.kit(lift, own2);
        fn(J);
        yield* J.writing();
        const l = [];
        for (const [m, B] of J.out) if (have.has(m)) l.push({ m, g: Q.lod(Q.merge(Q.blank(have.get(m)), B), B) });
        return l;
      };
      const y = Q.lift;
      out.frame = yield* part(y, (J) => { Q.part(J, 'bridge'); J.mine = true; Q.bare(J); });
      out.trolley = yield* part(y, (J) => { J.mine = true; Q.part(J, 'trolley'); }, small);
      out.ropes = yield* part(y, (J) => { J.mine = true; for (const x of [-0.24, 0.24]) for (const z of [-0.12, 0.12]) J.box(P.iron, 0.12, 1, 0.12, x, -0.5, z, 'plain'); }, small);
      out.hook = yield* part(y - 3.6, (J) => { J.mine = true; Q.part(J, 'hook'); k.spreader(J, P, 0, 0); }, small);
      out.F = yield* Q.raising(L, lists, 0.5, 7.5);
    }
    if (!out.frame.length || !out.hook.length) throw new Error('no rig');
    out.site = baked(out, body);
    out.done = true;
    return out;
  }

  function top(F, x, z) {
    const n = Math.round(F.ext / F.cell), i = Math.floor((x + F.ext / 2) / F.cell), j = Math.floor((z + F.ext / 2) / F.cell);
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : F.H[j * n + i];
  }

  /** High enough to clear the roof plant of this layout. */
  function carryOf(Q) {
    const { CRANE } = D.FPMachinery, k = K(), at = Q.L.crane;
    const spots = CRANE.spots.map((s) => k.spotOf(at, s));
    let h = T.carry;
    const probe = (a, r) => {
      const c = Math.cos(a), s = Math.sin(a), x = at.x - r * c, z = at.z + r * s;
      for (let u = -0.8; u <= 0.81; u += 0.4) for (let v = -1.5; v <= 1.51; v += 0.5) {
        const px = x + u * c + v * s, pz = z - u * s + v * c;
        h = Math.max(h, top(Q.F, px, pz) + 0.35);
      }
    };
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      if (i === j) continue;
      const M = { spots, a: spots[i].a, r: spots[i].r, h: 0, steps: [], cur: null, wait: 0 };
      k.travel(M, i, j);
      M.steps.push({ wait: 1 });
      for (let n = 0; n < 200 && (M.cur || M.steps.length > 1); n++) { k.work(M, 0.1); probe(M.a, M.r); }
    }
    return Math.min(h, at.y + CRANE.hang - CRANE.hook - CRANE.sling - 0.3);
  }

  function group(list, src, name) {
    const g = new THREE.Group(); g.name = name;
    for (const { m, g: geo } of list) {
      const e = src && src.get(m), o = new THREE.Mesh(geo, e ? e.m1 : m);
      o.castShadow = e ? e.o.castShadow : true; o.receiveShadow = true;
      if (e) { o.onBeforeRender = e.o.onBeforeRender; if (e.o.worn) o.worn = e.o.worn; }
      g.add(o);
    }
    return g;
  }
  function rig(Q, src) {
    const R = { root: new THREE.Group(), swing: new THREE.Group(), trolley: group(Q.trolley, src, 'trolley'), ropes: group(Q.ropes, src, 'ropes'), hook: group(Q.hook, src, 'hook') };
    R.root.name = 'air-machinery';
    R.swing.add(R.ropes, R.hook);
    R.trolley.add(R.swing);
    R.root.add(R.trolley);
    if (Q.loads) { R.loads = Q.loads.map((l) => group(l, src, 'load')); for (const l of R.loads) R.root.add(l); }
    return R;
  }

  /** The parked rig in one piece, for a site to raise. */
  function baked(Q, body) {
    const R = rig(Q, null), m = new THREE.Object3D();
    m.userData = Q.kind === 'crane' ? Object.assign({}, Q.L.crane) : { y: Q.L.body.parent.children[Q.i].userData.y, rate: 0 };
    const M = Q.kind === 'crane' ? craneOf(Q, 0, false) : gantryOf(m);
    M.m = m;
    K().pose({ list: [M] }, R);
    R.root.updateMatrixWorld(true);
    const gear = [];
    body.children.forEach((o, j) => {
      const pieces = Q.frame.filter((f) => f.m === o.material).map((f) => f.g);
      R.root.traverse((q) => { if (q.isMesh && q.material === o.material) pieces.push(q.geometry.clone().applyMatrix4(q.matrixWorld)); });
      const g = new THREE.BufferGeometry();
      for (const name in o.geometry.attributes) {
        const w = o.geometry.attributes[name].itemSize;
        let n = 0;
        for (const p of pieces) n += p.attributes.position.count;
        const a = new Float32Array(n * w);
        let at = 0;
        for (const p of pieces) { const s = p.attributes[name]; if (s) a.set(s.array, at * w); at += p.attributes.position.count; }
        g.setAttribute(name, new THREE.BufferAttribute(a, w));
      }
      g.computeBoundingSphere(); g.computeBoundingBox();
      for (const p of pieces) if (!Q.frame.some((f) => f.g === p)) p.dispose();
      gear.push({ path: [Q.i, 0, j], g });
    });
    return Object.assign({}, Q.V, { gear, parked: true });
  }

  const kitOf = (b, V) => {
    if (!V || !(V.craneKit || V.gantryKit)) return null;
    let J = kits.get(V);
    if (!J) { J = { V, job: build(b, V), out: null }; kits.set(V, J); halves.add(J); }
    return J;
  };
  function carry(J, ms) {
    if (J.out) return J.out;
    const t0 = performance.now();
    do {
      let s;
      try { s = J.job.next(); } catch (e) { kits.delete(J.V); halves.delete(J); throw e; }
      if (s.done) { J.out = s.value; J.job = null; halves.delete(J); stats.kits++; break; }
    } while (performance.now() - t0 < ms);
    stats.slices++; stats.worst = Math.max(stats.worst, performance.now() - t0);
    return J.out;
  }

  const layoutOf = (b, v) => (v.airRoof ? v.airRoof.V : D.AirRoofs.ahead(THREE, b, v.obj));
  function prepare(b, v, ms) {
    const t0 = performance.now();
    if (!v.airRoof && !D.AirRoofs.prepare(THREE, b, v.obj, ms)) return false;
    const V = layoutOf(b, v), J = kitOf(b, V);
    if (!J || J.out) return true;
    const out = own(() => carry(J, Math.max(0, ms - (performance.now() - t0))));
    if (out) stats.ahead++;
    return !!out;
  }

  function chores(three, game, buildings, cam, out, then) {
    if (!usable() || !game || !buildings) return;
    THREE = three;
    for (const b of game.buildings || []) {
      if (!rigged(b.type) || b.hp <= 0) continue;
      const v = buildings.get(b.id);
      if (!v || !v.obj || v.site || done.has(v)) continue;
      const fn = safe((ms) => {
        if (!usable()) return true;
        if (!prepare(b, v, ms)) return false;
        done.add(v);
        return true;
      }, true);
      const list = safe(() => {
        const V = layoutOf(b, v), J = V && kits.get(V);
        if (!J || !J.out) return [];
        const Q = J.out, seen = new Set(), l = [];
        for (const p of Q.frame.concat(Q.trolley, Q.ropes, Q.hook)) {
          if (seen.has(p.m)) continue;
          seen.add(p.m);
          l.push([p.g, D.AirRoofs.skin(THREE, p.m), { castShadow: true, receiveShadow: true }]);
        }
        return l;
      }, []);
      if (!cam) out.push(then ? then(list, fn) : fn);
      else out.push({ rank: 10 + Math.hypot(v.obj.position.x - cam.x, v.obj.position.z - cam.z) * 0.2, fn: then ? then(list, fn) : fn });
    }
  }
  function dropAhead() { for (const J of halves) kits.delete(J.V); halves.clear(); done = new WeakSet(); }

  // ---------- what each building is doing ----------

  function survey(dt) {
    const g = C.game;
    C.look -= dt;
    if (C.look > 0) return;
    C.look = 0.25;
    C.unloading.clear(); C.pouring.clear();
    for (const u of g.units || []) {
      const h = u.harvest;
      if (!h || h.state !== 'unload' || !(u.hp > 0)) continue;
      if (D.AirBase && D.AirBase.phase && !D.AirBase.phase(g, u)) continue;
      C.unloading.add(h.refineryId); C.pouring.add(u.owner);
    }
    C.building.clear();
    for (const b of g.buildings || []) {
      if (!(b.hp > 0) && b.buildProgress >= 1) continue;
      if (b.buildProgress < 1 || (!C.fresh && !C.known.has(b.id))) C.building.add(b.owner);
      C.known.add(b.id);
    }
    for (const o in g.credits || {}) {
      const c = g.credits[o], was = C.credits[o];
      if (was != null && c > was + 0.5) C.pouring.add(o);
      C.credits[o] = c;
    }
    C.fresh = false;
  }

  function working(b, v) {
    const g = C.game;
    switch (b.type) {
      case 'constructionYard': return C.building.has(b.owner) || !!(b.buildQueue && b.buildQueue.length);
      case 'lightFactory': case 'heavyFactory': {
        if (b.buildQueue && b.buildQueue.length) return true;
        const gate = D.AirRollout && D.AirRollout.gate && D.AirRollout.gate(b.id);
        return !!gate && (gate.open > 0 || !!(gate.list && gate.list.length));
      }
      case 'refinery': {
        if (C.unloading.has(b.id)) return true;
        const r = D.AirUnload && D.AirUnload.rig && D.AirUnload.rig(b.id);
        return !!r && !!(r.job || r.front > 0);
      }
      case 'silo': return C.pouring.has(b.owner);
      case 'radar': {
        const x = b.tileX + b.tileW / 2, y = b.tileY + b.tileH / 2, list = g.units || [];
        for (let i = 0; i < list.length; i++) {
          const u = list[i];
          if (u.owner === b.owner || !(u.hp > 0) || Math.abs(u.x - x) > T.watch || Math.abs(u.y - y) > T.watch) continue;
          if (u.type === 'sandworm' || u.type === 'worm') continue;
          if (D.Renderer && D.Renderer.shouldDrawUnit && !D.Renderer.shouldDrawUnit(g, u)) continue;
          return true;
        }
        return false;
      }
      case 'windtrap': return demand(b) > 0.75;
    }
    return false;
  }
  function demand(b) {
    const p = C.game.power && C.game.power[b.owner];
    return p && p.prod > 0 && p.need != null ? clamp(p.need / p.prod, 0, 1) : 1;
  }
  function spinWant(S, M) {
    const b = S.b;
    if (b.type === 'windtrap') return M.rate * (T.trap + (1 - T.trap) * demand(b));
    if (!S.on) return 0;
    if (b.type === 'radar') return S.work ? T.alert : T.radar;
    return M.rate * (S.work ? T.workFan : T.idleFan);
  }
  const holdOf = (type) => (type === 'constructionYard' ? T.yardHold : type === 'refinery' ? T.refineryHold : type === 'silo' ? T.siloHold : T.factoryHold);
  const powered = (b) => K().powered(C.game, b) && b.powered !== false;

  // ---------- the yard crane ----------

  function withCarry(Q, fn) {
    const c = D.FPMachinery.CRANE, was = c.carry;
    c.carry = Q.carry;
    try { return fn(); } finally { c.carry = was; }
  }
  function craneOf(Q, id, busy) {
    const k = K(), { CRANE } = D.FPMachinery;
    return withCarry(Q, () => {
      const M = k.crane(busy ? { id } : { id: 0 }, Q.L.crane);
      M.Q = Q; M.idle = 0; M.tidies = 0; M.parked = false; M.lost = [false, false, false]; M.rest = 0; M.served = !!busy;
      if (!busy) {
        M.steps = []; M.cur = null; M.wait = 0; M.held = -1; M.loads = [0, 1]; M.here = 0; M.next = 0;
        M.sw = k.swing();
        const s = M.spots[0];
        M.a = s.a; M.r = s.r; M.h = Q.carry + CRANE.sling; M.parked = true;
      }
      return M;
    });
  }

  function holes(v, hurt) {
    const A = v.airWreck;
    if (!A || !A.holes || !A.holes.length || !D.AirWreck || !D.AirWreck.sizeOf) return [];
    return A.holes.filter((h) => h.style < 2 && D.AirWreck.sizeOf(h, hurt) > h.r * 0.4);
  }

  function planLift(M) {
    const k = K(), { CRANE } = D.FPMachinery, to = [0, 1, 2].find((s) => !M.loads.includes(s));
    if (M.lost[to]) return false;
    const i = M.lost[M.loads[1 - M.next]] && !M.lost[M.loads[M.next]] ? 1 - M.next : M.next, from = M.loads[i];
    if (M.blocked && (from === 0 || to === 0)) return false;
    if (M.h < M.Q.carry + CRANE.sling - 0.01) M.steps.push({ h: M.Q.carry + CRANE.sling });
    M.lead = M.steps.length;
    M.start = M.here; M.from = from;
    k.travel(M, M.here, from);
        const low = M.spots[from].floor + CRANE.sling;
    M.steps.push({ h: low + 0.5 }, { h: low, slow: 0.3 }, { wait: 0.6 }, { take: i }, { wait: 0.4 }, { h: M.Q.carry + CRANE.sling }, { wait: 0.4 });
    k.travel(M, from, to);
    k.deliver(M, to);
    M.next = 1 - i;
    return true;
  }

  function workCrane(S, M, dt, drive) {
    const k = K(), { CRANE } = D.FPMachinery, b = S.b;
    const hs = holes(S.v, S.hurt);
    for (let i = 1; i < 3; i++) M.lost[i] = hs.some((h) => Math.hypot(h.x - M.spots[i].x, h.z - M.spots[i].z) < h.r + 1.2);
    M.blocked = false;
    const o = S.v.obj.position, s0 = M.spots[0];
    if (C.units) for (const w of C.units.values()) {
      if (!w.obj) continue;
      const p = w.obj.position, sc = w.obj.scale ? w.obj.scale.x : 1, r = ((w.info && w.info.len) || 6) * sc * 0.5 + 1.5;
      if (Math.hypot(p.x - o.x - s0.x, p.z - o.z - s0.z) < r) { M.blocked = true; break; }
    }
    M.busy = S.work;
    if (!S.work) M.served = false;
    const rescue = M.loads.some((s) => s > 0 && M.lost[s]);
    withCarry(M.Q, () => {
      if (M.parked) {
        M.idle += dt * drive;
        const tidy = M.idle > T.tidy + hash(b.id + M.tidies) * 8;
        if (M.rest > 0) M.rest -= dt * drive;
        else if ((S.work || tidy || rescue) && drive > 0.5 && planLift(M)) {
          M.parked = false; M.idle = 0; M.tidying = !S.work; M.wait = 0; M.total = M.steps.length;
          if (M.tidying) M.tidies++;
          M.owed = S.work && !M.served;
        }
      } else {
        if (S.work) M.tidying = false;
        // Called off on the way to a load: stop where this move ends.
        if (!S.work && !M.tidying && !M.owed && !rescue && M.held < 0 && !M.cur && M.steps.some((s) => s.take != null)) {
          const ran = M.total - M.steps.length;
          M.here = ran > M.lead ? M.from : M.start;
          M.steps = []; M.wait = 0; M.next = 1 - M.next;
          if (M.h < M.Q.carry + CRANE.sling - 0.01) M.steps.push({ h: M.Q.carry + CRANE.sling });
        }
        if (!M.cur && !M.steps.length) {
          M.parked = true; M.tidying = false; M.idle = 0; M.wait = 0;
        } else {
                    // A vehicle under the yard spot: hold the load above it.
          const s = M.steps[0], down = M.blocked && M.r === s0.r && Math.abs(M.a - s0.a) < 1e-3 && !M.cur && s && s.h != null && s.h < M.h;
          if (!down) {
            const was = M.lifts;
            k.work(M, dt * drive * T.pace);
            if (M.lifts > was) { stats.lifts++; M.served = true; }
            if (!M.cur && M.steps.length === 0 && M.wait > 0) { M.wait = 0; M.rest = S.work ? 0.8 : 0; }
          }
        }
      }
    });
    let hold = 0;
    for (const p of M.spots) if (Math.abs(M.a - p.a) < 1e-3 && Math.abs(M.r - p.r) < 1e-3) hold = Math.max(hold, 1 - smooth(0.6, 1.6, M.h - CRANE.sling - p.floor));
    k.sway(M.sw, -M.r * Math.cos(M.a), M.r * Math.sin(M.a), M.at.y + CRANE.hang - M.h + 1, dt, hold, 0.3);
    if (hold > 0) { const e = Math.exp(-dt * 6 * hold * hold); M.sw.x *= e; M.sw.z *= e; }
    breeze(S, M, dt, hold);
  }

  /** A hanging hook stirs in the wind. */
  function breeze(S, M, dt, hold) {
    const g = 0.4 * (1 - hold) * dt;
    M.sw.vx += Math.sin(S.clock * 0.7 + S.b.id) * g; M.sw.vz += Math.sin(S.clock * 0.53 + S.b.id * 2) * g * 0.7;
  }

  // ---------- the repair gantry ----------

  function gantryOf(m) {
    const M = K().gantry(m), G = D.FPMachinery.GANTRY;
    M.z.x = M.z.to = G.park.z; M.x.x = M.x.to = G.park.x; M.h.x = M.h.to = G.up;
    M.fresh = false; M.hulls = 0;
    return M;
  }

  function workGantry(S, M, dt, drive) {
    const k = K(), G = D.FPMachinery.GANTRY, b = S.b, v = S.v;
    if ((M.look -= dt) <= 0) {
      M.look = 0.25;
      const job = k.survey(M, C.game, b, v, C.units);
      if (job && S.on) { M.job = job; M.held = 1.5; } else if (S.on && (M.held -= 0.25) <= 0) M.job = null;
      // Hulls are drawn larger in flight and may stand off their simulated place.
      let clear = M.clear;
      const o = v.obj.position;
      if (C.units) for (const w of C.units.values()) {
        if (!w.obj || w.obj.visible === false) continue;
        const x = w.obj.position.x - o.x, z = w.obj.position.z - o.z;
        if (Math.abs(x) > 20 || Math.abs(z) > 20) continue;
        const info = w.info || {}, sc = Math.max(1.1, w.obj.scale.x), hl = (info.len || 6) * sc / 2 + 0.8, hw = (info.half || 2.2) * sc + 0.8;
        const f = w.hull != null ? w.hull : 0, c = Math.abs(Math.cos(f)), s = Math.abs(Math.sin(f));
        if (x + c * hl + s * hw + 1.6 > G.x0 && x - c * hl - s * hw - 1.6 < G.x1 && Math.abs(z) - s * hl - c * hw < G.z) {
          const h = Math.max(info.height || 3, info.staff ? info.staff[1] + 0.6 : 0, info.eye ? info.eye[1] : 0);
          clear = Math.max(clear, w.obj.position.y - o.y + h * sc + 0.5);
        }
      }
      M.hulls = clear;
    }
    S.work = !!M.job;
    // Whatever stands on the deck below the spreader.
    let deck = 0;
    for (let u = -1.7; u <= 1.71; u += 0.4) for (let w = -0.5; w <= 0.51; w += 0.5) deck = Math.max(deck, top(M.Q.F, M.x.x + u, M.z.x + w));
    M.clear = Math.max(M.hulls, deck + 0.3);
    const low = Math.min(G.up, Math.max(G.floor, M.clear) + G.under - M.y);
    if (M.phase === 'go' && M.h.x < low - 0.05) { M.phase = 'lift'; M.x.to = M.x.x + M.x.v * 0.5; M.z.to = M.z.x + M.z.v * 0.5; }
    k.tend(M, dt * drive, 1);
    if (drive < 0.5 && M.h.x < low - 0.05 && M.hulls > 0) { M.h.to = low; k.follow(M.h, dt * (0.5 - drive) * 2, 1); }
    k.sway(M.sw, M.x.x, M.z.x, G.hang - M.h.x, dt, 0, 0.18);
    breeze(S, M, dt, 0);
  }

  // ---------- per building ----------

  const restOf = (b, m) => {
    const u = m.userData;
    if (u.kind === 'spin') return [(u.ph + b.id * 0.7) % TAU, m.position.z];
    if (u.kind === 'sway') { const s = D.FPMachinery.CRANE.spots[0]; return [Math.atan2(s[1] - u.z, u.x - s[0]), m.position.z]; }
    return [m.rotation.y, D.FPMachinery.GANTRY.park.z];
  };

  function open(b, v) {
    const movers = v.parts.movers, k = K(), h = handed.get(b.id), roof = v.airRoof;
    let Q = null;
    if (rigged(b.type)) {
      if (!roof || !roof.on || roof.held || roof.fit) return null;
      const J = kitOf(b, roof.V);
      if (!J) return null;
      if (!J.out) {
        if (own(() => carry(J, h || C.age < 1 ? Infinity : 3))) stats.spot++;
        else return null;
      }
      Q = J.out;
    }
    const on = powered(b);
    const S = { b, v, roof, Q, home: v.obj.parent, away: false, on, drive: on ? 1 : 0, clock: (b.id * 3.1) % 50, list: [], old: movers.map((m) => [m.rotation.y, m.position.z]), mine: movers.map((m) => [m.rotation.y, m.position.z]),
      work: false, hold: 0, hp: b.hp, hurt: 0, jolt: 0, flinch: 0, look: 0, R: null, swaps: [], loose: [], fresh: true };
    S.work = working(b, v);
    if (S.work) S.hold = holdOf(b.type);
    S.hurt = b.hpMax > 0 ? clamp(1 - b.hp / b.hpMax, 0, 1) : 0;
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i], u = m.userData;
      let M;
      if (Q && u.kind === 'sway') M = craneOf(Q, b.id, S.work && on && !h);
      else if (Q && u.kind === 'slide') { M = gantryOf(m); M.Q = Q; }
      else if (u.kind === 'spin') {
        const sp = k.SPIN[b.type] || k.SPIN.fan, rate = b.type === 'radar' ? T.alert : (sp.rate || u.rate * 0.9) * (b.type === 'windtrap' ? 0.9 + 0.15 * hash(b.id * 3 + i) : 1);
        M = { kind: 'spin', K: sp, rate, a: h ? h[i][0] : (S.clock * rate + u.ph) % TAU, w: 0 };
        if (!h) M.w = spinWant(S, M) * k.labour(S.hurt, S.clock, u.ph + b.id);
      } else return null;
      M.m = m;
      S.list.push(M);
    }
    if (h) { S.drive = 0; handed.delete(b.id); stats.handed++; }
    live.set(b.id, S);
    if (Q) own(() => attach(S));
    S.hook = safe(() => lend(S, v.obj.parent !== S.home), undefined);
    v.obj.addEventListener('added', S.hook);
    return S;
  }

  function attach(S) {
    const m = S.list[0].m, body = m.children[0], src = new Map(), roof = S.roof;
    const frames = new Map(S.Q.frame.map((f) => [f.m, f.g]));
    for (const o of body.children) {
      let e = roof.list.find((q) => q.o === o);
      if (!e) {
        e = { o, g0: o.geometry, g1: o.geometry, m0: o.material, m1: D.AirRoofs.skin(THREE, o.material), extra: true };
        roof.list.push(e);
        o.material = e.m1;
      }
      src.set(e.m0, e);
      const g = frames.get(e.m0) || (S.Q.empty || (S.Q.empty = D.AirRoofs.kit.blank(e.g0)));
      const sw = { e, g1: e.g2 || e.g1, g, extra: !!e.extra };
      S.swaps.push(sw);
      e.g2 = g;
      e.g1 = (roof.far && g.userData.far) || g;
      o.geometry = e.g1;
    }
    S.R = rig(S.Q, src);
    S.src = body.children[0];
    m.add(S.R.root);
  }

  function lend(S, away) {
    if (away === S.away) return;
    S.away = away;
    const ms = S.v.parts.movers;
    for (let i = 0; i < ms.length; i++) {
      const p = away ? S.old[i] : S.mine[i];
      ms[i].rotation.y = p[0]; ms[i].position.z = p[1];
    }
    if (S.R) S.R.root.visible = !away && S.roof.on;
  }

  function detach(S) {
    const v = S.v, ms = v.parts.movers;
    if (S.hook) v.obj.removeEventListener('added', S.hook);
    if (!S.fell) for (let i = 0; i < ms.length; i++) { ms[i].rotation.y = S.old[i][0]; ms[i].position.z = S.old[i][1]; }
    if (S.R) S.R.root.removeFromParent();
    for (const l of S.loose) l.removeFromParent();
    const roof = S.roof;
    for (const sw of S.swaps) {
      const e = sw.e;
      if (e.g2 === sw.g || e.g1 === sw.g) {
        const had = e.o.geometry === e.g1;
        e.g1 = (roof.far && sw.g1.userData.far) || sw.g1;
        e.g2 = sw.g1;
        if (had || roof.on || S.fell) e.o.geometry = e.g1;
      }
      if (sw.extra) {
        e.o.geometry = e.g0;
        if (e.o.material === e.m1) e.o.material = e.m0;
        const i = roof.list.indexOf(e);
        if (i >= 0) roof.list.splice(i, 1);
      }
    }
    S.swaps = []; S.loose = []; S.R = null;
    live.delete(S.b.id);
  }

  function pose(S) {
    K().pose(S, S.R);
    for (let i = 0; i < S.list.length; i++) {
      const m = S.list[i].m;
      if (!Number.isFinite(m.rotation.y + m.position.z)) throw new Error('bad pose');
      S.mine[i][0] = m.rotation.y; S.mine[i][1] = m.position.z;
    }
    if (S.R) {
      S.R.root.visible = S.roof.on && !S.roof.held;
      const sh = S.src.castShadow;
      if (S.shadow !== sh) { S.shadow = sh; S.R.root.traverse((o) => { if (o.isMesh) o.castShadow = sh; }); }
    }
  }

  function sync(b, v, dt) {
    if (!C) return;
    if (api.off) { if (live.size || handed.size) clear(); return; }
    if (!usable() || !v.parts || !v.parts.movers || !v.parts.movers.length) return;
    let S = live.get(b.id);
    if (S && !S.away && (S.v !== v || (S.Q && (S.roof !== v.airRoof || !S.roof.on || S.roof.held)))) { detach(S); S = null; }
    if (b.buildProgress < 1 || v.airSite || v.site) return;
    const ms = v.parts.movers, oldOn = K().powered(C.game, b);
    if (!S) {
      const h = handed.get(b.id);
      if (h && rigged(b.type) && (v.airRoof === undefined || (v.airRoof && v.airRoof.fit))) { for (let i = 0; i < ms.length; i++) { ms[i].rotation.y = h[i][0]; ms[i].position.z = h[i][1]; } return; }
      S = open(b, v);
      if (!S) return;
    } else if (!S.away) {
      // The old motion was laid on before this, for whoever borrows the model.
      for (let i = 0; i < ms.length; i++) {
        if (oldOn || ms[i].rotation.y !== S.mine[i][0] || ms[i].position.z !== S.mine[i][1]) { S.old[i][0] = ms[i].rotation.y; S.old[i][1] = ms[i].position.z; }
      }
    }
    if (S.away) return;
    const k = K();
    dt = clamp(dt || 0, 0, 0.1);
    S.b = b; S.on = powered(b); S.clock += dt;
    S.hurt = b.hpMax > 0 ? clamp(1 - b.hp / b.hpMax, 0, 1) : 0;
    if (b.hp < S.hp - 0.5) {
      const hit = clamp((S.hp - b.hp) / (b.hpMax || 1) * 8, 0.3, 1);
      S.jolt = Math.max(S.jolt, hit);
      for (const M of S.list) if (M.sw) { M.sw.vx += 0.4 * hit * Math.cos(S.clock * 3); M.sw.vz += 0.4 * hit * Math.sin(S.clock * 3); }
    }
    S.hp = b.hp;
    S.jolt = toward(S.jolt, 0, dt * 0.8);
    S.flinch = toward(S.flinch, S.jolt, dt * 2);
    if ((S.look -= dt) <= 0) {
      S.look = 0.25;
      if (b.type !== 'repairYard') { if (working(b, v)) { S.hold = holdOf(b.type); S.work = true; } else if ((S.hold -= 0.25) <= 0) S.work = false; }
    }
    S.drive = toward(S.drive, S.on ? 1 : 0, dt / (S.on ? 1.5 : 1.0));
    const drive = S.drive * S.drive * (3 - 2 * S.drive);
    for (const M of S.list) {
      const lab = k.labour(S.hurt, S.clock, M.m.userData.ph + b.id) * (1 - 0.6 * S.flinch);
      if (M.kind === 'spin') {
        let want = spinWant(S, M) * lab;
        if (want > 0 && S.hurt > 0.4 && b.type !== 'radar' && b.type !== 'windtrap') {
          const u = M.m.userData;
          if (holes(v, S.hurt).some((h) => Math.hypot(h.x - u.x, h.z - u.z) < h.r + 0.5)) want = 0;
        }
        M.w = k.spinTo(M, want, dt);
        M.a = (M.a + M.w * dt) % TAU;
      } else if (M.kind === 'crane') workCrane(S, M, dt, drive * lab);
      else workGantry(S, M, dt, drive * lab);
    }
    pose(S);
  }

  function update(dt) {
    if (!C) return;
    if (api.off) { if (live.size || handed.size) clear(); return; }
    if (!usable()) return;
    C.age += dt;
    survey(dt);
    if ((C.sweep -= dt) <= 0) {
      C.sweep = 1;
      if (C.buildings) for (const [id, S] of live) if (C.buildings.get(id) !== S.v) detach(S);
      for (const id of handed.keys()) if (C.buildings && !C.buildings.has(id)) handed.delete(id);
    }
  }

  // ---------- sites ----------

  function site(b, obj, V) {
    if (!C || !usable() || !rigged(b.type)) return V;
    const J = kitOf(b, V);
    if (!J) return V;
    if (!J.out) { own(() => carry(J, Infinity)); stats.spot++; }
    return J.out.site;
  }
  /** Machinery stands still while it is being put up. */
  function wait(A) {
    if (!C || !usable()) return false;
    if (rigged(A.b.type) && !(A.S && A.S.parked)) return false;
    for (const M of A.movers) { const p = restOf(A.b, M.c); M.c.rotation.y = p[0]; M.c.position.z = p[1]; }
    return true;
  }
  function hand(A) {
    if (!C || !usable() || !A.movers.length || A.b.buildProgress < 1 || (rigged(A.b.type) && !(A.S && A.S.parked))) return;
    handed.set(A.b.id, A.movers.map((M) => restOf(A.b, M.c)));
  }

  // ---------- destruction ----------

  function fall(v) {
    if (!C) return;
    const S = live.get(v.id);
    if (!S || S.v !== v) return;
    lend(S, false);
    v.obj.removeEventListener('added', S.hook);
    live.delete(S.b.id);
    S.fell = true;
    fallen.push(S);
    const M = S.list[0];
    if (M.kind === 'crane' && S.R) own(() => {
      // Loads set down stay where they are and come down with the building.
      for (let i = 0; i < 2; i++) {
        if (M.loads[i] < 0) continue;
        const p = M.spots[M.loads[i]], l = new THREE.Group(), g = S.R.loads[i];
        l.name = 'mover'; l.gear = M.m.gear;
        l.position.set(p.x, p.floor, p.z); l.rotation.y = p.a;
        g.position.set(0, 0, 0); g.rotation.y = 0;
        l.add(g); v.obj.add(l); S.loose.push(l);
      }
    });
  }
  function fell(v, down) {
    if (!C) return;
    handed.delete(v.id);
    const i = fallen.findIndex((S) => S.v === v);
    if (i < 0) return;
    if (down) { stats.fallen++; return; }
    const S = fallen.splice(i, 1)[0];
    S.fell = false;
    detach(S);
  }

  function clear() {
    for (const S of [...live.values()]) detach(S);
    for (const S of fallen) detach(S);
    live = new Map(); fallen = []; handed.clear();
  }

  const api = {
    off: false, broken: false, T,
    reserve: safe(reserve, undefined), chores: safe(chores, undefined), dropAhead,
    sync: safe(sync, undefined), update: safe(update, undefined), site: safe(site, null), wait: safe(wait, false), hand: safe(hand, undefined),
    fall: safe(fall, undefined), fell: safe(fell, undefined),
    /** ctx: { game, state, units, buildings }. */
    enter: safe((three, ctx) => {
      clear();
      THREE = three;
      api.broken = false;
      C = Object.assign({ age: 0, look: 0, sweep: 1, fresh: true, known: new Set(), unloading: new Set(), pouring: new Set(), building: new Set(), credits: {} }, ctx);
      if (usable()) survey(0);
    }, undefined),
    leave: safe(() => { clear(); dropAhead(); C = null; }, undefined),
    toggle(on) { api.off = !on; if (!on) safe(clear)(); },
    of: (id) => live.get(id) || null,
    stats: () => Object.assign({ live: live.size, waiting: handed.size, ruins: fallen.length, halves: halves.size }, stats),
  };
  const site0 = api.site;
  api.site = (b, obj, V) => site0(b, obj, V) || V;
  D.AirMachinery = api;
})(typeof window !== 'undefined' ? window : globalThis);
