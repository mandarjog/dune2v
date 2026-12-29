'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'shadows.js'));

const D = globalThis.Dune2;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
});

/** A camera at the origin looking down -z, with the sun high in the +x sky. */
function rig() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1.2, 0.15, 4000);
  camera.position.set(0, 3, 0);
  camera.updateMatrixWorld();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -80; sc.right = sc.top = 80; sc.near = 10; sc.far = 500;
  sc.updateProjectionMatrix();
  sun.position.set(1, 1, 0).normalize().multiplyScalar(250);
  scene.add(sun, sun.target);
  const near = D.FPShadows.create(THREE, scene, camera, sun);
  const drawn = new Map();
  const sm = {
    enabled: true, autoUpdate: true, type: THREE.PCFSoftShadowMap,
    render(lights, root) {
      if (!this.autoUpdate) return;
      for (const l of lights) {
        l.shadow.updateMatrices(l);
        const got = [];
        root.traverseVisible((o) => { if (o.isMesh && o.castShadow && (!o.frustumCulled || l.shadow.getFrustum().intersectsObject(o))) got.push(o.name); });
        drawn.set(l, got);
        l.shadow.needsUpdate = false;
      }
    },
  };
  const composer = { renderer: { shadowMap: sm }, render: () => { scene.updateMatrixWorld(); sm.render([sun, near.light], scene, camera); } };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2));
  const ground = { mesh, heightAt: () => 0 };
  const add = (name, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    m.name = name; m.castShadow = true; m.position.set(x, y, z);
    scene.add(m);
    return m;
  };
  return { scene, camera, sun, near, sm, drawn, add, draw: () => { drawn.clear(); near.render(composer, 0.016, ground); return { wide: drawn.get(sun) || [], fine: drawn.get(near.light) || [] }; } };
}

describe('ground view shadow casters', () => {
  it('keeps casters whose shadow reaches the view and drops the rest', () => {
    const r = rig();
    r.add('ahead', 0, 1, -60);
    r.add('behind', 0, 1, 40);
    r.add('beside', 40, 20, -30); // outside the view, but its shadow falls into it
    r.add('away', -60, 1, -10);
    r.add('free', 0, 1, 40).frustumCulled = false;
    assert.deepEqual(r.draw().wide, ['ahead', 'beside', 'free']);
  });

  it('leaves casters inside the core of the near map out of the wide map', () => {
    const r = rig();
    r.add('core', 0, 1, -13);
    assert.deepEqual(r.draw(), { wide: [], fine: ['core'] });
  });

  it('does not touch other renders of the scene', () => {
    const r = rig();
    r.add('behind', 0, 1, 40);
    r.draw();
    r.drawn.clear();
    r.sm.render([r.sun], r.scene, r.camera);
    assert.deepEqual(r.drawn.get(r.sun), ['behind']);
  });
});
