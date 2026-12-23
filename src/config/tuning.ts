import { ms } from '../core/math';

/**
 * Todos os parâmetros de afinação do jogo. Unidades SI (metros, segundos, m/s) salvo indicação.
 * Mudar a sensação do jogo deve passar por aqui e não pelos sistemas.
 */
export const TUNING = {
  sim: { dt: 1 / 120, maxSteps: 12 },

  physics: {
    gravity: 24,
    vmax: ms(280),
    accel: 23,
    /** Arranque progressivo: fração da aceleração disponível parado, completa a partir de `full` m/s. */
    launch: { from: 0.52, full: 27, nitroFull: 42 },
    coastDecel: 3,
    brakeDecel: 34,
    lateralAccel: 36,
    maxYawRate: 1.75,
    yawResponse: 10,
    steerRate: 6.5,
    /** Resposta da direção a 280 km/h: toques curtos passam a ser correções finas. */
    steerRateFast: 4.6,
    steerReturnRate: 9,
    gripRate: 8.5,
    speedKeep: 0.88,
    slopeFactor: 0.35,
    brakeTurnBonus: 1.1,
    drift: { minSpeed: 16, yawBonus: 1.42, gripRate: 3.1, speedKeep: 0.8, maxSlip: 0.62, recover: 3.5, decel: 2.2 },
    air: { yawControl: 0.45, curveAssist: 0.9, launchGap: 0.35, maxLaunch: 16 },
    surface: {
      asphalt: { grip: 1, vmax: 1 },
      cobble: { grip: 0.94, vmax: 0.93 },
      dirt: { grip: 0.8, vmax: 0.8 },
      runoff: { grip: 0.72, vmax: 0.5 },
    },
    barrier: { margin: 0.75, bounce: 0.22, speedLoss: 0.014, crashNormal: 34, align: 0.3 },
    bike: { halfLength: 1.05, halfWidth: 0.42, ramSpeed: 3.2 },
    trafficCrashSpeed: 13,
    crash: { duration: 1.9, slideDecel: 17, respawnSpeed: 24, invulnerable: 2.2 },
    /** Ajuda ao jogador: `drift` lateral máximo (m/s) antes de a direção perder autoridade. */
    assist: { align: 2.6, curveFollow: 0.95, lateral: 13, maxAngle: 0.75 },
    lean: { max: 0.98, response: 8 },
    gears: [0, 19, 34, 49, 63, 79, 200],
  },

  nitro: {
    max: 100,
    /** Os três estados: o nível é fixado pela energia no momento da ativação. */
    levels: [
      { name: 'BOOST', minEnergy: 8, vmax: ms(305), accel: 1.45, drain: 24, fov: 7 },
      { name: 'SURGE', minEnergy: 50, vmax: ms(322), accel: 1.75, drain: 25, fov: 12 },
      { name: 'FURY', minEnergy: 99.5, vmax: ms(340), accel: 2.25, drain: 23, fov: 18 },
    ],
    gain: {
      driftPerSecond: 17, overtake: 9, nearMiss: 6, airPerSecond: 13, trick: 20,
      hit: 6, comboStep: 2, takedown: 38, pickup: 24, passive: 0.8,
    },
  },

  combat: {
    health: 100,
    regenDelay: 5,
    regenRate: 5,
    reachLong: 2.5,
    punch: { min: 0.4, max: 1.85, damage: 18, push: 4.2, windup: 0.15, active: 0.13, recover: 0.2 },
    kick: { min: 0.4, max: 2.8, damage: 26, push: 7.5, windup: 0.22, active: 0.15, recover: 0.28 },
    cooldown: 0.12,
    /** Resistência dos rivais em Road Rage: mais takedowns, menos luta de desgaste. */
    rageHealth: 0.7,
    /** O terceiro golpe seguido é sempre um pontapé finalizador. */
    chainWindow: 1.3,
    block: { reduction: 0.82, perfectWindow: 0.24, maxHold: 1.3, cooldown: 0.5 },
    stagger: 0.42,
    magnet: 9,
    magnetRange: 4.2,
    ramDamage: 2.4,
    creditWindow: 2.5,
  },

  trick: {
    minAir: 0.75,
    list: {
      flip: { name: 'Mortal Atlântico', time: 0.86, score: 900 },
      superman: { name: 'Gaivota', time: 0.72, score: 600 },
      whip: { name: 'Leme Total', time: 0.62, score: 500 },
      spin: { name: 'Rosa dos Ventos', time: 0.9, score: 1000 },
    },
    failSpeed: 0.62,
    landBonusSpeed: 3,
  },

  combo: { window: 5, maxMultiplier: 8, stepsPerMultiplier: 2 },
  score: { takedown: 1500, hit: 120, counter: 300, nearMiss: 150, overtake: 200, driftPerSecond: 130, airPerSecond: 250, pickup: 40 },

  traffic: { count: 17, clearStart: 260, sameSpeedInner: 25, sameSpeedOuter: 21, oncomingSpeed: 19, lanes: { free: -2.1, inner: 2.15, outer: 6.3, oncoming: -6.3 } },
  pickups: { radius: 1.9, respawn: 9 },

  race: { laps: 3, countdown: 3.6, gridSpacing: 6.5, rageTime: 100, rageTakedownBonus: 7, rageMaxTime: 150, rageWaves: [40, 70, 420, 460, 1000, 1040, 1700], opponents: 7 },

  camera: {
    near: { back: 5, up: 2.4, look: 1.2 },
    far: { back: 7.6, up: 3.1, look: 1.3 },
    fov: 64, speedFov: 16, follow: 11, yawFollow: 6.5, lookAhead: 0.32, roll: 0.17,
  },

  economy: {
    race: [2600, 1900, 1400, 1000, 750, 600, 450, 350],
    timeAttack: 500, timeAttackRecord: 900, ragePerPoint: 0.02,
    upgradeBase: 600, upgradeGrowth: 1.62, maxLevel: 5,
  },
} as const;

export type Difficulty = 'facil' | 'normal' | 'dificil';
/** A dificuldade altera capacidades constantes dos rivais. Não existe rubber-banding. */
export const DIFFICULTY: Record<Difficulty, { label: string; skill: number; vmax: number; aggression: number; damage: number }> = {
  facil: { label: 'Fácil', skill: 0.66, vmax: 0.83, aggression: 0.55, damage: 0.6 },
  normal: { label: 'Normal', skill: 0.94, vmax: 0.985, aggression: 1, damage: 0.85 },
  dificil: { label: 'Difícil', skill: 1, vmax: 1.03, aggression: 1.4, damage: 1.1 },
};
