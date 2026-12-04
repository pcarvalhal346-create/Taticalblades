import {
  Color,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  ShaderChunk,
  UnsignedByteType,
  Vector2,
  Vector3,
  type ColorRepresentation,
  type MeshStandardMaterial,
} from 'three';
import type { Rect } from '../../game/mission/geometry';
import type { BakeLamp, GroundBake } from './groundBake';

/**
 * Ground shading for missions (realism pass): reads the baked lighting
 * (`groundBake.ts`) in a patched MeshStandardMaterial.
 *  - Lamp pools with soft occluder shadows come from the bake on every
 *    quality level; the ground skips the real point lights so they are not
 *    counted twice (the lights still shade walls, figures and props).
 *  - The bake's contact occlusion darkens indirect light at the foot of walls.
 *  - Without shadow maps (LOW) the baked moon shadows replace them.
 *  - Puddles: a smooth wetness field becomes dark, flat, glossy patches that
 *    reflect the night sky and catch analytic GGX highlights from the lamps.
 */

export const MAX_GROUND_LAMPS = 12;

export interface GroundShading {
  texture: DataTexture;
  /** 1 = use the baked moon shadows (no shadow maps), 0 = real shadow maps. */
  setBakedMoonShadows(on: boolean): void;
  dispose(): void;
}

export interface GroundShadingOptions {
  bake: GroundBake;
  area: Rect;
  lamps: readonly BakeLamp[];
  /** Lamp colour × intensity (matches the scene's point lights at 4 m). */
  lampColor: ColorRepresentation;
  lampIntensity: number;
  /** Overall wetness 0…1 (0 = dry ground, no puddles). */
  wetness: number;
}

const POINT_LIGHTS_BLOCK = /#if \( NUM_POINT_LIGHTS > 0 \) && defined\( RE_Direct \)[\s\S]*?#pragma unroll_loop_end\s*#endif/;

/** `lights_fragment_begin` without the point-light loop (or null if three changed the chunk). */
export function lightsWithoutPointLights(): string | null {
  const src = ShaderChunk.lights_fragment_begin;
  return POINT_LIGHTS_BLOCK.test(src) ? src.replace(POINT_LIGHTS_BLOCK, '') : null;
}

