/**
 * Studio lighting presets. Each preset drives the real renderer: exposure,
 * the reflection environment (procedural studio or HDRI), the visible
 * background, direct key/fill/rim lights, fog and contact-shadow strength.
 */
import { HDRIS } from '../data/hdris';

export type LightingPresetId = 'industrial' | 'technical' | 'cinematic' | 'photo' | 'harbour';

/** Emissive panel in the procedural reflection studio (room is 20×10×20, floor at y=-1). */
export interface StudioPanel {
  position: [number, number, number];
  size: [number, number];
  /** Rotation in radians [x, y, z]. */
  rotation: [number, number, number];
  color: string;
  intensity: number;
}

export interface DirectLight {
  color: string;
  intensity: number;
  /** Azimuth (radians, 0 = camera side +Z) and elevation (radians). */
  azimuth: number;
  elevation: number;
}

export interface LightingPreset {
  id: LightingPresetId;
  label: string;
  description: string;
  exposure: number;
  environmentIntensity: number;
  /** Optional HDRI (path relative to site root). Falls back to the procedural studio. */
  hdriPath?: string;
  studio: { roomColor: string; roomIntensity: number; panels: StudioPanel[] };
  background: { inner: string; outer: string };
  fog: { color: string; near: number; far: number };
  key: DirectLight;
  fill: DirectLight;
  rim: DirectLight;
  ambient: { sky: string; ground: string; intensity: number };
  contactShadowOpacity: number;
  /** Strength of the directional (shadow-map) shadow on the catcher. */
  shadowOpacity: number;
}

const top = (color: string, intensity: number, w = 8, d = 4): StudioPanel => ({
  position: [0, 8.9, 1],
  size: [w, d],
  rotation: [Math.PI / 2, 0, 0],
  color,
  intensity,
});
const side = (x: number, z: number, color: string, intensity: number, w = 1.2, h = 6): StudioPanel => ({
  position: [x, 3.5, z],
  size: [w, h],
  rotation: [0, x < 0 ? Math.PI / 2 : -Math.PI / 2, 0],
  color,
  intensity,
});
const front = (color: string, intensity: number, w = 10, h = 1.5, y = 2): StudioPanel => ({
  position: [0, y, 9.9],
  size: [w, h],
  rotation: [0, Math.PI, 0],
  color,
  intensity,
});
const back = (color: string, intensity: number, w = 6, h = 1.2, y = 5): StudioPanel => ({
  position: [0, y, -9.9],
  size: [w, h],
  rotation: [0, 0, 0],
  color,
  intensity,
});

