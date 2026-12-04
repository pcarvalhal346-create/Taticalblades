import { Color, type ColorRepresentation, type MeshStandardMaterial } from 'three';

/**
 * Procedural weathering for mission props (realism pass), computed in the
 * fragment shader from world position: no textures, a few noise lookups.
 *  - streaks: long vertical runs (rust from corrugated steel, damp stains
 *    on concrete), strongest just below the top of each tier,
 *  - patches: broad blotches of the same stain,
 *  - grime: darkening toward the ground.
 * Stains are rough and non-metallic. Visual only.
 */

export interface WeatheringOptions {
  /** Stain colour (rust, water stain). */
  color: ColorRepresentation;
  /** 0…1 amount of streaks and patches. */
  amount: number;
  /** 0…1 darkening near the ground. */
  grime: number;
  /** Height of a tier: streaks start below each multiple of it (m). */
  tier: number;
  seed?: number;
}

const NOISE = /* glsl */ `
float tbwHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float tbwNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( tbwHash( i ), tbwHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( tbwHash( i + vec2( 0.0, 1.0 ) ), tbwHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}`;

export function applyWeathering(material: MeshStandardMaterial, o: WeatheringOptions): void {
  const uniforms = {
    uWColor: { value: new Color(o.color) },
    uWAmount: { value: o.amount },
    uWGrime: { value: o.grime },
    uWTier: { value: o.tier },
    uWSeed: { value: o.seed ?? 0 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTbwWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTbwWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTbwWorld;
uniform vec3 uWColor;
uniform float uWAmount;
uniform float uWGrime;
uniform float uWTier;
uniform float uWSeed;
float tbwStain;
${NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
{
  vec3 wp = vTbwWorld;
  float along = wp.x + wp.z + uWSeed * 37.0;
  float coarse = tbwNoise( vec2( along * 2.1, wp.y * 0.3 + uWSeed ) );
  float fine = tbwNoise( vec2( along * 11.0, wp.y * 0.9 ) );
  float tier = fract( wp.y / uWTier );
  float streak = smoothstep( 0.55, 0.85, coarse * 0.7 + fine * 0.3 ) * mix( 0.25, 1.0, smoothstep( 0.25, 0.95, tier ) );
  float patchN = tbwNoise( vec2( along * 0.45, wp.y * 0.5 ) + 17.0 + uWSeed );
  float blotch = smoothstep( 0.6, 0.78, patchN ) * 0.75;
  tbwStain = clamp( max( streak, blotch ) * uWAmount, 0.0, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, uWColor * ( 0.7 + 0.6 * fine ), tbwStain );
  float grime = ( 1.0 - smoothstep( 0.0, 1.3, wp.y ) ) * uWGrime;
  diffuseColor.rgb *= 1.0 - 0.4 * grime * ( 0.6 + 0.4 * fine );
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.95, tbwStain );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - 0.85 * tbwStain;');
  };
  material.customProgramCacheKey = () => 'tb-weathering';
  material.needsUpdate = true;
}
