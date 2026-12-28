/* global Dune2 */
/** Sandworm presentation: a burrowing armored leviathan wrapped in kicked-up dust. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SEGMENTS = 22;
  const SEG_LEN = 3.2;

  let shared = null;

  function resources(THREE) {
    if (shared) return shared;
    const T = D.FPAssets.tex.rock;
    const skin = new THREE.MeshStandardMaterial({
      map: T.diff,
      normalMap: T.nor,
      roughnessMap: T.arm,
      color: 0xe0c0a0,
      roughness: 1,
      normalScale: new THREE.Vector2(1.6, 1.6),
    });
    const plate = skin.clone();
    plate.color.set(0xb89878);
    const flesh = new THREE.MeshStandardMaterial({ color: 0x3a1a12, roughness: 0.6, side: THREE.DoubleSide });
    const tooth = new THREE.MeshStandardMaterial({ color: 0xd8ccb0, roughness: 0.35, metalness: 0.1 });
    const S = D.FPAssets.tex.sand;
    const sand = new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: new THREE.Color(1.6, 1.15, 0.75), roughness: 1 });

    // One armored ring, axis along z.
    const ring = new THREE.CylinderGeometry(1, 1.08, 1, 28, 4, true);
    const p = ring.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const a = Math.atan2(z, x);
      const bulge = 1 + Math.sin((y + 0.5) * Math.PI) * 0.08 + Math.sin(a * 9) * 0.025;
      p.setXYZ(i, x * bulge, y, z * bulge);
    }
    ring.rotateX(Math.PI / 2);
    ring.computeVertexNormals();
    const uv = ring.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i));

    const lip = new THREE.TorusGeometry(1, 0.09, 8, 32);

    const mound = new THREE.RingGeometry(0.001, 1, 48, 12);
    mound.rotateX(-Math.PI / 2);
    const mp = mound.attributes.position;
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const y = mp.getY(i);
      const z = mp.getZ(i);
      const n = D.FPTerrain.fbm(x * 3 + 5, z * 3 + 2);
      const r = Math.hypot(x, z);
      mp.setY(i, Math.pow(Math.max(0, 1 - r), 1.6) * (0.7 + n * 0.6) - 0.05);
    }
    mound.computeVertexNormals();
    const muv = mound.attributes.uv;
    for (let i = 0; i < muv.count; i++) muv.setXY(i, muv.getX(i) * 6, muv.getY(i) * 3);

    shared = { skin, plate, flesh, tooth, sand, ring, lip, mound };
    return shared;
  }

  function makeHead(THREE, R) {
    const head = new THREE.Group();
    // Head faces -z.
    const collar = new THREE.Mesh(R.ring, R.plate);
    collar.scale.set(7.4, 7.4, 4);
    head.add(collar);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(6.6, 1.1, 10, 36), R.plate);
    rim.position.z = -2;
    head.add(rim);
    const throat = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 1.5, 9, 32, 1, true), R.flesh);
    throat.rotation.x = -Math.PI / 2;
    throat.position.z = 2.5;
    head.add(throat);
    const back = new THREE.Mesh(new THREE.CircleGeometry(2, 20), new THREE.MeshBasicMaterial({ color: 0x050201 }));
    back.position.z = 6.8;
    back.rotation.y = Math.PI;
    head.add(back);

    const teeth = new THREE.Group();
    teeth.position.z = -1.5;
    const tg = new THREE.ConeGeometry(0.32, 3.0, 6);
    tg.translate(0, 1.5, 0);
    const count = 120;
    const inst = new THREE.InstancedMesh(tg, R.tooth, count);
    const m4 = new THREE.Matrix4();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const row = i % 3;
      const a = (i / count) * Math.PI * 2 * 3 + row * 0.13;
      const r = 6.0 - row * 1.1;
      const pos = new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, row * 1.6);
      const dir = new THREE.Vector3(-Math.cos(a), -Math.sin(a), 0.55).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
      const s = 1 - row * 0.2;
      m4.compose(pos, q, new THREE.Vector3(s, s, s));
      inst.setMatrixAt(i, m4);
    }
    teeth.add(inst);
    head.add(teeth);
    head.userData.teeth = teeth;
    head.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    return head;
  }

  D.FPWorm = {
    create(THREE, scene) {
      const R = resources(THREE);
      const group = new THREE.Group();
      const body = new THREE.Group();
      const segs = [];
      for (let i = 0; i < SEGMENTS; i++) {
        const s = new THREE.Group();
        const r = 6.5 - (i / SEGMENTS) * 2.0;
        const m = new THREE.Mesh(R.ring, i % 2 ? R.plate : R.skin);
        m.scale.set(r, r, SEG_LEN * 1.15);
        m.castShadow = true;
        m.receiveShadow = true;
        const l = new THREE.Mesh(R.lip, R.plate);
        l.scale.setScalar(r * 1.02);
        l.position.z = -SEG_LEN * 0.5;
        l.castShadow = true;
        s.add(m, l);
        body.add(s);
        segs.push(s);
      }
      const head = makeHead(THREE, R);
      body.add(head);
      const mound = new THREE.Mesh(R.mound, R.sand);
      mound.receiveShadow = true;
      mound.castShadow = true;
      group.add(body, mound);
      scene.add(group);
      return { group, body, segs, head, mound, heading: 0, rise: 0, t: Math.random() * 10, dust: 0, last: null, breached: false };
    },

    update(THREE, v, w, dt, terrain, fx) {
      const F = D.FPFrame;
      const x = F.toWorldX(w.x);
      const z = F.toWorldZ(w.y);
      const gy = terrain.heightAt(x, z);
      v.t += dt;
      if (v.last) {
        const dx = x - v.last.x;
        const dz = z - v.last.z;
        if (Math.hypot(dx, dz) > 0.01) {
          const want = F.facingFromDir(dx, dz);
          v.heading = v.turned ? F.turnToward(v.heading, want, dt * 2.5) : want;
          v.turned = true;
        }
      }
      v.last = { x, z };

      const target = w.phase === 'surface' ? 1 : 0;
      v.rise += (target - v.rise) * Math.min(1, dt * (target ? 2.2 : 3));
      if (w.phase === 'surface' && !v.breached) {
        v.breached = true;
        fx.sandBurst(x, gy, z, 1.6);
      }

      // Churned sand mound under and around the worm.
      const rumble = w.phase === 'rumble' ? Math.min(1, w.phaseT / 2) : w.phase === 'dive' ? Math.max(0, 1 - w.phaseT / 0.8) : 1;
      const shake = Math.sin(v.t * 23) * 0.15;
      const hd = F.dir(v.heading);
      const back = 11 * v.rise;
      const mx = x - hd.x * back;
      const mz = z - hd.z * back;
      v.mound.position.set(mx, terrain.heightAt(mx, mz) - 0.3, mz);
      const ms = 11 + rumble * 3 + v.rise * 3;
      v.mound.scale.set(ms, 2 + rumble * 3 + v.rise * 2 + shake, ms);
      v.mound.rotation.y = v.t * 0.4;

      v.body.visible = v.rise > 0.02;
      if (v.body.visible) {
        const d = F.dir(v.heading);
        const fwd = new THREE.Vector3(d.x, 0, d.z);
        const side = new THREE.Vector3(-d.z, 0, d.x);
        const lift = v.rise;
        // Spine: rises out of the sand behind, arches forward over the prey.
        const pts = [];
        for (let i = 0; i <= SEGMENTS; i++) {
          const k = i / SEGMENTS; // 0 head .. 1 tail
          // Head high and forward, body curving down into the sand behind.
          const ang = k * Math.PI * 0.7;
          const along = 3 - Math.sin(ang) * 12 - k * 6;
          const h = (Math.cos(ang) * 20 + 2) * lift - 14 * (1 - lift) - k * 4;
          const sway = Math.sin(v.t * 2.2 - k * 5) * 2.2 * (1 - k);
          pts.push(new THREE.Vector3(x, gy + h, z).addScaledVector(fwd, along).addScaledVector(side, sway));
        }
        const m4 = new THREE.Matrix4();
        const upv = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < SEGMENTS; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const s = v.segs[i];
          s.position.lerpVectors(a, b, 0.5);
          // lookAt on a matrix points -z from eye to target.
          m4.lookAt(b, a, upv);
          s.quaternion.setFromRotationMatrix(m4);
          s.scale.setScalar(1 + Math.sin(v.t * 6 - i * 0.6) * 0.02);
        }
        const headDir = pts[0].clone().sub(pts[1]).normalize();
        headDir.y -= 0.1;
        headDir.normalize();
        v.head.position.copy(pts[0]);
        m4.lookAt(pts[0], pts[0].clone().add(headDir), upv);
        v.head.quaternion.setFromRotationMatrix(m4);
        v.head.userData.teeth.rotation.z = v.t * 1.5;
      }

      // Dust kicked up around the worm.
      v.dust -= dt;
      if (v.dust <= 0) {
        v.dust = w.phase === 'surface' ? 0.03 : 0.06;
        const strength = w.phase === 'surface' ? 1 : 0.4 + rumble * 0.5;
        for (let i = 0; i < (w.phase === 'surface' ? 3 : 2); i++) {
          const a = Math.random() * Math.PI * 2;
          const r = 6 + Math.random() * 10;
          const px = mx + Math.cos(a) * r;
          const pz = mz + Math.sin(a) * r;
          fx.sandPlume(px, terrain.heightAt(px, pz), pz, Math.cos(a), Math.sin(a), strength);
        }
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
