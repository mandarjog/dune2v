/* global Dune2 */
/**
 * Gets the first drop into a tank ready while the command view is open, a few milliseconds
 * a frame. The shaders of the ground view are linked under its two shadow lights, its
 * textures are sent up, and its terrain, vehicles, painted numbers, fittings and ground
 * bakes are worked out. Each is the work that would otherwise be done at entry.
 *
 * Materials shared with the command view keep the programs they had there. If the player
 * enters sooner, whatever is left is finished on the spot by the usual path.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const START = 15; // frames the command view draws before any of this
  const BUDGET = 3; // ms a frame
  const SHARED = 2; // ms a frame while the flight is being prepared too
  const FLYING = 4; // most links under way at once
  const PATIENCE = 120; // frames to wait for links of others before starting ours
  const MODELS = 16; // most vehicle models built ahead
  const SITES = 6; // most building sites planned ahead
  const LOOK = 120; // frames between looks for new vehicles
  const stats = { slices: 0, ms: 0, worst: 0, links: 0, rehearsed: 0, maps: 0, mapMB: 0, models: 0, buildings: 0, sites: 0, terrain: false, bakes: 0, failed: 0, done: false, errors: [], slow: {} };
  let seed = 206;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }
  const now = () => performance.now();
  const lit = (m) => !!(m.isMeshLambertMaterial || m.isMeshToonMaterial || m.isMeshPhongMaterial || m.isMeshStandardMaterial || m.isShadowMaterial || (m.isShaderMaterial && m.lights));
  const isVehicle = (t) => !!(D.FPWW1 && D.FPWW1.has && D.FPWW1.has(t));
  const ready = (p) => !p.program || p.isReady();

  // ---------- leaving the command view as it was ----------
  function materialsOf(root, out = new Set()) {
    root.traverse((o) => {
      const m = o.material;
      if (Array.isArray(m)) for (const k of m) out.add(k);
      else if (m && m.isMaterial) out.add(m);
      if (o.customDepthMaterial) out.add(o.customDepthMaterial);
    });
    return out;
  }

  /** Note which program each material draws with now. */
  function hold(renderer, list) {
    const out = [];
    for (const m of list) {
      const p = renderer.properties.get(m);
      out.push({ m, p, was: Object.assign({}, p), version: m.version, side: m.side, keys: p.programs && p.programs.keys ? [...p.programs.keys()] : [] });
    }
    return out;
  }

  const unseen = new WeakMap(); // programs of a material -> those linked ahead and not drawn yet
  let inside = false;
  /**
   * three.js sets up a material's uniforms when it first asks for a program. Let it do so
   * at the first real draw, as it would have, and find the program linked.
   */
  function hide(programs, keys) {
    let set = unseen.get(programs);
    if (!set) {
      unseen.set(programs, (set = new Set()));
      programs.get = function (k) { return !inside && set.has(k) ? undefined : Map.prototype.get.call(this, k); };
      programs.set = function (k, p) {
        if (set.has(k)) {
          const old = Map.prototype.get.call(this, k);
          if (old === p && p.usedTimes > 1) p.usedTimes--;
          if (!inside) set.delete(k);
        }
        return Map.prototype.set.call(this, k, p);
      };
    }
    for (const k of programs.keys()) if (!keys.includes(k)) set.add(k);
  }

  /** Put that back, keeping the programs linked meanwhile. */
  function restore({ m, p, was, version, side, keys }) {
    const programs = p.programs;
    for (const k in p) if (!(k in was)) delete p[k];
    Object.assign(p, was);
    if (programs) {
      p.programs = programs;
      if (keys && programs.keys) hide(programs, keys);
    }
    m.version = version;
    m.side = side;
  }

  let entered = null;
  let J = null, eye = null, flatEye = null, quad = null;
  const linked = new Set(); // materials and kinds of mesh already warmed
  const built = new Set(); // models, fittings and sites done

  /** Run `fn` with the lights and target of the ground view, and undo it. */
  function under(fn, mats, force, shade, override, uniforms) {
    const { S, A } = J, r = S.renderer, scene = S.scene, sm = r.shadowMap;
    const held = hold(r, mats);
    const target = r.getRenderTarget(), auto = r.autoClear, shAuto = sm.autoUpdate, shNeed = sm.needsUpdate;
    const near = A.near.visible, nearNeed = A.near.shadow.needsUpdate, sunAuto = S.sun.shadow.autoUpdate, sunNeed = S.sun.shadow.needsUpdate;
    const over = scene.overrideMaterial, before = scene.onBeforeRender, after = scene.onAfterRender, moved = scene.matrixWorldAutoUpdate;
    const noop = () => {}, L = A.near, sh = L.shadow;
    const kept = shade ? { i: L.intensity, c: L.color.clone(), r: sh.radius, s: sh.intensity, p: L.position.clone(), t: L.target.position.clone(), m: sh.matrix.clone() } : null;
    inside = true;
    try {
      for (const h of held) if (!lit(h.m) && (force || h.p.uniforms === undefined)) h.p.__version = -1;
      for (const h of held) { const U = (uniforms && uniforms.get(h.m)) || J.seen.get(h.m); if (U && (uniforms || h.p.uniforms === undefined)) h.p.uniforms = U; }
      A.near.visible = true;
      r.autoClear = false;
      if (shade) {
        sm.autoUpdate = true;
        S.sun.shadow.autoUpdate = S.sun.shadow.needsUpdate = false;
        A.near.shadow.needsUpdate = true;
      } else sm.autoUpdate = sm.needsUpdate = false;
      scene.overrideMaterial = override || null;
      scene.onBeforeRender = scene.onAfterRender = noop;
      scene.matrixWorldAutoUpdate = false;
      r.setRenderTarget(S.composer.readBuffer);
      return fn();
    } finally {
      scene.overrideMaterial = over;
      scene.onBeforeRender = before;
      scene.onAfterRender = after;
      scene.matrixWorldAutoUpdate = moved;
      A.near.visible = near;
      if (kept) {
        L.intensity = kept.i; L.color.copy(kept.c); sh.radius = kept.r; sh.intensity = kept.s;
        L.position.copy(kept.p); L.target.position.copy(kept.t); sh.matrix.copy(kept.m);
        L.updateMatrixWorld(true); L.target.updateMatrixWorld(true);
      }
      A.near.shadow.needsUpdate = nearNeed;
      S.sun.shadow.autoUpdate = sunAuto;
      S.sun.shadow.needsUpdate = sunNeed;
      sm.autoUpdate = shAuto;
      sm.needsUpdate = shNeed;
      r.autoClear = auto;
      r.setRenderTarget(target);
      inside = false;
      for (const h of held) restore(h);
    }
  }

  function noted(made) {
    stats.links += made.length;
    for (const p of made) J.pending.push(p);
    return made;
  }

  function maps(root) {
    const { A, S } = J, r = S.renderer;
    for (const m of materialsOf(root)) {
      const U = J.seen.get(m) || r.properties.get(m).uniforms || m.uniforms || {};
      const all = [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.alphaMap];
      for (const k in U) if (U[k]) { const v = U[k].value; if (Array.isArray(v)) all.push(...v); else all.push(v); }
      for (const t of all) send(t);
    }
  }
  function send(t) {
    if (!t || !t.isTexture || t.isRenderTargetTexture || !t.version || !t.image || J.asked.has(t) || J.S.renderer.properties.get(t).__webglTexture) return;
    J.asked.add(t);
    const i = t.image, w = i.width || i.naturalWidth || 0, h = i.height || i.naturalHeight || 0;
    stats.maps++;
    stats.mapMB = Math.round((stats.mapMB + (w * h * 4 * (t.generateMipmaps ? 1.33 : 1)) / 1e6) * 10) / 10;
    J.A.link.fetch(t);
  }

  /** Link what `root` draws with in the ground view. */
  function warm(root, o = {}) {
    const { S, A } = J;
    root.traverse((c) => { if (c.isLight) c.visible = false; });
    root.updateMatrixWorld(true);
    const mats = materialsOf(root);
    const uniforms = new Map();
    const made = under(() => {
      const list = A.link.warm(S.scene, eye, [root]);
      for (const m of mats) { const U = S.renderer.properties.get(m).uniforms; if (U) { J.seen.set(m, U); uniforms.set(m, U); } }
      maps(root);
      return list;
    }, mats, o.force, o.shade);
    noted(made);
    if (made.length && !o.bare) J.trials.push({ root, made, force: o.force, waited: 0, uniforms });
    return made;
  }

  function occlude(root) {
    const { S, A } = J, n = S.ao && S.ao.normalMaterial;
    if (!n) return;
    root.updateMatrixWorld(true);
    noted(under(() => { const made = A.link.warm(S.scene, eye, [root]); const U = S.renderer.properties.get(n).uniforms; if (U) J.seen.set(n, U); return made; }, [n], true, false, n));
  }

  function pass(obj, cam) {
    noted(J.A.link.pass(obj, cam, J.S.composer.readBuffer));
  }

  function standIn(o) {
    const { A, S } = J;
    let s;
    if (o.isInstancedMesh) s = A.link.one(o);
    else if (o.isMesh) s = A.link.stand(o);
    else s = o.clone(false);
    if (o.customDepthMaterial) s.customDepthMaterial = o.customDepthMaterial;
    s.receiveShadow = o.receiveShadow;
    s.castShadow = false;
    s.name = o.name;
    if (s.isInstancedMesh) s.count = 1;
    s.userData = {};
    s.matrixAutoUpdate = true;
    s.position.set(0, 0, 0);
    s.scale.set(1, 1, 1);
    s.rotation.set(0, 0, 0);
    s.matrix.identity();
    s.layers.mask = eye.layers.mask;
    return s;
  }

  function keyOf(o) {
    const m = o.material, g = o.geometry, a = g.attributes;
    return m.id + ':' + (o.isInstancedMesh ? (o.instanceColor ? 2 : 1) : 0) + ':' + (o.isSkinnedMesh ? 1 : 0) + ':' + (a.color ? a.color.itemSize : 0) + ':' + (a.tangent ? 1 : 0) + ':' + o.type;
  }

  /** Stand-ins for what `root` draws with that has not been warmed. */
  function fresh(root) {
    const out = [];
    root.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !o.material || !o.material.isMaterial || !o.geometry || o.isSkinnedMesh) return;
      const k = keyOf(o);
      if (linked.has(k)) return;
      linked.add(k);
      out.push(standIn(o));
    });
    return out;
  }

  function queue(root, o) {
    for (const s of fresh(root)) J.gpu.push(() => { warm(s, o); return true; });
  }

  // ---------- pictures of dust, smoke and fire ----------
  const veiled = new Map();
  /** Fetch them now, and show them as usual a moment after the game first asks. */
  function veil(m, THREE) {
    if (!m || !m.load || m.asked || veiled.has(m)) return;
    const load = m.load, gets = {};
    for (const k of ['tex', 'fireTex']) {
      const d = Object.getOwnPropertyDescriptor(m, k);
      if (d && d.get && d.configurable) gets[k] = d;
    }
    if (!gets.tex) return;
    veiled.set(m, gets);
    let due = false;
    for (const k in gets) Object.defineProperty(m, k, { configurable: true, enumerable: gets[k].enumerable, get: () => null });
    m.load = function () {
      if (due) return;
      due = true;
      setTimeout(() => {
        for (const k in gets) Object.defineProperty(m, k, gets[k]);
        m.load = load;
        veiled.delete(m);
      }, 0);
    };
    load.call(m, THREE);
  }
  function veiledMaps() {
    for (const m of [D.FPBlastFire, D.FPGunfire, D.FPPlume, D.FPDustTrail]) {
      if (!m) continue;
      const g = veiled.get(m);
      for (const k of ['tex', 'fireTex']) send(g ? (g[k] ? g[k].get.call(m) : null) : m[k]);
    }
    if (D.FPTerrain.bedAhead) send(D.FPTerrain.bedAhead());
  }

  // ---------- the work ----------
  const chore = (name, fn) => Object.assign(fn, { chore: name });
  const once = (name, fn) => chore(name, () => { fn(); return true; });

  function firstLinks() {
    const { S, A, gpu } = J, THREE = S.THREE;
    const add = (name, fn) => gpu.push(once(name, fn));
    // Kits and helmets are CPU work: in the cpu queue they do not hold up the links.
    const sliced = (name, m, arg, fn) => (D.FPTankEase && D.FPTankEase.on() ? J.cpu.push(Object.assign(chore(name, D.FPTankEase.chore(m, THREE, arg, fn)), { sliced: true })) : add(name, fn));
    add('rut mask', () => {
      const B = D.FPAftermath && D.FPAftermath.bakes && D.FPAftermath.bakes();
      if (!B || !B.ruts || !B.ruts.mask.probe) return;
      const { flat, eye: e } = B.ruts.mask.probe();
      pass(flat, e);
    });
    add('sky', () => { for (const o of [S.backdrop.sky, S.backdrop.horizon]) if (o) { queue(o, { bare: true }); maps(o); } });
    add('occlusion', () => {
      const ao = S.ao;
      if (!ao || !ao.fsQuad) return;
      const mesh = ao.fsQuad._mesh, was = mesh.material;
      if (!flatEye) flatEye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      if (!quad) quad = new THREE.Mesh(mesh.geometry, was);
      quad.frustumCulled = false;
      try {
        for (const m of [ao.gtaoMaterial, ao.pdMaterial, ao.copyMaterial, ao.blendMaterial]) {
          if (!m) continue;
          quad.material = m;
          pass(quad, flatEye);
          maps(quad);
        }
      } finally { quad.material = was; }
    });
    add('occlusion normals', () => {
      const g = new THREE.PlaneGeometry(1, 1);
      const plain = new THREE.Mesh(g, S.ao.normalMaterial);
      occlude(plain);
      const many = new THREE.InstancedMesh(g, S.ao.normalMaterial, 1);
      many.setColorAt(0, new THREE.Color(1, 1, 1));
      occlude(many);
      const nums = S.scene.children.find((o) => o.name === 'numbers');
      if (nums && nums.isInstancedMesh) occlude(standIn(nums));
    });
    add('batches', () => {
      for (const o of S.scene.children) if (o.name === 'pennants' || o.name === 'numbers' || o.name === 'pebbles') queue(o);
      warm(A.link.stand(A.ring), { bare: true });
      warm(new THREE.Mesh(A.ringGeo, A.ringMat), { bare: true });
    });
    if (D.FPSlabWear) add('slab wear', () => { try { D.FPSlabWear.prepare(); } catch (e) { fail(e, { chore: 'slab wear' }); try { D.FPSlabWear.drop(); } catch (e2) { /* the walls link without it */ } } });
    if (D.FPUsed) add('used looks', () => { try { D.FPUsed.prepare(J.game); } catch (e) { fail(e, { chore: 'used looks' }); try { D.FPUsed.drop(); } catch (e2) { /* the walls link without it */ } } });
    if (D.FPShutters) add('shutters', () => { try { D.FPShutters.prepare(J.game); } catch (e) { fail(e, { chore: 'shutters' }); try { D.FPShutters.drop(); } catch (e2) { /* the gates link without it */ } } });
    if (D.FPExhaust) add('exhaust', () => { try { for (const o of D.FPExhaust.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'exhaust' }); try { D.FPExhaust.drop(e); } catch (e2) { /* exhaust stays as it was */ } } });
    if (D.FPChimney) add('chimney', () => { try { for (const o of D.FPChimney.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'chimney' }); try { D.FPChimney.drop(e); } catch (e2) { /* chimney smoke stays as it was */ } } });
    if (D.FPSparks) add('sparks', () => { try { for (const o of D.FPSparks.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'sparks' }); try { D.FPSparks.drop(e); } catch (e2) { /* sparks stay as they were */ } } });
    if (D.FPArmorBurst) add('armor burst', () => { try { for (const o of D.FPArmorBurst.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'armor burst' }); try { D.FPArmorBurst.drop(e); } catch (e2) { /* armor bursts stay as they were */ } } });
    if (D.FPTankSlug) add('tank slug', () => { try { for (const o of D.FPTankSlug.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'tank slug' }); try { D.FPTankSlug.drop(e); } catch (e2) { /* slug strikes stay as they were */ } } });
    if (D.FPTankCookOff) add('tank cook-off', () => { try { for (const o of D.FPTankCookOff.prepare(S.fx && S.fx.group)) queue(o, { bare: true }); } catch (e) { fail(e, { chore: 'tank cook-off' }); try { D.FPTankCookOff.drop(e); } catch (e2) { /* cook-offs stay as they were */ } } });
    if (D.FPLain) add('lain', () => { try { D.FPLain.prepare(THREE); } catch (e) { fail(e, { chore: 'lain' }); try { D.FPLain.drop(e); } catch (e2) { /* men keep the stock shade */ } } });
    if (D.FPStood) add('stood', () => { try { D.FPStood.prepare(THREE); } catch (e) { fail(e, { chore: 'stood' }); try { D.FPStood.drop(e); } catch (e2) { /* men keep the stock shade */ } } });
    if (D.FPKitBag) sliced('kitbag', D.FPKitBag, undefined, () => { try { D.FPKitBag.prepare(THREE); } catch (e) { fail(e, { chore: 'kitbag' }); try { D.FPKitBag.drop(e); } catch (e2) { /* men keep the plain pack */ } } });
    if (D.FPHeadgear) for (const nat of D.FPHeadgear.NATIONS) sliced('headgear ' + nat, D.FPHeadgear, nat, () => { try { D.FPHeadgear.prepare(THREE, nat); } catch (e) { try { D.FPHeadgear.drop(e); } catch (e2) { /* men keep the plain helmet */ } } });
    const types = new Set();
    for (const b of J.game.buildings || []) {
      const k = b.type + ':' + b.owner;
      if (types.has(k)) continue;
      types.add(k);
      add('walls', () => {
        const v = S.buildings.get(b.id);
        if (v && v.obj) queue(v.obj, { force: true });
      });
    }
    add('weather', () => { if (S.weather) queue(S.weather.group, { force: true, bare: true }); });
  }

  function vehicles() {
    const game = J.game, out = [], seen = new Set();
    const want = (t, o, p) => {
      const k = t + ':' + o + ':' + p;
      if (!isVehicle(t) || seen.has(k) || out.length >= MODELS) return;
      seen.add(k);
      out.push([t, o, p, k]);
    };
    const mine = (game.units || []).filter((u) => u.hp > 0 && isVehicle(u.type) && D.Pilot.canPilot(game, u));
    const lead = mine.find((u) => u.type === 'combatTank') || mine[0];
    if (lead) want(lead.type, lead.owner, true);
    if (lead) want(lead.type, lead.owner, false);
    const count = new Map();
    for (const u of game.units || []) {
      if (u.hp <= 0 || !isVehicle(u.type)) continue;
      const k = u.type + ':' + u.owner, e = count.get(k);
      if (e) e.n++;
      else count.set(k, { u, n: 1 });
    }
    const list = [...count.values()].sort((a, b) => b.n - a.n);
    for (const { u } of list) want(u.type, u.owner, false);
    return out;
  }

  function vehicle([t, o, p, k]) {
    const { S } = J, THREE = S.THREE, M = D.FPModels;
    let obj = null, stage = 0;
    return chore('vehicle', (ms) => {
      if (built.has(k) && stage === 0) { if (p) { J.pilot = M.unit(t, o, p); queue(J.pilot); J.gpu.push(once('later', later)); } return true; }
      if (stage === 0) {
        if (!p && D.FPNewModels) D.FPNewModels.waive(t, o);
        if (!M.hasUnit(t, o, p)) { M.prepareUnit(t, o, p, ms); return false; }
        obj = M.unit(t, o, p);
        stage = 1;
        queue(obj);
        if (p) { J.pilot = obj; J.gpu.push(chore('later', (ms) => { if (D.FPBuildSite && D.FPBuildSite.prepareProbe && !D.FPBuildSite.prepareProbe(THREE, ms)) return false; later(); return true; })); }
        return false;
      }
      if (stage === 1) {
        if (D.FPWW1.prepareNumbers && !D.FPWW1.prepareNumbers(obj, ms)) return false;
        stage = 2;
        return false;
      }
      if (D.FPLightKit && !D.FPLightKit.prepare(THREE, obj, ms)) return false;
      if (D.FPTankKit && !D.FPTankKit.prepare(THREE, obj, ms)) return false;
      if (D.FPForesee && D.FPForesee.vehicle && !D.FPForesee.vehicle(THREE, t, o, p, ms)) return false;
      built.add(k);
      stats.models++;
      obj = null;
      return true;
    });
  }

  /** What the ground view would prepare in its first frames. */
  function later() {
    const { S, A, game } = J;
    if (J.later) return;
    J.later = true;
    if (D.FPGather && D.FPGather.init) D.FPGather.init(S.THREE);
    const job = A.link.later({ fx: S.fx, game, ground: true, ahead: true, get terrain() { return J.terrain; }, unit: J.pilot, extra: A.ring, buildings: S.buildings, units: S.units, cabin: A.cabin, scene: S.scene });
    J.gpu.push(chore('later', () => {
      const mats = new Set(Object.values(A.link.kept).map((k) => k.material).filter((m) => m && m.isMaterial));
      for (const v of S.buildings.values()) if (v.obj) materialsOf(v.obj, mats);
      const held = hold(S.renderer, mats);
      let step;
      try { step = job.next(); } finally { for (const h of held) restore(h); }
      if (step.done) return true;
      J.waits = step.value ? 0 : J.waits + 1;
      if (J.waits > 120) return true;
      if (!step.value) return false;
      const root = step.value;
      if (root === A.link.kept.soldier) {
        J.gpu.splice(1, 0, once('later link', () => warm(root, { shade: true })), once('later link', () => occlude(root)));
        return false;
      }
      if (root === A.link.kept.far) { warm(root, { bare: true }); return false; }
      const list = root.isGroup ? root.children.slice() : [root];
      const todo = [];
      if (D.FPHandover && list.some((c) => c.handWarm)) for (const c of list) if (c.handWarm && !linked.has(keyOf(c))) { linked.add(keyOf(c)); J.gpu.splice(1, 0, once('handover', () => { try { warm(c, { force: true, bare: true }); } catch (e) { D.FPHandover.drop(e); } })); }
      for (const c of list) {
        if (!c.material || !c.material.isMaterial || !c.geometry) continue;
        const k = keyOf(c);
        if (linked.has(k)) continue;
        linked.add(k);
        todo.push(c);
      }
      J.gpu.splice(1, 0, ...todo.map((c) => once('later link', () => warm(c, { force: !!c.material.isMeshBasicMaterial, bare: c.material !== A.link.kept.run }))));
      return false;
    }));
  }

  function bakes() {
    const B = D.FPAftermath && D.FPAftermath.bakes && D.FPAftermath.bakes();
    if (!B) return [];
    const upload = () => {
      for (const o of J.S.fx.group.children) {
        const U = o.material && o.material.uniforms;
        if (!U) continue;
        for (const k in U) if (U[k] && U[k].value && U[k].value.isDataTexture) send(U[k].value);
      }
    };
    const bake = (name, fn) => chore(name, (ms) => {
      if (!fn(ms)) return false;
      stats.bakes++;
      upload();
      return true;
    });
    const out = [];
    if (B.craters && B.craters.prepareAhead) out.push(bake('craters', (ms) => B.craters.prepareAhead(ms)));
    if (B.ruts && B.ruts.prepareAhead) out.push(bake('ruts', (ms) => B.ruts.prepareAhead(ms)));
    if (D.FPBurnGround && D.FPBurnGround.prepareSlice) out.push(bake('burns', (ms) => D.FPBurnGround.prepareSlice(ms, true)));
    return out;
  }

  function ground() {
    const { S, game } = J, THREE = S.THREE;
    return chore('terrain', (ms) => {
      const t = D.FPTerrain.prepare(THREE, game.map, ms);
      if (!t) return false;
      J.terrain = t;
      stats.terrain = true;
      const list = fresh(t.group);
      for (const s of list) {
        const g = new THREE.BufferGeometry(), a = s.geometry.attributes;
        for (const k in a) g.setAttribute(k, new THREE.BufferAttribute(new a[k].array.constructor(3 * a[k].itemSize), a[k].itemSize, a[k].normalized));
        g.setIndex([0, 1, 2]);
        s.geometry = g;
      }
      // The terrain is linked only: its first real draw belongs to the ground view.
      J.gpu.unshift(...list.map((s, i) => once('ground', () => warm(s, { shade: i === 0, bare: true }))),
        once('footing', () => {
          const F = D.FPFooting && D.FPFooting.probe && D.FPFooting.probe(THREE, t);
          if (F) warm(F);
        }),
        once('scatter', () => {
          const sc = D.FPScatter && D.FPScatter.probe && D.FPScatter.probe(THREE, S.scene, S.camera, S.sun);
          if (sc) J.gpu.splice(1, 0, ...fresh(sc).map((s) => once('ground', () => warm(s))));
        }));
      return true;
    });
  }

  function buildings() {
    const { S, game } = J, THREE = S.THREE, me = D.Game.me(game), out = [];
    const list = (game.buildings || []).filter((b) => b.hp > 0 && b.type !== 'concrete').sort((a, b) => (b.owner === me) - (a.owner === me));
    let sites = 0;
    const used = (b, was) => { try { return D.FPUsed ? D.FPUsed.key(b, was) : was; } catch (e) { return was; } };
    if (D.FPUsed) try { D.FPUsed.know(game); } catch (e) { /* the old fittings stay */ }
    for (const b of list) {
      if (b.buildProgress < 1) {
        if (sites++ >= SITES || !D.FPSite || !D.FPSite.prepare || !D.FPForesee.site) continue;
        const k = 's:' + b.owner + ':' + b.type + ':' + used(b, b.id % 3);
        if (built.has(k)) continue;
        out.push(chore('site', (ms) => {
          if (!built.has(k) && !D.FPForesee.site(THREE, b.type, b.owner, b.id, ms)) return false;
          built.add(k);
          stats.sites++;
          return true;
        }));
        continue;
      }
      const k = 'b:' + b.owner + ':' + b.type + ':' + used(b, (b.id * 7 + 1) % 3);
      if (built.has(k) || out.some((c) => c.key === k)) continue;
      let numbered = false;
      const c = chore('fittings', (ms) => {
        if (!numbered) { numbered = D.FPModels.prepareNumbers(b.type, b.owner, b.tileW, b.tileH, ms); return false; }
        if (D.FPDress && D.FPDress.prepare && !D.FPDress.prepare(THREE, b, 0, ms)) return false;
        if (b.type === 'refinery' && D.FPUnload && !D.FPUnload.prepare(THREE, b, ms)) return false;
        built.add(k);
        stats.buildings++;
        return true;
      });
      c.key = k;
      out.push(c);
    }
    return out;
  }

  function begin(S, game, A) {
    J = { S, game, A, gpu: [], cpu: [], pending: [], lookups: [], trials: [], rest: 0, yielded: 0, early: false, fence: null, fenceWaits: 0, asked: new Set(), seen: new Map(), rescan: 0, terrain: null, pilot: null, look: LOOK, entered: false, terrainFailed: false, later: false, waits: 0 };
    if (!eye) { eye = new S.THREE.PerspectiveCamera(70, 1.6, 0.15, 4000); eye.updateMatrixWorld(true); }
    stats.done = false;
    firstLinks();
    if (D.FPFieldPaint) J.cpu.push(chore('field paint', (ms) => { try { const t = D.FPFieldPaint.prepare(S.THREE, J.game, Math.min(ms, 2)); if (t === false) { if (D.FPFieldPaint.baking && D.FPFieldPaint.baking()) { const i = J.cpu.findIndex((c) => c.chore === 'loads' || c.chore === 'ground maps' || c.chore === 'terrain'); if (i > 0) { J.cpu.unshift(J.cpu.splice(i, 1)[0]); return 'next'; } } return false; } if (t) send(t); } catch (e) { fail(e, { chore: 'field paint' }); try { D.FPFieldPaint.drop(e); } catch (e2) { /* the old paint stays */ } } return true; }));
    J.cpu.push(once('loads', () => {
      for (const m of [D.FPBlastFire, D.FPGunfire, D.FPPlume, D.FPDustTrail]) veil(m, S.THREE);
      if (D.FPTerrain.prepareBed) D.FPTerrain.prepareBed(S.THREE);
    }));
    const T = D.FPAssets && D.FPAssets.tex;
    J.cpu.push(once('ground maps', () => {
      for (const k of ['dsand', 'sand', 'gravel', 'drock', 'rock']) if (T && T[k]) { send(T[k].diff); send(T[k].nor); }
    }));
    J.cpu.sort((a, b) => !!a.sliced - !!b.sliced);
    J.cpu.push(ground());
    const cars = vehicles().map(vehicle);
    if (cars.length) J.cpu.push(cars.shift());
    else J.gpu.push(once('later', later));
    const B = bakes();
    J.cpu.push(...cars.slice(0, 4));
    if (B.length) J.cpu.push(B.shift());
    J.cpu.push(...cars.slice(4), ...B, ...buildings());
  }

  function fail(e, c) {
    stats.failed++;
    if (stats.errors.length < 5) stats.errors.push((c && c.chore) + ': ' + (e && e.message));
    if (c && c.chore === 'terrain') J.terrainFailed = true;
  }

  function slow(name, d) { if (d > (stats.slow[name] || 0)) stats.slow[name] = Math.round(d * 10) / 10; }

  function step(list, ms) {
    const c = list[0], t = now();
    let over = true;
    try { over = c(ms); } catch (e) { fail(e, c); }
    slow(c.chore || 'link', now() - t);
    if (over && over !== 'next') { const i = list.indexOf(c); if (i >= 0) list.splice(i, 1); }
    return over;
  }

  function collect() {
    if (J.pending.length) J.pending = J.pending.filter((p) => { if (!ready(p)) return true; if (p.program) J.lookups.push(p); return false; });
  }
  const linking = () => { const all = J.S.renderer.info.programs; for (let i = all.length - 1; i >= 0; i--) if (!ready(all[i])) return true; return false; };

  function dropFence() {
    if (!J.fence) return;
    J.S.renderer.getContext().deleteSync(J.fence);
    J.fence = null;
  }
  /** Note where the GPU is after this frame, so that the next lookup need not wait for it. */
  function fence() {
    if (J.fence || !(J.lookups.length || J.pending.length)) return;
    const gl = J.S.renderer.getContext && J.S.renderer.getContext();
    if (!gl || !gl.fenceSync) return;
    J.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }
  function passed() {
    if (!J.fence) return true;
    const gl = J.S.renderer.getContext();
    if (gl.getSyncParameter(J.fence, gl.SYNC_STATUS) !== gl.SIGNALED && ++J.fenceWaits < 4) return false;
    J.fenceWaits = 0;
    dropFence();
    return true;
  }

  /**
   * three.js asks for a finished program's uniforms with a call that waits for all that is
   * queued ahead of it. Ask only when no link of anyone is under way, and a few at a time.
   */
  function lookUp(end) {
    collect();
    if (!J.lookups.length) return;
    if (J.rest > 0) { J.rest--; return; }
    if (J.pending.length || linking() || !passed()) return;
    const t0 = now();
    while (J.lookups.length) {
      const p = J.lookups.shift(), t = now();
      if (p.program) p.getUniforms();
      const d = now() - t;
      slow('uniforms', d);
      if (d > 8) J.rest = 3;
      if (d > 1 || now() >= end || now() - t0 > 1) return;
    }
  }

  function gpuStep(end) {
    const { A, S } = J;
    collect();
    if (!J.early) lookUp(end);
    J.early = false;
    if (now() >= end) return;
    const others = linking() && !J.pending.length || J.pending.length > 0 && J.S.renderer.info.programs.some((p) => !ready(p) && !J.pending.includes(p));
    const sending = A.link.sending();
    if (sending) {
      const t0 = now();
      if (D.AirAhead && D.AirAhead.sending && D.AirAhead.sending()) return;
      A.link.send();
      slow('upload', now() - t0);
      if (now() >= end) return;
    }
    const t = J.trials[0];
    if (t && !others && !J.pending.length && !A.link.sending() && (!A.link.coming() || t.waited++ > 60) && t.made.every((p) => ready(p) && !J.lookups.includes(p))) {
      J.trials.shift();
      const t0 = now();
      if (D.AirAhead && D.AirAhead.settle) D.AirAhead.settle();
      maps(t.root);
      if (A.link.sending()) { J.trials.unshift(t); return; }
      const mats = materialsOf(t.root);
      const n = S.renderer.info.programs.length;
      under(() => A.link.rehearse(S.scene, eye, t.root), mats, t.force, false, null, t.uniforms);
      if (S.renderer.info.programs.length > n) stats.links += S.renderer.info.programs.length - n;
      stats.rehearsed++;
      slow('rehearse', now() - t0);
      return;
    }
    if (others && J.yielded++ < PATIENCE) return;
    if (!others) J.yielded = 0;
    // Leave a gap for the uniforms of those finished.
    if (!others && J.lookups.length >= FLYING) return;
    while (J.gpu.length && J.pending.length < FLYING) {
      const before = stats.links;
      const over = step(J.gpu, end - now());
      if (!over || stats.links > before || now() >= end) return;
    }
  }

  function work(ms) {
    const end = now() + ms;
    gpuStep(end);
    if (--J.rescan <= 0) {
      // Pictures that arrived after their shader was linked.
      J.rescan = 20;
      veiledMaps();
      for (const [m, U] of J.seen) for (const k in U) if (U[k]) send(U[k].value);
      for (const o of [J.S.backdrop.sky, J.S.backdrop.horizon]) if (o) maps(o);
    }
    while (J.cpu.length) {
      const left = end - now();
      if (left <= 0) return;
      if (!step(J.cpu, left)) return;
    }
    if (!J.gpu.length && !J.pending.length && !J.lookups.length && !J.trials.length && !J.A.link.sending() && !J.A.link.coming()) {
      stats.done = true;
      if (J.look-- > 0) { if (D.FPNewModels && ms >= BUDGET) D.FPNewModels.idle(J.S.THREE, J.game); return; }
      J.look = LOOK;
      for (const v of vehicles()) if (!built.has(v[3])) J.cpu.push(vehicle(v));
      J.cpu.push(...buildings());
    }
  }

  const api = (D.FPTankAhead = {
    off: false, stats, BUDGET, START, hold, restore,

    /** One slice of work ahead of the first tank entry. `frames`: frames the command view has drawn. */
    tend(S, game, frames, shared) {
      if (api.off || frames < START || !game || game.multiplayer || !D.Pilot || !D.Pilot.available(game)) return;
      if (entered === game) return;
      if (shared > 4) return;
      if (J && J.game === game && J.entered) return;
      const A = D.FP.command.ahead && D.FP.command.ahead();
      if (!A || !S.composer || !S.renderer.properties) return;
      const t0 = now();
      try {
        own(() => {
          if (!J || J.game !== game) begin(S, game, A);
          J.S = S;
          J.A = A;
          work(shared > 1 ? SHARED : BUDGET);
        });
        fence();
      } catch (e) {
        fail(e, { chore: 'tend' });
        if (J) J.entered = true;
      }
      const d = now() - t0 + (J && J.spent || 0);
      if (J) J.spent = 0;
      if (d > 0.05) {
        stats.slices++;
        stats.ms += d;
        if (d > stats.worst) stats.worst = d;
      }
    },

    /** Before the command view draws, while the GPU has little queued. */
    prepareLookups(S, game) {
      if (api.off || !J || J.entered || J.game !== game || entered === game) return;
      const t0 = now();
      try {
        J.S = S;
        lookUp(t0 + 1);
        J.early = true;
      } catch (e) { fail(e, { chore: 'uniforms' }); }
      J.spent = now() - t0;
    },
    linking: () => !!J && !J.entered && J.pending.some((p) => !ready(p)),

    /** Another view takes over the scene. */
    settle() {
      if (!J) return;
      J.A.link.settle();
      dropFence();
      for (const t of J.asked) if (!J.S.renderer.properties.get(t).__webglTexture) J.asked.delete(t);
      J.rescan = 0;
    },

    /** The tank view is opening and will finish the rest itself. */
    enter(game) {
      entered = game;
      if (!J) return;
      api.settle();
      if (J.A.link.hand) J.A.link.hand(J.lookups.concat(J.pending));
      J.entered = true;
      J.gpu = []; J.cpu = []; J.pending = []; J.lookups = []; J.trials = [];
      J.terrain = J.pilot = null;
      J.seen.clear();
      if (D.FPForesee && D.FPForesee.forget) D.FPForesee.forget();
    },

    busy: () => !!J && !J.entered && !stats.done,
  });
})(typeof window !== 'undefined' ? window : globalThis);
