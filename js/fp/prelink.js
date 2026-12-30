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
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const WALKS = 6; // the main view, its occlusion pass and its inset, over a couple of frames
  const STOP = { stop: true };
  const BUDGET = 2; // ms of building per frame
  const SETTLE = 4; // frames to let a new view draw first
  const AHEAD = 6; // most vehicle models built ahead, some 5 MB each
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
  function nextModel(game, camera) {
    const M = D.FPModels, W = D.FPWW1, F = D.FPFrame;
    const want = (type, owner, p) => (W.has(type) && !M.hasUnit(type, owner, p) ? [type, owner, p] : null);
    let found = null, best = Infinity;
    for (const b of game.buildings || []) {
      if (b.hp <= 0) continue;
      if (b.type === 'refinery' && b.buildProgress < 1 && (found = want('harvester', b.owner, false))) return found;
      for (const q of b.buildQueue || []) if ((found = want(q.type, b.owner, false))) return found;
    }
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

  D.FPPrelink = {
    /** True while a frame is only being walked; one-shot render hooks should ignore it. */
    walking: false,

    /**
     * Returns a function to call when another view takes over. It may be given a group
     * whose hidden meshes are queued along with the rest, as they appear during play.
     */
    install(THREE, renderer) {
      if (!renderer.extensions.has('KHR_parallel_shader_compile')) return () => {};
      const render = renderer.render, draw = renderer.renderBufferDirect;
      let walking = false, left = 0, ahead = null, hooked = null;
      const seen = new WeakSet();
      let job = null, jobScene = null, wait = 0, queue = [], later = [], pending = [], maps = [], trials = [], again = null;
      let watchFor = null, making = null, rest = 0;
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
          renderer.compile(g, camera, scene);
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
        const before = renderer.info.programs.length, held = ahead;
        ahead = null;
        scene.children = only;
        const made = [];
        try {
          if (real) real();
          else walk(scene, camera);
        } finally {
          scene.children = all;
          ahead = held;
          for (let i = 0; i < undo.length; i += 3) (undo[i].visible = undo[i + 1]), (undo[i].frustumCulled = undo[i + 2]);
        }
        for (let i = before; i < renderer.info.programs.length; i++) made.push(renderer.info.programs[i]);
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
        if (root === kept.soldier && auto) for (const o of scene.children) if (o.isLight && o.visible && o.castShadow) redo.push(o.shadow);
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
            seen.add(t);
            // Pictures are decoded off the main thread before they go up.
            if (t.image.decode) t.image.decode().catch(() => {}).then(() => maps.push(t));
            else maps.push(t);
          }
        });
      }

      function stand(o, material) {
        const m = new THREE.Mesh(o.geometry, material || o.material);
        m.castShadow = o.castShadow;
        m.receiveShadow = o.receiveShadow;
        return m;
      }

      /** Everything a view may need later. Yields a root to warm, or nothing to wait a frame. */
      function* prepare(S) {
        const { fx, game } = S;
        const first = new THREE.Group();
        for (const o of fx.group.children) if (o.isMesh && !o.visible) first.add(stand(o));
        // Matches the scorch marks of effects.js, whose materials go when the view closes.
        if (!kept.scorch) {
          kept.scorch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 6, 6), new THREE.MeshBasicMaterial({ map: new THREE.Texture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
        }
        first.add(kept.scorch);
        const v = S.unit;
        if (v && v.userData.nation && !v.running && D.FPWW1.run) {
          const lod = v.children[0], hull = lod && lod.levels && lod.levels[0] && lod.levels[0].object;
          if (hull) {
            const was = hull.material;
            D.FPWW1.run(v, 0.01, 0, 0.1);
            if (v.running) {
              if (kept.run) hull.material.dispose();
              else kept.run = hull.material;
              hull.material = was;
              v.running = null;
              first.add(stand(hull, kept.run));
            }
            if (D.FPScorch && D.FPWreckFire) first.add(stand(hull, kept.hulk || (kept.hulk = D.FPArmor.material({ char: true }))));
          }
        }
        yield first;
        if (S.weather) yield S.weather;
        if (S.extra) yield S.extra;
        if (S.ground) {
          const foot = game.units.find((u) => D.config.units[u.type] && D.config.units[u.type].kind === 'infantry');
          if (foot && D.FPSoldiers && D.FPSoldiers.rig) {
            if (!kept.soldier) kept.soldier = D.FPSoldiers.rig(foot.owner, foot.type).model;
            yield kept.soldier;
          }
          if (wormsOn() && D.FPWorm.prepare) {
            while (!D.FPWorm.prepare(THREE, BUDGET)) yield null;
            yield D.FPWorm.sample(THREE, S.terrain);
          }
        } else if (wormsOn() && D.CmdWorms && D.CmdWorms.prepare) {
          let o;
          while (!(o = D.CmdWorms.prepare(S.over, BUDGET))) yield null;
          yield o;
        }
      }

      function buildAhead(camera) {
        if (making) {
          if (own(() => D.FPModels.prepareUnit(making[0], making[1], making[2], BUDGET))) (making = null), builtAhead++;
          return;
        }
        if (builtAhead >= AHEAD) watchFor = null;
        else if (rest-- <= 0) {
          rest = LOOK;
          making = nextModel(watchFor, camera);
        }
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
        if (pending.length && (!pending[0].program || pending[0].isReady())) {
          const p = pending.shift();
          if (p.program) p.getUniforms();
        }
        if (maps.length) return void renderer.initTexture(maps.shift());
        if (trials.length && trials[0].made.every((p) => !p.program || p.isReady())) {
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
          const made = warm(scene, camera, queue);
          gather(step.value);
          if (made.length) trials.push({ root: step.value, made });
          else if (step.value.userData.done) step.value.userData.done();
          // Only skinned meshes need a program of their own in the occlusion pass.
          later = queue.filter((o) => o === kept.soldier);
          queue = [];
        }
      }

      renderer.render = function (scene, camera) {
        if (left > 0 && scene.isScene && scene.fog) {
          left--;
          walk(scene, camera);
        } else if (scene === jobScene && (job || pending.length || later.length || maps.length || trials.length || again)) {
          try {
            advance(scene, camera);
          } catch (e) {
            job = null; // only an early start; the real thing still draws as before
            queue = []; later = []; pending = []; maps = []; trials = []; again = null;
          }
        }
        else if (watchFor && scene === jobScene && !scene.overrideMaterial) {
          try {
            buildAhead(camera);
          } catch (e) {
            watchFor = making = null;
          }
        }
        return render.call(this, scene, camera);
      };
      const begin = (group) => {
        left = WALKS;
        ahead = group || null;
        job = jobScene = watchFor = null;
        later = []; trials = []; again = null;
      };
      /**
       * Prepare what the view drawing `scene` will need later on. S: { fx, game, weather,
       * extra } and either { ground: true, terrain, unit } or { over: command terrain }.
       */
      begin.later = (scene, S) => {
        jobScene = scene;
        job = prepare(S);
        wait = SETTLE;
        watchFor = S.ground && D.FPModels && D.FPModels.prepareUnit && D.Pilot ? S.game : null;
        making = null;
        rest = 0;
      };
      return begin;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
