/* global Dune2 */
/**
 * Keeps one-off work out of the frames of the tank view.
 *
 * The maps of craters, blast marks, burnt ground and ruts are baked by the very same code on
 * another thread while the page loads, and handed to the module that asks for them. That
 * module still makes its textures, so three.js draws as many ids as before. js/fp/kitbag.js
 * and js/fp/headgear.js build in slices, js/fp/handover.js lends no twin of a twin, and the
 * passes an entry draws at once are linked along with the rest of the scene.
 *
 * Without a worker, or if one fails, each module bakes as before.
 * `D.FPTankEase.off = true` or ?tankease=0 restores the earlier behaviour.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const PATIENCE = 8000; // ms before a worker is given up
  const BAKES = [
    { name: 'craters', mod: 'FPCraters', n: 4 },
    { name: 'burnground', mod: 'FPBurnGround', n: 3 },
    { name: 'ruts', mod: 'FPRuts', n: 4 },
    { name: 'blastmark', mod: 'FPBlastMark', n: 2 },
  ];
  const stats = { bakes: {}, delivered: 0, late: 0, errors: [], links: 0, slices: 0 };
  const now = () => (global.performance && global.performance.now ? global.performance.now() : Date.now());
  const note = (e) => { if (stats.errors.length < 5) stats.errors.push(String((e && e.message) || e)); };

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('tankease') === '0'; } catch (e) { off = false; }
  const on = () => !api.off && !api.failed;

  const GEN = Object.getPrototypeOf(function* () {}).prototype;
  const isGen = (f) => typeof f === 'function' && Object.getPrototypeOf(f) === Object.getPrototypeOf(function* () {});
  const exempt = new WeakSet(), served = new WeakSet(), made = new WeakSet(), ups = [];
  const MAPS = ['rA', 'rB', 'rM', 'rK', 'relief', 'info', 'hor0', 'hor1', 'bmA', 'bmB', 'bgRelief', 'bgInfo', 'bgCrumb'];
  const jobs = {};
  let workers = [], started = false, timer = null;

  function workerMain() {
    self.onmessage = (e) => {
      for (const j of e.data) {
        try {
          Math.random = () => { throw new Error('bake draws Math.random'); };
          self.importScripts(j.url);
          const m = self.Dune2 && self.Dune2[j.mod];
          if (!m || typeof m.bake !== 'function') throw new Error('no bake');
          if (j.src && m.bake.toString() !== j.src) throw new Error('another bake');
          const it = m.bake();
          let r = it.next();
          while (!r.done) r = it.next();
          const out = r.value;
          self.postMessage({ name: j.name, out }, Array.from(new Set(out.map((a) => a.buffer))));
        } catch (err) { self.postMessage({ name: j.name, error: String((err && err.message) || err) }); }
      }
    };
  }

  const valid = (J, out) => Array.isArray(out) && out.length === J.n && out.every((a) => a instanceof Uint8Array && a.length > 0 && a.length % 4 === 0);

  function fail(J, e) {
    if (J.state !== 'baking') return;
    J.state = 'failed';
    stats.bakes[J.name] = 'failed';
    note(e);
  }
  function stopWorkers() {
    for (const w of workers) { try { w.terminate(); } catch (e) { /* gone already */ } }
    workers = [];
    if (timer) { clearTimeout(timer); timer = null; }
  }
  function settle() { if (!busy()) stopWorkers(); }
  function busy() { return BAKES.some((b) => jobs[b.name] && jobs[b.name].state === 'baking'); }

  function receive(r) {
    const J = r && jobs[r.name];
    if (!J || J.state !== 'baking') return;
    if (r.error || !valid(J, r.out)) fail(J, r.error || 'bad bake');
    else { J.data = r.out; J.state = 'ready'; stats.bakes[J.name] = 'ready'; }
    settle();
  }

  function hook(J) {
    const m = D[J.mod];
    if (!m || typeof m.bake !== 'function') return false;
    const bake = m.bake, proto = Object.getPrototypeOf(bake());
    if (!proto || proto === GEN || Object.getPrototypeOf(proto) !== GEN || proto.next !== GEN.next) return false;
    const next = proto.next;
    proto.next = function (v) {
      if (exempt.has(this)) return next.call(this, v);
      if (served.has(this)) return { done: true, value: undefined };
      if (J.state === 'ready' && on()) {
        served.add(this);
        stats.delivered++;
        const out = J.given ? J.data.map((a) => a.slice()) : J.data;
        J.given = true;
        for (const a of out) made.add(a);
        return { done: true, value: out };
      }
      const r = next.call(this, v);
      if (r.done) {
        served.add(this);
        if (J.state === 'baking') { J.state = 'local'; stats.bakes[J.name] = 'local'; stats.late++; settle(); }
        else if (J.state === 'ready') J.state = 'local';
      }
      return r;
    };
    J.src = isGen(bake) ? bake.toString() : '';
    m.bake = function () { const it = bake.apply(this, arguments); exempt.add(it); return it; };
    return true;
  }

  const waiting = (name) => on() && !!jobs[name] && jobs[name].state === 'baking';
  const ready = (name) => on() && !!jobs[name] && jobs[name].state === 'ready';

  /** While a bake is under way elsewhere, slicing it here would only repeat it. */
  function hookSlices() {
    const C = D.FPCraters;
    if (C && typeof C.create === 'function') {
      const create = C.create, list = [];
      C.create = function () {
        const o = create.apply(this, arguments);
        if (!o) return o;
        const S = { asked: false, ahead: false };
        list.push(S);
        const prepare = o.prepare, ahead = o.prepareAhead, slice = o.prepareSlice;
        const names = ['craters', 'blastmark'];
        if (typeof prepare === 'function') o.prepare = function () {
          S.asked = true;
          if (S.owed && !waiting('craters')) { S.owed = false; ahead.call(this, 0); } else S.owed = false;
          if (!waiting('craters')) return prepare.apply(this, arguments);
          const st = global.setTimeout;
          const later = (f, ms) => st(function () { if (waiting('craters')) later(f, 10); else f(); }, ms);
          global.setTimeout = later;
          try { return prepare.apply(this, arguments); } finally { global.setTimeout = st; }
        };
        if (typeof ahead === 'function') o.prepareAhead = function () {
          if (!S.asked && !S.ahead) { S.ahead = true; S.owed = true; }
          if (names.some(waiting)) return false;
          S.owed = false;
          return ahead.apply(this, arguments);
        };
        S.pay = () => { if (S.owed) { S.owed = false; ahead.call(o, 0); } };
        if (typeof slice === 'function') o.prepareSlice = function (ms) {
          if (S.asked || S.ahead) {
            if (names.some(waiting)) return false;
            if (S.owed) { S.owed = false; return ahead.call(this, ms); }
          }
          return slice.apply(this, arguments);
        };
        return o;
      };
      const all = C.prepareSlice;
      if (typeof all === 'function') C.prepareSlice = function (ms) {
        if (list.some((S) => S.asked || S.ahead) && (waiting('craters') || waiting('blastmark'))) return false;
        for (const S of list) S.pay();
        return all.call(this, ms);
      };
    }
    const R = D.FPRuts;
    if (R && typeof R.attach === 'function') {
      const attach = R.attach;
      let asked = false;
      const pays = [];
      R.attach = function () {
        const o = attach.apply(this, arguments);
        if (!o) return o;
        let mine = false;
        const prepare = o.prepare, ahead = o.prepareAhead, slice = o.prepareSlice;
        let owed = false;
        if (typeof prepare === 'function') o.prepare = function () { mine = asked = true; owed = false; return prepare.apply(this, arguments); };
        pays.push(() => { if (owed) { owed = false; ahead.call(o, 0); } });
        if (typeof ahead === 'function') o.prepareAhead = function (ms) {
          mine = asked = true;
          if (waiting('ruts')) { owed = true; return false; }
          owed = false;
          return ahead.call(this, ms);
        };
        if (typeof slice === 'function') o.prepareSlice = function (ms) {
          if (mine && waiting('ruts')) return false;
          if (owed) { owed = false; return ahead.call(this, ms); }
          return slice.apply(this, arguments);
        };
        return o;
      };
      const all = R.prepareSlice;
      if (typeof all === 'function') R.prepareSlice = function (ms) {
        if (asked && waiting('ruts')) return false;
        for (const p of pays) p();
        return all.call(this, ms);
      };
    }
  }

  function urlOf(name) {
    const list = global.document.getElementsByTagName('script');
    for (let i = 0; i < list.length; i++) {
      const s = list[i].src || '';
      if (s.split('?')[0].endsWith('/' + name + '.js')) return s;
    }
    return null;
  }

  function start() {
    if (started || !on()) return false;
    started = true;
    try {
      if (typeof global.Worker !== 'function' || typeof global.Blob !== 'function' || !global.URL || !global.URL.createObjectURL || !global.document || !global.document.getElementsByTagName) return false;
      const list = [];
      for (const b of BAKES) {
        const m = D[b.mod], url = urlOf(b.name);
        if (!m || !url || m.off) continue;
        const J = { name: b.name, mod: b.mod, n: b.n, state: 'baking', data: null, given: false, src: '' };
        if (!hook(J)) continue;
        jobs[b.name] = J;
        stats.bakes[b.name] = 'baking';
        list.push({ name: b.name, mod: b.mod, url, src: J.src });
      }
      if (!list.length) return false;
      hookSlices();
      const src = "'use strict'; self.window = self; self.Dune2 = {}; (" + workerMain.toString() + ')();';
      const blob = global.URL.createObjectURL(new global.Blob([src], { type: 'text/javascript' }));
      for (let k = 0; k < 2; k++) {
        const mine = list.filter((j, i) => i % 2 === k);
        if (!mine.length) continue;
        const w = new global.Worker(blob);
        workers.push(w);
        const lose = (e) => {
          if (e && e.preventDefault) e.preventDefault();
          for (const j of mine) fail(jobs[j.name], 'worker failed');
          settle();
        };
        w.onmessage = (e) => receive(e && e.data);
        w.onerror = lose;
        w.onmessageerror = lose;
        w.postMessage(mine);
      }
      global.URL.revokeObjectURL(blob);
      timer = setTimeout(() => { for (const j of list) fail(jobs[j.name], 'worker too slow'); settle(); }, PATIENCE);
      return true;
    } catch (e) {
      for (const k in jobs) fail(jobs[k], e);
      note(e);
      stopWorkers();
      return false;
    }
  }

  // ---------- links an entry would wait for ----------
  let quad = null, eye = null, seed = 271;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) { const r = Math.random; Math.random = rnd; try { return fn(); } finally { Math.random = r; } }

  /** Queue the links of the passes that follow the first walk of a tank entry. */
  function passes(THREE, renderer, pass) {
    if (!on()) return 0;
    let n = 0;
    const target = renderer.getRenderTarget();
    if (!target) return 0;
    try {
      const B = D.FPAftermath && D.FPAftermath.bakes && D.FPAftermath.bakes();
      if (B && B.ruts && B.ruts.mask && B.ruts.mask.probe && B.ruts.U && B.ruts.U.rA && B.ruts.U.rA.value) {
        const { flat, eye: e } = B.ruts.mask.probe();
        n += pass(flat, e, target).length;
      }
    } catch (e) { note(e); }
    try {
      const dbg = D.FP && D.FP.debug && D.FP.debug(), ao = dbg && dbg.ao;
      if (ao && ao.fsQuad && ao.fsQuad._mesh && ao.enabled !== false) {
        if (!quad) own(() => {
          eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
          quad = new THREE.Mesh(ao.fsQuad._mesh.geometry, ao.fsQuad._mesh.material);
          quad.frustumCulled = false;
        });
        for (const m of [ao.gtaoMaterial, ao.pdMaterial, ao.copyMaterial, ao.blendMaterial]) {
          if (!m || renderer.properties.get(m).currentProgram) continue;
          quad.material = m;
          n += pass(quad, eye, target).length;
        }
      }
    } catch (e) { note(e); }
    stats.links += n;
    return n;
  }

  /** A chore of js/fp/tankahead.js in slices. `whole` does it at once if they are not there. */
  function chore(m, three, arg, whole) {
    return (ms) => {
      if (!on() || typeof m.prepareSlice !== 'function') { whole(); return true; }
      try {
        stats.slices++;
        return m.prepareSlice(three, Math.max(0.5, ms), arg) !== false;
      } catch (e) {
        note(e);
        whole();
        return true;
      }
    };
  }

  const api = {
    off, failed: false, stats, on, start, busy, waiting, ready, passes, chore,
    /** Every ground bake that was asked for is done elsewhere. */
    bakesReady: () => on() && BAKES.some((b) => ready(b.name)) && !BAKES.some((b) => jobs[b.name] && jobs[b.name].state === 'failed'),
    /** Hand over one of those bakes, so that one set of maps goes up a frame. True once all are. */
    handOne(renderer, root) {
      const up = () => {
        try {
          while (ups.length) {
            const t = ups.shift();
            if (renderer.properties.get(t).__webglTexture) continue;
            renderer.initTexture(t);
            return true;
          }
        } catch (e) { note(e); ups.length = 0; }
        return false;
      };
      if (renderer && up()) return false;
      const n = stats.delivered;
      for (const m of [D.FPRuts, D.FPCraters, D.FPBurnGround]) {
        if (!m || !m.prepareSlice) continue;
        const done = m.prepareSlice(2);
        if (stats.delivered > n) {
          if (renderer && root && root.traverse) root.traverse((o) => {
            const U = o.material && o.material.uniforms;
            if (!U) return;
            for (const k of MAPS) {
              const t = U[k] && U[k].value;
              if (t && t.isDataTexture && made.has(t.image && t.image.data) && !ups.includes(t)) ups.push(t);
            }
          });
          if (renderer) up();
          return false;
        }
        if (!done) return false;
      }
      return true;
    },
    _: { jobs, receive, now, BAKES, hook, hookSlices, fail },
  };
  D.FPTankEase = api;
  start();
})(typeof window !== 'undefined' ? window : globalThis);
