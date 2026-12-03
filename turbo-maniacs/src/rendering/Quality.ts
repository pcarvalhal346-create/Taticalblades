// Three graphics presets. "auto" picks one from device hints and the dynamic
// resolution controller refines the pixel ratio at runtime.

export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualityPreset {
  level: QualityLevel;
  maxPixelRatio: number;
  minPixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  bloom: boolean;
  speedFx: boolean;
  particleBudget: number;
  decorDensity: number;
  terrainResolution: number;
  drawDistance: number;
  skidmarks: number;
}

export const PRESETS: Record<QualityLevel, QualityPreset> = {
  low: {
    level: 'low', maxPixelRatio: 1, minPixelRatio: 0.6, antialias: false, shadows: false, shadowMapSize: 512,
    bloom: false, speedFx: false, particleBudget: 700, decorDensity: 0.45, terrainResolution: 4.5, drawDistance: 420, skidmarks: 300,
  },
  medium: {
    level: 'medium', maxPixelRatio: 1.5, minPixelRatio: 0.75, antialias: true, shadows: true, shadowMapSize: 1024,
    bloom: true, speedFx: true, particleBudget: 1800, decorDensity: 0.75, terrainResolution: 3.2, drawDistance: 560, skidmarks: 700,
  },
  high: {
    level: 'high', maxPixelRatio: 2, minPixelRatio: 1, antialias: true, shadows: true, shadowMapSize: 2048,
    bloom: true, speedFx: true, particleBudget: 3500, decorDensity: 1, terrainResolution: 2.5, drawDistance: 700, skidmarks: 1200,
  },
};

export function autoQuality(): QualityLevel {
  const nav = globalThis.navigator as Navigator & { deviceMemory?: number };
  const touch = typeof window !== 'undefined' && ('ontouchstart' in window || (nav?.maxTouchPoints ?? 0) > 0);
  const mem = nav?.deviceMemory ?? 8;
  const cores = nav?.hardwareConcurrency ?? 8;
  if (touch || mem <= 4 || cores <= 4) return 'low';
  if (mem <= 8 && cores <= 8) return 'medium';
  return 'high';
}
