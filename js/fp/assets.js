/* global Dune2 */
/** Loads the PBR texture sets and sky used by the first-person view. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const BASE = 'assets/fp/';
  const SETS = {
    sand: ['diff', 'nor', 'arm'],
    rock: ['diff', 'nor', 'arm'],
    cliff: ['diff', 'nor', 'arm'],
    ground: ['diff', 'nor'],
    armor: ['diff', 'nor', 'arm'],
    steel: ['diff', 'nor', 'arm'],
    concrete: ['diff', 'nor', 'arm'],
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

  /** Sun direction from the brightest pixel of an equirect HDR. */
  function findSun(THREE, tex) {
    const { data, width, height } = tex.image;
    const half = data instanceof Uint16Array;
    const read = half ? (i) => THREE.DataUtils.fromHalfFloat(data[i]) : (i) => data[i];
    let best = -1;
    let bi = 0;
    for (let y = 0; y < height / 2; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const l = read(i) + read(i + 1) + read(i + 2);
        if (l > best) {
          best = l;
          bi = y * width + x;
        }
      }
    }
    const u = ((bi % width) + 0.5) / width;
    const v = 1 - (Math.floor(bi / width) + 0.5) / height;
    // Inverse of three's equirectUv: u = atan(z, x) / 2pi + 0.5, v = asin(y) / pi + 0.5.
    const phi = (u - 0.5) * Math.PI * 2;
    const el = (v - 0.5) * Math.PI;
    return new THREE.Vector3(Math.cos(el) * Math.cos(phi), Math.sin(el), Math.cos(el) * Math.sin(phi)).normalize();
  }

  D.FPAssets = {
    tex: {},
    sky: null,
    sunDir: null,
    addons: null,

    async load(THREE) {
      const [composer, render, bloom, output, shader, gtao, rgbe, gltf, skel, bgu] = await Promise.all([
        addon('postprocessing/EffectComposer.js'),
        addon('postprocessing/RenderPass.js'),
        addon('postprocessing/UnrealBloomPass.js'),
        addon('postprocessing/OutputPass.js'),
        addon('postprocessing/ShaderPass.js'),
        addon('postprocessing/GTAOPass.js'),
        addon('loaders/RGBELoader.js'),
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
            retry(() => loader.loadAsync(url(BASE + name + '_' + m + '.jpg'))).then((t) => {
              t.wrapS = t.wrapT = THREE.RepeatWrapping;
              t.anisotropy = 8;
              t.colorSpace = m === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              set[m] = t;
            })
          );
        }
      }
      jobs.push(
        retry(() => new rgbe.RGBELoader().loadAsync(url(BASE + 'sky.hdr'))).then((t) => {
          t.mapping = THREE.EquirectangularReflectionMapping;
          D.FPAssets.sky = t;
          D.FPAssets.sunDir = findSun(THREE, t);
          // Clamp the sun disc: the directional light supplies direct sunlight.
          const data = t.image.data;
          const half = data instanceof Uint16Array;
          const cap = 3;
          const capH = THREE.DataUtils.toHalfFloat(cap);
          for (let i = 0; i < data.length; i++) {
            if (half) {
              if (THREE.DataUtils.fromHalfFloat(data[i]) > cap) data[i] = capH;
            } else if (data[i] > cap) data[i] = cap;
          }
          t.needsUpdate = true;
        })
      );
      jobs.push(
        retry(() => new gltf.GLTFLoader().loadAsync(url(BASE + 'soldier.glb'))).then((g) => {
          D.FPAssets.soldier = g;
        })
      );
      await Promise.all(jobs);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
