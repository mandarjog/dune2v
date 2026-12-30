/* global Dune2 */
/** Lighting moods for the 3D view, plus the sky dome and mountain horizon that show them. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const MOODS = {
    sunset: {
      label: 'Sunset',
      elevation: 15,
      azimuth: 215,
      sun: [1.0, 0.66, 0.38],
      sunIntensity: 3.4,
      hemiSky: [0.72, 0.74, 0.82],
      hemiGround: [0.42, 0.28, 0.16],
      hemiIntensity: 0.55,
      env: 1.0,
      exposure: 1.0,
      skyGain: 0.85,
      skyTint: [1.08, 0.98, 0.9],
      glow: [1.0, 0.62, 0.3],
      glowStrength: 1.0,
      fog: [0.42, 0.34, 0.28],
      fogDensity: 0.0013,
      horizonTint: [1.05, 0.78, 0.62],
      horizonGain: 0.62,
      horizonHaze: 0.35,
      airScatter: [0.55, 0.29, 0.11],
      airCool: [0.8, 0.82, 0.92],
      airPlain: [0.97, 0.86, 0.74],
      airK: 1.0,
      hazeTint: [1.06, 1.3, 1.5],
      hazeGlow: [0.62, 0.27, 0.03],
      hazeK: 0.75,
      dust: [0.72, 0.5, 0.32],
      shadowTint: [0.93, 0.97, 1.07],
      lightTint: [1.07, 1.0, 0.9],
      saturation: 1.1,
      contrast: 1.08,
    },
    overcast: {
      label: 'Overcast',
      elevation: 48,
      azimuth: 140,
      sun: [0.86, 0.88, 0.92],
      sunIntensity: 1.2,
      hemiSky: [0.62, 0.68, 0.78],
      hemiGround: [0.36, 0.28, 0.2],
      hemiIntensity: 0.8,
      env: 1.1,
      exposure: 0.95,
      skyGain: 0.95,
      skyTint: [0.95, 0.98, 1.04],
      glow: [0.8, 0.82, 0.85],
      glowStrength: 0.0,
      fog: [0.3, 0.31, 0.33],
      fogDensity: 0.0018,
      horizonTint: [0.8, 0.78, 0.78],
      horizonGain: 0.5,
      horizonHaze: 0.5,
      airScatter: [0.07, 0.07, 0.07],
      airCool: [0.88, 0.92, 1.0],
      airPlain: [0.96, 0.9, 0.84],
      airK: 1.0,
      hazeTint: [1.16, 1.33, 1.52],
      hazeGlow: [0.05, 0.05, 0.05],
      hazeK: 0.7,
      dust: [0.5, 0.4, 0.3],
      shadowTint: [0.94, 0.97, 1.04],
      lightTint: [1.06, 1.0, 0.92],
      saturation: 1.1,
      contrast: 1.15,
    },
  };
  const NAMES = Object.keys(MOODS);
  const chosen = new WeakMap();
  // The sky drifts from one mood to the other and rests at each extreme.
  const FADE = 180;
  const HOLD = 60;
  const CYCLE = 2 * (FADE + HOLD);

  function param() {
    if (typeof location === 'undefined') return null;
    const m = (new URLSearchParams(location.search).get('mood') || '').toLowerCase();
    return MOODS[m] ? m : null;
  }

  function clock(game) {
    let c = chosen.get(game.map);
    if (!c) {
      D.FPMood.set(game, param() || NAMES[Math.floor(Math.random() * NAMES.length)]);
      c = chosen.get(game.map);
    }
    return c;
  }

  // Haze seen from the ground, shared by the fog on every surface, the sky and the mountains.
  // gSun: way to the sun, and how strongly it colors the air (0 leaves the plain fog).
  // gGlow: light scattered forward through the air. gCool: tint of the air across and away from the sun.
  // gEdge: map width and depth, and where beyond them the ground has melted into the air.
  const GROUND_AIR = `
    uniform vec4 gSun; uniform vec4 gGlow; uniform vec4 gCool; uniform vec4 gEdge; uniform vec4 gPlainC;
    float gFacing(vec3 d){ return dot(normalize(d.xz + 1e-5), normalize(gSun.xz + 1e-5)); }
    vec3 gAir(vec3 fog, vec3 d){
      float k = gSun.w;
      float f = gFacing(d);
      float s = max(dot(d, gSun.xyz), 0.0);
      // A low sun lights a long stretch of the horizon; a high one keeps its glow around itself.
      float low = 1.0 - smoothstep(0.2, 0.85, gSun.y);
      float up = smoothstep(0.0, 0.3, d.y);
      vec3 c = fog * mix(vec3(1.0), gCool.rgb, k * (1.0 - smoothstep(-0.6, 0.9, f)));
      c *= mix(vec3(1.0), vec3(0.97, 1.0, 1.08), k * up);
      float w = max(f, 0.0);
      float fwd = w * w * w * (0.12 + 0.3 * low) * (1.0 - 0.5 * up) + pow(s, 7.0) * 0.45 + pow(s, 40.0) * 0.5;
      // The faintest warmth returns opposite a low sun.
      fwd += low * 0.05 * smoothstep(0.3, 1.0, -f);
      return c + gGlow.rgb * fwd * k;
    }
    // Where the open desert runs out, the air carries the color of the sand.
    vec3 gPlain(vec3 air){ return air * mix(vec3(1.0), gPlainC.rgb, gSun.w); }
  `;
  // Dust hanging low over the battlefield. gHaze: tint of the air it is seen through, and how much of it there is.
  // gHazeGlow: sunlight thrown forward by the dust, and a slow clock that carries its banks along.
  const GROUND_HAZE = `
    uniform vec4 gHaze; uniform vec4 gHazeGlow;
    // Share of the view veiled by low dust along a ray from the eye. The first meters stay clear,
    // and the veil levels off so that far targets keep their outline.
    float gHazeK(vec3 ray, float d){
      float x = max(d - 22.0, 0.0);
      float path = x * x / (x + 70.0);
      // Thickest at the sand; roofs and cliff tops stand out above it.
      float h1 = max(cameraPosition.y + ray.y, -0.5), h0 = max(cameraPosition.y, 0.0);
      float low = exp(-h1 / 7.0) * 0.75 + exp(-(h0 + h1) / 30.0) * 0.25;
      vec2 q = (cameraPosition.xz + ray.xz * 0.8) * 0.021 + vec2(gHazeGlow.w, gHazeGlow.w * 0.6);
      float bank = 0.82 + 0.22 * sin(q.x + 1.3 * sin(q.y * 0.7)) * sin(q.y * 1.1 + 0.8 * sin(q.x * 0.9));
      return 0.44 * gHaze.w * (1.0 - exp(-path * (0.3 + 0.8 * low) * bank / 200.0));
    }
    vec3 gHazeC(vec3 fog, vec3 d){
      float f = gFacing(d);
      float w = max(f, 0.0);
      float s = max(dot(d, gSun.xyz), 0.0);
      // Dust throws sunlight forward in a broad lobe and a tight one.
      float fwd = w * w * 0.55 + w * w * w * w * w * 0.5 + pow(s, 12.0) * 0.4;
      vec3 c = fog * mix(gHaze.rgb, vec3(1.0), 0.6 * w * w);
      return c + gHazeGlow.rgb * fwd;
    }
    // Broad, fixed beams in the dust around a low sun. They are a function of direction only,
    // so they stay put as the tank drives, and they add light without laying a darker band.
    float gShafts(vec3 d){
      float s = max(dot(d, gSun.xyz), 0.0);
      // Only a low, warm sun throws beams, and only within about sixty degrees of it.
      if (s < 0.5 || gHaze.w < 0.02 || gHazeGlow.r < gHazeGlow.b + 0.08) return 0.0;
      vec3 t1 = normalize(cross(gSun.xyz, vec3(0.0, 1.0, 0.02)));
      vec3 t2 = cross(gSun.xyz, t1);
      float phi = atan(dot(d, t2), dot(d, t1));
      // A few broad lanes. The shape is fixed to the sun, so it cannot crawl or flicker.
      float beams = pow(max(sin(phi * 3.0 + 0.4), 0.0), 1.6) * 0.72 + pow(max(sin(phi * 2.0 - 1.3), 0.0), 2.2) * 0.4;
      // Strongest in the dust between the sun and the horizon, gone across the disc itself.
      float reach = smoothstep(0.5, 0.86, s) * (1.0 - smoothstep(0.99, 0.999, s));
      float low = exp(-max(d.y, 0.0) * 2.6) * smoothstep(-0.16, 0.02, d.y);
      return clamp(beams, 0.0, 1.0) * reach * low;
    }
  `;
  const airU = {
    gHaze: { value: new Float32Array([1, 1, 1, 0]) },
    gHazeGlow: { value: new Float32Array(4) },
    gSun: { value: new Float32Array([0, 1, 0, 0]) },
    gGlow: { value: new Float32Array(4) },
    gCool: { value: new Float32Array([1, 1, 1, 0]) },
    gPlainC: { value: new Float32Array([1, 1, 1, 0]) },
    gEdge: { value: new Float32Array([1000, 1000, 1400, 0]) },
  };
  let airOn = 0;
  function installAir(THREE) {
    const C = THREE.ShaderChunk;
    if (!C || C.fog_pars_fragment.includes('gSun')) return;
    // Typed arrays survive uniform cloning by reference, so one write reaches every material.
    Object.assign(THREE.UniformsLib.fog, airU);
    for (const key in THREE.ShaderLib) if (THREE.ShaderLib[key].uniforms.fogColor) Object.assign(THREE.ShaderLib[key].uniforms, airU);
    C.fog_pars_vertex += '\n#ifdef USE_FOG\nvarying vec3 vGRay;\n#endif\n';
    C.fog_vertex += '\n#ifdef USE_FOG\nvGRay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif\n';
    C.fog_pars_fragment += '\n#if defined( USE_FOG ) && defined( FOG_EXP2 )\nvarying vec3 vGRay;\n' + GROUND_AIR + GROUND_HAZE + '#endif\n';
    C.fog_fragment = `#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		if ( gSun.w > 0.0 ) {
			float gD = length( vGRay );
			vec2 gP = cameraPosition.xz + vGRay.xz;
			vec2 gO = max( -gP, gP - gEdge.xy );
			// Combat ranges keep their clarity; only the country beyond the field dissolves.
			vec3 gDir = vGRay / max( gD, 1e-3 );
			float gFar = smoothstep( gEdge.z * 0.3, gEdge.z, max( gO.x, gO.y ) );
			// Distant slopes keep some of their form instead of going flat.
			float gMid = smoothstep( 350.0, 800.0, gD ) * gSun.w;
			fogFactor *= 1.0 - 0.15 * gMid * ( 1.0 - smoothstep( 0.002, 0.004, fogDensity ) );
			fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - gFar );
			vec3 gC = gAir( fogColor, gDir );
			vec3 gF = mix( gC, gPlain( gC ), max( gFar, gMid ) );
			if ( gHaze.w > 0.0 && gD > 22.0 ) {
				float gZ = gHazeK( vGRay, gD );
				// Far off, the dust gives way to the color of the horizon.
				vec3 gZC = mix( gHazeC( fogColor, gDir ), gF, max( gFar, gMid ) );
				// Air scatters blue light more than red, which cools the distance and spares some contrast.
				float gSunward = max( gFacing( gDir ), 0.0 );
				vec3 gZs = gZ * mix( vec3( 0.88, 1.02, 1.12 ), vec3( 1.0 ), max( max( gFar, gMid ), gSunward * gSunward * ( 1.0 - smoothstep( 0.3, 0.7, gSun.y ) ) ) );
				gl_FragColor.rgb = mix( gl_FragColor.rgb, gZC, gZs );
				// Shafts brighten the dust that is already there. They do not raise the veil.
				float gSh = gShafts( gDir );
				if ( gSh > 0.0 ) gl_FragColor.rgb += gHazeGlow.rgb * gSh * min( gZ, 0.28 ) * 0.22;
			}
			gl_FragColor.rgb = mix( gl_FragColor.rgb, gF, fogFactor );
		} else gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#endif
#endif`;
  }

  const SKY_VERT = `varying vec3 vDir;
    void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
  const SKY_FRAG = `uniform sampler2D map; uniform float gain; uniform vec3 tint; uniform vec3 sunDir; uniform vec3 glow; uniform float glowK; uniform vec3 fogCol; uniform float storm; uniform sampler2D map2; uniform float blend;
    uniform float rain; uniform vec3 bolt; uniform vec2 drift; uniform vec3 murk; uniform sampler2D cloud;
    varying vec3 vDir;
    uniform float gOn;
${GROUND_AIR}${GROUND_HAZE}
    // A low deck of storm cloud, lit from within where lightning strikes. bolt: the way toward the strike, as long as it is bright.
    vec3 thunderhead(vec3 d, vec3 horizon){
      // The overcast photograph, its cloud band drawn up over more of the sky.
      float y = max(d.y, 0.0);
      vec2 o = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + drift.x * 0.05, (asin(y) / 3.1415927) * 0.62 + 0.505);
      float photo = dot(textureLod(map2, o, 0.0).rgb, vec3(0.333));
      vec2 p = d.xz / (y + 0.25) * 0.28 + drift;
      float a = texture2D(cloud, p).r, b = texture2D(cloud, p * 3.1 + 0.37).r, e = texture2D(cloud, p * 8.3 + 0.11).g;
      float n = clamp(a * 0.65 + b * 0.3 + (e - 0.5) * 0.12, 0.0, 1.0);
      float relief = clamp((photo - 0.19) * 5.0, -0.4, 0.8);
      float k = mix(1.35, 0.5, smoothstep(0.15, 0.85, n)) * (1.0 + relief);
      k *= mix(1.15, 0.75, smoothstep(0.1, 0.9, y));
      float far = 1.0 - smoothstep(-0.01, 0.16, d.y);
      vec3 col = mix(murk * k, horizon, far);
      float lit = length(bolt.xz);
      if (lit > 0.001) {
        vec3 at = normalize(vec3(bolt.x / lit, 0.3, bolt.z / lit));
        float near = max(dot(d, at), 0.0);
        col += vec3(0.62, 0.7, 1.0) * lit * (pow(near, 12.0) * 0.4 + pow(near, 80.0) * 0.7 + 0.04) * (0.3 + 1.2 * n + max(relief, 0.0)) * (1.0 - far * 0.6);
      }
      return col;
    }
    // The tank view's own skies: whole 360 degree panoramas of the upper half of the sphere.
    // gPanoK: x shows them once both have loaded, y carries the overcast deck slowly around.
    uniform sampler2D gPano; uniform sampler2D gPano2; uniform vec4 gPanoK;
    vec3 gPanoAt(sampler2D t, vec2 uv, float turn){
      return textureLod(t, vec2(uv.x + turn, clamp((uv.y - 0.5) * 2.0, 0.001, 0.999)), 0.0).rgb;
    }
    vec3 gClouds(vec3 d, vec2 uv){
      vec3 c;
      if (blend <= 0.0) c = gPanoAt(gPano, uv, 0.0);
      else if (blend >= 1.0) c = gPanoAt(gPano2, uv, gPanoK.y);
      else {
        vec3 a = gPanoAt(gPano, uv, 0.0), b = gPanoAt(gPano2, uv, gPanoK.y);
        // The overcast gathers in banks: its heavy cloud closes in first and the bright gaps last.
        // The light of the whole sky changes more evenly than the cloud shapes do.
        float gap = smoothstep(0.15, 0.31, dot(b, vec3(0.2126, 0.7152, 0.0722)));
        vec2 r = d.xz / (max(d.y, 0.0) + 0.4);
        float bank = 0.5 + 0.5 * sin(r.x * 1.9 + 1.2 * sin(r.y * 1.4 + 0.4)) * sin(r.y * 1.6 + 1.0 * sin(r.x * 1.2 + 2.0));
        float order = mix(gap, bank, 0.6);
        float k = smoothstep(0.0, 1.0, clamp(blend * 2.0 - order, 0.0, 1.0));
        // Mean colors of the two panoramas.
        const vec3 mA = vec3(0.378, 0.403, 0.389), mB = vec3(0.204, 0.224, 0.26);
        vec3 sa = a / mA;
        // Color drains from the evening sky as the weather closes in.
        sa = mix(sa, vec3(dot(sa, vec3(0.2126, 0.7152, 0.0722))), 0.6 * blend);
        c = mix(sa, b / mB, k) * mix(mA, mB, mix(blend, k, 0.4));
      }
      return pow(max(c, vec3(0.0)) / 0.3, vec3(1.25)) * 0.3 * gain * tint;
    }
    void main(){
      vec3 d = normalize(vDir);
      vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5);
      vec3 c = mix(texture2D(map, uv).rgb, texture2D(map2, uv).rgb, blend);
      c = pow(c / 0.3, vec3(1.25)) * 0.3 * gain * tint;
      float s = max(dot(d, sunDir), 0.0);
      // Kept for the command view, the flyover and the reflection map. The ground view replaces it below.
      float gOld = glowK * (1.0 - storm) * (pow(s, 5.0) * 0.2 + pow(s, 40.0) * 0.5 + pow(s, 400.0) * 1.2 + smoothstep(0.9997, 0.99985, s) * 8.0);
      c += glow * gOld;
      vec3 gSky = c;
      c = mix(c, fogCol, (1.0 - smoothstep(-0.02, 0.06, d.y)) * 0.85);
      c = mix(c, fogCol * (1.0 + max(d.y, 0.0) * 0.25), storm * 0.92);
      vec3 dustGlow = glow * glowK * smoothstep(0.3, 1.0, storm) * (pow(s, 4.0) * 0.15 + pow(s, 20.0) * 0.2) * smoothstep(0.0, 0.15, d.y);
      c += dustGlow;
      if (rain > 0.005) c = mix(c, thunderhead(d, fogCol), rain);
      if (gOn > 0.5) {
        // A small warm disc and a glare the color of the dust, instead of the shared white coin.
        gSky -= glow * gOld;
        // Clouds from the full panoramas; the sun, glare and haze below are laid over them as before.
        if (gPanoK.x > 0.0) gSky = mix(gSky, gClouds(d, uv), gPanoK.x);
        float a2 = max(1.0 - s, 0.0);
        float kSun = glowK * (1.0 - storm);
        float limb = exp(-a2 * 14000.0);
        float aure = exp(-a2 * 480.0);
        float glare = exp(-a2 * 42.0);
        float wide = exp(-a2 * 9.0);
        float lum = dot(max(gSky, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
        float gap = smoothstep(0.05, 0.55, lum);
        // Clouds on the sun's side of the sky take its warmth. Red stays at or above one,
        // the blue only eases, and it is gone well before a view aimed away from the sun.
        gSky *= mix(vec3(1.0), vec3(1.12, 1.04, 0.92), exp(-a2 * 6.0) * kSun);
        vec3 core = mix(glow, vec3(1.0, 0.95, 0.82), 0.55);
        vec3 aureC = mix(gHazeGlow.rgb, glow, 0.55);
        gSky += core * limb * (0.7 + 0.85 * gap) * kSun;
        gSky += aureC * aure * 0.7 * kSun;
        gSky += glow * glare * 0.14 * kSun;
        gSky += gHazeGlow.rgb * wide * (0.04 + 0.05 * gHaze.w) * kSun;
        gSky += (gHazeGlow.rgb * 1.35 + glow * 0.28) * gShafts(d) * kSun;
        vec3 gA = gAir(fogCol, d);
        float gF = max(gFacing(d), 0.0) * glowK;
        float gTop = 0.09 + 0.06 * gF * gF;
        float gV = 1.0 - smoothstep(0.0, gTop, d.y);
        // The same dust lights the low sky around the sun.
        float gW = max(gFacing(d), 0.0);
        gSky += gHazeGlow.rgb * gHaze.w * (1.0 - storm) * gW * gW * gW * exp(-max(d.y, 0.0) * 5.0) * 0.22;
        c = mix(gSky, gA, gV * gV);
        c = mix(c, gA * (1.0 + max(d.y, 0.0) * 0.25), storm * 0.92) + dustGlow;
        if (rain > 0.005) c = mix(c, thunderhead(d, gA), rain);
      }
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // Panoramas for the tank view alone. The other views and the reflections keep the shared skies.
  const panoU = { gPano: { value: null }, gPano2: { value: null }, gPanoK: { value: new Float32Array(4) } };
  let panoAsked = false, panoReady = false, panoShown = 0, panoSeen = 0;
  function loadPanos(THREE) {
    if (panoAsked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    panoAsked = true;
    const loader = new THREE.TextureLoader();
    const one = (name) => loader.loadAsync(new URL('assets/fp/pano_' + name + '.jpg', document.baseURI).href).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      return t;
    });
    Promise.all(NAMES.map(one)).then(([a, b]) => {
      panoU.gPano.value = a;
      panoU.gPano2.value = b;
      panoReady = true;
    }, () => { panoAsked = false; });
  }
  /** Panoramas that arrive after the ground view is up fade in over the shared skies. */
  function showPanos(on, clock) {
    const u = panoU.gPanoK.value;
    // The overcast deck drifts about a tenth of a degree a second. The sunset stays fixed to its sun.
    u[1] = (clock * 0.0003) % 1;
    if (panoShown >= 1) return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (!on) panoSeen = 0;
    if (panoReady) {
      panoShown = !on || !panoSeen ? 1 : Math.min(1, panoShown + Math.min(0.1, (now - panoSeen) / 1000) / 1.5);
      u[0] = panoShown;
    }
    if (on) panoSeen = now || 1;
  }

  const HOR_VERT = `varying vec2 vUv; varying vec3 vW;
    void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  // horizon.jpg holds the mountains in its top half and their coverage mask in the bottom half.
  const HOR_FRAG = `uniform sampler2D map; uniform vec3 tint; uniform float gain; uniform float haze; uniform vec3 fogCol; uniform vec3 sunDir; uniform vec3 glow; uniform float glowK;
    varying vec2 vUv; varying vec3 vW;
    uniform float gOn; uniform float gVeil; uniform float gWet;
    ${GROUND_AIR}${GROUND_HAZE}
    float gH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float gN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(gH(i), gH(i + vec2(1, 0)), f.x), mix(gH(i + vec2(0, 1)), gH(i + vec2(1, 1)), f.x), f.y); }
    float gMask(float u, float v){ return texture2D(map, vec2(u, clamp(v, 0.01, 0.99) * 0.5)).r; }
    // Rock of the panorama: x is its brightness, y its cover. The rim is trimmed and read from inside the rock.
    vec2 gRock(float u, float v){
      float m = gMask(u, v);
      float m2 = min(gMask(u, v + 0.006), min(gMask(u + 0.0003, v + 0.003), gMask(u - 0.0003, v + 0.003)));
      float cover = smoothstep(0.2, 0.75, mix(m, m2, 0.5)) * step(v, 0.97);
      float inner = (1.0 - smoothstep(0.4, 0.9, gMask(u, v + 0.015))) * 0.012;
      vec3 c = texture2D(map, vec2(u, 0.5 + clamp(v - inner, 0.01, 0.99) * 0.5)).rgb;
      return vec2(dot(c, vec3(0.2126, 0.7152, 0.0722)), cover);
    }
    vec4 gOver(vec4 b, vec3 c, float a){ return vec4(c * a + b.rgb * (1.0 - a), a + b.a * (1.0 - a)); }
    // Ping-pong along a stretch of the panorama that is solid rock.
    float gSpan(float x, float a, float b){ return mix(a, b, abs(fract(x) * 2.0 - 1.0)); }
    vec4 gRange(vec3 d){
      vec3 A = gAir(fogCol, d);
      vec3 G = gPlain(A);
      float e = d.y; // sine of the elevation
      float f = gFacing(d);
      float lit = glowK * (1.0 - gVeil);
      float back = smoothstep(0.1, 1.0, f) * lit;
      float front = smoothstep(0.2, -1.0, f) * lit;
      float low = 1.0 - smoothstep(0.2, 0.85, gSun.y);
      // Air between the ranges is cooler than the dust lying on the plain.
      vec3 hi = A * mix(vec3(1.0), vec3(0.92, 0.95, 1.06), smoothstep(0.0, 0.09, e) * (1.0 - back) * (1.0 - gVeil));
      vec3 rock = tint * gain * mix(vec3(1.0), vec3(1.3, 1.08, 0.9), front) * (1.0 - 0.5 * back);
      rock *= mix(1.0, 0.9 + 0.15 * low, lit);
      float u = vUv.x;
      vec2 r = normalize(d.xz + 1e-5);
      float keep = 1.0 - gVeil;
      vec4 o = vec4(0.0);
      float v = 0.385 + e * 3.75;

      // A farther range, low and almost lost in the air.
      float gate = gN(r * 2.2 + 8.0);
      vec2 q = gRock(u + 0.43, 0.40 + e * 4.2 + 0.36 * (1.0 - smoothstep(0.4, 0.8, gate)));
      float rel = clamp(q.x / 0.22, 0.5, 1.8);
      vec3 c = rock * 0.22 * mix(1.0, rel, 0.6);
      o = gOver(o, mix(hi, c, (0.26 - 0.06 * gWet) * keep), q.y);

      // The main range. Haze pools at its foot and thins toward the peaks.
      q = gRock(u, v);
      rel = clamp(q.x / 0.22, 0.45, 2.0);
      float broad = gN(r * 4.0 + 3.0);
      c = rock * 0.21 * max(mix(1.0, rel, 1.3 - 0.5 * back), 0.2);
      float depth = 0.18 + 0.18 * broad + 0.14 * gWet + 0.04 * back;
      float clear = (1.0 - depth) * mix(0.55, 1.0, smoothstep(0.005, 0.065, e)) * keep;
      o = gOver(o, mix(hi, c, clear), q.y);

      // Foothills: nearer spurs, cut from the same country and pressed low.
      float swell = smoothstep(0.3, 0.75, gN(r * 3.5 + 17.0));
      float v1 = 0.40 + (e + 0.003) * 6.5 + 0.12 * (1.0 - swell);
      q = gRock(gSpan(u * 1.5 + 0.2, 0.03, 0.5), v1);
      rel = clamp(q.x / 0.22, 0.5, 1.9);
      c = rock * vec3(1.08, 1.0, 0.92) * 0.22 * max(mix(1.0, rel, 1.1 - 0.4 * back), 0.5);
      clear = (0.66 - 0.2 * gWet - 0.12 * back) * mix(0.65, 1.0, smoothstep(0.0, 0.04, e)) * keep;
      o = gOver(o, mix(mix(G, A, smoothstep(0.0, 0.04, e)), c, clear), q.y);

      float swell2 = smoothstep(0.25, 0.75, gN(r * 5.0 + 51.0));
      float v2 = 0.50 + (e + 0.003) * 8.0 + 0.1 * (1.0 - swell2);
      q = gRock(gSpan(u * 2.5 + 0.6, 0.76, 0.99), v2);
      rel = clamp(q.x / 0.22, 0.55, 1.8);
      c = mix(rock * 0.24, G * 0.6, 0.4) * max(mix(1.0, rel, 1.0), 0.6);
      clear = (0.75 - 0.25 * gWet - 0.15 * back) * keep;
      o = gOver(o, mix(G, c, clear), q.y);
      // The foot of the hills is the same far plain the ground ends in.
      vec3 res = o.rgb / max(o.a, 1e-3);
      // Low dust lies along the foot of the ranges too.
      float pool = gHaze.w * exp(-max(e, 0.0) / 0.022) * (0.75 + 0.5 * broad);
      res = mix(res, mix(gHazeC(fogCol, d), A, 0.35), 0.4 * min(pool, 1.0));
      // The same beams cross in front of the ranges, and fade before the plain's color takes over.
      res += gHazeGlow.rgb * gShafts(d) * glowK * (1.0 - gVeil) * 0.45;
      float foot = 1.0 - smoothstep(-0.001, 0.006, e);
      return vec4(mix(res, G, foot), mix(o.a, 1.0, foot));
    }
    void main(){
      float v = clamp(vUv.y, 0.01, 0.99) * 0.5;
      vec3 c = texture2D(map, vec2(vUv.x, 0.5 + v)).rgb;
      float a = texture2D(map, vec2(vUv.x, v)).r;
      a = smoothstep(0.1, 0.6, a);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 col = mix(vec3(l), c, 0.35) * tint * gain;
      vec3 d = normalize(vW - cameraPosition);
      float s = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
      col += glow * glowK * pow(s, 8.0) * 0.25;
      float base = 1.0 - smoothstep(0.30, 0.48, vUv.y);
      col = mix(col, fogCol, clamp(haze + base * (1.0 - haze), 0.0, 1.0));
      if (gOn > 0.5) { vec4 g = gRange(d); col = g.rgb; a = g.a; }
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  D.FPMood = {
    names: NAMES,
    get(name) {
      return MOODS[name] || MOODS.sunset;
    },

    /** Testing sessions may pick the mood by hand. */
    selectable(game) {
      return !!game && (game.scenario === 'mass' || !!(D.config.features && D.config.features.debugCheats) || !!param());
    },

    FADE,
    HOLD,

    /** The mood nearest the current sky. Each game starts at a random one unless testing chose one. */
    forGame(game) {
      return D.FPMood.blend(game) < 0.5 ? NAMES[0] : NAMES[1];
    },

    /** Jump to a mood and hold it there before drifting on. */
    set(game, name) {
      if (game && game.map && MOODS[name]) chosen.set(game.map, { t: name === NAMES[0] ? 0 : FADE + HOLD });
    },

    next(game) {
      const cur = D.FPMood.forGame(game);
      const n = NAMES[(NAMES.indexOf(cur) + 1) % NAMES.length];
      D.FPMood.set(game, n);
      return n;
    },

    /** Advance the sky cycle by real seconds. */
    update(game, dt) {
      if (!game || !game.map) return;
      const c = clock(game);
      c.t = (c.t + dt) % CYCLE;
    },

    /** 0 at Sunset, 1 at Overcast. */
    blend(game) {
      const t = clock(game).t;
      const half = FADE + HOLD;
      const k = Math.max(0, Math.min(1, ((t % half) - HOLD) / FADE));
      const e = k * k * (3 - 2 * k);
      return t < half ? e : 1 - e;
    },

    /** Lighting values mixed between the two moods. */
    mix(k) {
      const A = MOODS[NAMES[0]];
      const B = MOODS[NAMES[1]];
      const out = {};
      for (const key in A) {
        const a = A[key];
        const b = B[key];
        if (Array.isArray(a)) out[key] = a.map((v, i) => v + (b[i] - v) * k);
        else if (typeof a === 'number') out[key] = a + (b - a) * k;
        else out[key] = k < 0.5 ? a : b;
      }
      return out;
    },

    sunDir(THREE, m) {
      const el = (m.elevation * Math.PI) / 180;
      const az = (m.azimuth * Math.PI) / 180;
      return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
    },

    /** Sky dome and the panorama horizon ring. */
    create(THREE, scene) {
      installAir(THREE);
      loadPanos(THREE);
      const gOn = { value: 0 };
      const v3 = () => ({ value: new THREE.Vector3() });
      const skyMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: null }, gain: { value: 1 }, tint: v3(), sunDir: v3(), glow: v3(), glowK: { value: 0 }, fogCol: v3(), storm: { value: 0 }, map2: { value: null }, blend: { value: 0 }, rain: { value: 0 }, bolt: v3(), drift: { value: new THREE.Vector2() }, murk: v3(), cloud: { value: null }, gOn, ...airU, ...panoU },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      });
      const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), skyMat);
      sky.name = 'sky';
      sky.frustumCulled = false;
      sky.renderOrder = -10;

      const R = 3000;
      // The panorama spans half the circle and is mirrored across the other half.
      const H = ((Math.PI * R) / 4096) * 192 * 1.8;
      const geo = new THREE.CylinderGeometry(R, R, H, 128, 1, true);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, -uv.getX(i) * 2);
      geo.translate(0, H * (0.5 - 64 / 192), 0);
      const horMat = new THREE.ShaderMaterial({
        uniforms: {
          map: { value: D.FPAssets.horizon },
          tint: v3(),
          gain: { value: 1 },
          haze: { value: 0.4 },
          fogCol: v3(),
          sunDir: v3(),
          glow: v3(),
          glowK: { value: 0 },
          gOn, ...airU, gVeil: { value: 0 }, gWet: { value: 0 },
        },
        vertexShader: HOR_VERT,
        fragmentShader: HOR_FRAG,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
      });
      const horizon = new THREE.Mesh(geo, horMat);
      horizon.name = 'horizon';
      horizon.frustumCulled = false;
      horizon.renderOrder = -5;
      scene.add(sky, horizon);

      const envs = {};
      skyMat.uniforms.map.value = D.FPAssets.skies[NAMES[0]];
      skyMat.uniforms.map2.value = D.FPAssets.skies[NAMES[1]];

      function paint(m, k, dir) {
        const su = skyMat.uniforms;
        su.blend.value = k;
        su.gain.value = m.skyGain;
        su.tint.value.fromArray(m.skyTint);
        su.sunDir.value.copy(dir);
        su.glow.value.fromArray(m.glow);
        su.glowK.value = m.glowStrength;
        su.fogCol.value.fromArray(m.fog);
        const hu = horMat.uniforms;
        hu.tint.value.fromArray(m.horizonTint);
        hu.gain.value = m.horizonGain;
        hu.haze.value = m.horizonHaze;
        hu.fogCol.value.fromArray(m.fog);
        hu.sunDir.value.copy(dir);
        hu.glow.value.fromArray(m.glow);
        hu.glowK.value = m.glowStrength;
        hu.gWet.value = k;
      }

      // Reflections follow the sky in a few precomputed steps.
      const ENV_STEPS = 8;
      /** Nothing is released before the last step is built, so the steps share their compiled shaders. */
      function buildEnvs(renderer) {
        const spent = [];
        for (let i = 0; i <= ENV_STEPS; i++) {
          const e = i / ENV_STEPS;
          const m = D.FPMood.mix(e);
          paint(m, e, D.FPMood.sunDir(THREE, m));
          const envScene = new THREE.Scene();
          const envMat = skyMat.clone();
          envMat.uniforms.glowK.value = m.glowStrength * 0.3;
          envMat.uniforms.storm.value = 0;
          envMat.uniforms.rain.value = 0;
          envMat.uniforms.gOn.value = 0;
          envMat.uniforms.fogCol.value.set(0.3, 0.22, 0.15);
          envScene.add(new THREE.Mesh(sky.geometry, envMat));
          const pmrem = new THREE.PMREMGenerator(renderer);
          envs[i] = pmrem.fromScene(envScene, 0.02).texture;
          spent.push(pmrem, envMat);
        }
        for (const x of spent) x.dispose();
      }

      return {
        sky,
        horizon,
        /** Show the sky at blend k between Sunset (0) and Overcast (1). */
        apply(k, renderer) {
          // Build every reflection step up front so the drift never hitches.
          if (!envs[0]) buildEnvs(renderer);
          const env = envs[Math.round(k * ENV_STEPS)];
          const m = D.FPMood.mix(k);
          const dir = D.FPMood.sunDir(THREE, m);
          paint(m, k, dir);
          return { mood: m, sunDir: dir, env };
        },
        /** Veil the sky and mountains with blowing sand. */
        weather(m, fog, k) {
          const su = skyMat.uniforms;
          const hu = horMat.uniforms;
          su.storm.value = k;
          su.fogCol.value.set(fog.r, fog.g, fog.b);
          hu.fogCol.value.set(fog.r, fog.g, fog.b);
          hu.haze.value = m.horizonHaze + (1 - m.horizonHaze) * k;
          hu.gVeil.value = k;
        },
        /** Close the sky with storm cloud. Call after weather(). */
        rain(m, k, layer) {
          const su = skyMat.uniforms, hu = horMat.uniforms;
          su.rain.value = k;
          hu.gVeil.value += (1 - hu.gVeil.value) * 0.6 * k;
          hu.gain.value = m.horizonGain * (1 - 0.55 * k);
          su.glowK.value = hu.glowK.value = m.glowStrength * (1 - k);
          if (k <= 0) return;
          const ax = layer.aim, c = layer.GLOOM;
          su.cloud.value = layer.tex;
          su.murk.value.set(c[0], c[1], c[2]);
          su.bolt.value.set(ax.x * layer.flash, 0, ax.z * layer.flash);
          su.drift.value.set(layer.drift.x, layer.drift.y);
          hu.haze.value += (0.8 - hu.haze.value) * k * 0.9;
        },
        /** Color the air seen from the ground by the sun. `clear` is 1 in fair weather and 0 when the sun is hidden. */
        air(m, dir, clear, map, on, clock) {
          gOn.value = on ? 1 : 0;
          showPanos(on, clock || 0);
          airOn = on ? Math.max(0.001, m.airK * clear) : 0;
          airU.gSun.value.set([dir.x, dir.y, dir.z, 0]);
          airU.gGlow.value.set(m.airScatter);
          airU.gCool.value.set(m.airCool);
          airU.gPlainC.value.set(m.airPlain);
          // Rain lays the dust and a sandstorm has its own. `clear` falls to 0.2 or less in either.
          const fair = Math.max(0, Math.min(1, (clear - 0.25) / 0.5));
          airU.gHaze.value.set(m.hazeTint);
          airU.gHaze.value[3] = on ? m.hazeK * fair * fair * (3 - 2 * fair) : 0;
          airU.gHazeGlow.value.set(m.hazeGlow);
          airU.gHazeGlow.value[3] = (clock || 0) * 0.06;
          if (map) {
            const T = D.FPFrame.TILE, W = map.width * T, H = map.height * T;
            airU.gEdge.value.set([W, H, Math.min(1300, Math.max(W, H) * 1.4), 0]);
          }
        },
        /** Only the ground view's own frame is drawn through this air. */
        airPass(on) {
          airU.gSun.value[3] = on ? airOn : 0;
        },
        follow(cam) {
          sky.position.copy(cam);
          horizon.position.set(cam.x, cam.y * 0.6 - 20, cam.z);
        },
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
