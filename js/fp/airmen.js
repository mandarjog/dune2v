/* global Dune2 */
/**
 * Soldiers seen close up from the ornithopter. The nearest few are drawn with
 * the textured body, helmet and rifle of the ground view, skinned on the GPU
 * from baked bone poses so that motion runs smoothly and one action eases into
 * the next. Everyone else keeps the light figure of js/fp/cmdunits.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const MOST = 18; // men drawn in full at once
  const REACH = 42; // meters, as seen without zoom
  const FADE = 0.3; // seconds to ease from one action to the next
  const BASE = 1 / Math.tan((35 * Math.PI) / 180); // projection scale at the usual 70 degrees
  const CLIPS = { carry: ['carry', 1, 0.2], ready: ['rifle-idle', 1, 0.5], ease: ['carry', 1, 0.8], run: ['rifle-run', 24], fire: ['rifle-fire', 16], die: ['death-d', 20] };

  let THREE = null, group = null, eye = null, groundAt = null, thinJob = null;
  let mag = 1, reach = REACH, used = 0, frame = 0;
  const asked = [], askedT = [];
  const TANKS = 8, TANK_REACH = 60;
  let reachT = TANK_REACH, usedT = 0, builtT = false;
  // Hulls just outside the view queue behind those in it, and all others behind them.
  // Meters outside the view: about half a hull, then a lead-in; held hulls get more so they do not flicker.
  const SEEN = 3, LEAD = 12, HELD = 4;
  let view = null, viewKept = null, viewM = null;
  function inView(p, r) {
    if (!view) return true;
    const P = view.planes;
    for (let i = 0; i < 6; i++) if (P[i].distanceToPoint(p) < -r) return false;
    return true;
  }
  const sets = {};
  let body = null, shade = null, poses = null;

  /** Apparent distance: zooming in brings a unit nearer. */
  const apparent = (d, scale) => d / Math.max(1, scale / BASE);

  /** The reach that admits about `most` of the men asked for, nearest first. */
  function budget(list, most, far) {
    if (list.length <= most) return far;
    list.sort((a, b) => a - b);
    return Math.min(far, list[most]);
  }

  /** Where in a baked clip a moment falls: [frame, next frame, blend]. */
  function sample(c, t, out) {
    if (c.n === 1) { out[0] = out[1] = c.at; out[2] = 0; return out; }
    if (c.once) {
      const f = Math.max(0, Math.min(1, t / c.dur)) * (c.n - 1), i = Math.min(c.n - 2, Math.floor(f));
      out[0] = c.at + i; out[1] = c.at + i + 1; out[2] = f - i;
    } else {
      const f = (((t / c.dur) % 1) + 1) % 1 * c.n, i = Math.min(c.n - 1, Math.floor(f));
      out[0] = c.at + i; out[1] = c.at + ((i + 1) % c.n); out[2] = f - i;
    }
    return out;
  }

  /** Advance one man's blend between actions. */
  function follow(s, name, t, dt, fresh) {
    if (!s.name || fresh) { s.name = name; s.from = null; s.k = 1; }
    else if (s.name !== name) { s.from = s.name; s.fromT = s.t; s.name = name; s.k = 0; }
    s.t = t;
    if (s.from) {
      s.fromT += dt;
      s.k = Math.min(1, s.k + dt / FADE);
      if (s.k >= 1) s.from = null;
    }
    return s;
  }

  // ---------- baking ----------
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const at3 = (o) => o.getWorldPosition(V());
  function turnTo(bone, wq) {
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq));
    bone.updateMatrixWorld(true);
  }
  function aimBone(bone, child, target) {
    const a = at3(bone), q = new THREE.Quaternion().setFromUnitVectors(at3(child).sub(a).normalize(), target.clone().sub(a).normalize());
    turnTo(bone, bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q));
  }
  function reachTo(up, lo, hand, target, pole) {
    const S = at3(up), E = at3(lo), l1 = S.distanceTo(E), l2 = E.distanceTo(at3(hand));
    const d = target.clone().sub(S), len = Math.min(d.length(), (l1 + l2) * 0.995);
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
    aimBone(up, lo, S.clone().addScaledVector(d, along).addScaledVector(side, h));
    aimBone(lo, hand, S.clone().addScaledVector(d, len));
  }
  /** Put both hands back on the rifle for a standing carry. Offsets are in the asset's frame. */
  function holdRifle(R, grip, dir) {
    const b = (n) => R.model.getObjectByName(n), w = (x, y, z) => V(-x, y, -z); // the model is turned about
    const RU = b('RightUpperArm'), RL = b('RightLowerArm'), RH = b('RightHand');
    const c = at3(b('Chest')), g = c.clone().add(w(...grip)), d = w(...dir).normalize();
    reachTo(RU, RL, RH, g, w(-0.6, -1, -0.2));
    g.copy(at3(RH));
    turnTo(RH, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(d, V(), V(0, 1, 0))).multiply(R.hand));
    // Cup the fore-end with the palm, the wrist a little short of it.
    const LU = b('LeftUpperArm'), LL = b('LeftLowerArm'), LH = b('LeftHand');
    const cup = b('rifle').localToWorld(V(0, 0.02, 0.3));
    cup.addScaledVector(cup.clone().sub(at3(LU)).normalize(), -0.06);
    reachTo(LU, LL, LH, cup, w(0.7, -1, 0));
    LH.quaternion.identity();
    LH.updateMatrixWorld(true);
  }

  function bakePoses(R) {
    const holder = new THREE.Group();
    holder.add(R.model);
    const mesh = R.model.getObjectByName('soldierBody'), helm = R.model.getObjectByName('helmet'), rifle = R.model.getObjectByName('rifle');
    const nb = mesh.skeleton.bones.length, stride = (nb + 2) * 12;
    let total = 0;
    for (const k in CLIPS) total += CLIPS[k][1];
    const data = new Float32Array(total * stride), clips = {};
    const mixer = new THREE.AnimationMixer(R.model), m4 = new THREE.Matrix4();
    const put = (o, e) => { for (let r = 0; r < 3; r++) { data[o + r * 4] = e[r]; data[o + r * 4 + 1] = e[4 + r]; data[o + r * 4 + 2] = e[8 + r]; data[o + r * 4 + 3] = e[12 + r]; } };
    let at = 0;
    for (const name in CLIPS) {
      const [clip, n, fixed] = CLIPS[name], c = R.clips[clip], a = mixer.clipAction(c);
      a.play();
      const once = name === 'die', start = once ? 0.2 : 0;
      clips[name] = { at, n, once, dur: (c.duration - start) * (once ? 0.8 : 1) };
      for (let f = 0; f < n; f++, at++) {
        a.time = fixed != null ? fixed * c.duration : once ? start + ((c.duration - start - 0.05) * f) / (n - 1) : (c.duration * f) / n;
        mixer.update(0);
        if (name === 'ease') {
          const turn = (b, x, y, z) => { const o = R.model.getObjectByName(b); if (o) o.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))); };
          turn('Spine', 0.06, -0.15, 0.05); turn('Chest', -0.1, -0.2, 0); turn('Head', 0, 0.6, 0);
        }
        holder.updateMatrixWorld(true);
        if (name === 'carry') holdRifle(R, [-0.1, -0.1, 0.28], [0.6, 0.45, 0.65]);
        if (name === 'ease') holdRifle(R, [-0.06, -0.16, 0.24], [0.6, 0.0, 0.8]);
        holder.updateMatrixWorld(true);
        mesh.skeleton.update();
        const B = mesh.skeleton.boneMatrices, o = at * stride;
        for (let b = 0; b < nb; b++) put(o + b * 12, m4.fromArray(B, b * 16).premultiply(mesh.bindMatrixInverse).premultiply(mesh.matrixWorld).multiply(mesh.bindMatrix).elements);
        put(o + nb * 12, helm.matrixWorld.elements);
        const held = once && f > n * 0.25 ? m4.makeRotationFromEuler(new THREE.Euler(0, 0.6, Math.PI / 2, 'YXZ')).setPosition(0.5, 0.04, 0) : rifle.matrixWorld;
        put(o + (nb + 1) * 12, held.elements);
      }
      a.stop();
    }
    mixer.uncacheRoot(R.model);
    return { data, clips, nb, stride };
  }

  /**
   * Thin the body by gathering nearby vertices of the rest pose. Points on a
   * seam of the paint stay apart so the texture does not smear across it.
   */
  function thin(geo, cell) { const it = thinning(geo, cell); let s; do s = it.next(); while (!s.done); return s.value; }
  function* thinning(geo, cell) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, UV = geo.attributes.uv.array;
    const R = geo.attributes.region.array, SI = geo.attributes.skinIndex.array, SW = geo.attributes.skinWeight.array, I = geo.index.array;
    const nv = P.length / 3, of = new Int32Array(nv).fill(-1), cells = new Map(), C = [];
    for (let i = 0; i < I.length; i++) {
      const v = I[i];
      if (of[v] >= 0) continue;
      if (C.length % 256 === 255) yield;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      // Hands and face keep finer form.
      const fine = R[v * 4] > 0.5, s = fine ? cell * 0.5 : cell;
      const key = (fine ? 'f' : 'c') + Math.floor(x / s) + ',' + Math.floor(y / s) + ',' + Math.floor(z / s);
      let c = cells.get(key);
      if (c === undefined) { c = C.length; cells.set(key, c); C.push({ p: [0, 0, 0], n: [0, 0, 0], k: 0, src: v, open: 0, outs: [] }); }
      const q = C[c];
      for (let j = 0; j < 3; j++) { q.p[j] += P[v * 3 + j]; q.n[j] += N[v * 3 + j]; }
      q.open += R[v * 4 + 1]; q.k++;
      of[v] = c;
    }
    const out = { p: [], n: [], uv: [], r: [], si: [], sw: [], idx: [] };
    const vert = (v) => {
      const q = C[of[v]], u = UV[v * 2], w = UV[v * 2 + 1];
      for (const o of q.outs) if (Math.abs(out.uv[o * 2] - u) + Math.abs(out.uv[o * 2 + 1] - w) < 0.012) return o;
      const o = out.p.length / 3, l = Math.hypot(q.n[0], q.n[1], q.n[2]) || 1;
      for (let j = 0; j < 3; j++) { out.p.push(q.p[j] / q.k); out.n.push(q.n[j] / l); }
      out.uv.push(u, w);
      out.r.push(R[v * 4], q.open / q.k, R[v * 4 + 2], R[v * 4 + 3]);
      // The two strongest bones carry the point.
      const b = [0, 1, 2, 3].sort((i, j) => SW[q.src * 4 + j] - SW[q.src * 4 + i]);
      const w0 = SW[q.src * 4 + b[0]], w1 = SW[q.src * 4 + b[1]], sum = w0 + w1 || 1;
      out.si.push(SI[q.src * 4 + b[0]], SI[q.src * 4 + b[1]]);
      out.sw.push(w0 / sum);
      q.outs.push(o);
      return o;
    };
    const seen = new Set();
    for (let i = 0; i < I.length; i += 3) {
      if (i % 3000 === 0) yield;
      const a = of[I[i]], b = of[I[i + 1]], c = of[I[i + 2]];
      if (a === b || b === c || a === c) continue;
      const lo = Math.min(a, b, c), hi = Math.max(a, b, c), key = (lo * C.length + (a + b + c - lo - hi)) * C.length + hi;
      if (seen.has(key)) continue;
      seen.add(key);
      out.idx.push(vert(I[i]), vert(I[i + 1]), vert(I[i + 2]));
    }
    return out;
  }

  function figure(R, heavy) {
    const o = { p: body.p.slice(), n: body.n.slice(), uv: body.uv.slice(), r: body.r.slice(), si: body.si.slice(), sw: body.sw.slice(), idx: body.idx.slice() };
    o.col = new Array(body.p.length).fill(0);
    const gun = (heavy || R).model.getObjectByName('rifle').geometry;
    const kit = (g, bone, kind) => {
      const base = o.p.length / 3, p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color;
      for (let i = 0; i < p.count; i++) {
        o.p.push(p.getX(i), p.getY(i), p.getZ(i)); o.n.push(n.getX(i), n.getY(i), n.getZ(i));
        o.col.push(c.getX(i), c.getY(i), c.getZ(i)); o.uv.push(0, 0);
        o.r.push(0, 1, 0, kind); o.si.push(bone, bone); o.sw.push(1);
      }
      if (g.index) for (const i of g.index.array) o.idx.push(base + i);
      else for (let i = 0; i < p.count; i++) o.idx.push(base + i);
    };
    kit(R.model.getObjectByName('helmet').geometry, poses.nb, 3);
    const gunAt = o.idx.length;
    kit(gun, poses.nb + 1, 2);
    // After the seen triangles comes a coarser body that only casts the shadow.
    const seen = o.idx.length, base = o.p.length / 3, nv = shade.p.length / 3;
    for (const k of ['p', 'n', 'uv', 'r', 'si', 'sw']) for (const x of shade[k]) o[k].push(x);
    for (let i = 0; i < nv * 3; i++) o.col.push(0);
    for (const i of shade.idx) o.idx.push(base + i);
    for (let i = gunAt; i < seen; i++) o.idx.push(o.idx[i]);
    const g = new THREE.BufferGeometry();
    const set = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
    set('position', o.p, 3); set('normal', o.n, 3); set('uv', o.uv, 2); set('color', o.col, 3);
    set('region', o.r, 4); set('bones', o.si, 2); set('hold', o.sw, 1);
    g.setIndex(o.idx);
    g.userData.split = [seen, o.idx.length - seen];
    g.setDrawRange(0, seen);
    return g;
  }

  // ---------- shading ----------
  const SKIN = `
    uniform highp sampler2D uPose; attribute vec2 bones; attribute float hold;
    mat4 boneAt(float b) {
      int x = int(b + 0.5) * 3;
      vec4 r0 = texelFetch(uPose, ivec2(x, gl_InstanceID), 0), r1 = texelFetch(uPose, ivec2(x + 1, gl_InstanceID), 0), r2 = texelFetch(uPose, ivec2(x + 2, gl_InstanceID), 0);
      return transpose(mat4(r0, r1, r2, vec4(0.0, 0.0, 0.0, 1.0)));
    }`;

  function material(R, U, tex, skin, dither) {
    const src = R.model.getObjectByName('soldierBody').material;
    const m = new THREE.MeshStandardMaterial({ map: R.map, normalMap: src.normalMap || null, vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    if (m.normalMap) m.normalScale.set(1.2, 1.2);
    const col = (c, k) => ({ value: new THREE.Color(c).multiplyScalar(k) });
    const uni = {
      uPose: { value: tex }, uCloth: col(U.cloth, 1.1), uPack: col(U.pack, 1.05), uWeb: col(U.web, 1.0), uBoots: { value: U.boots },
      uLegs: { value: new THREE.Color(U.cloth).multiply(new THREE.Color(...U.legs)).multiplyScalar(1.0) },
    };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      if (D.AirSmokeShade) D.AirSmokeShade.unit(sh);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + (skin || SKIN) + '\nattribute vec4 region; attribute vec4 look; varying vec4 vR; varying vec3 vRest; varying vec4 vLook; varying vec3 vSide;')
        .replace('#include <color_vertex>', 'vColor = vec3(color.rgb); vSide = instanceColor; vLook = look; vR = region; vRest = position;')
        .replace('#include <beginnormal_vertex>', `mat4 skinM = boneAt(bones.x);
          if (hold < 0.99) skinM = skinM * hold + boneAt(bones.y) * (1.0 - hold);
          vec3 objectNormal = mat3(skinM) * normal;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = (skinM * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vR; varying vec3 vRest; varying vec4 vLook; varying vec3 vSide; uniform vec3 uCloth; uniform vec3 uLegs; uniform vec3 uWeb; uniform vec3 uPack; uniform float uBoots;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 c = diffuseColor.rgb;
          float lum = dot(c, vec3(0.3, 0.59, 0.11));
          float avg = dot(texture2D(map, vMapUv, 4.0).rgb, vec3(0.3, 0.59, 0.11));
          float cav = clamp(lum / max(avg, 0.01), 0.65, 1.35);
          float y = vRest.y, ax = abs(vRest.x);
          float kit = step(1.5, vR.w), helm = step(2.5, vR.w);
          float skin = max(step(0.5, vR.x) * smoothstep(1.25, 1.6, c.r / max(c.g, 0.002)), step(0.5, vR.x) * step(y, 1.4));
          float shade = 0.95 * pow(clamp(lum / 0.13, 0.3, 2.2), 1.1) * mix(1.0, cav, 0.5);
          float legs = smoothstep(2.85, 3.15, c.g / max(c.b, 0.002)) * (1.0 - step(0.84, y)) * step(0.4, y);
          vec3 o = mix(mix(uCloth, uLegs, legs), uPack, vR.z) * vLook.rgb * shade;
          float web = smoothstep(0.185, 0.225, lum) * step(0.85, y) * step(y, 1.46) * (1.0 - smoothstep(0.17, 0.21, ax)) * (1.0 - vR.z);
          o = mix(o, uWeb * clamp(lum / 0.22, 0.7, 1.3) * cav, web * 0.75);
          o = mix(o, uLegs * vLook.rgb * vec3(0.95, 0.9, 0.84) * clamp(shade, 0.6, 1.15), (1.0 - smoothstep(0.42, 0.46, y)) * (1.0 - uBoots));
          float boot = max(1.0 - step(0.12, y) * (1.0 - step(lum, 0.08) * step(y, 0.16)), uBoots * (1.0 - step(0.44, y)));
          o = mix(o, vec3(0.045, 0.032, 0.024) * clamp(lum / 0.12, 0.8, 1.6) * mix(1.2, 0.7, uBoots), boot);
          // Side color on both upper arms and the shoulders.
          float band = step(0.5, vR.w) * (1.0 - kit) * (1.0 - smoothstep(0.028, 0.034, abs(y - 1.27)));
          band = max(band, smoothstep(1.37, 1.38, y) * (1.0 - smoothstep(1.44, 1.45, y)) * smoothstep(0.1, 0.11, ax) * (1.0 - smoothstep(0.19, 0.2, ax)) * (1.0 - vR.z) * 0.85);
          o = mix(o, vSide * 1.0 * clamp(lum / 0.13, 0.6, 1.3), band);
          vec3 sk = mix(vec3(lum), c, 0.7) * vec3(0.68, 0.56, 0.47) * mix(1.0, cav, 0.8);
          o = mix(o, sk, skin);
          float dirt = (1.0 - smoothstep(0.0, 0.7, y)) * vLook.a * 0.4 * (1.0 - skin);
          o = mix(o, vec3(0.22, 0.165, 0.11) * cav, dirt);
          diffuseColor.rgb = o;`)
        .replace('#include <color_fragment>', `
          vec3 k = vColor.rgb * 1.35;
          float shell = helm * step(0.035, vColor.g);
          k = mix(k, vSide * (0.55 + vColor.g * 3.2), shell * 0.45);
          diffuseColor.rgb = mix(diffuseColor.rgb, k, kit);`)
        .replace('#include <normal_fragment_maps>', 'vec3 flatN = normal;\n#include <normal_fragment_maps>\nnormal = normalize(mix(normal, flatN, kit));')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.05;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          float open = mix(vR.y * mix(0.75, 1.0, smoothstep(0.0, 0.5, y)) * (1.0 - 0.3 * step(1.4, y) * smoothstep(1.52, 1.6, y)), 1.0, kit);
          reflectedLight.indirectDiffuse *= open * 1.25;
          reflectedLight.directDiffuse *= mix(0.7, 1.0, open);
          reflectedLight.indirectSpecular *= 0.3 * open;
          reflectedLight.directSpecular *= mix(0.4, 0.6, kit);`);
      if (dither) {
        sh.vertexShader = sh.vertexShader.replace('varying vec4 vR;', 'varying float vFade; varying vec4 vR;').replace('vLook = look;', 'vLook = look; vFade = mixB.w;');
        sh.fragmentShader = sh.fragmentShader.replace('varying vec4 vR;', 'varying float vFade; varying vec4 vR;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + dither)
          // A wider mark of his side, seen from above whether he stands or lies.
          .replace('o = mix(o, vSide * 1.0', 'band = max(band, step(0.5, vR.w) * (1.0 - kit) * (1.0 - smoothstep(0.04, 0.05, abs(y - 1.27))));\n          o = mix(o, vSide * 1.0')
          .replace('shell * 0.45', 'shell * 0.55');
      }
    };
    m.customProgramCacheKey = () => (skin ? 'air-fight-soldier' : 'air-soldier');
    return m;
  }

  function depthMaterial(tex) {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPose = { value: tex };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + SKIN + '\nconst int uHead = ' + (poses.nb * 3 + 1) + ';')
        .replace('#include <begin_vertex>', `mat4 skinM = boneAt(bones.x);
          if (hold < 0.99) skinM = skinM * hold + boneAt(bones.y) * (1.0 - hold);
          vec3 transformed = (skinM * vec4(position, 1.0)).xyz;
          // The flight shadow map is biased well off the ground; draw the legs down to meet it.
          float upright = smoothstep(0.9, 1.3, texelFetch(uPose, ivec2(uHead, gl_InstanceID), 0).w);
          transformed.y -= 0.3 * upright * (1.0 - smoothstep(0.0, 0.9, transformed.y));`);
    };
    m.customProgramCacheKey = () => 'air-soldier-depth';
    return m;
  }

  function setFor(owner, heavy) {
    const id = D.FPWW1.nationOf(owner), key = id + (heavy ? ':h' : '');
    if (sets[key]) return sets[key];
    const R = D.FPSoldiers.rig(owner, 'infantry');
    if (!poses) poses = bakePoses(R);
    if (!body) (body = thin(R.geo, 0.042)), (shade = thin(R.geo, 0.1));
    const g = figure(R, heavy ? D.FPSoldiers.rig(owner, 'trooper') : null);
    const data = new Float32Array(poses.stride * MOST);
    const tex = new THREE.DataTexture(data, poses.stride / 4, MOST, THREE.RGBAFormat, THREE.FloatType);
    const look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('look', look);
    const mesh = new THREE.InstancedMesh(g, material(R, R.uniform, tex), MOST);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.customDepthMaterial = depthMaterial(tex);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const [seen, cast] = g.userData.split;
    mesh.onBeforeShadow = () => g.setDrawRange(seen, cast);
    mesh.onAfterShadow = () => g.setDrawRange(0, seen);
    mesh.count = 0; mesh.visible = false;
    mesh.name = 'air-men';
    group.add(mesh);
    return (sets[key] = { mesh, tex, data, look, n: 0 });
  }

  const A = [0, 0, 0], B = [0, 0, 0];
  function write(out, o, s) {
    const { data, stride, clips } = poses;
    sample(clips[s.name], s.t, A);
    const a = A[0] * stride, b = A[1] * stride, w = A[2];
    // A dropped rifle is not dragged through the air.
    const cut = s.name === 'die' ? (poses.nb + 1) * 12 : stride;
    for (let i = cut; i < stride; i++) out[o + i] = data[(w < 0.5 ? a : b) + i];
    if (!s.from) {
      for (let i = 0; i < cut; i++) out[o + i] = data[a + i] + (data[b + i] - data[a + i]) * w;
      return;
    }
    sample(clips[s.from], s.fromT, B);
    const c = B[0] * stride, d = B[1] * stride, v = B[2], k = s.k * s.k * (3 - 2 * s.k);
    for (let i = 0; i < cut; i++) {
      const to = data[a + i] + (data[b + i] - data[a + i]) * w;
      const from = data[c + i] + (data[d + i] - data[c + i]) * v;
      out[o + i] = from + (to - from) * k;
    }
  }

  D.AirMen = {
    MOST, REACH, apparent, budget, sample, follow,
    /** Called each flight frame once the camera is placed. */
    begin(three, g, cam, heightAt) {
      THREE = three; group = g; eye = cam; groundAt = heightAt;
      mag = cam.projectionMatrix.elements[5];
      reach = budget(asked, MOST, REACH);
      asked.length = 0; used = 0; frame++;
      reachT = budget(askedT, TANKS, TANK_REACH * 3);
      view = null;
      if (three && three.Frustum && cam.matrixWorldInverse) {
        viewM = viewM || new three.Matrix4();
        view = (viewKept = viewKept || new three.Frustum()).setFromProjectionMatrix(viewM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      }
      askedT.length = 0; usedT = 0; builtT = false;
      if (D.AirFight) D.AirFight.begin(three, g, cam, heightAt);
    },
    /** The mesh of soldiers seen up close, made ahead so its shaders can be compiled early. */
    standIn(owner) {
      if (!eye) return null;
      const L = D.AirFight && D.AirFight.standIns(owner);
      return L && L.length ? L[0] : setFor(owner, false).mesh;
    },
    /** Body and paint for the soldiers of js/fp/airfight.js, posed by its own skinning. */
    /** Thin the soldiers' bodies ahead of a flight. True once done. */
    prepare(three, owner, ms) {
      THREE = THREE || three;
      if (body) return true;
      if (!thinJob) thinJob = (function* () { const g = D.FPSoldiers.rig(owner, 'infantry').geo, b = yield* thinning(g, 0.042), s = yield* thinning(g, 0.1); return [b, s]; })();
      const t0 = performance.now();
      try {
        for (;;) {
          const s = thinJob.next();
          if (s.done) { [body, shade] = s.value; thinJob = null; return true; }
          if (performance.now() - t0 >= ms) return false;
        }
      } catch (e) { thinJob = null; throw e; }
    },
    dropAhead() { thinJob = null; },
    kit(owner, heavy, skin, dither, tex) {
      const R = D.FPSoldiers.rig(owner, 'infantry');
      if (!body) D.AirMen.prepare(THREE, owner, Infinity);
      const had = poses;
      if (!had) poses = { nb: R.model.getObjectByName('soldierBody').skeleton.bones.length };
      let geo;
      try { geo = figure(R, heavy ? D.FPSoldiers.rig(owner, 'trooper') : null); } finally { poses = had; }
      const mat = material(R, R.uniform, tex, skin, dither);
      const out = { geo, mat: D.AirKit ? D.AirKit.paint(mat, THREE) : mat };
      if (D.AirHelm) D.AirHelm.paint(out.mat, THREE);
      return out;
    },
    leave() { if (D.AirBerth) D.AirBerth.leave(); if (D.AirFight) D.AirFight.leave(); eye = null; asked.length = askedT.length = 0; reach = REACH; reachT = TANK_REACH; },
    stats: () => ({ reach, tris: body ? body.idx.length / 3 : 0, drawn: Object.values(sets).reduce((n, s) => n + s.mesh.count, 0) }),

    /** Whether this squad is drawn in full this frame. */
    wants(C, p) {
      if (!eye || !C.owner) return false;
      const n = C.men.length;
      // Those already in full hold on a little longer, so the choice does not flicker.
      const d = apparent(Math.hypot(p.x - eye.position.x, p.y - eye.position.y, p.z - eye.position.z), mag) * (C.full === frame - 1 ? 0.88 : 1);
      if (d >= REACH) return false;
      for (let i = 0; i < n; i++) asked.push(d);
      if (d >= reach || used + n > MOST) return false;
      used += n;
      C.full = frame;
      return true;
    },

    /** The same choice for vehicles. At most one new model is built in a frame. */
    wantsTank(C, p, ready) {
      if (!eye) return false;
      const held = C.full === frame - 1;
      let d = apparent(Math.hypot(p.x - eye.position.x, p.y - eye.position.y, p.z - eye.position.z), mag) * (held ? 0.88 : 1);
      if (d >= TANK_REACH) return false;
      const more = held ? HELD : 0;
      if (!inView(p, SEEN + more)) d += inView(p, LEAD + more) ? TANK_REACH : TANK_REACH * 2;
      askedT.push(d);
      if (d >= reachT || usedT >= TANKS || (!ready && builtT)) return false;
      if (!ready) builtT = true;
      usedT++;
      C.full = frame;
      return true;
    },

    /** Height of the ground under one man, given the height his squad rides at. */
    ground(x, z, p, dead) {
      if (!eye) return p.y;
      const here = groundAt(x, z);
      // Fallen men keep the height of their squad, so that they sink away with it.
      return dead ? p.y + here - groundAt(p.x, p.z) : here - 0.03;
    },

    add(C, m, m4, name, t, dt, dim) {
      const S = C.fullSet || (C.fullSet = setFor(C.owner, C.heavy));
      const s = m.full || (m.full = { at: -9 });
      follow(s, name, t, Math.max(0, dt), s.at !== frame - 1);
      s.at = frame;
      const i = S.n++;
      write(S.data, i * poses.stride, s);
      S.mesh.setMatrixAt(i, m4);
      const a = S.mesh.instanceColor.array;
      a[i * 3] = C.col.r * dim; a[i * 3 + 1] = C.col.g * dim; a[i * 3 + 2] = C.col.b * dim;
      S.look.setXYZW(i, m.look[0], m.look[1], m.look[2], m.look[3]);
    },

    end(dt) {
      if (D.AirFight) D.AirFight.end(dt);
      for (const k in sets) {
        const S = sets[k];
        S.mesh.count = S.n; S.mesh.visible = S.n > 0;
        if (S.n) S.mesh.instanceMatrix.needsUpdate = S.mesh.instanceColor.needsUpdate = S.look.needsUpdate = S.tex.needsUpdate = true;
        S.n = 0;
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
