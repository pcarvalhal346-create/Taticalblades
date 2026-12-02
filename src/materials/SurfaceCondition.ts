import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, type Material, type IUniform } from 'three';
import { blur, fbm, strokes, valueNoise } from './proceduralTextures';

/**
 * Visual-only surface condition. Purely cosmetic: it changes how the
 * surface looks (scratches, scuffs, dust, discoloration), never any
 * functional property. Implemented as a shader layer on the material
 * clones, so it is fully reversible and never touches the original asset.
 */
export type SurfaceConditionId = 'factory-new' | 'light-wear' | 'moderate-wear' | 'heavy-wear' | 'restored' | 'collector';

export interface SurfaceConditionParams {
  scratches: number;
  scuffs: number;
  dust: number;
  oxidation: number;
  /** Reduces roughness (refinished look). */
  polish: number;
}

export interface SurfaceCondition {
  id: SurfaceConditionId;
  label: string;
  description: string;
  params: SurfaceConditionParams;
}

export const SURFACE_CONDITIONS: readonly SurfaceCondition[] = [
  { id: 'factory-new', label: 'Factory New', description: 'As the asset was authored.', params: { scratches: 0, scuffs: 0, dust: 0, oxidation: 0, polish: 0 } },
  { id: 'light-wear', label: 'Light Wear', description: 'A few fine scratches and handling marks.', params: { scratches: 0.35, scuffs: 0.2, dust: 0.05, oxidation: 0, polish: 0 } },
  { id: 'moderate-wear', label: 'Moderate Wear', description: 'Visible scratches, scuffs and light dust.', params: { scratches: 0.65, scuffs: 0.5, dust: 0.25, oxidation: 0.12, polish: 0 } },
  { id: 'heavy-wear', label: 'Heavy Wear', description: 'Dense scratching, dust and discoloured patches.', params: { scratches: 1, scuffs: 0.85, dust: 0.55, oxidation: 0.45, polish: 0 } },
  { id: 'restored', label: 'Restored', description: 'Cleaned and refinished, faint remaining marks.', params: { scratches: 0.12, scuffs: 0, dust: 0, oxidation: 0, polish: 0.35 } },
  { id: 'collector', label: 'Collector Condition', description: 'Pristine, display-polished presentation.', params: { scratches: 0, scuffs: 0, dust: 0, oxidation: 0, polish: 0.2 } },
];

export function findCondition(id: string): SurfaceCondition {
  return SURFACE_CONDITIONS.find((c) => c.id === id) ?? SURFACE_CONDITIONS[0];
}

/**
 * RGBA mask texture: R scratches, G scuffs, B dust, A discoloration blotches.
 * Generated with a DataTexture (no canvas) to avoid premultiplied-alpha loss.
 */
export function createWearTexture(size = 512): DataTexture {
  const scratches = strokes(size, Math.round(size * 1.6), 901, { minLen: size * 0.02, maxLen: size * 0.25, strength: [0.4, 1] });
  const fine = strokes(size, Math.round(size * 4), 902, { minLen: 3, maxLen: size * 0.03, strength: [0.2, 0.7] }, scratches);
  const scuffs = blur(fbm(size, 6, 6, 4, 903), size, 1);
  const dust = fbm(size, 32, 32, 3, 904);
  const blotch = fbm(size, 3, 3, 4, 905);
  const grain = valueNoise(size, 128, 128, 906);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const sc = Math.max(0, (scuffs[i] - 0.55) * 3.2);
    const ox = Math.max(0, (blotch[i] - 0.5) * 2.6) * (0.7 + grain[i] * 0.3);
    data[i * 4] = Math.round(Math.min(1, fine[i]) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, sc) * 255);
    data[i * 4 + 2] = Math.round(Math.min(1, dust[i] * dust[i] * 1.6) * 255);
    data[i * 4 + 3] = Math.round(Math.min(1, ox) * 255);
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = NoColorSpace;
  texture.premultiplyAlpha = false;
  texture.name = 'tb:wear';
  texture.needsUpdate = true;
  return texture;
}

