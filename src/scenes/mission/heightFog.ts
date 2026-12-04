import { ShaderChunk } from 'three';

/**
 * Ground haze for missions (realism pass): extends three's exponential-squared
 * fog (`FogExp2`, used only by missions; the inspection bench uses linear fog)
 * with exponential height fog integrated along the view ray, so low ground,
 * the quay and the water sit in a thin mist while walls and the sky above
 * stay clear. Implemented as a chunk override installed once, before any
 * mission material compiles; materials without fog are unaffected.
 */

/** Haze thins by 1/e every this many metres of height. */
export const HAZE_HEIGHT = 1.5;
/** Haze extinction at ground level (1/m). */
export const HAZE_DENSITY = 0.028;

let installed = false;

export function installHeightFog(): void {
  if (installed) return;
  installed = true;
  ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	#ifdef FOG_EXP2
		varying float vFogWorldY;
	#endif
#endif
`;
  ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	#ifdef FOG_EXP2
		// World height from view space: inverse of the (rigid) view matrix.
		vFogWorldY = ( transpose( mat3( viewMatrix ) ) * ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) ).y;
	#endif
#endif
`;
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
		varying float vFogWorldY;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		// Height fog: density a·exp(-y/H) integrated from the eye to the fragment.
		float tbK = ${(1 / HAZE_HEIGHT).toFixed(5)};
		float tbY0 = cameraPosition.y;
		float tbDy = vFogWorldY - tbY0;
		float tbMean = abs( tbDy ) > 0.01 ? ( exp( - tbY0 * tbK ) - exp( - vFogWorldY * tbK ) ) / ( tbDy * tbK ) : exp( - tbY0 * tbK );
		float tbHaze = 1.0 - exp( - ${HAZE_DENSITY.toFixed(5)} * vFogDepth * max( tbMean, 0.0 ) );
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - tbHaze );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}
