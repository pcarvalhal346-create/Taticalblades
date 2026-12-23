import { TUNING } from '../config/tuning';
import type { TrackLocation } from '../track/TrackGenerator';
import type { BikeStats } from './stats';

export interface Controls {
  throttle: number; brake: number;
  /** -1 = esquerda, +1 = direita. */
  steer: number;
  drift: boolean; nitro: boolean; block: boolean;
  /** Pedidos de um só passo, consumidos pela simulação. */
  attackLeft: boolean; attackRight: boolean; reset: boolean;
}
export const makeControls = (): Controls => ({
  throttle: 0, brake: 0, steer: 0, drift: false, nitro: false, block: false,
  attackLeft: false, attackRight: false, reset: false,
});

export type AttackKind = 'punch' | 'kick';
export type CombatPhase = 'idle' | 'windup' | 'active' | 'recover' | 'block' | 'stagger';
export type TrickId = keyof typeof TUNING.trick.list;

/** Estado completo de um piloto na simulação. Só dados: os sistemas é que o alteram. */
export class Racer {
  readonly controls = makeControls();
  x = 0; y = 0; z = 0;
  yaw = 0; yawRate = 0;
  vx = 0; vy = 0; vz = 0;
  /** Velocidade longitudinal e lateral no referencial da mota. */
  speed = 0; slip = 0;
  climb = 0;
  readonly loc: TrackLocation = { path: 0, index: -1, s: 0, d: 0 };
  steer = 0; lean = 0; pitch = 0;
  /** Compressão da suspensão (0 = repouso). */
  susp = 0; suspVel = 0;
  wobble = 0;
  accelG = 0;
  gear = 1; rpm = 0.2; load = 0;

  drifting = false; driftTime = 0;
  airborne = false; airTime = 0; airSpecial = false; launchY = 0;
  trick: TrickId | null = null; trickT = 0; tricksLanded = 0;

  energy = 0; nitroLevel = -1; nitroTime = 0;

  health: number;
  sinceHit = 99;
  phase: CombatPhase = 'idle';
  phaseT = 0;
  attack: AttackKind = 'punch';
  attackSide: -1 | 1 = 1;
  attackHit = false;
  cooldown = 0; blockT = 0; blockCooldown = 0;
  chain = 0; chainT = 0;
  staggerSide: -1 | 1 = 1;
  lastAttacker: Racer | null = null;
  lastAttackAge = 99;

  crashT = 0; crashSpin = 1;
  invulnerable = 0;
  shield = 0;

  /** Distância total percorrida em metros de volta (fonte da classificação). */
  progress = 0;
  lap = 0; lapStart = 0; lastLap = 0; bestLap = Infinity;
  finished = false; finishTime = 0; position = 1;
  takedowns = 0; crashes = 0; topSpeed = 0;

  constructor(readonly id: number, readonly name: string, readonly isPlayer: boolean, public stats: BikeStats, public damageScale = 1) {
    this.health = stats.health;
  }

  get crashed(): boolean { return this.crashT > 0; }
  get nitroOn(): boolean { return this.nitroLevel >= 0; }
}
