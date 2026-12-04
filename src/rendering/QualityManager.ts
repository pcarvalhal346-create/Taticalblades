import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { SettingsStore } from '../state/SettingsStore';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  level: QualityLevel;
  label: string;
  description: string;
  /** Upper bound for devicePixelRatio. */
  pixelRatioCap: number;
  /** Multiplier on the capped pixel ratio (render resolution). */
  renderScale: number;
  /** MSAA. A WebGL context attribute, so it only changes on reload. */
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  shadowRadius: number;
  /** Intensity of image-based (environment) lighting and reflections. */
  environmentIntensity: number;
  /** Max anisotropic filtering applied to model textures. */
  anisotropy: number;
  /** Multiplier on the lighting preset's rim light. */
  rimIntensity: number;
  /** PMREM cube size for environment reflections. */
  environmentSize: number;
  /** Resolution of the baked contact shadow. */
  contactShadowSize: number;
  /** Size of procedural detail textures. */
  proceduralTextureSize: number;
}

export const QUALITY_PRESETS: Readonly<Record<QualityLevel, QualityPreset>> = {
  low: {
    level: 'low',
    label: 'Low',
    description: 'Reduced resolution, low-resolution reflections, baked contact shadow only. Lowest battery use.',
    pixelRatioCap: 1,
    renderScale: 0.85,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    shadowRadius: 1,
    environmentIntensity: 0.75,
    anisotropy: 1,
    rimIntensity: 0.85,
    environmentSize: 128,
    contactShadowSize: 256,
    proceduralTextureSize: 256,
  },
  medium: {
    level: 'medium',
    label: 'Medium',
    description: 'Balanced resolution, soft dynamic shadows and environment reflections.',
    pixelRatioCap: 1.5,
    renderScale: 1,
    antialias: true,
    shadows: true,
    shadowMapSize: 1024,
    shadowRadius: 4,
    environmentIntensity: 0.9,
    anisotropy: 4,
    rimIntensity: 1,
    environmentSize: 256,
    contactShadowSize: 512,
    proceduralTextureSize: 512,
  },
  high: {
    level: 'high',
    label: 'High',
    description: 'Full resolution, sharper reflections and shadows, stronger rim light, best texture filtering.',
    pixelRatioCap: 2,
    renderScale: 1,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowRadius: 6,
    environmentIntensity: 1,
    anisotropy: 8,
    rimIntensity: 1.15,
    environmentSize: 512,
    contactShadowSize: 1024,
    proceduralTextureSize: 512,
  },
  ultra: {
    level: 'ultra',
    label: 'Ultra',
    description: 'Desktop GPUs: largest shadow maps, screen-space ambient occlusion in missions, sharpest reflections.',
    pixelRatioCap: 2,
    renderScale: 1,
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    shadowRadius: 8,
    environmentIntensity: 1,
    anisotropy: 16,
    rimIntensity: 1.15,
    environmentSize: 1024,
    contactShadowSize: 1024,
    proceduralTextureSize: 1024,
  },
};

/** Levels in ascending cost. */
export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

export interface DeviceHints {
  coarsePointer: boolean;
  /** navigator.deviceMemory in GB when available. */
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

/** Conservative default: touch devices and weak hardware start on LOW. */
export function defaultQualityFor(hints: DeviceHints): QualityLevel {
  if (hints.coarsePointer) return 'low';
  if ((hints.deviceMemory ?? 8) <= 4 || (hints.hardwareConcurrency ?? 8) <= 4) return 'low';
  return 'medium';
}

export function readDeviceHints(): DeviceHints {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    coarsePointer: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
  };
}

/** Owns the active preset; persists it and announces changes. */
export class QualityManager {
  /** The preset the WebGL context was created with (fixes antialias). */
  readonly startupPreset: QualityPreset;
  private lastLevel: QualityLevel;

  constructor(
    private readonly settings: SettingsStore,
    bus: EventBus<GameEvents>,
  ) {
    this.startupPreset = this.preset;
    this.lastLevel = this.level;
    // Any settings change (selector, "restore defaults") announces a new level once.
    settings.subscribe((s) => {
      if (s.quality === this.lastLevel) return;
      this.lastLevel = s.quality;
      bus.emit('quality:changed', { level: s.quality });
    });
  }

  get level(): QualityLevel {
    return this.settings.get().quality;
  }

  get preset(): QualityPreset {
    return QUALITY_PRESETS[this.level];
  }

  /** True when the selected preset needs a reload to fully apply (MSAA). */
  get needsReload(): boolean {
    return this.preset.antialias !== this.startupPreset.antialias;
  }

  setLevel(level: QualityLevel): void {
    this.settings.update({ quality: level });
  }
}
