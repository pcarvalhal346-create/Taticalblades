import { angleDiff, hasLineOfSight, yawTowards, type Solid } from './geometry';
import type { LampPost } from './level';

/**
 * How NPCs see. All values are game-balance numbers, tuned for play, not
 * models of real human vision.
 */
export interface PerceptionConfig {
  /** Main cone half-angle (rad) and range (m). */
  fovHalf: number;
  viewDistance: number;
  /** Wider, short-range peripheral vision. */
  peripheralHalf: number;
  peripheralDistance: number;
  eyeHeight: number;
}

export const GUARD_PERCEPTION: PerceptionConfig = {
  fovHalf: (45 * Math.PI) / 180,
  viewDistance: 15,
  peripheralHalf: (80 * Math.PI) / 180,
  peripheralDistance: 4.5,
  eyeHeight: 1.6,
};

export const TARGET_PERCEPTION: PerceptionConfig = {
  ...GUARD_PERCEPTION,
  viewDistance: 12,
  peripheralDistance: 3.5,
};

export interface Observer {
  x: number;
  z: number;
  yaw: number;
}

export type Stance = 'stand' | 'crouch';
export type Gait = 'idle' | 'walk' | 'run';

export interface Subject {
  x: number;
  z: number;
  stance: Stance;
  gait: Gait;
  /** Light level at the subject, 0 (dark) … 1 (lit). Defaults to 1. */
  light?: number;
}

/** Game-balance lighting values (match the lamp light pools drawn by the scene). */
export const LIGHT_TUNING = {
  /** Moonlight everywhere. */
  ambient: 0.25,
  /** Radius (m) of a lamp's pool of light. */
  lampRadius: 5.5,
  /** The lamp head hangs this far from the post (+Z). */
  lampOffsetZ: 0.85,
  /** Visibility multiplier in full darkness (beyond close range). */
  darkFactor: 0.45,
  /** Within this distance light makes no difference. */
  closeRange: 2.5,
} as const;

/** Light level at a ground point: moonlight plus lamp pools, 0…1. */
export function lightAt(x: number, z: number, lamps: readonly LampPost[]): number {
  const t = LIGHT_TUNING;
  let light = t.ambient;
  for (const l of lamps) {
    const d = Math.hypot(x - l.x, z - (l.z + t.lampOffsetZ));
    if (d >= t.lampRadius) continue;
    const k = 1 - d / t.lampRadius;
    light += (1 - t.ambient) * k * k * 1.6;
  }
  return Math.min(1, light);
}

/** Height of the point NPCs must see to notice the player. */
export function subjectHeight(stance: Stance): number {
  return stance === 'crouch' ? 0.75 : 1.3;
}

/**
 * Visibility of the subject to the observer, 0 (unseen) … 1 (plainly seen).
 * `rangeScale` widens perception for alarmed NPCs.
 */
export function visibility(o: Observer, s: Subject, solids: readonly Solid[], cfg: PerceptionConfig, rangeScale = 1): number {
  const dx = s.x - o.x;
  const dz = s.z - o.z;
  const d = Math.hypot(dx, dz);
  const range = cfg.viewDistance * rangeScale;
  if (d > range) return 0;
  const off = Math.abs(angleDiff(o.yaw, yawTowards(dx, dz)));
  let factor: number;
  if (off <= cfg.fovHalf) factor = 1;
  else if (off <= cfg.peripheralHalf && d <= cfg.peripheralDistance * rangeScale) factor = 0.6;
  else return 0;
  if (!hasLineOfSight(o.x, o.z, cfg.eyeHeight, s.x, s.z, subjectHeight(s.stance), solids)) return 0;
  const proximity = 1 - d / range;
  let v = (0.3 + 0.7 * proximity * proximity) * factor;
  // Crouching matters at range; up close a crouched figure is still obvious.
  if (s.stance === 'crouch' && d > 3) v *= 0.5;
  if (s.gait === 'run') v *= 1.35;
  else if (s.gait === 'idle') v *= 0.85;
  // Shadows hide at range; up close light makes no difference.
  if (d > LIGHT_TUNING.closeRange) v *= LIGHT_TUNING.darkFactor + (1 - LIGHT_TUNING.darkFactor) * (s.light ?? 1);
  return Math.min(1, v);
}

/** Whether a point on the ground (e.g. a body) is in the observer's main cone and in sight. */
export function seesPoint(o: Observer, x: number, z: number, h: number, solids: readonly Solid[], cfg: PerceptionConfig, maxDistance: number): boolean {
  const dx = x - o.x;
  const dz = z - o.z;
  const d = Math.hypot(dx, dz);
  if (d > maxDistance) return false;
  if (d > 1 && Math.abs(angleDiff(o.yaw, yawTowards(dx, dz))) > cfg.fovHalf) return false;
  return hasLineOfSight(o.x, o.z, cfg.eyeHeight, x, z, h, solids);
}

/** Radius (m) within which movement noise can be heard. Crouched movement is silent. */
export function noiseRadius(stance: Stance, gait: Gait): number {
  if (gait === 'idle' || stance === 'crouch') return 0;
  return gait === 'run' ? 7 : 2.2;
}
