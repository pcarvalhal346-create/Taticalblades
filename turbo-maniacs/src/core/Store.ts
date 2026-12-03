import type { Difficulty } from '../ai/AIDriver';
import type { QualityLevel } from '../rendering/Quality';
import { isRecord, loadJSON, saveJSON } from '../utils/storage';

// Central state manager for everything persisted: settings, progress
// (trophies, coins, unlocks, garage) and records. Versioned + validated so
// corrupt or old data never crashes the game.

export const STORE_VERSION = 1;

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  quality: QualityLevel | 'auto';
  motionBlur: boolean;
  cameraShake: boolean;
  dynamicResolution: boolean;
  touchControls: 'auto' | 'on' | 'off';
  autoAccelerate: boolean;
  difficulty: Difficulty;
  camera: 'near' | 'far';
  showFps: boolean;
}

export interface Cup {
  id: string;
  name: string;
  tracks: string[];
}

export const CUPS: Cup[] = [
  { id: 'sun-cup', name: 'Sunshine Cup', tracks: ['tropical-mayhem', 'candy-carnage', 'neon-overdrive', 'jurassic-rush'] },
  { id: 'fire-ice-cup', name: 'Fire & Ice Cup', tracks: ['frozen-madness', 'jurassic-rush', 'neon-overdrive', 'volcano-riot'] },
];

export type Trophy = 'gold' | 'silver' | 'bronze';

export interface PaintJob {
  id: string;
  name: string;
  /** Multiplied into the chassis base colour (null = original Meshy texture). */
  tint: string | null;
  price: number;
}

export const PAINTS: PaintJob[] = [
  { id: 'factory', name: 'Factory', tint: null, price: 0 },
  { id: 'sunset', name: 'Sunset', tint: '#ffb070', price: 60 },
  { id: 'mint', name: 'Mint', tint: '#9dffcf', price: 60 },
  { id: 'ice', name: 'Glacier', tint: '#a8d8ff', price: 90 },
  { id: 'violet', name: 'Violet', tint: '#c8a0ff', price: 90 },
  { id: 'shadow', name: 'Shadow', tint: '#6a6a78', price: 140 },
  { id: 'gold', name: 'Champion Gold', tint: '#ffd75a', price: 0 },
];

export interface RecordEntry {
  bestLap: number;
  bestRace: number;
  character: string;
}

export interface Progress {
  coins: number;
  trophies: Record<string, Trophy>; // key `${cup}:${difficulty}`
  unlockedCharacters: string[];
  ownedPaints: string[];
  paint: Record<string, string>; // character -> paint id
  records: Record<string, RecordEntry>; // track id
  races: number;
  wins: number;
}

interface Saved {
  version: number;
  settings: Settings;
  progress: Progress;
}

export const DEFAULT_SETTINGS: Settings = {
  master: 0.8,
  music: 0.55,
  sfx: 0.85,
  quality: 'auto',
  motionBlur: true,
  cameraShake: true,
  dynamicResolution: true,
  touchControls: 'auto',
  autoAccelerate: true,
  difficulty: 'normal',
  camera: 'near',
  showFps: false,
};

function defaultProgress(): Progress {
  return {
    coins: 0,
    trophies: {},
    unlockedCharacters: [],
    ownedPaints: ['factory'],
    paint: {},
    records: {},
    races: 0,
    wins: 0,
  };
}

