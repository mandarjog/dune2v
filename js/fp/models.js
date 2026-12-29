/* global Dune2 */
/**
 * Procedural vehicle, infantry and building models. Vehicles come from D.FPWW1.
 * All models face local -z and sit on y = 0. Units are meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let THREE = null;
  const templates = new Map();
  const mats = {};

  /**
   * PBR material driven by vertex colors. The texture supplies wear and
   * detail; dust settles on upward faces and near the ground.
   */
  function surface(name, set, o) {
    const T = D.FPAssets.tex[set];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T ? T.diff : null,
      normalMap: T ? T.nor : null,
      roughnessMap: T && T.arm ? T.arm : null,
      roughness: o.rough != null ? o.rough : 1,
      metalness: o.metal || 0,
      normalScale: new THREE.Vector2(o.ns || 1, o.ns || 1),
    });
    m.userData.uvScale = o.uv || 2;
    const detail = (o.detail != null ? o.detail : 0.6).toFixed(2);
    const dust = (o.dust != null ? o.dust : 0.35).toFixed(2);
    const gain = (o.gain || 2.2).toFixed(2);
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace(
          '#include <map_fragment>',
          T
            ? `vec3 tx = texture2D(map, vMapUv).rgb;
               float lum = dot(tx, vec3(0.299, 0.587, 0.114));
               diffuseColor.rgb *= mix(1.0, clamp(lum * ${gain}, 0.35, 1.6), ${detail});`
            : ''
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float up = clamp(vObjN.y, 0.0, 1.0);
           float low = 1.0 - smoothstep(0.0, 1.6, vObj.y);
           float dz = clamp((up * 0.5 + low * 0.6) * ${dust}, 0.0, 0.6);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.38, 0.22), dz);
           ${
             name === 'paint'
               ? `vec2 cell = floor(vMapUv * 2.0);
                  vec2 f = fract(vMapUv * 2.0);
                  float seam = 1.0 - smoothstep(0.0, 0.025, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
                  float pv = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
                  diffuseColor.rgb *= (0.94 + pv * 0.1) * (1.0 - seam * 0.15);`
               : ''
           }`
        );
    };
    m.customProgramCacheKey = () => 'surf-' + name;
    mats[name] = m;
    return m;
  }

  /** Weathered vehicle armor: camouflage, chipped edges, grime streaks, rust and dust. */
  function armorSurface() {
    const T = D.FPAssets.tex.armor;
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughnessMap: T.arm,
      roughness: 0.8,
      metalness: 0.15,
      normalScale: new THREE.Vector2(0.9, 0.9),
    });
    m.userData.uvScale = 2.2;
    m.userData.aux = true;
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aux; varying vec4 vAux; varying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux; vObj = position; vObjN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vAux; varying vec3 vObj; varying vec3 vObjN;
          float ah(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float an(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(ah(i), ah(i + vec3(1,0,0)), f.x), mix(ah(i + vec3(0,1,0)), ah(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(ah(i + vec3(0,0,1)), ah(i + vec3(1,0,1)), f.x), mix(ah(i + vec3(0,1,1)), ah(i + vec3(1,1,1)), f.x), f.y), f.z); }
          float aWear; float aDust; float aGrime;`
        )
        .replace('#include <map_fragment>', 'vec3 tx = texture2D(map, vMapUv).rgb;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 base = diffuseColor.rgb;
           float lum = dot(tx, vec3(0.299, 0.587, 0.114));
           float rustK = clamp((tx.r - tx.b) * 18.0 - 0.15, 0.0, 1.0);
           vec3 q = vec3(vObj.x, vAux.y, vObj.z);
           // Two-tone camouflage over the house color.
           float c1 = an(q * 0.7) * 0.75 + an(q * 2.0) * 0.25;
           float c2 = an(q * 0.9 + 13.0) * 0.75 + an(q * 2.7 + 5.0) * 0.25;
           float bl = dot(base, vec3(0.333));
           vec3 dark = base * vec3(0.28, 0.3, 0.32);
           vec3 tan = mix(base, vec3(0.3, 0.22, 0.13) * (0.7 + bl * 2.5), 0.75);
           vec3 col = mix(base, dark, smoothstep(0.5, 0.53, c1) * vAux.w);
           col = mix(col, tan, smoothstep(0.55, 0.58, c2) * vAux.w);
           col *= 0.86 + vAux.z * 0.28;
           col *= mix(1.0, clamp(lum * 8.0, 0.45, 1.5), 0.7);

           // Plate seams and rivets.
           vec2 pu = vMapUv * vec2(1.6, 2.2) + vAux.z;
           vec2 cell = floor(pu);
           vec2 f = fract(pu);
           float sd = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
           float seam = 1.0 - smoothstep(0.0, 0.02, sd);
           float pv = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
           vec2 rv = fract(pu * 8.0) - 0.5;
           float rivet = (1.0 - smoothstep(0.08, 0.14, length(rv))) * step(sd, 0.07) * step(0.035, sd);
           col *= (0.9 + pv * 0.2) * (1.0 - seam * 0.45);
           col *= 1.0 + rivet * 0.35;

           // Grime running down the sides.
           float side = 1.0 - abs(vObjN.y);
           float streak = an(vec3(vObj.x * 9.0, vObj.y * 0.7, vObj.z * 9.0));
           aGrime = smoothstep(0.45, 0.8, streak) * side;
           col *= 1.0 - aGrime * 0.35;

           // Chipped paint on edges and scattered scuffs.
           float chip = an(vObj * 14.0) * 0.6 + an(vObj * 37.0) * 0.4;
           float edge = vAux.x * smoothstep(0.35, 0.55, chip);
           float scuff = smoothstep(0.72, 0.78, chip) * 0.7;
           aWear = clamp(max(edge, scuff), 0.0, 1.0);
           vec3 metal = vec3(0.26, 0.24, 0.22) * (0.7 + lum * 3.0);
           col = mix(col, metal, aWear * 0.85);
           col = mix(col, vec3(0.22, 0.08, 0.03), rustK * (0.25 + aWear * 0.4));

           float up = clamp(vObjN.y, 0.0, 1.0);
           float low = 1.0 - smoothstep(0.2, 1.8, vAux.y);
           float dn = an(vObj * 3.0);
           aDust = clamp((up * 0.25 + low * 0.5) * (0.4 + dn), 0.0, 0.55);
           col = mix(col, vec3(0.42, 0.3, 0.18), aDust * 0.6);
           diffuseColor.rgb = col;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           roughnessFactor = mix(roughnessFactor, 0.35, aWear);
           roughnessFactor = mix(roughnessFactor, 1.0, aDust);`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
           metalnessFactor = mix(metalnessFactor, 0.8, aWear) * (1.0 - aDust);`
        );
    };
    m.customProgramCacheKey = () => 'surf-armor';
    mats.armor = m;
    return m;
  }

  /** Weathered building surface: the texture's own color, stained and dusted. */
  function buildingSurface(name, set, o) {
    const T = D.FPAssets.tex[set];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughnessMap: T.arm,
      roughness: o.rough,
      metalness: o.metal,
      normalScale: new THREE.Vector2(o.ns, o.ns),
    });
    m.userData.uvScale = o.uv;
    const f = (v) => v.toFixed(3);
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vObj; varying vec3 vObjN;
          float bh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float bn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(bh(i), bh(i + vec3(1,0,0)), f.x), mix(bh(i + vec3(0,1,0)), bh(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(bh(i + vec3(0,0,1)), bh(i + vec3(1,0,1)), f.x), mix(bh(i + vec3(0,1,1)), bh(i + vec3(1,1,1)), f.x), f.y), f.z); }`
        )
        .replace('#include <map_fragment>', 'vec3 tx = texture2D(map, vMapUv).rgb;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float lum = dot(tx, vec3(0.299, 0.587, 0.114));
           vec3 rel = tx / ${f(o.mean)};
           vec3 detail = mix(vec3(lum / ${f(o.mean)}), rel, ${f(o.chroma)});
           detail = clamp(1.0 + (detail - 1.0) * ${f(o.contrast)}, 0.3, 1.8);
           vec3 col = diffuseColor.rgb * detail;
           // Broad weathering and vertical streaks.
           float macro = bn(vObj * 0.35) * 0.65 + bn(vObj * 1.3) * 0.35;
           col *= 0.72 + macro * 0.5;
           float side = 1.0 - abs(vObjN.y);
           float streak = bn(vec3(vObj.x * 3.5, vObj.y * 0.25, vObj.z * 3.5));
           col *= 1.0 - smoothstep(0.5, 0.85, streak) * side * 0.35;
           float rust = smoothstep(0.62, 0.8, bn(vObj * 0.9 + 11.0)) * ${f(o.rust)};
           col = mix(col, vec3(0.24, 0.1, 0.04) * (0.6 + lum / ${f(o.mean)} * 0.5), rust);
           float up = clamp(vObjN.y, 0.0, 1.0);
           float low = 1.0 - smoothstep(0.0, 3.0, vObj.y);
           float dz = clamp((up * 0.4 + low * 0.7) * (0.5 + bn(vObj * 0.8)) * ${f(o.dust)}, 0.0, 0.7);
           diffuseColor.rgb = mix(col, vec3(0.5, 0.37, 0.24), dz);`
        );
    };
    m.customProgramCacheKey = () => 'surf-' + name;
    mats[name] = m;
    return m;
  }

  function initMaterials() {
    armorSurface();
    buildingSurface('wall', 'panel', { uv: 7, rough: 1, metal: 0, ns: 1.2, mean: 0.3, chroma: 0.6, contrast: 1.3, rust: 0.15, dust: 0.8 });
    buildingSurface('clad', 'cladding', { uv: 4, rough: 0.75, metal: 0.4, ns: 1.2, mean: 0.2, chroma: 0.4, contrast: 1.4, rust: 0.3, dust: 0.6 });
    buildingSurface('slab', 'concrete', { uv: 4, rough: 1, metal: 0, ns: 1.5, mean: 0.27, chroma: 0.5, contrast: 2.4, rust: 0.2, dust: 0.35 });
    surface('paint', 'armor', { rough: 0.75, metal: 0.35, uv: 2.5, detail: 0.55, gain: 9, ns: 0.6, dust: 0.45 });
    surface('steel', 'steel', { rough: 0.6, metal: 0.7, uv: 1.2, detail: 0.8, gain: 7, ns: 0.8, dust: 0.3 });
    surface('rubber', 'steel', { rough: 1, metal: 0, uv: 1, detail: 0.3, gain: 7, ns: 0.8, dust: 0.15 });
    surface('concrete', 'concrete', { rough: 1, metal: 0, uv: 6, detail: 0.8, gain: 3.2, ns: 1, dust: 0.3 });
    surface('cloth', 'steel', { rough: 1, metal: 0, uv: 0.6, detail: 0.25, gain: 7, ns: 0.4, dust: 0.2 });
    mats.glass = new THREE.MeshStandardMaterial({ color: 0x0c1418, roughness: 0.08, metalness: 0.9 });
    mats.glass.userData.uvScale = 1;
    mats.glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    mats.glow.userData.uvScale = 1;
  }

  function palette(owner) {
    const hex = D.Seats && D.Seats.color ? D.Seats.color(owner) : owner === 'player' ? '#4a90d9' : '#c0392b';
    const base = new THREE.Color(hex);
    const C = (c) => new THREE.Color(c);
    const s = (m, c, camo) => ({ m: mats[m], c: C(c), camo: camo || 0 });
    return {
      hull: s('paint', base.clone().lerp(C('#5a5244'), 0.5).multiplyScalar(0.45)),
      hull2: s('paint', base.clone().lerp(C('#3e392f'), 0.6).multiplyScalar(0.35)),
      accent: s('paint', base.clone().lerp(C('#b8a888'), 0.2).multiplyScalar(0.6)),
      steel: s('steel', '#4a4844'),
      wheel: s('steel', '#8a8070'),
      dark: s('steel', '#26241f'),
      rubber: s('rubber', '#1d1b19'),
      glass: s('glass', '#ffffff'),
      cloth: s('cloth', base.clone().lerp(C('#6b5d45'), 0.65)),
      armorI: s('paint', base.clone().lerp(C('#5e5646'), 0.45).multiplyScalar(0.55)),
      skin: s('cloth', '#9a7458'),
      concrete: s('concrete', '#8f806a'),
      concrete2: s('concrete', '#6f6352'),
      bldg: s('paint', base.clone().lerp(C('#7a6c58'), 0.7).multiplyScalar(0.5)),
      spice: s('paint', '#9a4214'),
      armor: s('armor', base.clone().lerp(C('#6a604c'), 0.25).multiplyScalar(0.62), 1),
      armor2: s('armor', base.clone().lerp(C('#3a362c'), 0.45).multiplyScalar(0.48), 0.7),
      plate: s('armor', C('#8a7656').lerp(base, 0.2).multiplyScalar(0.5), 0.3),
      stripe: s('armor', base.clone().lerp(C('#d8ccb0'), 0.08).multiplyScalar(0.8)),
      mark: s('armor', '#c8bca0'),
      hazard: s('armor', '#b8862a'),
      canvas: s('cloth', '#7a6a4c'),
      canvas2: s('cloth', '#5a5040'),
      wall: s('wall', '#a89478'),
      wall2: s('wall', '#85735c'),
      slab: s('slab', '#7a6c5a'),
      clad: s('clad', base.clone().lerp(C('#7d705c'), 0.62).multiplyScalar(0.75)),
      clad2: s('clad', '#7a766e'),
      trim: s('armor', base.clone().lerp(C('#b8a888'), 0.15).multiplyScalar(0.75)),
      tank: s('clad', '#a85a24'),
      light: s('glow', base.clone().lerp(C('#ffffff'), 0.4).multiplyScalar(3)),
      warm: s('glow', C('#ffb060').multiplyScalar(3)),
      visor: s('glow', C('#ffb347').multiplyScalar(1.6)),
    };
  }

  function Builder(lift) {
    this.parts = new Map();
    this.lift = lift || 0;
  }

  Builder.prototype.add = function (geo, mat, x, y, z, rx, ry, rz, sx, sy, sz) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    // Bevel faces of extruded parts carry edge wear.
    let wear = this.preWear || null;
    this.preWear = null;
    if (!wear && mat.m.userData.aux && this.bevelAxis != null) {
      const na = g.attributes.normal.array;
      wear = new Float32Array(na.length / 3);
      for (let i = 0; i < wear.length; i++) {
        if (this.bevelAxis === 3) {
          const mx = Math.max(Math.abs(na[i * 3]), Math.abs(na[i * 3 + 1]), Math.abs(na[i * 3 + 2]));
          wear[i] = mx < 0.97 ? 1 : 0;
        } else {
          const a = Math.abs(na[i * 3 + this.bevelAxis]);
          wear[i] = a > 0.15 && a < 0.97 ? 1 : 0;
        }
      }
    }
    this.bevelAxis = null;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x || 0, y || 0, z || 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
      new THREE.Vector3(sx || 1, sy || 1, sz || 1)
    );
    g.applyMatrix4(m);
    if (!this.parts.has(mat.m)) this.parts.set(mat.m, []);
    this.parts.get(mat.m).push({ g, c: mat.c, camo: mat.camo, wear });
    return this;
  };

  /** Chamfered box: an extruded rounded rectangle with beveled edges. */
  Builder.prototype.box = function (mat, w, h, d, x, y, z, rx, ry, rz, bevel) {
    const b = Math.min(bevel != null ? bevel : 0.04, w / 4, h / 4, d / 4);
    if (b < 0.008) return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
    const s = new THREE.Shape();
    const hw = w / 2 - b;
    const hh = h / 2 - b;
    const armor = mat.m.userData.aux;
    if (armor) {
      // Chamfered corners give every edge a bevel that can show wear.
      const c = Math.min(b, hw / 2, hh / 2);
      s.moveTo(-hw + c, -hh);
      s.lineTo(hw - c, -hh);
      s.lineTo(hw, -hh + c);
      s.lineTo(hw, hh - c);
      s.lineTo(hw - c, hh);
      s.lineTo(-hw + c, hh);
      s.lineTo(-hw, hh - c);
      s.lineTo(-hw, -hh + c);
    } else {
      s.moveTo(-hw, -hh);
      s.lineTo(hw, -hh);
      s.lineTo(hw, hh);
      s.lineTo(-hw, hh);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 1, curveSegments: 1 });
    g.translate(0, 0, -(d - 2 * b) / 2);
    this.bevelAxis = armor ? 3 : null;
    return this.add(g, mat, x, y, z, rx, ry, rz);
  };
  Builder.prototype.cyl = function (mat, rt, rb, h, x, y, z, rx, ry, rz, seg) {
    return this.add(new THREE.CylinderGeometry(rt, rb, h, seg || 16), mat, x, y, z, rx, ry, rz);
  };
  Builder.prototype.tube = function (mat, r, len, x, y, z, seg) {
    return this.cyl(mat, r, r, len, x, y, z, Math.PI / 2, 0, 0, seg);
  };
  Builder.prototype.axle = function (mat, r, len, x, y, z, seg) {
    return this.cyl(mat, r, r, len, x, y, z, 0, 0, Math.PI / 2, seg);
  };
  Builder.prototype.sphere = function (mat, r, x, y, z, sx, sy, sz) {
    return this.add(new THREE.SphereGeometry(r, 16, 10), mat, x, y, z, 0, 0, 0, sx, sy, sz);
  };
  Builder.prototype.capsule = function (mat, r, len, x, y, z, rx, ry, rz) {
    return this.add(new THREE.CapsuleGeometry(r, len, 4, 10), mat, x, y, z, rx, ry, rz);
  };
  /** Side profile extruded across x. pts are [z, y]. */
  Builder.prototype.profile = function (mat, pts, width, x, bevel) {
    const b = bevel != null ? bevel : 0.06;
    const s = new THREE.Shape();
    pts.forEach((p, i) => (i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])));
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.01, width - 2 * b), bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2 });
    g.translate(0, 0, -(width - 2 * b) / 2);
    // rotateY(-PI/2) maps shape +x onto world +z.
    g.rotateY(-Math.PI / 2);
    this.bevelAxis = 0;
    return this.add(g, mat, x || 0, 0, 0);
  };
  /** Top-down outline extruded upward. pts are [x, z]. */
  Builder.prototype.plan = function (mat, pts, height, y, taper) {
    const s = new THREE.Shape();
    pts.forEach((p, i) => (i ? s.lineTo(p[0], -p[1]) : s.moveTo(p[0], -p[1])));
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
    // rotateX(-PI/2): shape -y becomes +z, extrusion becomes +y.
    g.rotateX(-Math.PI / 2);
    if (mat.m.userData.aux) {
      const na = g.attributes.normal.array;
      this.preWear = new Float32Array(na.length / 3);
      for (let i = 0; i < this.preWear.length; i++) {
        const a = Math.abs(na[i * 3 + 1]);
        this.preWear[i] = a > 0.15 && a < 0.97 ? 1 : 0;
      }
    }
    if (taper) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 - taper * Math.max(0, p.getY(i) / height);
        p.setX(i, p.getX(i) * k);
        p.setZ(i, p.getZ(i) * k);
      }
      g.computeVertexNormals();
    }
    return this.add(g, mat, 0, y || 0, 0);
  };
  Builder.prototype.lathe = function (mat, pts, x, y, z, seg) {
    return this.add(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg || 20), mat, x, y, z);
  };

  Builder.prototype.build = function (name) {
    const grp = new THREE.Group();
    grp.name = name || '';
    for (const [material, list] of this.parts) {
      let n = 0;
      for (const { g } of list) n += g.attributes.position.count;
      const p = new Float32Array(n * 3);
      const nr = new Float32Array(n * 3);
      const uv = new Float32Array(n * 2);
      const col = new Float32Array(n * 3);
      const aux = material.userData.aux ? new Float32Array(n * 4) : null;
      const sc = 1 / material.userData.uvScale;
      let o = 0;
      let pi = 0;
      for (const { g, c, camo, wear } of list) {
        const rnd = (Math.sin(++pi * 91.7 + this.lift * 13.1) * 43758.5453) % 1;
        const pa = g.attributes.position.array;
        const na = g.attributes.normal.array;
        const cnt = g.attributes.position.count;
        p.set(pa, o * 3);
        nr.set(na, o * 3);
        for (let i = 0; i < cnt; i++) {
          const k = i * 3;
          const ax = Math.abs(na[k]);
          const ay = Math.abs(na[k + 1]);
          const az = Math.abs(na[k + 2]);
          // Box projection in object space keeps texel density uniform.
          let u;
          let v;
          if (ax >= ay && ax >= az) {
            u = pa[k + 2];
            v = pa[k + 1];
          } else if (ay >= az) {
            u = pa[k];
            v = pa[k + 2];
          } else {
            u = pa[k];
            v = pa[k + 1];
          }
          uv[(o + i) * 2] = u * sc;
          uv[(o + i) * 2 + 1] = v * sc;
          col[(o + i) * 3] = c.r;
          col[(o + i) * 3 + 1] = c.g;
          col[(o + i) * 3 + 2] = c.b;
          if (aux) {
            const j = (o + i) * 4;
            aux[j] = wear ? wear[i] : 0.25;
            aux[j + 1] = pa[k + 1] + this.lift;
            aux[j + 2] = Math.abs(rnd);
            aux[j + 3] = camo;
          }
        }
        o += cnt;
        g.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      if (aux) geo.setAttribute('aux', new THREE.BufferAttribute(aux, 4));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = material !== mats.glow;
      mesh.receiveShadow = true;
      grp.add(mesh);
    }
    return grp;
  };

  function muzzle(parent, x, y, z) {
    const m = new THREE.Object3D();
    m.name = 'muzzle';
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  function turretGroup(root, y, z) {
    const t = new THREE.Group();
    t.name = 'turret';
    t.position.set(0, y, z);
    root.add(t);
    return t;
  }

  function gunGroup(t, y, z) {
    const gun = new THREE.Group();
    gun.name = 'gun';
    gun.position.set(0, y, z);
    t.add(gun);
    return gun;
  }

  function cannon(gb, P, x, len, r) {
    gb.tube(P.steel, r, len, x, 0, -len / 2, 14);
    gb.tube(P.hull2, r * 1.45, len * 0.35, x, 0, -len * 0.2, 14);
    gb.tube(P.hull2, r * 1.2, len * 0.32, x, 0, -len * 0.74, 14);
    gb.tube(P.dark, r * 1.6, 0.45, x, 0, -len * 0.5, 14);
    gb.tube(P.accent, r * 1.24, 0.12, x, 0, -len * 0.62, 14);
    gb.box(P.dark, r * 3.2, r * 2.6, 0.5, x, 0, -len + 0.2, 0, 0, 0, 0.03);
    for (let i = 0; i < 2; i++) gb.tube(P.dark, r * 1.26, 0.05, x, 0, -len * (0.72 + i * 0.1), 12);
  }

  function squad(type, owner) {
    const root = new THREE.Group();
    const spots = type === 'saboteur' ? [[0, 0]] : [[-0.7, -0.4], [0.8, 0.6]];
    const soldiers = [];
    for (const [x, z] of spots) {
      const s = D.FPSoldiers.create(owner, type);
      s.holder.position.set(x, 0, z);
      root.add(s.holder);
      soldiers.push(s);
    }
    muzzle(root, -0.5, 1.4, -1.0);
    root.userData = { eye: [0, 1.7, 0], radius: 1.3, height: 1.9, len: 2.5, infantry: true };
    root.soldiers = soldiers;
    return root;
  }

  function building(P, type, w, d) {
    const root = new THREE.Group();
    const b = new Builder();
    const hw = w / 2;
    const hd = d / 2;
    let height = 6;
    // Moving machinery built around its own pivot.
    const mover = (kind, x, y, z, rate, fn, tiltX) => {
      const piv = new THREE.Group();
      piv.name = 'mover';
      piv.position.set(x, y, z);
      piv.userData = { kind, rate, x, y, z, ph: x * 1.3 + z };
      const mb = new Builder(y);
      fn(mb);
      const body = mb.build('moverBody');
      if (tiltX) body.rotation.x = tiltX;
      piv.add(body);
      root.add(piv);
      return piv;
    };
    const fan = (x, y, z, r, rate) => mover('spin', x, y, z, rate, (m) => {
      m.cyl(P.dark, r, r, 0.1, 0, 0, 0, 0, 0, 0, 16);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; m.box(P.wheel, r * 1.0, 0.1, r * 0.4, Math.cos(a) * r * 0.5, 0.12, Math.sin(a) * r * 0.5, 0.3, -a, 0, 0); }
    });
    const smoke = [];
    if (type === 'concrete') {
      b.box(P.slab, w - 0.2, 1.6, d - 0.2, 0, -0.6, 0, 0, 0, 0, 0.05);
      root.add(b.build('body'));
      root.userData = { height: 0.3 };
      return root;
    }
    b.box(P.slab, w - 0.6, 2.8, d - 0.6, 0, -0.6, 0, 0, 0, 0, 0.15);
    const base = 0.8;
    // Expansion joints across the foundation.
    for (let x = -hw + 5; x < hw - 1; x += 5) b.box(P.dark, 0.08, 0.02, d - 1, x, base + 0.005, 0, 0, 0, 0, 0);
    for (let z = -hd + 5; z < hd - 1; z += 5) b.box(P.dark, w - 1, 0.02, 0.08, 0, base + 0.005, z, 0, 0, 0, 0);
    const vent = (x, y, z, s) => {
      b.box(P.clad2, s, s * 0.6, s, x, y + s * 0.3, z, 0, 0, 0, 0.05);
      b.cyl(P.dark, s * 0.35, s * 0.35, 0.1, x, y + s * 0.6 + 0.05, z, 0, 0, 0, 12);
    };
    const pipe = (x, y0, y1, z, r) => b.cyl(P.steel, r, r, y1 - y0, x, (y0 + y1) / 2, z, 0, 0, 0, 8);
    // `blank` leaves one bay of each long wall windowless for the building's number.
    const block = (bw, bh, bd, x, z, blank) => {
      // Sloped plinth and main concrete body.
      b.box(P.wall2, bw + 0.5, 1.0, bd + 0.5, x, base + 0.5, z, 0, 0, 0, 0.2);
      b.box(P.wall, bw, bh, bd, x, base + bh / 2, z, 0, 0, 0, 0.25);
      // Clad band with window slits.
      b.box(P.clad, bw + 0.16, bh * 0.3, bd + 0.16, x, base + bh * 0.62, z, 0, 0, 0, 0.06);
      b.box(P.trim, bw + 0.24, 0.3, bd + 0.24, x, base + bh - 0.7, z, 0, 0, 0, 0.04);
      // Parapet and roof deck.
      b.box(P.slab, bw * 0.9, 0.2, bd * 0.9, x, base + bh + 0.1, z, 0, 0, 0, 0.04);
      for (const s of [-1, 1]) {
        b.box(P.wall2, bw + 0.2, 0.5, 0.35, x, base + bh + 0.25, z + s * (bd / 2 - 0.1), 0, 0, 0, 0.05);
        b.box(P.wall2, 0.35, 0.5, bd + 0.2, x + s * (bw / 2 - 0.1), base + bh + 0.25, z, 0, 0, 0, 0.05);
      }
      const n = Math.max(2, Math.floor(bw / 4));
      for (let i = 0; i < n; i++) {
        const px = x - bw / 2 + ((i + 0.5) * bw) / n;
        for (const s of [-1, 1]) {
          b.box(P.wall2, 0.6, bh, 0.6, px - bw / n / 2 + 0.3, base + bh / 2, z + s * (bd / 2 + 0.1), 0, 0, 0, 0.08);
          if (blank && i === 1) continue;
          b.box(P.dark, bw / n - 1.2, 0.8, 0.12, px + 0.3, base + bh * 0.62, z + s * (bd / 2 + 0.1), 0, 0, 0, 0);
          b.box(P.glass, bw / n - 1.5, 0.5, 0.14, px + 0.3, base + bh * 0.62, z + s * (bd / 2 + 0.12), 0, 0, 0, 0);
          b.box(P.steel, bw / n - 1.1, 0.1, 0.3, px + 0.3, base + bh * 0.62 - 0.45, z + s * (bd / 2 + 0.15), 0, 0, 0, 0);
        }
      }
      // Side louvers and downpipes.
      for (const s of [-1, 1]) {
        for (let i = 0; i < 4; i++) b.box(P.dark, 0.1, 0.12, Math.min(2.5, bd * 0.4), x + s * (bw / 2 + 0.03), base + 1.5 + i * 0.3, z, 0, 0, 0, 0);
        pipe(x + s * (bw / 2 + 0.2), base, base + bh, z + bd / 2 - 0.8, 0.12);
        b.box(P.clad2, 0.4, 1.0, 1.2, x + s * (bw / 2 + 0.2), base + 1.8, z - bd / 4, 0, 0, 0, 0.05);
      }
      vent(x + bw * 0.2, base + bh + 0.2, z - bd * 0.15, Math.min(2.2, bw * 0.2));
      vent(x - bw * 0.22, base + bh + 0.2, z + bd * 0.12, Math.min(1.6, bw * 0.15));
      b.axle(P.steel, 0.15, bw * 0.5, x, base + bh + 0.45, z + bd * 0.3, 8);
      b.box(P.light, 0.6, 0.15, 0.1, x, base + bh * 0.9, z + bd / 2 + 0.2, 0, 0, 0, 0);
    };
    const silo = (r, h, x, z, top) => {
      b.cyl(P.wall2, r + 0.3, r + 0.5, 1.0, x, base + 0.5, z, 0, 0, 0, 28);
      b.cyl(P.clad2, r, r, h, x, base + h / 2, z, 0, 0, 0, 28);
      for (let i = 1; i < 5; i++) b.cyl(P.steel, r + 0.08, r + 0.08, 0.15, x, base + (h * i) / 5, z, 0, 0, 0, 28);
      b.cyl(P.trim, r + 0.1, r + 0.1, 0.5, x, base + h * 0.85, z, 0, 0, 0, 28);
      b.add(new THREE.SphereGeometry(r, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), top, x, base + h, z, 0, 0, 0, 1, 0.5, 1);
      b.cyl(P.dark, r * 0.2, r * 0.25, 0.5, x, base + h + r * 0.5, z, 0, 0, 0, 10);
      // Ladder.
      for (const s of [-1, 1]) b.box(P.dark, 0.06, h, 0.06, x + s * 0.3, base + h / 2, z + r + 0.2, 0, 0, 0, 0);
      for (let y = 0.5; y < h; y += 0.6) b.box(P.dark, 0.6, 0.05, 0.05, x, base + y, z + r + 0.2, 0, 0, 0, 0);
    };
    switch (type) {
      case 'constructionYard':
        block(w * 0.7, 6, d * 0.55, 0, hd * 0.25);
        block(w * 0.3, 10, d * 0.3, -hw * 0.45, -hd * 0.4);
        b.box(P.wall2, 1.6, 1.2, 1.6, hw * 0.5, base + 0.6, -hd * 0.45, 0, 0, 0, 0.1);
        for (const [ox, oz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) b.box(P.hazard, 0.15, 14, 0.15, hw * 0.5 + ox, 7.5, -hd * 0.45 + oz, 0, 0, 0, 0);
        for (let y = 2; y < 14; y += 1.2) b.box(P.hazard, 0.85, 0.1, 0.85, hw * 0.5, y, -hd * 0.45, 0, 0, 0, 0);
        mover('sway', hw * 0.5, 14, -hd * 0.45, 0.22, (m) => {
          m.box(P.hazard, 12, 0.7, 0.8, -4, 0, 0, 0, 0, 0, 0.05);
          m.box(P.clad, 2, 1.5, 1.5, 1.5, -0.5, 0);
          m.box(P.glass, 0.8, 0.6, 1.0, -0.6, -0.8, 0, 0, 0, 0, 0);
          m.cyl(P.dark, 0.06, 0.06, 5, -8, -2.5, 0, 0, 0, 0, 4);
          m.box(P.slab, 1.4, 0.8, 1.0, -8, -5.2, 0, 0, 0, 0, 0.05);
        });
        b.cyl(P.steel, 0.08, 0.15, 5, -hw * 0.45, base + 12.5, -hd * 0.4, 0, 0, 0, 6);
        b.sphere(P.light, 0.2, -hw * 0.45, base + 15, -hd * 0.4);
        height = 14;
        break;
      case 'windtrap':
        block(w * 0.8, 3, d * 0.8, 0, 0, true);
        for (const x of [-hw * 0.4, hw * 0.4]) {
          b.lathe(P.clad, [[1.6, 0], [1.7, 2], [2.2, 4.5], [3.2, 7], [3.0, 7], [2.0, 4.5], [1.5, 2]], x, base + 3, 0, 28);
          b.cyl(P.trim, 3.25, 3.1, 0.4, x, base + 9.8, 0, 0, 0, 0, 28);
          b.cyl(P.steel, 1.8, 1.8, 0.2, x, base + 4.5, 0, 0, 0, 0, 24);
          b.cyl(P.dark, 1.6, 1.6, 0.2, x, base + 5, 0, 0, 0, 0, 20);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            b.box(P.steel, 0.15, 5, 0.3, x + Math.cos(a) * 2.3, base + 6.5, Math.sin(a) * 2.3, 0, -a, -0.2, 0);
          }
          mover('spin', x, base + 8.5, 0, 3.2, (m) => {
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2;
              m.box(P.wheel, 2.2, 0.1, 0.7, Math.cos(a) * 1.2, 0, Math.sin(a) * 1.2, 0.4, -a, 0, 0);
            }
            m.cyl(P.dark, 0.5, 0.5, 0.3, 0, 0, 0, 0, 0, 0, 10);
          });
        }
        height = 11;
        break;
      case 'refinery':
        block(w * 0.5, 6, d * 0.7, -hw * 0.4, 0);
        for (const z of [-hd * 0.35, hd * 0.35]) silo(3, 7, hw * 0.45, z, P.tank);
        b.axle(P.steel, 0.4, 6, hw * 0.05, base + 4, 0, 12);
        b.axle(P.steel, 0.25, 6, hw * 0.05, base + 3, 1, 10);
        b.cyl(P.clad2, 0.7, 0.9, 12, -hw * 0.6, base + 6, -hd * 0.5, 0, 0, 0, 14);
        for (let i = 1; i < 4; i++) b.cyl(P.dark, 0.85, 0.85, 0.2, -hw * 0.6, base + 6 + i * 1.5, -hd * 0.5, 0, 0, 0, 14);
        b.cyl(P.trim, 0.8, 0.8, 0.6, -hw * 0.6, base + 11.5, -hd * 0.5, 0, 0, 0, 14);
        smoke.push([-hw * 0.6, base + 12.2, -hd * 0.5]);
        fan(-hw * 0.4, base + 6.3, hd * 0.1, 2.0, 2);
        height = 12;
        break;
      case 'silo':
        for (const x of [-hw * 0.42, hw * 0.42]) for (const z of [-hd * 0.42, hd * 0.42]) silo(3.4, 7, x, z, P.tank);
        b.axle(P.steel, 0.25, hw, 0, base + 5, 0, 8);
        b.cyl(P.steel, 0.5, 0.6, 8.5, 0, base + 4.25, 0, 0, 0, 0, 10);
        fan(0, base + 8.6, 0, 1.4, 2);
        height = 9;
        break;
      case 'barracks':
        for (const z of [-hd * 0.4, hd * 0.4]) {
          b.add(new THREE.CylinderGeometry(3.2, 3.2, w * 0.8, 24, 1, false, 0, Math.PI), P.clad, 0, base, z, 0, 0, Math.PI / 2);
          for (let i = 0; i < 8; i++) b.add(new THREE.TorusGeometry(3.25, 0.12, 6, 20, Math.PI), P.steel, -w * 0.35 + i * w * 0.1, base, z, 0, Math.PI / 2, 0);
          b.box(P.trim, w * 0.82, 0.3, 1.0, 0, base + 3.25, z);
          b.box(P.wall2, 0.3, 2.6, 2.2, w * 0.4 + 0.05, base + 1.3, z, 0, 0, 0, 0.05);
          b.box(P.dark, 0.35, 2.2, 1.6, w * 0.4 + 0.08, base + 1.1, z);
          for (let i = -1; i <= 1; i++) b.cyl(P.steel, 0.25, 0.3, 0.8, i * 4, base + 3.5, z + 1.2, 0, 0, 0, 8);
        }
        smoke.push([4, base + 4, -hd * 0.4 + 1.2]);
        height = 5;
        break;
      case 'lightFactory':
      case 'heavyFactory': {
        const heavy = type === 'heavyFactory';
        const bh = heavy ? 7 : 5.5;
        block(w * 0.85, bh, d * 0.8, 0, 0);
        b.box(P.dark, w * 0.36, bh * 0.7, 0.4, 0, base + bh * 0.35, d * 0.4 + 0.2, 0, 0, 0, 0.05);
        for (let i = 0; i < 8; i++) b.box(P.steel, w * 0.36, 0.08, 0.5, 0, base + 0.5 + (i * bh * 0.65) / 8, d * 0.4 + 0.25, 0, 0, 0, 0);
        for (const s of [-1, 1]) b.box(P.hazard, 0.4, bh * 0.72, 0.5, s * (w * 0.18 + 0.2), base + bh * 0.36, d * 0.4 + 0.2, 0, 0, 0, 0.03);
        for (let i = -1; i <= 1; i++) {
          b.box(P.clad, w * 0.2, 1.2, d * 0.7, i * w * 0.27, base + bh + 0.8, 0, 0, 0, 0.2, 0.1);
          b.box(P.glass, 0.1, 0.5, d * 0.6, i * w * 0.27 + w * 0.1, base + bh + 0.9, 0, 0, 0, 0);
        }
        if (heavy) {
          b.cyl(P.clad2, 0.8, 1, 10, hw * 0.7, base + 5, -hd * 0.6, 0, 0, 0, 14);
          b.cyl(P.trim, 0.9, 0.9, 0.5, hw * 0.7, base + 9.5, -hd * 0.6, 0, 0, 0, 14);
          b.cyl(P.clad2, 0.6, 0.8, 8, hw * 0.45, base + 4, -hd * 0.6, 0, 0, 0, 12);
          smoke.push([hw * 0.7, base + 10.2, -hd * 0.6]);
        }
        fan(-w * 0.135 + 0.2, base + bh + 0.3, hd * 0.45, 1.3, 2.5);
        b.box(P.warm, 0.5, 0.3, 0.3, 0, base + bh * 0.75, d * 0.4 + 0.3, 0, 0, 0, 0);
        height = bh + 2;
        break;
      }
      case 'repairYard':
        b.box(P.clad2, w * 0.8, 0.2, d * 0.8, 0, base + 0.1, 0);
        for (const x of [-hw * 0.8, hw * 0.8]) for (const z of [-hd * 0.7, hd * 0.7]) b.box(P.wall, 1.0, 7, 1.0, x, base + 3.5, z, 0, 0, 0, 0.1);
        for (const x of [-hw * 0.8, hw * 0.8]) b.box(P.clad, 1.1, 1.1, d * 0.75, x, base + 7, 0, 0, 0, 0, 0.1);
        mover('slide', 0, base + 7.4, 0, hd * 0.5, (m) => {
          m.box(P.hazard, w * 0.8, 0.8, 1, 0, 0, 0, 0, 0, 0, 0.05);
          m.box(P.dark, 1.2, 1.0, 1.4, w * 0.1, -0.8, 0);
          m.cyl(P.dark, 0.06, 0.06, 3, w * 0.1, -2.8, 0, 0, 0, 0, 4);
        });
        b.box(P.clad, 3, 2.5, 3, -hw * 0.5, base + 1.25, -hd * 0.6, 0, 0, 0, 0.1);
        height = 8;
        break;
      case 'radar':
        block(w * 0.6, 5, d * 0.6, 0, 0);
        b.cyl(P.steel, 0.6, 1, 5, 0, base + 7.5, 0);
        mover('spin', 0, base + 10, 0, 1.1, (m) => {
          m.lathe(P.clad2, [[0, 0], [2, 0.4], [3.5, 1.2], [4, 1.8], [3.8, 1.8], [0, 0.2]], 0, 0, 0, 28);
          m.box(P.trim, 7, 0.2, 0.8, 0, 1.85, 0, 0, 0, 0, 0);
          m.cyl(P.dark, 0.12, 0.12, 3, 0, 1.5, 0, 0, 0, 0, 6);
          m.sphere(P.light, 0.3, 0, 3, 0);
        }, 0.55);
        height = 13;
        break;
      case 'wall':
        b.box(P.wall, w - 0.4, 4, d - 0.4, 0, 2, 0, 0, 0, 0, 0.2);
        b.box(P.wall2, w - 0.1, 1.0, d - 0.1, 0, 0.5, 0, 0, 0, 0, 0.15);
        b.box(P.trim, w - 0.3, 0.3, d - 0.3, 0, 3.4, 0, 0, 0, 0, 0.04);
        for (let i = -1; i <= 1; i++) b.box(P.wall2, w * 0.22, 0.8, d - 0.6, i * w * 0.32, 4.4, 0, 0, 0, 0, 0.08);
        height = 4;
        break;
      case 'gunTurret':
      case 'longRangeTower': {
        const lrt = type === 'longRangeTower';
        const th = lrt ? 7 : 2.5;
        b.cyl(P.wall, 3, 4, th, 0, base + th / 2, 0, 0, Math.PI / 8, 0, 8);
        b.cyl(P.trim, 3.1, 3.15, 0.4, 0, base + th - 0.4, 0, 0, Math.PI / 8, 0, 8);
        const t = turretGroup(root, base + th, 0);
        const tb = new Builder(base + th);
        tb.plan(P.armor, [[-0.6, -1.9], [0.6, -1.9], [1.6, -0.8], [1.6, 1.3], [1.1, 1.9], [-1.1, 1.9], [-1.6, 1.3], [-1.6, -0.8]], 1.3, 0, 0.2);
        tb.box(P.stripe, 3.0, 0.2, 1.6, 0, 0.7, 0.3);
        tb.box(P.plate, 1.2, 0.1, 1.2, -0.4, 1.38, 0.6);
        tb.box(P.light, 0.3, 0.1, 0.05, 0.8, 1.0, -1.3, 0, 0, 0, 0);
        t.add(tb.build('turretBody'));
        const gun = gunGroup(t, 0.75, -1.6);
        const gb = new Builder(base + th + 0.75);
        const len = lrt ? 6 : 3.6;
        const G = Object.assign({}, P, { hull: P.armor, hull2: P.armor2, accent: P.stripe });
        for (const x of lrt ? [0] : [-0.45, 0.45]) cannon(gb, G, x, len, lrt ? 0.28 : 0.13);
        gun.add(gb.build('barrel'));
        muzzle(gun, 0, 0, -len - 0.1);
        height = th + 2.5;
        break;
      }
      default:
        block(w * 0.8, 5, d * 0.8, 0, 0);
    }
    root.add(b.build('body'));
    root.userData = { height, smoke };
    return root;
  }

  function ornithopter(P) {
    const root = new THREE.Group();
    const b = new Builder();
    // Fuselage: a tapered dragonfly body.
    b.sphere(P.hull, 1.3, 0, 0, -0.5, 1, 0.85, 2.4);
    b.sphere(P.glass, 1.0, 0, 0.35, -2.3, 0.95, 0.75, 1.5);
    b.cyl(P.hull2, 0.25, 0.8, 6, 0, 0.1, 4.6, Math.PI / 2, 0, 0, 14);
    b.box(P.accent, 0.3, 0.12, 4.5, 0, 1.05, 0.2, 0, 0, 0, 0.04);
    b.profile(P.hull2, [[6.5, 0.2], [7.8, 1.6], [8.2, 1.6], [7.6, 0.1]], 0.15, 0, 0.03);
    b.box(P.hull2, 3.2, 0.1, 0.9, 0, 0.2, 7.2, 0, 0, 0, 0.03);
    b.box(P.light, 0.15, 0.15, 0.15, 0, 1.65, 8.0, 0, 0, 0, 0);
    for (const s of [-1, 1]) {
      b.tube(P.steel, 0.35, 2.4, s * 1.25, 0.3, 0.6, 14);
      b.tube(P.dark, 0.28, 0.3, s * 1.25, 0.3, 1.9, 12);
      b.cyl(P.dark, 0.06, 0.06, 1.4, s * 0.8, -1.1, -1.2, 0, 0, s * 0.4, 6);
      b.cyl(P.dark, 0.06, 0.06, 1.4, s * 0.8, -1.1, 1.0, 0, 0, s * 0.4, 6);
      b.tube(P.steel, 0.07, 3.6, s * 1.1, -1.75, -0.1, 8);
      b.box(P.accent, 0.1, 0.3, 2.6, s * 1.28, -0.2, -0.6, 0, 0, 0, 0.03);
    }
    root.add(b.build('hull'));

    const wingMat = mats.wing || (mats.wing = new THREE.MeshStandardMaterial({
      color: 0xc8b89a, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
    }));
    const wings = [];
    for (const s of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const pivot = new THREE.Group();
        pivot.name = 'wing';
        pivot.position.set(s * 1.3, 0.75, -0.6 + i * 1.8);
        pivot.userData.side = s;
        pivot.userData.phase = i * Math.PI + (s > 0 ? 0.4 : 0);
        const len = i ? 6.5 : 7.5;
        const shape = new THREE.Shape();
        shape.moveTo(0, -0.35);
        shape.quadraticCurveTo(len * 0.5, -0.9, len, -0.15);
        shape.quadraticCurveTo(len * 0.6, 0.7, 0, 0.4);
        shape.closePath();
        const g = new THREE.ShapeGeometry(shape, 8);
        g.rotateX(Math.PI / 2);
        if (s < 0) g.scale(-1, 1, 1);
        const blade = new THREE.Mesh(g, wingMat);
        pivot.add(blade);
        mats.spar = mats.spar || new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.5, metalness: 0.6 });
        const spar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.08), mats.spar);
        spar.position.set((s * len) / 2, 0, -0.3);
        spar.castShadow = true;
        pivot.add(spar);
        root.add(pivot);
        wings.push(pivot);
      }
    }
    root.userData = { eye: [0, 0.6, -2.4], radius: 4, height: 3, len: 10 };
    return root;
  }

  function template(key, make) {
    if (!templates.has(key)) templates.set(key, make());
    return templates.get(key).clone(true);
  }

  D.FPModels = {
    init(three) {
      THREE = three;
      initMaterials();
      D.FPSoldiers.init(three);
      D.FPWW1.init(three);
      D.FPNumbers.init(three);
    },

    unit(type, owner, piloted) {
      if (D.FPWW1.has(type)) return template('u:' + type + ':' + owner + (piloted ? ':p' : ''), () => D.FPWW1.build(type, owner, piloted));
      return squad(type, owner);
    },

    ornithopter(owner) {
      return template('orni:' + owner, () => ornithopter(palette(owner)));
    },

    building(type, owner, tileW, tileH) {
      const T = D.FPFrame.TILE;
      return template('b:' + type + ':' + owner + ':' + tileW + 'x' + tileH, () =>
        building(palette(owner), type, tileW * T, tileH * T)
      );
    },

    /** Where a building wears its number: low on every wall. */
    numbers(type, owner, tileW, tileH) {
      const w = tileW * D.FPFrame.TILE, d = tileH * D.FPFrame.TILE;
      return D.FPNumbers.spots('b:' + type + tileW + 'x' + tileH, () => {
        const root = D.FPModels.building(type, owner, tileW, tileH);
        root.updateMatrixWorld(true);
        const parts = [];
        const solid = new Set([mats.wall, mats.clad, mats.slab, mats.concrete, mats.paint]);
        root.traverse((o) => {
          if (!o.isMesh || o.parent.name === 'barrel') return;
          let still = true;
          for (let p = o; p; p = p.parent) if (p.name === 'mover' || p.name === 'turret') still = false;
          // Metal fittings may show through a stroke; glass, machinery and bright trim may not.
          const grade = !still || o.material === mats.glass || o.material === mats.glow || o.material === mats.armor ? 0 : o.material === mats.clad ? 1 : solid.has(o.material) ? 0.9 : 0.2;
          parts.push({ geo: o.geometry, m: o.matrixWorld.clone(), grade: () => grade });
        });
        // 0.3 is where the ground meets the model (view.js buildingView), 0.8 the top of its slab.
        // The windtrap's low walls end under the funnels on its roof.
        return D.FPNumbers.building(w, d, 0.3, 0.8, parts, type === 'windtrap' ? 3.8 : 0);
      });
    },

    /** Advance a building's machinery. */
    animate(parts, t) {
      for (const m of parts.movers) {
        const u = m.userData;
        if (u.kind === 'spin') m.rotation.y = t * u.rate + u.ph;
        else if (u.kind === 'sway') m.rotation.y = 0.3 + Math.sin(t * u.rate) * 0.6;
        else m.position.z = Math.sin(t * 0.4 + u.ph) * u.rate;
      }
    },

    /** Named moving parts of a cloned model. */
    parts(obj) {
      if (obj.userData.nation) {
        const mounts = D.FPWW1.mounts(obj);
        const m = mounts[0];
        const contact = obj.getObjectByName('contact');
        return { mounts, contact, fixed: !!(m && m.arc), turret: m ? m.t : null, gun: m ? m.gun : null, muzzle: m ? m.muzzle : null, wheels: [], soldiers: [] };
      }
      return {
        turret: obj.getObjectByName('turret') || null,
        gun: obj.getObjectByName('gun') || null,
        muzzle: obj.getObjectByName('muzzle') || null,
        wheels: [],
        movers: obj.children.filter((c) => c.name === 'mover'),
        soldiers: obj.soldiers || [],
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
