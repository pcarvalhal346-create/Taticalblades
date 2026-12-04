import { DoubleSide, MeshStandardMaterial } from 'three';

/**
 * One material for every procedural character (one draw call per figure).
 * Per-vertex material ids (`aMat`, see `BodyBuilder.MAT`) select roughness,
 * metalness and micro-surface detail in the shader:
 *  - cloth/knit: fabric wrinkles and weave as procedural bump, fibre-level
 *    albedo variation, dust settling toward the ground,
 *  - leather/rubber: grain, scuffs on boot toes,
 *  - skin: a warm, soft response,
 *  - eye: smooth and glossy, no surface detail,
 *  - hard/metal: low roughness with edge-independent wear speckle.
 * Detail is computed in bind-pose space (`position` before skinning) so it
 * sticks to the body while it moves. No textures.
 */

const NOISE = /* glsl */ `
float tbcHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float tbcNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( tbcHash( i ), tbcHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( tbcHash( i + vec3( 0, 1, 0 ) ), tbcHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( tbcHash( i + vec3( 0, 0, 1 ) ), tbcHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( tbcHash( i + vec3( 0, 1, 1 ) ), tbcHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`;

export interface CharacterMaterialOptions {
  /**
   * Dust and scuffs that settle toward the ground (bind-pose height). Off for
   * the first-person hand, whose geometry is not in body space.
   */
  groundDetail?: boolean;
}

export function createCharacterMaterial(o: CharacterMaterialOptions = {}): MeshStandardMaterial {
  const ground = o.groundDetail ?? true;
  const m = new MeshStandardMaterial({ name: 'character', vertexColors: true, roughness: 0.85, metalness: 0, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMat;\nvarying float vMat;\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvBind = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vMat;\nvarying vec3 vBind;\nfloat tbcH;\nfloat tbcId;\nconst float tbcGround = ${ground ? '1.0' : '0.0'};\n${NOISE}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
tbcId = floor( vMat + 0.5 );
{
  vec3 p = vBind;
  float macro = tbcNoise( p * 9.0 );
  float fine = tbcNoise( p * 70.0 );
  if ( tbcId == 0.0 || tbcId == 6.0 ) {
    // Fabric: soft wrinkles (stretched along the limbs), fibre variation, dust low down.
    float wr = tbcNoise( vec3( p.x * 26.0, p.y * 7.0, p.z * 26.0 ) );
    tbcH = wr * 0.6 + fine * 0.25 + ( tbcId == 6.0 ? sin( p.y * 520.0 ) * 0.15 : 0.0 );
    diffuseColor.rgb *= 0.86 + 0.22 * macro + 0.08 * fine;
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.17, 0.155, 0.14 ), ( 1.0 - smoothstep( 0.05, 0.6, p.y ) ) * 0.35 * tbcGround );
  } else if ( tbcId == 1.0 || tbcId == 5.0 ) {
    tbcH = fine * 0.5 + tbcNoise( p * 180.0 ) * 0.2;
    diffuseColor.rgb *= 0.88 + 0.2 * macro;
    // Scuffed toes and dusty soles.
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.19, 0.17 ), smoothstep( 0.55, 0.8, fine ) * ( 1.0 - smoothstep( 0.0, 0.14, p.y ) ) * 0.6 * tbcGround );
  } else if ( tbcId == 2.0 ) {
    tbcH = fine * 0.15;
    diffuseColor.rgb *= 0.92 + 0.12 * macro;
  } else if ( tbcId == 8.0 ) {
    tbcH = 0.0;
  } else if ( tbcId == 7.0 ) {
    tbcH = sin( ( p.y + fine * 0.01 ) * 900.0 ) * 0.3;
    diffuseColor.rgb *= 0.8 + 0.3 * fine;
  } else {
    tbcH = fine * 0.08;
    diffuseColor.rgb *= 0.92 + 0.12 * macro;
    // Worn speckle on hard gear.
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 1.6 + 0.03, smoothstep( 0.78, 0.9, tbcNoise( p * 140.0 ) ) * 0.5 );
  }
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = tbcId == 0.0 ? 0.9 : tbcId == 6.0 ? 0.96 : tbcId == 1.0 ? 0.52 : tbcId == 2.0 ? 0.58 : tbcId == 3.0 ? 0.42 : tbcId == 4.0 ? 0.32 : tbcId == 7.0 ? 0.6 : tbcId == 8.0 ? 0.1 : 0.88;
roughnessFactor = clamp( roughnessFactor + ( tbcH - 0.4 ) * 0.12, 0.05, 1.0 );`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = tbcId == 4.0 ? 0.85 : 0.0;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  // Procedural bump from the detail height (screen-space derivatives).
  float amp = tbcId == 0.0 ? 0.0035 : tbcId == 6.0 ? 0.004 : tbcId == 1.0 || tbcId == 5.0 ? 0.0012 : tbcId == 7.0 ? 0.002 : 0.0006;
  vec2 dH = vec2( dFdx( tbcH ), dFdy( tbcH ) ) * amp * 300.0;
  vec3 sx = normalize( dFdx( - vViewPosition ) );
  vec3 sy = normalize( dFdy( - vViewPosition ) );
  vec3 r1 = cross( sy, normal );
  vec3 r2 = cross( normal, sx );
  float det = dot( sx, r1 ) * faceDirection;
  vec3 grad = sign( det ) * ( dH.x * r1 + dH.y * r2 );
  normal = normalize( abs( det ) * normal - grad );
}`,
      );
  };
  m.customProgramCacheKey = () => (ground ? 'tb-character' : 'tb-character-vm');
  return m;
}
