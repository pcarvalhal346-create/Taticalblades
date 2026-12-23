import { TUNING } from '../config/tuning';

export type UpgradeId = 'engine' | 'accel' | 'vmax' | 'brakes' | 'grip' | 'nitro' | 'armor' | 'combat';
export type UpgradeLevels = Record<UpgradeId, number>;

export interface BikeStats {
  vmax: number; accel: number; brake: number; grip: number;
  nitroGain: number; nitroDrain: number; health: number; damage: number;
}

export const NO_UPGRADES: UpgradeLevels = { engine: 0, accel: 0, vmax: 0, brakes: 0, grip: 0, nitro: 0, armor: 0, combat: 0 };

export function statsFromUpgrades(u: UpgradeLevels): BikeStats {
  const p = TUNING.physics;
  return {
    vmax: p.vmax * (0.94 + u.vmax * 0.012 + u.engine * 0.006),
    accel: p.accel * (0.88 + u.accel * 0.05 + u.engine * 0.035),
    brake: p.brakeDecel * (0.9 + u.brakes * 0.07),
    grip: 0.95 + u.grip * 0.024,
    nitroGain: 0.9 + u.nitro * 0.08,
    nitroDrain: 1.05 - u.nitro * 0.05,
    health: TUNING.combat.health * (1 + u.armor * 0.12),
    damage: 1 + u.combat * 0.12,
  };
}