export const LIGHTING_PRESETS: Readonly<Record<LightingPresetId, LightingPreset>> = {
  industrial: {
    id: 'industrial',
    label: 'Industrial Studio',
    description: 'Neutral inspection light, controlled reflections, graphite backdrop.',
    exposure: 1,
    environmentIntensity: 1,
    studio: {
      roomColor: '#26282b',
      roomIntensity: 1,
      panels: [top('#fff4e6', 3.6), side(-9.9, 0, '#eef2ff', 2.4), side(9.9, -2, '#fff1e0', 1.6), front('#ffffff', 0.8)],
    },
    background: { inner: '#17181b', outer: '#0a0b0c' },
    fog: { color: '#0b0c0e', near: 9, far: 28 },
    key: { color: '#fff3e4', intensity: 2.6, azimuth: 0.7, elevation: 0.95 },
    fill: { color: '#dbe4f5', intensity: 0.6, azimuth: -1.1, elevation: 0.35 },
    rim: { color: '#ffffff', intensity: 1, azimuth: 2.8, elevation: 0.55 },
    ambient: { sky: '#c3cad4', ground: '#0b0b0c', intensity: 0.2 },
    contactShadowOpacity: 0.75,
    shadowOpacity: 0.45,
  },
  technical: {
    id: 'technical',
    label: 'Technical Inspection',
    description: 'Bright, flat, neutral white light for reading surface detail.',
    exposure: 1.05,
    environmentIntensity: 1,
    studio: {
      roomColor: '#5c5e61',
      roomIntensity: 1,
      panels: [
        top('#ffffff', 2.4, 12, 8),
        side(-9.9, 0, '#ffffff', 1.8, 4, 7),
        side(9.9, 0, '#ffffff', 1.8, 4, 7),
        front('#ffffff', 1.6, 14, 5, 3),
        back('#ffffff', 1.2, 12, 4, 4),
      ],
    },
    background: { inner: '#4a4c50', outer: '#2c2e31' },
    fog: { color: '#2e3033', near: 12, far: 34 },
    key: { color: '#ffffff', intensity: 1.6, azimuth: 0.3, elevation: 1.1 },
    fill: { color: '#ffffff', intensity: 1.1, azimuth: -1.2, elevation: 0.6 },
    rim: { color: '#ffffff', intensity: 0.6, azimuth: 3, elevation: 0.6 },
    ambient: { sky: '#ffffff', ground: '#6a6a6a', intensity: 0.55 },
    contactShadowOpacity: 0.45,
    shadowOpacity: 0.25,
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic Dark',
    description: 'Dark collector presentation with controlled rim light.',
    exposure: 0.95,
    environmentIntensity: 0.75,
    studio: {
      roomColor: '#060607',
      roomIntensity: 1,
      panels: [top('#fff0dc', 1.8, 3, 7), side(-9.9, -4, '#cfe0ff', 3.2, 0.6, 7), side(9.9, -5, '#ffe2bf', 2.4, 0.6, 7), back('#ffffff', 1.4, 8, 0.6, 3)],
    },
    background: { inner: '#0e0f11', outer: '#030304' },
    fog: { color: '#040405', near: 7, far: 22 },
    key: { color: '#ffe9cf', intensity: 1.7, azimuth: 0.9, elevation: 1.1 },
    fill: { color: '#c9d6f0', intensity: 0.12, azimuth: -1.2, elevation: 0.3 },
    rim: { color: '#d8e6ff', intensity: 2.6, azimuth: -2.6, elevation: 0.5 },
    ambient: { sky: '#8790a0', ground: '#000000', intensity: 0.06 },
    contactShadowOpacity: 0.85,
    shadowOpacity: 0.6,
  },
  photo: {
    id: 'photo',
    label: 'Photography Studio',
    description: 'Soft, clean light on a neutral light-grey sweep.',
    exposure: 1,
    environmentIntensity: 0.95,
    studio: {
      roomColor: '#8e8e8c',
      roomIntensity: 1,
      panels: [top('#ffffff', 3, 10, 6), side(-9.9, 2, '#ffffff', 2.4, 5, 6), side(9.9, 2, '#fffaf2', 1.6, 5, 6), front('#ffffff', 1.2, 12, 3, 2.5)],
    },
    background: { inner: '#c9c8c4', outer: '#a3a29e' },
    fog: { color: '#a7a6a2', near: 10, far: 30 },
    key: { color: '#ffffff', intensity: 2, azimuth: 0.6, elevation: 1.05 },
    fill: { color: '#f4f6fb', intensity: 0.8, azimuth: -1.2, elevation: 0.5 },
    rim: { color: '#ffffff', intensity: 1.1, azimuth: 2.9, elevation: 0.6 },
    ambient: { sky: '#ffffff', ground: '#8a8a88', intensity: 0.35 },
    contactShadowOpacity: 0.6,
    shadowOpacity: 0.3,
  },
  harbour: {
    id: 'harbour',
    label: 'Night Harbour',
    description: 'Reflections from a real night promenade (CC0 HDRI), warm street lamps, low key.',
    exposure: 1,
    environmentIntensity: 1.4,
    hdriPath: HDRIS['blue-lagoon-night'].path,
    // Fallback studio when the HDRI can't be loaded: dim, sodium-warm panels.
    studio: {
      roomColor: '#14171c',
      roomIntensity: 1,
      panels: [top('#ffd2a1', 1.6, 6, 3), side(-9.9, 2, '#ffb877', 1.4), side(9.9, -2, '#9fb3d6', 0.8), back('#ffe0b8', 1.2)],
    },
    background: { inner: '#14171c', outer: '#07080a' },
    fog: { color: '#08090b', near: 9, far: 28 },
    key: { color: '#ffd9ae', intensity: 1.8, azimuth: 0.9, elevation: 0.7 },
    fill: { color: '#8fa4c8', intensity: 0.35, azimuth: -1.2, elevation: 0.4 },
    rim: { color: '#ffe3c2', intensity: 1.2, azimuth: 2.7, elevation: 0.45 },
    ambient: { sky: '#7d8aa3', ground: '#0a0a0b', intensity: 0.12 },
    contactShadowOpacity: 0.8,
    shadowOpacity: 0.5,
  },
};

export const LIGHTING_PRESET_ORDER: readonly LightingPresetId[] = ['industrial', 'technical', 'cinematic', 'photo', 'harbour'];

export function isLightingPresetId(value: unknown): value is LightingPresetId {
  return typeof value === 'string' && value in LIGHTING_PRESETS;
}
