import type { AIDriver } from '../ai/AIDriver';
import type { CharacterDef } from '../characters/roster';
import type { LapTracker } from '../tracks/LapTracker';
import type { KartInput, KartPhysics } from '../vehicles/KartPhysics';
import type { KartVisual } from '../vehicles/KartVisual';
import type { ItemId } from '../weapons/itemTable';

/** Everything the race tracks about one competitor. Owned by RaceSession. */
export interface Racer {
  id: number;
  character: CharacterDef;
  kart: KartPhysics;
  visual: KartVisual | null;
  tracker: LapTracker;
  input: KartInput;
  /** Human player index (0/1) or -1 for AI. */
  human: number;
  ai: AIDriver | null;
  item: ItemId | null;
  /** Seconds left on the item roulette (item is granted when it reaches 0). */
  rolling: number;
  rollResult: ItemId | null;
  /** 1-based race position. */
  position: number;
  /** Arc length on the main path (projection). */
  s: number;
  lateral: number;
  projHint: number;
  /** Continuous ranking score. */
  score: number;
  finished: boolean;
  finishTime: number;
  bestLap: number;
  magnetTime: number;
  oilTime: number;
  wrongWay: number;
  /** >0 while the kart is being lifted back to the track. */
  respawn: number;
  safe: { x: number; y: number; z: number; heading: number; s: number };
  /** Previous fixed-step position (for checkpoint crossing). */
  px: number;
  py: number;
  pz: number;
  /** Item-use button edge detection. */
  itemHeld: boolean;
  hitsTaken: number;
  itemsUsed: number;
}
