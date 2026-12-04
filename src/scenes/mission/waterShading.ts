import { Color, Vector3, type ColorRepresentation, type MeshStandardMaterial } from 'three';
import type { BakeLamp } from './groundBake';
import { lightsWithoutPointLights, MAX_GROUND_LAMPS } from './groundShading';

/**
 * Harbour water (realism pass): patches the water's MeshStandardMaterial.
 *  - Swell: four directional waves with deep-water speeds (ω² = g·k), summed
 *    as analytic slopes on top of the ripple normal map; they fade with
 *    distance so they never alias.
 *  - Reflection: the mission's own night-sky environment with the material's
 *    Fresnel; the surface is glossy up close and rougher far away, where
 *    many small waves blur the mirror.
 *  - Lamp glints: the scene's point lights are skipped and every quay lamp
 *    (up to 60 m away) adds a GGX highlight on the wave normal; a glossy
 *    surface seen at a grazing angle stretches each one into the long broken
 *    streak typical of lit water at night.
 *  - Body colour: a dark, slightly green-blue volume lit faintly by the lamps.
 */

export interface WaterShading {
  /** Wave clock (s); hold it still for reduced motion. */
  setTime(t: number): void;
}

export interface WaterShadingOptions {
  lamps: readonly BakeLamp[];
  lampColor: ColorRepresentation;
  /** Same scale as the ground: the lamps' light at 4 m. */
  lampIntensity: number;
}

/** Waves: direction (x, z), wavenumber k (rad/m), amplitude (m). Slopes a·k stay under 0.05: calm harbour. */
export const WATER_WAVES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.96, 0.28, 0.9, 0.05],
  [-0.37, 0.93, 1.7, 0.025],
  [0.66, -0.75, 3.1, 0.012],
  [-0.98, -0.2, 5.3, 0.006],
];

/** Deep-water dispersion: angular speed of a wave of wavenumber k (rad/s). */
export function waveSpeed(k: number): number {
  return Math.sqrt(9.81 * k);
}

/** Surface slope (dh/dx, dh/dz) of the swell at (x, z) and time t, written into `out` (for tests and tools; the shader runs the same sum). */
export function waveSlope(x: number, z: number, t: number, out: { x: number; y: number }): { x: number; y: number } {
  out.x = 0;
  out.y = 0;
  for (const [dx, dz, k, a] of WATER_WAVES) {
    const c = a * k * Math.cos((dx * x + dz * z) * k - waveSpeed(k) * t);
    out.x += dx * c;
    out.y += dz * c;
  }
  return out;
}

const glslFloat = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

