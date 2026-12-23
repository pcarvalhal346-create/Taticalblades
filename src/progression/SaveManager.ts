import { DEFAULT_PAINT, type PaintScheme } from '../config/paint';
import type { QualityId } from '../config/quality';
import { TUNING, type Difficulty } from '../config/tuning';
import { NO_UPGRADES, type UpgradeId, type UpgradeLevels } from '../vehicle/stats';

export interface Settings {
  quality: QualityId; volume: number; cinematics: boolean; reducedMotion: boolean; assist: number;
  difficulty: Difficulty; touch: 'auto' | 'on' | 'off'; autoThrottle: boolean;
}
export interface SaveData {
  version: 1; money: number; upgrades: UpgradeLevels; paint: PaintScheme; stage: number;
  bestLap: number | null; bestRace: number | null; bestRage: number; settings: Settings; seenHelp: boolean;
}
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const KEY = 'road-fury.save';

export const freshSave = (quality: QualityId): SaveData => ({
  version: 1, money: 500, upgrades: { ...NO_UPGRADES }, paint: { ...DEFAULT_PAINT }, stage: 0,
  bestLap: null, bestRace: null, bestRage: 0, seenHelp: false,
  settings: { quality, volume: 0.8, cinematics: true, reducedMotion: false, assist: 0.85, difficulty: 'normal', touch: 'auto', autoThrottle: false },
});

/** Persistência local tolerante: dados corrompidos ou de outra versão nunca impedem o jogo de abrir. */
export class SaveManager {
  readonly data: SaveData;
  available = true;

  constructor(private readonly store: StorageLike | null, quality: QualityId) {
    this.data = freshSave(quality);
    try {
      const raw = store?.getItem(KEY);
      if (raw) sanitize(this.data, JSON.parse(raw));
    } catch { this.available = store !== null; }
    if (!store) this.available = false;
  }

  save(): void {
    try { this.store?.setItem(KEY, JSON.stringify(this.data)); } catch { this.available = false; }
  }
  reset(): void {
    const keep = this.data.settings;
    Object.assign(this.data, freshSave(keep.quality), { settings: keep });
    this.save();
  }
}

/** Copia só campos conhecidos e com tipos/limites válidos. */
function sanitize(d: SaveData, raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) return;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const time = (v: unknown): number | null => (typeof v === 'number' && v > 5 && Number.isFinite(v) ? v : null);
  d.money = Math.floor(num(r.money, 0, 1e9, d.money));
  d.stage = Math.floor(num(r.stage, 0, 99, 0));
  d.bestLap = time(r.bestLap); d.bestRace = time(r.bestRace);
  d.bestRage = Math.floor(num(r.bestRage, 0, 1e9, 0));
  d.seenHelp = r.seenHelp === true;
  const u = (r.upgrades ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(d.upgrades) as UpgradeId[]) d.upgrades[k] = Math.floor(num(u[k], 0, TUNING.economy.maxLevel, 0));
  const p = (r.paint ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(d.paint) as (keyof PaintScheme)[]) d.paint[k] = Math.floor(num(p[k], 0, 0xffffff, d.paint[k]));
  const s = (r.settings ?? {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, opts: readonly T[], def: T): T => (opts.includes(v as T) ? (v as T) : def);
  const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);
  const c = d.settings;
  c.quality = pick(s.quality, ['baixa', 'media', 'alta'], c.quality);
  c.difficulty = pick(s.difficulty, ['facil', 'normal', 'dificil'], c.difficulty);
  c.touch = pick(s.touch, ['auto', 'on', 'off'], c.touch);
  c.volume = num(s.volume, 0, 1, c.volume); c.assist = num(s.assist, 0, 1, c.assist);
  c.cinematics = bool(s.cinematics, c.cinematics); c.reducedMotion = bool(s.reducedMotion, c.reducedMotion); c.autoThrottle = bool(s.autoThrottle, c.autoThrottle);
}
