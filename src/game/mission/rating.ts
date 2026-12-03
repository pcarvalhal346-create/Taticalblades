import type { MissionStats } from './MissionSimulation';

export type MissionRank = 'ghost' | 'shadow' | 'professional' | 'compromised';

export const RANK_LABEL: Record<MissionRank, string> = {
  ghost: 'Ghost',
  shadow: 'Shadow',
  professional: 'Professional',
  compromised: 'Compromised',
};

export interface MissionRating {
  rank: MissionRank;
  score: number;
  notes: string[];
}

/**
 * End-of-mission rating.
 *  Ghost        – never spotted, no bodies found, no alarm, only the target eliminated
 *  Shadow       – never spotted, no bodies found and no alarm
 *  Professional – mission completed
 *  Compromised  – mission failed
 * Collected intel adds 150 points each; it never affects the rank.
 */
/** @param intelTotal intel in the level (notes only; collected intel adds to the score) */
export function rateMission(stats: MissionStats, completed: boolean, targets: number, intelTotal = 0): MissionRating {
  const notes: string[] = [];
  if (!completed) return { rank: 'compromised', score: 0, notes: ['Mission failed.'] };
  const extraLethal = Math.max(0, stats.eliminated - targets);
  if (stats.spotted) notes.push(`Spotted ${stats.spotted}×`);
  if (stats.bodiesFound) notes.push(`${stats.bodiesFound} bod${stats.bodiesFound === 1 ? 'y' : 'ies'} found`);
  if (extraLethal) notes.push(`${extraLethal} non-target elimination${extraLethal === 1 ? '' : 's'}`);
  if (stats.neutralized) notes.push(`${stats.neutralized} neutralised`);
  if (stats.alarms) notes.push(`${stats.alarms} alarm${stats.alarms === 1 ? '' : 's'} raised`);
  if (stats.bodiesHidden) notes.push(`${stats.bodiesHidden} bod${stats.bodiesHidden === 1 ? 'y' : 'ies'} hidden`);
  if (stats.radioMissed) notes.push(`${stats.radioMissed} missed check-in${stats.radioMissed === 1 ? '' : 's'}`);
  if (intelTotal) notes.push(`Intel ${stats.intel}/${intelTotal}`);
  if (stats.disarms) notes.push(`${stats.disarms} disarm${stats.disarms === 1 ? '' : 's'}`);
  // An alarm (even one later escaped) rules out the stealth ranks.
  const unseen = stats.spotted === 0 && stats.bodiesFound === 0 && stats.alarms === 0;
  const rank: MissionRank = unseen && extraLethal === 0 ? 'ghost' : unseen ? 'shadow' : 'professional';
  const timeBonus = Math.max(0, 600 - Math.round(stats.time)) * 2;
  const score = Math.max(0, 2000 + timeBonus - stats.spotted * 250 - stats.bodiesFound * 300 - extraLethal * 150 - stats.heard * 25 - stats.alarms * 500 - stats.radioMissed * 100 + stats.intel * 150);
  return { rank, score, notes };
}

export function formatMissionTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