const num = (v: unknown, d: number, min = 0, max = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
function pick<T extends string>(v: unknown, opts: readonly T[], d: T): T {
  return typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : d;
}

export function sanitizeSettings(v: unknown): Settings {
  const s = isRecord(v) ? v : {};
  const d = DEFAULT_SETTINGS;
  return {
    master: num(s.master, d.master),
    music: num(s.music, d.music),
    sfx: num(s.sfx, d.sfx),
    quality: pick(s.quality, ['auto', 'low', 'medium', 'high'] as const, d.quality),
    motionBlur: bool(s.motionBlur, d.motionBlur),
    cameraShake: bool(s.cameraShake, d.cameraShake),
    dynamicResolution: bool(s.dynamicResolution, d.dynamicResolution),
    touchControls: pick(s.touchControls, ['auto', 'on', 'off'] as const, d.touchControls),
    autoAccelerate: bool(s.autoAccelerate, d.autoAccelerate),
    difficulty: pick(s.difficulty, ['easy', 'normal', 'hard'] as const, d.difficulty),
    camera: pick(s.camera, ['near', 'far'] as const, d.camera),
    showFps: bool(s.showFps, d.showFps),
  };
}

export function sanitizeProgress(v: unknown): Progress {
  const p = isRecord(v) ? v : {};
  const out = defaultProgress();
  out.coins = num(p.coins, 0, 0, 1e7);
  out.races = num(p.races, 0, 0, 1e7);
  out.wins = num(p.wins, 0, 0, 1e7);
  if (isRecord(p.trophies)) {
    for (const [k, t] of Object.entries(p.trophies)) if (t === 'gold' || t === 'silver' || t === 'bronze') out.trophies[k] = t;
  }
  if (Array.isArray(p.unlockedCharacters)) out.unlockedCharacters = p.unlockedCharacters.filter((x): x is string => typeof x === 'string');
  if (Array.isArray(p.ownedPaints)) {
    const owned = p.ownedPaints.filter((x): x is string => typeof x === 'string' && PAINTS.some((pp) => pp.id === x));
    out.ownedPaints = Array.from(new Set(['factory', ...owned]));
  }
  if (isRecord(p.paint)) for (const [k, id] of Object.entries(p.paint)) if (typeof id === 'string' && PAINTS.some((pp) => pp.id === id)) out.paint[k] = id;
  if (isRecord(p.records)) {
    for (const [k, r] of Object.entries(p.records)) {
      if (!isRecord(r)) continue;
      const bestLap = num(r.bestLap, Infinity, 0, 1e6);
      const bestRace = num(r.bestRace, Infinity, 0, 1e6);
      if (Number.isFinite(bestLap) || Number.isFinite(bestRace)) out.records[k] = { bestLap, bestRace, character: typeof r.character === 'string' ? r.character : '' };
    }
  }
  return out;
}

const RANK: Record<Trophy, number> = { gold: 3, silver: 2, bronze: 1 };

export class Store {
  settings: Settings;
  progress: Progress;
  private listeners = new Set<() => void>();

  constructor() {
    const raw = loadJSON<unknown>('save', null);
    const saved = isRecord(raw) ? raw : {};
    // migrations would go here (version < STORE_VERSION)
    this.settings = sanitizeSettings(saved.settings);
    this.progress = sanitizeProgress(saved.progress);
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  save(): void {
    const data: Saved = { version: STORE_VERSION, settings: this.settings, progress: this.progress };
    saveJSON('save', data);
    for (const l of this.listeners) l();
  }

  updateSettings(patch: Partial<Settings>): void {
    this.settings = sanitizeSettings({ ...this.settings, ...patch });
    this.save();
  }

  isUnlocked(characterId: string, unlock: { kind: 'start' } | { kind: 'cup'; cup: string }): boolean {
    if (unlock.kind === 'start') return true;
    return this.progress.unlockedCharacters.includes(characterId);
  }

  /** Record a cup trophy; unlocks characters tied to the cup. Returns newly unlocked ids. */
  awardTrophy(cup: string, difficulty: Difficulty, trophy: Trophy | null, unlockables: { id: string; cup: string }[]): string[] {
    const key = `${cup}:${difficulty}`;
    if (trophy) {
      const prev = this.progress.trophies[key];
      if (!prev || RANK[trophy] > RANK[prev]) this.progress.trophies[key] = trophy;
      if (trophy === 'gold' && difficulty === 'hard' && !this.progress.ownedPaints.includes('gold')) this.progress.ownedPaints.push('gold');
    }
    const fresh: string[] = [];
    if (trophy) {
      for (const u of unlockables) {
        if (u.cup === cup && !this.progress.unlockedCharacters.includes(u.id)) {
          this.progress.unlockedCharacters.push(u.id);
          fresh.push(u.id);
        }
      }
    }
    this.save();
    return fresh;
  }

  bestTrophy(cup: string): Trophy | null {
    let best: Trophy | null = null;
    for (const d of ['easy', 'normal', 'hard'] as const) {
      const t = this.progress.trophies[`${cup}:${d}`];
      if (t && (!best || RANK[t] > RANK[best])) best = t;
    }
    return best;
  }

  /** Submit lap/race times. Returns which records were beaten. */
  submitRecord(track: string, character: string, bestLap: number, raceTime: number | null): { lap: boolean; race: boolean } {
    const cur = this.progress.records[track] ?? { bestLap: Infinity, bestRace: Infinity, character };
    const res = { lap: false, race: false };
    if (bestLap > 0 && bestLap < cur.bestLap) {
      cur.bestLap = bestLap;
      res.lap = true;
    }
    if (raceTime !== null && raceTime > 0 && raceTime < cur.bestRace) {
      cur.bestRace = raceTime;
      cur.character = character;
      res.race = true;
    }
    this.progress.records[track] = cur;
    this.save();
    return res;
  }

  addCoins(n: number): void {
    this.progress.coins = Math.max(0, Math.round(this.progress.coins + n));
    this.save();
  }

  buyPaint(id: string): boolean {
    const p = PAINTS.find((x) => x.id === id);
    if (!p || this.progress.ownedPaints.includes(id) || p.price <= 0 || this.progress.coins < p.price) return false;
    this.progress.coins -= p.price;
    this.progress.ownedPaints.push(id);
    this.save();
    return true;
  }

  setPaint(character: string, id: string): void {
    if (!this.progress.ownedPaints.includes(id)) return;
    this.progress.paint[character] = id;
    this.save();
  }

  paintFor(character: string): PaintJob {
    const id = this.progress.paint[character] ?? 'factory';
    return PAINTS.find((p) => p.id === id) ?? PAINTS[0]!;
  }

  resetProgress(): void {
    this.progress = defaultProgress();
    this.save();
  }
}

/** Grand Prix points per finishing position. */
export const GP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
