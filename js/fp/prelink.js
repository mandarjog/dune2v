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
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const WALKS = 6; // the main view, its occlusion pass and its inset, over a couple of frames
  const STOP = { stop: true };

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

      renderer.render = function (scene, camera) {
        if (left > 0 && scene.isScene && scene.fog) {
          left--;
          walk(scene, camera);
        }
        return render.call(this, scene, camera);
      };
      return (group) => {
        left = WALKS;
        ahead = group || null;
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
