import { QUALITY_LEVELS, type QualityLevel } from '../rendering/QualityManager';
import { isLightingPresetId, type LightingPresetId } from '../rendering/LightingPresets';
import type { PresentationMode } from '../rendering/StudioStage';

/** Persisted user preferences. Keep this JSON-serialisable. */
export interface Settings {
  version: 1;
  quality: QualityLevel;
  autoRotate: boolean;
  showStats: boolean;
  reduceMotion: boolean;
  lightingPreset: LightingPresetId;
  presentationMode: PresentationMode;
  /** Automatically step quality down when rendering is persistently slow. */
  adaptiveQuality: boolean;
  /** Shows developer catalog tools (explicit opt-in). */
  developerMode: boolean;
  /** Missions: stylised blood particles on eliminations. */
  bloodEffects: boolean;
  /** Missions: draw guard view cones on the ground. */
  visionCones: boolean;
  /** Missions: show the radar (nearby guards, walls, exits). */
  radar: boolean;
  /** Missions: look speed multiplier (0.4–2.5). */
  lookSensitivity: number;
  /** Missions: strength of head bob, breathing and sway (0 = off … 1). */
  cameraMotion: number;
  /** Master sound volume (0 = muted … 1). */
  soundVolume: number;
  /** Ambience loops (wind, hum, machinery) relative to the master (0…1). */
  ambienceVolume: number;
}

/** Subset of the Web Storage API so tests can inject an in-memory store. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORAGE_KEY = 'tactical-blades.settings';

export function createDefaultSettings(defaultQuality: QualityLevel): Settings {
  return {
    version: 1,
    quality: defaultQuality,
    autoRotate: false,
    showStats: false,
    reduceMotion: false,
    lightingPreset: 'industrial',
    presentationMode: 'bench',
    adaptiveQuality: true,
    developerMode: false,
    bloodEffects: true,
    visionCones: true,
    radar: true,
    lookSensitivity: 1,
    cameraMotion: 0.6,
    soundVolume: 0.8,
    ambienceVolume: 0.7,
  };
}

/** Accepts unknown JSON and returns valid settings, falling back field by field. */
export function sanitizeSettings(raw: unknown, defaults: Settings): Settings {
  if (!raw || typeof raw !== 'object') return { ...defaults };
  const r = raw as Record<string, unknown>;
  const unit = (key: 'cameraMotion' | 'soundVolume' | 'ambienceVolume'): number =>
    typeof r[key] === 'number' && Number.isFinite(r[key]) ? Math.min(1, Math.max(0, r[key] as number)) : defaults[key];
  const bool = (key: keyof Settings): boolean =>
    typeof r[key] === 'boolean' ? (r[key] as boolean) : (defaults[key] as boolean);
  return {
    version: 1,
    quality: QUALITY_LEVELS.includes(r.quality as QualityLevel) ? (r.quality as QualityLevel) : defaults.quality,
    autoRotate: bool('autoRotate'),
    showStats: bool('showStats'),
    reduceMotion: bool('reduceMotion'),
    lightingPreset: isLightingPresetId(r.lightingPreset) ? r.lightingPreset : defaults.lightingPreset,
    presentationMode: r.presentationMode === 'floating' || r.presentationMode === 'bench' ? r.presentationMode : defaults.presentationMode,
    adaptiveQuality: bool('adaptiveQuality'),
    developerMode: bool('developerMode'),
    bloodEffects: bool('bloodEffects'),
    visionCones: bool('visionCones'),
    radar: bool('radar'),
    lookSensitivity:
      typeof r.lookSensitivity === 'number' && Number.isFinite(r.lookSensitivity)
        ? Math.min(2.5, Math.max(0.4, r.lookSensitivity))
        : defaults.lookSensitivity,
    cameraMotion: unit('cameraMotion'),
    soundVolume: unit('soundVolume'),
    ambienceVolume: unit('ambienceVolume'),
  };
}

/** Safe localStorage access: private browsing or blocked storage throws. */
function resolveStorage(): KeyValueStorage | null {
  try {
    const storage = globalThis.localStorage;
    const probe = '__tb_probe__';
    storage.setItem(probe, probe);
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

export class SettingsStore {
  private current: Settings;
  private readonly listeners = new Set<(settings: Settings) => void>();
  private readonly storage: KeyValueStorage | null;

  constructor(private readonly defaults: Settings, storage?: KeyValueStorage | null) {
    this.storage = storage === undefined ? resolveStorage() : storage;
    this.current = this.load();
  }

  /** False when settings can't be saved (e.g. storage blocked). */
  get isPersistent(): boolean {
    return this.storage !== null;
  }

  get(): Readonly<Settings> {
    return this.current;
  }

  update(patch: Partial<Omit<Settings, 'version'>>): void {
    this.current = sanitizeSettings({ ...this.current, ...patch }, this.defaults);
    this.save();
    for (const listener of this.listeners) listener(this.current);
  }

  reset(): void {
    this.current = { ...this.defaults };
    this.save();
    for (const listener of this.listeners) listener(this.current);
  }

  subscribe(listener: (settings: Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private load(): Settings {
    if (!this.storage) return { ...this.defaults };
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      return raw ? sanitizeSettings(JSON.parse(raw), this.defaults) : { ...this.defaults };
    } catch {
      return { ...this.defaults };
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch (error) {
      console.warn('[Settings] could not persist settings', error);
    }
  }
}
