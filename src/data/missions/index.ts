import type { LevelDefinition } from '../../game/mission/level';
import { LOW_TIDE } from './lowTide';
import { TEST_COMPOUND } from './testCompound';

/** Playable missions, in the order shown on the Operations screen. */
export const MISSIONS: readonly LevelDefinition[] = [LOW_TIDE, TEST_COMPOUND];

export function missionById(id: string): LevelDefinition | undefined {
  return MISSIONS.find((m) => m.id === id);
}