export function applyWaterShading(material: MeshStandardMaterial, o: WaterShadingOptions): WaterShading {
  const lampColor = new Color(o.lampColor).multiplyScalar(o.lampIntensity);
  const uniforms = {
    uTbTime: { value: 0 },
    uLampColor: { value: lampColor },
    uLampPos: { value: Array.from({ length: MAX_GROUND_LAMPS }, (_, i) => (o.lamps[i] ? new Vector3(o.lamps[i].x, o.lamps[i].y, o.lamps[i].z) : new Vector3())) },
    uLampCount: { value: Math.min(MAX_GROUND_LAMPS, o.lamps.length) },
  };
  const lightsBegin = lightsWithoutPointLights();
  const waves = WATER_WAVES.map(
    ([dx, dz, k, a]) => `  tbW( vec2( ${glslFloat(dx)}, ${glslFloat(dz)} ), ${glslFloat(k)}, ${glslFloat(a)}, ${glslFloat(+waveSpeed(k).toFixed(4))}, p, t, g );`,
  ).join('\n');
  material.userData.waterUniforms = uniforms;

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
uniform float uTbTime;
uniform vec3 uLampColor;
uniform vec3 uLampPos[${MAX_GROUND_LAMPS}];
uniform int uLampCount;
float tbFar;
void tbW( vec2 d, float k, float a, float w, vec2 p, float t, inout vec2 g ) {
  g += d * ( a * k * cos( dot( d, p ) * k - w * t ) );
}
vec2 tbSwell( vec2 p, float t ) {
  vec2 g = vec2( 0.0 );
${waves}
  return g;
}`,
    );
    fs = fs.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `#include <normal_fragment_maps>
{
  tbFar = smoothstep( 12.0, 80.0, distance( cameraPosition.xz, vTbWorld.xz ) );
  vec2 tbG = tbSwell( vTbWorld.xz, uTbTime ) * ( 1.0 - 0.75 * tbFar );
  vec3 tbWave = normalize( ( viewMatrix * vec4( -tbG.x, 1.0, -tbG.y, 0.0 ) ).xyz );
  normal = normalize( normal + tbWave - nonPerturbedNormal );
}`,
    );
    fs = fs.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `#include <roughnessmap_fragment>
// Glossy close by; far away the small waves blur the mirror.
roughnessFactor = mix( 0.13, 0.3, tbFar ) + 0.06 * roughnessFactor;`,
    );
    if (lightsBegin) fs = fs.replace('#include <lights_fragment_begin>', lightsBegin);
    fs = fs.replace(
      '#include <lights_fragment_maps>',
      /* glsl */ `#include <lights_fragment_maps>
{
  vec3 tbN = transformNormalByInverseViewMatrix( normal, viewMatrix );
  vec3 tbV = normalize( cameraPosition - vTbWorld );
  float tbAlpha = pow2( max( material.roughness, 0.05 ) );
  float tbNV = saturate( dot( tbN, tbV ) );
  vec3 tbSpec = vec3( 0.0 );
  float tbDiff = 0.0;
  for ( int i = 0; i < ${MAX_GROUND_LAMPS}; i ++ ) {
    if ( i >= uLampCount ) break;
    vec3 tbL = uLampPos[ i ] - vTbWorld;
    float tbD2 = dot( tbL, tbL );
    if ( tbD2 > 3600.0 ) continue;
    tbL *= inversesqrt( tbD2 );
    vec3 tbH = normalize( tbL + tbV );
    float tbNL = saturate( dot( tbN, tbL ) );
    float tbF = 0.02 + 0.98 * pow( 1.0 - saturate( dot( tbV, tbH ) ), 5.0 );
    float tbWin = pow2( saturate( 1.0 - pow2( tbD2 / 3600.0 ) ) );
    float tbFall = 16.0 / max( tbD2, 1.0 ) * tbWin;
    tbSpec += tbF * V_GGX_SmithCorrelated( tbAlpha, tbNL, tbNV ) * D_GGX( tbAlpha, saturate( dot( tbN, tbH ) ) ) * tbNL * tbFall;
    tbDiff += tbNL * tbFall;
  }
  reflectedLight.directSpecular += uLampColor * tbSpec;
  // Light scattered back from inside the murky water.
  reflectedLight.directDiffuse += uLampColor * material.diffuseColor * tbDiff * 0.35;
}`,
    );
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => `tb-water:${lightsBegin ? 1 : 0}`;
  material.needsUpdate = true;
  return {
    setTime(t: number) {
      uniforms.uTbTime.value = t;
    },
  };
}

/**
 * Tide line on the quay walls: just above the water the concrete is
 * soaked (darker, glossy) with a green-brown stain below the tide mark,
 * fading out about 25 cm above the surface. Visual only.
 */
export function applyWaterline(material: MeshStandardMaterial, waterY: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTbWaterY = { value: waterY };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTbWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTbWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTbWorld;\nuniform float uTbWaterY;\nfloat tbWet;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
{
  float h = vTbWorld.y - uTbWaterY;
  // An uneven tide mark: the line wanders a few centimetres along the wall.
  float mark = 0.16 + 0.05 * sin( vTbWorld.x * 1.7 + vTbWorld.z * 2.3 ) + 0.03 * sin( vTbWorld.x * 7.1 - vTbWorld.z * 5.3 );
  tbWet = 1.0 - smoothstep( mark - 0.04, mark + 0.08, h );
  float stain = 1.0 - smoothstep( mark * 0.5, mark, h );
  diffuseColor.rgb *= mix( 1.0, 0.45, tbWet );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.75, 0.85, 0.6 ), stain );
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.18, tbWet );');
  };
  material.customProgramCacheKey = () => 'tb-waterline';
  material.needsUpdate = true;
}
