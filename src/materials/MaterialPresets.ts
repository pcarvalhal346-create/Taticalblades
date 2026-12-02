import type { SurfacePattern } from './proceduralTextures';

/**
 * Visual material presets for the game's look only. They describe how a
 * surface *appears* (colour, metalness, roughness, micro-texture). They are
 * not metallurgical recipes and carry no gameplay or performance meaning.
 */
export interface MaterialPreset {
  id: MaterialPresetId;
  label: string;
  /** Short description of the visual appearance. */
  description: string;
  color: string;
  metalness: number;
  roughness: number;
  /** Clearcoat layer (requires MeshPhysicalMaterial; converted automatically). */
  clearcoat?: number;
  clearcoatRoughness?: number;
  envMapIntensity?: number;
  /** Procedural micro-surface pattern. */
  pattern?: SurfacePattern;
  /** Texture repeat over the UV space. */
  repeat?: number;
  normalScale?: number;
  /** Pattern also provides a colour map (wood, carbon, textile). */
  usesColorMap?: boolean;
}

export type MaterialPresetId =
  | 'satin-steel'
  | 'brushed-steel'
  | 'polished-steel'
  | 'dark-metallic-coating'
  | 'matte-black-coating'
  | 'stonewashed'
  | 'carbon-fiber'
  | 'textured-polymer'
  | 'rubberized'
  | 'natural-wood'
  | 'textile';

export const MATERIAL_PRESETS: readonly MaterialPreset[] = [
  { id: 'satin-steel', label: 'Satin Steel', description: 'Soft, even metallic sheen.', color: '#b8babc', metalness: 1, roughness: 0.32, pattern: 'satin', repeat: 4, normalScale: 0.25 },
  { id: 'brushed-steel', label: 'Brushed Steel', description: 'Directional fine-line finish.', color: '#c1c2c3', metalness: 1, roughness: 0.36, pattern: 'brushed', repeat: 3, normalScale: 0.35 },
  { id: 'polished-steel', label: 'Polished Steel', description: 'Mirror-like, sharp reflections.', color: '#dedfe0', metalness: 1, roughness: 0.07 },
  { id: 'dark-metallic-coating', label: 'Dark Metallic Coating', description: 'Graphite coating with a subtle metallic lift.', color: '#2e3032', metalness: 0.7, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.4 },
  { id: 'matte-black-coating', label: 'Matte Black Coating', description: 'Flat, non-reflective black.', color: '#151516', metalness: 0.15, roughness: 0.8 },
  { id: 'stonewashed', label: 'Stonewashed', description: 'Tumbled, randomly scuffed metal.', color: '#9c9ea0', metalness: 1, roughness: 0.44, pattern: 'stonewash', repeat: 2, normalScale: 0.5 },
  { id: 'carbon-fiber', label: 'Carbon Fiber Look', description: 'Woven twill under a glossy coat.', color: '#ffffff', metalness: 0.15, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08, pattern: 'carbon', repeat: 3, normalScale: 0.4, usesColorMap: true },
  { id: 'textured-polymer', label: 'Textured Polymer', description: 'Grippy moulded dielectric surface.', color: '#25272a', metalness: 0, roughness: 0.72, pattern: 'grip', repeat: 4, normalScale: 0.6 },
  { id: 'rubberized', label: 'Rubberized', description: 'Soft-touch, very diffuse surface.', color: '#1c1c1d', metalness: 0, roughness: 0.92, pattern: 'rubber', repeat: 2, normalScale: 0.3 },
  { id: 'natural-wood', label: 'Natural Wood', description: 'Warm grain under a light finish.', color: '#ffffff', metalness: 0, roughness: 0.58, clearcoat: 0.2, clearcoatRoughness: 0.35, pattern: 'wood', repeat: 1, normalScale: 0.25, usesColorMap: true },
  { id: 'textile', label: 'Textile Wrap', description: 'Woven cord / canvas look.', color: '#ffffff', metalness: 0, roughness: 0.95, pattern: 'textile', repeat: 4, normalScale: 0.8, usesColorMap: true },
];

export function findMaterialPreset(id: string): MaterialPreset | undefined {
  return MATERIAL_PRESETS.find((p) => p.id === id);
}
