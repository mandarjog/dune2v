/* global Dune2 */
/** Loads the PBR texture sets, skies and horizon used by the first-person view. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const BASE = 'assets/fp/';
  const SETS = {
    sand: ['diff', 'nor'],
    rock: ['diff', 'nor', 'arm'],
    dsand: ['diff', 'nor'],
    gravel: ['diff', 'nor'],
    cliffwall: ['diff', 'nor'],
    drock: ['diff', 'nor', 'arm'],
    armor: ['diff', 'nor', 'arm'],
    steel: ['diff', 'nor', 'arm'],
    concrete: ['diff', 'nor', 'arm'],
    castwall: ['diff', 'nor', 'arm'],
    cladding: ['diff', 'nor', 'arm'],
    bldgcast: ['nor'], bldgwear: ['nor', 'arm'],
    worm: ['diff', 'nor'],
    ww1: ['diff', 'nor', 'arm'],
    ww1detail: ['nor'],
    ww1wear: ['nor', 'arm'],
    ww1mud: ['nor'],
    ww1strike: ['arm'],
    kitfold: ['nor'], kitcloth: ['arm'], kitwear: ['arm'],
  };

  function url(p) {
    return new URL(p, document.baseURI).href;
  }

  function addon(p) {
    return import(url('js/vendor/addons/' + p));
  }

  async function retry(fn) {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (e) {
        if (i >= 3) throw e;
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
      }
    }
  }

  D.FPAssets = {
    tex: {},
    skies: {},
    horizon: null,
    addons: null,

    async load(THREE) {
      const [composer, render, bloom, output, shader, gtao, gltf, skel, bgu] = await Promise.all([
        addon('postprocessing/EffectComposer.js'),
        addon('postprocessing/RenderPass.js'),
        addon('postprocessing/UnrealBloomPass.js'),
        addon('postprocessing/OutputPass.js'),
        addon('postprocessing/ShaderPass.js'),
        addon('postprocessing/GTAOPass.js'),
        addon('loaders/GLTFLoader.js'),
        addon('utils/SkeletonUtils.js'),
        addon('utils/BufferGeometryUtils.js'),
      ]);
      D.FPAssets.SkeletonUtils = skel;
      D.FPAssets.mergeGeometries = bgu.mergeGeometries;
      D.FPAssets.addons = {
        EffectComposer: composer.EffectComposer,
        RenderPass: render.RenderPass,
        UnrealBloomPass: bloom.UnrealBloomPass,
        OutputPass: output.OutputPass,
        ShaderPass: shader.ShaderPass,
        GTAOPass: gtao.GTAOPass,
      };
      const loader = new THREE.TextureLoader();
      const jobs = [];
      for (const [name, maps] of Object.entries(SETS)) {
        const set = (D.FPAssets.tex[name] = {});
        for (const m of maps) {
          jobs.push(
            retry(() => loader.loadAsync(url(name === 'cliffwall' ? 'assets/cmd/cliff_' + (m === 'nor' ? 'nor_gl' : m) + '.jpg' : BASE + name + '_' + m + '.jpg'))).then((t) => {
              t.wrapS = t.wrapT = THREE.RepeatWrapping;
              t.anisotropy = 8;
              t.colorSpace = m === 'diff' && name !== 'ww1' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              set[m] = t;
            })
          );
        }
      }
      for (const name of D.FPMood.names) {
        jobs.push(
          retry(() => loader.loadAsync(url(BASE + 'sky_' + name + '.jpg'))).then((t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = THREE.RepeatWrapping;
            t.generateMipmaps = false;
            t.minFilter = THREE.LinearFilter;
            D.FPAssets.skies[name] = t;
          })
        );
      }
      jobs.push(
        retry(() => loader.loadAsync(url(BASE + 'horizon.jpg'))).then((t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = THREE.MirroredRepeatWrapping;
          t.anisotropy = 4;
          D.FPAssets.horizon = t;
        })
      );
      // Packed flipbooks of simulated smoke and flame for js/fp/effects.js and js/fp/wreckfire.js.
      for (const name of ['smoke_wisps', 'fire_flames']) {
        jobs.push(
          retry(() => loader.loadAsync(url(BASE + name + '.jpg'))).then((t) => {
            t.colorSpace = THREE.NoColorSpace;
            D.FPAssets.tex[name] = t;
          })
        );
      }
      // Baked desert scrub for js/fp/scrub.js.
      const scrub = (D.FPAssets.tex.scrub = {});
      for (const m of ['diff', 'mask']) {
        jobs.push(
          retry(() => loader.loadAsync(url(BASE + 'scrub_' + m + '.jpg'))).then((t) => {
            t.colorSpace = m === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.anisotropy = 4;
            scrub[m] = t;
          })
        );
      }
      jobs.push(
        retry(() => new gltf.GLTFLoader().loadAsync(url(BASE + 'soldier_ww1.glb'))).then((g) => {
          D.FPAssets.soldier = g;
        })
      );
      await Promise.all(jobs);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
