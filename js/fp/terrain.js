/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SUB = 3; // samples per tile

  function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  function fbm(x, y) {
    return noise(x, y) * 0.6 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.28 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.12;
  }

  function blur(src, w, h, r) {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += src[y * w + Math.max(0, Math.min(w - 1, x + k))];
        tmp[y * w + x] = s / (2 * r + 1);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x];
        out[y * w + x] = s / (2 * r + 1);
      }
    }
    return out;
  }

  function mask(map, pred) {
    const m = new Float32Array(map.width * map.height);
    for (let i = 0; i < m.length; i++) m[i] = pred(map.tiles[i]) ? 1 : 0;
    return m;
  }

  function sampleMask(m, w, h, x, y) {
    const fx = Math.max(0, Math.min(w - 1.001, x - 0.5));
    const fy = Math.max(0, Math.min(h - 1.001, y - 0.5));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const i = iy * w + ix;
    const a = m[i] + (m[i + 1] - m[i]) * tx;
    const b = m[i + w] + (m[i + w + 1] - m[i + w]) * tx;
    return a + (b - a) * ty;
  }

  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  /** Layered PBR terrain: sand, packed rock ground, cliff faces and spice. */
  function terrainMaterial(THREE) {
    const T = D.FPAssets.tex;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, {
        tSand: { value: T.sand.diff },
        nSand: { value: T.sand.nor },
        tGround: { value: T.ground.diff },
        nGround: { value: T.ground.nor },
        tRock: { value: T.rock.diff },
        nRock: { value: T.rock.nor },
        tCliff: { value: T.cliff.diff },
        nCliff: { value: T.cliff.nor },
      });
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec4 layers; varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvLayers = layers; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tSand, nSand, tGround, nGround, tRock, nRock, tCliff, nCliff;
          varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
          vec3 tn(sampler2D s, vec2 uv){ return texture2D(s, uv).xyz * 2.0 - 1.0; }
          vec3 gNrm; float gRough;`
        )
        .replace(
          '#include <map_fragment>',
          `vec2 wp = vWPos.xz;
           float macro = vn(wp * 0.02) * 0.6 + vn(wp * 0.09) * 0.4;
           float micro = vn(wp * 0.7);
           vec2 uvS = wp / 5.0;
           vec2 uvS2 = mat2(0.8, -0.6, 0.6, 0.8) * wp / 23.0;
           vec3 sand = texture2D(tSand, uvS).rgb * 0.65 + texture2D(tSand, uvS2).rgb * 0.35;
           float sl = dot(sand, vec3(0.333));
           vec3 sandCol = mix(vec3(0.62, 0.36, 0.16), vec3(0.78, 0.50, 0.25), macro) * (0.55 + sl * 1.6);
           // Wind ripples across the dunes.
           float rw = dot(wp, vec2(0.82, 0.57)) * 9.0 + vn(wp * 0.4) * 7.0;
           float rip = sin(rw);
           float ripFade = (1.0 - smoothstep(8.0, 40.0, length(vViewPosition))) * smoothstep(0.3, 0.7, vn(wp * 0.05));
           sandCol *= 1.0 + rip * 0.025 * ripFade;
           vec3 nS = tn(nSand, uvS);
           nS.xy += vec2(0.82, 0.57) * cos(rw) * 0.12 * ripFade;

           vec2 uvG = wp / 7.0;
           vec3 gnd = texture2D(tGround, uvG).rgb;
           vec3 rk = texture2D(tRock, wp / 11.0).rgb;
           vec3 groundCol = mix(gnd, rk, smoothstep(0.35, 0.7, macro)) * vec3(1.05, 0.95, 0.85);
           vec3 nG = mix(tn(nGround, uvG), tn(nRock, wp / 11.0), smoothstep(0.35, 0.7, macro));

           vec3 bw = pow(abs(vWNrm), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
           vec3 cp = vWPos / 14.0;
           vec3 cliffCol = texture2D(tCliff, cp.zy).rgb * bw.x + texture2D(tCliff, cp.xz).rgb * bw.y + texture2D(tCliff, cp.xy).rgb * bw.z;
           vec3 nC = tn(nCliff, cp.zy) * bw.x + tn(nCliff, cp.xz) * bw.y + tn(nCliff, cp.xy) * bw.z;

           float edge = (micro - 0.5) * 0.5 + (macro - 0.5) * 0.4;
           float wG = smoothstep(0.3, 0.7, vLayers.x + edge * (1.0 - abs(vLayers.x * 2.0 - 1.0)));
           float slope = 1.0 - vWNrm.y;
           float wC = clamp(max(vLayers.y, smoothstep(0.25, 0.45, slope)), 0.0, 1.0);
           float wSp = clamp(vLayers.z * (0.6 + micro * 0.8), 0.0, 1.0);

           vec3 spiceCol = vec3(0.55, 0.13, 0.03) * (0.6 + sl * 1.8);
           vec3 col = mix(sandCol, spiceCol, wSp * 0.85);
           col = mix(col, groundCol, wG);
           col = mix(col, cliffCol * vec3(1.1, 0.95, 0.85), wC);
           diffuseColor.rgb *= col;
           gNrm = normalize(mix(mix(nS, nG, wG), nC, wC));
           gRough = mix(0.92, 0.82, wG);`
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 wn = normalize(vWNrm);
           vec3 tX = normalize(cross(wn, vec3(0.0, 0.0, 1.0)));
           vec3 tZ = cross(tX, wn);
           vec3 pn = normalize(wn + (tX * gNrm.x + tZ * gNrm.y) * 0.9);
           normal = normalize((viewMatrix * vec4(pn, 0.0)).xyz);`
        );
    };
    return mat;
  }

  function rockGeometry(THREE, seed) {
    const g = new THREE.IcosahedronGeometry(1, 3);
    const p = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n = fbm(v.x * 1.3 + seed + v.y * 0.7, v.z * 1.3 + seed * 2 + v.y);
      const strata = Math.sin(v.y * 9 + n * 3) * 0.05;
      const s = 0.7 + n * 0.6 + strata;
      p.setXYZ(i, v.x * s, Math.max(-0.3, v.y * s * 0.75), v.z * s);
    }
    g.computeVertexNormals();
    return g;
  }

  D.FPTerrain = {
    noise,
    fbm,

    build(THREE, map) {
      const T = D.config.terrain;
      const F = D.FPFrame;
      const w = map.width;
      const h = map.height;
      const rock = blur(mask(map, (t) => t === T.ROCK), w, h, 1);
      const dune = blur(mask(map, (t) => t === T.DUNE), w, h, 2);
      const cliff = blur(mask(map, (t) => t === T.CLIFF), w, h, 1);

      const nx = w * SUB + 1;
      const ny = h * SUB + 1;
      const heights = new Float32Array(nx * ny);
      const layers = new Float32Array(nx * ny * 4);

      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const mx = i / SUB;
          const my = j / SUB;
          const r = smooth(0.25, 0.75, sampleMask(rock, w, h, mx, my));
          const dn = sampleMask(dune, w, h, mx, my);
          const c = sampleMask(cliff, w, h, mx, my);
          const ridge = 1 - Math.abs(noise(mx * 0.11 + my * 0.05, my * 0.16) * 2 - 1);
          const sand = (fbm(mx * 0.09, my * 0.09) - 0.5) * 2.4 + ridge * ridge * (0.6 + dn * 2.0);
          const plateau = 0.7 + (noise(mx * 0.4, my * 0.4) - 0.5) * 0.15;
          let y = sand + (plateau - sand) * r;
          const cw = smooth(0.3, 0.85, c);
          const strata = Math.floor(cw * 6) / 6;
          y += (cw * 0.7 + strata * 0.3) * (16 + fbm(mx * 0.3, my * 0.3) * 16);
          const k = j * nx + i;
          heights[k] = y;
          layers[k * 4] = r;
          layers[k * 4 + 1] = smooth(0.05, 0.4, cw);
          layers[k * 4 + 3] = dn;
        }
      }

      const geo = new THREE.PlaneGeometry(w * F.TILE, h * F.TILE, nx - 1, ny - 1);
      geo.rotateX(-Math.PI / 2);
      geo.translate((w * F.TILE) / 2, 0, (h * F.TILE) / 2);
      const pos = geo.attributes.position;
      for (let k = 0; k < pos.count; k++) pos.setY(k, heights[k]);
      geo.computeVertexNormals();
      geo.setAttribute('layers', new THREE.BufferAttribute(layers, 4));
      const mat = terrainMaterial(THREE);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.name = 'terrain';

      function paint() {
        const spice = new Float32Array(w * h);
        for (let i = 0; i < spice.length; i++) spice[i] = Math.min(1, map.spiceAmount[i] / 500);
        const sp = blur(spice, w, h, 1);
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) layers[(j * nx + i) * 4 + 2] = sampleMask(sp, w, h, i / SUB, j / SUB);
        }
        geo.attributes.layers.needsUpdate = true;
      }
      paint();

      function heightAt(wx, wz) {
        const fx = Math.max(0, Math.min(nx - 1.001, (wx / F.TILE) * SUB));
        const fy = Math.max(0, Math.min(ny - 1.001, (wz / F.TILE) * SUB));
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = fx - ix;
        const ty = fy - iy;
        const k = iy * nx + ix;
        const a = heights[k] + (heights[k + 1] - heights[k]) * tx;
        const b = heights[k + nx] + (heights[k + nx + 1] - heights[k + nx]) * tx;
        return a + (b - a) * ty;
      }

      const W = w * F.TILE;
      const H = h * F.TILE;
      const span = Math.max(W, H);
      const outer = new THREE.PlaneGeometry(span * 4, span * 4, 160, 160);
      outer.rotateX(-Math.PI / 2);
      outer.translate(W / 2, 0, H / 2);
      const op = outer.attributes.position;
      const ol = new Float32Array(op.count * 4);
      for (let k = 0; k < op.count; k++) {
        const x = op.getX(k);
        const z = op.getZ(k);
        const out = Math.hypot(Math.max(-x, 0, x - W), Math.max(-z, 0, z - H));
        const edge = heightAt(x, z);
        const far = 8 + fbm(x * 0.004, z * 0.004) * 60;
        op.setY(k, out <= 0 ? edge - 8 : edge + (far - edge) * smooth(0, 400, out));
      }
      outer.computeVertexNormals();
      outer.setAttribute('layers', new THREE.BufferAttribute(ol, 4));
      const backdrop = new THREE.Mesh(outer, mat);
      backdrop.name = 'backdrop';

      const group = new THREE.Group();
      group.add(mesh, backdrop);

      const rockTex = D.FPAssets.tex.rock;
      const rockMat = new THREE.MeshStandardMaterial({
        map: rockTex.diff,
        normalMap: rockTex.nor,
        roughnessMap: rockTex.arm,
        aoMap: rockTex.arm,
        color: 0xd8b898,
      });
      const cliffTex = D.FPAssets.tex.cliff;
      const mesaMat = new THREE.MeshStandardMaterial({
        map: cliffTex.diff,
        normalMap: cliffTex.nor,
        roughnessMap: cliffTex.arm,
        color: 0xa87858,
      });

      // Boulders along cliffs and scattered stones on rock.
      const spots = [];
      for (let ty = 1; ty < h - 1; ty++) {
        for (let tx = 1; tx < w - 1; tx++) {
          const t = map.tiles[ty * w + tx];
          const r = hash(tx * 3, ty * 7);
          if (t === T.CLIFF && r < 0.45) spots.push({ tx, ty, s: 3 + hash(tx, ty + 9) * 6 });
          else if (t === T.ROCK && r < 0.02) spots.push({ tx, ty, s: 0.2 + hash(tx, ty + 9) * 0.45 });
          else if ((t === T.SAND || t === T.DUNE) && r < 0.004) spots.push({ tx, ty, s: 0.3 + hash(tx, ty + 9) * 0.5 });
        }
      }
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      for (let variant = 0; variant < 3; variant++) {
        const list = spots.filter((_, i) => i % 3 === variant);
        const inst = new THREE.InstancedMesh(rockGeometry(THREE, variant * 13 + 1), rockMat, Math.max(1, list.length));
        list.forEach((b, i) => {
          const x = F.toWorldX(b.tx + 0.2 + hash(b.tx, b.ty) * 0.6);
          const z = F.toWorldZ(b.ty + 0.2 + hash(b.ty, b.tx) * 0.6);
          q.setFromEuler(e.set(0, hash(i, variant) * 6.28, 0));
          m4.compose(new THREE.Vector3(x, heightAt(x, z) - b.s * 0.1, z), q, new THREE.Vector3(b.s, b.s, b.s * 0.85));
          inst.setMatrixAt(i, m4);
        });
        inst.count = list.length;
        inst.castShadow = true;
        inst.receiveShadow = true;
        inst.name = 'boulders';
        group.add(inst);
      }

      // Distant mesas ringing the map for a sense of scale.
      const mesaGeo = new THREE.CylinderGeometry(0.7, 1.15, 1, 48, 16);
      const mp = mesaGeo.attributes.position;
      for (let i = 0; i < mp.count; i++) {
        const x = mp.getX(i);
        const y = mp.getY(i);
        const z = mp.getZ(i);
        const n = fbm(x * 2.5 + 3, z * 2.5 + y * 2);
        const s = 0.75 + n * 0.6 + (Math.floor((y + 0.5) * 8) % 2) * 0.03;
        mp.setXYZ(i, x * s, y, z * s);
      }
      mesaGeo.computeVertexNormals();
      const uv = mesaGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 2);
      const mesas = new THREE.InstancedMesh(mesaGeo, mesaMat, 22);
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + hash(i, 1) * 0.2;
        const dist = span * (0.95 + hash(i, 2) * 0.4);
        const r = 80 + hash(i, 3) * 160;
        const ht = 60 + hash(i, 4) * 140;
        q.setFromEuler(e.set(0, hash(i, 5) * 6.28, 0));
        m4.compose(
          new THREE.Vector3(W / 2 + Math.cos(a) * dist, ht / 2 - 10, H / 2 + Math.sin(a) * dist),
          q,
          new THREE.Vector3(r, ht, r * (0.6 + hash(i, 6) * 0.6))
        );
        mesas.setMatrixAt(i, m4);
      }
      mesas.name = 'mesas';
      group.add(mesas);

      let spiceSig = -1;
      function refreshSpice() {
        let sig = 0;
        for (let i = 0; i < map.spiceAmount.length; i++) sig += Math.floor(map.spiceAmount[i] / 50);
        if (sig === spiceSig) return;
        const first = spiceSig < 0;
        spiceSig = sig;
        if (!first) paint();
      }

      return { group, mesh, heightAt, refreshSpice };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
