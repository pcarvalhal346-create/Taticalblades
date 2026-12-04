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
 *  - hard/metal: low roughness with edge-independent wear speckle,
 *  - nylon/molle: tight cordura weave with a faint sheen; molle adds rows of
 *    stitched webbing (load-bearing straps of a vest, belt and pouches).
 * Cloth also gets seams along the sides of sleeves, trouser legs and torso,
 * compression folds at the knees, elbows and where the trousers stack over
 * the boots, and lighter wear on knees and shoulders. With `cavity`, the
 * baked per-vertex occlusion (`aAo`, see `bakeCavity`) shades creases.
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
  /** The geometry carries baked occlusion (`aAo`); NPC bodies do, the first-person hands do not. */
  cavity?: boolean;
}

export function createCharacterMaterial(o: CharacterMaterialOptions = {}): MeshStandardMaterial {
  const ground = o.groundDetail ?? true;
  const cavity = o.cavity ?? false;
  const m = new MeshStandardMaterial({ name: 'character', vertexColors: true, roughness: 0.85, metalness: 0, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aMat;\nvarying float vMat;\nvarying vec3 vBind;\nvarying vec3 vBindN;\nvarying float vAo;\n${cavity ? 'attribute float aAo;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMat = aMat;\nvBind = position;\nvBindN = normal;\nvAo = ${cavity ? 'aAo' : '1.0'};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vMat;\nvarying vec3 vBind;\nvarying vec3 vBindN;\nvarying float vAo;\nfloat tbcH;\nfloat tbcId;\nconst float tbcGround = ${ground ? '1.0' : '0.0'};\n${NOISE}`)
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
    if ( tbcId == 0.0 && tbcGround > 0.5 ) {
      // Compression folds where the body bends: behind and over the knees,
      // inside the elbows, and stacked where the trousers meet the boots.
      float warp = tbcNoise( p * 14.0 ) * 7.0;
      float ax = abs( p.x );
      float legs = step( p.y, 0.95 ) * step( ax, 0.2 );
      float knee = legs * exp( -pow( ( p.y - 0.5 ) / 0.065, 2.0 ) ) * ( 0.55 + 0.45 * step( 0.0, p.z ) );
      float stack = legs * smoothstep( 0.2, 0.235, p.y ) * ( 1.0 - smoothstep( 0.29, 0.34, p.y ) );
      float elbow = step( 0.13, ax ) * step( ax, 0.3 ) * step( 0.95, p.y ) * exp( -pow( ( p.y - 1.19 ) / 0.06, 2.0 ) );
      float folds = sin( p.y * 120.0 + warp + abs( p.z ) * 30.0 );
      tbcH += folds * ( knee * 0.9 + elbow * 0.8 ) + sin( p.y * 210.0 + warp ) * stack * 1.1;
      // Shade the hollows of deep folds a little.
      diffuseColor.rgb *= 1.0 - 0.1 * max( 0.0, -folds ) * ( knee + elbow + stack );
      // Seams down the sides of sleeves, legs and torso (where the bind-pose
      // surface faces sideways), with a row of stitches beside each.
      float side = smoothstep( 0.75, 0.9, abs( vBindN.x ) );
      float seam = side * ( 1.0 - smoothstep( 0.0012, 0.0032, abs( p.z ) ) );
      float stitch = side * ( 1.0 - smoothstep( 0.0006, 0.0014, abs( abs( p.z ) - 0.0055 ) ) ) * step( 0.5, fract( p.y * 220.0 ) );
      tbcH += seam * 1.2 - stitch * 0.5;
      diffuseColor.rgb *= 1.0 - 0.22 * seam - 0.12 * stitch;
      // Wear: lighter, rubbed cloth on knee fronts and the tops of the shoulders.
      float rub = legs * exp( -pow( ( p.y - 0.5 ) / 0.05, 2.0 ) ) * smoothstep( -0.03, -0.06, p.z ) + smoothstep( 0.6, 0.95, vBindN.y ) * step( 1.3, p.y );
      diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 1.25 + 0.015, clamp( rub, 0.0, 1.0 ) * ( 0.35 + 0.4 * macro ) );
    }
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.17, 0.155, 0.14 ), ( 1.0 - smoothstep( 0.05, 0.6, p.y ) ) * 0.35 * tbcGround );
  } else if ( tbcId == 9.0 || tbcId == 10.0 ) {
    // Cordura: a tight basket weave, slight colour drift between panels.
    float weave = sin( p.x * 2400.0 ) * sin( p.y * 2400.0 + p.z * 2400.0 );
    tbcH = weave * 0.12 + fine * 0.2;
    diffuseColor.rgb *= 0.9 + 0.16 * macro;
    if ( tbcId == 10.0 ) {
      // Webbing rows (2.5 cm straps, 2.5 cm apart) tacked down every 3.8 cm.
      float row = fract( p.y / 0.0508 );
      float strap = smoothstep( 0.04, 0.08, row ) * ( 1.0 - smoothstep( 0.46, 0.5, row ) );
      float along = abs( vBindN.x ) > 0.6 ? p.z : p.x;
      float tack = strap * ( 1.0 - smoothstep( 0.002, 0.004, abs( fract( along / 0.0381 + 0.5 ) - 0.5 ) * 0.0381 ) );
      tbcH += strap * 1.4 + sin( p.y * 900.0 ) * strap * 0.15 - tack * 0.8;
      diffuseColor.rgb *= ( 0.9 + 0.12 * strap ) * ( 1.0 - 0.3 * tack );
      // Edges of each strap catch a dark line of shadow.
      diffuseColor.rgb *= 1.0 - 0.25 * ( smoothstep( 0.0, 0.04, row ) * ( 1.0 - smoothstep( 0.04, 0.08, row ) ) );
    }
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.17, 0.155, 0.14 ), ( 1.0 - smoothstep( 0.05, 0.6, p.y ) ) * 0.3 * tbcGround );
  } else if ( tbcId == 1.0 || tbcId == 5.0 ) {
    tbcH = fine * 0.5 + tbcNoise( p * 180.0 ) * 0.2;
    diffuseColor.rgb *= 0.88 + 0.2 * macro;
    // Scuffed toes and dusty soles.
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.11, 0.105, 0.095 ), smoothstep( 0.55, 0.8, fine ) * ( 1.0 - smoothstep( 0.0, 0.14, p.y ) ) * 0.5 * tbcGround );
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
  // Creases collect grime and lose some direct light too.
  diffuseColor.rgb *= mix( 1.0, vAo, 0.45 );
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = tbcId == 0.0 ? 0.9 : tbcId == 6.0 ? 0.96 : tbcId == 1.0 ? 0.6 : tbcId == 2.0 ? 0.58 : tbcId == 3.0 ? 0.42 : tbcId == 4.0 ? 0.32 : tbcId == 7.0 ? 0.6 : tbcId == 8.0 ? 0.1 : tbcId >= 9.0 ? 0.72 : 0.88;
roughnessFactor = clamp( roughnessFactor + ( tbcH - 0.4 ) * 0.12, 0.05, 1.0 );`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = tbcId == 4.0 ? 0.85 : 0.0;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vAo;\nreflectedLight.indirectSpecular *= mix( 1.0, vAo, 0.7 );')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  // Procedural bump from the detail height (screen-space derivatives).
  float amp = tbcId == 0.0 ? 0.0035 : tbcId == 6.0 ? 0.004 : tbcId >= 9.0 ? 0.003 : tbcId == 1.0 || tbcId == 5.0 ? 0.0012 : tbcId == 7.0 ? 0.002 : 0.0006;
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
  m.customProgramCacheKey = () => `tb-character-${ground ? 'g' : 'vm'}${cavity ? '-ao' : ''}`;
  return m;
}
