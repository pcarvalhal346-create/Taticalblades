import { Color, type ColorRepresentation, type MeshStandardMaterial } from 'three';

/**
 * Procedural weathering for mission props (realism pass), computed in the
 * fragment shader from world position: no textures, a few noise lookups.
 *  - streaks: long vertical runs (rust from corrugated steel, damp stains
 *    on concrete), strongest just below the top of each tier,
 *  - patches: broad blotches of the same stain,
 *  - grime: darkening toward the ground.
 *  - edge wear (stage 8): chipped paint / worn arrises along the box edges
 *    (distance from the `aFace` attribute), broken up by noise; painted
 *    metal shows darker bare steel and a bright scratched rim, concrete
 *    lightens where the edge is knocked off,
 *  - cracks (stage 8): thin Voronoi cell borders in a few cells only, on the
 *    face's own plane (a cheap planar projection chosen by the normal).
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
  /** Edge wear: width (m) and the colour revealed (bare metal, broken concrete). */
  edge?: { width: number; color: ColorRepresentation; metal: boolean };
  /** 0…1 crack density (concrete). */
  cracks?: number;
}

const NOISE = /* glsl */ `
float tbwHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
vec2 tbwHash2( vec2 p ) {
  p = vec2( dot( p, vec2( 127.1, 311.7 ) ), dot( p, vec2( 269.5, 183.3 ) ) );
  return fract( sin( p ) * 43758.5453 );
}
// Distance to the nearest Voronoi cell border (F2 − F1) and the cell id.
vec2 tbwVoronoi( vec2 p ) {
  vec2 n = floor( p );
  vec2 f = fract( p );
  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  for ( int j = -1; j <= 1; j++ ) for ( int i = -1; i <= 1; i++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 o = tbwHash2( n + g );
    float d = length( g + o - f );
    if ( d < d1 ) { d2 = d1; d1 = d; id = dot( n + g, vec2( 7.0, 113.0 ) ); }
    else if ( d < d2 ) d2 = d;
  }
  return vec2( d2 - d1, fract( sin( id ) * 43758.5453 ) );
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
    uWEdge: { value: o.edge?.width ?? 0 },
    uWEdgeColor: { value: new Color(o.edge?.color ?? '#000000') },
    uWEdgeMetal: { value: o.edge?.metal ? 1 : 0 },
    uWCracks: { value: o.cracks ?? 0 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTbwWorld;\nattribute vec4 aFace;\nvarying vec4 vTbwFace;\nvarying vec3 vTbwNormal;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTbwWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvTbwFace = aFace;\nvTbwNormal = normalize( mat3( modelMatrix ) * objectNormal );');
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
uniform float uWEdge;
uniform vec3 uWEdgeColor;
uniform float uWEdgeMetal;
uniform float uWCracks;
varying vec4 vTbwFace;
varying vec3 vTbwNormal;
float tbwStain;
float tbwWear;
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
  // Edge wear: distance to the nearest edge of this face (m), broken up by noise.
  tbwWear = 0.0;
  if ( uWEdge > 0.0 ) {
    vec2 fp = vTbwFace.xy;
    vec2 fs = vTbwFace.zw;
    float e = min( min( fp.x, fs.x - fp.x ), min( fp.y, fs.y - fp.y ) );
    vec2 q = fp * 9.0 + uWSeed * 13.0;
    float chip = tbwNoise( q ) * 0.65 + tbwNoise( q * 3.7 ) * 0.35;
    // Small parts wear in proportion: a 6 cm bracket must not turn bare all over.
    float w = min( uWEdge * ( 0.35 + 1.3 * chip ), 0.16 * min( fs.x, fs.y ) );
    tbwWear = 1.0 - smoothstep( w * 0.55, w, e );
    // Chips also scatter a little away from the edge.
    tbwWear = max( tbwWear, smoothstep( 0.82, 0.9, tbwNoise( q * 2.3 + 5.0 ) ) * ( 1.0 - smoothstep( 0.0, min( uWEdge * 4.0, 0.3 * min( fs.x, fs.y ) ), e ) ) );
    // Broken, not continuous: long gaps along the edge so it never reads as
    // an outline. Worn concrete is only partly lighter than the face.
    tbwWear *= smoothstep( 0.3, 0.6, tbwNoise( q * 0.35 + 2.0 ) ) * ( uWEdgeMetal > 0.5 ? 1.0 : 0.6 );
    vec3 bare = uWEdgeColor * ( 0.75 + 0.5 * fine );
    diffuseColor.rgb = mix( diffuseColor.rgb, bare, tbwWear );
    // A thin brighter rim where paint meets bare metal.
    if ( uWEdgeMetal > 0.5 ) {
      float rim = smoothstep( w * 0.55, w * 0.8, e ) * ( 1.0 - smoothstep( w * 0.8, w * 1.05, e ) );
      diffuseColor.rgb += rim * 0.05;
    }
  }
  if ( uWCracks > 0.0 ) {
    vec3 an = abs( vTbwNormal );
    vec2 cp = an.x > 0.5 ? wp.zy : an.z > 0.5 ? wp.xy : wp.xz;
    vec2 v = tbwVoronoi( cp * 1.1 + tbwNoise( cp * 3.0 ) * 0.35 + uWSeed );
    float crackOn = step( 1.0 - uWCracks, v.y );
    float crack = ( 1.0 - smoothstep( 0.012, 0.035, v.x ) ) * crackOn * smoothstep( 0.35, 0.6, tbwNoise( cp * 2.0 + 3.0 ) );
    diffuseColor.rgb *= 1.0 - 0.45 * crack;
    tbwStain = max( tbwStain, crack );
  }
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.95, tbwStain );')
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - 0.85 * tbwStain;\nmetalnessFactor = mix( metalnessFactor, uWEdgeMetal * 0.9, tbwWear );\nroughnessFactor = mix( roughnessFactor, uWEdgeMetal > 0.5 ? 0.42 : 0.95, tbwWear );',
      );
  };
  material.customProgramCacheKey = () => 'tb-weathering';
  material.needsUpdate = true;
}
