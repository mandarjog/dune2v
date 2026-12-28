/* global Dune2 */
/**
 * Procedural vehicle, infantry and building models.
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

  function wheel(P, r, w) {
    const b = new Builder();
    const tire = new THREE.LatheGeometry(
      [
        [r * 0.55, -w / 2],
        [r * 0.88, -w / 2],
        [r, -w * 0.32],
        [r, w * 0.32],
        [r * 0.88, w / 2],
        [r * 0.55, w / 2],
      ].map((q) => new THREE.Vector2(q[0], q[1])),
      24
    );
    b.add(tire, P.rubber, 0, 0, 0, 0, 0, Math.PI / 2);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.box(P.rubber, w * 0.8, 0.06, r * 0.16, 0, Math.cos(a) * r, Math.sin(a) * r, a, 0, 0, 0);
    }
    b.axle(P.steel, r * 0.58, w * 0.8, 0, 0, 0, 16);
    b.axle(P.dark, r * 0.22, w * 0.95, 0, 0, 0, 10);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      b.box(P.dark, w * 0.84, r * 0.12, r * 0.12, 0, Math.cos(a) * r * 0.38, Math.sin(a) * r * 0.38, a, 0, 0, 0);
    }
    const g = b.build('wheel');
    g.userData.r = r;
    return g;
  }

  function addWheel(root, P, r, w, x, z) {
    const wh = wheel(P, r, w);
    wh.position.set(x, r, z);
    root.add(wh);
  }

  function tracks(b, P, len, width, gap, h) {
    for (const s of [-1, 1]) {
      const x = s * gap;
      b.profile(P.rubber, [[-len / 2, h * 0.5], [-len / 2 + 0.6, 0.08], [len / 2 - 0.6, 0.08], [len / 2, h * 0.5], [len / 2 - 0.3, h], [-len / 2 + 0.3, h]], width, x, 0.04);
      // Tread links along the top and bottom runs.
      for (let z = -len / 2 + 0.5; z < len / 2 - 0.4; z += 0.28) {
        b.box(P.dark, width + 0.04, 0.05, 0.12, x, h + 0.04, z, 0, 0, 0, 0);
      }
      const n = Math.round(len / 0.9);
      for (let i = 0; i < n; i++) {
        const z = -len / 2 + 0.8 + (i * (len - 1.6)) / (n - 1);
        b.axle(P.wheel, h * 0.3, width + 0.1, x, h * 0.36, z, 14);
        b.axle(P.dark, h * 0.1, width + 0.16, x, h * 0.36, z, 8);
      }
      b.axle(P.steel, h * 0.28, width + 0.1, x, h * 0.62, -len / 2 + 0.35, 12);
      b.axle(P.steel, h * 0.28, width + 0.1, x, h * 0.62, len / 2 - 0.35, 12);
    }
  }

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

  function tank(P, siege) {
    const root = new THREE.Group();
    const L = siege ? 8.6 : 7.4;
    const W = siege ? 4.3 : 3.7;
    const b = new Builder();
    tracks(b, P, L, 0.8, W / 2 - 0.42, 1.0);
    b.profile(P.hull, [[-L / 2, 0.95], [-L / 2 + 0.5, 0.45], [L / 2 - 0.3, 0.45], [L / 2, 1.05], [L / 2 - 0.15, 1.55], [-L / 2 + 1.8, 1.6]], W - 1.3, 0, 0.08);
    b.profile(P.hull, [[-L / 2 + 0.2, 1.15], [L / 2, 1.15], [L / 2 - 0.1, 1.5], [-L / 2 + 1.4, 1.5]], W, 0, 0.06);

    // Bolt-on armor tiles across the glacis.
    const slope = Math.atan2(0.65, 1.8);
    for (let i = -2; i <= 2; i++) {
      b.box(i % 2 ? P.plate : P.hull2, 0.42, 0.1, 0.9, i * 0.47, 1.38, -L / 2 + 0.95, -slope, 0, 0, 0.03);
    }
    // Spare track links on the lower nose.
    for (let i = 0; i < 4; i++) b.box(P.dark, 1.1, 0.07, 0.14, 0, 0.62 + i * 0.1, -L / 2 + 0.32 - i * 0.1, 0.78, 0, 0, 0);

    for (const s of [-1, 1]) {
      // Segmented side skirts, some replaced with mismatched plates.
      const segs = 6;
      const segL = (L - 1.4) / segs - 0.05;
      for (let i = 0; i < segs; i++) {
        const z = -L / 2 + 0.9 + (i * (L - 1.8)) / (segs - 1);
        const mat = (i + (s > 0 ? 2 : 0)) % 5 === 1 ? P.plate : i % 2 ? P.hull2 : P.hull;
        b.box(mat, 0.12, 0.55, segL, s * (W / 2 + 0.04), 1.0, z, 0, 0, s * -0.08, 0.03);
        b.box(P.steel, 0.04, 0.06, 0.06, s * (W / 2 + 0.12), 1.18, z - segL * 0.35, 0, 0, 0, 0);
        b.box(P.steel, 0.04, 0.06, 0.06, s * (W / 2 + 0.12), 1.18, z + segL * 0.35, 0, 0, 0, 0);
      }
      b.box(P.accent, 0.14, 0.12, L - 1.6, s * (W / 2 + 0.06), 1.32, 0, 0, 0, 0, 0.02);
      b.box(P.hull2, 0.7, 0.35, 1.3, s * 1.15, 1.68, L / 2 - 1.2, 0, 0, 0, 0.05);
      // Stowage on the fenders.
      b.box(P.plate, 0.5, 0.3, 0.8, s * (W / 2 - 0.35), 1.68, -L / 2 + 2.1, 0, 0, 0, 0.04);
      b.box(P.dark, 0.52, 0.04, 0.08, s * (W / 2 - 0.35), 1.84, -L / 2 + 1.9, 0, 0, 0, 0);
      b.box(P.dark, 0.52, 0.04, 0.08, s * (W / 2 - 0.35), 1.84, -L / 2 + 2.3, 0, 0, 0, 0);
      b.tube(P.canvas, 0.17, 1.1, s * (W / 2 - 0.3), 1.7, 0.9, 10);
      b.tube(P.dark, 0.12, 0.5, s * 0.8, 1.2, L / 2 + 0.1, 10);
      b.box(P.dark, 0.4, 0.22, 0.2, s * 1.3, 1.38, -L / 2 + 0.75);
      b.box(P.warm, 0.26, 0.1, 0.05, s * 1.3, 1.38, -L / 2 + 0.64, 0, 0, 0, 0);
      b.box(P.steel, 0.15, 0.15, 0.3, s * 0.7, 0.8, -L / 2 + 0.05);
      // Tow cable along the hull side.
      b.tube(P.steel, 0.035, L * 0.45, s * (W / 2 - 0.08), 1.56, -0.6, 6);
      // Fuel drums at the rear.
      b.axle(P.plate, 0.28, 0.8, s * 0.75, 1.25, L / 2 + 0.32, 14);
      b.axle(P.dark, 0.3, 0.05, s * 0.75 - 0.2, 1.25, L / 2 + 0.32, 14);
      b.axle(P.dark, 0.3, 0.05, s * 0.75 + 0.2, 1.25, L / 2 + 0.32, 14);
    }
    // Hazard chevrons on the rear plate.
    for (let i = -3; i <= 3; i++) b.box(i % 2 ? P.dark : P.hazard, 0.16, 0.14, 0.04, i * 0.17, 0.85, L / 2 - 0.05, 0, 0, 0, 0);
    for (let i = 0; i < 6; i++) b.box(P.dark, 1.4, 0.04, 0.08, 0, 1.62, L / 2 - 1.9 + i * 0.18, 0, 0, 0, 0);
    b.box(P.hull2, 0.8, 0.12, 0.7, -0.6, 1.62, -L / 2 + 2.2);
    b.box(P.glass, 0.5, 0.08, 0.06, -0.6, 1.7, -L / 2 + 1.86, 0, 0, 0, 0);
    b.box(P.plate, 0.7, 0.08, 0.6, 0.65, 1.66, -L / 2 + 2.25, 0, 0, 0, 0.03);
    root.add(b.build('hull'));

    const t = turretGroup(root, 1.6, 0.35);
    const tb = new Builder(1.6);
    const tw = siege ? 1.55 : 1.3;
    tb.cyl(P.dark, tw * 0.8, tw * 0.85, 0.15, 0, 0.05, 0, 0, 0, 0, 24);
    tb.plan(P.hull, [[-0.45, -1.6], [0.45, -1.6], [tw, -0.7], [tw, 1.1], [tw * 0.75, 1.6], [-tw * 0.75, 1.6], [-tw, 1.1], [-tw, -0.7]], 0.75, 0.1, 0.18);
    const cheek = Math.atan2(tw - 0.45, 0.9);
    for (const s of [-1, 1]) {
      // Cheek armor wedges.
      tb.box(P.hull2, 0.16, 0.55, 1.0, s * ((0.45 + tw) / 2 + 0.02), 0.45, -1.12, 0, s * cheek, 0, 0.04);
      tb.box(P.plate, 0.18, 0.5, 0.7, s * (tw + 0.02), 0.45, -0.2, 0, 0, s * 0.15, 0.04);
      tb.box(P.hull2, 0.18, 0.5, 0.75, s * (tw + 0.02), 0.45, 0.58, 0, 0, s * 0.15, 0.04);
      tb.box(P.accent, 0.2, 0.14, 1.5, s * (tw + 0.04), 0.62, 0.2, 0, 0, s * 0.15, 0.02);
      // Stenciled unit marking.
      for (let i = 0; i < 3; i++) tb.box(P.mark, 0.2, 0.16, 0.06, s * (tw + 0.04), 0.38, 0.35 + i * 0.13, 0, 0, s * 0.15, 0);
      for (let i = 0; i < 3; i++) tb.cyl(P.dark, 0.06, 0.06, 0.3, s * (tw * 0.85), 0.75, -0.6 + i * 0.16, -0.8, 0, s * -0.4, 8);
      tb.box(P.canvas2, 0.3, 0.3, 0.6, s * (tw * 0.55), 0.95, 1.85, 0, 0, 0, 0.08);
    }
    tb.box(P.hull2, tw * 1.6, 0.55, 0.7, 0, 0.5, 1.85, 0, 0, 0, 0.05);
    tb.axle(P.canvas, 0.2, tw * 1.5, 0, 0.95, 2.15, 10);
    for (let i = 0; i < 4; i++) tb.box(P.steel, tw * 1.7, 0.04, 0.04, 0, 0.3 + i * 0.15, 2.25, 0, 0, 0, 0);
    tb.box(P.plate, 0.7, 0.06, 0.6, -0.45, 0.92, 0.6, 0, 0, 0, 0.02);
    tb.box(P.accent, tw * 1.2, 0.04, 0.18, 0, 0.92, -0.75, 0, 0, 0, 0);
    tb.cyl(P.hull2, 0.36, 0.4, 0.25, 0.6, 1.0, 0.55, 0, 0, 0, 16);
    tb.cyl(P.dark, 0.3, 0.3, 0.06, 0.6, 1.15, 0.55, 0, 0, 0, 16);
    tb.box(P.dark, 0.35, 0.3, 0.4, -0.6, 1.0, -0.2);
    tb.box(P.light, 0.22, 0.08, 0.03, -0.6, 1.02, -0.41, 0, 0, 0, 0);
    tb.cyl(P.dark, 0.015, 0.025, 2.0, -0.85, 1.9, 1.2, 0, 0, 0, 5);
    tb.tube(P.dark, 0.04, 0.9, 0.6, 1.35, 0.1, 8);
    tb.box(P.dark, 0.12, 0.15, 0.3, 0.6, 1.3, 0.55);
    tb.box(P.hazard, 0.2, 0.2, 0.25, 0.85, 1.3, 0.55, 0, 0, 0, 0.02);
    t.add(tb.build('turretBody'));

    const gun = gunGroup(t, 0.48, -1.35);
    const gb = new Builder(2.08);
    const len = siege ? 5.4 : 4.3;
    const xs = siege ? [-0.42, 0.42] : [0];
    for (const x of xs) cannon(gb, P, x, len, siege ? 0.16 : 0.11);
    gb.box(P.hull2, siege ? 1.6 : 0.95, 0.6, 0.6, 0, 0, -0.15, 0, 0, 0, 0.08);
    gb.box(P.plate, siege ? 1.3 : 0.7, 0.12, 0.5, 0, 0.33, -0.15, 0, 0, 0, 0.03);
    gun.add(gb.build('barrel'));
    muzzle(gun, xs[0], 0, -len - 0.15);
    root.userData = { eye: [0, 3.75, 0.0], radius: W / 2 + 0.6, height: 2.9, len: L };
    return root;
  }

  function rider(b, P, y, z) {
    b.capsule(P.cloth, 0.2, 0.35, 0, y + 0.35, z, -0.25);
    b.box(P.armorI, 0.46, 0.36, 0.3, 0, y + 0.42, z - 0.02, -0.25, 0, 0, 0.05);
    b.sphere(P.armorI, 0.17, 0, y + 0.85, z - 0.12, 1, 1.05, 1.1);
    b.box(P.visor, 0.22, 0.07, 0.05, 0, y + 0.86, z - 0.29, 0, 0, 0, 0);
    for (const s of [-1, 1]) {
      b.capsule(P.cloth, 0.07, 0.45, s * 0.25, y + 0.4, z - 0.3, Math.PI / 2 - 0.3);
      b.capsule(P.cloth, 0.09, 0.45, s * 0.2, y + 0.05, z - 0.3, Math.PI / 2);
    }
  }

  function trike(P) {
    const root = new THREE.Group();
    const b = new Builder();
    b.profile(P.hull, [[-2.0, 0.75], [-1.5, 0.5], [1.5, 0.5], [1.9, 0.95], [1.3, 1.2], [-0.5, 1.1]], 1.0, 0, 0.1);
    b.profile(P.accent, [[-1.9, 0.85], [-0.6, 1.15], [-0.6, 1.2], [-1.8, 0.95]], 0.7, 0, 0.03);
    b.box(P.dark, 0.6, 0.18, 0.8, 0, 1.25, 0.35, 0, 0, 0, 0.06);
    b.box(P.dark, 0.6, 0.6, 0.12, 0, 1.55, 0.8, 0.25, 0, 0, 0.04);
    b.box(P.glass, 0.8, 0.35, 0.04, 0, 1.35, -0.55, -0.6, 0, 0, 0);
    b.axle(P.steel, 0.07, 2.3, 0, 0.55, 1.3, 10);
    b.box(P.hull2, 1.0, 0.5, 0.8, 0, 1.0, 1.5, 0, 0, 0, 0.08);
    for (const s of [-1, 1]) {
      b.cyl(P.steel, 0.05, 0.05, 0.9, s * 0.2, 0.85, -1.85, 0.35, 0, 0, 8);
      b.profile(P.hull, [[0.6, 1.15], [1.0, 1.3], [1.7, 1.3], [2.0, 1.1], [1.7, 1.2], [1.0, 1.2]], 0.55, s * 1.05, 0.03);
      b.cyl(P.dark, 0.04, 0.04, 1.3, s * 0.55, 1.8, 0.95, 0, 0, 0, 8);
      b.tube(P.steel, 0.06, 0.8, s * 0.35, 0.9, 2.0, 8);
      b.box(P.warm, 0.15, 0.08, 0.04, s * 0.3, 0.95, -1.75, 0, 0, 0, 0);
    }
    b.axle(P.dark, 0.04, 1.15, 0, 2.45, 0.95, 8);
    rider(b, P, 1.3, 0.4);
    root.add(b.build('hull'));
    addWheel(root, P, 0.5, 0.35, 0, -2.0);
    addWheel(root, P, 0.55, 0.45, -1.05, 1.3);
    addWheel(root, P, 0.55, 0.45, 1.05, 1.3);
    const t = turretGroup(root, 1.25, -0.95);
    const gun = gunGroup(t, 0, 0);
    const gb = new Builder();
    gb.box(P.dark, 0.3, 0.24, 0.65, 0, 0.1, 0, 0, 0, 0, 0.04);
    for (const x of [-0.08, 0.08]) {
      gb.tube(P.steel, 0.035, 1.1, x, 0.12, -0.8, 8);
      gb.tube(P.dark, 0.05, 0.3, x, 0.12, -0.5, 8);
    }
    gun.add(gb.build('barrel'));
    muzzle(gun, 0, 0.12, -1.4);
    root.userData = { eye: [0, 2.6, 0.15], radius: 1.6, height: 2.4, len: 4.2 };
    return root;
  }

  function quad(P) {
    const root = new THREE.Group();
    const b = new Builder();
    b.profile(P.hull, [[-2.6, 0.95], [-2.3, 0.6], [2.3, 0.6], [2.6, 1.05], [2.4, 1.5], [-1.5, 1.5]], 2.2, 0, 0.12);
    b.profile(P.hull2, [[-1.4, 1.5], [-0.9, 1.95], [0.2, 1.95], [0.4, 1.5]], 1.5, 0, 0.06);
    b.box(P.glass, 1.3, 0.35, 0.04, 0, 1.72, -1.2, -0.85, 0, 0, 0);
    for (const s of [-1, 1]) {
      b.box(P.accent, 0.1, 0.18, 3.4, s * 1.12, 1.2, 0.2, 0, 0, 0, 0.03);
      b.box(P.hull2, 0.15, 0.4, 1.6, s * 1.15, 0.95, 0, 0, 0, 0, 0.04);
      for (const z of [-1.6, 1.6]) {
        b.profile(P.hull, [[z - 0.85, 1.25], [z - 0.5, 1.45], [z + 0.5, 1.45], [z + 0.85, 1.25], [z + 0.5, 1.35], [z - 0.5, 1.35]], 0.7, s * 1.35, 0.03);
        b.axle(P.steel, 0.06, 0.5, s * 1.1, 0.7, z, 8);
      }
      b.box(P.warm, 0.3, 0.1, 0.05, s * 0.7, 1.15, -2.45, 0, 0, 0, 0);
      b.tube(P.steel, 0.07, 0.6, s * 0.6, 1.3, 2.7, 8);
    }
    b.box(P.dark, 1.8, 0.25, 0.2, 0, 0.8, -2.65, 0, 0, 0, 0.05);
    b.box(P.dark, 1.6, 0.15, 0.7, 0, 1.58, 2.0);
    root.add(b.build('hull'));
    for (const s of [-1, 1]) for (const z of [-1.6, 1.6]) addWheel(root, P, 0.62, 0.55, s * 1.35, z);
    const t = turretGroup(root, 1.5, 0.9);
    const tb = new Builder(1.5);
    tb.lathe(P.hull, [[0.85, 0], [0.85, 0.15], [0.7, 0.5], [0.5, 0.6], [0, 0.6]], 0, 0, 0, 20);
    tb.box(P.accent, 1.0, 0.1, 0.6, 0, 0.62, 0.15, 0, 0, 0, 0.03);
    tb.box(P.light, 0.15, 0.06, 0.03, 0.45, 0.45, -0.62, 0, 0, 0, 0);
    t.add(tb.build('turretBody'));
    const gun = gunGroup(t, 0.38, -0.6);
    const gb = new Builder();
    for (const x of [-0.25, 0.25]) {
      gb.tube(P.steel, 0.055, 2.0, x, 0, -1.0, 10);
      gb.tube(P.dark, 0.08, 0.6, x, 0, -0.5, 10);
      gb.tube(P.dark, 0.07, 0.15, x, 0, -1.95, 10);
    }
    gb.box(P.dark, 0.8, 0.3, 0.45, 0, 0, -0.1, 0, 0, 0, 0.05);
    gun.add(gb.build('barrel'));
    muzzle(gun, 0, 0, -2.1);
    root.userData = { eye: [0, 3.2, 0.4], radius: 2.0, height: 2.3, len: 5.2 };
    return root;
  }

  function harvester(P) {
    const root = new THREE.Group();
    const b = new Builder();
    tracks(b, P, 8.5, 1.1, 2.0, 1.3);
    b.box(P.hull, 4.6, 1.5, 7.0, 0, 2.1, 0.4, 0, 0, 0, 0.15);
    b.tube(P.hull2, 1.45, 4.4, 0, 3.4, 1.3, 24);
    for (let i = 0; i < 4; i++) b.tube(P.accent, 1.5, 0.18, 0, 3.4, -0.4 + i * 1.15, 24);
    b.sphere(P.hull2, 1.45, 0, 3.4, 3.5, 1, 1, 0.4);
    b.box(P.spice, 0.9, 0.3, 2.6, 0, 4.85, 1.3, 0, 0, 0, 0.08);
    b.profile(P.hull, [[-3.3, 2.8], [-3.3, 3.6], [-2.9, 4.1], [-1.6, 4.1], [-1.6, 2.8]], 2.2, 0, 0.08);
    b.box(P.glass, 1.8, 0.45, 0.06, 0, 3.75, -3.15, -0.7, 0, 0, 0);
    b.axle(P.steel, 0.8, 4.8, 0, 0.9, -4.3, 16);
    for (let i = 0; i < 10; i++) b.axle(P.dark, 0.86, 0.08, -2.2 + i * 0.49, 0.9, -4.3, 12);
    b.box(P.dark, 5.0, 0.4, 1.3, 0, 1.85, -3.8, 0, 0, 0, 0.06);
    for (const s of [-1, 1]) {
      b.cyl(P.dark, 0.18, 0.22, 2.2, s * 1.9, 3.9, 3.3, 0, 0, 0, 10);
      b.box(P.accent, 0.1, 0.3, 6, s * 2.33, 2.2, 0.4, 0, 0, 0, 0.03);
      b.box(P.warm, 0.3, 0.15, 0.05, s * 1.6, 2.5, -3.12, 0, 0, 0, 0);
      b.tube(P.steel, 0.12, 5, s * 2.0, 3.0, 0.8, 8);
    }
    root.add(b.build('hull'));
    root.userData = { eye: [0, 4.6, -2.4], radius: 3.2, height: 4.8, len: 9 };
    return root;
  }

  function mcv(P) {
    const root = new THREE.Group();
    const b = new Builder();
    tracks(b, P, 8, 1.0, 1.9, 1.2);
    b.box(P.hull, 4.4, 0.8, 7.6, 0, 1.7, 0, 0, 0, 0, 0.1);
    b.profile(P.hull, [[-3.8, 2.1], [-3.8, 3.0], [-3.3, 3.6], [-1.9, 3.6], [-1.9, 2.1]], 3.4, 0, 0.1);
    b.box(P.glass, 3.0, 0.45, 0.06, 0, 3.25, -3.58, -0.7, 0, 0, 0);
    b.box(P.hull2, 3.8, 1.8, 4.2, 0, 3.0, 1.0, 0, 0, 0, 0.12);
    for (let i = 0; i < 5; i++) b.box(P.accent, 3.9, 1.6, 0.15, 0, 3.0, -0.8 + i * 0.9, 0, 0, 0, 0.03);
    b.box(P.steel, 0.4, 0.4, 5, 1.2, 4.4, 0.5, 0.15);
    b.box(P.dark, 4.0, 0.2, 4.4, 0, 4.0, 1.0);
    root.add(b.build('hull'));
    root.userData = { eye: [0, 4.6, -2.6], radius: 3.0, height: 4.5, len: 8.4 };
    return root;
  }

  function squad(type, owner) {
    const root = new THREE.Group();
    const spots = type === 'saboteur' ? [[0, 0]] : [[-0.7, -0.4], [0.8, 0.6]];
    const soldiers = [];
    for (const [x, z] of spots) {
      const s = D.FPSoldiers.create(owner);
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
    const block = (bw, bh, bd, x, z) => {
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
        b.box(P.hazard, 12, 0.5, 0.6, hw * 0.5 - 4, 14, -hd * 0.45, 0, 0, 0, 0.05);
        b.box(P.clad, 2, 1.5, 1.5, hw * 0.5 + 1.5, 13.5, -hd * 0.45);
        b.box(P.glass, 0.8, 0.6, 1.0, hw * 0.5 - 0.6, 13.2, -hd * 0.45, 0, 0, 0, 0);
        b.cyl(P.dark, 0.03, 0.03, 5, hw * 0.5 - 8, 11.5, -hd * 0.45, 0, 0, 0, 4);
        b.box(P.slab, 1.4, 0.8, 1.0, hw * 0.5 - 8, 8.8, -hd * 0.45, 0, 0, 0, 0.05);
        b.cyl(P.steel, 0.08, 0.15, 5, -hw * 0.45, base + 12.5, -hd * 0.4, 0, 0, 0, 6);
        b.sphere(P.light, 0.2, -hw * 0.45, base + 15, -hd * 0.4);
        height = 14;
        break;
      case 'windtrap':
        block(w * 0.8, 3, d * 0.8, 0, 0);
        for (const x of [-hw * 0.4, hw * 0.4]) {
          b.lathe(P.clad, [[1.6, 0], [1.7, 2], [2.2, 4.5], [3.2, 7], [3.0, 7], [2.0, 4.5], [1.5, 2]], x, base + 3, 0, 28);
          b.cyl(P.trim, 3.25, 3.1, 0.4, x, base + 9.8, 0, 0, 0, 0, 28);
          b.cyl(P.steel, 1.8, 1.8, 0.2, x, base + 4.5, 0, 0, 0, 0, 24);
          b.cyl(P.dark, 1.6, 1.6, 0.2, x, base + 5, 0, 0, 0, 0, 20);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            b.box(P.steel, 0.15, 5, 0.3, x + Math.cos(a) * 2.3, base + 6.5, Math.sin(a) * 2.3, 0, -a, -0.2, 0);
          }
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            b.box(P.clad2, 2.2, 0.06, 0.6, x + Math.cos(a) * 1.2, base + 8.5, Math.sin(a) * 1.2, 0.4, -a, 0, 0);
          }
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
        height = 12;
        break;
      case 'silo':
        for (const x of [-hw * 0.42, hw * 0.42]) for (const z of [-hd * 0.42, hd * 0.42]) silo(3.4, 7, x, z, P.tank);
        b.axle(P.steel, 0.25, hw, 0, base + 5, 0, 8);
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
        }
        height = bh + 2;
        break;
      }
      case 'repairYard':
        b.box(P.clad2, w * 0.8, 0.2, d * 0.8, 0, base + 0.1, 0);
        for (const x of [-hw * 0.8, hw * 0.8]) for (const z of [-hd * 0.7, hd * 0.7]) b.box(P.wall, 1.0, 7, 1.0, x, base + 3.5, z, 0, 0, 0, 0.1);
        for (const x of [-hw * 0.8, hw * 0.8]) b.box(P.clad, 1.1, 1.1, d * 0.75, x, base + 7, 0, 0, 0, 0, 0.1);
        b.box(P.hazard, w * 0.8, 0.8, 1, 0, base + 7.4, 0, 0, 0, 0, 0.05);
        b.box(P.dark, 1.2, 1.0, 1.4, w * 0.1, base + 6.6, 0);
        b.cyl(P.dark, 0.04, 0.04, 3, w * 0.1, base + 4.6, 0, 0, 0, 0, 4);
        b.box(P.clad, 3, 2.5, 3, -hw * 0.5, base + 1.25, -hd * 0.6, 0, 0, 0, 0.1);
        height = 8;
        break;
      case 'radar':
        block(w * 0.6, 5, d * 0.6, 0, 0);
        b.cyl(P.steel, 0.6, 1, 5, 0, base + 7.5, 0);
        b.lathe(P.clad2, [[0, 0], [2, 0.4], [3.5, 1.2], [4, 1.8], [3.8, 1.8], [0, 0.2]], 0, base + 10, 0, 28);
        b.cyl(P.dark, 0.1, 0.1, 3, 0, base + 11.5, 0, 0, 0, 0, 6);
        b.sphere(P.light, 0.25, 0, base + 13, 0);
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
        b.cyl(P.wall, 3, 4, th, 0, base + th / 2, 0, 0, 0, 0, 8);
        b.cyl(P.trim, 3.1, 3.15, 0.4, 0, base + th - 0.4, 0, 0, 0, 0, 8);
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
    root.userData = { height };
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
    },

    unit(type, owner) {
      const def = D.config.units[type];
      if (def && def.kind === 'infantry') return squad(type, owner);
      return template('u:' + type + ':' + owner, () => {
        const P = palette(owner);
        P.hull = P.armor;
        P.hull2 = P.armor2;
        P.accent = P.stripe;
        switch (type) {
          case 'combatTank': return tank(P, false);
          case 'siegeTank': return tank(P, true);
          case 'trike': return trike(P);
          case 'quad': return quad(P);
          case 'harvester': return harvester(P);
          case 'mcv': return mcv(P);
          default: return squad(P, type);
        }
      });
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

    /** Named moving parts of a cloned model. */
    parts(obj) {
      const wheels = [];
      obj.traverse((c) => {
        if (c.name === 'wheel') wheels.push(c);
      });
      return {
        turret: obj.getObjectByName('turret') || null,
        gun: obj.getObjectByName('gun') || null,
        muzzle: obj.getObjectByName('muzzle') || null,
        wheels,
        soldiers: obj.soldiers || [],
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
