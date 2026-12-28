/* global Dune2 */
/** Rigged, animated infantry built from the CC0 Quaternius soldier. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let THREE = null;
  let base = null;
  let clips = null;
  let mount = null;
  const templates = new Map();

  function prepare() {
    const g = D.FPAssets.soldier;
    const root = g.scene;
    root.updateMatrixWorld(true);
    const meshes = [];
    root.traverse((o) => o.isSkinnedMesh && meshes.push(o));

    // Merge every skinned part onto one shared skeleton: one draw call per soldier.
    const bones = [];
    const inverses = [];
    const index = new Map();
    const geos = [];
    for (const m of meshes) {
      if (m.parent && m.parent.name === 'Pistol') continue;
      const remap = m.skeleton.bones.map((b, i) => {
        if (!index.has(b)) {
          index.set(b, bones.length);
          bones.push(b);
          inverses.push(m.skeleton.boneInverses[i].clone());
        }
        return index.get(b);
      });
      const src = m.geometry;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', src.attributes.position.clone());
      geo.setAttribute('normal', src.attributes.normal.clone());
      const si = src.attributes.skinIndex;
      const sw = src.attributes.skinWeight;
      const n = si.count;
      const idx = new Uint16Array(n * 4);
      const wts = new Float32Array(n * 4);
      const part = new Float32Array(n);
      const slot = PARTS.indexOf(m.material.name);
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 4; k++) {
          idx[i * 4 + k] = remap[si.getComponent(i, k)];
          wts[i * 4 + k] = sw.getComponent(i, k);
        }
        part[i] = Math.max(0, slot);
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
      geo.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
      if (src.index) geo.setIndex(src.index.clone());
      geos.push(geo);
    }
    const merged = D.FPAssets.mergeGeometries(geos);
    const first = meshes.find((m) => m.parent.name !== 'Pistol');
    const parent = first.parent;
    const bind = first.bindMatrix.clone();
    for (const m of meshes) m.parent.remove(m);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.1 });
    const skinned = new THREE.SkinnedMesh(merged, mat);
    skinned.name = 'soldierBody';
    parent.add(skinned);
    skinned.bind(new THREE.Skeleton(bones, inverses), bind);
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    skinned.frustumCulled = false;

    // Measure the asset front from the head-to-hand line in the aiming pose.
    clips = {};
    for (const c of g.animations) clips[c.name] = c;
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(clips.Idle_Gun_Pointing).play();
    mixer.update(0.2);
    root.updateMatrixWorld(true);
    const chest = root.getObjectByName('Chest').getWorldPosition(new THREE.Vector3());
    const hand = root.getObjectByName('WristR').getWorldPosition(new THREE.Vector3());
    const wrist = root.getObjectByName('WristR');
    const handPos = hand.clone();
    const front = hand.sub(chest).setY(0).normalize();
    const ASSET_FRONT = Math.abs(front.z) > Math.abs(front.x) ? new THREE.Vector3(0, 0, Math.sign(front.z)) : new THREE.Vector3(Math.sign(front.x), 0, 0);

    // Mount a rifle in the right hand, aligned with the aiming direction.
    const rifle = new THREE.Group();
    rifle.name = 'rifle';
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 0.5, metalness: 0.6 });
    const parts = [
      [0.06, 0.1, 0.55, 0, 0, -0.05],
      [0.03, 0.03, 0.35, 0, 0.02, -0.48],
      [0.04, 0.14, 0.06, 0, -0.1, -0.12],
      [0.05, 0.12, 0.2, 0, -0.02, 0.3],
    ].map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z));
    const gm = new THREE.Mesh(D.FPAssets.mergeGeometries(parts), gunMat);
    gm.castShadow = true;
    rifle.add(gm);
    const world = new THREE.Matrix4().lookAt(handPos, handPos.clone().add(ASSET_FRONT), new THREE.Vector3(0, 1, 0));
    world.setPosition(handPos.clone().addScaledVector(ASSET_FRONT, 0.08).add(new THREE.Vector3(0, 0.04, 0)));
    const local = wrist.matrixWorld.clone().invert().multiply(world);
    local.decompose(rifle.position, rifle.quaternion, rifle.scale);
    wrist.add(rifle);
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    mount = new THREE.Quaternion().setFromUnitVectors(ASSET_FRONT, new THREE.Vector3(0, 0, -1));
    base = root;
  }

  const PARTS = ['Swat', 'Swat_Black', 'Black', 'Grey', 'DarkBrown', 'Skin', 'Visor'];

  function template(owner) {
    if (templates.has(owner)) return templates.get(owner);
    const hex = D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9';
    const house = new THREE.Color(hex);
    const C = (c) => new THREE.Color(c);
    const colors = [
      C('#a08860').lerp(house, 0.06), // uniform
      C('#5e5040').lerp(house, 0.15), // armor plates
      C('#1e1b18'),
      C('#4a4640'),
      C('#4a3a2a'),
      C('#9a7458'),
      house.clone().multiplyScalar(0.8), // visor carries the house color
    ];
    const t = D.FPAssets.SkeletonUtils.clone(base);
    const body = t.getObjectByName('soldierBody');
    const geo = body.geometry.clone();
    const part = geo.attributes.part;
    const col = new Float32Array(part.count * 3);
    for (let i = 0; i < part.count; i++) {
      const c = colors[part.getX(i)];
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    body.geometry = geo;
    templates.set(owner, t);
    return t;
  }

  D.FPSoldiers = {
    init(three) {
      THREE = three;
      prepare();
    },

    create(owner) {
      const holder = new THREE.Group();
      holder.name = 'soldier';
      const model = D.FPAssets.SkeletonUtils.clone(template(owner));
      model.quaternion.premultiply(mount);
      holder.add(model);
      const mixer = new THREE.AnimationMixer(model);
      const actions = {};
      for (const k of ['Idle_Gun', 'Idle_Gun_Pointing', 'Run', 'Run_Shoot', 'Walk']) {
        actions[k] = mixer.clipAction(clips[k]);
      }
      const s = { holder, model, mixer, actions, cur: null };
      D.FPSoldiers.play(s, 'Idle_Gun');
      mixer.update(Math.random() * 2);
      return s;
    },

    play(s, name) {
      if (s.cur === name) return;
      const next = s.actions[name];
      next.reset().play();
      if (s.cur) s.actions[s.cur].crossFadeTo(next, 0.25, false);
      s.cur = name;
    },

    update(s, dt, speed, aiming) {
      let name;
      if (speed > 0.3) name = aiming ? 'Run_Shoot' : 'Run';
      else if (speed > 0.05) name = 'Walk';
      else name = aiming ? 'Idle_Gun_Pointing' : 'Idle_Gun';
      D.FPSoldiers.play(s, name);
      // Match stride to ground speed (m/s).
      s.mixer.timeScale = speed > 0.3 ? Math.min(1.8, Math.max(0.7, speed / 5)) : speed > 0.05 ? Math.max(0.6, speed / 1.5) : 1;
      s.mixer.update(dt);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
