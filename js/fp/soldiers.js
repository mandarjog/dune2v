/* global Dune2 */
/**
 * Rigged, animated First World War infantry. One soldier model is redressed
 * for each nation with its own uniform colors, steel helmet and rifle.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let THREE = null;
  let base = null;
  let geo = null;
  let srcMat = null;
  let clips = null;
  const rest = {};
  const templates = new Map();
  const shared = {};

  const LOOP = ['rifle-idle', 'rifle-fire', 'rifle-reload', 'rifle-walk', 'rifle-run'];
  const DEATHS = ['death-a', 'death-d'];
  let fallen = 0;

  const UNIFORM = {
    // Doughboy olive drab, M1917 helmet, Springfield.
    usa: { cloth: '#6a6046', helmet: '#4e4a38', pack: '#645e48', boots: 0, kind: 'brodie', rifle: 1.1 },
    // Feldgrau, Stahlhelm, tall boots, Gewehr 98.
    ger: { cloth: '#5c6058', helmet: '#4b4e48', pack: '#5a4632', boots: 1, kind: 'stahl', rifle: 1.25 },
    // Khaki serge, Brodie helmet, Lee-Enfield.
    uk: { cloth: '#72624a', helmet: '#55524a', pack: '#726850', boots: 0, kind: 'brodie', rifle: 1.13 },
  };

  // ---------- body ----------

  /** Strip the source helmet and tag each vertex with the region it belongs to. */
  function prepareBody(src) {
    const g = new THREE.BufferGeometry();
    const n = src.attributes.position.count;
    for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
      const a = src.attributes[k];
      const arr = k === 'skinIndex' ? new Uint16Array(n * 4) : new Float32Array(n * a.itemSize);
      for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
      g.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
    }
    const p = g.attributes.position.array;
    const head = rest.Head;
    const isHelmet = (i) => {
      const x = Math.abs(p[i * 3]), y = p[i * 3 + 1], z = p[i * 3 + 2] - head.z;
      return y > 1.65 || (y > 1.555 && (x > 0.1 || z > 0.14)) || (y > 1.565 && z < -0.1) || (y > 1.61 && x > 0.097);
    };
    const idx = [];
    const I = src.index.array;
    for (let i = 0; i < I.length; i += 3) if (!isHelmet(I[i]) && !isHelmet(I[i + 1]) && !isHelmet(I[i + 2])) idx.push(I[i], I[i + 1], I[i + 2]);
    g.setIndex(idx);
    // region: x = may be skin (face or hands), z = backpack, w = upper arm.
    const reg = new Float32Array(n * 4);
    const v = new THREE.Vector3();
    const si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
    const arm = shared.armBones;
    for (let i = 0; i < n; i++) {
      v.fromArray(p, i * 3);
      let hand = 0, upper = 0;
      for (let c = 0; c < 4; c++) {
        if (arm.hands.has(si[i * 4 + c])) hand += sw[i * 4 + c];
        if (arm.upper === si[i * 4 + c]) upper += sw[i * 4 + c];
      }
      const face = v.y > 1.47;
      reg[i * 4] = face || hand > 0.3 ? 1 : 0;
      reg[i * 4 + 1] = 0;
      reg[i * 4 + 2] = v.z < -0.12 ? 1 : 0;
      reg[i * 4 + 3] = upper > 0.6 ? 1 : 0;
    }
    g.setAttribute('region', new THREE.BufferAttribute(reg, 4));
    g.computeBoundingSphere();
    g.boundingSphere.radius = 2;
    return g;
  }

  function bodyMaterial(U, house) {
    const m = new THREE.MeshStandardMaterial({ map: srcMat.map, normalMap: srcMat.normalMap, roughnessMap: srcMat.roughnessMap, roughness: 1.1, metalness: 0, side: THREE.DoubleSide });
    const uni = { uCloth: { value: new THREE.Color(U.cloth) }, uPack: { value: new THREE.Color(U.pack) }, uBand: { value: house.clone().lerp(new THREE.Color('#6a5e4c'), 0.3) }, uBoots: { value: U.boots } };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 region; varying vec4 vR; varying vec3 vRest;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = region; vRest = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vR; varying vec3 vRest; uniform vec3 uCloth; uniform vec3 uPack; uniform vec3 uBand; uniform float uBoots;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 c = diffuseColor.rgb;
          float lum = dot(c, vec3(0.3, 0.59, 0.11));
          float skin = step(0.5, vR.x) * smoothstep(1.25, 1.6, c.r / max(c.g, 0.002));
          skin = max(skin, step(0.5, vR.x) * step(vRest.y, 1.4));
          vec3 tint = mix(uCloth, uPack, vR.z);
          vec3 o = tint * 0.8 * pow(clamp(lum / 0.13, 0.2, 2.4), 1.25);
          o = mix(o, c * 0.65, 0.12);
          float boot = max(1.0 - step(0.1, vRest.y), uBoots * (1.0 - step(0.44, vRest.y)));
          o = mix(o, vec3(0.05, 0.035, 0.025) * clamp(lum / 0.12, 0.6, 2.0) * mix(1.3, 0.6, uBoots), boot);
          float band = step(0.5, vR.w) * step(0.22, vRest.x) * step(abs(vRest.y - 1.27), 0.03);
          o = mix(o, uBand * clamp(lum / 0.13, 0.5, 1.6), band);
          o = mix(o, mix(vec3(lum), c, 0.75) * vec3(0.72, 0.66, 0.62), skin);
          // Earth on the legs.
          float dirt = (1.0 - smoothstep(0.05, 0.7, vRest.y + (lum - 0.13) * 2.0)) * 0.55;
          diffuseColor.rgb = mix(o, vec3(0.3, 0.22, 0.14), dirt);`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(roughnessFactor, 0.6, boot * uBoots), 0.5, 1.0);');
    };
    m.customProgramCacheKey = () => 'ww1-soldier';
    return m;
  }

  // ---------- rigid kit ----------

  function painted(parts) {
    const geos = parts.map(([g, hex, x, y, z, rx, ry, rz]) => {
      const q = g.index ? g.toNonIndexed() : g;
      q.deleteAttribute('uv');
      q.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x || 0, y || 0, z || 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(1, 1, 1)));
      const c = new THREE.Color(hex);
      const n = q.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      q.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return q;
    });
    return D.FPAssets.mergeGeometries(geos);
  }
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const Z = (r, r2, l, s) => new THREE.CylinderGeometry(r, r2, l, s || 8).rotateX(-Math.PI / 2); // r at -z

  /** Helmet in head-local space: origin at the head joint, +z forward in the asset. */
  function helmet(U) {
    const c = U.helmet;
    let g;
    if (U.kind === 'brodie') {
      g = new THREE.LatheGeometry([[0.165, 0.075], [0.163, 0.082], [0.108, 0.1], [0.104, 0.125], [0.086, 0.155], [0.05, 0.177], [0.001, 0.185]].map((p) => new THREE.Vector2(p[0], p[1])), 22);
      g.scale(1, 1, 1.08);
    } else {
      g = new THREE.LatheGeometry([[0.142, 0.02], [0.134, 0.05], [0.116, 0.09], [0.114, 0.125], [0.098, 0.16], [0.06, 0.185], [0.001, 0.193]].map((p) => new THREE.Vector2(p[0], p[1])), 24);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const f = z / (Math.hypot(x, z) || 1);
        // The skirt rises to a short visor over the brow.
        const k = THREE.MathUtils.smoothstep(f, 0.25, 0.8);
        const lowY = y < 0.1 ? 0.1 - (0.1 - y) * (1 - k * 0.85) : y;
        const s = y < 0.1 ? 1 - k * 0.12 : 1;
        p.setXYZ(i, x * s * 0.95, lowY + 0.01, z * s * 1.1 - 0.005);
      }
      g.computeVertexNormals();
    }
    const inner = new THREE.SphereGeometry(0.1, 12, 8).scale(0.9, 1, 1.05);
    return painted([[g, c, 0, 0, 0.01], [inner, '#2a2018', 0, 0.07, 0.01], [new THREE.TorusGeometry(0.078, 0.005, 4, 10, Math.PI), '#2e2218', 0, 0.08, 0.02, 0, 0, Math.PI]]);
  }

  /** Rifle in asset space pointing +z, origin at the trigger hand. */
  function rifle(U, kind) {
    const wood = '#4a3222', steel = '#2c2b2a';
    const L = U.rifle - 0.32;
    const parts = [
      [new THREE.CylinderGeometry(0.035, 0.065, 0.26, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2).scale(0.5, 1.2, 1), wood, 0, 0.0, -0.2, 0.1],
      [B(0.036, 0.05, 0.14), wood, 0, 0.02, -0.04, 0.2],
      [new THREE.CylinderGeometry(0.02, 0.03, L * 0.8, 8).rotateX(Math.PI / 2).scale(0.8, 1.1, 1), wood, 0, 0.045, L * 0.4],
      [Z(0.013, 0.016, L, 8).rotateY(Math.PI), steel, 0, 0.07, L / 2],
      [Z(0.02, 0.02, 0.18).rotateY(Math.PI), steel, 0, 0.07, 0.06],
      [B(0.05, 0.012, 0.012), steel, -0.04, 0.075, 0.02],
      [B(0.05, 0.06, 0.02), steel, 0, 0.055, L * 0.72],
      [B(0.005, 0.022, 0.28), '#55544f', 0, 0.05, L + 0.12],
    ];
    if (kind === 'trooper') {
      // Oversized anti-tank rifle on a folded bipod, after the Tankgewehr of 1918.
      parts.length = 2;
      parts.push(
        [new THREE.CylinderGeometry(0.022, 0.03, 0.5, 8).rotateX(Math.PI / 2), wood, 0, 0.045, 0.25],
        [Z(0.017, 0.026, 1.15, 8).rotateY(Math.PI), steel, 0, 0.075, 0.6],
        [Z(0.028, 0.028, 0.28).rotateY(Math.PI), steel, 0, 0.075, 0.08],
        [B(0.03, 0.1, 0.045), steel, 0, -0.04, -0.02, -0.3],
        [B(0.07, 0.014, 0.014), steel, -0.05, 0.08, 0.02],
        [B(0.05, 0.06, 0.03), steel, 0, 0.065, 0.9], [B(0.012, 0.012, 0.3), steel, 0.028, 0.055, 0.76], [B(0.012, 0.012, 0.3), steel, -0.028, 0.055, 0.76]
      );
    }
    return painted(parts);
  }

  // ---------- posing ----------

  /** Turn a bone so that the direction from it to `child` points at `target` (world space). */
  function aimBone(bone, child, target) {
    const a = bone.getWorldPosition(new THREE.Vector3());
    const from = child.getWorldPosition(new THREE.Vector3()).sub(a).normalize();
    const to = target.clone().sub(a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(from, to);
    const wq = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
    const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.copy(pq.multiply(wq));
    bone.updateMatrixWorld(true);
  }

  /** Two-bone IK keeping the elbow on its current side. */
  function reach(up, lo, hand, target, pole) {
    const S = up.getWorldPosition(new THREE.Vector3());
    const E = lo.getWorldPosition(new THREE.Vector3());
    const H = hand.getWorldPosition(new THREE.Vector3());
    const l1 = S.distanceTo(E), l2 = E.distanceTo(H);
    const d = target.clone().sub(S);
    const len = Math.min(d.length(), (l1 + l2) * 0.995);
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = (pole || E.clone().sub(S)).clone();
    side.addScaledVector(d, -side.dot(d)).normalize();
    aimBone(up, lo, S.clone().addScaledVector(d, along).addScaledVector(side, h));
    aimBone(lo, hand, S.clone().addScaledVector(d, len));
  }

  const GRIP = 0.3; // distance between the hands along the rifle

  /**
   * Resample a clip with both hands fixed to the rifle.
   */
  function bake(src, mode) {
    const mixer = new THREE.AnimationMixer(base);
    mixer.clipAction(src).play();
    const b = (n) => base.getObjectByName(n);
    const RU = b('RightUpperArm'), RL = b('RightLowerArm'), RH = b('RightHand');
    const LU = b('LeftUpperArm'), LL = b('LeftLowerArm'), LH = b('LeftHand');
    const chest = b('Chest');
    const n = Math.max(2, Math.round(src.duration * 20));
    const times = [];
    const vals = [RU, RL, RH, LU, LL].map(() => []);
    for (let i = 0; i <= n; i++) {
      const t = (Math.min(i, n - 0.001) / n) * src.duration;
      mixer.setTime(t);
      base.updateMatrixWorld(true);
      const grip = RH.getWorldPosition(new THREE.Vector3());
      let dir;
      if (mode === 'aim') {
        // Shouldered and level.
        const sh = RU.getWorldPosition(new THREE.Vector3());
        const want = new THREE.Vector3(sh.x + 0.1, sh.y + 0.04 + (grip.y - 1.36) * 0.5, sh.z + 0.3);
        reach(RU, RL, RH, want, new THREE.Vector3(-1, -0.6, 0));
        grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        dir = new THREE.Vector3(0.06, 0, 1).normalize();
      } else {
        dir = LH.getWorldPosition(new THREE.Vector3()).sub(grip).normalize();
        const c = chest.getWorldPosition(new THREE.Vector3());
        if (mode === 'port') {
          // Carried across the chest.
          dir.set(0.55, 0.35, 0.76).normalize();
          reach(RU, RL, RH, c.clone().add(new THREE.Vector3(-0.08, -0.08, 0.3)), new THREE.Vector3(-0.6, -1, -0.2));
          grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        } else {
          reach(RU, RL, RH, grip.add(new THREE.Vector3(0.02, 0.02, 0.06)));
          grip.copy(RH.getWorldPosition(new THREE.Vector3()));
        }
      }
      // Square the right hand to the barrel so one mount fits every clip.
      const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
      RH.quaternion.copy(RL.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq.clone().multiply(shared.handPose)));
      RH.updateMatrixWorld(true);
      reach(LU, LL, LH, grip.clone().addScaledVector(dir, GRIP).add(new THREE.Vector3(0.03, -0.04, -0.02)), new THREE.Vector3(0.7, -1, 0));
      times.push((i / n) * src.duration);
      [RU, RL, RH, LU, LL].forEach((o, k) => vals[k].push(...o.quaternion.toArray()));
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(base);
    const names = new Set([RU, RL, RH, LU, LL].map((o) => o.name + '.quaternion'));
    const tracks = src.tracks.filter((t) => !names.has(t.name));
    [RU, RL, RH, LU, LL].forEach((o, k) => tracks.push(new THREE.QuaternionKeyframeTrack(o.name + '.quaternion', times, vals[k])));
    return new THREE.AnimationClip(src.name, src.duration, tracks);
  }

  function prepare() {
    const g = D.FPAssets.soldier;
    base = g.scene;
    base.updateMatrixWorld(true);
    let mesh;
    base.traverse((o) => {
      if (o.isSkinnedMesh) mesh = o;
      if (o.isBone) rest[o.name] = o.getWorldPosition(new THREE.Vector3());
    });
    const bones = mesh.skeleton.bones.map((b) => b.name);
    shared.armBones = { hands: new Set([bones.indexOf('LeftHand'), bones.indexOf('RightHand')]), upper: bones.indexOf('LeftUpperArm') };
    srcMat = mesh.material;
    geo = prepareBody(mesh.geometry);
    mesh.geometry = geo;
    mesh.name = 'soldierBody';
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const src = {};
    for (const c of g.animations) src[c.name] = c;
    // Learn how the right hand lies against the barrel in the firing pose.
    const mixer = new THREE.AnimationMixer(base);
    mixer.clipAction(src['rifle-fire']).play();
    mixer.setTime(0.3);
    base.updateMatrixWorld(true);
    const RH = base.getObjectByName('RightHand');
    const dir = base.getObjectByName('LeftHand').getWorldPosition(new THREE.Vector3()).sub(RH.getWorldPosition(new THREE.Vector3())).normalize();
    const fq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
    shared.handPose = fq.clone().invert().multiply(RH.getWorldQuaternion(new THREE.Quaternion()));
    mixer.stopAllAction();
    mixer.uncacheRoot(base);

    clips = {};
    const mode = { 'rifle-idle': 'aim', 'rifle-fire': 'aim', 'rifle-reload': 'hold', 'rifle-walk': 'aim', 'rifle-run': 'port' };
    for (const k of LOOP) clips[k] = bake(src[k], mode[k]);
    // Also a low-ready carry for standing about.
    const carry = bake(src['rifle-run'], 'port');
    clips.carry = carryStand(src['rifle-idle'], carry);
    for (const k of DEATHS) clips[k] = src[k];

    shared.kit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15, side: THREE.DoubleSide });
  }

  /** Standing lower body with the arms carrying the rifle across the chest. */
  function carryStand(idle, carry) {
    const arms = /Arm|Hand/;
    const tracks = idle.tracks.filter((t) => !arms.test(t.name));
    for (const t of carry.tracks) if (arms.test(t.name)) tracks.push(new t.constructor(t.name, [0], Array.from(t.values.slice(0, t.getValueSize()))));
    return new THREE.AnimationClip('carry', idle.duration, tracks);
  }

  function attach(model, bone, geometry, name) {
    const m = new THREE.Mesh(geometry, shared.kit);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    model.getObjectByName(bone).add(m);
    return m;
  }

  function template(owner, kind) {
    const key = owner + ':' + kind;
    if (templates.has(key)) return templates.get(key);
    const id = D.FPWW1.nationOf(owner);
    const U = UNIFORM[id];
    const mkey = 'm:' + owner;
    if (!shared[mkey]) shared[mkey] = bodyMaterial(U, new THREE.Color(D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9'));
    const t = D.FPAssets.SkeletonUtils.clone(base);
    t.getObjectByName('soldierBody').material = shared[mkey];
    attach(t, 'Head', (shared['h:' + id] = shared['h:' + id] || helmet(U)), 'helmet');
    const rkey = 'r:' + id + kind;
    const r = attach(t, 'RightHand', (shared[rkey] = shared[rkey] || rifle(U, kind)), 'rifle');
    r.quaternion.copy(shared.handPose).invert();
    r.position.set(0.0, -0.04, -0.03).applyQuaternion(r.quaternion);
    t.rotation.y = Math.PI; // the asset faces +z
    templates.set(key, t);
    return t;
  }

  D.FPSoldiers = {
    init(three) {
      THREE = three;
      prepare();
    },

    /** Read-only access for baking crowd poses. */
    rig(owner, kind) {
      const id = D.FPWW1.nationOf(owner);
      return { model: D.FPAssets.SkeletonUtils.clone(template(owner, kind)), clips, geo, map: srcMat.map, uniform: UNIFORM[id], hand: shared.handPose };
    },

    create(owner, kind) {
      const holder = new THREE.Group();
      holder.name = 'soldier';
      const model = D.FPAssets.SkeletonUtils.clone(template(owner, kind || 'infantry'));
      holder.add(model);
      const mixer = new THREE.AnimationMixer(model);
      const actions = {};
      for (const k in clips) actions[k] = mixer.clipAction(clips[k]);
      const s = { holder, model, mixer, actions, cur: null, rifle: model.getObjectByName('rifle'), still: Math.random() * 6, heavy: kind === 'trooper' };
      // No two men stand quite alike.
      holder.scale.setScalar(0.96 + Math.random() * 0.08);
      holder.rotation.y = (Math.random() - 0.5) * 0.16;
      D.FPSoldiers.play(s, 'carry');
      mixer.update(Math.random() * 2);
      return s;
    },

    play(s, name) {
      if (s.cur === name) return;
      const next = s.actions[name];
      next.reset().play();
      if (s.cur) s.actions[s.cur].crossFadeTo(next, 0.3, false);
      else next.time = Math.random() * next.getClip().duration;
      s.cur = name;
    },

    update(s, dt, speed, aiming) {
      let name;
      s.still += dt;
      if (speed > 2.6) name = 'rifle-run';
      else if (speed > 0.2) name = 'rifle-walk';
      else if (aiming) name = s.still % 9 > 6.3 ? (s.heavy ? 'rifle-idle' : 'rifle-reload') : 'rifle-fire';
      else name = 'carry';
      D.FPSoldiers.play(s, name);
      // Match stride to ground speed (m/s).
      s.mixer.timeScale = name === 'rifle-run' ? Math.min(1.6, Math.max(0.7, speed / 5)) : name === 'rifle-walk' ? Math.max(0.6, Math.min(1.6, speed / 1.4)) : 1;
      s.mixer.update(dt);
    },

    /** Begin falling, letting the rifle drop to the ground. Returns how long the fall takes. */
    die(s) {
      D.FPSoldiers.play(s, DEATHS[(fallen += 1 + (Math.random() < 0.2 ? 1 : 0)) % DEATHS.length]);
      const a = s.actions[s.cur];
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      s.mixer.timeScale = 1.2 + Math.random() * 0.3;
      a.time = s.cur === 'death-a' ? 1.3 : 0.2; // skip the pause before the knees give way
      s.holder.rotation.y += (Math.random() - 0.5) * 0.5;
      s.holder.add(s.rifle);
      s.rifle.position.set(0.45, 0.03, -0.2);
      s.rifle.rotation.set(0, 2.6 + Math.random(), Math.PI / 2, 'YXZ');
      return (a.getClip().duration - a.time) / s.mixer.timeScale + 0.4;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
