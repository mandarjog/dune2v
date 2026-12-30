/* global Dune2 */
/**
 * A second, finer sun shadow map around the camera of the ground view.
 *
 * The same helper light carries the ground view's own lighting: shadows that soften with
 * distance from their caster, sunlight bounced up off the sand, and shade beneath hulls.
 *
 * A helper light, which adds no direct light, carries the extra map. It is in the scene only while a ground-view
 * frame is drawn, and the shader changes apply only when two directional shadows exist,
 * so the command view, the flyover and the inset keep the stock single-shadow shaders.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SIZE = 2048;
  const R = 22; // half width in meters: about 2.1 cm per texel
  const AHEAD = 13; // the map sits mostly in front of the camera
  const BACK = 200; // how far toward the sun casters are still caught
  const NEAR = 5, FAR = BACK + 120;
  const RANGE = FAR - NEAR;

  const BOTH = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const look = (i) => `getShadow( directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, directionalLightShadows[ ${i} ].shadowIntensity, directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ] )`;

  const f5 = (v) => v.toFixed(5);
  const disk = (n, turn) => Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996323 + turn;
    return `vec2(${f5(r * Math.cos(a))}, ${f5(r * Math.sin(a))})`;
  }).join(', ');
  const SEEK = 8, TAPS = 24, HULLS = 16;
  const hullU = {
    sunHullA: { value: new Float32Array(HULLS * 4) },
    sunHullB: { value: new Float32Array(HULLS * 4) },
    sunHullBox: { value: new Float32Array([1, 1, 0, 0]) },
    sunHullN: { value: new Float32Array(1) },
  };

  // Contact-hardening shadows: the penumbra widens with the distance from caster to receiver.
  // Taps sit in a fixed pattern in the light's frame, so the edge neither shimmers nor grains.
  const FILTER = `
	#if NUM_DIR_LIGHT_SHADOWS == 2
	const float SUN_W = ${f5(2 * R)}, SUN_D = ${f5(RANGE)}, SUN_TX = ${f5(1 / SIZE)};
	const vec2 sunSeek[${SEEK}] = vec2[${SEEK}](${Array.from({ length: SEEK }, (_, i) => { const a = (i / SEEK) * Math.PI * 2 + 0.3, r = i % 2 ? 0.55 : 1; return `vec2(${f5(r * Math.cos(a))}, ${f5(r * Math.sin(a))})`; }).join(', ')});
	const vec2 sunDisk[${TAPS}] = vec2[${TAPS}](${disk(TAPS, 0.7)});
	float sunDepth( vec2 uv ) { return unpackRGBAToDepth( textureLod( directionalShadowMap[ 1 ], uv, 0.0 ) ); }
	float sunNear( vec2 slope ) {
		vec3 c = vDirectionalShadowCoord[ 1 ].xyz;
		c.z += directionalLightShadows[ 1 ].shadowBias;
		// shadowIntensity of the helper light carries how fast the penumbra opens.
		float open = directionalLightShadows[ 1 ].shadowIntensity;
		float most = clamp( open * 10.0, 0.2, 0.24 ) / SUN_W;
		float d0 = c.z - sunDepth( c.xy );
		float sum = max( d0, 0.0 ), hits = step( 1e-7, d0 );
		for ( int i = 0; i < ${SEEK}; i ++ ) {
			vec2 o = sunSeek[ i ] * most;
			float d = c.z + dot( slope, o ) - sunDepth( c.xy + o );
			if ( d > 0.0 ) { sum += d; hits += 1.0; }
		}
		if ( hits == 0.0 ) return 1.0;
		if ( hits > ${SEEK}.5 ) return 0.0;
		float r = min( most, ( sum / hits ) * SUN_D * open / SUN_W );
		if ( r < 1.6 * SUN_TX ) return ${look(1).replace('directionalLightShadows[ 1 ].shadowIntensity', '1.0')};
		r = max( r, 1.6 * SUN_TX );
		float z = c.z - r * SUN_W * 0.12 / SUN_D;
		float lit = 0.0, tot = 0.0;
		for ( int i = 0; i < ${TAPS}; i ++ ) {
			vec2 o = sunDisk[ i ] * r;
			float w = 1.0 - 0.85 * dot( sunDisk[ i ], sunDisk[ i ] );
			lit += w * step( z + dot( slope, o ), sunDepth( c.xy + o ) );
			tot += w;
		}
		return lit / tot;
	}
	float sunShadow( vec2 slope ) {
		vec2 e = abs( vDirectionalShadowCoord[ 1 ].xy - 0.5 ) * 2.0;
		float m = max( e.x, e.y );
		float z = vDirectionalShadowCoord[ 1 ].z;
		if ( z <= 0.0 || z >= 1.0 ) m = 1.0;
		float wide = smoothstep( 0.72, 0.97, m );
		float a = wide < 1.0 ? sunNear( slope ) : 1.0;
		if ( wide <= 0.0 ) return a;
		float w = ${look(0)};
		// Through the gun sight the wide map's border may cross the picture: let it fade.
		float lensQ = floor( directionalLightShadows[ 1 ].shadowRadius );
		if ( lensQ > 0.0 ) {
			vec2 b = abs( vDirectionalShadowCoord[ 0 ].xy - 0.5 ) * 2.0;
			w = mix( w, 1.0, smoothstep( 0.8, 0.99, max( b.x, b.y ) ) * min( lensQ / 16.0, 1.0 ) );
		}
		return mix( a, w, wide );
	}
	// Shade the hulls of nearby tanks cast on the ground beneath them, whatever the sun does.
	#ifdef SUN_GROUND
	uniform vec4 sunHullA[ ${HULLS} ]; // center x, z and the hull's axis
	uniform vec4 sunHullB[ ${HULLS} ]; // half width, half length, strength, reach squared
	uniform vec4 sunHullBox; uniform float sunHullN;
	float sunUnder( vec2 p ) {
		if ( p.x < sunHullBox.x || p.y < sunHullBox.y || p.x > sunHullBox.z || p.y > sunHullBox.w ) return 0.0;
		float open = 1.0;
		for ( int i = 0; i < ${HULLS}; i ++ ) {
			if ( float( i ) >= sunHullN ) break;
			vec4 A = sunHullA[ i ], B = sunHullB[ i ];
			vec2 o = p - A.xy;
			if ( dot( o, o ) > B.w ) continue;
			vec2 q = abs( vec2( dot( o, vec2( A.w, -A.z ) ), dot( o, A.zw ) ) ) - B.xy + 0.5;
			float d = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - 0.5;
			float tight = 1.0 - smoothstep( -0.6, 1.3, d );
			float broad = 1.0 - smoothstep( -0.3, 3.2, d );
			open *= 1.0 - B.z * ( 0.52 * tight * tight + 0.34 * broad * broad );
		}
		return 1.0 - open;
	}
	#endif
	#endif
`;

  // Whatever hides the sun hides some sky too. With a low sun and a bright sky the cast
  // shadow alone is faint, so ground lying in it also loses a share of the sky light.
  const DEPTH = `${BOTH} && defined( RE_Direct ) && defined( RE_IndirectDiffuse )
	vec3 sunKeep = 1.0 - sunShade * vec3( 1.12, 1.0, 0.82 );
	irradiance *= sunKeep;
	#if defined( RE_IndirectSpecular )
	iblIrradiance = iblIrradiance * sunKeep + sunBounce;
	#else
	irradiance += sunBounce;
	#endif
#endif
`;
  const UNDER = `
#ifdef SUN_GROUND
${BOTH} && defined( RE_Direct ) && defined( RE_IndirectDiffuse )
	float sunHid = sunUnder( ( cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz ).xz );
	if ( sunHid > 0.0 ) {
		reflectedLight.indirectDiffuse *= 1.0 - sunHid;
		reflectedLight.directDiffuse *= 1.0 - 0.45 * sunHid;
		reflectedLight.directSpecular *= 1.0 - sunHid;
		#if defined( RE_IndirectSpecular )
		reflectedLight.indirectSpecular *= 1.0 - sunHid;
		#endif
	}
#endif
#endif
`;

  function install(THREE) {
    const C = THREE.ShaderChunk;
    if (C.lights_fragment_begin.includes('sunShadow')) return;
    const start = C.lights_fragment_begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
    const end = C.lights_fragment_begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
    if (start < 0 || end < start) return;
    const stock = C.lights_fragment_begin.slice(start, end);
    const ours = `float sunShade = 0.0;
vec3 sunBounce = vec3( 0.0 );
#if defined( RE_Direct )
	DirectionalLight directionalLight = directionalLights[ 0 ];
	getDirectionalLightInfo( directionalLight, directLight );
	{
		vec3 sN = inverseTransformDirection( geometryNormal, viewMatrix );
		vec3 sG = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
		vec3 sL = inverseTransformDirection( directLight.direction, viewMatrix );
		vec3 sX = normalize( cross( vec3( 0.0, 1.0, 0.0 ), sL ) ), sY = cross( sL, sX );
		vec3 gL = vec3( dot( sG, sX ), dot( sG, sY ), dot( sG, sL ) );
		float far = length( vViewPosition ), sunOn = max( dot( sN, sL ), 0.0 );
		if ( directLight.visible && receiveShadow ) {
			// The receiver's own tilt, so a wide filter does not find shadow in the surface itself.
			vec2 slope = gL.xy / max( gL.z, 0.3 ) * ( SUN_W / SUN_D );
			float lit = ( dot( sN, sL ) < -0.02 && sN.y < 0.45 ) ? 1.0 : sunShadow( slope );
			directLight.color *= lit;
			sunOn *= lit;
			// shadowRadius of the helper light carries the strength.
			// Its whole part carries how far the gun sight stretches the reach.
			if ( lit < 1.0 ) {
				float lensQ = floor( directionalLightShadows[ 1 ].shadowRadius );
				sunShade = ( 1.0 - lit ) * ( directionalLightShadows[ 1 ].shadowRadius - lensQ )
				* smoothstep( 0.45, 0.8, sN.y )
				* ( 1.0 - smoothstep( 45.0, 80.0, far / ( 1.0 + lensQ / 32.0 ) ) );
			}
		}
		// Sunlight thrown back up by the sand, onto hulls, walls and undersides.
		// The helper light's color carries it.
		float sees = clamp( 0.6 - 0.7 * sN.y, 0.0, 1.0 ) * ( 1.0 - smoothstep( 0.3, 0.75, sN.y ) );
		vec3 back = directionalLights[ 1 ].color;
		if ( sees > 0.0 && back.r > 0.0 ) {
			vec2 toSun = normalize( sL.xz + 1e-5 );
			// More comes off the open, sunlit ground on the sunny side; the far side still sees plenty around its shadow.
			float k = mix( 0.85, 1.15, smoothstep( -0.9, 0.9, dot( sN.xz, toSun ) ) );
			// Where the sun itself falls the eye has stopped down, and the bounce counts for less.
			k *= 1.0 - 0.55 * smoothstep( 0.05, 0.6, sunOn );
			#ifdef SUN_GROUND
			k *= 0.35;
			#endif
			sunBounce = back * ( sees * k );
		}
	}
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
`;
    C.lights_fragment_begin = C.lights_fragment_begin.slice(0, start) + `${BOTH}\n${ours}#else\n${stock}#endif\n` + C.lights_fragment_begin.slice(end);
    C.shadowmap_pars_fragment += FILTER;
    C.lights_fragment_end = DEPTH + C.lights_fragment_end + UNDER;
  }

  const CORE = 0.72; // inside this share of the near map the wide map is never read
  const MARGIN = 1; // meters around each caster, for the filter's reach and normal bias
  const BODY = 3; // meters a posed soldier can reach from his hips

  /**
   * Picks, for each of the two maps, the casters whose shadows can reach the picture.
   * Left out are casters whose whole shadow falls outside the view, and, in the wide
   * map, casters whose shadow lies wholly inside the core of the near map.
   */
  function culler(THREE, sun, light) {
    const view = new THREE.Frustum(), m4 = new THREE.Matrix4(), ball = new THREE.Sphere();
    const all = [], wide = new THREE.Object3D(), fine = new THREE.Object3D(), one = [null];
    const floors = new WeakMap();
    let nested = false;

    function gather(o) {
      if (o.visible === false) return;
      if (o.castShadow && (o.isMesh || o.isLine || o.isPoints)) {
        if (o.children.length) nested = true;
        all.push(o);
      }
      const c = o.children;
      for (let i = 0; i < c.length; i++) gather(c[i]);
    }

    /** Can a ball of radius r at (x, y, z), moved by (dx, dy, dz), touch the view? */
    function seen(x, y, z, r, dx, dy, dz) {
      const P = view.planes;
      for (let i = 0; i < 6; i++) {
        const n = P[i].normal;
        const a = n.x * x + n.y * y + n.z * z + P[i].constant + r;
        if (a < 0 && a + n.x * dx + n.y * dy + n.z * dz < 0) return false;
      }
      return true;
    }

    function floorOf(ground) {
      const mesh = ground && ground.mesh;
      if (!mesh || !mesh.geometry) return -Infinity;
      let f = floors.get(mesh);
      if (f === undefined) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        f = mesh.geometry.boundingBox.min.y + mesh.matrixWorld.elements[13] - 5;
        floors.set(mesh, f);
      }
      return f;
    }

    return function (stock, sm, lights, scene, camera, ground) {
      if (!sm.enabled || !sm.autoUpdate || sm.type === THREE.VSMShadowMap || lights.length !== 2 || lights[0] !== sun || lights[1] !== light ||
          !sun.shadow.autoUpdate || !light.shadow.needsUpdate) return stock.call(sm, lights, scene, camera);
      all.length = 0; nested = false;
      gather(scene);
      if (nested) { all.length = 0; return stock.call(sm, lights, scene, camera); }

      sun.shadow.updateMatrices(sun);
      light.shadow.updateMatrices(light);
      view.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const W = sun.shadow, N = light.shadow, fw = W.getFrustum(), fn = N.getFrustum();
      const e = N.camera.matrixWorld.elements, w = W.camera.matrixWorld.elements;
      // Away from the sun, and the near map's own axes.
      const ax = -e[8], ay = -e[9], az = -e[10];
      const aligned = e[8] * w[8] + e[9] * w[9] + e[10] * w[10] > 0.999999;
      const floor = floorOf(ground);
      const A = wide.children, B = fine.children;
      A.length = B.length = 0;

      for (let i = 0; i < all.length; i++) {
        const o = all[i];
        if (!o.frustumCulled || o.isInstancedMesh || o.customDepthMaterial !== undefined || !o.geometry) { A.push(o); B.push(o); continue; }
        const inW = fw.intersectsObject(o), inN = fn.intersectsObject(o);
        if (!inW && !inN) continue;
        let r;
        if (o.isSkinnedMesh) {
          ball.center.setFromMatrixPosition(o.skeleton.bones[0].matrixWorld);
          r = BODY * o.matrixWorld.getMaxScaleOnAxis();
        } else {
          const g = o.geometry;
          if (g.boundingSphere === null) g.computeBoundingSphere();
          ball.copy(o.boundingSphere || g.boundingSphere).applyMatrix4(o.matrixWorld);
          r = ball.radius + MARGIN;
        }
        const x = ball.center.x, y = ball.center.y, z = ball.center.z;
        // How far the shadow runs before it is under all ground, or leaves the map.
        const down = ay < 0 ? Math.max(0, (floor - (y + r)) / ay) : Infinity;
        const dn = (x - e[12]) * ax + (y - e[13]) * ay + (z - e[14]) * az;
        if (inN) {
          const t = Math.max(0, Math.min(down, FAR - dn + r));
          if (seen(x, y, z, r, ax * t, ay * t, az * t)) B.push(o);
        }
        if (!inW) continue;
        const dw = (x - w[12]) * ax + (y - w[13]) * ay + (z - w[14]) * az;
        const t = Math.max(0, Math.min(down, W.camera.far - dw + r));
        if (!seen(x, y, z, r, ax * t, ay * t, az * t)) continue;
        if (aligned && dn - r > NEAR) {
          const px = x - e[12], py = y - e[13], pz = z - e[14];
          const u = Math.abs(px * e[0] + py * e[1] + pz * e[2]), v = Math.abs(px * e[4] + py * e[5] + pz * e[6]);
          if (Math.max(u, v) + r < CORE * R) {
            // Past the end of the near map the wide one is read again.
            const s = FAR - dn - r;
            if (s >= t || !seen(x + ax * s, y + ay * s, z + az * s, r, ax * (t - s), ay * (t - s), az * (t - s))) continue;
          }
        }
        A.push(o);
      }
      try {
        one[0] = sun; stock.call(sm, one, wide, camera);
        one[0] = light; stock.call(sm, one, fine, camera);
      } finally { all.length = A.length = B.length = 0; one[0] = null; }
    };
  }

  D.FPShadows = {
    TEXEL: (2 * R) / SIZE,
    /** Uniforms of the shade beneath hulls, for the terrain material. */
    hullU,

    /**
     * three.js draws every shadow caster with one depth material, and looks its program
     * up again each time a skinned or instanced caster follows a plain one. Give each
     * such kind an identical copy of its own. Install before D.FPPrelink.
     */
    splitCasters(renderer) {
      const draw = renderer.renderBufferDirect, copies = [];
      renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
        if (scene === null && (object.isSkinnedMesh || object.isInstancedMesh) && material.isMeshDepthMaterial &&
            object.customDepthMaterial === undefined && material.alphaTest === 0 && !material.displacementMap) {
          const k = object.isSkinnedMesh ? 0 : object.instanceColor ? 1 : 2;
          const c = copies[k] || (copies[k] = material.clone());
          c.side = material.side;
          c.map = material.map;
          c.alphaMap = material.alphaMap;
          c.wireframe = material.wireframe;
          material = c;
        }
        return draw.call(this, camera, scene, geometry, material, object, group);
      };
    },

    create(THREE, scene, camera, sun) {
      install(THREE);
      const smoke = D.FPSmokeShade && D.FPSmokeShade.install(THREE) ? D.FPSmokeShade : null; // js/fp/smokeshade.js
      const light = new THREE.DirectionalLight(0x000000, 0);
      light.name = 'nearShadow';
      light.castShadow = true;
      light.visible = false;
      const sh = light.shadow, sc = sh.camera;
      sh.mapSize.set(SIZE, SIZE);
      sc.left = sc.bottom = -R; sc.right = sc.top = R;
      sc.near = NEAR; sc.far = FAR;
      sc.updateProjectionMatrix();
      sh.bias = -0.04 / RANGE;
      sh.normalBias = 0.035;
      sh.radius = 0;
      const low = D.FPMood.get('sunset'), high = D.FPMood.get('overcast');
      const sin = (m) => Math.sin((m.elevation * Math.PI) / 180);
      // Drawn once per frame; the ambient occlusion pass reuses it.
      sh.autoUpdate = false;
      scene.add(light, light.target);

      const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), right = new THREE.Vector3(), top = new THREE.Vector3();
      const at = new THREE.Vector3(), fwd = new THREE.Vector3();
      let ground = null;

      // Placed as the map is drawn, from the camera and sun of that very frame.
      const update = sh.updateMatrices.bind(sh);
      sh.updateMatrices = (l) => {
        dir.subVectors(sun.position, sun.target.position).normalize();
        // Strongest under a low sun, and gone when storm or rain has dimmed it.
        const k = Math.max(0, Math.min(1, (dir.y - sin(low)) / (sin(high) - sin(low))));
        const full = low.sunIntensity + (high.sunIntensity - low.sunIntensity) * k;
        const clear = Math.max(0, Math.min(1, (sun.intensity / full - 0.25) / 0.6));
        sh.radius = (0.36 - 0.2 * k) * clear;
        const lens = D.FPSight && D.FPSight.now();
        if (lens) sh.radius += Math.max(1, Math.round((lens.z - 1) * 32));
        // Meters of penumbra per meter from the caster: a hazy low sun, then a clouded one.
        sh.intensity = 0.024 + 0.066 * k;
        // Light off the sand: the sun's color, the sand's, and how squarely the sun strikes it.
        const g = (2.4 - 1.8 * k) * sun.intensity * Math.max(dir.y, 0.3) * clear;
        light.intensity = 1;
        light.color.setRGB(sun.color.r * 0.6 * g, sun.color.g * 0.5 * g, sun.color.b * 0.4 * g);
        right.crossVectors(up, dir).normalize();
        top.crossVectors(dir, right);
        camera.getWorldDirection(fwd);
        at.setFromMatrixPosition(camera.matrixWorld);
        at.x += fwd.x * AHEAD; at.z += fwd.z * AHEAD;
        if (lens) { at.x = lens.x + lens.fx * lens.ahead; at.z = lens.z0 + lens.fz * lens.ahead; }
        at.y = ground ? ground.heightAt(at.x, at.z) : 0;
        // Snap to whole texels in the light's own frame so edges hold still while moving.
        const texel = (2 * R) / SIZE, a = at.dot(right), b = at.dot(top);
        at.addScaledVector(right, Math.round(a / texel) * texel - a).addScaledVector(top, Math.round(b / texel) * texel - b);
        light.target.position.copy(at);
        light.position.copy(at).addScaledVector(dir, BACK);
        light.target.updateMatrixWorld();
        light.updateMatrixWorld();
        update(l);
      };

      const cull = culler(THREE, sun, light);
      const hulls = [], hidden = [], pool = [];
      const REACH = 100, byDist = (p, q) => p.d - q.d;
      /** Lay the shade of the nearest hulls into the ground, in place of their flat decals. */
      function gatherHulls(k) {
        hulls.length = 0;
        const c = camera.position, kids = scene.children, lens = D.FPSight && D.FPSight.now();
        for (let i = 0; i < kids.length; i++) {
          const o = kids[i], u = o.userData;
          if (!o.visible || !u.grip || !u.tread) continue;
          let d = Math.hypot(o.position.x - c.x, o.position.z - c.z);
          if (lens) d = D.FPSight.hull(o.position.x, o.position.z, d, REACH);
          if (d >= REACH) continue;
          const h = pool[hulls.length] || (pool[hulls.length] = { o: null, d: 0 });
          h.o = o; h.d = d;
          hulls.push(h);
        }
        if (hulls.length > HULLS) hulls.sort(byDist);
        // Fade out toward whichever limit applies, so no shade pops in or out.
        const end = hulls.length > HULLS ? hulls[HULLS].d : REACH, n = Math.min(HULLS, hulls.length);
        const A = hullU.sunHullA.value, B = hullU.sunHullB.value, box = hullU.sunHullBox.value;
        box[0] = box[1] = 1e9; box[2] = box[3] = -1e9;
        const strength = 0.9 + 0.1 * k;
        for (let i = 0; i < n; i++) {
          const { o, d } = hulls[i], u = o.userData;
          o.updateWorldMatrix(true, false);
          const m = o.matrixWorld.elements, s = Math.hypot(m[8], m[9], m[10]) || 1;
          const l = Math.hypot(m[8], m[10]) || 1, ax = m[8] / l, az = m[10] / l;
          const mid = ((u.grip[0] + u.grip[1]) / 2) * s;
          const x = m[12] + ax * mid, z = m[14] + az * mid;
          const hw = (Math.abs(u.tread) + u.treadW * 0.5) * s, hl = ((u.grip[1] - u.grip[0]) / 2 + 0.9) * s;
          const reach = Math.hypot(hw, hl) + 3.2;
          // A hull lifted off the ground or sinking into it leaves less shade.
          const off = ground && ground.heightAt ? Math.abs(m[13] - ground.heightAt(m[12], m[14])) : 0;
          const fade = Math.max(0, Math.min(1, (end - d) / 15)) * Math.max(0, Math.min(1, (3 - off) / 1.5));
          A[i * 4] = x; A[i * 4 + 1] = z; A[i * 4 + 2] = ax; A[i * 4 + 3] = az;
          B[i * 4] = hw; B[i * 4 + 1] = hl; B[i * 4 + 2] = strength * fade; B[i * 4 + 3] = reach * reach;
          box[0] = Math.min(box[0], x - reach); box[1] = Math.min(box[1], z - reach);
          box[2] = Math.max(box[2], x + reach); box[3] = Math.max(box[3], z + reach);
          for (let j = o.children.length - 1; j >= 0; j--) {
            const q = o.children[j];
            if (q.name === 'contact') { if (q.visible) { q.visible = false; hidden.push(q); } break; }
          }
        }
        for (let i = 0; i < hulls.length; i++) hulls[i].o = null;
        hullU.sunHullN.value[0] = n;
      }
      let hooked = false;

      // The wide map is placed on a grid of the ground, which falls between its texels and
      // makes far shadow edges crawl while driving. Hold it on its own texel grid instead.
      const wideAt = new THREE.Vector3(), wideWas = new THREE.Vector3(), wideFrom = new THREE.Vector3();
      function holdWide() {
        wideWas.copy(sun.target.position); wideFrom.copy(sun.position);
        const sc = sun.shadow.camera, texel = (sc.right - sc.left) / sun.shadow.mapSize.x;
        right.crossVectors(up, dir);
        if (!(texel > 0) || right.lengthSq() < 1e-8) return;
        right.normalize(); top.crossVectors(dir, right);
        const lens = D.FPSight && D.FPSight.now();
        if (lens) { sun.target.position.x += lens.fx * lens.wide; sun.target.position.z += lens.fz * lens.wide; sun.target.position.y += lens.wideY; sun.position.add(wideAt.subVectors(sun.target.position, wideWas)); }
        const a = sun.target.position.dot(right), b = sun.target.position.dot(top);
        wideAt.set(0, 0, 0).addScaledVector(right, Math.round(a / texel) * texel - a).addScaledVector(top, Math.round(b / texel) * texel - b);
        sun.target.position.add(wideAt); sun.position.add(wideAt);
        sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
      }

      return {
        light,
        /** Draw one ground-view frame with the near map. */
        render(composer, dt, terrain) {
          ground = terrain;
          if (!hooked) {
            hooked = true;
            const sm = composer.renderer.shadowMap, stock = sm.render;
            sm.render = function (lights, s, c) {
              return light.visible && s === scene && c === camera ? cull(stock, this, lights, s, c, ground) : stock.call(this, lights, s, c);
            };
          }
          dir.subVectors(sun.position, sun.target.position).normalize();
          gatherHulls(Math.max(0, Math.min(1, (dir.y - sin(low)) / (sin(high) - sin(low)))));
          if (smoke) { const k = Math.max(0, Math.min(1, (dir.y - sin(low)) / (sin(high) - sin(low)))); smoke.begin(dt, dir, camera, k, sun.intensity / (low.sunIntensity + (high.sunIntensity - low.sunIntensity) * k)); }
          light.visible = true;
          sh.needsUpdate = true;
          holdWide();
          try { composer.render(dt); } finally {
            sun.target.position.copy(wideWas); sun.position.copy(wideFrom);
            sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
            light.visible = false;
            for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
            hidden.length = 0;
          }
        },
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
