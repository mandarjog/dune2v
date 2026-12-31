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
  let crowd = null, drawn = null, numbers = null;

  const sideColor = (owner) => new THREE.Color(D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9');

  const hash = (id, k) => Math.abs(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453) % 1;

  /** `looks`: each instance also carries a vec4 of its own, in a geometry used by this batch alone. */
  function batch(geo, mat, shadow, colored, looks) {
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
      if (looks) {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
        if (old) (a.array.set(geo.attributes.look.array), geo.dispose());
        geo.setAttribute('look', a);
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
    B.add = (m4, col, dim, look) => {
      if (B.n + (B.held || 0) >= B.cap) make(B.cap * 2);
      B.mesh.setMatrixAt(B.n, m4);
      if (looks) geo.attributes.look.setXYZW(B.n, look[0], look[1], look[2], look[3]);
      if (colored) {
        const a = B.mesh.instanceColor.array, k = dim == null ? 1 : dim;
        a[B.n * 3] = col.r * k; a[B.n * 3 + 1] = col.g * k; a[B.n * 3 + 2] = col.b * k;
      }
      B.n++;
    };
    B.room = (k) => { B.held = k; while (B.n + k > B.cap) make(B.cap * 2); };
    B.end = () => {
      B.held = 0;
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
        if (looks) {
          const a = geo.attributes.look;
          a.clearUpdateRanges();
          a.addUpdateRange(0, B.n * 4);
          a.needsUpdate = true;
        }
      }
      B.n = 0;
    };
    batches.push(B);
    return colored && mat.userData.airPaint && D.AirPaint ? D.AirPaint.batch(B, geo, mat) : B;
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

  // Kinds made ahead of need for the inset (js/fp/newmodels.js). They join the others when first asked for.
  const farKept = new Map();
  function farAhead(type, owner, ms, owe) {
    const key = type + ':' + owner;
    if (kinds.has(key) || !group) return true;
    let A = farKept.get(key);
    if (!A) farKept.set(key, (A = { src: D.FPWW1.buildFar(type, owner), job: null, K: null, owe, batches: [], paints: [], meshes: [], from: sideColor(owner).getHex() + D.FPWW1.nationOf(owner) }));
    if (A.K) return true;
    if (!A.job) A.job = D.FPArmor.baking(A.src);
    const end = performance.now() + ms;
    try {
      for (;;) {
        if (A.job.next().done) break;
        if (performance.now() >= end) return false;
      }
      const b = batches.length, p = paints.length, c = group.children.length;
      try {
        A.K = farKind(type, owner, A.src);
      } finally {
        kinds.delete(key);
        A.batches = batches.splice(b);
        A.paints = paints.splice(p);
        A.meshes = group.children.slice(c);
        for (const m of A.meshes) group.remove(m);
      }
      return true;
    } catch (e) { farKept.delete(key); throw e; }
  }
  function farKind(type, owner, made) {
    const key = type + ':' + owner;
    if (kinds.has(key)) return kinds.get(key);
    const A = !made && farKept.get(key);
    if (A) {
      farKept.delete(key);
      if (A.from === sideColor(owner).getHex() + D.FPWW1.nationOf(owner)) {
      if (A.owe) A.owe();
      if (A.K) {
        batches.push(...A.batches);
        for (const P of A.paints) (paints.push(P), paint(P));
        for (const m of A.meshes) group.add(m);
        kinds.set(key, A.K);
        return A.K;
      }
      D.FPArmor.finish(A.job);
      return farKind(type, owner, A.src);
      }
    }
    const src = made || D.FPWW1.buildFar(type, owner);
    if (!made) D.FPArmor.bakeOcclusion(src);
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
    const K = { info: Object.assign({}, info), parts: [], tree: new THREE.Group(), col, type, owner };
    // Footprint of the shade under the hull, in the model's own meters.
    K.shade = [(bb.max.x - bb.min.x) * 1.45 + 1.6, (bb.max.z - bb.min.z) * 1.2 + 1.8, (bb.min.z + bb.max.z) / 2];
    delete K.info.scheme;
    const mat = (band) => {
      const m = clearThrough(D.FPArmor.material(Object.assign({}, scheme, { side: { col, band } })), 'sideCol * (0.3 + 0.7 * mark)');
      paints.push({ v: m.userData.sideBand, w: band[1], k: band[3] });
      paint(paints[paints.length - 1]);
      return m;
    };
    K.parts.push({ path: [], batch: batch(hull, mat([(bb.min.z + bb.max.z) / 2 + info.len * 0.14, info.len * 0.115, info.height * 0.4, 0.4]), true, true), geo: hull });
    src.children.forEach((c) => {
      if (!(c.name === 'turret' || c.name === 'mount')) return;
      const t = c.clone(true);
      // Keep empty stand-ins so the stock posing code finds its joints.
      const strip = (o) => { for (const ch of o.children) if (ch.isMesh) (ch.visible = false), (ch.isMesh = false), (ch.geometry = holderGeo); else strip(ch); };
      strip(t);
      K.tree.add(t);
      if (!c.userData.arc) {
        const g = mergeUnder(c, null);
        if (g) K.parts.push({ path: [K.tree.children.length - 1], batch: batch(g, mat([0.2, 0.8, 0, 0.42]), true, true), geo: g });
      }
    });
    if (D.AirPaint) D.AirPaint.parts(K.parts);
    if (D.AirRide) D.AirRide.rig(K, src, mounts, K.parts.map((p) => p.geo), null);
    // Found only once a flight comes close enough to see them.
    const spotKey = 'far:' + info.nation + ':' + type, spotSrc = () => ({
      at: free[0] && free[0].t.position.toArray(),
      parts: K.parts.map((p, i) => ({ geo: p.geo, host: i ? 1 : 0, m: i ? new THREE.Matrix4().makeTranslation(free[0].t.position) : null, grade: D.FPNumbers.armorGrade })),
    });
    K.marks = () => D.FPNumbers.tank(spotKey, info, spotSrc);
    /** Look for those spots for about `ms` milliseconds. True once they are known. */
    K.marksAhead = (ms) => !D.FPNumbers.prepare || D.FPNumbers.prepare(spotKey, info, spotSrc, ms);
    kinds.set(key, K);
    return K;
  }
  /**
   * One geometry holding the detailed part followed by its light version, so the
   * detailed part is seen while the light one casts the shadow.
   */
  function withLite(g, lite) {
    if (g.index || lite.index) return g;
    const tail = new THREE.BufferGeometry();
    for (const k in g.attributes) {
      if (!lite.attributes[k]) return g;
      tail.setAttribute(k, lite.attributes[k]);
    }
    const both = D.FPAssets.mergeGeometries([g, tail]);
    if (!both) return g;
    both.userData.split = [g.attributes.position.count, lite.attributes.position.count];
    both.setDrawRange(0, both.userData.split[0]);
    return both;
  }
  function liteShadow(B) {
    const m = B.mesh, g = m.geometry, s = g.userData.split;
    if (s) {
      m.onBeforeShadow = () => g.setDrawRange(s[0], s[1]);
      m.onAfterShadow = () => g.setDrawRange(0, s[0]);
    }
    return B;
  }

  /** The full model of a vehicle, in the same paint, for close looks from the ornithopter. */
  function nearKind(K) {
    if (K.near !== undefined) return K.near;
    if (K.airNear) return K.airNear();
    if (K.airHeld && D.AirTanks) return D.AirTanks.repay(K);
    if (K.airOwe && D.AirTanks) return D.AirTanks.repay(K, nearKind);
    const job = K.making || makingNear(K);
    K.making = null;
    K.near = null;
    let s;
    do s = job.next(); while (!s.done);
    return (K.near = s.value);
  }
  /** Work on that model for about `ms` milliseconds ahead of need. True once it is ready. */
  function nearAhead(K, ms) {
    if (K.near !== undefined) return true;
    if (K.airHeld && D.AirTanks) { D.AirTanks.repay(K, null, true); return true; }
    if (K.airOwe && D.AirTanks) return D.AirTanks.repay(K, (k) => nearAhead(k, ms), true);
    const end = performance.now() + ms;
    if (!K.making) {
      if (D.FPWW1.prepare && !D.FPWW1.prepare(K.type, K.owner, false, ms)) return false;
      K.making = makingNear(K);
      return false;
    }
    for (;;) {
      let s;
      try { s = K.making.next(); } catch (e) { K.making = null; throw e; }
      if (s.done) {
        K.making = null;
        K.near = s.value;
        if (K.near) for (const p of K.near.parts) p.batch.mesh.visible = false;
        return true;
      }
      if (performance.now() > end) return false;
    }
  }
  function* makingNear(K) {
    const src = D.FPWW1.build(K.type, K.owner);
    src.traverse((o) => { if (o.isLOD) o.remove(o.levels[1].object); });
    if (D.AirTanks) D.AirTanks.keep(K, src);
    src.traverse((o) => { if (o.isMesh) for (const k of ['run', 'rim']) o.geometry.deleteAttribute(k); });
    const blob = src.getObjectByName('contact');
    if (blob) src.remove(blob);
    const mounts = D.FPWW1.mounts(src);
    D.FPWW1.aim(mounts, 0, 0, null);
    for (const m of mounts) if (m.arc) m.t.rotation.y = m.arc[0];
    const free = mounts.filter((m) => !m.arc);
    const geos = [mergeUnder(src, new Set(free.map((m) => m.t)))];
    yield;
    for (const m of free) { const g = mergeUnder(m.t, null); if (g) geos.push(g); }
    if (geos.length !== K.parts.length || !geos[0]) { if (K.making) D.FPWW1.numberSpots(src, true); return null; }
    for (let i = 0; i < geos.length; i++) { yield; geos[i] = withLite(geos[i], K.parts[i].geo); }
    if (D.AirRide) D.AirRide.rig(K, src, mounts, geos, K.parts);
    yield;
    const parts = geos.map((g, i) => {
      const p = K.parts[i];
      return { path: p.path, geo: g, batch: liteShadow(batch(g, p.batch.mesh.material, true, true)) };
    });
    if (D.AirPaint) D.AirPaint.parts(parts);
    return { parts, marks: D.FPWW1.numberSpots(src, true) };
  }

  // In a sandstorm, live units seen from the command camera keep more of their form and side color.
  const murk = { value: 0 };
  let murkK = 0;
  function clearThrough(m, tint) {
    const prev = m.onBeforeCompile, key = m.customProgramCacheKey;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.uMurk = murk;
      if (D.AirSmokeShade) D.AirSmokeShade.unit(sh);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uMurk;')
        .replace('#include <fog_fragment>', `if (uMurk > 0.0) {
          float grey = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, max(mix(vec3(grey), gl_FragColor.rgb, 1.3), 0.0) * 0.88 + ${tint} * 0.1, uMurk);
        }
        ` + THREE.ShaderChunk.fog_fragment.replace(/(float fogFactor = 1\.0 - exp\([^;]*;)/, '$1 fogFactor *= 1.0 - 0.5 * uMurk;'));
    };
    m.customProgramCacheKey = () => key.call(m) + '-murk';
    return m;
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
    const NRM = geo.attributes.normal;
    const tag = rep.map((v) => {
      const y = P.getY(v);
      // r: shade role. 0 cloth, 1 skin, 2 pack, 3 boots, 4 side, 5 belt, 6 legs, 7 puttees
      if (REG.getX(v) > 0.5 && (y < 1.4 || P.getZ(v) > 0.04)) return [1, 0];
      if (y < 0.16) return [3, 0];
      if (REG.getZ(v) > 0.5 && y > 0.9 && y < 1.5 && Math.abs(P.getX(v)) < 0.2) return [2, 0.0];
      if (y > 1.33 && y < 1.46) return [0, 0.75];
      if (Math.abs(y - 1.04) < 0.045 && Math.abs(P.getX(v)) < 0.2) return [5, 0];
      if (y < 0.45) return [7, 0];
      if (y < 0.95 && REG.getW(v) < 0.5) return [6, 0];
      return [0, 0];
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float team; attribute vec4 look; varying float vOpen; varying vec3 vTeam;')
        .replace('#include <color_vertex>', `#include <color_vertex>
          // look: rgb is this man's own shade of cloth, a how much earth is on his legs.
          vec3 cloth = color.rgb * look.rgb;
          cloth = mix(cloth, vec3(0.2, 0.15, 0.1), look.a * (1.0 - smoothstep(0.0, 0.7, position.y)) * 0.5);
          vOpen = mix(0.55, 1.0, smoothstep(0.0, 1.5, position.y));
          vColor.rgb = mix(cloth, instanceColor.rgb * (0.55 + color.g * 3.2), team);
          vTeam = instanceColor.rgb * (0.15 + team);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vOpen; varying vec3 vTeam;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.05;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.indirectDiffuse *= vOpen * 1.25;
          reflectedLight.directDiffuse *= mix(0.75, 1.1, vOpen);
          reflectedLight.indirectSpecular *= 0.3 * vOpen;
          reflectedLight.directSpecular *= 0.4;`);
    };
    mat.customProgramCacheKey = () => 'cmd-soldier';
    clearThrough(mat, 'vTeam');

    const clips = { carry: ['carry', 1, 0.2], ready: ['rifle-idle', 1, 0.5], ease: ['carry', 1, 0.8], run: ['rifle-run', 10], fire: ['rifle-fire', 3], die: ['death-d', 6], back: ['death-d', FALL.back.length], fore: ['death-a', FALL.fore.length] };
    const C = { dur: {}, sets: {} };
    for (const id in rigs) {
      const R = rigs[id];
      const U = R.uniform;
      const lift = (c, k) => new THREE.Color(c).multiplyScalar(k == null ? 1.3 : k);
      const legs = lift(U.cloth).multiply(new THREE.Color(U.legs[0], U.legs[1], U.legs[2])).multiplyScalar(0.78);
      const boots = lift('#201810');
      const role = [lift(U.cloth), lift('#8a6448', 1.1), lift(U.pack, 1.05), boots, lift('#444444'), lift(U.boots ? U.web : '#3a2f22'), legs, U.boots ? boots.clone().multiplyScalar(1.3) : legs.clone().lerp(lift('#8a8068'), 0.45)];
      // Shade of each vertex: the body's own folds and a falloff toward the ground.
      const shade = rep.map((v) => {
        const y = P.getY(v), open = REG.getY(v) || 1;
        let k = 0.45 + 0.65 * open;
        k *= 0.8 + 0.3 * Math.max(0, Math.min(1, y / 1.5));
        if (y > 1.5) k *= 0.75; // under the brim
        return k;
      });
      const holder = new THREE.Group();
      holder.add(R.model);
      const body = R.model.getObjectByName('soldierBody'), helm = R.model.getObjectByName('helmet'), rifle = R.model.getObjectByName('rifle');
      const mixer = new THREE.AnimationMixer(R.model);
      const set = {};
      // Low kit geometry in the same bone frames.
      const hg = new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.1, U.kind === 'brodie' ? 1.0 : 1.2, 1.15).translate(0, 0.04, 0.01).toNonIndexed();
      const brim = new THREE.CylinderGeometry(0.17, 0.19, 0.03, 8).scale(1, 1, 1.15).translate(0, U.kind === 'brodie' ? 0.06 : 0.02, 0.01).toNonIndexed();
      const rg = new THREE.BoxGeometry(0.065, 0.085, 0.75).translate(0, 0.045, 0.05).toNonIndexed();
      const bg = new THREE.BoxGeometry(0.04, 0.05, 0.52).translate(0, 0.06, 0.67).toNonIndexed();
      const wood = new THREE.Color('#4a3222'), iron = new THREE.Color('#2a2928');
      const hc = new THREE.Color(U.helmet).multiplyScalar(1.3);
      for (const name in clips) {
        const [clip, n, fixed] = clips[name];
        const c = R.clips[clip];
        const a = mixer.clipAction(c);
        a.play();
        const start = name === 'die' ? 0.2 : 0;
        const fall = FALL[name];
        C.dur[name] = fall ? FALL_SECS : c.duration - start;
        set[name] = [];
        for (let f = 0; f < n; f++) {
          a.time = fall ? Math.min(c.duration - 0.05, fall[f]) : fixed != null ? fixed * c.duration : name === 'die' ? start + ((c.duration - start - 0.05) * f) / (n - 1) : (c.duration * f) / n;
          mixer.update(0);
          if (name === 'ease') {
            // A looser stance: weight shifted, chest turned and head looking aside.
            const turn = (n, x, y, z) => { const b = R.model.getObjectByName(n); if (b) b.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))); };
            turn('Spine', 0.06, -0.15, 0.05); turn('Chest', -0.1, -0.2, 0); turn('Head', 0, 0.6, 0);
          }
          holder.updateMatrixWorld(true);
          body.skeleton.update();
          const pos = [], col = [], team = [], idx = I.slice(), nor = [];
          const v = new THREE.Vector3(), w = new THREE.Vector3();
          rep.forEach((src, i) => {
            v.fromBufferAttribute(P, src);
            w.fromBufferAttribute(NRM, src).multiplyScalar(0.05).add(v);
            body.applyBoneTransform(src, v);
            body.applyBoneTransform(src, w);
            v.applyMatrix4(body.matrixWorld);
            w.applyMatrix4(body.matrixWorld).sub(v).normalize();
            pos.push(v.x, v.y, v.z);
            nor.push(w.x, w.y, w.z);
            const [r, t] = tag[i];
            const cc = role[r], k = shade[i];
            col.push(cc.r * k, cc.g * k, cc.b * k);
            team.push(t);
          });
          let raise = 0;
          if (fall) {
            // Rest the body on the sand: the clip sinks it, and these men are drawn large.
            const ys = [];
            for (let i = 1; i < pos.length; i += 3) ys.push(pos[i]);
            ys.sort((p, q) => p - q);
            raise = Math.max(0, Math.min(0.22, 0.01 - ys[Math.floor(ys.length * 0.06)])) * ease(0.2, 0.7, f / (n - 1));
            for (let i = 1; i < pos.length; i += 3) pos[i] += raise;
          }
          const kit = (g, m, base, t) => {
            const o = pos.length / 3, p = g.attributes.position, q = g.attributes.normal;
            for (let i = 0; i < p.count; i++) {
              v.fromBufferAttribute(p, i).applyMatrix4(m);
              w.fromBufferAttribute(q, i).transformDirection(m);
              pos.push(v.x, v.y, v.z); nor.push(w.x, w.y, w.z); col.push(base.r, base.g, base.b); team.push(t); idx.push(o + i);
            }
          };
          let held = name === 'die' && f > 1 ? new THREE.Matrix4().makeRotationY(0.6).setPosition(0.5, 0.05, 0) : rifle.matrixWorld;
          let hat = helm.matrixWorld;
          if (fall) {
            hat = new THREE.Matrix4().makeTranslation(0, raise, 0).multiply(helm.matrixWorld);
            const hand = new THREE.Matrix4().makeTranslation(0, raise, 0).multiply(rifle.matrixWorld);
            const lie = new THREE.Matrix4().makeRotationY(name === 'fore' ? 0.3 : -0.25).setPosition(name === 'fore' ? 0.6 : -0.75, 0.04, name === 'fore' ? -0.9 : 0.45);
            if (f === 1) set[name].let = hand;
            if (f < 2) held = hand;
            else {
              // The rifle leaves his hands and drops beside him.
              const k = Math.min(1, (f - 1) / 4), p0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3(), p1 = new THREE.Vector3(), q1 = new THREE.Quaternion();
              set[name].let.decompose(p0, q0, s0);
              lie.decompose(p1, q1, new THREE.Vector3());
              p0.x += (p1.x - p0.x) * k; p0.z += (p1.z - p0.z) * k; p0.y += (p1.y - p0.y) * k * k;
              held = new THREE.Matrix4().compose(p0, q0.slerp(q1, k), s0);
            }
          }
          kit(rg, held, wood, 0);
          kit(bg, held, iron, 0);
          kit(hg, hat, hc, 0.55);
          kit(brim, hat, hc, 0.2);
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
          g.setAttribute('team', new THREE.Float32BufferAttribute(team, 1));
          g.setIndex(idx);
          // Plump the limbs so the figure holds together at a few pixels.
          g.computeVertexNormals();
          const gp = g.attributes.position, gnm = g.attributes.normal;
          for (let i = 0; i < rep.length; i++) {
            gp.setXYZ(i, gp.getX(i) + gnm.getX(i) * 0.022, gp.getY(i) + gnm.getY(i) * 0.02, gp.getZ(i) + gnm.getZ(i) * 0.022);
            // Keep the smooth normals of the full figure, turned to agree with the winding.
            v.fromBufferAttribute(gnm, i);
            w.fromArray(nor, i * 3);
            if (w.dot(v) < 0) w.negate();
            w.lerp(v, 0.3).normalize().toArray(nor, i * 3);
          }
          g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
          const b = batch(g, mat, true, true, true);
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
  /** Soft shade on the ground: a dense core where the unit stands and a wide, faint skirt. */
  function shadeDecal(geo, boxy, core, opacity) {
    const S = 64, d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(u, v), b = Math.max(Math.abs(u), Math.abs(v)) * boxy + r * (1 - boxy);
      const o = (y * S + x) * 4;
      const t = Math.max(0, Math.min(1, (1 - b) / (1 - core)));
      d[o] = d[o + 1] = d[o + 2] = 255;
      d[o + 3] = 255 * Math.pow(t, 1.3) * (0.6 + 0.4 * t) * Math.min(1, t * 3);
    }
    const t = new THREE.DataTexture(d, S, S); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    const blob = batch(geo, new THREE.MeshBasicMaterial({ map: t, color: 0x000000, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), false);
    blob.mesh.renderOrder = 0;
    return blob;
  }

  function decals() {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blob = shadeDecal(geo, 0.5, 0.45, 0.9);
    const foot = shadeDecal(geo, 0, 0.25, 0.8);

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
    clearThrough(fm, 'diffuseColor.rgb');
    const flag = batch(g, fm, false, true);
    return { blob, foot, flag, U };
  }

  let tmp, tmp2, tilt, wreckMat = null;
  const wrecks = new Map();

  // ---------- wrecks seen from the command camera ----------
  // The hull is knocked onto one side and settles low, its deck is torn open over the fire,
  // a free turret is thrown or knocked askew, and a track and plates lie on scorched sand.
  const ease = (a, b, t) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
  const burnClock = { value: 0 };
  let litter = null, alive = [], aliveN = 0, wreckN = 0, wrecksSeen = 0, wE, wQ, wP, wS, wG, wM;

  function charMaterial(a, b, top) {
    const m = D.FPArmor.material({ burnt: true });
    const prev = m.onBeforeCompile;
    const U = { holeA: { value: new THREE.Vector4(...a) }, holeB: { value: new THREE.Vector4(...b) }, hullTop: { value: top }, burnT: burnClock };
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <color_vertex>', 'vColor = vec3(color.rgb); vW = instanceColor;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform vec4 holeA; uniform vec4 holeB; uniform float hullTop; uniform float burnT;')
        .replace(/if \(burnt > 0\.5\) \{[\s\S]*?kR = 0\.85; kM = 0\.15;\s*\}/, `
          // vW: x heat left in the hull, y this wreck's own pattern, z how far the fire has charred it.
          vec3 wGlow = vec3(0.0);
          {
            vec3 q = vP + vW.y * 23.0;
            float b1 = kn(q * 0.9) * 0.65 + kn(q * 2.7) * 0.35;
            float rag = (b1 - 0.5) * 1.1 + (kn(q * 4.3) - 0.5) * 0.5;
            float da = holeA.w > 0.0 ? length((vP - holeA.xyz) * vec3(1.15, 0.55, 0.85)) / holeA.w + rag : 9.0;
            float db = holeB.w > 0.0 ? length((vP - holeB.xyz) * vec3(1.0, 0.6, 1.0)) / holeB.w + rag * 0.6 : 9.0;
            float d = min(da, db);
            float hole = 1.0 - smoothstep(0.86, 1.0, d);
            float soot = 1.0 - smoothstep(1.0, 3.0, d);
            float lum = dot(col, vec3(0.333));
            // Heat-scaled plate: grey ash, brown oxide and black soot, light enough that the form reads.
            vec3 oxide = mix(vec3(0.042, 0.033, 0.028), vec3(0.115, 0.06, 0.034), smoothstep(0.35, 0.75, b1 + det2.r * 0.8));
            vec3 ch = mix(oxide, vec3(0.11, 0.1, 0.09), smoothstep(0.58, 0.8, kn(q * 1.7 + 5.0)) * 0.45 * up);
            ch = mix(ch, vec3(0.03, 0.027, 0.025), clamp(soot * 0.85 + smoothstep(0.6, 0.8, 1.0 - b1) * 0.5, 0.0, 1.0));
            ch *= (1.0 + det.r * 1.6 + det2.r * 0.8) * mix(0.55, 1.0, kO);
            // A few scraps of scorched paint survive far from the fire.
            ch = mix(ch, vec3(lum) * 0.55, smoothstep(0.62, 0.75, b1) * (1.0 - soot) * 0.5);
            if (kind > 2.5 && kind < 3.5) ch *= 0.6;
            if (kind > 3.5 && kind < 6.5) ch = vec3(0.02);
            float form = mix(0.6, 1.15, smoothstep(0.0, hullTop, height)) * mix(0.8, 1.12, smoothstep(-0.2, 0.9, N0.y));
            ch *= form;
            col = mix(col * 0.8, ch, vW.z);
            col = mix(col, vec3(0.006, 0.005, 0.005), hole * vW.z);
            kR = 0.92; kM = 0.05; kO *= 1.0 - hole * 0.9; kN *= 1.0 - hole;
            if (vW.x > 0.01) {
              float bed = kn(vP * 3.0 + vec3(0.0, -burnT * 0.5, vW.y * 9.0)) * 0.7 + kn(vP * 7.0 + vec3(burnT * 0.4, 0.0, 0.0)) * 0.3;
              float ember = smoothstep(0.95 - vW.x * 0.5, 1.35 - vW.x * 0.4, bed + (1.0 - d) * 0.45);
              wGlow = mix(vec3(1.2, 0.2, 0.03), vec3(2.4, 0.8, 0.16), ember) * ember * hole * vW.x + vec3(0.4, 0.1, 0.02) * (1.0 - smoothstep(0.9, 1.5, d)) * vW.x * 0.3;
            }
          }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += wGlow;');
    };
    m.customProgramCacheKey = () => 'cmd-wreck';
    return m;
  }

  /** Highest point of the hull over (x, z), in the model's meters. */
  function deckAt(geo, x, z, fall) {
    const P = geo.attributes.position, I = geo.index, n = I ? I.count : P.count;
    let top = -1;
    for (let i = 0; i < n; i += 3) {
      const a = I ? I.getX(i) : i, b = I ? I.getX(i + 1) : i + 1, c = I ? I.getX(i + 2) : i + 2;
      const ax = P.getX(a), az = P.getZ(a), bx = P.getX(b) - ax, bz = P.getZ(b) - az, cx = P.getX(c) - ax, cz = P.getZ(c) - az;
      const d = bx * cz - cx * bz;
      if (Math.abs(d) < 1e-6) continue;
      const u = ((x - ax) * cz - cx * (z - az)) / d, v = (bx * (z - az) - (x - ax) * bz) / d;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const y = P.getY(a);
      top = Math.max(top, y + u * (P.getY(b) - y) + v * (P.getY(c) - y));
    }
    return top > 0.3 ? top : fall;
  }

  /** A copy of the hull whose upper works have sagged and buckled. */
  function buckled(geo, hole, H, L, half) {
    const g = geo.clone(), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      const k = ease(H * 0.3, H, y);
      // One rear quarter has caved in, which breaks the outline seen from above.
      const c = ease(0.05, 0.45, z / L) * ease(-0.3, 0.9, x / half);
      const d = Math.hypot(x - hole[0], z - hole[2]) / (hole[3] * 1.8);
      const cave = Math.max(0, 1 - d * d);
      P.setXYZ(i, (x * (1 + 0.08 * k) + Math.sin(z * 1.3) * 0.08 * k) * (1 - 0.16 * c), (y - k * (cave * H * 0.2 + (0.5 + 0.5 * Math.sin(z * 0.9 + x)) * H * 0.08)) * (1 - 0.3 * c), z - c * L * 0.05);
    }
    g.computeBoundingSphere();
    return g;
  }

  function brokenKind(K) {
    if (K.broken) return K.broken;
    const I = K.info, hull = K.parts[0].geo, L = I.len, H = I.height, half = I.half || 1.5;
    const tur = K.parts[1] && K.tree.children[K.parts[1].path[0]].position;
    let mz = L * 0.14;
    if (tur && Math.abs(tur.z - mz) < 1.3) mz = Math.min(L * 0.32, tur.z + 1.4);
    const r = Math.max(0.5, Math.min(1.25, half * 0.52));
    const a = [0, deckAt(hull, 0, mz, H * 0.7), mz, r];
    let b;
    if (tur) b = [tur.x, tur.y, tur.z, Math.max(0.5, Math.min(1.1, half * 0.5))];
    else { const z = -L * 0.16, x = half * 0.15; b = [x, deckAt(hull, x, z, H * 0.7), z, r * 0.6]; }
    const parts = [batch(buckled(hull, a, H, L, half), charMaterial(a, b, H), true, true)];
    for (let i = 1; i < K.parts.length; i++) parts.push(batch(K.parts[i].geo, charMaterial([0, -9, 0, 0], [0, 0, 0, 0], H), true, true));
    return (K.broken = { parts, a, b });
  }

  function litterKit() {
    if (litter) return litter;
    wE = new THREE.Euler(0, 0, 0, 'YXZ'); wQ = new THREE.Quaternion(); wP = new THREE.Vector3(); wS = new THREE.Vector3(); wG = new THREE.Matrix4(); wM = new THREE.Matrix4();
    const tint = (g, c) => {
      g = g.index ? g.toNonIndexed() : g;
      g.deleteAttribute('uv');
      const n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set(c, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      return g;
    };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.1 });
    // A length of thrown track, 0.6 wide and 3.6 long, curling aside.
    const links = [];
    for (let i = 0; i < 12; i++) {
      const t = i / 11, x = t * t * 0.9, z = (t - 0.5) * 3.6, k = 0.75 + hash(i, 5) * 0.5, an = Math.atan2(1.8 * t, 3.6);
      links.push(tint(new THREE.BoxGeometry(0.6, 0.08, 0.36).rotateY(an).translate(x, 0.04, z), [0.028 * k, 0.024 * k, 0.021 * k]));
      links.push(tint(new THREE.BoxGeometry(0.62, 0.06, 0.12).rotateY(an).translate(x, 0.1, z), [0.07 * k, 0.05 * k, 0.038 * k]));
    }
    // A torn plate, creased across the middle.
    const pg = new THREE.BoxGeometry(1, 0.07, 0.8, 2, 1, 2), pp = pg.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const x = pp.getX(i), z = pp.getZ(i);
      pp.setXYZ(i, x * (z > 0.3 ? 0.7 : 1) + (x > 0.4 && z < -0.3 ? 0.15 : 0), pp.getY(i) + Math.abs(x) * 0.35 + (z > 0.3 ? 0.08 : 0), z * (x < -0.4 ? 0.75 : 1));
    }
    const plate = tint(pg, [0.06, 0.042, 0.032]);
    plate.computeVertexNormals();
    // Scorched ground: a sooty core and ragged streaks thrown outward.
    const S = 128, d = new Uint8Array(S * S * 4);
    const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, h = (p, q) => hash(p * 31.7 + q * 7.1, 3); const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v); return (h(i, j) * (1 - su) + h(i + 1, j) * su) * (1 - sv) + (h(i, j + 1) * (1 - su) + h(i + 1, j + 1) * su) * sv; };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = ((x + 0.5) / S) * 2 - 1, v = ((y + 0.5) / S) * 2 - 1, r = Math.hypot(u, v), an = Math.atan2(v, u);
      const n = vn(u * 4 + 9, v * 4 + 9) * 0.55 + vn(u * 11 + 3, v * 11 + 5) * 0.3 + vn(u * 27, v * 27) * 0.15;
      const streak = vn(Math.cos(an) * 3.5 + 20, Math.sin(an) * 3.5 + 20);
      const e = r + (n - 0.5) * 0.55 + (streak - 0.5) * 0.4;
      const al = (1 - ease(0.35, 0.9, e)) * (1 - ease(0.8, 0.98, r)) * (0.75 + 0.35 * n);
      const o = (y * S + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = 255 * Math.min(1, al);
    }
    const t = new THREE.DataTexture(d, S, S);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    const sm = new THREE.MeshBasicMaterial({ map: t, color: 0x120c08, transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
    sm.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 look; varying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = look.x;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
    };
    sm.customProgramCacheKey = () => 'cmd-scorch';
    const scorch = batch(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), sm, false, false, true);
    scorch.mesh.renderOrder = -1;
    return (litter = { track: batch(D.FPAssets.mergeGeometries(links), mat, false), plate: batch(plate, mat, false), scorch, fade: [0, 0, 0, 0] });
  }

  function breakUp(v, C) {
    const o = v.obj, K = C.K, I = K.info, L = I.len, H = I.height, half = I.half || 1.5;
    const id = v.u ? v.u.id : Math.round(o.position.x * 7 + o.position.z * 13);
    const h = (k) => hash(id, k + 40);
    const side = h(1) < 0.5 ? -1 : 1;
    const W = { t: v.u ? 0 : 30, id, side, B: brokenKind(K), col: new THREE.Color(), flat: 0, y: o.position.y, rx: o.rotation.x, rz: o.rotation.z, ry: o.rotation.y, quiet: 0 };
    W.roll = -side * (0.09 + h(2) * 0.08);
    W.pitch = (h(3) - 0.5) * 0.12;
    W.yaw = (h(4) - 0.5) * 0.3;
    W.drop = H * (0.16 + h(5) * 0.06);
    const sparse = wrecksSeen > 8;
    W.bits = [];
    const n = sparse ? 2 : 5, blow = h(15) * 6.283;
    for (let i = 0; i < n; i++) {
      // Most of it is thrown one way.
      const a = i < n - 1 ? blow + (h(10 + i) - 0.5) * 2.6 : blow + 3 + h(10 + i), out = 0.3 + h(20 + i) * 2.0;
      W.bits.push({ x: Math.cos(a) * (half + out), z: Math.sin(a) * (L * 0.5 + out), s: (i === 0 ? 1.25 : 0.4 + h(30 + i) * 0.55) * Math.min(1.3, 0.6 + L * 0.09), yaw: h(50 + i) * 6.28, tip: (h(60 + i) - 0.5) * 0.5, up: 2 + h(70 + i) * 3, dur: 0.7 + h(80 + i) * 0.6 });
    }
    W.end = h(6) < 0.5 ? -1 : 1;
    if (K.parts[1]) {
      const c = o.children[K.parts[1].path[0]];
      const g = K.parts[1].geo; if (!g.boundingBox) g.computeBoundingBox();
      const th = g.boundingBox.max.y;
      W.tur = { c, p: c.position.clone(), yaw: c.rotation.y, thrown: h(7) < 0.6, spin: (h(8) - 0.5) * 2.4 };
      if (W.tur.thrown) Object.assign(W.tur, { x: -side * (half + 0.9 + h(9) * 0.8), z: c.position.z + (h(11) - 0.5) * L * 0.5, y: th * 0.35, rx: 0.25, rz: side * 1.25, up: 3.5 + h(12) * 1.5 });
      else Object.assign(W.tur, { x: c.position.x - side * 0.35, z: c.position.z + 0.2, y: c.position.y - 0.05, rx: -0.22, rz: side * 0.3, up: 0.8 });
    }
    litterKit();
    return (C.broken = W);
  }

  function drawBroken(v, o, C, dt) {
    const W = C.broken || breakUp(v, C), K = C.K, I = K.info, s = C.s, H = I.height;
    wreckN++;
    W.t += Math.max(0, dt);
    const t = W.t, p = o.position;
    // How far view.js or the inset has sunk this wreck on its way out.
    const gone = Math.max(0, Math.min(1, W.sink != null ? W.sink : (W.y - p.y) / (v.info.height * 1.2)));
    // Give way under anything alive that drives or walks over the wreck.
    let over = 0;
    const reachW = v.info.len * 0.45;
    for (let i = 0; i < aliveN; i++) {
      const A = alive[i], dx = A[0] - p.x, dz = A[1] - p.z, r = reachW + A[2];
      if (dx > r || dx < -r || dz > r || dz < -r) continue;
      over = Math.max(over, 1 - ease(r * 0.55, r, Math.hypot(dx, dz)));
    }
    W.flat += (over - W.flat) * Math.min(1, Math.max(0, dt) * 5);
    const low = 1 - W.flat * 0.75;
    const ground = p.y + v.info.height * (0.12 + gone * 1.2);
    // Ground frame in the model's meters.
    wG.compose(wP.set(p.x, ground, p.z), wQ.setFromEuler(wE.set(W.rx, W.ry, W.rz)), wS.set(s, s, s));
    const sinkBy = gone * H * 1.3;

    const settle = ease(0.05, 0.9, t), hop = t < 0.6 ? Math.sin((t / 0.6) * Math.PI) * 0.35 : 0;
    const heat = Math.max(0, 1 - t / 30) * (1 - W.quiet * 0.5) * (1 - gone);
    W.col.setRGB(heat, hash(W.id, 99), ease(0, 0.7, t));
    wM.compose(wP.set(0, hop - W.drop * settle * low - sinkBy, 0), wQ.setFromEuler(wE.set(W.pitch * settle + hop * 0.3, W.yaw * settle, W.roll * settle * low)), wS.set(1, (1 - 0.1 * settle) * low, 1)).premultiply(wG);
    W.B.parts[0].add(wM, W.col);
    // Plates of the deck peeled back around the breach.
    const A = W.B.a;
    for (let i = 0; i < 3 && settle > 0; i++) {
      const an = W.id * 0.7 + i * 2.1, q = A[3] * 0.75 * settle;
      tmp.compose(wP.set(A[0] + Math.cos(an) * A[3] * 1.05, A[1] - H * 0.02, A[2] + Math.sin(an) * A[3] * 1.3), wQ.setFromEuler(wE.set(0, -an, 0.75 + i * 0.2)), wS.set(q, q * 1.4, q * 1.1));
      litter.plate.add(tmp.premultiply(wM));
    }
    if (W.tur) {
      const T = W.tur, dur = T.thrown ? 1.3 : 0.7, k = Math.min(1, t / dur), e = T.thrown ? k : 1 - (1 - k) * (1 - k), arc = Math.sin(k * Math.PI) * T.up;
      tmp2.compose(wP.set(T.p.x + (T.x - T.p.x) * e, T.p.y + (T.y - T.p.y) * e + arc - (T.thrown ? sinkBy : 0), T.p.z + (T.z - T.p.z) * e), wQ.setFromEuler(wE.set(T.rx * e + (T.thrown ? arc * 0.25 : 0), T.yaw + T.spin * e, T.rz * e)), wS.set(1, 1, 1));
      if (T.thrown) {
        tmp.makeScale(1, low, 1).premultiply(wG).multiply(tmp2);
        W.B.parts[1].add(tmp, W.col);
      } else W.B.parts[1].add(tmp2.premultiply(wM), W.col);
      for (let i = 2; i < K.parts.length; i++) W.B.parts[i].add(tmp.multiplyMatrices(wM, o.children[K.parts[i].path[0]].matrix), W.col);
    }
    const fade = ease(0.1, 1.2, t) * (1 - gone);
    if (fade > 0.01) {
      const R = I.len * 1.9;
      litter.fade[0] = fade;
      litter.scorch.add(tmp.makeRotationY(W.id * 1.7).scale(wS.set(R, 1, R)).setPosition(0, 0.2, 0).premultiply(wG), null, 1, litter.fade);
    }
    if (gone < 1) {
      const tw = Math.max(0.45, I.treadW || 0.6) / 0.6, tl = I.len * 0.5 * ease(0.2, 0.9, t) + 0.01;
      tmp.compose(wP.set(W.side * (I.tread || I.half * 0.8), 0.06 - gone, W.end * (I.len * 0.25 + tl * 0.5)), wQ.setFromEuler(wE.set(0, (W.end > 0 ? 0 : Math.PI) + (W.side * W.end < 0 ? -0.45 : 0), 0)), wS.set(tw, 1.5, tl / 3.6));
      litter.track.add(tmp.premultiply(wG));
      for (const b of W.bits) {
        const k = Math.min(1, t / b.dur);
        tmp.compose(wP.set(b.x * k, H * 0.6 * (1 - k) + Math.sin(k * Math.PI) * b.up + 0.08 - gone, b.z * k), wQ.setFromEuler(wE.set(b.tip + (1 - k) * 5, b.yaw, (1 - k) * 3)), wS.set(b.s, b.s, b.s));
        litter.plate.add(tmp.premultiply(wG));
      }
    }
    const own = K.shade;
    tmp.makeScale(own[0], 1, own[1]).setPosition(0, 0.25 - sinkBy, own[2]).premultiply(wG);
    drawn.blob.add(tmp);
  }

  /** In a crowded field only the newest few wrecks keep a full column of smoke. */
  const BLAZES = 6;
  function tend(remains, fx, dt) {
    let rank = 0;
    for (let i = remains.length - 1; i >= 0; i--) {
      const r = remains[i];
      const C = !r.man && r.v.obj.crowd, W = C && C.broken;
      if (W) (W.sink = Math.min(1, r.sink + (r.out ? dt / r.out : 0))), (W.t = r.age);
      if (r.man || r.out) continue;
      rank++;
      if (!W) continue;
      const quiet = rank > BLAZES || W.flat > 0.5;
      W.quiet += ((quiet ? 1 : 0) - W.quiet) * Math.min(1, dt * 1.5);
      if (rank > 10 && r.age > 8) r.left = Math.min(r.left, 6);
      if (!quiet) continue;
      r.emit = Math.max(r.emit, 0.5);
      r.bang = Math.max(r.bang, 1);
      W.puff = (W.puff || 0) - dt;
      if (W.puff <= 0 && r.v.obj.visible && W.flat < 0.5) {
        W.puff = 0.45 + Math.random() * 0.3;
        const sp = r.spots[0];
        fx.burn(sp.x, sp.y, sp.z, rank > 10 ? 0.3 : 0.45, r);
      }
    }
  }

  /** Drawn length in meters for each class: small machines grow more, order is kept. */
  function scaleFor(info) {
    return (6.4 + (info.len - 4.2) * 1.12) / info.len;
  }
  const MAN = 4.3;
  let made = 0;

  // ---------- squads seen from the command camera and the ornithopter ----------
  // Each man keeps his own place on the ground and turns where he stands, so a squad
  // that changes course does not wheel about its middle. Brief shoves neither turn
  // the men nor throw them in and out of a run.
  const FALL_SECS = 1.05;
  // Moments of the two death clips, spaced over the part in which the body goes down.
  const FALL = {
    back: [0.3, 0.5, 0.72, 0.86, 0.95, 1.02, 1.08, 1.14, 1.2, 1.27, 1.36, 1.6],
    fore: [1.6, 1.85, 2.1, 2.35, 2.7, 3.05, 3.22, 3.34, 3.45, 3.56, 3.68, 3.95],
  };
  const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
  const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
  let frameNo = 0, airFrame = 0; // the tactical map draws its own frames between those of a flight

  /** Stand every man in his slot of the formation. */
  function muster(C, x, z, yaw) {
    const sp = C.s * 1.15, c = Math.cos(yaw), s = Math.sin(yaw);
    const Q = (C.q = { x, z, vx: 0, vz: 0, run: false, go: 0, dwell: 1, aim: 0, head: yaw, lay: yaw, want: yaw, held: 0, seen: frameNo, top: 7, course: yaw, steady: 0, men: [] });
    C.men.forEach((m, i) => {
      const id = (m.look ? m.look[3] * 977 : 3) + i * 13 + 1;
      const ox = (m.x * c + m.z * s) * sp, oz = (-m.x * s + m.z * c) * sp;
      Q.men.push({ ox, oz, tx: ox, tz: oz, yaw: yaw + m.yaw, rate: 7 + hash(id, 21) * 3, lag: hash(id, 22) * 0.12, dx: 0, dz: 0, hull: null, side: 0, step: 0, drift: 0, id });
    });
    return Q;
  }

  /** Take up a squad again that was out of sight: its men stand as they stood. */
  function resume(C, Q, x, z, yaw) {
    Object.assign(Q, { x, z, vx: 0, vz: 0, run: false, go: 0, dwell: 1, aim: 0, head: yaw, want: yaw, held: 0, course: yaw, steady: 0 });
    if (Q.berth && D.AirBerth) D.AirBerth.drop(Q);
    Q.men.forEach((M, i) => { M.yaw = yaw + C.men[i].yaw; M.tx = M.ox; M.tz = M.oz; M.dx = M.dz = M.step = M.drift = 0; M.hull = null; M.w = null; });
    return Q;
  }

  // Where each squad's men stood when last drawn, so that another view finds them there.
  let kept = new Map(), keptFor = null;
  function keep(g, id, C) {
    if (keptFor !== g) (kept = new Map()), (keptFor = g);
    if (kept.size > 2000) kept.clear();
    kept.set(id, C);
  }
  function recall(g, id, C) {
    const O = keptFor === g ? kept.get(id) : null;
    if (!O || O === C || !O.q || O.q.men.length !== C.q.men.length) return;
    const k = C.s / O.s;
    C.q.lay = O.q.lay;
    C.q.men.forEach((M, i) => { M.ox = M.tx = O.q.men[i].ox * k; M.oz = M.tz = O.q.men[i].oz * k; });
  }

  /**
   * On a new course each man runs on in the lane he finds himself in. Only where
   * one would tread on another's heels do the two ease apart sideways.
   */
  function reform(C, Q, yaw) {
    const n = Q.men.length, c = Math.cos(yaw), s = Math.sin(yaw);
    Q.lay = yaw;
    for (const M of Q.men) (M.tx = M.ox), (M.tz = M.oz);
    if (n < 2) return;
    // Across the course (x) and along it (z, growing toward the rear).
    const L = Q.men.map((M) => ({ M, x: M.ox * c - M.oz * s, z: M.ox * s + M.oz * c })).sort((a, b) => a.x - b.x);
    const gap = C.s * 0.55;
    let tight = false;
    for (let i = 1; i < n; i++) if (L[i].x - L[i - 1].x < gap * 0.8) tight = true;
    if (!tight) return;
    const mid = L.reduce((a, l) => a + l.x, 0) / n;
    for (let it = 0; it < 12; it++) for (let i = 1; i < n; i++) {
      const lack = gap - (L[i].x - L[i - 1].x);
      if (lack > 0) (L[i - 1].x -= lack / 2), (L[i].x += lack / 2);
    }
    // Stay about the middle of the squad and no further out than the formation reaches.
    const off = L.reduce((a, l) => a + l.x, 0) / n - mid * 0.5, most = C.s * 1.1;
    for (const l of L) {
      l.x -= off;
      const r = Math.hypot(l.x, l.z);
      if (r > most) l.z *= Math.sqrt(Math.max(0, most * most - l.x * l.x)) / Math.max(1e-6, Math.abs(l.z));
      l.M.tx = l.x * c + l.z * s; l.M.tz = -l.x * s + l.z * c;
    }
  }

  /** Advance a living squad. `top` is its usual full speed, `face` the yaw its unit looks along. */
  function march(C, dt, x, z, mps, top, face, aiming) {
    let Q = C.q;
    if (!Q || Math.hypot(x - Q.x, z - Q.z) > 12 + mps * dt) Q = muster(C, x, z, face);
    const mx = x - Q.x, mz = z - Q.z;
    Q.x = x; Q.z = z; Q.top = top;
    if (dt > 0) {
      const k = 1 - Math.exp(-dt / 0.1);
      Q.vx += (mx / dt - Q.vx) * k;
      Q.vz += (mz / dt - Q.vz) * k;
      const net = Math.hypot(Q.vx, Q.vz);
      Q.aim = aiming ? 1.5 : Math.max(0, Q.aim - dt);
      Q.dwell += dt;
      // Net progress counts: a squad jostled back and forth is not running anywhere.
      const moving = Q.run ? (mps > top * 0.2 && net > top * 0.15) || net > top * 0.35 : mps > top * 0.35 && net > top * 0.3;
      Q.go = moving === Q.run ? 0 : Q.go + dt;
      if (Q.go > (Q.run ? 0.25 : 0.05) && Q.dwell > 0.4) (Q.run = !Q.run), (Q.go = 0), (Q.dwell = 0);

      let want = Q.head;
      if (Q.run && net > top * 0.35) want = yawOf(Q.vx, Q.vz);
      else if (!Q.run) want = face;
      if (Math.abs(wrap(want - Q.head)) < 0.7) (Q.head = want), (Q.held = 0);
      else {
        // A sharp change of course must hold for a moment before the men follow it.
        Q.held = Math.abs(wrap(want - Q.want)) < 0.8 ? Q.held + dt : dt;
        Q.want = want;
        if (Q.held > (Q.aim > 0 ? (Q.run ? 0.2 : 0.12) : 0.04)) (Q.head = want), (Q.held = 0);
      }
      // Lanes are chosen once the new course has settled.
      if (Math.abs(wrap(Q.head - Q.course)) < 0.15) Q.steady += dt;
      else (Q.course = Q.head), (Q.steady = 0);
      if (Q.run && Q.dwell > 0.8 && Q.steady > 0.3 && net > top * 0.5 && Math.abs(wrap(Q.head - Q.lay)) > 0.5) reform(C, Q, Q.head);
      for (let i = 0; i < Q.men.length; i++) {
        const M = Q.men[i], m = C.men[i];
        // Men close up on their course while running and keep their own stance at rest.
        let to = Q.head + m.yaw * (Q.run ? 0.3 : Q.aim > 0 ? 0.4 : 1);
        const ex = M.tx - M.ox, ez = M.tz - M.oz, e = Math.hypot(ex, ez);
        if (Q.run && e > 1e-3 && net > top * 0.35) {
          // Ease across into his lane, gathering and shedding pace, facing the way he goes.
          const most = net * 0.15;
          M.drift = Math.min(most, e * 1.5 + 0.02 * C.s, M.drift + most * 1.5 * dt);
          const g = Math.min(1, (M.drift * dt) / e);
          M.ox += ex * g; M.oz += ez * g;
          to += wrap(yawOf(Q.vx + (ex / e) * M.drift, Q.vz + (ez / e) * M.drift) - yawOf(Q.vx, Q.vz));
        } else M.drift = 0;
        const d = wrap(to - M.yaw), lim = Math.min(M.rate, Math.abs(d) * 10 + 0.8) * dt;
        M.yaw = wrap(M.yaw + Math.max(-lim, Math.min(lim, d)));
      }
    }
    C.anim = Q.run ? 'run' : Q.aim > 0 ? 'fire' : 'carry';
    // The baked stride carries a man about 3 of his own meters a second.
    return Q.run ? Math.max(0.45, Math.min(1.7, Math.max(mps, Math.hypot(Q.vx, Q.vz)) / (3 * C.s))) : 1;
  }

  // Hulls drawn in the last frame, which men on foot step around.
  let hulls = [], hullN = 0, was = [], wasN = 0;
  const nearH = [], dodgeTo = [0, 0], PAD = 1.1, ROAM = 6;
  function noteHull(o, C) {
    const H = hulls[hullN] || (hulls[hullN] = {});
    hullN++;
    const I = C.K.info, a = o.rotation.y;
    H.id = C; H.x = o.position.x; H.z = o.position.z; H.c = Math.cos(a); H.s = Math.sin(a);
    H.w = (I.half || 1.5) * C.s; H.l = I.len * 0.5 * C.s; H.r = Math.hypot(H.w, H.l);
  }
  function swapHulls() {
    const t = was; was = hulls; wasN = hullN; hulls = t; hullN = 0;
  }
  /** The way out for a man whose place (hx, hz) lies inside one of the first n near hulls. */
  function aside(M, hx, hz, n, out, vx = 0, vz = 0) {
    out[0] = out[1] = 0;
    let kept = null;
    for (let i = 0; i < n; i++) {
      const H = nearH[i], rx = hx - H.x, rz = hz - H.z;
      const lx = rx * H.c - rz * H.s, lz = rx * H.s + rz * H.c;
      const w = H.w + PAD, l = H.l + PAD, mine = M.hull === H.id, slack = mine ? 0.6 : 0;
      if (Math.abs(lx) > w + slack || Math.abs(lz) > l + slack) continue;
      // Leave by the nearest side, judged from where he stands now, and keep to it.
      const cx = M.dx * H.c - M.dz * H.s, cz = M.dx * H.s + M.dz * H.c;
      const cost = [w - lx + Math.max(0, -cx), w + lx + Math.max(0, cx), l - lz + Math.max(0, -cz), l + lz + Math.max(0, cz)];
      // On the move, step aside across the line of travel.
      const sp = Math.hypot(vx, vz);
      if (sp > 1) {
        const ax = Math.abs(vx * H.c - vz * H.s) / sp, az = Math.abs(vx * H.s + vz * H.c) / sp;
        cost[0] += ax * 5; cost[1] += ax * 5; cost[2] += az * 5; cost[3] += az * 5;
      }
      let side = 0;
      for (let j = 1; j < 4; j++) if (cost[j] < cost[side]) side = j;
      if (mine && cost[M.side] < cost[side] + 3) side = M.side;
      const px = side === 0 ? w - lx : side === 1 ? -w - lx : 0, pz = side === 2 ? l - lz : side === 3 ? -l - lz : 0;
      if (Math.abs(px) + Math.abs(pz) > ROAM + (mine ? 1.5 : 0)) continue;
      out[0] = px * H.c + pz * H.s; out[1] = -px * H.s + pz * H.c;
      kept = H.id; M.side = side;
      break;
    }
    M.hull = kept;
    return out;
  }
  // Stones on the ground (D.FPDetour). Their shift rides in M.dx, M.dz with that of the hulls.
  const rocks = [], mates = [0, 0, 0, 0, 0, 0];
  const fields = [undefined, undefined];
  function rocksHere() {
    const i = air ? 1 : 0;
    if (fields[i] === undefined) fields[i] = D.FPDetour ? D.FPDetour.overhead(!!air) : null;
    return fields[i];
  }
  function unshift(Q) {
    for (let i = 0; i < Q.men.length; i++) { const M = Q.men[i]; if (M.w) (M.dx -= M.w.ox), (M.dz -= M.w.oz); }
  }
  const spanOf = (K) => K.pad * 4;
  function roundRocks(Q, dt, F) {
    const K = F.K, vx = Q.run ? Q.vx : 0, vz = Q.run ? Q.vz : 0;
    const R = K.roam * 1.2 + spanOf(K) + Math.min(K.roam * 2, Math.sqrt(vx * vx + vz * vz) * K.look) + (Q.adrift ? 5 : 0);
    const rocks = D.FPDetour.about(F, Q.near || (Q.near = {}), Q.x + vx * 0.3, Q.z + vz * 0.3, R);
    for (let i = 0; i < Q.men.length; i++) {
      const M = Q.men[i], fresh = !M.w || M.w.F !== F;
      if (fresh) (M.w = D.FPDetour.walker(Math.floor(M.id))), (M.w.F = F);
      const hx = Q.x + M.ox + M.dx, hz = Q.z + M.oz + M.dz;
      M.w.hull = M.b && M.b.on && Q.berthNear && D.AirBerth ? D.AirBerth.stoneCost : null;
      const ox = M.w.ox, oz = M.w.oz;
      if (M.b && M.b.sh && !fresh) { M.w.vx = M.w.vz = 0; M.w.wait = 0; M.w.tx = ox; M.w.tz = oz; } // thrown by a blast (js/fp/airshock.js)
      else D.FPDetour.step(F, M.w, rocks, hx, hz, vx, vz, dt, fresh, mates, i);
      if (M.b && M.b.on && !fresh && dt > 0 && (M.w.ox !== ox || M.w.oz !== oz) && D.AirBerth) D.AirBerth.settle(M, ox, oz, dt, rocks);
      else if (M.w.hull && fresh) D.AirBerth.placed(M, ox, oz, rocks);
      if (i < 3) (mates[i * 2] = hx + M.w.tx), (mates[i * 2 + 1] = hz + M.w.tz);
      M.dx += M.w.ox; M.dz += M.w.oz;
      if (!M.w.vx && !M.w.vz && !M.w.turn) continue;
      const sp = Math.hypot(M.w.vx, M.w.vz);
      if (!Q.run && sp > K.speed * 0.25) M.step += (1 - M.step) * Math.min(1, dt * 16);
      // Face the way he is really going while he steps round.
      let turn = 0;
      if (M.b && M.b.go) turn = 0;
      else if (Q.run && sp > 0.3) turn = M.b && M.b.face != null ? wrap(yawOf(M.b.vx + M.w.vx, M.b.vz + M.w.vz) - yawOf(M.b.vx, M.b.vz)) : wrap(yawOf(vx + M.w.vx, vz + M.w.vz) - yawOf(vx, vz));
      else if (!Q.run && sp > K.speed * 0.25 && Q.aim <= 0) turn = wrap(yawOf(M.w.vx, M.w.vz) - M.yaw);
      const was = M.w.turn || 0;
      M.w.turn = was + wrap(turn - was) * Math.min(1, dt * 8);
      if (Math.abs(M.w.turn) < 1e-3 && !turn) M.w.turn = 0;
    }
  }
  const yawNow = (M) => (M.w && M.w.turn ? M.yaw + M.w.turn : M.yaw) + (M.b ? M.b.turn : 0);
  /** Feet on top of the bedrock plates rather than inside them. */
  function feet(F, M, x, z, y, dt) {
    if (!F || !F.floor || !M.w) return y;
    return D.FPDetour.stand(F, M.w, x, z, y, dt, false);
  }

  function dodge(Q, dt) {
    let n = 0;
    for (let i = 0; i < wasN; i++) {
      const H = was[i], r = H.r + 8;
      if (Math.abs(H.x - Q.x) < r && Math.abs(H.z - Q.z) < r) nearH[n++] = H;
    }
    for (let i = 0; i < Q.men.length; i++) {
      const M = Q.men[i];
      if (!n && !M.dx && !M.dz) { M.step = 0; M.hull = null; continue; }
      // Look a little ahead so he is clear before he reaches the hull.
      const ax = Q.run ? Q.vx : 0, az = Q.run ? Q.vz : 0, hx = Q.x + M.ox, hz = Q.z + M.oz;
      aside(M, hx, hz, n, dodgeTo, ax, az);
      if (!M.hull && Q.run) aside(M, hx + ax * 0.3, hz + az * 0.3, n, dodgeTo, ax, az);
      const ex = dodgeTo[0] - M.dx, ez = dodgeTo[1] - M.dz, e = Math.hypot(ex, ez);
      let sp = 0;
      if (e < 0.02) (M.dx = dodgeTo[0]), (M.dz = dodgeTo[1]);
      else if (dt > 0) {
        sp = Math.min(e * 7, Math.max(7, Q.top * 1.2));
        const g = Math.min(1, (sp * dt) / e);
        M.dx += ex * g; M.dz += ez * g;
      }
      M.step += ((sp > 2.5 ? 1 : 0) - M.step) * Math.min(1, dt * 8);
    }
  }

  /** Choose how each man of a fallen squad goes down, clear of his fellows. */
  function fell(C, Q) {
    const n = C.men.length, len = 1.3 * C.s, ends = [], TW = [0.25, -0.3, 0.75, -0.8];
    const speed = Q.run ? Math.hypot(Q.vx, Q.vz) : 0;
    for (let i = 0; i < n; i++) {
      const M = Q.men[i], m = C.men[i], x = M.ox + M.dx, z = M.oz + M.dz;
      const fore = hash(M.id, 23) < (speed > 0 ? 0.85 : 0.4), flip = hash(M.id, 24) < 0.5 ? 1 : -1;
      let best = null, low = Infinity;
      for (let c = 0; c < 8; c++) {
        const f = c < 4 ? fore : !fore, twist = TW[c & 3] * flip;
        const a = M.yaw + twist + (f ? 0 : Math.PI), ex = x - Math.sin(a) * len, ez = z - Math.cos(a) * len;
        let cost = Math.abs(twist) * 2 + (c < 4 ? 0 : speed > 0 ? 6 : 2.5);
        if (Q.rocks) cost += Math.max(0, 0.5 - D.FPDetour.room(Q.rocks.near(Q.x + ex, Q.z + ez, 2, rocks), Q.x + ex, Q.z + ez, 1)) * 6;
        for (let j = 0; j < n; j++) if (j !== i) {
          const O = Q.men[j];
          cost += Math.max(0, len - Math.hypot(ex - O.ox - O.dx, ez - O.oz - O.dz)) * 2;
          if (ends[j]) cost += Math.max(0, len - Math.hypot(ex - ends[j][0], ez - ends[j][1])) * 2;
        }
        if (cost < low) (low = cost), (best = { clip: f ? 'fore' : 'back', twist, ex, ez });
      }
      ends.push([best.ex, best.ez]);
      const carry = best.clip === 'fore' && speed > 0 ? Math.min(speed * 0.22, 3.5) / speed : 0;
      M.fall = { clip: best.clip, twist: best.twist, at: i ? m.delay * 0.6 + M.lag * 2 : 0, secs: FALL_SECS * (0.85 + hash(M.id, 25) * 0.35), cx: Q.vx * carry, cz: Q.vz * carry };
    }
    Q.was = C.anim;
  }

  D.CmdUnits = {
    MAN,
    squad: { muster, march, fell, aside, nearH, FALL, FALL_SECS },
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
    },
    group: () => group,
    /** Work on a vehicle's close-up model ahead of need (js/fp/airahead.js). */
    nearAhead,
    farAhead,
    dropFar: () => farKept.clear(),
    hasFar: (type, owner) => kinds.has(type + ':' + owner),
    kit: { batch, withLite, liteShadow, nearKind, kinds: () => kinds, unbatch: (b) => { const i = batches.indexOf(b); if (i >= 0) batches.splice(i, 1); b.mesh.removeFromParent(); b.mesh.dispose(); }, burnt: () => wreckMat || (wreckMat = D.FPArmor.material({ burnt: true })), three: () => THREE, foot: () => drawn && drawn.foot }, // js/fp/airgather.js
    /** Let go of close-up models left half built. */
    dropAhead() { for (const K of kinds.values()) K.making = null; },
    /** Run fn with units drawn in the command view's style even during a flight. */
    asCommand(fn) {
      const eye = air;
      if (eye) D.CmdUnits.setAir(null);
      try { return fn(); } finally { if (eye) D.CmdUnits.setAir(eye); }
    },
    /** How thick the dust is over the command view, 0 to 1. */
    setMurk(k) {
      murkK = k;
      murk.value = air ? 0 : k;
    },
    setAir(eye) {
      air = eye || null;
      if (D.AirForm) D.AirForm.set(air);
      if (D.AirTanks) D.AirTanks.setAir(air);
      if (D.AirPaint) D.AirPaint.set(air);
      murk.value = air ? 0 : murkK;
      paints.forEach(paint);
      drawn.blob.mesh.material.opacity = air ? 0.75 : 0.9;
      drawn.foot.mesh.material.opacity = air ? 0.65 : 0.8;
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
      const first = Math.floor(made++ % 3);
      const men = spots.map(([x, z], i) => {
        const t = Math.random() * 3, id = t * 1000;
        const yaw = (Math.random() - 0.5) * 0.6;
        const lit = 0.82 + hash(id, 1) * 0.36, warm = (hash(id, 2) - 0.5) * 0.2;
        const look = [lit * (1 + warm), lit, lit * (1 - warm), 0.2 + hash(id, 3) * 0.8];
        const stand = ['carry', 'ready', 'ease'][(first + i) % 3];
        return { x, z, t, yaw, k: 0.95 + Math.random() * 0.1, delay: i * 0.25, look, stand };
      });
      o.men = men;
      const m = new THREE.Object3D(); m.name = 'muzzle'; const M = air ? AIR_MAN : MAN;
      m.position.set(spots[0][0] * M, 1.4 * M * 0.9, (spots[0][1] - 1) * M); o.add(m);
      const col = sideColor(owner), hsl = {};
      col.getHSL(hsl); col.setHSL(hsl.h, Math.min(0.8, hsl.s), Math.max(0.2, Math.min(0.3, hsl.l)));
      o.userData = { eye: [0, 1.7, 0], radius: 1.3, height: 1.9, len: 2.5, infantry: true };
      o.crowd = { men, set: crowd.sets[D.FPWW1.nationOf(owner)] || Object.values(crowd.sets)[0], col, s: M * (type === 'trooper' ? 1.18 : type === 'saboteur' ? 1.1 : 0.98), anim: 'carry', dead: -1 };
      if (air) col.lerp(new THREE.Color(0.12, 0.1, 0.07), 0.55);
      if (air) (o.crowd.owner = owner), (o.crowd.heavy = type === 'trooper');
      return o;
    },

    /** Fill in the derived fields the stock parts() cannot see. */
    scale(v) {
      return v.info.infantry ? (air ? AIR_MAN : MAN) : v.obj.crowd.s;
    },

    begin() {},
    tend,
    /** Meshes of the wrecks seen from above, made ahead so their shaders can be compiled early. */
    wreckSample() {
      let K = null;
      for (const k of kinds.values()) if (k.parts.length && (!K || k.broken)) K = k;
      if (!group || !K) return null;
      const n = batches.length, B = brokenKind(K), L = litterKit();
      for (let i = n; i < batches.length; i++) batches[i].mesh.visible = false;
      return [B.parts[0].mesh, L.plate.mesh, L.scorch.mesh];
    },
    /** Follow a wreck kept by another view. */
    follow(v, r) {
      const C = v.obj.crowd;
      if (!C || !C.wreck || air) return;
      const W = C.broken || breakUp(v, C);
      W.t = r.age; W.sink = r.sink;
    },
    end(dt) {
      if (air && D.AirBerth) D.AirBerth.end();
      burnClock.value = (burnClock.value + dt) % 1000;
      fields[0] = fields[1] = undefined;
      aliveN = 0; wrecksSeen = wreckN; wreckN = 0;
      if (!air && (hullN || dt > 0)) swapHulls(), frameNo++;
      else if (air && dt > 0) airFrame++;
      drawn.U.uT.value = (drawn.U.uT.value + dt) % 1000;
      for (const b of batches) b.end();
      if (air && D.AirPaint) D.AirPaint.end();
      if (air && D.AirTanks) D.AirTanks.end(dt);
      if (air && D.AirGather) D.AirGather.end(dt);
      if (D.AirMen) D.AirMen.end(dt);
      numbers.end();
    },

    /** Painted numbers show only on a low flight; from the command camera they are too far off. */
    near(o) {
      return !!air && air.distanceTo(o.position) < D.FPNumbers.FAR + 25;
    },

    animate(v, dt, mps, aiming) {
      const C = v.obj.crowd;
      if (v.u) {
        const u = v.u, g = D.Loop && D.Loop.game, def = D.config.units[u.type];
        const pace = g && !g.replay ? Math.max(0.25, Math.min(3, Number(g.speedMult) || 1)) : 1;
        const p = v.obj.position, face = D.FPFrame.yaw(u.facing || 0), now = air ? airFrame : frameNo;
        // Back in view after a while: pick up where the squad now stands, its men as they were.
        if (C.q && now - C.q.seen > 3) resume(C, C.q, p.x, p.z, face);
        const fresh = !C.q;
        // The flight hands over speeds at the simulation's own pace.
        let rate = march(C, Math.max(0, dt), p.x, p.z, air ? mps * pace : mps, ((def && def.speed) || 0.7) * 10 * pace, face, aiming);
        C.q.seen = now;
        if (g && (fresh || C.q.lay !== C.laid)) {
          if (fresh) recall(g, u.id, C);
          keep(g, u.id, C); C.laid = C.q.lay;
        }
        if (air && C.q.run) rate = Math.max(0.8, Math.min(1.8, Math.max(mps, Math.hypot(C.q.vx, C.q.vz) / pace) / (4.5 * AIR_MAN * 1.3 * 0.6)));
        for (let i = 0; i < C.men.length; i++) C.men[i].t += Math.max(0, dt) * (C.q.men[i].step > 0.5 && !C.q.run ? 0.7 : rate);
        return;
      }
      C.anim = mps > 0.5 ? 'run' : aiming ? 'fire' : 'carry';
      const rate = C.anim === 'run' ? Math.max(0.8, Math.min(1.8, mps / (4.5 * (air ? AIR_MAN * 1.3 : MAN) * 0.6))) : 1;
      // The first frame after the loop restarts can run slightly backwards; a negative clock has no pose.
      for (const m of C.men) m.t += Math.max(0, dt) * rate;
    },

    wreck(v) {
      const C = v.obj.crowd;
      if (C.men) { C.dead = 0; return; }
      C.wreck = true;
      if (D.AirPaint) D.AirPaint.keep(v, C);
      wreckMat = wreckMat || D.FPArmor.material({ burnt: true });
      C.burnt = C.K.parts.map((p) => {
        if (!wrecks.has(p)) wrecks.set(p, batch(p.geo, wreckMat, true));
        return wrecks.get(p);
      });
    },

    draw(v, dt) {
      const o = v.obj, C = o.crowd;
      if (!C) return;
      if (air && C.owner && D.AirBerth && D.AirBerth.later(v, dt)) return;
      if (D.CmdWorms && !v.fallen) D.CmdWorms.carry(v, dt);
      const sh = v.shift;
      if (sh) {
        o.position.x += sh[0]; o.position.y += sh[1]; o.position.z += sh[2];
        if (v.tip) {
          const r = o.rotation, rx = r.x, ry = r.y, rz = r.z;
          o.quaternion.copy(v.tip);
          place(v, o, C, dt);
          r.set(rx, ry, rz);
        } else place(v, o, C, dt);
        o.position.x -= sh[0]; o.position.y -= sh[1]; o.position.z -= sh[2];
        o.updateMatrixWorld(true);
      } else place(v, o, C, dt);
    },
  };
  let _v, ID;
  function place(v, o, C, dt) {
    if (air && C.K && C.K.type === 'harvester' && !C.K.airGather && D.AirGather) {
      const was = C.K, burnt = C.burnt, nearBurnt = C.nearBurnt;
      if (D.AirGather.swap(v, o, C, dt)) {
        const K = C.K;
        try { place(v, o, C, dt); } finally {
          if (C.wreck && C.nearBurnt) K.fallbackNear = C.nearBurnt;
          C.K = was; C.burnt = burnt; C.nearBurnt = nearBurnt;
        }
        return;
      }
    }
    if (air && C.K && !C.K.airTank && D.AirTanks && D.AirTanks.wear(v, C, dt)) { try { place(v, o, C, dt); } finally { D.AirTanks.shed(C); } return; }
    if (air && C.K && !v.fallen) o.scale.setScalar(C.s * reach(o.position, 400, 1.45));
    if (air && C.K && v.airRoll && D.AirRollout) { if (v.airRoll.hidden) return; o.scale.setScalar(D.AirRollout.scale(v.airRoll, o.scale.x)); }
    o.updateMatrixWorld(true);
    if (air && C.K && D.AirForm && !C.K.airForm) D.AirForm.bake(C.K, THREE);
    if (air && C.K && D.AirPaint) D.AirPaint.use(v, C);
    if (air && D.AirField) { if (!C.wreck) D.AirField.alive(v, o, C); else if (D.AirField.draw(v, o, C, dt, nearKind, D.AirShade ? D.AirShade.wreck(C.K, drawn.blob.add) : drawn.blob.add)) { if (D.AirPaint) D.AirPaint.done(); return; } }
    if (!air) {
      if (C.wreck) return drawBroken(v, o, C, dt);
      if (!v.aloft && !(C.dead >= 0)) {
        const A = alive[aliveN] || (alive[aliveN] = [0, 0, 0]);
        A[0] = o.position.x; A[1] = o.position.z; A[2] = C.K ? v.info.len * 0.45 : 4;
        aliveN++;
        if (C.K) noteHull(o, C);
      }
    }
    if (C.K) {
      if (!C.wear) {
        const id = v.u ? v.u.id : ++made;
        C.wear = new THREE.Color(hash(id, 1), hash(id, 4), hash(id, 3));
      }
      const N = air && D.AirMen && !v.aloft && D.AirMen.wantsTank(C, o.position, C.K.near !== undefined) ? nearKind(C.K) : null;
      if (N && C.wreck && !C.nearBurnt) C.nearBurnt = N.parts.map((p) => {
        if (!wrecks.has(p)) wrecks.set(p, liteShadow(batch(p.geo, wreckMat, true)));
        return wrecks.get(p);
      });
      const burnt = N ? C.nearBurnt : C.burnt;
      const hurt = air && !C.wreck && D.AirHurt ? D.AirHurt.take(v, o, C, N, dt) : null;
      const fade = air && !C.wreck && !v.aloft && D.AirSteady ? D.AirSteady.hull(C, N, hurt, dt) : null;
      (N || C.K).parts.forEach((p, i) => (C.wreck ? burnt[i] : fade ? fade[i] : hurt ? hurt[i] : p.batch).add(p.path.length ? o.children[p.path[0]].matrixWorld : o.matrixWorld, air && C.K.airGuns ? D.AirRide.tint(v, C, i) : C.wear));
      if (air && D.AirPaint) D.AirPaint.done();
      if (air && !C.wreck && v.u && air.distanceTo(o.position) < 70) {
        for (const s of N ? N.marks : C.K.marks()) if (!s.host || C.K.parts[s.host]) numbers.add(s.host ? o.children[C.K.parts[s.host].path[0]].matrixWorld : o.matrixWorld, s, v.u.id, air);
      }
      const own = C.K.shade;
      tmp.makeScale(own[0], 1, own[1]).setPosition(0, 0.25, own[2]).premultiply(o.matrixWorld);
      if (!v.aloft && !(air && D.AirShade && D.AirShade.hull(C.K, (v.airRide && D.AirRide.ground(v, o)) || o.matrixWorld))) drawn.blob.add(tmp);
      if (air) {
        if (!C.wreck && v.flag != null && !(v.airRoll && v.airRoll.grow <= 0)) {
          const s = v.info.staff || [0, C.K.info.height, 0];
          const e = V3(0).set(s[0], s[1], s[2]).applyMatrix4(o.matrixWorld);
          const k = 0.42 * o.scale.x * (v.airRoll ? v.airRoll.grow : 1);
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
    if (C.q && C.q.berth && D.AirBerth && (!air || !D.AirBerth.live())) D.AirBerth.drop(C.q);
    if (!air && !C.owner && !v.held && !v.aloft && !v.fallen) return drawSquad(v, o, C, dt);
    // Seen from the air, or taken by a sandworm: each man is where he stood on his own.
    const Q = C.q || muster(C, o.position.x, o.position.z, o.rotation.y);
    if (C.dead >= 0) C.dead += dt;
    const F = air && C.owner && !v.held && !v.aloft && !v.fallen ? rocksHere() : null;
    const berth = air && C.owner && !v.held && !v.aloft && !v.fallen && D.AirBerth && D.AirBerth.live();
    if ((F || berth) && C.dead < 0) {
      unshift(Q);
      for (let i = 0; i < Q.men.length; i++) { const M = Q.men[i]; M.dx = M.dz = 0; M.step *= Math.max(0, 1 - dt * 8); }
      if (berth) D.AirBerth.squad(C, Q, Math.max(0, dt), F, reach(o.position, 300, 1.7) > 1.2);
      if (F) roundRocks(Q, Math.max(0, dt), F);
    }
    if (air && C.owner && !v.held && !v.aloft && !v.fallen && D.AirFight && D.AirFight.draw(v, o, C, Q, dt, reach(o.position, 300, 1.7), F, drawn.foot.add)) return;
    const name = C.dead >= 0 ? 'die' : C.anim;
    const list = C.set[name], dur = crowd.dur[name];
    const grow = air ? reach(o.position, 300, 1.7) : 1;
    const full = !!air && !!D.AirMen && !v.aloft && D.AirMen.wants(C, o.position);
    for (let i = 0; i < C.men.length; i++) {
      const m = C.men[i], M = Q.men[i];
      let f;
      const stepping = (F || berth) && C.dead < 0 && !Q.run && M.step > 0.5, pose = stepping ? 'run' : name;
      if (C.dead >= 0) f = Math.max(0, Math.min(list.length - 1, Math.floor(((C.dead - m.delay) / (dur * 0.8)) * list.length)));
      else if (stepping) f = Math.floor(((m.t / crowd.dur.run) % 1) * C.set.run.length) % C.set.run.length;
      else f = Math.floor(((m.t / dur) % 1) * list.length) % list.length;
      const x = o.position.x + M.ox + M.dx, z = o.position.z + M.oz + M.dz;
      const k = C.s * m.k * grow;
      tmp2.makeRotationY(C.dead < 0 ? yawNow(M) : M.yaw).scale(V3(k));
      let fy = o.position.y;
      if (F && !full) fy = C.dead < 0 ? feet(F, M, x, z, fy, Math.max(0, dt)) : fy + ((M.w && M.w.y) || 0);
      tmp.multiplyMatrices(air || (name === 'die' && f > 3) ? ID : tilt, tmp2).setPosition(x, fy, z);
      if (full) {
        let y = D.AirMen.ground(x, z, o.position, name === 'die');
        if (F) y = C.dead < 0 ? feet(F, M, x, z, y, Math.max(0, dt)) : y + ((M.w && M.w.y) || 0);
        D.AirMen.add(C, m, tmp.setPosition(x, y, z), pose === 'carry' ? m.stand : pose, name === 'die' ? C.dead - m.delay : m.t, dt, name === 'die' ? 0.5 : 0.9);
        if (name !== 'die') drawn.foot.add(tmp.makeScale(k * 1.1, 1, k * 1.1).setPosition(x, y + 0.15, z));
        continue;
      }
      (pose === 'carry' ? C.set[m.stand][0] : C.set[pose][f]).add(tmp, C.col, name === 'die' ? 0.5 : air ? 0.9 : 1.1, m.look);
      if (name !== 'die' && !v.aloft) drawn.foot.add(tmp.makeScale(k * 1.2, 1, k * 1.2).setPosition(x, fy + 0.3, z));
    }
    if (C.dead < 0) aimFrom(v, o, Q, air ? AIR_MAN : MAN);
  }
  /** Shots leave from the first man, wherever he stands. */
  function aimFrom(v, o, Q, reachOut) {
    if (!v.parts || !v.parts.muzzle) return;
    const M = Q.men[0], c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    const wx = M.ox + M.dx - Math.sin(M.yaw) * reachOut, wz = M.oz + M.dz - Math.cos(M.yaw) * reachOut;
    const mz = v.parts.muzzle;
    mz.position.x = wx * c - wz * s; mz.position.z = wx * s + wz * c;
    mz.updateMatrixWorld(true);
  }
  let fE, fQ, fQ2, fUp, fN, fM;
  function drawSquad(v, o, C, dt) {
    const p = o.position;
    let Q = C.q;
    if (!Q) Q = muster(C, p.x, p.z, o.rotation.y);
    const dead = C.dead >= 0;
    if (dead) {
      C.dead += Math.max(0, dt);
      if (!Q.was) (Q.y0 = p.y), (Q.rocks = rocksHere()), fell(C, Q);
      if (!fE) (fE = new THREE.Euler()), (fQ = new THREE.Quaternion()), (fQ2 = new THREE.Quaternion()), (fUp = new THREE.Vector3(0, 1, 0)), (fN = new THREE.Vector3()), (fM = new THREE.Matrix4());
      // The slope view.js laid the squad on.
      const e = o.matrixWorld.elements;
      fN.set(e[4], e[5], e[6]).normalize();
      if (fN.y < 0.9) fN.set(0, 1, 0);
    } else {
      const R = rocksHere();
      if (R) unshift(Q);
      dodge(Q, Math.max(0, dt));
      if (R) roundRocks(Q, Math.max(0, dt), R);
    }
    for (let i = 0; i < C.men.length; i++) {
      const m = C.men[i], M = Q.men[i], k = C.s * m.k;
      let ox = M.ox + M.dx, oz = M.oz + M.dz;
      const F = dead ? M.fall : null, t = F ? (C.dead - F.at) / F.secs : -1;
      if (t < 0) {
        const name = dead ? Q.was : M.step > 0.5 ? 'run' : C.anim;
        const list = C.set[name];
        const f = Math.floor(((m.t / crowd.dur[name]) % 1) * list.length) % list.length;
        let y = dead ? p.y - (fN.x * ox + fN.z * oz) / fN.y : p.y;
        if (M.w) y = dead ? y + (M.w.y || 0) : feet(rocksHere(), M, p.x + ox, p.z + oz, y, Math.max(0, dt));
        tmp2.makeRotationY(dead ? M.yaw : yawNow(M)).scale(V3(k));
        tmp.multiplyMatrices(tilt, tmp2).setPosition(p.x + ox, y, p.z + oz);
        (name === 'carry' ? C.set[m.stand][0] : list[f]).add(tmp, C.col, 1.1, m.look);
        drawn.foot.add(tmp.makeScale(k * 1.2, 1, k * 1.2).setPosition(p.x + ox, y + 0.3, p.z + oz));
        continue;
      }
      const list = C.set[F.clip], u = Math.min(1, t);
      const f = Math.min(list.length - 1, Math.floor(u * list.length));
      const down = ease(0.15, 0.9, u), slide = 1 - (1 - u) * (1 - u);
      ox += F.cx * slide; oz += F.cz * slide;
      const yaw = M.yaw + F.twist * ease(0, 0.7, u);
      const y = p.y - (fN.x * ox + fN.z * oz) / fN.y + ((M.w && M.w.y) || 0);
      // Lean off the camera's tilt and onto the slope as he goes down.
      fQ.setFromUnitVectors(fUp, fN);
      fQ2.setFromEuler(fE.set(-0.5 * (1 - down), 0, 0));
      fQ.slerp(fQ2, 1 - down);
      fM.makeRotationFromQuaternion(fQ);
      tmp2.makeRotationY(yaw).scale(V3(k));
      tmp.multiplyMatrices(fM, tmp2).setPosition(p.x + ox, y, p.z + oz);
      list[f].add(tmp, C.col, 1.1 - 0.6 * ease(0, 1, (C.dead - F.at) / 1.6), m.look);
      // Shade stays under the body until it sinks away.
      const left = 1 - Math.min(1, Math.max(0, (Q.y0 - p.y) / 1.2));
      if (left > 0.05) {
        const mid = (F.clip === 'fore' ? -0.75 : 0.6) * down;
        tmp2.makeRotationY(yaw).multiply(tmp.makeTranslation(0, 0.3 / k, mid)).scale(V3(1).set((1.2 - 0.35 * down) * left, 1, (1.2 + 0.8 * down) * left));
        fM.makeRotationFromQuaternion(fQ.setFromUnitVectors(fUp, fN)).scale(V3(k));
        drawn.foot.add(tmp.multiplyMatrices(fM, tmp2).setPosition(p.x + ox, y, p.z + oz));
      }
    }
    if (!dead) aimFrom(v, o, Q, MAN);
  }
  function V3(k) {
    if (!_v) (_v = new THREE.Vector3()), (ID = new THREE.Matrix4());
    return _v.set(k, k, k);
  }
})(typeof window !== 'undefined' ? window : globalThis);
