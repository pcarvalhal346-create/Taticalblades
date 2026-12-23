import type { AttackKind, Racer, TrickId } from '../vehicle/Racer';
import type { PickupDef } from '../track/types';

export type CrashCause = 'barrier' | 'traffic' | 'takedown';
export interface SimEvents {
  attack: { racer: Racer; kind: AttackKind; side: -1 | 1 };
  hit: { attacker: Racer; target: Racer; kind: AttackKind | 'ram'; blocked: boolean; counter: boolean };
  takedown: { attacker: Racer; target: Racer };
  crash: { racer: Racer; cause: CrashCause };
  respawn: { racer: Racer };
  barrier: { racer: Racer; impact: number; side: -1 | 1 };
  bump: { racer: Racer; other: Racer | null; impact: number };
  jump: { racer: Racer; special: boolean };
  land: { racer: Racer; airTime: number; impact: number; trick: TrickId | null; failed: boolean };
  trick: { racer: Racer; trick: TrickId };
  nitro: { racer: Racer; level: number };
  nitroEnd: { racer: Racer };
  drift: { racer: Racer; seconds: number };
  pickup: { racer: Racer; def: PickupDef; index: number };
  overtake: { racer: Racer; other: Racer };
  nearMiss: { racer: Racer };
  gear: { racer: Racer; up: boolean };
  lap: { racer: Racer; time: number; best: boolean };
  finish: { racer: Racer };
  countdown: { value: number };
  shortcut: { racer: Racer; name: string };
}
