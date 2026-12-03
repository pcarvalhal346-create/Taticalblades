// Character/kart attributes (1..10) and their mapping to physical tuning.
// Every roster entry spends the same 30-point budget across the five core stats,
// so no character is strictly better — they trade top speed, launch, handling,
// weight and boost efficiency. `drift` is a specialty modifier (1..10) that
// slightly changes drift charge speed and is balanced by the core stats.

export interface KartStats {
  speed: number;
  accel: number;
  handling: number;
  weight: number;
  turbo: number;
  drift: number;
}

export const STAT_BUDGET = 30;

export interface DerivedStats {
  /** m/s */
  topSpeed: number;
  /** m/s² at standstill */
  accel: number;
  /** rad/s */
  turnRate: number;
  /** relative collision mass */
  mass: number;
  /** multiplier on every boost's extra speed */
  boostMul: number;
  /** drift charge rate multiplier */
  driftRate: number;
  /** spin-out duration multiplier (lower = faster recovery) */
  recovery: number;
}

export function deriveStats(s: KartStats): DerivedStats {
  return {
    topSpeed: 27.5 + s.speed * 0.85,
    accel: 11 + s.accel * 1.5,
    turnRate: 1.55 + s.handling * 0.11,
    mass: 0.75 + s.weight * 0.09,
    boostMul: 0.85 + s.turbo * 0.04,
    driftRate: 0.85 + s.drift * 0.035,
    recovery: 1.08 - s.accel * 0.02 - (s.weight - 5) * 0.01,
  };
}

export function statTotal(s: KartStats): number {
  return s.speed + s.accel + s.handling + s.weight + s.turbo;
}
