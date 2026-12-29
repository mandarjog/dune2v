/* global Dune2 */
/**
 * A second, finer sun shadow map around the camera of the ground view.
 *
 * A dark helper light carries the extra map. It is in the scene only while a ground-view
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

  const FILTER = `
	#if NUM_DIR_LIGHT_SHADOWS == 2
	float sunShadow() {
		vec2 e = abs( vDirectionalShadowCoord[ 1 ].xy - 0.5 ) * 2.0;
		float m = max( e.x, e.y );
		float z = vDirectionalShadowCoord[ 1 ].z;
		if ( z <= 0.0 || z >= 1.0 ) m = 1.0;
		float wide = smoothstep( 0.72, 0.97, m );
		float a = wide < 1.0 ? ${look(1)} : 1.0;
		if ( wide <= 0.0 ) return a;
		return mix( a, ${look(0)}, wide );
	}
	#endif
`;

  // Whatever hides the sun hides some sky too. With a low sun and a bright sky the cast
  // shadow alone is faint, so ground lying in it also loses a share of the sky light.
  const DEPTH = `${BOTH} && defined( RE_Direct ) && defined( RE_IndirectDiffuse )
	irradiance *= 1.0 - sunShade;
	#if defined( RE_IndirectSpecular )
	iblIrradiance *= 1.0 - sunShade;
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
#if defined( RE_Direct )
	DirectionalLight directionalLight = directionalLights[ 0 ];
	getDirectionalLightInfo( directionalLight, directLight );
	if ( directLight.visible && receiveShadow ) {
		float lit = sunShadow();
		directLight.color *= lit;
		// shadowRadius of the helper light carries the strength.
		if ( lit < 1.0 ) sunShade = ( 1.0 - lit ) * directionalLightShadows[ 1 ].shadowRadius
			* smoothstep( 0.45, 0.8, inverseTransformDirection( geometryNormal, viewMatrix ).y )
			* ( 1.0 - smoothstep( 45.0, 80.0, length( vViewPosition ) ) );
	}
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
`;
    C.lights_fragment_begin = C.lights_fragment_begin.slice(0, start) + `${BOTH}\n${ours}#else\n${stock}#endif\n` + C.lights_fragment_begin.slice(end);
    C.shadowmap_pars_fragment += FILTER;
    C.lights_fragment_end = DEPTH + C.lights_fragment_end;
  }

  D.FPShadows = {
    TEXEL: (2 * R) / SIZE,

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
        sh.radius = (0.3 - 0.18 * k) * Math.max(0, Math.min(1, (sun.intensity / full - 0.25) / 0.6));
        right.crossVectors(up, dir).normalize();
        top.crossVectors(dir, right);
        camera.getWorldDirection(fwd);
        at.setFromMatrixPosition(camera.matrixWorld);
        at.x += fwd.x * AHEAD; at.z += fwd.z * AHEAD;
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

      return {
        light,
        /** Draw one ground-view frame with the near map. */
        render(composer, dt, terrain) {
          ground = terrain;
          light.visible = true;
          sh.needsUpdate = true;
          try { composer.render(dt); } finally { light.visible = false; }
        },
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
