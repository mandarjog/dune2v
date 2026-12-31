/* global Dune2 */
/**
 * Lets the GPU driver compile a frame's new shaders side by side.
 *
 * three.js links each program when its object is first drawn and waits for it there,
 * so the first frame of a view compiles its shaders one after another. For the first
 * frames after a change of view, the frame is walked once beforehand: every draw goes
 * only as far as choosing its program, which starts the link, and stops before waiting
 * for it. Shadow and override passes are covered this way, and exactly the programs the
 * real frame then uses are queued. Shader errors are still reported at first use.
 *
 * Afterwards, things that only turn up during play (tracks, scorch marks, soldiers,
 * sandworms) are prepared a little each frame and their shaders are started the same
 * way, so the driver has them ready before they are first seen. Then the vehicle models
 * the game is likely to need next are built, a little each frame.
 *
 * Buildings out of sight, ruins, pennants, the cabin, soldiers seen close up from the air,
 * wrecks in the tactical inset and the large pictures of storms are covered the same way.
 * In the ground view, the wrecks of nearby tanks, the ruins of damaged buildings and the
 * fittings of buildings going up are also worked out ahead, a little each frame.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const WALKS = 6; // the main view, its occlusion pass and its inset, over a couple of frames
  const STOP = { stop: true };
  const BUDGET = 2; // ms of building per frame
  const SETTLE = 4; // frames to let a new view draw first
  const AHEAD = 6; // most vehicle models built ahead on spec, some 5 MB each; those on order are needed anyway
  const LOOK = 45; // frames between looks for models to build ahead
  let builtAhead = 0;

  // Stand-ins kept for good, which also keeps their programs when the real ones are freed.
  const kept = {};
  let seed = 1;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }
  const wormsOn = () => !!(D.Worms && D.Worms.enabled && D.Worms.enabled() && D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.worm);

  /**
   * The vehicle model most likely to be asked for next in the ground view: one on order at
   * a factory, the driver's version of a nearby vehicle of ours, or the plain version of
   * the one we drive. Returns [type, owner, piloted] or null.
   */
  function nextModel(game, camera, ordered) {
    const M = D.FPModels, W = D.FPWW1, F = D.FPFrame;
    const want = (type, owner, p, sure) => (W.has(type) && (!M.hasUnit(type, owner, p) || (!p && D.FPNewModels && D.FPNewModels.owes(type, owner))) ? [type, owner, p, !!sure] : null);
    let found = null, best = Infinity;
    for (const b of game.buildings || []) {
      if (b.hp <= 0) continue;
      if (b.type === 'refinery' && b.buildProgress < 1 && (found = want('harvester', b.owner, false, true))) return found;
      for (const q of b.buildQueue || []) if ((found = want(q.type, b.owner, false, true))) return found;
    }
    if (ordered) return null;
    const cx = F.toMapX(camera.position.x), cy = F.toMapY(camera.position.z);
    for (const u of game.units) {
      if (!D.Pilot.canPilot(game, u)) continue;
      const d = u.pilot ? 0 : Math.hypot(u.x - cx, u.y - cy);
      if (d >= best) continue;
      const m = want(u.type, u.owner, !u.pilot);
      if (m) (found = m), (best = d);
    }
    return found;
  }

  const LARGE = 1 << 19; // pixels from which a picture is decoded off the main thread
  const PATIENCE = 240; // frames to wait for pictures still loading
  const LINK_WAITS = 30; // frames that uniform lookups give way to other links
  const FENCE_WAITS = 8; // frames in all that they give way to queued GPU work
  const isFoot = (u) => D.config.units[u.type] && D.config.units[u.type].kind === 'infantry';
  /** A soldier on the map, or one that a barracks standing or going up will turn out. */
  function footOf(game) {
    const u = game.units.find(isFoot);
    if (u) return u;
    for (const b of game.buildings || []) {
      const def = D.config.buildings && D.config.buildings[b.type];
      const type = b.hp > 0 && def && def.produces && def.produces.find((t) => isFoot({ type: t }));
      if (type) return { type, owner: b.owner };
    }
    return null;
  }

  const CHORE = 1.5; // ms of other work ahead per frame
  const CHORE_LOOK = 20; // frames between looks for such work
  const HULK_REACH = 300, RUIN_REACH = 320, DRESS_REACH = 320; // as in view.js, ruins.js and dress.js
  const RUINS = 6; // most damaged buildings made ready to fall

  /**
   * Work that can be done before it is needed in the ground view, most pressing first.
   * Each chore is a function that works for about `ms` and says whether it is done.
   */
  function chores(THREE, S, cam, done) {
    const out = [], game = S.game;
    const H = D.FPHulk, R = D.FPRuins, Dr = D.FPDress, M = D.FPModels;
    const add = (rank, fn, spec) => out.push({ rank, fn, spec });
    if (H && H.prepare && S.units) {
      for (const v of S.units.values()) {
        const u = v.u, o = v.obj;
        if (!u || v.driven || !o.visible || !o.userData.nation) continue;
        const d = Math.hypot(o.position.x - cam.x, o.position.z - cam.z);
        if (d > HULK_REACH || (D.FPTankKit && D.FPTankKit.waiting(o)) || H.ready(o, u.id)) continue;
        add(100 + (u.hpMax ? u.hp / u.hpMax : 1) * 400 + d, (ms) => !o.parent || !!(D.FPTankKit && D.FPTankKit.waiting(o)) || H.prepare(THREE, o, u.id, ms));
      }
    }
    if (S.buildings && (R || Dr)) {
      const hurt = [];
      for (const b of game.buildings || []) {
        const v = S.buildings.get(b.id);
        if (!v || !v.obj || b.type === 'concrete' || b.hp <= 0) continue;
        const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.z - cam.z);
        if (b.buildProgress < 1) {
          if (d < DRESS_REACH && Dr && Dr.prepare && !done.has(b)) add(b.buildProgress > 0.7 ? 50 : 500 + d, (ms) => (Dr.prepare(THREE, b, d, ms) ? (done.add(b), true) : false));
          continue;
        }
        if (!v.obj.visible || v.site) continue;
        // Wait for its fittings, which are part of what breaks.
        if (R && R.prepare && b.hp < b.hpMax * 0.75 && d < RUIN_REACH && (v.dress !== undefined || !Dr)) hurt.push({ v, rank: (b.hp / b.hpMax) * 400 + d * 0.5 });
        if (!v.marks && M && M.prepareNumbers && D.FPNumbers && d < D.FPNumbers.FAR + 150 && !done.has(v)) add(700 + d, (ms) => (M.prepareNumbers(b.type, b.owner, b.tileW, b.tileH, ms) ? (done.add(v), true) : false));
      }
      hurt.sort((a, b) => a.rank - b.rank);
      for (const { v, rank } of hurt.slice(0, RUINS)) add(rank, (ms) => !v.obj.parent || R.prepare(THREE, v, cam, ms));
    }
    if (D.FPForesee) D.FPForesee.chores(THREE, S, cam, add);
    return out.sort((a, b) => a.rank - b.rank);
  }

  /**
   * Decode a JPEG again off the main thread, the way up and in the colors WebGL would take
   * it from the image element. Sending that copy up costs a fraction of the element's.
   */
  function bitmapOf(THREE, t) {
    const img = t.image, w = img && img.naturalWidth, h = img && img.naturalHeight;
    if (!w || !h || w * h < LARGE || typeof createImageBitmap !== 'function' || typeof fetch !== 'function' || !/\.jpe?g$/i.test(img.src || '')) return null;
    if (t.format !== THREE.RGBAFormat || t.type !== THREE.UnsignedByteType || t.premultiplyAlpha || t.mipmaps.length || t.source.dataReady === undefined) return null;
    if (t.colorSpace !== THREE.NoColorSpace && t.colorSpace !== THREE.SRGBColorSpace) return null;
    return fetch(img.src).then((r) => (r.ok ? r.blob() : Promise.reject(r.status)))
      .then((b) => createImageBitmap(b, { imageOrientation: t.flipY ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((bm) => (bm.width === w && bm.height === h ? bm : (bm.close(), null)), () => null);
  }

  /** Rows [from, count] of the bands in which a picture of w by h pixels goes up. */
  function bands(w, h, most = LARGE) {
    const rows = Math.max(1, Math.floor(most / w)), out = [];
    for (let y = 0; y < h; y += rows) out.push([y, Math.min(rows, h - y)]);
    return out;
  }

  D.FPPrelink = {
    bitmapOf, bands,

    /** True while a frame is only being walked; one-shot render hooks should ignore it. */
    walking: false,

    /**
     * Returns a function to call when another view takes over. It may be given a group
     * whose hidden meshes are queued along with the rest, as they appear during play.
     */
    install(THREE, renderer) {
      if (!renderer.extensions.has('KHR_parallel_shader_compile')) return () => {};
      const render = renderer.render, draw = renderer.renderBufferDirect;
      let linked = null; // programs linked by the warm-up under way
      let passesDue = false, walking = false, left = 0, ahead = null, hooked = null;
      const seen = new WeakSet();
      let job = null, jobScene = null, wait = 0, queue = [], later = [], pending = [], maps = [], trials = [], again = null;
      let watchFor = null, making = null, rest = 0;
      let tending = null, todo = [], idle = 0, menDue = false, baking = false, bakeWait = 0, specRest = false; // work ahead in the ground view
      let side = null; // work for the tactical inset: { step, root, made }
      let held = 0, onGround = false, fence = null, fenceWaits = 0, fenceSpent = 0, heldAll = 0;
      let treads = null; // the tank whose running tracks are to be linked with the first walk
      let stones = false; // whether the sets of loose stones are to be linked with it too
      let rush = false; // the first warm-up goes before what those links left to do
      const rushMaps = [];
      const copies = new Map(); // decoded copies of queued pictures
      const lone = new WeakSet(); // pictures whose users are known
      let half = null; // such a picture part way up
      const apartMaps = [], apartSeen = new WeakSet(); // pictures queued by js/fp/tankahead.js
      let apartComing = 0, apartGen = 0, apartLinks = [];
      const apartSentList = [];
      /** Leave pictures not sent yet to the usual path, which must not wait for them. */
      function apartDrop() {
        apartGen++;
        apartComing = 0;
        for (const t of apartSentList.splice(0)) {
          const bm = copies.get(t);
          if (bm) { copies.delete(t); bm.close(); }
          if (!renderer.properties.get(t).__webglTexture) seen.delete(t);
          apartSeen.delete(t);
        }
        apartMaps.length = 0;
      }
      // In three r170, asking a program for its uniforms is the first step of a draw
      // that waits for the link, and no GL state has been touched before it.
      function hook(p) {
        const get = p.getUniforms;
        p.getUniforms = function () {
          if (walking) throw STOP;
          return get.call(this);
        };
      }
      function watch() {
        const all = renderer.info.programs;
        if (!all || all === hooked) return;
        hooked = all;
        all.forEach(hook);
        all.push = function (p) {
          hook(p);
          if (linked) linked.push(p);
          return Array.prototype.push.call(this, p);
        };
      }
      watch();

      function walkDraw(camera, scene, geometry, material, object, group) {
        try {
          draw.call(renderer, camera, scene, geometry, material, object, group);
        } catch (e) {
          if (e !== STOP) throw e;
        }
      }

      function walk(scene, camera) {
        watch();
        const again = [];
        for (const o of scene.children) if (o.isLight && o.shadow && o.shadow.needsUpdate) again.push(o.shadow);
        const sm = renderer.shadowMap, smAgain = sm.needsUpdate;
        walking = D.FPPrelink.walking = true;
        renderer.renderBufferDirect = walkDraw;
        try {
          render.call(renderer, scene, camera);
        } finally {
          walking = D.FPPrelink.walking = false;
          renderer.renderBufferDirect = draw;
          for (const s of again) s.needsUpdate = true;
          sm.needsUpdate = smAgain;
        }
        if (ahead && ahead.parent === scene && !scene.overrideMaterial) {
          const g = ahead;
          ahead = null;
          const made = (linked = []);
          try { renderer.compile(g, camera, scene); } finally { linked = null; }
          pending.push(...made);
        }
      }

      /** Walk only `roots`, shown in full, under the lights of `scene`. */
      function warm(scene, camera, roots, real) {
        const all = scene.children, only = [], undo = [];
        for (const o of all) if (o.isLight) only.push(o);
        for (const root of roots) {
          only.push(root);
          root.traverse((o) => {
            undo.push(o, o.visible, o.frustumCulled);
            o.visible = true;
            o.frustumCulled = false;
          });
        }
        const held = ahead;
        ahead = null;
        scene.children = only;
        // three.js reorders its list when a program is freed, so note each new one as it comes.
        const made = (linked = []);
        try {
          if (real) {
            if (half) fill(true);
            real();
          }
          else walk(scene, camera);
        } finally {
          linked = null;
          scene.children = all;
          ahead = held;
          for (let i = 0; i < undo.length; i += 3) (undo[i].visible = undo[i + 1]), (undo[i].frustumCulled = undo[i + 2]);
        }
        pending.push(...made);
        return made;
      }

      /**
       * Metal builds its pipeline at the first real draw with a program. Make that draw
       * now, clipped to nothing, so the frame that follows is untouched.
       */
      function rehearse(scene, camera, root) {
        const rt = renderer.getRenderTarget();
        if (!rt) return;
        const sm = renderer.shadowMap, auto = sm.autoUpdate, need = sm.needsUpdate, box = rt.scissor.clone(), on = rt.scissorTest;
        // Skinned shadows have a pipeline of their own. Only draw them where the frame
        // that follows redraws every shadow map in full.
        const redo = [];
        if ((root === kept.soldier || root.userData.shade) && auto) for (const o of scene.children) if (o.isLight && o.visible && o.castShadow) redo.push(o.shadow);
        const shade = redo.length > 0 && redo.every((h) => h.autoUpdate || h.needsUpdate);
        if (!shade) sm.autoUpdate = sm.needsUpdate = false;
        rt.scissor.set(0, 0, 0, 0);
        rt.scissorTest = true;
        renderer.setRenderTarget(rt);
        try {
          warm(scene, camera, [root], () => render.call(renderer, scene, camera));
        } finally {
          rt.scissor.copy(box);
          rt.scissorTest = on;
          renderer.setRenderTarget(rt);
          sm.autoUpdate = auto;
          sm.needsUpdate = need;
          if (shade) for (const h of redo) if (!h.autoUpdate) h.needsUpdate = true;
        }
      }

      const fresh = (t) => t && t.isTexture && !t.isRenderTargetTexture && t.version && t.image && !seen.has(t) && !renderer.properties.get(t).__webglTexture;

      function enqueue(t) {
        seen.add(t);
        const copy = bitmapOf(THREE, t);
        // Pictures are decoded off the main thread before they go up.
        if (copy) copy.then((bm) => { if (bm) copies.set(t, bm); maps.push(t); });
        else if (t.image.decode) t.image.decode().catch(() => {}).then(() => maps.push(t));
        else maps.push(t);
      }
      const fetchAhead = (t) => { if (fresh(t)) (lone.add(t), enqueue(t)); };

      function bind(t) {
        const gl = renderer.getContext(), st = renderer.state, tex = renderer.properties.get(t).__webglTexture;
        if (!tex) return null;
        st.activeTexture(gl.TEXTURE0);
        st.bindTexture(gl.TEXTURE_2D, tex, gl.TEXTURE0);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, t.unpackAlignment);
        return gl;
      }

      /** Send the next band of the picture under way, or all that is left of it. */
      function fill(all) {
        const H = half, gl = bind(H.t);
        if (gl) {
          do {
            const [y, n] = H.list[H.i++];
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, H.bm.width, n, gl.RGBA, gl.UNSIGNED_BYTE, H.bm.data || H.bm);
          } while (all && H.i < H.list.length);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
          if (H.i >= H.list.length && H.t.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
          renderer.state.unbindTexture();
          if (H.i < H.list.length) return;
        }
        if (H.bm.close && !H.own) H.bm.close();
        half = null;
      }

      /** Should anything draw with a picture part way up, finish it first. */
      function guardDraw(camera, scene, geometry, material, object, group) {
        if (half && half.apart) {
          const U = renderer.properties.get(material).uniforms || {}, t = half.t;
          if (material.map === t || material.normalMap === t || material.roughnessMap === t || material.aoMap === t || material.alphaMap === t) fill(true);
          else for (const k in U) if (U[k] && U[k].value === t) { fill(true); break; }
        }
        if (half && material.uniforms) {
          const U = material.uniforms;
          for (const k in U) if (U[k] && U[k].value === half.t) { fill(true); break; }
        }
        return draw.call(renderer, camera, scene, geometry, material, object, group);
      }

      function upload(t) {
        const bm = copies.get(t);
        if (!bm) return renderer.initTexture(t);
        copies.delete(t);
        if (renderer.properties.get(t).__webglTexture) return bm.close(); // drawn meanwhile
        if (Math.max(bm.width, bm.height) > renderer.capabilities.maxTextureSize) return (bm.close(), renderer.initTexture(t));
        // three.js sets the storage aside and we fill it from the copy.
        t.source.dataReady = false;
        try { renderer.initTexture(t); } finally { t.source.dataReady = true; }
        half = { t, bm, list: bands(bm.width, bm.height), i: 0 };
        fill(!lone.has(t));
      }

      /** Note the textures of `root` that are not on the GPU yet. */
      function gather(root) {
        root.traverse((o) => {
          const m = o.material;
          if (!m || !m.isMaterial) return;
          const U = renderer.properties.get(m).uniforms || {};
          const all = [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.alphaMap];
          for (const k in U) if (U[k]) all.push(U[k].value);
          for (const t of all) {
            if (!t || !t.isTexture || t.isRenderTargetTexture || !t.version || !t.image || seen.has(t) || renderer.properties.get(t).__webglTexture) continue;
            enqueue(t);
          }
        });
      }

      function stand(o, material) {
        const m = new THREE.Mesh(o.geometry, material || o.material);
        m.castShadow = o.castShadow;
        m.receiveShadow = o.receiveShadow;
        return m;
      }

      /** A stand-in for one instance of an instanced mesh. */
      function one(o) {
        const m = new THREE.InstancedMesh(o.geometry, o.material, 1);
        if (o.instanceColor) m.setColorAt(0, new THREE.Color(1, 1, 1));
        if (o.customDepthMaterial) m.customDepthMaterial = o.customDepthMaterial;
        m.castShadow = o.castShadow;
        m.receiveShadow = o.receiveShadow;
        return m;
      }

      /** One stand-in for each material the buildings on the map wear. */
      function* built(S) {
        if (!S.buildings) return;
        const done = new Set(), types = new Set(), hand = new Set();
        for (const b of S.game.buildings || []) {
          const v = S.buildings.get(b.id), key = b.type + ':' + b.owner;
          if (!v || !v.obj || v.site || types.has(key)) continue;
          types.add(key);
          const list = [];
          v.obj.traverse((o) => {
            const m = S.ground && D.FPHandover && D.FPHandover.sourceOf ? D.FPHandover.sourceOf(o.material) : o.material;
            if (!o.isMesh || o.isInstancedMesh || !m || !m.isMaterial || done.has(m)) return;
            done.add(m);
            const s = stand(o, S.air && D.AirRoofs && D.AirRoofs.skin && !v.airRoof ? D.AirRoofs.skin(THREE, m) : m);
            s.castShadow = false;
            if (m.isMeshBasicMaterial) m.needsUpdate = true;
            list.push(s);
            const h = S.ground && D.FPHandover && D.FPHandover.warmFit(THREE, o, hand);
            if (h) list.push(h);
          });
          for (const s of list) yield s;
        }
      }

      /** The photographs of storms, sent up before the weather turns. */
      function* skies() {
        const T = D.FPThunder, H = D.FPHaboob;
        let deck = !(T && T.deck), dust = !(H && H.textures);
        for (let i = 0; i < PATIENCE && !(deck && dust); i++) {
          const a = !deck && T.deck(), b = !dust && H.textures(THREE);
          if (a) (deck = true), fetchAhead(a);
          if (b) (dust = true), fetchAhead(b.body), fetchAhead(b.flow);
          if (!(deck && dust)) yield null;
        }
      }

      function* aloft(S) {
        const foot = S.game.units.find(isFoot);
        if (foot && D.AirMen && D.AirMen.standIn) {
          const m = D.AirMen.standIn(foot.owner);
          if (m && !m.visible) {
            const s = one(m);
            s.userData.shade = true;
            yield s;
          }
          if (D.AirFight) for (const o of D.AirFight.standIns(foot.owner).slice(1)) if (!o.visible) { const s = one(o); s.userData.shade = true; yield s; }
        } else if (D.AirFight) for (const o of D.AirFight.standIns('player')) if (!o.visible) { const s = one(o); s.userData.shade = true; yield s; }
        // Painted numbers first show when a flight comes down low over a tank.
        const crowd = D.CmdUnits && D.CmdUnits.group && D.CmdUnits.group();
        const nums = crowd && crowd.children && crowd.children.find((o) => o.name === 'numbers' && o.isInstancedMesh);
        if (nums && !nums.visible) yield one(nums);
        yield* built(S);
        yield* skies();
      }

      function* men(foot) {
        if (!D.FPSoldiers || !D.FPSoldiers.rig) return;
        if (!kept.soldier) kept.soldier = D.FPSoldiers.rig(foot.owner, foot.type).model;
        yield kept.soldier;
        if (!kept.far) {
          const body = kept.soldier.getObjectByName && kept.soldier.getObjectByName('soldierBody');
          const far = body && D.FPSoldierKit && D.FPSoldierKit.far && D.FPSoldierKit.far(body.material);
          kept.far = new THREE.Group();
          if (far) {
            const twin = body.clone();
            twin.material = far;
            twin.castShadow = false;
            kept.far.add(twin);
          }
          if (D.FPSoldiers.blob) kept.far.add(D.FPSoldiers.blob());
        }
        if (kept.far.children.length) yield kept.far;
        const h = D.FPHandover && D.FPHandover.warmMen(THREE, kept.soldier);
        if (h) yield h;
      }

      /** A stand-in for the hull of `v` with its tracks running, or null. */
      function treadOf(v, hull) {
        const was = hull.material, ran = v.running;
        if (ran && kept.run) return stand(hull, kept.run);
        v.running = null;
        D.FPWW1.run(v, 0.01, 0, 0.1);
        if (v.running) {
          if (kept.run) hull.material.dispose();
          else kept.run = hull.material;
          hull.material = was;
          v.running = ran || null;
          return stand(hull, kept.run);
        }
        if (ran) v.running = ran;
        return null;
      }

      /** The driver may set off at once, so the tracks link alongside the first frame. */
      function treadAhead(scene, camera) {
        const v = treads;
        treads = null;
        const lod = v.children[0], hull = lod && lod.levels && lod.levels[0] && lod.levels[0].object;
        if (!hull || v.running) return;
        const s = treadOf(v, hull);
        if (!s) return;
        const made = warm(scene, camera, [s]);
        rush = true;
        rushMaps.push(s);
        if (made.length) trials.push({ root: s, made });
      }

      /** The sight may call for a set of stones that was empty at entry. */
      function stonesAhead(scene, camera) {
        const g = scene.children.find((o) => o.name === 'groundScatter');
        if (!g) return;
        stones = false;
        const root = new THREE.Group();
        for (const o of g.children) if (o.isMesh && !o.isInstancedMesh && (!o.visible || !g.visible)) root.add(stand(o));
        if (!root.children.length) return;
        const made = warm(scene, camera, [root]);
        rush = true;
        rushMaps.push(root);
        if (made.length) trials.push({ root, made });
      }

      /** Everything a view may need later. Yields a root to warm, or nothing to wait a frame. */
      function* prepare(S) {
        const { fx, game } = S;
        if (S.air) return yield* aloft(S);
        const first = new THREE.Group();
        for (const o of fx.group.children) if (o.isMesh && !o.visible) first.add(stand(o));
        // Matches the scorch marks of effects.js, whose materials go when the view closes.
        if (!kept.scorch) {
          kept.scorch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 6, 6), new THREE.MeshBasicMaterial({ map: new THREE.Texture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
        }
        // Unlit materials keep the program of the view they were first drawn in unless told.
        kept.scorch.material.needsUpdate = true;
        first.add(kept.scorch);
        if (S.ahead) yield null;
        const B = S.ground && S.buildings && D.FPBuildSite;
        let siteLater = false;
        if (B && !S.ahead && B.prepareProbe) {
          try { siteLater = !B.prepareProbe(THREE, BUDGET); } catch (e) { /* probe() reports it */ }
        }
        if (B && !siteLater) { const s = B.probe(THREE); if (s) first.add(s); }
        if (S.ahead) yield null;
        const flags = S.ground && (S.scene || jobScene).children.find((o) => o.name === 'pennants');
        if (flags && flags.isInstancedMesh && !flags.visible) first.add(kept.flag || (kept.flag = one(flags)));
        if (S.ground) {
          // Lights of buildings out of sight: one of each kind, before any comes into view.
          const lit = new Set();
          for (const b of (S.buildings && game.buildings) || []) {
            const o = S.buildings.get(b.id);
            if (!o || !o.obj || o.site) continue;
            o.obj.traverse((c) => {
              const m = c.material;
              if (!c.isMesh || c.isInstancedMesh || !m || !m.isMeshBasicMaterial || lit.has(m)) return;
              lit.add(m);
              m.needsUpdate = true;
              const s = stand(c);
              s.castShadow = false;
              first.add(s);
            });
          }
        }
        const v = S.unit;
        // A tank dropped into mid-battle is often under way already.
        if (S.ahead) yield null;
        if (v && v.userData.nation && (!v.running || S.ground) && D.FPWW1.run) {
          const lod = v.children[0], hull = lod && lod.levels && lod.levels[0] && lod.levels[0].object;
          if (hull) {
            const t = treadOf(v, hull);
            if (t) first.add(t);
            if (S.ahead) yield null;
            if (D.FPScorch && D.FPWreckFire) first.add(stand(hull, kept.hulk || (kept.hulk = D.FPArmor.material({ char: true }))));
          }
        }
        if (S.ahead) yield null;
        if (v && S.ground && D.FPDetail) for (const s of D.FPDetail.warm(THREE, v, kept.run)) first.add(s);
        if (v && S.ground && D.FPHandover) for (const s of D.FPHandover.warm(THREE, v, kept.hulk)) first.add(s);
        yield first;
        if (siteLater) {
          // Left over from an early entry: built a little a frame, so that it holds up nothing else.
          try { for (let i = 0; i < PATIENCE && !B.prepareProbe(THREE, BUDGET); i++) yield null; } catch (e) { /* probe() reports it */ }
          const s = B.probe(THREE);
          if (s) yield s;
        }
        if (S.weather) yield S.weather;
        if (S.extra) yield S.extra;
        if (S.ground) {
          if (S.ahead) yield null;
          const foot = footOf(game);
          if (foot) yield* men(foot);
          else menDue = !!(D.FPSoldiers && D.FPSoldiers.rig);
          if (wormsOn() && D.FPWorm.prepare) {
            while (!D.FPWorm.prepare(THREE, BUDGET)) yield null;
            yield D.FPWorm.sample(THREE, S.terrain);
          }
          yield* built(S);
          if (S.cabin && v && v.userData.nation) {
            const nation = v.userData.nation;
            yield stand(S.cabin.mesh);
            S.cabin.load(nation).then((t) => own(() => fetchAhead(t)), () => {});
          }
          if (S.buildings && D.FPRuins && D.FPRuins.bed) {
            let bed = null;
            for (let i = 0; i < PATIENCE && !(bed = D.FPRuins.bed(THREE)); i++) yield null;
            if (bed) {
              if (!kept.bed) {
                const g = new THREE.BufferGeometry();
                for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(n * 3), n));
                g.setIndex([0, 1, 2]);
                kept.bed = new THREE.Mesh(g, bed);
                kept.bed.receiveShadow = true;
              }
              yield kept.bed;
            }
          }
          if (S.buildings) yield* skies();
        } else if (wormsOn() && D.CmdWorms && D.CmdWorms.prepare) {
          let o;
          while (!(o = D.CmdWorms.prepare(S.over, BUDGET))) yield null;
          yield o;
        }
      }

      function buildAhead(camera) {
        if (making) {
          if (own(() => D.FPModels.prepareUnit(making[0], making[1], making[2], BUDGET))) {
            if (!making[3]) builtAhead++;
            if (D.FPForesee && making[3]) { todo = []; idle = 0; }
            making = null;
          }
          return;
        }
        if (rest-- <= 0) {
          rest = LOOK;
          making = nextModel(watchFor, camera, builtAhead >= AHEAD);
          if (making && !making[2] && D.FPNewModels && D.FPNewModels.owes(making[0], making[1])) {
            D.FPNewModels.waive(making[0], making[1]);
            if (D.FPModels.hasUnit(making[0], making[1], false)) { if (!making[3]) builtAhead++; making = null; }
          }
          // A game begun without soldiers gets them ready once a barracks goes up.
          const foot = menDue && !job && footOf(watchFor);
          if (foot) (menDue = false), (job = men(foot));
        }
      }

      const tended = new WeakSet();
      /** One slice of other work ahead, in frames the model building leaves free. */
      function tend(camera) {
        if (baking) {
          if (D.FPTankEase && D.FPTankEase.bakesReady()) { baking = !own(() => D.FPTankEase.handOne(renderer, jobScene)); return; }
          if (bakeWait-- > 0) return;
          baking = !own(() => D.FPForesee.prepareBakes());
          if (baking) return;
        }
        if (making || (D.FPRuins && D.FPRuins.busy && D.FPRuins.busy())) return;
        // Work on spec gives way to anything more pressing that turns up.
        if (todo.length && todo[0].spec && --idle <= 0) {
          idle = CHORE_LOOK;
          const fresh = chores(THREE, tending, camera.position, tended);
          if (fresh.length && fresh[0].rank < todo[0].rank - 20) todo = fresh;
        }
        // Work on spec alone takes every other frame.
        if (todo.length && todo[0].spec && todo[0].rank >= D.FPForesee.SPEC && (specRest = !specRest)) return;
        if (!todo.length) {
          if (idle-- > 0) return;
          idle = CHORE_LOOK;
          todo = chores(THREE, tending, camera.position, tended);
          if (!todo.length) return;
        }
        const end = performance.now() + CHORE;
        own(() => {
          while (todo.length) {
            const left = end - performance.now();
            if (left <= 0) return;
            if (!todo[0].fn(left)) return;
            todo.shift();
          }
        });
      }
      function drop() {
        if (!tending) return;
        tending = null; todo = [];
        if (D.FPHulk && D.FPHulk.forget) D.FPHulk.forget();
        if (D.FPDress && D.FPDress.forget) D.FPDress.forget();
        if (D.FPForesee) D.FPForesee.forget();
        baking = false;
        if (D.FPNewModels) D.FPNewModels.rest();
      }

      function dropFence() {
        if (!fence) return;
        try { renderer.getContext().deleteSync(fence); } catch (e) { /* gone with the context */ }
        fence = null;
      }
      /** True while the GPU is still busy with what was queued before. Gives up after a few frames. */
      function queued() {
        // A GPU that is always behind must not hold up every lookup, or the first sight pays for them all.
        if (fenceSpent >= FENCE_WAITS) { dropFence(); return false; }
        try {
          const gl = renderer.getContext();
          if (!gl || !gl.fenceSync) return false;
          if (fence && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && ++fenceWaits < 4) return ++fenceSpent > 0;
          const had = !!fence;
          dropFence();
          fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETED, 0);
          fenceWaits = 0;
          if (!had) fenceSpent++;
          return !had;
        } catch (e) { fence = null; return false; }
      }

      /** Asking for uniforms waits for all that is queued, so the ground view waits for the other links. */
      function busy() {
        if (!onGround) return false;
        if (held >= LINK_WAITS || heldAll >= 2 * LINK_WAITS) return false;
        const all = renderer.info.programs;
        for (let i = all.length - 1; i >= 0; i--) if (all[i].program && !all[i].isReady()) { held++; heldAll++; dropFence(); return true; }
        held = 0;
        return queued();
      }

      function advance(scene, camera) {
        if (scene.overrideMaterial) {
          if (later.length) {
            const roots = later;
            later = [];
            again = { roots, made: warm(scene, camera, roots).concat(pending) };
          } else if (again && again.made.every((p) => !p.program || p.isReady())) {
            const a = again;
            again = null;
            if (a.made.length) rehearse(scene, camera, a.roots[0]);
          }
          return;
        }
        later = [];
        if (wait > 0) return void wait--;
        // Look up uniforms of finished programs now, one a frame, rather than at first sight.
        if (pending.length && (!pending[0].program || pending[0].isReady()) && !(D.FPTankAhead && D.FPTankAhead.linking()) && !busy()) {
          const p = pending.shift();
          if (held >= LINK_WAITS) held = 0;
          if (p.program) p.getUniforms();
        } else if (!pending.length && apartLinks.length && (!apartLinks[0].program || apartLinks[0].isReady()) && !busy()) {
          const p = apartLinks.shift();
          if (p.program) p.getUniforms();
        }
        if (half) return void fill(false);
        if (rush && !job) rush = false;
        if (!rush && rushMaps.length) for (const r of rushMaps.splice(0)) gather(r);
        if (!rush && maps.length) return void upload(maps.shift());
        // Uniforms are looked up one program a frame, above, before the draw that needs them all.
        if (!rush && trials.length && trials[0].made.every((p) => !p.program || (p.isReady() && !pending.includes(p)))) {
          const t = trials.shift();
          rehearse(scene, camera, t.root);
          if (t.root.userData.done) t.root.userData.done();
          return;
        }
        if (!job) return;
        const step = own(() => job.next());
        if (step.done) job = null;
        else if (step.value) {
          queue.push(step.value);
          rush = false;
          const made = warm(scene, camera, queue);
          gather(step.value);
          if (made.length) trials.push({ root: step.value, made });
          else if (step.value.userData.done) step.value.userData.done();
          // Only skinned meshes need a program of their own in the occlusion pass.
          later = queue.filter((o) => o === kept.soldier);
          queue = [];
        }
      }

      /** Whether wrecks already lie about, which the inset will show soon. */
      function wrecked(crowd) {
        const C = D.FP && D.FP.command, H = C && C.handles && C.handles(), list = H && H.remains;
        if (list && list.some((r) => r && r.v && !r.man)) return true;
        if (D.FPAftermath && D.FPAftermath.count && D.FPAftermath.count().wrecks > 0) return true;
        for (const o of crowd.children) if (o.isMesh && o.material && o.material.customProgramCacheKey && String(o.material.customProgramCacheKey()).startsWith('cmd-wreck')) return true;
        return false;
      }

      /** The inset draws wrecks with shaders of its own. Get those ready under its lights. */
      function aside(scene, camera) {
        const early = side.early && (left > 0 || wrecked(D.CmdUnits.group()));
        if (left > 0 || early || side.wait <= 0) side.early = false;
        if (!early && !side.soon && side.wait > 0) return void side.wait--;
        if (!side.root) {
          const list = own(() => D.CmdUnits.wreckSample());
          if (!list && early) return;
          if (!list) return void (side = side.again > 0 ? { wait: 1, root: null, made: null, again: side.again - 1 } : null);
          const root = (side.root = new THREE.Group());
          for (const o of list) {
            if (o.material.isMeshBasicMaterial) o.material.needsUpdate = true;
            root.add(one(o));
          }
          side.made = warm(scene, camera, [root]);
          if (early && left > 0) (rush = true), rushMaps.push(root);
          else gather(root);
          side.soon = early;
          if (!side.made.length) side = null;
        } else if (side.soon && side.made.some((p) => pending.includes(p))) {
          // The inset is about to show them: their uniforms go before the others.
          const p = side.made.find((q) => q.program && q.isReady() && pending.includes(q));
          if (p) {
            pending.splice(pending.indexOf(p), 1);
            p.getUniforms();
          } else if (side.made.every((q) => !q.program || !pending.includes(q))) side.soon = false;
        } else if (side.made.every((p) => !p.program || (p.isReady() && !pending.includes(p)))) {
          const root = side.root;
          side = null;
          rehearse(scene, camera, root);
        }
      }

      renderer.render = function (scene, camera) {
        if (left > 0 && scene.isScene && scene.fog) {
          left--;
          if (side && side.early && !side.root && scene !== jobScene && !scene.overrideMaterial && D.CmdUnits.group() && D.CmdUnits.group().parent === scene) {
            try { if (wrecked(D.CmdUnits.group())) aside(scene, camera); } catch (e) { side = null; }
          }
          else if (side && side.soon && side.root && scene !== jobScene && !scene.overrideMaterial && D.CmdUnits.group() && D.CmdUnits.group().parent === scene) {
            try { aside(scene, camera); } catch (e) { side = null; }
          }
          if (passesDue && onGround && scene === jobScene && D.FPTankEase) { passesDue = false; D.FPTankEase.passes(THREE, renderer, begin.ahead.pass); }
          walk(scene, camera);
          if (treads && scene === jobScene && !scene.overrideMaterial) {
            try { own(() => treadAhead(scene, camera)); } catch (e) { treads = null; /* the later warm-up tries again */ }
          }
          if (stones && scene === jobScene && !scene.overrideMaterial) {
            try { own(() => stonesAhead(scene, camera)); } catch (e) { stones = false; /* linked when first seen, as before */ }
          }
        } else if (scene === jobScene && (job || pending.length || later.length || maps.length || trials.length || again || half || rushMaps.length)) {
          try {
            advance(scene, camera);
          } catch (e) {
            job = null; // only an early start; the real thing still draws as before
            queue = []; later = []; pending = []; maps = []; trials = []; again = null; rush = false; rushMaps.length = 0;
            if (half) { half.t.needsUpdate = true; if (half.bm.close && !half.own) half.bm.close(); half = null; }
          }
        }
        else if (side && scene !== jobScene && scene.isScene && D.CmdUnits.group() && D.CmdUnits.group().parent === scene) {
          try {
            aside(scene, camera);
          } catch (e) {
            side = null;
          }
        }
        else if (watchFor && scene === jobScene && !scene.overrideMaterial) {
          if (apartLinks.length && (!apartLinks[0].program || apartLinks[0].isReady())) { const p = apartLinks.shift(); if (p.program) p.getUniforms(); }
          try {
            buildAhead(camera);
          } catch (e) {
            watchFor = making = null;
          }
        }
        if (tending && scene === jobScene && !scene.overrideMaterial && left <= 0) {
          try { tend(camera); } catch (e) { drop(); }
          if (tending && D.FPNewModels) D.FPNewModels.tend(THREE, tending, camera.position, !!making);
        }
        if (!half) return render.call(this, scene, camera);
        // Wet armor and walls reflect the storm deck through uniforms of their own.
        const wet = D.FPDrench && D.FPDrench.U && D.FPDrench.U.tDrDeck;
        if (wet && wet.value === half.t) { fill(true); return render.call(this, scene, camera); }
        const was = renderer.renderBufferDirect;
        renderer.renderBufferDirect = guardDraw;
        try { return render.call(this, scene, camera); } finally { renderer.renderBufferDirect = was; }
      };
      const begin = (group) => {
        if (D.AirAhead && D.AirAhead.settle) D.AirAhead.settle();
        if (D.FPTankAhead) D.FPTankAhead.settle();
        left = WALKS;
        passesDue = true;
        ahead = group || null;
        job = jobScene = watchFor = side = treads = null;
        stones = onGround = false;
        dropFence();
        drop(); menDue = false;
        if (half) fill(true);
        apartDrop();
        later = []; trials = []; again = null; held = heldAll = fenceSpent = 0; rush = false; rushMaps.length = 0;
      };
      /**
       * Prepare what the view drawing `scene` will need later on. S: { fx, game, weather,
       * extra } and either { ground: true, terrain, unit } or { over: command terrain }.
       */
      begin.later = (scene, S) => {
        jobScene = scene;
        job = prepare(S);
        treads = S.ground && S.unit && S.unit.userData.nation && D.FPWW1 && D.FPWW1.run && !S.unit.running ? S.unit : null;
        stones = onGround = !!S.ground;
        side = (S.ground || S.air) && S.buildings && D.CmdUnits && D.CmdUnits.wreckSample ? { wait: S.ground ? 3 : 12, root: null, made: null, again: S.ground ? 9 : 0, early: !!S.ground } : null;
        wait = S.air ? SETTLE * 2 : SETTLE; // a flight is busy dressing roofs at first
        watchFor = S.ground && D.FPModels && D.FPModels.prepareUnit && D.Pilot ? S.game : null;
        making = null;
        rest = 0;
        drop();
        tending = S.ground && S.units ? S : null;
        idle = CHORE_LOOK;
        baking = !!(tending && D.FPForesee);
        bakeWait = 8;
      };
      /** What js/fp/tankahead.js needs to prepare the ground view from another view. */
      const apart = (fn) => {
        const held = pending;
        pending = [];
        try { return fn(); } finally { pending = held; }
      };
      begin.ahead = {
        stand, one, kept,
        warm: (scene, camera, roots) => apart(() => warm(scene, camera, roots)),
        rehearse: (scene, camera, root) => apart(() => rehearse(scene, camera, root)),
        /** Queue the links of `obj` drawn on its own, as a pass does. */
        pass(obj, camera, target) {
          const made = (linked = []);
          const was = renderer.getRenderTarget(), auto = renderer.autoClear, sh = renderer.shadowMap.autoUpdate;
          watch();
          renderer.setRenderTarget(target);
          renderer.autoClear = false;
          renderer.shadowMap.autoUpdate = false;
          walking = D.FPPrelink.walking = true;
          renderer.renderBufferDirect = walkDraw;
          try { render.call(renderer, obj, camera); } finally {
            walking = D.FPPrelink.walking = false;
            renderer.renderBufferDirect = draw;
            linked = null;
            renderer.autoClear = auto;
            renderer.shadowMap.autoUpdate = sh;
            renderer.setRenderTarget(was);
          }
          return made;
        },
        later: (S) => prepare(S),
        fetch(t) {
          if (!fresh(t) || apartSeen.has(t)) return;
          apartSeen.add(t);
          apartSentList.push(t);
          seen.add(t);
          const gen = apartGen;
          const put = () => { if (gen !== apartGen) return; apartComing--; apartMaps.push(t); };
          apartComing++;
          const copy = bitmapOf(THREE, t);
          if (copy) copy.then((bm) => { if (gen !== apartGen) { if (bm) bm.close(); return; } if (bm) copies.set(t, bm); put(); });
          else if (t.image.decode) t.image.decode().catch(() => {}).then(put);
          else put();
        },
        sending: () => apartMaps.length > 0 || !!(half && half.apart),
        coming: () => apartComing > 0,
        send() {
          if (half) return fill(false);
          while (apartMaps.length) {
            const t = apartMaps.shift(), bm = copies.get(t);
            const at = apartSentList.indexOf(t);
            if (at >= 0) apartSentList.splice(at, 1);
            if (renderer.properties.get(t).__webglTexture) { if (bm) { copies.delete(t); bm.close(); } continue; }
            if (!bm) {
              const i = t.image;
              if (typeof ImageBitmap !== 'undefined' && i instanceof ImageBitmap && t.format === THREE.RGBAFormat && t.type === THREE.UnsignedByteType && !t.mipmaps.length &&
                i.width * i.height >= LARGE && Math.max(i.width, i.height) <= renderer.capabilities.maxTextureSize &&
                (t.colorSpace === THREE.NoColorSpace || t.colorSpace === THREE.SRGBColorSpace)) {
                t.source.dataReady = false;
                try { renderer.initTexture(t); } finally { t.source.dataReady = true; }
                half = { t, bm: i, list: bands(i.width, i.height, LARGE >> 2), i: 0, apart: true, own: true };
                return;
              }
              if (!t.isDataTexture || t.isData3DTexture || t.isDataArrayTexture || t.isCompressedTexture || t.flipY || t.premultiplyAlpha || t.mipmaps.length ||
                t.format !== THREE.RGBAFormat || t.type !== THREE.UnsignedByteType || !(i.data instanceof Uint8Array) || i.width * i.height < LARGE >> 1 || i.data.length !== i.width * i.height * 4) return renderer.initTexture(t);
              t.source.dataReady = false;
              try { renderer.initTexture(t); } finally { t.source.dataReady = true; }
              half = { t, bm: i, list: bands(i.width, i.height, LARGE >> 2), i: 0, apart: true };
              return;
            }
            copies.delete(t);
            if (Math.max(bm.width, bm.height) > renderer.capabilities.maxTextureSize) return (bm.close(), renderer.initTexture(t));
            t.source.dataReady = false;
            try { renderer.initTexture(t); } finally { t.source.dataReady = true; }
            half = { t, bm, list: bands(bm.width, bm.height, LARGE >> 2), i: 0, apart: true };
            return;
          }
        },
        settle() { if (half) fill(true); },
        hand(links) {
          if (half) fill(true);
          if (links) apartLinks = links.slice();
          apartDrop();
        },
      };
      return begin;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