export interface WearUniforms {
  uTbWearMap: IUniform<DataTexture | null>;
  uTbScale: IUniform<number>;
  uTbScratch: IUniform<number>;
  uTbScuff: IUniform<number>;
  uTbDust: IUniform<number>;
  uTbOxid: IUniform<number>;
  uTbPolish: IUniform<number>;
}

export function createWearUniforms(): WearUniforms {
  return {
    uTbWearMap: { value: null },
    uTbScale: { value: 1.6 },
    uTbScratch: { value: 0 },
    uTbScuff: { value: 0 },
    uTbDust: { value: 0 },
    uTbOxid: { value: 0 },
    uTbPolish: { value: 0 },
  };
}

const VERTEX_DECL = /* glsl */ `
varying vec3 vTbPos;
varying vec3 vTbNormal;
`;
const VERTEX_BODY = /* glsl */ `
vTbPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTbNormal = normalize(mat3(modelMatrix) * objectNormal);
`;
const FRAGMENT_DECL = /* glsl */ `
varying vec3 vTbPos;
varying vec3 vTbNormal;
uniform sampler2D uTbWearMap;
uniform float uTbScale, uTbScratch, uTbScuff, uTbDust, uTbOxid, uTbPolish;
vec4 tbTriplanar(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  return texture2D(uTbWearMap, p.yz * uTbScale) * w.x
       + texture2D(uTbWearMap, p.xz * uTbScale) * w.y
       + texture2D(uTbWearMap, p.xy * uTbScale) * w.z;
}
`;
// Inserted after metalness is resolved and before lighting uses the values.
const FRAGMENT_BODY = /* glsl */ `
{
  vec3 tbN = normalize(vTbNormal);
  vec4 tbMask = tbTriplanar(vTbPos, tbN);
  float tbScratch = tbMask.r * uTbScratch;
  float tbScuff = tbMask.g * uTbScuff;
  float tbDust = tbMask.b * uTbDust * smoothstep(-0.2, 0.9, tbN.y);
  float tbOx = tbMask.a * uTbOxid * smoothstep(0.3, 0.8, metalnessFactor);
  roughnessFactor *= (1.0 - uTbPolish * 0.35);
  // Scratches: lighter, sharper lines (exposed / burnished surface).
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + 0.06, tbScratch * 0.55);
  roughnessFactor = mix(roughnessFactor, max(roughnessFactor * 0.6, 0.18), tbScratch * 0.6);
  // Scuffs: duller, slightly desaturated patches.
  float tbLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(tbLuma), tbScuff * 0.35);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor + 0.35, 1.0), tbScuff);
  // Cosmetic discoloration on metallic areas.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.17, 0.08), tbOx * 0.65);
  roughnessFactor = mix(roughnessFactor, 0.85, tbOx * 0.7);
  metalnessFactor = mix(metalnessFactor, 0.3, tbOx * 0.6);
  // Dust settles on upward-facing surfaces.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.49, 0.45), tbDust * 0.7);
  roughnessFactor = mix(roughnessFactor, 0.95, tbDust);
  metalnessFactor = mix(metalnessFactor, 0.0, tbDust * 0.8);
  roughnessFactor = clamp(roughnessFactor, 0.04, 1.0);
}
`;

/** Install the wear layer on a PBR material (no-op for unlit materials). */
export function installWear(material: Material, uniforms: WearUniforms): void {
  const m = material as Material & { isMeshStandardMaterial?: boolean };
  if (!m.isMeshStandardMaterial || material.userData.tbWear) return;
  material.userData.tbWear = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_BODY}`);
  };
  material.customProgramCacheKey = () => 'tb-wear-v1';
  material.needsUpdate = true;
}

export function setConditionUniforms(uniforms: WearUniforms, params: SurfaceConditionParams): void {
  uniforms.uTbScratch.value = params.scratches;
  uniforms.uTbScuff.value = params.scuffs;
  uniforms.uTbDust.value = params.dust;
  uniforms.uTbOxid.value = params.oxidation;
  uniforms.uTbPolish.value = params.polish;
}

export function isPristine(params: SurfaceConditionParams): boolean {
  return Object.values(params).every((v) => v === 0);
}
