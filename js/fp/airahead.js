/* global Dune2 */
/**
 * Work done ahead of need during an ornithopter flight, a little each frame, so that
 * nothing has to be built all at once in the frame that first shows it.
 *
 * The detailed models of the vehicles nearest the craft are built before it comes close
 * enough to want them, and buildings taking damage are broken up before they fall. Both
 * go into the caches the flight already reads. Whatever is wanted early is finished on
 * the spot, and the result is the same either way. Work left half done is dropped on landing.
 *
 * Before takeoff, while the command view runs, the same is done for what the first frame
 * of a flight would otherwise build at once: the form shading of hulls, the walls and roofs of
 * buildings, the shade around them, the poses of soldiers and burn marks. The large pictures
 * only a flight or the ground view shows go up to the GPU a band at a time meanwhile, and a
 * few shaders are linked.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const BUDGET = 2; // ms of work per frame
  const SETTLE = 60; // frames to let a new flight draw first
  const LOOK = 15; // frames between looks for work
  const MODELS = 8; // most close-up models built ahead per session
  const REACH = 450; // meters within which a vehicle's close-up model is worth having ready
  const RUINS = 6, RUIN_REACH = 520, HURT = 0.75; // as in js/fp/airwreck.js and js/fp/prelink.js

  let C = null, made = 0;
  const stats = { models: 0, ms: 0, worst: 0, slices: 0, urgent: 0, links: 0, failed: 0 };
  const SOON = 3; // frames before what an early takeoff left behind is begun
  const HASTE = 3; // ms of work per frame for that

  // three.js draws on Math.random for its ids; work ahead must not shift what the game draws.
  let seed = 1;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  /** What is worth doing now, most pressing first. */
  function chores() {
    const out = [], cam = C.camera.position, U = D.CmdUnits, W = D.AirWreck;
    if (W && W.prepare && C.buildings) {
      const hurt = [];
      for (const b of C.game.buildings || []) {
        if (b.type === 'concrete' || b.hp <= 0 || b.buildProgress < 1 || !(b.hp < b.hpMax * HURT)) continue;
        const v = C.buildings.get(b.id);
        if (!v || !v.obj || !v.obj.visible || !v.airRoof || v.airSite) continue;
        const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.z - cam.z);
        if (d < RUIN_REACH) hurt.push({ v, rank: (b.hp / b.hpMax) * 300 + d * 0.3 });
      }
      hurt.sort((a, b) => a.rank - b.rank);
      for (const { v, rank } of hurt.slice(0, RUINS)) out.push({ rank, fn: (ms) => !v.obj.parent || W.prepare(v, ms) });
    }
    if (U && U.nearAhead && C.units && (made < MODELS || C.model)) {
      const zoom = Math.max(1, 70 / (C.camera.fov || 70)), best = new Map();
      for (const v of C.units.values()) {
        const K = v.obj && v.obj.crowd && v.obj.crowd.K;
        if (!K || K.near !== undefined || v.aloft) continue;
        const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) / zoom;
        if (d < REACH && !(best.get(K) <= d)) best.set(K, d);
      }
      // Finish the one under way before starting another.
      if (C.model && C.model.near === undefined) best.set(C.model, -1000);
      for (const [K, d] of best) out.push({ rank: 100 + d, fn: (ms) => {
        if (K.near !== undefined) { if (C.model === K) C.model = null; return true; }
        if (C.model !== K && made >= MODELS) return true;
        C.model = K;
        if (!U.nearAhead(K, ms)) return false;
        C.model = null; made++; stats.models++;
        return true;
      } });
    }
    kits(out);
    return out.sort((a, b) => a.rank - b.rank);
  }

  /** The kits of harvesters, refineries and factories, which the first delivery or build would make on the spot. */
  function kits(out) {
    const cam = C.camera.position;
    const then = (list, fn) => (ms) => {
      if (!fn(ms)) return false;
      C.todo.splice(1, 0, ...links(list(), C.view, C.three, stats).map((l) => ({ rank: -2000, fn: l })));
      return true;
    };
    if (D.AirGather && D.AirGather.chores && C.units) D.AirGather.chores(C.units, cam, out, then);
    if (D.AirTanks && C.units) D.AirTanks.chores(C.units, cam, out);
    if (D.AirUnload && D.AirUnload.chores && C.buildings) D.AirUnload.chores(C.three, C.game, C.buildings, cam, out, then);
    if (D.AirRollout && D.AirRollout.chores && C.buildings) D.AirRollout.chores(C.three, C.game, C.buildings, cam, out, then);
    if (D.AirMachinery && D.AirMachinery.chores && C.buildings) D.AirMachinery.chores(C.three, C.game, C.buildings, cam, out, then);
    return out;
  }
  const pressing = () => kits([]).filter((c) => !c.later).sort((a, b) => a.rank - b.rank);

  function dropAhead() {
    if (D.CmdUnits && D.CmdUnits.dropAhead) D.CmdUnits.dropAhead();
    if (D.AirTanks) D.AirTanks.dropAhead();
    for (const m of [D.AirGather, D.AirUnload, D.AirRollout, D.AirMen, D.AirMachinery]) if (m && m.dropAhead) try { m.dropAhead(); } catch (e) { /* the others still let go */ }
  }

  function work() {
    const soon = C.wait-- > 0;
    if (soon) {
      if (C.wait > SETTLE - SOON) return;
      if (!C.todo.length) {
        if (C.idle-- > 0) return;
        C.idle = LOOK;
        C.todo = pressing();
        if (!C.todo.length) return;
      }
    } else if (C.settling) { C.settling = false; C.todo = C.todo.filter((c) => c.rank === -2000); C.idle = 0; }
    if (D.FPRuins && D.FPRuins.busy && D.FPRuins.busy()) return;
    if (!C.todo.length) {
      if (C.idle-- > 0) return;
      C.idle = LOOK;
      C.todo = chores();
      if (!C.todo.length) return;
    }
    const t0 = performance.now(), end = t0 + (soon ? HASTE : BUDGET);
    own(() => {
      while (C.todo.length) {
        const left = end - performance.now();
        if (left <= 0) return;
        let ok;
        try { ok = C.todo[0].fn(left); } catch (e) {
          ok = true; C.model = null;
          if (++stats.failed > 8) throw e;
          dropAhead();
          console.warn('flight build-ahead step skipped', e);
        }
        if (!ok) return;
        C.todo.shift();
      }
    });
    const ms = performance.now() - t0;
    stats.ms += ms; stats.slices++;
    if (soon) stats.urgent++;
    if (ms > stats.worst) stats.worst = ms;
  }

  // ---------- before takeoff ----------
  const IDLE = 2; // ms of work per frame of the command view
  const WALLS = 32; // most layouts prepared ahead per session
  const FAILS = 8; // failed steps after which preparing before takeoff stops
  let B = null, walled = 0;
  const before = { ms: 0, worst: 0, slices: 0, hulls: 0, walls: 0, maps: 0, links: 0, depths: 0, looked: 0, failed: 0 };

  // ---------- pictures and shaders before takeoff ----------
  const BAND = 1 << 18; // pixels of a picture sent up in one frame
  const asked = new WeakSet(), linked = new WeakSet();
  let copies = [], half = null, coming = 0, unguard = null, rutted = false, order = 0;

  const fresh = (r, t) => !!t && t.isTexture && !t.isDataTexture && !t.isRenderTargetTexture && t.version > 0 && !!t.image && !asked.has(t) && !r.properties.get(t).__webglTexture;

  /** Ask for decoded copies of the pictures the first frame of a flight would send up. */
  function askMaps() {
    const V = B.view, r = V.renderer, P = D.FPPrelink;
    if (!P || !P.bitmapOf || !r || !r.properties || !r.initTexture) return;
    const ask = (t, lone) => {
      if (!fresh(r, t)) return;
      asked.add(t);
      const copy = P.bitmapOf(B.three, t);
      if (!copy) return;
      coming++;
      const rank = ++order;
      copy.then((bm) => { coming--; if (bm) { copies.push({ t, bm, lone, r, rank }); copies.sort((a, b) => a.rank - b.rank); } });
    };
    const U = V.backdrop && V.backdrop.sky && V.backdrop.sky.material.uniforms;
    // Scrub first: takeoff itself waits for it.
    if (B.world.scrub && D.AirScrub && D.AirScrub.maps) for (const t of D.AirScrub.maps()) ask(t, true);
    if (U && U.gPano) { ask(U.gPano.value, true); ask(U.gPano2.value, true); }
    if (B.world.rock && D.AirRock && D.AirRock.maps) for (const t of D.AirRock.maps()) ask(t, true);
    // Shared with the walls of the ground view, so these go up whole.
    const X = (D.FPAssets && D.FPAssets.tex) || {};
    if (X.bldgcast) ask(X.bldgcast.nor, false);
    if (X.bldgwear) { ask(X.bldgwear.arm, false); ask(X.bldgwear.nor, false); }
  }

  /** Send the next band of the picture under way, or all that is left of it. */
  function fill(all) {
    const H = half, r = H.r, gl = r.getContext(), st = r.state, tex = r.properties.get(H.t).__webglTexture;
    if (tex && !gl.isContextLost()) {
      st.activeTexture(gl.TEXTURE0);
      st.bindTexture(gl.TEXTURE_2D, tex, gl.TEXTURE0);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, H.t.unpackAlignment);
      do {
        const [y, n] = H.list[H.i++];
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, H.bm.width, n, gl.RGBA, gl.UNSIGNED_BYTE, H.bm);
      } while (all && H.i < H.list.length);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      if (H.i >= H.list.length && H.t.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
      st.unbindTexture();
      if (H.i < H.list.length) return;
      before.maps++;
    }
    H.bm.close();
    half = null;
    if (unguard) { unguard(); unguard = null; }
  }

  /** Finish a picture part way up, before anything may draw with it. */
  function settle() {
    if (!half) return;
    try { fill(true); } catch (e) { abandon(); }
  }
  function abandon() {
    if (half) { half.t.needsUpdate = true; try { half.bm.close(); } catch (e) { /* gone */ } }
    half = null; copies = [];
    if (unguard) { unguard(); unguard = null; }
    api.noMaps = true;
  }

  /** One step of sending pictures up. True if it took this frame's share. */
  function send() {
    if (api.noMaps) return false;
    try {
      if (half) { fill(false); return true; }
      while (copies.length) {
        const { t, bm, lone, r } = copies.shift();
        // Drawn meanwhile, or too large to go up as it is.
        if (r.properties.get(t).__webglTexture || Math.max(bm.width, bm.height) > r.capabilities.maxTextureSize) { bm.close(); continue; }
        // three.js sets the storage aside and we fill it from the copy, as js/fp/prelink.js does.
        t.source.dataReady = false;
        try { r.initTexture(t); } finally { t.source.dataReady = true; }
        half = { t, bm, r, list: D.FPPrelink.bands(bm.width, bm.height, BAND), i: 0 };
        if (lone) {
          // Whatever else takes the scene over, it finds the picture whole.
          const was = r.render;
          const guard = function (...a) { if (!D.Command || !D.Command.active || !D.Command.active()) settle(); return was.apply(this, a); };
          r.render = guard;
          unguard = () => { if (r.render === guard) r.render = was; };
        }
        fill(!lone);
        return true;
      }
    } catch (e) { abandon(); }
    return false;
  }

  /** Chores that start the link of one shader each, under the lights of the scene. list: [geo, mat, like, scene]. */
  const warmed = new WeakSet(), lookups = [], queued = new Set();
  const linker = () => { const A = D.FP && D.FP.command && D.FP.command.ahead && D.FP.command.ahead(); return A && A.link && A.link.warm ? A.link : null; };
  const note = (made, n) => { for (const p of made || []) { lookups.push(p); n.links++; } };

  /** Look up the uniforms of one finished program. */
  function look() {
    if (!lookups.length) return;
    const p = lookups[0];
    if (p.program && !p.isReady()) return;
    if (D.FPTankAhead && D.FPTankAhead.linking && D.FPTankAhead.linking()) return;
    lookups.shift();
    if (!p.program) return;
    try { p.getUniforms(); before.looked++; } catch (e) { /* looked up at first use */ }
  }

  function links(list, V = B.view, three = B.three, n = before) {
    const r = V && V.renderer;
    if (!r || !r.compileAsync || !V.composer || !V.scene) return [];
    const out = [], L = linker();
    for (const [geo, m, like, scene, target] of list) {
      if (!geo || !m) continue;
      const shade = !!(L && like && like.castShadow && !scene);
      if (linked.has(m) && (!shade || warmed.has(m))) continue;
      linked.add(m);
      if (shade) warmed.add(m);
      queued.add(m);
      out.push(() => {
        queued.delete(m);
        const g = new three.Group(), prev = r.getRenderTarget(), sm = r.shadowMap, auto = r.autoClear;
        let o;
        if (like && like.isInstancedMesh) { o = new three.InstancedMesh(geo, m, 1); if (like.instanceColor) o.setColorAt(0, new three.Color(1, 1, 1)); }
        else o = new three.Mesh(geo, m);
        o.receiveShadow = like ? like.receiveShadow : true; g.add(o);
        try {
          if (L && target && L.pass) { note(L.pass(scene, V.camera, target), n); return true; }
          r.setRenderTarget(target || V.composer.readBuffer);
          if (shade) {
            o.castShadow = true;
            if (like.customDepthMaterial) o.customDepthMaterial = like.customDepthMaterial;
            const sa = sm.autoUpdate, sn = sm.needsUpdate, ob = V.scene.onBeforeRender, oa = V.scene.onAfterRender, noop = () => {}, was = [];
            for (const c of V.scene.children) if (c.isLight && c.shadow && c.castShadow) { was.push([c.shadow, c.shadow.autoUpdate, c.shadow.needsUpdate]); c.shadow.needsUpdate = true; }
            sm.autoUpdate = sm.needsUpdate = true; r.autoClear = false;
            V.scene.onBeforeRender = V.scene.onAfterRender = noop;
            try { note(L.warm(V.scene, V.camera, [g]), n); } finally {
              for (const [s, a, u] of was) (s.autoUpdate = a), (s.needsUpdate = u);
              sm.autoUpdate = sa; sm.needsUpdate = sn;
              V.scene.onBeforeRender = ob; V.scene.onAfterRender = oa;
            }
            before.depths++;
          } else { r.compileAsync(g, V.camera, scene || V.scene).catch(() => {}); n.links++; }
        } catch (e) { linked.delete(m); warmed.delete(m); /* linked at first use */ } finally { r.autoClear = auto; r.setRenderTarget(prev); }
        return true;
      });
    }
    return out;
  }
  const of = (list) => (list || []).filter(Boolean).map((o) => [o.geometry, o.material, o]);
  const then = (list, fn) => (ms) => { if (!fn(ms)) return false; B.todo.splice(1, 0, ...links(list())); return true; };

  /** The shadows of the land and the craft, and the shaders of wrecks, damage and soldiers. */
  function shades() {
    const W = B.world, three = B.three, out = [];
    const caster = (geo, mat, depth) => { const o = new three.Mesh(geo, mat); o.castShadow = o.receiveShadow = true; if (depth) o.customDepthMaterial = depth; return o; };
    if (!W.parts || !W.mats) return out;
    for (const stone of [false, true]) {
      const P = W.parts.find((q) => q.cast && !!q.stone === stone);
      if (P) out.push(caster(P.o.geometry, stone ? W.mats.stone : W.mats.ground, stone ? W.mats.sunkStone : W.mats.sunk));
    }
    const rock = W.rock && W.rock.parts && W.rock.parts.find((q) => q.o.customDepthMaterial === W.mats.sunkStone);
    if (rock) out.push(caster(rock.o.geometry, rock.o.material, W.mats.sunkStone));
    if (D.FPCraft && D.FPCraft.get && D.Game && D.Game.me) {
      const seen = new Set();
      D.FPCraft.get(three, D.Game.me(B.game)).traverse((o) => {
        if (!o.isMesh || !o.castShadow || !o.material || !o.material.isMaterial) return;
        const k = o.material.side + ':' + !!o.material.map + ':' + !!o.material.alphaMap + ':' + (o.material.alphaTest > 0) + ':' + !!o.geometry.attributes.color + ':' + !!o.geometry.attributes.uv;
        if (seen.has(k)) return;
        seen.add(k);
        out.push(caster(o.geometry, o.material, o.customDepthMaterial));
      });
    }
    return out;
  }
  const footOf = () => (B.game.units || []).find((u) => D.config && D.config.units[u.type] && D.config.units[u.type].kind === 'infantry');
  function later(out) {
    const three = B.three, V = B.view, W = B.world;
    const add = (fn) => out.push(() => { B.todo.splice(1, 0, ...links(of(fn()))); return true; });
    const steady = (o) => { if (o && D.AirSteady && D.AirSteady.prepareAhead) D.AirSteady.prepareAhead(three, o, V); };
    add(shades);
    if (D.AirField && D.AirField.probesAhead) add(() => { const l = D.AirField.probesAhead(three); steady(l[0]); return l; });
    if (D.AirHurt && D.AirHurt.probeAhead) add(() => { const o = D.AirHurt.probeAhead(three); steady(o); return [o]; });
    if (D.AirSparks && D.AirSparks.prepare) add(() => { try { return D.AirSparks.prepare(V && V.fx && V.fx.group); } catch (e) { try { D.AirSparks.drop(e); } catch (e2) { /* sparks stay as they were */ } return []; } });
    if (D.AirSlug && D.AirSlug.prepare) add(() => { try { return D.AirSlug.prepare(V && V.fx && V.fx.group); } catch (e) { return []; } });
    if (D.AirWallHit && D.AirWallHit.prepare) add(() => { try { return D.AirWallHit.prepare(V && V.fx && V.fx.group, three); } catch (e) { return []; } });
    if (D.AirCookOff && D.AirCookOff.prepare) add(() => { try { return D.AirCookOff.prepare(V && V.fx && V.fx.group); } catch (e) { return []; } });
    if (D.AirSink && D.AirSink.probeAhead) add(() => [D.AirSink.probeAhead(three, W.U)]);
    if (D.AirWorks && D.AirWorks.probe) add(() => D.AirWorks.probe());
    if (D.AirExhaust && D.AirExhaust.prepare) add(() => { try { return D.AirExhaust.prepare(V && V.fx && V.fx.group); } catch (e) { return []; } });
    const crowd = D.CmdUnits && D.CmdUnits.group && D.CmdUnits.group();
    if (!crowd) return;
    add(() => {
      for (const o of crowd.children) if (o.isInstancedMesh && o.instanceColor && o.material.userData && o.material.userData.sideBand && !o.material.userData.airGather) { steady(o); break; }
      return [crowd.children.find((o) => o.name === 'numbers' && o.isInstancedMesh)];
    });
    const Fi = D.AirFight, Mn = D.AirMen;
    if (!Fi || !Fi.standAhead || !Mn || !Mn.prepare) return;
    const foot = footOf(), owner = foot ? foot.owner : 'player';
    add(() => [Fi.standAhead(owner, crowd, false)]);
    if (foot) out.push(then(() => of([Fi.standAhead(owner, crowd, true)]), (ms) => Mn.prepare(three, owner, ms)));
  }

  /** What every flight's first frame builds, whatever stands on the map. */
  function common(out, kits) {
    const W = B.world, Sh = D.AirShade, Fi = D.AirFight, Si = D.AirSite, Fd = D.AirField, g = B.game;
    askMaps();
    const Wr = D.AirWreck;
    if (D.AirGates) out.push(() => D.AirGates.prepare(g));
    if (D.AirUsed && !D.AirUsed.ready()) out.push(() => D.AirUsed.prepare());
    if (D.AirSlabs && !D.AirSlabs.ready()) out.push((ms) => { const end = performance.now() + Math.min(ms, 1); return D.AirSlabs.prepare(end); });
    if (Wr && Wr.probe) out.push(() => { B.todo.splice(1, 0, ...links(Wr.probe(B.three))); return true; });
    if (Sh && Sh.prepare) out.push(then(() => (Sh.probe ? Sh.probe(W) : []), (ms) => !Sh.prepare || Sh.prepare(B.three, W, g, B.units, ms)));
    const Ss = D.AirSmokeShade;
    if (Ss && Ss.prepare && Ss.probe) out.push(then(() => Ss.probe(W), (ms) => Ss.prepare(B.three, W, ms, B.view.renderer)));
    if (Fi && Fi.prepare) {
      const me = D.Game && D.Game.me ? D.Game.me(g) : 'player';
      out.push((ms) => !Fi.prepare || Fi.prepare(B.three, me || 'player', ms));
      if (D.AirShock) out.push((ms) => D.AirShock.prepare(B.three, me || 'player', ms));
      if (D.AirAbout) out.push((ms) => D.AirAbout.prepare(B.three, me || 'player', ms));
      if (D.AirLain) out.push((ms) => D.AirLain.prepare(B.three, ms));
      if (D.AirKit) out.push((ms) => D.AirKit.prepare(B.three, ms));
      if (D.AirHelm) out.push(() => D.AirHelm.prepare());
    }
    if (Si && Si.prepare && Si.probe) out.push(then(Si.probe, () => !Si.prepare || Si.prepare(B.three, g)));
    if (D.AirChimney && D.AirChimney.prepare) out.push(then(() => of(D.AirChimney.prepare(B.view.fx && B.view.fx.group)), () => true));
    if (Fd && Fd.prepare) out.push((ms) => Fd.prepare(ms));
    const Wk = D.AirWorks, St = D.AirSteady, Ru = D.AirRuts;
    if (Wk && Wk.prepare && Wk.probe) out.push(then(() => {
      const list = Wk.probe().map((o) => [o.geometry, o.material]);
      return St && St.twins ? list.concat(St.twins(list)) : list;
    }, () => !Wk.prepare || Wk.prepare(B.three, g)));
    if (Ru && Ru.probe && !rutted) out.push(() => { rutted = true; B.todo.splice(1, 0, ...links(Ru.probe(B.three))); return true; });
    later(out);
    kits();
  }

  function waiting() {
    const out = [], F = D.AirForm, R = D.AirRoofs;
    if (D.AirUsed) D.AirUsed.know(B.game);
    if (D.AirPaint && !D.AirPaint.ready) out.push((ms) => D.AirPaint.prepare(B.three, B.game, ms, B.view && B.view.renderer));
    if (D.AirTanks && B.units) D.AirTanks.chores(B.units, null, out);
    const kits = () => {
    if (D.AirGather && D.AirGather.chores && B.units) D.AirGather.chores(B.units, null, out, (list, fn) => then(list, fn));
    if (D.AirUnload && D.AirUnload.chores && B.buildings) D.AirUnload.chores(B.three, B.game, B.buildings, null, out, (list, fn) => then(list, fn));
    if (D.AirRollout && D.AirRollout.chores && B.buildings) D.AirRollout.chores(B.three, B.game, B.buildings, null, out, (list, fn) => then(list, fn));
    if (D.AirMachinery && D.AirMachinery.chores && B.buildings) D.AirMachinery.chores(B.three, B.game, B.buildings, null, out, (list, fn) => then(list, fn));
    };
    if (B.world && B.view) common(out, kits);
    else kits();
    if (B.view && D.AirEase && D.AirEase.ahead) out.push(...D.AirEase.ahead(B.three, B.game, B.buildings, B.view));
    if (F && F.prepare && B.units) {
      const seen = new Set();
      for (const v of B.units.values()) {
        const K = v.obj && v.obj.crowd && v.obj.crowd.K;
        if (!K || K.airForm || K.airFormAhead || seen.has(K)) continue;
        seen.add(K);
        out.push((ms) => { if (!F.prepare(K, ms)) return false; before.hulls++; return true; });
      }
    }
    const Ga = D.AirGather;
    if (Ga && Ga.choresAhead && B.view) out.push(() => {
      const l = [];
      Ga.choresAhead(B.three, B.view, l, false);
      l.push(() => { B.todo.splice(1, 0, ...links(of(Ga.hurtAhead()))); return true; });
      B.todo.splice(1, 0, ...l);
      return true;
    });
    if (R && R.prepare && B.buildings && walled < WALLS) {
      const me = D.Game && D.Game.me ? D.Game.me(B.game) : null, list = [];
      for (const b of B.game.buildings || []) {
        if (b.type === 'concrete' || b.buildProgress < 1 || B.done.has(b.id)) continue;
        const v = B.buildings.get(b.id);
        if (v && v.obj && !v.site) list.push({ b, v });
      }
      // One's own base is what a flight opens over.
      list.sort((p, q) => (q.b.owner === me) - (p.b.owner === me));
      for (const { b, v } of list) {
        let began = false;
        out.push((ms) => {
          if (!began && walled >= WALLS) return true;
          const t = performance.now(), ok = R.prepare(B.three, b, v.obj, ms);
          if (!began && (!ok || performance.now() - t > 0.3)) (began = true), walled++;
          if (!ok) return false;
          B.done.add(b.id);
          if (began) before.walls++;
          return true;
        });
      }
    }
    // Burn marks go on baking in flight, so they wait for what the first frames need.
    if (B.world && B.view && D.AirBlast) out.push((ms) => D.AirBlast.prepare(B.three, ms, B.view && B.view.renderer));
    if (Ga && Ga.choresAhead && B.view) out.push(() => {
      const l = [];
      Ga.choresAhead(B.three, B.view, l, true);
      B.todo.splice(1, 0, ...l.slice(0, 2));
      return true;
    });
    return out;
  }

  function idle() {
    const t0 = performance.now(), end = t0 + IDLE;
    // A band costs the main thread little, so other work goes on in the same frame.
    const sent = (half || copies.length) && send();
    look();
    if (!B.todo.length) {
      if (B.idle-- <= 0) { B.idle = 90; B.todo = waiting(); }
      if (!B.todo.length && !sent) return;
    }
    own(() => {
      while (B.todo.length) {
        const left = end - performance.now();
        if (left <= 0) return;
        let ok;
        try { ok = B.todo[0](left); } catch (e) {
          ok = true; before.failed++;
          if (++B.failed > FAILS) throw e;
          console.warn('build-ahead step before flight skipped', e);
        }
        if (!ok) return;
        B.todo.shift();
      }
    });
    const ms = performance.now() - t0;
    before.ms += ms; before.slices++;
    if (ms > before.worst) before.worst = ms;
  }

  const api = (D.AirAhead = {
    off: false, stats, before, MODELS, REACH,
    settle,
    /** True while pictures are still on their way up. */
    sending: () => coming > 0 || !!half || copies.length > 0,
    /** A little work ahead of takeoff, once a frame of the command view. ctx: { game, units, buildings, world, view }. */
    prepareBefore(three, ctx) {
      if (C || api.off || api.broken || !ctx || !ctx.game) return;
      if (!B || B.game !== ctx.game) B = { game: ctx.game, idle: 0, todo: [], done: new Set(), failed: 0 };
      B.three = three; B.units = ctx.units; B.buildings = ctx.buildings; B.world = ctx.world; B.view = ctx.view;
      try { idle(); } catch (e) { console.warn('build-ahead before flight skipped', e); api.broken = true; B = null; }
    },
    /** ctx: { game, camera, units, buildings }. */
    enter(three, ctx) {
      settle();
      api.leave();
      if (B) (B.todo = []), (B.idle = 0);
      lookups.length = 0;
      // Shaders asked for and not yet started are asked for again.
      for (const m of queued) { linked.delete(m); warmed.delete(m); }
      queued.clear();
      if (ctx && ctx.game && ctx.camera) C = Object.assign({ wait: SETTLE, idle: 0, settling: true, todo: [], model: null, three }, ctx);
    },
    prepare() {
      if (!C || api.off) return;
      look();
      try { work(); } catch (e) { console.warn('flight build-ahead skipped', e); api.leave(); }
    },
    leave() {
      if (!C) return;
      C = null;
      for (const m of queued) { linked.delete(m); warmed.delete(m); }
      queued.clear();
      lookups.length = 0;
      dropAhead();
    },
    busy: () => !!C && C.todo.length > 0,
  });
})(typeof window !== 'undefined' ? window : globalThis);