export function applyGroundShading(material: MeshStandardMaterial, o: GroundShadingOptions): GroundShading {
  const texture = new DataTexture(o.bake.data, o.bake.width, o.bake.height, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const lampColor = new Color(o.lampColor).multiplyScalar(o.lampIntensity);
  const lampPos = Array.from({ length: MAX_GROUND_LAMPS }, (_, i) => {
    const l = o.lamps[i];
    return l ? new Vector3(l.x, l.y, l.z) : new Vector3();
  });
  const uniforms = {
    uBake: { value: texture },
    uBakeOrigin: { value: new Vector2(o.area.minX, o.area.minZ) },
    uBakeSize: { value: new Vector2(o.area.maxX - o.area.minX, o.area.maxZ - o.area.minZ) },
    uLampPeak: { value: o.bake.lampPeak },
    uLampColor: { value: lampColor },
    uLampPos: { value: lampPos },
    uLampCount: { value: Math.min(MAX_GROUND_LAMPS, o.lamps.length) },
    uWetness: { value: o.wetness },
  };
  const lightsBegin = lightsWithoutPointLights();
  // Live uniforms, for developer inspection (window.__tb).
  material.userData.groundUniforms = uniforms;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTbWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTbWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');

    let fs = shader.fragmentShader;
    fs = fs.replace(
      '#include <common>',
      /* glsl */ `#include <common>
varying vec3 vTbWorld;
uniform sampler2D uBake;
uniform vec2 uBakeOrigin;
uniform vec2 uBakeSize;
uniform float uLampPeak;
uniform vec3 uLampColor;
uniform vec3 uLampPos[${MAX_GROUND_LAMPS}];
uniform int uLampCount;
uniform float uWetness;
vec4 tbBake;
float tbPuddle;
float tbDamp;`,
    );
    fs = fs.replace(
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
vec2 tbUv = ( vTbWorld.xz - uBakeOrigin ) / uBakeSize;
float tbInside = step( 0.0, tbUv.x ) * step( tbUv.x, 1.0 ) * step( 0.0, tbUv.y ) * step( tbUv.y, 1.0 );
tbBake = mix( vec4( 0.0, 1.0, 1.0, 0.0 ), texture2D( uBake, tbUv ), tbInside );
// Crisp puddle edges from a smooth field; a damp halo around each.
tbPuddle = smoothstep( 0.66, 0.69, tbBake.a ) * uWetness;
tbDamp = smoothstep( 0.4, 0.66, tbBake.a ) * uWetness;
diffuseColor.rgb *= mix( 1.0, 0.62, tbDamp ) * mix( 1.0, 0.45, tbPuddle );`,
    );
    fs = fs.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = mix( roughnessFactor, roughnessFactor * 0.5, tbDamp );
roughnessFactor = mix( roughnessFactor, 0.035, tbPuddle );`,
    );
    fs = fs.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `#include <normal_fragment_maps>
normal = normalize( mix( normal, nonPerturbedNormal, tbPuddle * 0.8 ) ); // faint ripples break up glints`,
    );
    if (lightsBegin) fs = fs.replace('#include <lights_fragment_begin>', lightsBegin);
    fs = fs.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n\t\t#ifdef TB_MOON_BAKE\n\t\tdirectLight.color *= tbBake.b;\n\t\t#endif\n\t\tdirectLight.color *= 1.0 - 0.8 * tbPuddle; // tame the mirror-puddle moon glint',
    );
    fs = fs.replace(
      '#include <lights_fragment_maps>',
      /* glsl */ `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
  irradiance += uLampColor * ( tbBake.r * tbBake.r * uLampPeak );
#endif
#if defined( RE_IndirectSpecular )
  // Puddles mirror more of the sky than the dull, rough asphalt around them.
  radiance *= 1.0 + 0.6 * tbPuddle;
#endif
{
  // Lamp highlights on wet ground (GGX), only where the bake sees lamp light.
  vec3 tbN = transformNormalByInverseViewMatrix( normal, viewMatrix );
  vec3 tbV = normalize( cameraPosition - vTbWorld );
  float tbAlpha = pow2( max( material.roughness, 0.045 ) );
  float tbNV = saturate( dot( tbN, tbV ) );
  vec3 tbSpec = vec3( 0.0 );
  for ( int i = 0; i < ${MAX_GROUND_LAMPS}; i ++ ) {
    if ( i >= uLampCount ) break;
    vec3 tbL = uLampPos[ i ] - vTbWorld;
    float tbD2 = dot( tbL, tbL );
    if ( tbD2 > 900.0 ) continue;
    tbL *= inversesqrt( tbD2 );
    vec3 tbH = normalize( tbL + tbV );
    float tbNL = saturate( dot( tbN, tbL ) );
    float tbF = 0.04 + 0.96 * pow( 1.0 - saturate( dot( tbV, tbH ) ), 5.0 );
    float tbWin = pow2( saturate( 1.0 - pow2( tbD2 / 900.0 ) ) );
    tbSpec += tbF * V_GGX_SmithCorrelated( tbAlpha, tbNL, tbNV ) * D_GGX( tbAlpha, saturate( dot( tbN, tbH ) ) ) * tbNL * 16.0 / tbD2 * tbWin;
  }
  float tbLit = smoothstep( 0.04, 0.3, tbBake.r );
  reflectedLight.directSpecular += uLampColor * tbSpec * tbLit * ( 0.2 + 0.8 * tbDamp );
}`,
    );
    fs = fs.replace(
      '#include <aomap_fragment>',
      /* glsl */ `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= tbBake.g;
reflectedLight.indirectSpecular *= mix( tbBake.g, 1.0, 0.5 );`,
    );
    shader.fragmentShader = fs;
  };
  // Distinct program from other MeshStandardMaterials.
  material.customProgramCacheKey = () => `tb-ground:${lightsBegin ? 1 : 0}`;
  material.defines = { ...material.defines, TB_MOON_BAKE: '' };
  material.needsUpdate = true;

  return {
    texture,
    setBakedMoonShadows(on: boolean) {
      // A define, not a uniform: it changes only with the quality preset.
      const has = material.defines?.TB_MOON_BAKE !== undefined;
      if (has === on) return;
      material.defines ??= {};
      if (on) material.defines.TB_MOON_BAKE = '';
      else delete material.defines.TB_MOON_BAKE;
      material.needsUpdate = true;
    },
    dispose() {
      texture.dispose();
    },
  };
}
