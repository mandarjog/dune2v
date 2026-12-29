/* global Dune2 */
/**
 * Sandworm presentation: a colossal, rock-hided tube that arches out of the sand
 * with a round maw lined by rings of needle teeth, shedding streams of sand.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SIDES = 72;
  const W = SIDES + 1;
  const RADIUS = 9;
  const LENGTH = 84; // outer body length from lip to buried tail
  const RIGID = 14.5; // length of the stiff head section that holds the teeth
  const REPEAT = 26; // meters per repeat of the hide texture
  const SCALE = 1.35; // world meters per model unit
  const TAU = Math.PI * 2;

  let shared = null;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const smooth = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  function seeded(seed) {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  }

  /** Noise that wraps seamlessly around the body; roughly `cells` bumps per turn, `along` meters each. */
  function around(a, d, cells, along, seed) {
    const k = cells / TAU;
    return D.FPTerrain.noise(Math.cos(a) * k + d / along + seed, Math.sin(a) * k + d / (along * 1.31) + seed * 1.7);
  }

  // Throat profile: [meters behind the lip, fraction of RADIUS].
  const THROAT = [[1.4, 0.78], [2.4, 0.76], [3.5, 0.735], [4.8, 0.7], [6.2, 0.65], [7.7, 0.59], [9.2, 0.51], [10.6, 0.42], [11.9, 0.32], [13, 0.2], [13.8, 0.1], [14.2, 0]];
  function throatRadius(d) {
    for (let i = 1; i < THROAT.length; i++) {
      if (d <= THROAT[i][0]) {
        const [d0, r0] = THROAT[i - 1];
        const [d1, r1] = THROAT[i];
        return RADIUS * (r0 + (r1 - r0) * clamp01((d - d0) / (d1 - d0)));
      }
    }
    return 0;
  }
  /** Faint three-lobed outline of the maw. */
  const lobe = (a, d) => 1 + Math.cos((a - Math.PI / 2) * 3) * 0.025 * (1 - smooth(2, 16, d));

  /** Rows of the surface from the back of the throat, out over the rolled lip, to the tail. */
  function profile() {
    const rows = THROAT.slice().reverse().map(([d, r]) => ({ d, r, inner: 1, kind: 'throat' }));
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      rows.push({ d: 0.8 - Math.sin(t * Math.PI) * 1.3, r: 0.875 - Math.cos(t * Math.PI) * 0.085, inner: clamp01(1 - t * 1.6), kind: 'lip' });
    }
    for (let d = 1.5; d <= LENGTH; d += 0.7) {
      rows.push({ d, r: 0.96 + 0.1 * smooth(1, 9, d) + 0.08 * smooth(30, 70, d), inner: 0, kind: 'body' });
    }
    return rows;
  }

  /**
   * Precompute the unrolled hide. Each vertex is (a, b, c): across, up, and tailward.
   * a × b = c, so triangles wound (i, i + 1, next row) face outward.
   */
  function buildHide() {
    const rows = profile();
    const n = rows.length * W;
    const P = new Float32Array(n * 3);
    const H = new Float32Array(n);
    rows.forEach((row, j) => {
      const d = Math.max(0, row.d);
      for (let s = 0; s <= SIDES; s++) {
        const i = j * W + s;
        const a = ((s % SIDES) / SIDES) * TAU;
        let c = row.d;
        let h;
        const wobble = (around(a, 2, 8, 3, 23) - 0.5) * 1.6 + (around(a, 3, 24, 3, 29) - 0.5) * 0.6;
        if (row.kind === 'throat') {
          c += wobble * (1 - smooth(1, 4, d));
          h = Math.sin(a * 18 + around(a, d, 8, 4, 31) * 4) * 0.18 * clamp01(row.r * 2);
        } else {
          // A ragged rim around the maw.
          const edge = row.kind === 'lip' ? 1 : 1 - smooth(1, 9, d);
          const outer = row.kind === 'lip' ? 0 : smooth(0.5, 5, d);
          c += wobble * edge;
          h = ((around(a, 0, 18, 3, 5) - 0.5) * 0.7 + (around(a, 1, 30, 3, 9) - 0.5) * 0.3) * (1 - outer) * (1 - row.inner * 0.6);
          if (outer > 0) {
            const warp = (around(a, d, 7, 14, 3) - 0.5) * 5;
            const big = around(a, d + warp, 9, 6, 17) - 0.5;
            const mid = around(a + warp * 0.03, d, 26, 2.2, 41) - 0.5;
            // Wrinkles run mostly around the body.
            const crease = Math.pow(1 - Math.abs(around(a, d + warp * 0.6, 14, 1.5, 73) * 2 - 1), 3);
            // Broad, soft ring folds with a crease between them.
            const ph = (d - 6 + warp * 0.25) / 9;
            const f = ph - Math.floor(ph);
            const edgeDist = Math.min(f, 1 - f) * 9;
            const fold = (Math.sin(f * Math.PI) * 0.55 - 0.55 * Math.exp(-((edgeDist / 1.0) ** 2))) * smooth(5, 9, d);
            h += (big * 0.6 + mid * 0.4 - crease * 0.3 + fold * (0.55 + 0.9 * around(a, d, 10, 8, 55))) * outer;
          }
        }
        const rad = RADIUS * row.r * lobe(a, d) + (row.r ? h : 0);
        P.set([Math.cos(a) * rad, Math.sin(a) * rad, c], i * 3);
        H[i] = h;
      }
    });

    const N = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const idx = [];
    let vlen = 0;
    rows.forEach((row, j) => {
      if (j) vlen += Math.hypot(row.d - rows[j - 1].d, (row.r - rows[j - 1].r) * RADIUS);
      const j0 = Math.max(0, j - 1) * W;
      const j1 = Math.min(rows.length - 1, j + 1) * W;
      const deep = row.kind === 'throat' ? smooth(1, 9, row.d) : 0;
      for (let s = 0; s <= SIDES; s++) {
        const i = j * W + s;
        const m = s % SIDES;
        const l = (j * W + ((m + SIDES - 1) % SIDES)) * 3;
        const r = (j * W + ((m + 1) % SIDES)) * 3;
        const p0 = (j0 + s) * 3;
        const p1 = (j1 + s) * 3;
        const ux = P[r] - P[l], uy = P[r + 1] - P[l + 1], uz = P[r + 2] - P[l + 2];
        const vx = P[p1] - P[p0], vy = P[p1 + 1] - P[p0 + 1], vz = P[p1 + 2] - P[p0 + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        const len = Math.hypot(x, y, z);
        if (len < 1e-6) N.set([0, 0, -1], i * 3);
        else N.set([x / len, y / len, z / len], i * 3);
        uv.set([(s / SIDES) * 2, vlen / REPEAT], i * 2);
        // Baked shading in grooves, under the belly and deep in the throat; dust on the back.
        const up = Math.sin((m / SIDES) * TAU);
        let k = 0.85 + Math.max(-0.4, Math.min(0.15, H[i] * 0.45));
        k *= 1 - 0.3 * clamp01(-up);
        k *= (1 - row.inner * 0.45) * Math.pow(1 - deep, 1.6);
        const dust = row.inner ? 0 : clamp01(up) * 0.12;
        col.set([k * (1 + dust + row.inner * 0.05), k * (1 + dust * 0.5 - row.inner * 0.15), k * (1 - row.inner * 0.25)], i * 3);
        if (j < rows.length - 1 && s < SIDES) idx.push(i, i + 1, i + W, i + 1, i + W + 1, i + W);
      }
    });
    return { rows, n, P, N, uv, col, idx };
  }

  /** Concentric rings of long, thin teeth in the head frame: lip at z = 0, throat toward +z. */
  function buildTeeth(THREE) {
    const rnd = seeded(5);
    const pos = [];
    const col = [];
    const rings = [[1.8, 110, 2.7], [2.8, 110, 2.9], [3.9, 105, 2.9], [5.1, 95, 2.7], [6.4, 85, 2.4], [7.8, 72, 2.0], [9.2, 58, 1.6], [10.6, 44, 1.2]];
    for (const [depth, count, size] of rings) {
      const shade = Math.pow(1 - smooth(1, 11, depth), 1.5);
      for (let i = 0; i < count; i++) {
        const a = ((i + rnd()) / count) * TAU;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const z = depth + (rnd() - 0.5) * 0.7;
        const r0 = throatRadius(z) * lobe(a, z) + 0.45;
        const len = size * (0.65 + rnd() * 0.6);
        const inward = len * 0.82;
        const back = len * (0.55 + rnd() * 0.3);
        const skew = (rnd() - 0.5) * 0.5;
        const w = 0.16 + rnd() * 0.08;
        const at = (r, q, zz) => [c * r - s * q, s * r + c * q, zz];
        const mid = at(r0 - inward * 0.55, skew * 0.5, z + back * 0.35);
        const tip = at(r0 - inward, skew, z + back);
        const ring = ([x, y, zz], k) => [[x - s * w * k, y + c * w * k, zz], [x + s * w * k, y - c * w * k, zz], [x, y, zz - w * 1.4 * k]];
        const A = ring(at(r0, 0, z), 1);
        const B = ring(mid, 0.65);
        const l = shade * (0.6 + rnd() * 0.5);
        const tri = (p, q, r, k0, k1, k2) => {
          pos.push(...p, ...q, ...r);
          for (const k of [k0, k1, k2]) col.push(k * l, k * l * 0.9, k * l * 0.76);
        };
        for (let e = 0; e < 3; e++) {
          const f = (e + 1) % 3;
          tri(A[e], A[f], B[e], 0.35, 0.35, 0.8);
          tri(A[f], B[f], B[e], 0.35, 0.8, 0.8);
          tri(B[e], B[f], tip, 0.8, 0.8, 1.15);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }

  /** Tileable streaks for falling sand. */
  function streakTexture(THREE) {
    const SW = 64;
    const SH = 256;
    const data = new Uint8Array(SW * SH * 4);
    const rnd = seeded(3);
    const cols = [];
    for (let x = 0; x < SW; x++) cols.push([1 + Math.floor(rnd() * 4), rnd() * TAU, 5 + Math.floor(rnd() * 9), rnd() * TAU, 0.4 + rnd() * 0.8]);
    for (let y = 0; y < SH; y++) {
      for (let x = 0; x < SW; x++) {
        const q = cols[x & ~1];
        const t = (y / SH) * TAU;
        const v = 0.5 + 0.3 * Math.sin(t * q[0] + q[1]) + 0.2 * Math.sin(t * q[2] + q[3]);
        data.set([255, 255, 255, clamp01(v * q[4] * (0.7 + rnd() * 0.6) - 0.15) * 255], (y * SW + x) * 4);
      }
    }
    const tex = new THREE.DataTexture(data, SW, SH);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  function streamMaterial(THREE, tex) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, time: { value: 0 }, fade: { value: 0 }, tint: { value: new THREE.Color(0.62, 0.45, 0.29) } }]);
    uniforms.map.value = tex;
    return new THREE.ShaderMaterial({
      uniforms,
      fog: true,
      vertexShader: `
        attribute vec2 info; varying vec2 vUv; varying vec2 vInfo;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vInfo = info;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float time; uniform float fade; uniform vec3 tint;
        varying vec2 vUv; varying vec2 vInfo;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float t = sqrt(max(vUv.y, 0.0) + 0.02);
          float a = texture2D(map, vec2(vUv.x * 0.7 + vInfo.y, t * 1.6 + vInfo.y - time)).a;
          a += texture2D(map, vec2(vUv.x * 1.3 - vInfo.y, t * 1.1 + 0.3 * vInfo.y - time * 0.8)).a * 0.6;
          float edge = smoothstep(0.0, 0.45, 0.5 - abs(vUv.x - 0.5));
          float alpha = clamp(a * 1.5, 0.0, 1.0) * edge * fade * smoothstep(0.0, 0.06, vInfo.x) * (1.0 - 0.6 * vInfo.x);
          gl_FragColor = vec4(tint * (0.8 + 0.3 * a), alpha * 0.75);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  function resources(THREE) {
    if (shared) return shared;
    const T = D.FPAssets.tex.worm;
    const skin = new THREE.MeshStandardMaterial({ map: T.diff, normalMap: T.nor, normalScale: new THREE.Vector2(1.5, 1.5), color: new THREE.Color(1.05, 0.97, 0.88), roughness: 0.95, vertexColors: true });
    const tooth = new THREE.MeshStandardMaterial({ color: 0xb8a890, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide });
    const S = D.FPAssets.tex.sand;
    const sand = new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: new THREE.Color(1.6, 1.15, 0.75), roughness: 1 });
    const mound = new THREE.RingGeometry(0.001, 1, 48, 12);
    mound.rotateX(-Math.PI / 2);
    const mp = mound.attributes.position;
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const z = mp.getZ(i);
      const n = D.FPTerrain.fbm(x * 3 + 5, z * 3 + 2);
      mp.setY(i, Math.pow(Math.max(0, 1 - Math.hypot(x, z)), 1.6) * (0.7 + n * 0.6) - 0.05);
    }
    mound.computeVertexNormals();
    const muv = mound.attributes.uv;
    for (let i = 0; i < muv.count; i++) muv.setXY(i, muv.getX(i) * 6, muv.getY(i) * 3);

    // Streams of sand pour from both flanks and the underside.
    const rnd = seeded(21);
    const streams = [];
    for (let i = 0; i < 16; i++) {
      const drop = 0.35 + rnd() * 0.9;
      streams.push({ d: 1.5 + Math.pow(rnd(), 1.2) * 40, a: i % 2 ? -drop : Math.PI + drop, w: 1.6 + rnd() * 3, seed: rnd() });
    }
    shared = { skin, tooth, sand, mound, hide: buildHide(), teeth: buildTeeth(THREE), streak: streakTexture(THREE), streams };
    return shared;
  }

  function makeBody(THREE, R) {
    const H = R.hide;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(H.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(H.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(H.uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(H.col, 3));
    geo.setIndex(H.idx);
    const mesh = new THREE.Mesh(geo, R.skin);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  const FALL_ROWS = 6;
  function makeStreams(THREE, R) {
    const per = (FALL_ROWS + 1) * 2;
    const n = R.streams.length * per;
    const uv = new Float32Array(n * 2);
    const info = new Float32Array(n * 2);
    const idx = [];
    R.streams.forEach((st, k) => {
      for (let r = 0; r <= FALL_ROWS; r++) {
        const i = k * per + r * 2;
        const t = r / FALL_ROWS;
        uv.set([0, t * t, 1, t * t], i * 2);
        info.set([t, st.seed, t, st.seed], i * 2);
        if (r < FALL_ROWS) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('info', new THREE.BufferAttribute(info, 2));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, streamMaterial(THREE, R.streak));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  // The body behind the stiff head, as (forward, up) offsets from the worm's position.
  const NECK = [-12, 18];
  const SPINE = [[-25, 20.5], [-34, 18.5], [-41, 13], [-46, 5], [-50, -5], [-55, -17], [-62, -30], [-72, -44]];
  const PIVOT = 48; // how far behind the worm's position the body leaves the sand
  const HOLE = 70; // distance along the spine to just below ground
  const SAMPLES = 100; // one frame per meter

  // Frame layout: origin, across, up, tailward (12 floats).
  const FR = new Float64Array(12);
  function frameAt(fr, d) {
    const q = Math.max(0, Math.min(SAMPLES - 1.001, d));
    const i = Math.floor(q) * 12;
    const t = q - Math.floor(q);
    for (let e = 0; e < 12; e++) FR[e] = fr[i + e] + (fr[i + 12 + e] - fr[i + e]) * t;
    return FR;
  }
  /** A point on the hide at frame f, angle a and radius r, in model units. */
  const onHide = (f, a, r, out) => out.set(
    f[0] + (f[3] * Math.cos(a) + f[6] * Math.sin(a)) * r,
    f[1] + (f[4] * Math.cos(a) + f[7] * Math.sin(a)) * r,
    f[2] + (f[5] * Math.cos(a) + f[8] * Math.sin(a)) * r);

  function placeHide(v, H) {
    const geo = v.tube.geometry;
    const pos = geo.attributes.position.array;
    const nor = geo.attributes.normal.array;
    for (let j = 0; j < H.rows.length; j++) {
      const d = Math.max(0, H.rows[j].d);
      const [px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz] = frameAt(v.frames, d);
      for (let i = j * W * 3, e = i + W * 3; i < e; i += 3) {
        const a = H.P[i], b = H.P[i + 1], c = H.P[i + 2] - d;
        pos[i] = px + ax * a + bx * b + cx * c;
        pos[i + 1] = py + ay * a + by * b + cy * c;
        pos[i + 2] = pz + az * a + bz * b + cz * c;
        const m = H.N[i], n = H.N[i + 1], q = H.N[i + 2];
        nor[i] = ax * m + bx * n + cx * q;
        nor[i + 1] = ay * m + by * n + cy * q;
        nor[i + 2] = az * m + bz * n + cz * q;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }

  function placeStreams(v, R, terrain) {
    const attr = v.falls.geometry.attributes.position;
    const out = attr.array;
    const p = v.tmp;
    const q = v.tmp2;
    let w = 0;
    for (const st of R.streams) {
      const f = frameAt(v.frames, st.d);
      onHide(f, st.a, RADIUS * 0.97, p);
      onHide(f, st.a, RADIUS * 0.97 + 1.8, q);
      const o0 = v.body.position;
      const ground = (terrain.heightAt(o0.x + p.x * SCALE, o0.z + p.z * SCALE) - o0.y) / SCALE;
      const drop = Math.max(0, p.y - ground + 1);
      const ang = Math.atan2(f[11], f[9]) + (st.seed - 0.5) * 2.6;
      const sx = Math.cos(ang);
      const sz = Math.sin(ang);
      for (let r = 0; r <= FALL_ROWS; r++) {
        const t = r / FALL_ROWS;
        const half = st.w * (0.25 + t * 0.6);
        // Falling sand clears the hide and trails a moving worm.
        const o = Math.sqrt(t);
        const x = p.x + (q.x - p.x) * o - (v.last.vx * 0.6 * t) / SCALE;
        const y = p.y - drop * t * t;
        const z = p.z + (q.z - p.z) * o - (v.last.vz * 0.6 * t) / SCALE;
        out[w++] = x - sx * half;
        out[w++] = y;
        out[w++] = z - sz * half;
        out[w++] = x + sx * half;
        out[w++] = y;
        out[w++] = z + sz * half;
      }
    }
    attr.needsUpdate = true;
    const u = v.falls.material.uniforms;
    u.time.value = v.t * 1.1;
    u.fade.value = smooth(0.2, 0.7, v.rise) * (1 - 0.5 * smooth(2.5, 6, v.age));
  }

  D.FPWorm = {
    create(THREE, scene) {
      const R = resources(THREE);
      const group = new THREE.Group();
      const body = new THREE.Group();
      const tube = makeBody(THREE, R);
      const head = new THREE.Mesh(R.teeth, R.tooth);
      head.frustumCulled = false;
      head.receiveShadow = true;
      const falls = makeStreams(THREE, R);
      body.add(tube, head, falls);
      body.scale.setScalar(SCALE);
      body.visible = false;
      const mound = new THREE.Mesh(R.mound, R.sand);
      const heap = new THREE.Mesh(R.mound, R.sand);
      for (const m of [mound, heap]) m.receiveShadow = m.castShadow = true;
      heap.visible = false;
      group.add(body, mound, heap);
      scene.add(group);
      const ctrl = [NECK, NECK, NECK, ...SPINE].map(() => new THREE.Vector3());
      const curve = new THREE.CatmullRomCurve3(ctrl);
      curve.arcLengthDivisions = 240;
      return {
        group, body, tube, head, falls, mound, heap, ctrl, curve, frames: new Float64Array(SAMPLES * 12),
        tmp: new THREE.Vector3(), tmp2: new THREE.Vector3(), m4: new THREE.Matrix4(),
        heading: 0, rise: 0, age: 0, t: Math.random() * 10, dust: 0, grit: 0, last: null, breached: false,
      };
    },

    dispose(v) {
      v.tube.geometry.dispose();
      v.falls.geometry.dispose();
      v.falls.material.dispose();
    },

    update(THREE, v, w, dt, terrain, fx) {
      const F = D.FPFrame;
      const R = resources(THREE);
      // Glide between simulation ticks and turn only on sustained travel.
      const tx = F.toWorldX(w.x);
      const tz = F.toWorldZ(w.y);
      if (!v.last) v.last = { x: tx, z: tz, vx: 0, vz: 0 };
      const L = v.last;
      const k = 1 - Math.exp(-dt * 10);
      const x = L.x + (tx - L.x) * k;
      const z = L.z + (tz - L.z) * k;
      if (dt > 0) {
        const a = 1 - Math.exp(-dt * 3);
        L.vx += ((x - L.x) / dt - L.vx) * a;
        L.vz += ((z - L.z) / dt - L.vz) * a;
      }
      L.x = x;
      L.z = z;
      const gy = terrain.heightAt(x, z);
      v.t += dt;
      if (Math.hypot(L.vx, L.vz) > 4) v.heading = F.turnToward(v.heading, F.facingFromDir(L.vx, L.vz), dt * 1.2);

      const surfaced = w.phase === 'surface';
      if (surfaced) {
        v.age += dt;
        v.rise = 1 - Math.pow(1 - clamp01(v.age / 1.5), 2);
      } else {
        v.rise = Math.max(0, v.rise - dt / 0.75);
      }
      const lift = v.rise;

      // The body slides out along its own spine. The hole starts near where the ground heaved.
      const shift = (1 - lift) * 40;
      const hd = F.dir(v.heading);
      const rear = (PIVOT - shift) * SCALE;
      const bx = x - hd.x * rear;
      const bz = z - hd.z * rear;
      const by = terrain.heightAt(bx, bz);
      if (surfaced && !v.breached) {
        v.breached = true;
        fx.sandBurst(bx, by, bz, 1.8);
      }

      // Churned sand around the hole and beneath the maw.
      const rumble = w.phase === 'rumble' ? Math.min(1, w.phaseT / 2) : w.phase === 'dive' ? Math.max(0, 1 - w.phaseT / 0.8) : 1;
      const shake = Math.sin(v.t * 23) * 0.15;
      const settle = smooth(0, 0.25, v.age);
      const back = rear * settle;
      const mx = x - hd.x * back;
      const mz = z - hd.z * back;
      v.mound.position.set(mx, terrain.heightAt(mx, mz) - 0.3, mz);
      const ms = w.phase === 'dive' ? 32 : 11 + rumble * 3 + lift * 18;
      v.mound.scale.set(ms, (w.phase === 'dive' ? 6 * rumble + lift * 6 : 2 + rumble * 3 + lift * 7) + shake, ms);
      v.mound.rotation.y = v.t * 0.3;
      v.heap.visible = lift > 0.05;
      v.heap.position.set(x, gy - 0.3, z);
      v.heap.scale.set(6 + lift * 11, lift * 3.2 - 0.4 + shake, 6 + lift * 11);
      v.heap.rotation.y = -v.t * 0.4;

      v.body.visible = lift > 0.01;
      if (v.body.visible) {
        const fwd = new THREE.Vector3(hd.x, 0, hd.z);
        // Right-hand side (forward × up): heading 0 gives forward (1, 0, 0) and right (0, 0, 1).
        const right = new THREE.Vector3(-hd.z, 0, hd.x);
        const UP = new THREE.Vector3(0, 1, 0);
        // The body is built in model units around the worm's position.
        v.body.position.set(x, gy, z);
        const floor = (by - gy) / SCALE;
        const put = (out, f, h, i) => {
          const q = 1 - i / (SPINE.length + 1);
          const sway = Math.sin(v.t * 0.8 - i * 0.4) * 1.6 * q;
          const bob = Math.sin(v.t * 0.7 - i * 0.3) * 1.2 * q;
          return out.set(fwd.x * (f + shift), floor * clamp01(i / 4) + h + bob, fwd.z * (f + shift)).addScaledVector(right, sway);
        };
        // The maw leans down toward its prey.
        const pitch = -0.3 + Math.sin(v.t * 0.9) * 0.06;
        const yaw = Math.sin(v.t * 0.6) * 0.08;
        const look = fwd.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(right, yaw);
        look.y = Math.sin(pitch);
        look.normalize();
        const tail = look.clone().negate();
        const neck = put(v.ctrl[1], NECK[0], NECK[1], 1);
        v.ctrl[0].copy(neck).addScaledVector(look, RIGID);
        // Continue along the head axis briefly so the spine leaves the neck without a kink.
        v.ctrl[2].copy(neck).addScaledVector(tail, 5);
        SPINE.forEach(([f, h], i) => put(v.ctrl[i + 3], f, h, i + 3));
        v.curve.updateArcLengths();
        const total = v.curve.getLength();
        const joint = v.curve.getLengths()[v.curve.arcLengthDivisions / (v.ctrl.length - 1)];
        const slide = (1 - lift) * HOLE;

        const P = new THREE.Vector3();
        const T = new THREE.Vector3();
        const A = new THREE.Vector3();
        const B = new THREE.Vector3();
        const frame = (dist) => {
          P.copy(neck).addScaledVector(tail, dist - RIGID);
          T.copy(tail);
          if (dist > RIGID) {
            const s = joint + dist - RIGID;
            const u = Math.min(1, s / total);
            v.curve.getPointAt(u, P);
            v.curve.getTangentAt(u, T);
            P.addScaledVector(T, Math.max(0, s - total));
            T.lerp(tail, 1 - smooth(0, 5, dist - RIGID)).normalize();
          }
          // across × up = tailward, matching the unrolled hide.
          A.crossVectors(UP, T).normalize();
          B.crossVectors(T, A);
        };
        for (let i = 0; i < SAMPLES; i++) {
          frame(slide + i);
          v.frames.set([P.x, P.y, P.z, A.x, A.y, A.z, B.x, B.y, B.z, T.x, T.y, T.z], i * 12);
        }
        placeHide(v, R.hide);
        placeStreams(v, R, terrain);
        const dc = fx.dustColor;
        if (dc) v.falls.material.uniforms.tint.value.setRGB(dc[0] * 0.95, dc[1] * 0.95, dc[2] * 0.95);
        frame(slide + 5);
        v.head.position.copy(P).addScaledVector(T, -5);
        v.head.quaternion.setFromRotationMatrix(v.m4.makeBasis(A, B, T));
      }

      // Dust kicked up around the worm.
      v.dust -= dt;
      if (v.dust <= 0) {
        v.dust = surfaced ? 0.03 : 0.06;
        const strength = surfaced ? 0.75 : 0.4 + rumble * 0.5;
        for (let i = 0; i < (surfaced ? 1 : 2); i++) {
          const a = Math.random() * TAU;
          const front = surfaced && Math.random() < 0.4;
          const r = front ? 6 + Math.random() * 9 : 10 + (v.breached ? 10 : 0) + Math.random() * 10;
          const px = (front ? x : mx) + Math.cos(a) * r;
          const pz = (front ? z : mz) + Math.sin(a) * r;
          fx.sandPlume(px, terrain.heightAt(px, pz), pz, Math.cos(a), Math.sin(a), front ? 0.5 : strength);
        }
      }
      // Loose grit sheds from the hide, heaviest just after breaching.
      if (surfaced && lift > 0.3 && dt > 0) {
        v.grit -= dt;
        while (v.grit <= 0) {
          v.grit += 0.04;
          const st = R.streams[Math.floor(Math.random() * R.streams.length)];
          const f = frameAt(v.frames, st.d);
          const p = onHide(f, st.a, RADIUS, v.tmp);
          fx.sandFall(x + p.x * SCALE, gy + p.y * SCALE, z + p.z * SCALE, L.vx * 0.8 + (p.x - f[0]) * 0.25, L.vz * 0.8 + (p.z - f[2]) * 0.25, 1 - 0.6 * smooth(2, 6, v.age));
        }
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
