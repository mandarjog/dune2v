/* global Dune2 */
/**
 * Batched drawing of armies for the command view. Each vehicle keeps the light
 * scene graph that view.js drives, but its meshes are drawn instanced; soldiers
 * are drawn from poses baked off the same rigged figure.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null, scene = null, group = null;
  const batches = [];
  const kinds = new Map();
  let holderGeo = null;
  let crowd = null, drawn = null, numbers = null, fixed = null;

  const sideColor = (owner) => new THREE.Color(D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9');

  function batch(geo, mat, shadow, colored) {
    const B = { n: 0, cap: 64, mesh: null };
    const make = (cap) => {
      const old = B.mesh;
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = !!shadow;
      m.receiveShadow = !!shadow;
      if (colored) {
        m.setColorAt(0, new THREE.Color(1, 1, 1));
        m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      if (old) {
        m.instanceMatrix.array.set(old.instanceMatrix.array);
        if (colored) m.instanceColor.array.set(old.instanceColor.array);
        m.renderOrder = old.renderOrder;
        group.remove(old);
        old.dispose();
      }
      m.count = 0;
      B.mesh = m;
      B.cap = cap;
      group.add(m);
    };
    make(B.cap);
    B.add = (m4, col, dim) => {
      if (B.n >= B.cap) make(B.cap * 2);
      B.mesh.setMatrixAt(B.n, m4);
      if (colored) {
        const a = B.mesh.instanceColor.array, k = dim == null ? 1 : dim;
        a[B.n * 3] = col.r * k; a[B.n * 3 + 1] = col.g * k; a[B.n * 3 + 2] = col.b * k;
      }
      B.n++;
    };
    B.end = () => {
      const m = B.mesh;
      m.count = B.n;
      m.visible = B.n > 0;
      if (B.n) {
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(0, B.n * 16);
        m.instanceMatrix.needsUpdate = true;
        if (colored) {
          m.instanceColor.clearUpdateRanges();
          m.instanceColor.addUpdateRange(0, B.n * 3);
          m.instanceColor.needsUpdate = true;
        }
      }
      B.n = 0;
    };
    batches.push(B);
    return B;
  }

  // ---------- vehicles ----------
  function mergeUnder(root, skip) {
    const geos = [];
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const walk = (o) => {
      if (skip && skip.has(o)) return;
      if (o.isMesh) {
        const g = o.geometry.clone();
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
        geos.push(g);
      }
      o.children.forEach(walk);
    };
    walk(root);
    return geos.length ? D.FPAssets.mergeGeometries(geos) : null;
  }

  function farKind(type, owner) {
    const key = type + ':' + owner;
    if (kinds.has(key)) return kinds.get(key);
    const src = D.FPWW1.buildFar(type, owner);
    D.FPArmor.bakeOcclusion(src);
    const info = src.userData;
    const col = sideColor(owner);
    const hsl = {};
    col.getHSL(hsl);
    col.setHSL(hsl.h, Math.min(0.8, hsl.s * 1.1), clampSeat(hsl.l));
      const mounts = D.FPWW1.mounts(src);
    const free = mounts.filter((m) => !m.arc);
    // Set fixed guns back on their rest bearing before merging them into the hull.
    D.FPWW1.aim(mounts, 0, 0, null);
    for (const m of mounts) if (m.arc) m.t.rotation.y = m.arc[0];
    const hull = mergeUnder(src, new Set(free.map((m) => m.t)));
    hull.computeBoundingBox();
    const bb = hull.boundingBox;
    const scheme = info.scheme;
    const K = { info: Object.assign({}, info), parts: [], tree: new THREE.Group(), col };
    delete K.info.scheme;
    const mat = (band) => {
      const m = D.FPArmor.material(Object.assign({}, scheme, { side: { col, band } }));
      paints.push({ v: m.userData.sideBand, w: band[1], k: band[3] });
      paint(paints[paints.length - 1]);
      return m;
    };
    K.parts.push({ path: [], batch: batch(hull, mat([(bb.min.z + bb.max.z) / 2 + info.len * 0.14, info.len * 0.1, info.height * 0.4, 0.4]), true), geo: hull });
    src.children.forEach((c) => {
      if (!(c.name === 'turret' || c.name === 'mount')) return;
      const t = c.clone(true);
      // Keep empty stand-ins so the stock posing code finds its joints.
      const strip = (o) => { for (const ch of o.children) if (ch.isMesh) (ch.visible = false), (ch.isMesh = false), (ch.geometry = holderGeo); else strip(ch); };
      strip(t);
      K.tree.add(t);
      if (!c.userData.arc) {
        const g = mergeUnder(c, null);
        if (g) K.parts.push({ path: [K.tree.children.length - 1], batch: batch(g, mat([0.2, 0.8, 0, 0.42]), true), geo: g });
      }
    });
    // Found only once a flight comes close enough to see them.
    K.marks = () => D.FPNumbers.tank('far:' + info.nation + ':' + type, info, () => ({
      at: free[0] && free[0].t.position.toArray(),
      parts: K.parts.map((p, i) => ({ geo: p.geo, host: i ? 1 : 0, m: i ? new THREE.Matrix4().makeTranslation(free[0].t.position) : null, grade: D.FPNumbers.armorGrade })),
    }));
    kinds.set(key, K);
    return K;
  }
  // While seen from the ornithopter, armies keep near their true size and quieter paint.
  let air = null; // the camera position during flight
  const paints = [];
  const AIR_MAN = 1.35;
  function paint(P) {
    P.v.y = P.w * (air ? 0.3 : 1);
    P.v.w = P.k * (air ? 0.3 : 1);
  }
  /** Distant units grow a little, so they can still be made out from altitude. */
  const reach = (p, far, most) => 1 + (most - 1) * Math.max(0, Math.min(1, (Math.hypot(p.x - air.x, p.y - air.y, p.z - air.z) - 70) / far));
  const clampSeat = (l) => Math.max(0.22, Math.min(0.36, l));

  // ---------- soldiers ----------
  function makeCrowd(owner) {
    // Simplify the body once by clustering its vertices at rest.
    const rigs = {};
    for (const o of ['player', 'enemy', 'p2', 'p3', 'p4', owner]) {
      const id = D.FPWW1.nationOf(o);
      if (!rigs[id]) rigs[id] = D.FPSoldiers.rig(o, 'infantry');
    }
    const any = Object.values(rigs)[0];
    const geo = any.geo;
    const P = geo.attributes.position, REG = geo.attributes.region, IDX = geo.index.array;
    const cell = 0.075;
    const map = new Map(), rep = [];
    const of = new Int32Array(P.count).fill(-1);
    const I = [];
    for (let i = 0; i < IDX.length; i++) {
      const v = IDX[i];
      if (of[v] >= 0) continue;
      const key = `${Math.round(P.getX(v) / cell)},${Math.round(P.getY(v) / cell)},${Math.round(P.getZ(v) / cell)}`;
      let c = map.get(key);
      if (c === undefined) (c = rep.length), rep.push(v), map.set(key, c);
      of[v] = c;
    }
    const seen = new Set();
    for (let i = 0; i < IDX.length; i += 3) {
      const a = of[IDX[i]], b = of[IDX[i + 1]], c = of[IDX[i + 2]];
      if (a === b || b === c || a === c) continue;
      const s = [a, b, c].sort((x, y) => x - y).join();
      if (seen.has(s)) continue;
      seen.add(s);
      I.push(a, b, c);
    }
    // Nation is a minor difference at this distance; use one figure shape per draw and let color carry the side.
    const tag = rep.map((v) => {
      const y = P.getY(v);
      // r: shade role. 0 cloth, 1 skin, 2 pack, 3 boots, 4 side
      if (REG.getX(v) > 0.5 && (y < 1.4 || P.getZ(v) > 0.04)) return [1, 0];
      if (y < 0.22) return [3, 0];
      if (REG.getZ(v) > 0.5) return [2, 0.0];
      if (y > 1.32 && y < 1.46) return [0, 0.75];
      if (Math.abs(y - 1.05) < 0.05) return [5, 0];
      return [0, 0];
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float team;')
        .replace('#include <color_vertex>', `#include <color_vertex>
          vColor.rgb = mix(color.rgb, instanceColor.rgb * (0.7 + color.g * 3.0), team);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.12;');
    };
    mat.customProgramCacheKey = () => 'cmd-soldier';

    const clips = { carry: ['carry', 1, 0.2], run: ['rifle-run', 10], fire: ['rifle-fire', 3], die: ['death-d', 6] };
    const C = { dur: {}, sets: {} };
    for (const id in rigs) {
      const R = rigs[id];
      const U = R.uniform;
      const role = [U.cloth, '#8a6448', U.pack, '#201810', '#444444', '#3a2f22'].map((c) => new THREE.Color(c).multiplyScalar(1.25));
      const holder = new THREE.Group();
      holder.add(R.model);
      const body = R.model.getObjectByName('soldierBody'), helm = R.model.getObjectByName('helmet'), rifle = R.model.getObjectByName('rifle');
      const mixer = new THREE.AnimationMixer(R.model);
      const set = {};
      // Low kit geometry in the same bone frames.
      const hg = new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.1, U.kind === 'brodie' ? 1.0 : 1.2, 1.15).translate(0, 0.04, 0.01).toNonIndexed();
      const brim = new THREE.CylinderGeometry(0.17, 0.19, 0.03, 8).scale(1, 1, 1.15).translate(0, U.kind === 'brodie' ? 0.06 : 0.02, 0.01).toNonIndexed();
      const rg = new THREE.BoxGeometry(0.06, 0.08, 1.25).translate(0, 0.05, 0.3).toNonIndexed();
      for (const name in clips) {
        const [clip, n, fixed] = clips[name];
        const c = R.clips[clip];
        const a = mixer.clipAction(c);
        a.play();
        const start = name === 'die' ? 0.2 : 0;
        C.dur[name] = c.duration - start;
        set[name] = [];
        for (let f = 0; f < n; f++) {
          a.time = fixed != null ? fixed * c.duration : name === 'die' ? start + ((c.duration - start - 0.05) * f) / (n - 1) : (c.duration * f) / n;
          mixer.update(0);
          holder.updateMatrixWorld(true);
          body.skeleton.update();
          const pos = [], col = [], team = [], idx = I.slice();
          const v = new THREE.Vector3();
          rep.forEach((src, i) => {
            v.fromBufferAttribute(P, src);
            body.applyBoneTransform(src, v);
            v.applyMatrix4(body.matrixWorld);
            pos.push(v.x, v.y, v.z);
            const [r, t] = tag[i];
            const cc = role[r];
            col.push(cc.r, cc.g, cc.b);
            team.push(t);
          });
          const kit = (g, m, base, t) => {
            const o = pos.length / 3, p = g.attributes.position;
            for (let i = 0; i < p.count; i++) {
              v.fromBufferAttribute(p, i).applyMatrix4(m);
              pos.push(v.x, v.y, v.z); col.push(base.r, base.g, base.b); team.push(t); idx.push(o + i);
            }
          };
          const hc = new THREE.Color(U.helmet).multiplyScalar(1.3);
          if (name === 'die' && f > 1) kit(rg, new THREE.Matrix4().makeRotationY(0.6).setPosition(0.5, 0.05, 0), new THREE.Color('#3b2a1e'), 0);
          else kit(rg, rifle.matrixWorld, new THREE.Color('#3b2a1e'), 0);
          kit(hg, helm.matrixWorld, hc, 0.55);
          kit(brim, helm.matrixWorld, hc, 0.2);
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
          g.setAttribute('team', new THREE.Float32BufferAttribute(team, 1));
          g.setIndex(idx);
          // Plump the limbs so the figure holds together at a few pixels.
          g.computeVertexNormals();
          const gp = g.attributes.position, gnm = g.attributes.normal;
          for (let i = 0; i < rep.length; i++) gp.setXYZ(i, gp.getX(i) + gnm.getX(i) * 0.025, gp.getY(i) + gnm.getY(i) * 0.02, gp.getZ(i) + gnm.getZ(i) * 0.025);
          const b = batch(g, mat, true, true);
          set[name].push(b);
        }
        a.stop();
      }
      mixer.uncacheRoot(R.model);
      C.sets[id] = set;
    }
    C.tris = I.length / 3;
    return C;
  }

  // ---------- shared decals and flags ----------
  function decals() {
    const S = 64, d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(u, v), b = mix2(Math.max(Math.abs(u), Math.abs(v)), r);
      const o = (y * S + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = 255;
      d[o + 3] = 255 * Math.max(0, Math.min(1, (1 - b) * 2.2));
    }
    const t = new THREE.DataTexture(d, S, S); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blob = batch(geo, new THREE.MeshBasicMaterial({ map: t, color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), false);
    blob.mesh.renderOrder = 0;

    // Pennant: a broad swallow-tailed streamer, tilted toward the viewer.
    const g = new THREE.PlaneGeometry(1, 1, 6, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const s = p.getX(i) + 0.5, w = p.getY(i) * (1 - s * 0.65) * 1.4;
      p.setXYZ(i, w * 0.6, w * 0.8, -s * 3.6);
    }
    g.computeVertexNormals();
    const U = { uT: { value: 0 } };
    const fm = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    fm.onBeforeCompile = (sh) => {
      sh.uniforms.uT = U.uT;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT; varying float vF;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float s = -position.z / 3.6; float ph = uT * 7.0 - s * 6.0 + instanceMatrix[3].x * 0.7 + instanceMatrix[3].z;
          transformed.x += sin(ph) * 0.3 * s; transformed.y += cos(ph) * 0.15 * s; vF = sin(ph);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vF;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.8 + vF * 0.25;');
    };
    fm.customProgramCacheKey = () => 'cmd-flag';
    const flag = batch(g, fm, false, true);
    return { blob, flag, U };
  }
  const mix2 = (a, b) => a * 0.55 + b * 0.45;

  let tmp, tmp2, tilt, wreckMat = null;
  const wrecks = new Map();

  /** Drawn length in meters for each class: small machines grow more, order is kept. */
  function scaleFor(info) {
    return (6.4 + (info.len - 4.2) * 1.12) / info.len;
  }
  const MAN = 4.3;

  D.CmdUnits = {
    MAN,
    init(three, sc) {
      if (group) return;
      THREE = three; scene = sc;
      group = new THREE.Group();
      group.name = 'cmd-units';
      scene.add(group);
      holderGeo = new THREE.BufferGeometry();
      tmp = new THREE.Matrix4(); tmp2 = new THREE.Matrix4();
      // Lean figures away from the camera so they stand up on screen.
      tilt = new THREE.Matrix4().makeRotationX(-0.5);
      drawn = decals();
      numbers = D.FPNumbers.batch(group);
      fixed = D.FPNumbers.batch(group);
    },
    group: () => group,
    /** Run fn with units drawn in the command view's style even during a flight. */
    asCommand(fn) {
      const eye = air;
      if (eye) D.CmdUnits.setAir(null);
      try { return fn(); } finally { if (eye) D.CmdUnits.setAir(eye); }
    },
    setAir(eye) {
      air = eye || null;
      paints.forEach(paint);
      drawn.blob.mesh.material.opacity = air ? 0.55 : 0.7;
    },

    /** A stand-in with the same parts view.js expects. */
    unit(type, owner) {
      if (D.FPWW1.has(type)) {
        const K = farKind(type, owner);
        const o = K.tree.clone(true);
        o.userData = Object.assign({}, K.info);
        const s = air ? 1.1 : scaleFor(K.info);
        o.scale.setScalar(s);
        const c = new THREE.Object3D(); c.name = 'contact'; o.add(c);
        o.crowd = { K, s };
        return o;
      }
      if (!crowd) crowd = makeCrowd(owner);
      const o = new THREE.Group();
      const n = type === 'saboteur' ? 1 : type === 'trooper' ? 2 : 3;
      const spots = n === 1 ? [[0, 0]] : n === 2 ? [[-0.6, -0.2], [0.6, 0.3]] : [[-0.75, 0.25], [0.05, -0.55], [0.75, 0.4]];
      o.soldiers = [];
      const men = spots.map(([x, z], i) => ({ x, z, t: Math.random() * 3, yaw: (Math.random() - 0.5) * 0.25, k: 0.95 + Math.random() * 0.1, delay: i * 0.25 }));
      o.men = men;
      const m = new THREE.Object3D(); m.name = 'muzzle'; const M = air ? AIR_MAN : MAN;
      m.position.set(spots[0][0] * M, 1.4 * M * 0.9, (spots[0][1] - 1) * M); o.add(m);
      const col = sideColor(owner), hsl = {};
      col.getHSL(hsl); col.setHSL(hsl.h, Math.min(0.8, hsl.s), Math.max(0.2, Math.min(0.3, hsl.l)));
      o.userData = { eye: [0, 1.7, 0], radius: 1.3, height: 1.9, len: 2.5, infantry: true };
      o.crowd = { men, set: crowd.sets[D.FPWW1.nationOf(owner)] || Object.values(crowd.sets)[0], col, s: M * (type === 'trooper' ? 1.18 : type === 'saboteur' ? 1.1 : 0.98), anim: 'carry', dead: -1 };
      if (air) col.lerp(new THREE.Color(0.12, 0.1, 0.07), 0.55);
      return o;
    },

    /** Fill in the derived fields the stock parts() cannot see. */
    scale(v) {
      return v.info.infantry ? (air ? AIR_MAN : MAN) : v.obj.crowd.s;
    },

    begin() {},
    end(dt) {
      drawn.U.uT.value = (drawn.U.uT.value + dt) % 1000;
      for (const b of batches) b.end();
      numbers.end();
    },

    /** Painted numbers show only on a low flight; from the command camera they are too far off. */
    near(o) {
      return !!air && air.distanceTo(o.position) < D.FPNumbers.FAR + 25;
    },
    /** Numbers on buildings are gathered apart from those on units. */
    markEnd() {
      fixed.end();
    },
    mark(v) {
      for (const s of v.marks) fixed.add(v.obj.matrixWorld, s, v.id, air);
    },

    animate(v, dt, mps, aiming) {
      const C = v.obj.crowd;
      C.anim = mps > 0.5 ? 'run' : aiming ? 'fire' : 'carry';
      const rate = C.anim === 'run' ? Math.max(0.8, Math.min(1.8, mps / (4.5 * (air ? AIR_MAN * 1.3 : MAN) * 0.6))) : 1;
      for (const m of C.men) m.t += dt * rate;
    },

    wreck(v) {
      const C = v.obj.crowd;
      if (C.men) { C.dead = 0; return; }
      C.wreck = true;
      wreckMat = wreckMat || D.FPArmor.material({ burnt: true });
      C.burnt = C.K.parts.map((p) => {
        if (!wrecks.has(p)) wrecks.set(p, batch(p.geo, wreckMat, true));
        return wrecks.get(p);
      });
    },

    draw(v, dt) {
      const o = v.obj, C = o.crowd;
      if (!C) return;
      if (D.CmdWorms && !v.fallen) D.CmdWorms.carry(v, dt);
      const sh = v.shift;
      if (sh) {
        o.position.x += sh[0]; o.position.y += sh[1]; o.position.z += sh[2];
        place(v, o, C, dt);
        o.position.x -= sh[0]; o.position.y -= sh[1]; o.position.z -= sh[2];
        o.updateMatrixWorld(true);
      } else place(v, o, C, dt);
    },
  };
  let _v, ID;
  function place(v, o, C, dt) {
    if (air && C.K && !v.fallen) o.scale.setScalar(C.s * reach(o.position, 400, 1.45));
    o.updateMatrixWorld(true);
    if (C.K) {
      C.K.parts.forEach((p, i) => (C.wreck ? C.burnt[i] : p.batch).add(p.path.length ? o.children[p.path[0]].matrixWorld : o.matrixWorld));
      if (air && !C.wreck && v.u && air.distanceTo(o.position) < 70) {
        for (const s of C.K.marks()) numbers.add(s.host ? o.children[C.K.parts[s.host].path[0]].matrixWorld : o.matrixWorld, s, v.u.id, air);
      }
      const own = air ? C.K.info : v.info;
      tmp.makeScale(own.half * 2 + 2.2, 1, own.len + 2.4).setPosition(0, 0.25, 0).premultiply(o.matrixWorld);
      if (!v.aloft) drawn.blob.add(tmp);
      if (air) {
        if (!C.wreck && v.flag != null) {
          const s = v.info.staff || [0, C.K.info.height, 0];
          const e = V3(0).set(s[0], s[1], s[2]).applyMatrix4(o.matrixWorld);
          const k = 0.42 * o.scale.x;
          tmp.makeRotationY(D.FPFrame.yaw(v.flag)).scale(V3(0).set(k, k, k)).setPosition(e);
          drawn.flag.add(tmp, C.K.col, 0.8);
        }
        return;
      }
      if (!C.wreck && v.flag != null) {
        const s = v.info.staff || [0, v.info.height, 0];
        const e = V3(0).set(s[0], s[1] + 0.5, s[2]).applyMatrix4(o.matrixWorld);
        // Stream across the screen more than along it, so the cloth always shows.
        const d = D.FPFrame.dir(v.flag);
        let fx = d.x, fz = d.z * 0.5;
        if (Math.abs(fx) < 0.8) fx = (fx < -0.05 ? -1 : 1) * 0.8;
        tmp.makeRotationY(D.FPFrame.yaw(Math.atan2(fz, fx))).setPosition(e);
        drawn.flag.add(tmp, C.K.col, 1.3);
      }
      return;
    }
    if (C.dead >= 0) C.dead += dt;
    const name = C.dead >= 0 ? 'die' : C.anim;
    const list = C.set[name], dur = crowd.dur[name];
    const yaw = o.rotation.y, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const grow = air ? reach(o.position, 300, 1.7) : 1;
    for (const m of C.men) {
      let f;
      if (C.dead >= 0) f = Math.max(0, Math.min(list.length - 1, Math.floor(((C.dead - m.delay) / (dur * 0.8)) * list.length)));
      else f = Math.floor(((m.t / dur) % 1) * list.length) % list.length;
      const sp = C.s * 1.15;
      const x = o.position.x + (m.x * cy + m.z * sy) * sp, z = o.position.z + (-m.x * sy + m.z * cy) * sp;
      const k = C.s * m.k * grow;
      tmp2.makeRotationY(yaw + m.yaw).scale(V3(k));
      tmp.multiplyMatrices(air || (name === 'die' && f > 3) ? ID : tilt, tmp2).setPosition(x, o.position.y, z);
      list[f].add(tmp, C.col, name === 'die' ? 0.5 : air ? 0.9 : 1.1);
      if (name !== 'die' && !v.aloft) drawn.blob.add(tmp.makeScale(k * 0.7, 1, k * 0.7).setPosition(x, o.position.y + 0.3, z));
    }
  }
  function V3(k) {
    if (!_v) (_v = new THREE.Vector3()), (ID = new THREE.Matrix4());
    return _v.set(k, k, k);
  }
})(typeof window !== 'undefined' ? window : globalThis);
