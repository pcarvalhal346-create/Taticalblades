import type { PlayerProfile } from './types';

/** Deterministic experience rules (fictional; no monetisation). */
export const XP_RULES = {
  firstInspection: 25,
  discovery: 10,
  validImport: 50,
} as const;

/** Total XP required to reach level index+1. Level 1 starts at 0. */
export const LEVEL_THRESHOLDS: readonly number[] = [0, 100, 250, 500, 900, 1500, 2400, 3600, 5200, 7500, 10500, 14500];

export const TIERS: ReadonlyArray<{ name: string; minLevel: number }> = [
  { name: 'Apprentice', minLevel: 1 },
  { name: 'Enthusiast', minLevel: 3 },
  { name: 'Collector', minLevel: 5 },
  { name: 'Specialist', minLevel: 7 },
  { name: 'Curator', minLevel: 9 },
  { name: 'Master Collector', minLevel: 11 },
];

export function levelForXp(xp: number): number {
  let level = 1;
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) if (xp >= LEVEL_THRESHOLDS[i]) level = i + 1;
  return level;
}

export function tierForLevel(level: number): string {
  let tier = TIERS[0].name;
  for (const t of TIERS) if (level >= t.minLevel) tier = t.name;
  return tier;
}

/** Progress inside the current level, 0..1 (1 at max level). */
export function levelProgress(xp: number): { level: number; current: number; next: number | null; ratio: number } {
  const level = levelForXp(xp);
  const current = LEVEL_THRESHOLDS[level - 1];
  const next = LEVEL_THRESHOLDS[level] ?? null;
  return { level, current, next, ratio: next === null ? 1 : (xp - current) / (next - current) };
}

export interface GrantResult {
  granted: boolean;
  xp: number;
  credits: number;
  levelBefore: number;
  levelAfter: number;
}

/**
 * Idempotent grant: each reward has a stable key stored in the profile's
 * ledger, so reloads, retries and rapid clicks can never award it twice.
 * Phase M5: a reward may also pay fictional credits (same ledger key).
 */
export function grantReward(profile: PlayerProfile, key: string, xp: number, credits = 0): GrantResult {
  const levelBefore = levelForXp(profile.xp);
  const x = Math.max(0, Math.floor(xp));
  const c = Math.max(0, Math.floor(credits));
  if (profile.rewardLedger.includes(key) || (x <= 0 && c <= 0)) return { granted: false, xp: 0, credits: 0, levelBefore, levelAfter: levelBefore };
  profile.rewardLedger.push(key);
  profile.xp += x;
  profile.armoury.credits += c;
  return { granted: true, xp: x, credits: c, levelBefore, levelAfter: levelForXp(profile.xp) };
}
