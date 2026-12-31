/* global Dune2 */
/**
 * Soft shadows that smoke columns cast on the battlefield, seen from the ornithopter.
 *
 * Every billow js/fp/airfire.js draws is laid down once a frame, with its own atlas shape,
 * in a map of optical depth seen from the sun. Each surface reads that map once, so the
 * cost does not grow with the number of columns. The ground reads it through draped
 * patches, because the flight ground shader has no sampler to spare; hulls, soldiers,
 * buildings and rocks read it in their direct sunlight.
 *
 * Only direct sunlight is taken, so existing shadows are not darkened again. The shared
 * uniforms are zero outside the flight view and while the inset draws. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const sat = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);
  const sm = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (s, k) => (s * k) % 1;
  // three.js draws on Math.random for its ids; the smoke must draw the same numbers as before.
  let seed = 204;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  const RES = 512, WIDE = 640, TALL = 320; // texels, metres across and along the sun's frame
  const MOST = 2048, STRIDE = 16, TILES = 1600, TN = 6;
  const T = {
    gain: 1.7, // optical depth per unit of a billow's own
    ground: 0.88, // largest share of direct sunlight taken from the ground
    unit: 0.55, // and from hulls and soldiers
    built: 0.7, // and from buildings and rocks
    open: 0.02, // metres the edge softens per metre from the smoke
    grey: 0.14, // share left under overcast
    crowd: 12000, // square metres of shadow before the crowd eases off
    lift: 0.22, // most the open sunlight is raised to hold the tone
    hold: 1.05, // how fully that makes up for the shade in view
    ease: 1.6, // seconds a new column takes to reach full shade
  };
  const stats = { columns: 0, puffs: 0, tiles: 0, strength: 0, lift: 0, view: 0, ms: 0, draws: 0 };

  const U = {
    asmkMap: { value: null },
    asmkK: { value: new Float32Array(4) }, // on, strength, depth origin, gain
    asmkB: { value: new Float32Array([0, 0, 2 / WIDE, 2 / TALL]) }, // centre, 1 / half size
    asmkL: { value: new Float32Array([0, 1, 0, 0]) }, // toward the sun
    asmkW: { value: new Float32Array([T.built, T.unit, T.ground, 0]) },
  };

  const READ = `
uniform sampler2D asmkMap;
uniform vec4 asmkK, asmkB, asmkL, asmkW;
vec2 asmkUv(vec3 p, out float z) {
  vec3 l = asmkL.xyz;
  vec3 x = normalize(vec3(l.z, 0.0, -l.x) + vec3(1e-5, 0.0, 0.0)), y = cross(l, x);
  z = dot(p, l);
  return (vec2(dot(p, x), dot(p, y)) - asmkB.xy) * asmkB.zw * 0.5 + 0.5;
}
float asmkLoss(vec2 uv, float z, float lod) {
  vec2 e = abs(uv - 0.5) * 2.0;
  float edge = 1.0 - smoothstep(0.8, 0.97, max(e.x, e.y));
  if (edge <= 0.0) return 0.0;
  vec2 at = clamp(uv, vec2(0.002), vec2(0.998));
  vec4 s = textureLod(asmkMap, at, 0.0);
  if (lod > 0.5) {
    // Far off, a pixel covers several texels.
    vec2 o = vec2(0.3, 0.3) * (exp2(lod) - 1.414) / ${RES.toFixed(1)};
    s = 0.25 * (textureLod(asmkMap, clamp(at + o, 0.002, 0.998), 0.0) + textureLod(asmkMap, clamp(at - o, 0.002, 0.998), 0.0)
      + textureLod(asmkMap, clamp(at + vec2(o.x, -o.y), 0.002, 0.998), 0.0) + textureLod(asmkMap, clamp(at + vec2(-o.x, o.y), 0.002, 0.998), 0.0));
  }
  float tau = clamp(s.r, 0.0, 40.0);
  if (tau < 0.002) return 0.0;
  float depth = clamp(s.g / tau, -20.0, 20.0) * 100.0 + asmkK.z;
  float r = clamp(s.b / tau * 10.0, 1.0, 30.0);
  // Only what lies behind the smoke is shaded.
  float behind = smoothstep(-0.5, 0.6, (depth - z) / r);
  return (1.0 - exp(-tau * behind * asmkK.w * 0.7)) * clamp(asmkK.y, 0.0, 1.0) * edge;
}
`;
  const GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 1 && !defined( ASMK_OFF )';
  const PARS = `
#ifndef ASMK_KEEP
#define ASMK_KEEP
float asmkKeep = 1.0;
#endif
${GATE}
${READ}
#endif
`;
  const APPLY = `${GATE}
  if ( asmkK.x > 0.0 && directLight.color.r > 0.0 && dot( geometryNormal, directLight.direction ) > -0.1 ) {
    vec3 asmkP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
    float asmkZ;
    vec2 asmkT = asmkUv( asmkP, asmkZ );
    #ifdef ASMK_UNIT
    asmkKeep = 1.0 - asmkW.y * asmkLoss( asmkT, asmkZ, 0.5 );
    #else
    asmkKeep = 1.0 - asmkW.x * asmkLoss( asmkT, asmkZ, 0.5 );
    #endif
    directLight.color *= asmkKeep;
  }
#endif
`;
  const OFF = '#define ASMK_OFF\n';

  let THREE = null, rt = null, splat = null, kit = null, cur = null, host = null, installed = false;
  let undressed = false, air = true, early = null;

  /** three.js refuses to copy a render target's texture into each material; this one is shared. */
  function shared(tex) {
    tex.isRenderTargetTexture = false;
    tex.version = 0;
    tex.clone = () => tex;
    return tex;
  }

  function target() {
    if (rt) return rt;
    rt = new THREE.WebGLRenderTarget(RES, RES, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
      // Each billow is blurred as it is laid down; rebuilding mipmaps every frame costs too much.
      magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    shared(rt.texture);
    U.asmkMap.value = rt.texture;
    return rt;
  }

  function install(three) {
    const C = three && three.ShaderChunk;
    if (!C || !C.lights_fragment_begin || !C.lights_pars_begin) return false;
    if (C.lights_fragment_begin.includes('asmkKeep')) return true;
    const dirAt = C.lights_fragment_begin.lastIndexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
    const at = dirAt < 0 ? -1 : C.lights_fragment_begin.indexOf('RE_Direct( directLight', dirAt);
    if (at < 0) return false;
    THREE = three;
    own(target);
    C.lights_pars_begin = C.lights_pars_begin + PARS;
    C.lights_fragment_begin = C.lights_fragment_begin.slice(0, at) + APPLY + C.lights_fragment_begin.slice(at);
    for (const key in three.ShaderLib) {
      const u = three.ShaderLib[key].uniforms;
      if (u.directionalShadowMap) Object.assign(u, U);
    }
    installed = true;
    return true;
  }

  /** Rocks stand above the draped patches and read the map themselves. */
  function land(key, src) {
    return /^fly-(stone|loose|airrock)/.test(key) ? src.replace(OFF, '') : src;
  }
  /** Hulls and soldiers take less, so they stay readable. */
  function unit(sh) {
    if (installed && sh && sh.fragmentShader && !sh.fragmentShader.includes('#define ASMK_UNIT')) sh.fragmentShader = '#define ASMK_UNIT\n' + sh.fragmentShader;
  }

  // ---------- the sun's frame ----------
  const L = { x: 0, y: 1, z: 0 }, X = { x: 1, y: 0, z: 0 }, Y = { x: 0, y: 0, z: 1 };
  function frame(d) {
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    L.x = d.x / l; L.y = d.y / l; L.z = d.z / l;
    const h = Math.hypot(L.x, L.z) || 1;
    X.x = L.z / h; X.y = 0; X.z = -L.x / h;
    Y.x = L.y * X.z; Y.y = L.z * X.x - L.x * X.z; Y.z = -L.y * X.x;
  }
  const fu = (x, y, z) => x * X.x + y * X.y + z * X.z;
  const fv = (x, y, z) => x * Y.x + y * Y.y + z * Y.z;
  const fz = (x, y, z) => x * L.x + y * L.y + z * L.z;

  /** Where the shadow of a point falls on level ground at height g. */
  function fall(x, y, z, g, d) {
    const t = Math.max(0, y - g) / Math.max(d.y, 0.05);
    return [x - d.x * t, z - d.z * t];
  }
  function strength(k, dull) {
    return mix(1, T.grey, sm(0.35, 0.95, k || 0)) * (1 - sm(0.15, 0.7, dull || 0));
  }

  // ---------- splatting ----------
  const SV = `
attribute vec4 iA; // u, v, depth, optical depth
attribute vec4 iB; // half size, turn, frame, fray
attribute vec4 iC; // wisp, age, blur, stretch
attribute vec4 iD; // stretch axis, height over the foot, share of the card
uniform vec4 asmkB; uniform vec4 asmkK; uniform vec4 uAx;
varying vec4 vA; varying vec4 vB; varying vec4 vC; varying vec4 vD;
void main() {
  vec2 q = position.xy * 2.0;
  vec2 ax = iD.xy, ay = vec2(-ax.y, ax.x);
  vec2 o = ax * dot(q, ax) * iC.w + ay * dot(q, ay);
  vec2 p = iA.xy + o * iB.x;
  float c = cos(iB.y), s = sin(iB.y);
  vec2 k = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
  vec2 card = vec2(dot(k, uAx.xy), dot(k, uAx.zw));
  vA = vec4(card, iA.z, iA.w);
  vB = vec4(iB.z, iB.w, iC.x, iC.y);
  vC = vec4(iC.z, iB.x, iD.z + o.y * iB.x * iD.w, 0.0);
  vD = vec4(q, 0.0, 0.0);
  gl_Position = vec4((p - asmkB.xy) * asmkB.zw, 0.0, 1.0);
}`;
  const SF = `
uniform sampler2D blast; uniform sampler2D wisps;
varying vec4 vA; varying vec4 vB; varying vec4 vC; varying vec4 vD;
vec3 cell(sampler2D t, vec2 q, float f, float g) {
  f = mod(floor(clamp(f, 0.0, 64.0) + 0.01), 64.0);
  vec2 c = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
  return textureGrad(t, (clamp(q + 0.5, 0.03, 0.97) + c) / 8.0, vec2(g, 0.0), vec2(0.0, g)).rgb;
}
void main() {
  vec2 q = clamp(vA.xy, -1.0, 1.0), d = clamp(vD.xy, -1.1, 1.1);
  float r2 = dot(d, d);
  if (r2 >= 1.0) discard;
  float rim = 1.0 - smoothstep(0.35, 1.0, r2);
  float fray = clamp(vB.y, 0.0, 1.0), age = clamp(vB.w, 0.0, 1.0), blur = clamp(vC.x, 0.002, 0.02);
  float soft = cell(blast, q * 0.38, vB.x, blur * 1.8).b;
  if (soft < 0.002) discard;
  vec3 w = cell(wisps, vec2(q.y, -q.x) * 0.42, vB.z, blur * 0.8);
  vec3 b = cell(blast, q * 0.38 + (w.rb - vec2(0.3, 0.2)) * (0.04 + fray * 0.08), vB.x, blur);
  float rel = clamp(b.g - 0.46, -0.3, 0.35);
  float body = soft * 0.95 + b.b * 0.25 + (w.r - 0.3) * (1.5 + fray) + rel * 0.9 - fray * 0.6 - 0.08;
  float e = smoothstep(0.4, 1.3, body) * smoothstep(0.0, 0.6, soft);
  // The folds of each billow hold more or less soot.
  float fold = clamp(0.15 + (w.r - 0.1) * 2.6 + (w.b - 0.2) * 1.0 + rel * 2.8, 0.1, 2.4);
  float cut = 0.08 + age * 0.36 + (0.3 - w.b) * (0.15 + age * 0.6);
  float den = clamp((w.r - cut) / (0.85 - cut * 0.5), 0.0, 1.0);
  float wisp = (1.0 - exp(-den * 3.0)) * smoothstep(0.25, 0.9, fray) * smoothstep(0.0, 0.4, soft);
  float cov = max(e * fold, wisp * 0.9) * rim;
  float rad = clamp(vC.y, 0.5, 60.0);
  cov *= smoothstep(-0.2, 1.0, clamp(vC.z, -60.0, 200.0) / max(0.6, rad * 0.5));
  float tau = clamp(cov * clamp(vA.w, 0.0, 8.0), 0.0, 4.0);
  gl_FragColor = vec4(tau, tau * clamp(vA.z, -2000.0, 2000.0) * 0.01, tau * clamp(rad, 1.0, 30.0) * 0.1, tau);
}`;

  const data = new Float32Array(MOST * STRIDE);
  const scratch = { iPos: new Float32Array(3), iCol: new Float32Array(4), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };

  function splatter() {
    if (splat) return splat;
    const g = new THREE.InstancedBufferGeometry();
    const ring = [0, 0, 0], fan = [];
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * Math.PI / 4;
      ring.push(Math.cos(a) * 0.542, Math.sin(a) * 0.542, 0);
      fan.push(0, i + 1, ((i + 1) % 8) + 1);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3));
    g.setIndex(fan);
    const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iC', 'iD'].forEach((a, i) => g.setAttribute(a, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
    g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      uniforms: { asmkB: U.asmkB, asmkK: U.asmkK, uAx: { value: new THREE.Vector4(1, 0, 0, 1) }, blast: { value: null }, wisps: { value: null } },
      vertexShader: SV, fragmentShader: SF, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    splat = { g, buf, m, scene, eye: new THREE.Camera(), was: new THREE.Color() };
    return splat;
  }

  function draw() {
    const r = cur.renderer;
    if (!r || !r.render) return;
    const S = splatter(), u = S.m.uniforms;
    u.blast.value = host.U.blast.value || (D.FPBlastFire && D.FPBlastFire.tex);
    u.wisps.value = host.U.wisps.value;
    S.g.instanceCount = n;
    if (n) { S.buf.clearUpdateRanges(); S.buf.addUpdateRange(0, n * STRIDE); S.buf.needsUpdate = true; }
    const prev = r.getRenderTarget(), alpha = r.getClearAlpha(), auto = r.autoClear, sh = r.shadowMap.autoUpdate, nu = r.shadowMap.needsUpdate;
    r.getClearColor(S.was);
    try {
      r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.autoClear = false; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false;
      r.clear(true, false, false);
      own(() => r.render(S.scene, S.eye));
      stats.draws++;
    } finally {
      r.setRenderTarget(prev); r.setClearColor(S.was, alpha); r.autoClear = auto; r.shadowMap.autoUpdate = sh; r.shadowMap.needsUpdate = nu;
    }
  }

  // ---------- on the ground ----------
  const GV = `
attribute vec4 iA;
uniform highp sampler2D tAsG; uniform vec4 uAsGr; uniform vec4 uAsEye; uniform vec4 asmkL;
varying vec3 vAsP; varying vec4 vAsN;
float asAt(vec2 p) {
  vec2 g = clamp((p + uAsGr.y) / uAsGr.x, vec2(0.0), uAsGr.zw - 1.001);
  ivec2 i = ivec2(floor(g)); vec2 t = g - vec2(i);
  float a = texelFetch(tAsG, i, 0).r, d = texelFetch(tAsG, i + ivec2(1, 0), 0).r;
  float b = texelFetch(tAsG, i + ivec2(0, 1), 0).r, c = texelFetch(tAsG, i + ivec2(1, 1), 0).r;
  return t.x + t.y <= 1.0 ? a + (d - a) * t.x + (b - a) * t.y : c + (b - c) * (1.0 - t.x) + (d - c) * (1.0 - t.y);
}`;
  const GB = `
vec2 asP = iA.xy + position.xz * iA.z;
float asY = asAt(asP);
float asE = uAsGr.x;
// Relief that shades itself beyond the shadow map.
vec2 asS = normalize(asmkL.xz + 1e-5);
float asRise = asmkL.y / max(length(asmkL.xz), 1e-3), asSelf = 1.0;
for (int i = 1; i <= 4; i++) {
  float t = float(i * i) * 1.5 + 1.5;
  asSelf = min(asSelf, clamp(1.0 - (asAt(asP + asS * t) - asY - asRise * t - 0.3) * 0.6, 0.0, 1.0));
}
vAsN = vec4(normalize(vec3(asAt(asP - vec2(asE, 0.0)) - asAt(asP + vec2(asE, 0.0)), 2.0 * asE, asAt(asP - vec2(0.0, asE)) - asAt(asP + vec2(0.0, asE)))), asSelf);
if (uPits > 0.5) asY += churnAll(asP);
vAsP = vec3(asP.x, asY, asP.y);
float asD = distance(vAsP, uAsEye.xyz);
vec3 asG = vAsP + vec3(0.0, 0.05, 0.0);
transformed = asG + (uAsEye.xyz - asG) * min(0.05, (0.2 + 0.003 * asD) / max(asD, 1.0));`;
  const GF = `
${READ}
uniform vec4 uAsBox;
varying vec3 vAsP; varying vec4 vAsN;`;
  const GT = `{
  vec3 asP = vAsP;
  float asZ;
  vec2 asT = asmkUv(asP, asZ);
  vec2 asDx = dFdx(asT) * ${RES.toFixed(1)}, asDy = dFdy(asT) * ${RES.toFixed(1)};
  float asLod = clamp(0.5 * log2(max(max(dot(asDx, asDx), dot(asDy, asDy)), 1.0)), 0.0, 3.0);
  vec2 asOut = min(asP.xz - uAsBox.xy, uAsBox.zw - asP.xz);
  float loss = asmkW.z * asmkLoss(asT, asZ, asLod) * smoothstep(0.0, 15.0, min(asOut.x, asOut.y));
  if (loss < 0.002) discard;
  float asSelf = clamp(vAsN.w, 0.0, 1.0);
  if (asSelf < 0.01) discard;
  vec3 n = normalize(clamp(vAsN.xyz, -1.0, 1.0) + vec3(0.0, 1e-3, 0.0));
  vec3 up = (viewMatrix * vec4(n, 0.0)).xyz;
  vec3 dl = vec3(0.0), il = vec3(1e-4);
  float lit = 1.0;
  #if NUM_DIR_LIGHTS > 0
    dl = directionalLights[0].color * max(dot(n, asmkL.xyz), 0.0);
  #endif
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    vec3 sc = clamp(vDirectionalShadowCoord[0].xyz / max(abs(vDirectionalShadowCoord[0].w), 1e-4), -2.0, 3.0);
    sc.z += directionalLightShadows[0].shadowBias;
    vec2 se = abs(sc.xy - 0.5) * 2.0;
    float edge = max(se.x, se.y);
    if (edge < 1.0 && sc.z <= 1.0) {
      vec2 o = 1.5 / max(directionalLightShadows[0].shadowMapSize, vec2(1.0));
      lit = 0.25 * (texture2DCompare(directionalShadowMap[0], sc.xy + vec2(o.x, o.y * 0.5), sc.z) + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(-o.x, -o.y * 0.5), sc.z)
        + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(-o.x * 0.5, o.y), sc.z) + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(o.x * 0.5, -o.y), sc.z));
      lit = mix(1.0, smoothstep(0.25, 1.0, lit), clamp(directionalLightShadows[0].shadowIntensity, 0.0, 1.0));
      lit = mix(lit, 1.0, smoothstep(0.75, 0.98, edge));
    }
  #endif
  if (lit < 0.01) discard;
  dl *= lit * asSelf;
  #if NUM_HEMI_LIGHTS > 0
    il += hemisphereLights[0].skyColor;
  #endif
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    il += getIBLIrradiance(up);
  #endif
  #if NUM_POINT_LIGHTS > 0
    // Firelight stays as it is.
    vec3 asV = (viewMatrix * vec4(asP, 1.0)).xyz;
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
      vec3 lv = pointLights[i].position - asV;
      if (pointLights[i].distance > 0.0 && dot(lv, lv) > pointLights[i].distance * pointLights[i].distance) continue;
      il += pointLights[i].color * getDistanceAttenuation(length(lv), pointLights[i].distance, pointLights[i].decay) * max(dot(up, normalize(lv + 1e-4)), 0.0);
    }
  #endif
  vec3 k = loss * dl / (dl + il);
  if (uVeil > 0.0) k *= 1.0 - 0.3 * texture2D(tVeil, asP.xz / uMap).r * uVeil;
  k = clamp(k * (1.0 - airDepth(distance(asP, cameraPosition))), 0.0, 0.75);
  gl_FragColor = vec4(vec3(1.0) - k, 1.0);
}`;

  function splice(sh) {
    const f = sh.fragmentShader, i = f.lastIndexOf('{\n      vec3 c = gl_FragColor.rgb;');
    const j = i < 0 ? -1 : f.indexOf('gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);', i);
    if (j < 0 || !sh.vertexShader.includes('#include <begin_vertex>')) return false;
    // The shadow map is read where the ground itself reads it.
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + GB)
      .replace('#include <shadowmap_vertex>', THREE.ShaderChunk.shadowmap_vertex.replace('inverseTransformDirection( transformedNormal, viewMatrix )', 'normalize(vAsN.xyz)'))
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#ifdef USE_SHADOWMAP\nworldPosition = vec4(vAsP, 1.0);\n#endif\n');
    let out = f.slice(0, i) + GT + f.slice(f.indexOf('}', j) + 1);
    const a = out.indexOf('#include <color_fragment>');
    if (a >= 0 && a < i) out = out.slice(0, a) + out.slice(i);
    sh.fragmentShader = out;
    return true;
  }

  let job = null, jobW = null;
  function ensure(W) {
    if (kit && kit.W === W) return kit;
    build(W, Infinity);
    return kit;
  }
  function build(W, ms) {
    if (kit && kit.W === W) return true;
    if (!job || jobW !== W) (job = building(W)), (jobW = W);
    const t0 = performance.now();
    try {
      for (;;) {
        if (job.next().done) { job = jobW = null; return true; }
        if (performance.now() - t0 >= ms) return false;
      }
    } catch (e) { job = jobW = null; throw e; }
  }
  function* building(W) {
    const g0 = W.ground, M = W.U.uMap.value, at = g0.heightAt;
    const vs = (g0.kit && g0.kit.mesh) || 2.5, pad = (g0.kit && g0.kit.pad) || 0;
    const nx = Math.round((M.x + pad * 2) / vs) + 1, nz = Math.round((M.y + pad * 2) / vs) + 1;
    let h;
    if (D.AirShade && D.AirShade.reliefOn) {
      while (!D.AirShade.reliefOn(W, 0)) yield;
      h = D.AirShade.relief(W);
    } else {
      h = new Float32Array(nx * nz);
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) h[j * nx + i] = at(i * vs - pad, j * vs - pad);
        if (j % 4 === 3) yield;
      }
    }
    yield;
    const G = new THREE.DataTexture(h, nx, nz, THREE.RedFormat, THREE.FloatType);
    G.magFilter = G.minFilter = THREE.NearestFilter; G.generateMipmaps = false; G.needsUpdate = true;
    const tile = vs * TN, tx = Math.ceil((nx - 1) / TN), tz = Math.ceil((nz - 1) / TN);
    const lo = new Float32Array(tx * tz).fill(1e9), hi = new Float32Array(tx * tz).fill(-1e9);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = h[j * nx + i];
      for (let b = Math.max(0, Math.floor((j - 1) / TN)); b <= Math.min(tz - 1, Math.floor(j / TN)); b++)
        for (let a = Math.max(0, Math.floor((i - 1) / TN)); a <= Math.min(tx - 1, Math.floor(i / TN)); a++) {
          const k = b * tx + a;
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
      if (j % 32 === 31) yield;
    }
    const gu = {
      tAsG: { value: G }, uAsGr: { value: new THREE.Vector4(vs, pad, nx, nz) }, uAsEye: { value: new THREE.Vector4() },
      uAsBox: { value: new THREE.Vector4(-pad, -pad, (nx - 1) * vs - pad, (nz - 1) * vs - pad) },
    };
    const mat = W.mats.land('fly-airsmokeshade', GV, '', GF, '');
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev(sh, r); Object.assign(sh.uniforms, gu, U);
      if (!splice(sh)) { console.warn('airsmokeshade: shader anchor missing'); api.broken = true; }
    };
    Object.assign(mat, { side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const P = [], N = [], I = [];
    for (let j = 0; j <= TN; j++) for (let i = 0; i <= TN; i++) { P.push((i / TN) * 2 - 1, 0, (j / TN) * 2 - 1); N.push(0, 1, 0); }
    for (let j = 0; j < TN; j++) for (let i = 0; i < TN; i++) { const k = j * (TN + 1) + i; I.push(k, k + TN + 1, k + 1, k + 1, k + TN + 1, k + TN + 2); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setIndex(I);
    const td = new Float32Array(TILES * 4), tb = new THREE.InstancedBufferAttribute(td, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', tb);
    g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'air-smoke-shade-ground'; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.receiveShadow = true;
    mesh.renderOrder = 1.02; // over scorch and tracks, under the smoke
    const group = new THREE.Group();
    group.name = 'air-smoke-shade';
    group.add(mesh);
    if (kit) { kit.g.dispose(); kit.mat.dispose(); kit.G.dispose(); kit = null; }
    kit = { W, G, gu, mat, g, td, tb, mesh, group, tile, tx, tz, pad, lo, hi, h, nx, nz, vs, seen: new Int32Array(tx * tz), stamp: 0, n: 0, eye: new THREE.Frustum(), m4: new THREE.Matrix4(), ball: new THREE.Sphere() };
    return kit;
  }

  function mark(x0, z0, x1, z1, u0, v0, u1, v1) {
    const K = kit, t = K.tile;
    const i0 = Math.max(0, Math.floor((x0 + K.pad) / t)), i1 = Math.min(K.tx - 1, Math.floor((x1 + K.pad) / t));
    const j0 = Math.max(0, Math.floor((z0 + K.pad) / t)), j1 = Math.min(K.tz - 1, Math.floor((z1 + K.pad) / t));
    const ru = t * 0.5 * (Math.abs(X.x) + Math.abs(X.z)), rv = t * 0.5 * (Math.abs(Y.x) + Math.abs(Y.z));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * K.tx + i;
      if (K.seen[k] === K.stamp) continue;
      const x = (i + 0.5) * t - K.pad, z = (j + 0.5) * t - K.pad, u = fu(x, 0, z);
      if (u + ru < u0 || u - ru > u1) continue;
      if (fv(x, K.hi[k], z) + rv < v0 || fv(x, K.lo[k], z) - rv > v1) continue;
      if (K.n >= TILES) return;
      K.seen[k] = K.stamp;
      K.ball.center.set(x, (K.lo[k] + K.hi[k]) * 0.5, z);
      K.ball.radius = t * 0.75 + (K.hi[k] - K.lo[k]) * 0.5 + 12;
      if (!K.eye.intersectsSphere(K.ball)) continue;
      const o = K.n++ * 4;
      K.td[o] = x; K.td[o + 1] = z; K.td[o + 2] = t * 0.5; K.td[o + 3] = 1;
    }
  }

  // ---------- columns ----------
  let n = 0, area = 0, z0 = 0, cu = 0, cv = 0, wu = 1, wv = 0, wl = 0, tick = 0, step = 0;
  const cols = [];
  const ghosts = [];
  let live = [], next = [];
  const GN = 64, coarse = new Float32Array(GN * GN);

  function add(x, y, z, g, half, tau, turn, fr, fray, sd, age, stretch, ax, ay) {
    if (n >= MOST || !(tau > 0.002) || !(half > 0)) return;
    const up = Math.max(0, y - g), run = up / Math.max(L.y, 0.15);
    const soft = 0.8 + run * T.open, R = Math.sqrt(half * half + soft * soft);
    const k = tau * (half * half) / (R * R);
    const u = fu(x, y, z), v = fv(x, y, z), ext = R * stretch;
    if (Math.abs(u - cu) > WIDE / 2 + ext || Math.abs(v - cv) > TALL / 2 + ext) return;
    const fx = x - L.x * run, fz2 = z - L.z * run;
    kit.ball.center.set((x + fx) * 0.5, (y + g) * 0.5, (z + fz2) * 0.5);
    kit.ball.radius = run * 0.5 + ext / Math.max(L.y, 0.15) + 25;
    if (!kit.eye.intersectsSphere(kit.ball)) return;
    const o = n++ * STRIDE;
    data[o] = u; data[o + 1] = v; data[o + 2] = fz(x, y, z) - z0; data[o + 3] = k;
    data[o + 4] = R; data[o + 5] = turn; data[o + 6] = fr; data[o + 7] = fray;
    data[o + 8] = Math.floor(sd * 640) % 64; data[o + 9] = age;
    data[o + 10] = Math.max(0.004, (0.4 + soft / R) * 0.009 + 0.1 / R);
    data[o + 11] = stretch;
    data[o + 12] = ax; data[o + 13] = ay; data[o + 14] = up; data[o + 15] = Y.y;
    area += Math.min(k, 1.5) * R * R * 0.4 * stretch / Math.max(L.y, 0.2);
    const reach = (ext + 8) / Math.max(L.y, 0.15);
    const ex = reach * Math.abs(X.z) + ext * Math.abs(X.x), ez = reach * Math.abs(X.x) + ext * Math.abs(X.z);
    mark(fx - ex, fz2 - ez, fx + ex, fz2 + ez, u - ext, v - ext, u + ext, v + ext);
  }

  function columnOf(x, y, z, g) {
    let best = null, bd = 8;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i], d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) {
      best = { x, y, z, g, w: 0, foot: 0, fx: x, fy: y, fz: z, sx: 0, sy: 0, sz: 0, sw: 0, sd: hash(Math.abs(x * 0.137 + z * 0.291), 3.7), seen: 0, big: null, small: null, dead: false };
      cols.push(best);
    }
    return best;
  }

  /** Fill the gap to the billow before this one, so its shadow holds together. */
  function bridge(M, Q, turn, fr, fray, age) {
    const du = fu(M.px - Q.px, M.py - Q.py, M.pz - Q.pz), dv = fv(M.px - Q.px, M.py - Q.py, M.pz - Q.pz), dl = Math.hypot(du, dv);
    const h = (M.ph + Q.ph) * 0.5, gap = sm(0.6, 2.2, dl / h) * (1 - sm(5, 8, dl / h));
    if (gap > 0.01) add((M.px + Q.px) * 0.5, (M.py + Q.py) * 0.5, (M.pz + Q.pz) * 0.5, M.col.g, h * 0.75, Math.min(M.pt, Q.pt) * 0.55 * gap * sm(0, 1, M.bw), turn + 1.3, fr, fray, hash(M.sd + 0.2, 5.3), age, Math.min(2.2, Math.max(1, dl / h * 0.8)), du / dl, dv / dl);
  }

  function emit(p, C, w, before, ghost) {
    const A = D.FPAirFire, M = p.air;
    if (!(M.put || A.put)(p, 0, scratch)) return false;
    const size0 = scratch.iA[0] * 0.09, x = scratch.iPos[0] + scratch.iC[0] * size0, y = scratch.iPos[1], z = scratch.iPos[2] + scratch.iC[2] * size0;
    const a = scratch.iCol[3], size = scratch.iA[0], age = sat(scratch.iC[3]);
    // Billows differ in how much soot they carry, which breaks the shadow into clumps.
    const clump = 0.25 + 1.5 * hash(M.sd, 11.7);
    const tau = a * 1.25 * T.gain * clump * w * sm(0, 1.0, p.age);
    const half = size * (0.3 + 0.12 * hash(M.sd, 7.9));
    const turn = scratch.iA[1], fr = scratch.iA[2], fray = scratch.iB[3];
    add(x, y, z, C.g, half, tau, turn, fr, fray, M.sd, age, 1 + wl * age, wu, wv);
    M.px = x; M.py = y; M.pz = z; M.ph = half; M.pt = tau; M.drawn = tick;
    // The same pair stays joined; when one of them is gone the joint fades and forms anew.
    if (M.up === undefined) { M.up = before || null; M.bw = 1; }
    if (!ghost && M.up && M.up.tick !== tick) {
      M.bw = Math.max(0, M.bw - step * 2);
      if (M.bw <= 0) M.up = before || null;
    } else if (!ghost && !M.up) {
      if (before) { M.up = before; M.bw = 0; }
    } else if (!ghost) M.bw = Math.min(1, M.bw + step * 2);
    if (M.up && M.bw > 0) bridge(M, M.up, turn, fr, fray, age);
    return true;
  }

  function collect(dt) {
    const list = host.list;
    for (let i = 0; i < cols.length; i++) { const c = cols[i]; c.sx = c.sy = c.sz = c.sw = 0; c.big = c.small = null; }
    tick++; step = dt;
    next.length = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i], M = p.air;
      if (!M || M.kind !== 1 || p.age < 0 || p.lane) continue;
      let C = M.col;
      if (!C || C.dead) {
        C = M.col = columnOf(M.x !== undefined ? M.x : p.x, p.y, M.z !== undefined ? M.z : p.z, p.g);
        M.aloft = p.y - p.g > 12 && p.life < 4;
        M.up = undefined;
      }
      C.seen = tick;
      // Smoke from a burning aircraft has no foot on the ground.
      const young = M.aloft ? 0 : 1 - sm(1, 3.5, p.age);
      const w = young * sm(0, 0.5, p.age) + 1e-4 * young;
      C.sx += p.x * w; C.sy += p.y * w; C.sz += p.z * w; C.sw += w;
      M.tick = tick;
      next.push(p);
    }
    // A billow taken away before its time fades out.
    for (let i = 0; i < live.length; i++) {
      const p = live[i];
      if (p.air && p.air.tick !== tick && p.age < p.life - 0.3 && ghosts.length < 200) ghosts.push({ p, w: 1 });
    }
    const was = live; live = next; next = was;
    for (let i = cols.length - 1; i >= 0; i--) {
      const c = cols[i];
      if (c.seen === tick) c.w = Math.min(1, c.w + dt / T.ease);
      const want = sat(c.sw * 1.2);
      c.foot += Math.max(-dt * 0.6, Math.min(dt * 0.8, want - c.foot));
      if (c.sw > 1e-3) {
        const e = c.foot > 0.05 ? 1 - Math.exp(-dt * 2.5) : 1;
        c.fx = mix(c.fx, c.sx / c.sw, e); c.fy = mix(c.fy, c.sy / c.sw, e); c.fz = mix(c.fz, c.sz / c.sw, e);
      }
      if (c.seen !== tick && c.foot <= 0) { c.dead = true; cols.splice(i, 1); }
    }
    for (let i = 0; i < live.length; i++) {
      const p = live[i], C = p.air.col, big = p.life > 6;
      if (emit(p, C, sm(0, 1, C.w), big ? C.big : C.small, false)) { if (big) C.big = p.air; else C.small = p.air; }
    }
    for (let i = 0; i < ghosts.length; i++) {
      const G = ghosts[i];
      G.w -= dt * 1.2;
      if (G.w <= 0) continue;
      const C = G.p.air.col;
      emit(G.p, C, sm(0, 1, C.w) * sm(0, 1, G.w), null, true);
    }
    for (let i = ghosts.length - 1; i >= 0; i--) if (ghosts[i].w <= 0) ghosts.splice(i, 1);
    // Tie each column's shadow to its foot.
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i], w = sm(0, 1, c.w) * sm(0, 1, c.foot);
      if (w < 0.005) continue;
      const x0 = c.x, y0 = c.g + 0.8, z1 = c.z;
      const du = fu(c.fx - x0, c.fy - y0, c.fz - z1), dv = fv(c.fx - x0, c.fy - y0, c.fz - z1), dl = Math.hypot(du, dv) || 1;
      for (let j = 0; j < 4; j++) {
        const t = (j + 0.5) / 4;
        add(mix(x0, c.fx, t), mix(y0, c.fy, t), mix(z1, c.fz, t), c.g, 2.6 + 1.6 * t + dl * 0.1, 1.2 * w, c.sd * 6 + j * 1.7, 16 + ((j * 5 + Math.floor(c.sd * 9)) % 15), 0.2, hash(c.sd + 0.1, j + 2), 0.1, 1.15, du / dl, dv / dl);
      }
    }
    const fl = host.smoke.flames;
    if (fl) for (let i = 0; i < fl.length; i++) {
      const p = fl[i];
      if (!p.plume || p.fire || (p.fuel && !p.aloft) || !(p.a > 0.01)) continue;
      const au = fu(p.ax, p.ay, p.az), av = fv(p.ax, p.ay, p.az), al = Math.hypot(au, av) || 1;
      const half = Math.max(0.8, p.W * 0.75), st = Math.max(1, Math.min(2.5, (p.L * 0.8 * al) / half));
      const sd = hash(Math.abs(p.cell * 0.618 + p.ox * 0.37) + 0.1, 1.3);
      // These cards overlap heavily, so every other one is enough.
      if (sd > 0.5) continue;
      const gx = Math.max(0, Math.min(kit.nx - 1, Math.round((p.x + kit.pad) / kit.vs))), gz = Math.max(0, Math.min(kit.nz - 1, Math.round((p.z + kit.pad) / kit.vs)));
      add(p.x, p.y, p.z, kit.h[gz * kit.nx + gx], half * 1.05, Math.min(2, p.a) * 0.9 * T.gain, p.turn || 0, 16 + (Math.floor(sd * 30) % 15), 0.3 + sat(p.tear) * 0.3, sd * 2, sat(p.age), st, au / al, av / al);
    }
  }

  /** Share of the direct sunlight in view that the shadows take, from a coarse copy of the map. */
  function inView(fy, k) {
    const su = WIDE / GN, sv = TALL / GN;
    coarse.fill(0);
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, R = data[o + 4], st = data[o + 11], ext = R * st;
      const u = data[o] - cu + WIDE / 2, v = data[o + 1] - cv + TALL / 2, ax = data[o + 12], ay = data[o + 13];
      const ru = Math.max(R, su * 0.6), inv = 1 / (ru * ru), e = Math.max(ext, su);
      const i0 = Math.max(0, Math.floor((u - e) / su)), i1 = Math.min(GN - 1, Math.floor((u + e) / su));
      const j0 = Math.max(0, Math.floor((v - e) / sv)), j1 = Math.min(GN - 1, Math.floor((v + e) / sv));
      const t0 = data[o + 3] * 0.6 * R * R * inv;
      for (let j = j0; j <= j1; j++) {
        const dv = (j + 0.5) * sv - v;
        for (let m = i0; m <= i1; m++) {
          const du = (m + 0.5) * su - u, a = (du * ax + dv * ay) / st, b = -du * ay + dv * ax, q = (a * a + b * b) * inv;
          if (q < 1) coarse[j * GN + m] += t0 * (1 - q * q);
        }
      }
    }
    const cam = cur.camera, c = cam.position, ray = cur.look;
    cam.updateMatrixWorld();
    let sum = 0;
    for (let j = 0; j < 10; j++) for (let i = 0; i < 14; i++) {
      ray.set((i + 0.5) / 7 - 1, (j + 0.5) / 5 - 1, 0.5).unproject(cam).sub(c);
      const rl = ray.length();
      if (ray.y > -0.02 * rl) continue;
      const t = (fy - c.y) / ray.y;
      if (t * rl > 900) continue;
      const x = c.x + ray.x * t, z = c.z + ray.z * t;
      const m = Math.floor((fu(x, fy, z) - cu + WIDE / 2) / su), r = Math.floor((fv(x, fy, z) - cv + TALL / 2) / sv);
      if (m < 0 || r < 0 || m >= GN || r >= GN) continue;
      sum += 1 - Math.exp(-coarse[r * GN + m] * 0.7);
    }
    return (sum / 140) * T.ground * k;
  }

  // ---------- life ----------
  function apply() {
    const shown = !!cur && !undressed && air && !api.off && !api.mute && !api.broken, on = shown && n > 0 && stats.strength > 0.002;
    U.asmkK.value[0] = on ? 1 : 0;
    if (kit) kit.group.visible = on && !(cur.ao && cur.ao.enabled) && !api.skip.ground;
    U.asmkK.value[0] = on && !api.skip.units ? 1 : 0;
    if (cur && cur.sun && cur.base != null) cur.sun.intensity = cur.base * (1 + (shown ? stats.lift : 0));
  }

  function clear() {
    for (const c of cols) c.dead = true;
    cols.length = ghosts.length = live.length = next.length = 0;
    n = 0; stats.columns = stats.puffs = stats.tiles = 0; stats.lift = stats.view = 0;
    if (cur) cur.lift = cur.seen = cur.rest = 0;
    if (kit) kit.g.instanceCount = 0;
    apply();
  }

  function lend(smoke, wind, on) { host = { list: smoke.list, flames: smoke.flames, U: smoke.U, wind, on, smoke }; }

  function light(k, dull, sun) {
    if (!cur) { early = [k, dull, sun]; return; }
    cur.k = k; cur.dull = dull;
    if (sun) { cur.sun = sun; cur.base = sun.intensity; }
    apply();
  }

  /** Build ahead of takeoff what enter would. True once nothing is left to do. */
  function prepare(three, W, ms, r) {
    if (cur || api.broken || !W || !W.mats || !W.mats.land || !W.ground || !W.U || !W.U.uMap) return true;
    if (kit && kit.W === W && kit.sent) return true;
    if (r && r.extensions && r.extensions.has && !r.extensions.has('EXT_color_buffer_float') && !r.extensions.has('EXT_color_buffer_half_float')) return true;
    THREE = three;
    install(three);
    return own(() => {
      if (!kit || kit.W !== W) {
        target(); splatter();
        if (!build(W, ms)) return false;
        if (ms !== Infinity) return false;
      }
      if (r && r.initTexture) r.initTexture(kit.G);
      if (r && r.initRenderTarget) r.initRenderTarget(rt);
      kit.sent = true;
      stats.ahead = (stats.ahead || 0) + 1;
      return true;
    });
  }
  function probe(W) {
    return kit && kit.W === W && splat ? [[kit.g, kit.mat, kit.mesh], [splat.g, splat.m, { receiveShadow: false }, splat.scene, rt]] : [];
  }

  function enter(three, ctx) {
    const lit = early;
    if (cur) leave();
    early = lit;
    const W = ctx && ctx.world;
    if (api.broken || !W || !W.mats || !W.mats.land || !W.ground || !W.U || !W.U.uMap) return;
    const r = ctx.renderer;
    if (r && r.extensions && r.extensions.has && !r.extensions.has('EXT_color_buffer_float') && !r.extensions.has('EXT_color_buffer_half_float')) return;
    try {
      THREE = three;
      install(three);
      own(() => { target(); splatter(); ensure(W); });
      cur = Object.assign({ dull: 0, s: -1, crowd: 1, lift: 0, base: null, look: new THREE.Vector3(), faced: new THREE.Vector3(), fov: 0, sun: null }, ctx);
      undressed = false;
      clear();
      if (early) light(early[0], early[1], early[2]);
      early = null;
      ctx.scene.add(kit.group);
      if (r && r.compile && ctx.composer) {
        own(() => {
          const g = new THREE.Group(), o = new THREE.Mesh(kit.g, kit.mat), prev = r.getRenderTarget();
          o.receiveShadow = true; g.add(o);
          r.setRenderTarget(ctx.composer.readBuffer);
          try { r.compile(g, ctx.camera, ctx.scene); } finally { r.setRenderTarget(prev); }
          if (r.initTexture) r.initTexture(kit.G);
        });
      }
      if (r && r.render && host) { n = 1; data.fill(0, 0, STRIDE); draw(); n = 0; splat.g.instanceCount = 0; }
      apply();
    } catch (e) { fail(e); leave(); }
  }

  function fail(e) { if (!api.broken) console.warn('airsmokeshade skipped', e); api.broken = true; }

  function update(dt) {
    if (!cur || api.broken) return;
    if (api.mute) { apply(); return; }
    if (!host || (host.on && !host.on())) return;
    try {
      const t0 = api.timing ? performance.now() : 0;
      dt = dt > 0 ? Math.min(dt, 0.25) : 0;
      // The map is fixed to the world, so in a large battle it can rest for a frame.
      if (n > 250 && dt > 0 && dt < 0.03 && !cur.rest && cur.camera.position.distanceToSquared(kit.gu.uAsEye.value) < 4
        && cur.camera.getWorldDirection(cur.look).dot(cur.faced) > 0.9998 && Math.abs((cur.camera.fov || 60) - cur.fov) < 1) {
        cur.rest = dt;
        apply();
        if (api.timing) stats.ms = performance.now() - t0;
        return;
      }
      dt += cur.rest; cur.rest = 0;
      const want = api.off ? 0 : strength(cur.k, cur.dull);
      cur.s = cur.s < 0 ? want : cur.s + Math.max(-dt * 1.5, Math.min(dt * 1.5, want - cur.s));
      stats.strength = cur.s;
      const u = host.U;
      if (cur.s <= 0.002 || !u.wisps.value || !(u.blast.value || (D.FPBlastFire && D.FPBlastFire.tex))) {
        if (n || cols.length) clear();
        return;
      }
      frame(cur.dir);
      const cam = cur.camera, c = cam.position, look = cam.getWorldDirection(cur.look);
      cur.faced.copy(look); cur.fov = cam.fov || 60;
      const at = cur.world.ground.heightAt, alt = Math.max(5, c.y - at(c.x, c.z));
      const hl = Math.hypot(look.x, look.z) || 1;
      const ahead = Math.max(50, Math.min(mix(400, 220, sm(30, 50, cam.fov || 60)), (alt / Math.max(0.15, -look.y)) * hl * 1.1));
      const fx = c.x + (look.x / hl) * ahead, fzz = c.z + (look.z / hl) * ahead, fy = at(fx, fzz);
      // Whole texels, so the shadows do not crawl as the craft moves.
      const tu = (WIDE / RES) * 8, tv = (TALL / RES) * 8;
      cu = Math.round(fu(fx, fy, fzz) / tu) * tu; cv = Math.round(fv(fx, fy, fzz) / tv) * tv;
      z0 = Math.round(fz(fx, fy, fzz) / 50) * 50;
      const B = U.asmkB.value, K = U.asmkK.value, S = U.asmkL.value;
      B[0] = cu; B[1] = cv; K[2] = z0;
      S[0] = L.x; S[1] = L.y; S[2] = L.z;
      // The card's turn, as airfire.js sets it, seen from the sun.
      const kk = 1 / (1 + L.y);
      const rx = 1 - L.x * L.x * kk, ry = -L.x, rz = -L.x * L.z * kk;
      const ux = L.x * L.z * kk, uy = L.z, uz = L.z * L.z * kk - 1;
      splat.m.uniforms.uAx.value.set(fu(rx, ry, rz), fv(rx, ry, rz), fu(ux, uy, uz), fv(ux, uy, uz));
      const W = host.wind || { x: 0, z: 0 }, ws = Math.hypot(W.x, W.z);
      const a = fu(W.x, 0, W.z), b = fv(W.x, 0, W.z), al = Math.hypot(a, b) || 1;
      wu = ws > 0.01 ? a / al : 1; wv = ws > 0.01 ? b / al : 0;
      wl = 0.25 * sat(ws / 4);
      n = 0; area = 0;
      kit.stamp++; kit.n = 0;
      cam.updateMatrixWorld();
      kit.eye.setFromProjectionMatrix(kit.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      collect(dt);
      // Many columns ease off together, and the open sunlight makes up for what they take.
      let crowd = 1 / Math.sqrt(1 + Math.max(0, area - T.crowd) / T.crowd);
      const e = 1 - Math.exp(-dt * 2.5);
      if (!n) cur.seen = 0;
      else if (!(cur.seen > 0) || tick % 4 === 0) cur.seen = inView(fy, 1);
      const seen = cur.seen * crowd * cur.s;
      // Never take more from the view than the open sunlight can give back.
      const most = T.lift / (T.hold + T.lift);
      if (seen > most) crowd *= most / seen;
      cur.crowd = mix(cur.crowd, crowd, e);
      const view = Math.min(seen, most);
      const lift = Math.min(T.lift, (T.hold * view) / (1 - view));
      cur.lift = mix(cur.lift, lift, e);
      if (!n && cur.lift < 0.002) cur.lift = 0;
      stats.lift = cur.lift; stats.view = view;
      K[1] = cur.s * cur.crowd; K[3] = 1;
      U.asmkW.value[0] = T.built; U.asmkW.value[1] = T.unit; U.asmkW.value[2] = T.ground;
      kit.gu.uAsEye.value.set(c.x, c.y, c.z, 1);
      kit.g.instanceCount = kit.n;
      if (kit.n) { kit.tb.clearUpdateRanges(); kit.tb.addUpdateRange(0, kit.n * 4); kit.tb.needsUpdate = true; }
      if (n && !api.skip.draw) draw();
      let on = 0; for (let i = 0; i < cols.length; i++) if (cols[i].seen === tick) on++; stats.columns = on; stats.puffs = n; stats.tiles = kit.n;
      apply();
      if (api.timing) stats.ms = performance.now() - t0;
    } catch (e) { fail(e); clear(); }
  }

  /** The same sum as the shaders, without the billows, at a point in the world. */
  function litAt(x, y, z) {
    const K = U.asmkK.value;
    if (!K[0]) return 1;
    const u = fu(x, y, z), v = fv(x, y, z), w = fz(x, y, z);
    let tau = 0, d = 0, r = 0;
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, du = u - data[o], dv = v - data[o + 1], R = data[o + 4];
      const a = (du * data[o + 12] + dv * data[o + 13]) / data[o + 11], b = -du * data[o + 13] + dv * data[o + 12];
      const q = (a * a + b * b) / (R * R);
      if (q >= 1) continue;
      const t = data[o + 3] * 0.8 * (1 - sm(0.2, 1, q));
      tau += t; d += t * data[o + 2]; r += t * R;
    }
    if (tau < 0.002) return 1;
    const behind = sm(-0.5, 0.6, (d / tau + K[2] - w) / Math.max(1, r / tau));
    return 1 - T.ground * (1 - Math.exp(-tau * behind * K[3] * 0.7)) * K[1];
  }

  function undress(on) { undressed = !!on; apply(); }
  function setAir(on) { air = !!on; apply(); }

  function leave() {
    job = jobW = null;
    if (cur && cur.sun && cur.base != null) cur.sun.intensity = cur.base;
    if (cur) cur.base = null;
    clear();
    cur = null; undressed = false; early = null;
    U.asmkK.value[0] = 0;
    if (kit && kit.group.parent) kit.group.parent.remove(kit.group);
    stats.strength = 0;
  }

  const api = (D.AirSmokeShade = {
    off: false, mute: false, skip: {}, broken: false, timing: false, stats, T, U, MOST, RES,
    install, land, unit, lend, prepare, probe, enter, apply, light, update, undress, setAir, leave, clear, litAt, fall, strength,
    debug: () => cur && { cur, kit, rt, data, cols, n, splat, undressed, air },
    util: { splice, fall, strength, OFF },
  });

  // Install with the other shared light code, before any material is linked.
  if (D.FPShadows && D.FPShadows.create) {
    const make = D.FPShadows.create;
    D.FPShadows.create = function (three) {
      const out = make.apply(this, arguments);
      try { install(three); } catch (e) { fail(e); }
      return out;
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
