import type { PickupDef, PickupKind, TrackDefinition } from './types';

const row = (path: number, s: number, lanes: number[], kind: PickupKind): PickupDef[] =>
  lanes.map((d) => ({ path, s, d, kind }));

/**
 * ATLANTIC HIGHWAY — circuito costeiro fechado (~3,3 km).
 * Dados puros: norte = -z, oceano a oeste (-x) e na baía a sul.
 * As distâncias `s` são metros de arco a partir da meta.
 */
export const ATLANTIC_HIGHWAY: TrackDefinition = {
  id: 'atlantic-highway',
  name: 'Atlantic Highway',
  points: [
    [0, 13, 430],
    [-4, 13, 300],
    [-12, 14, 150],
    [-22, 17, 0],
    [-14, 21, -150],
    [20, 25, -285],
    [24, 29, -400],
    [-6, 33, -510],
    [20, 37, -640],
    [125, 40, -712],
    [235, 39, -672],
    [292, 36, -560],
    [300, 32, -430],
    [312, 28, -300],
    [352, 24, -190],
    [440, 21, -120],
    [492, 19, -20],
    [448, 18, 70],
    [385, 17, 135],
    [398, 16, 235],
    [462, 15, 330],
    [474, 15, 445],
    [420, 15, 560],
    [300, 15, 628],
    [160, 14, 634],
    [50, 13, 560],
  ],
  halfWidth: 8.6,
  shoulder: 1.6,
  sections: [
    { kind: 'gallery', from: 1000, to: 1052 },
    { kind: 'tunnel', from: 1520, to: 1760 },
    { kind: 'bridge', from: 2690, to: 3090 },
  ],
  runoffs: [
    { from: 1370, to: 1480, side: -1, width: 9 },
    { from: 2000, to: 2140, side: -1, width: 12 },
    { from: 2310, to: 2400, side: 1, width: 8 },
  ],
  // As rampas ficam na "faixa livre" (d = -2,1), onde nunca circula trânsito.
  ramps: [
    { path: 0, s: 205, d: -2.1, width: 4.6, length: 15, height: 2.1, special: false },
    { path: 0, s: 470, d: -2.1, width: 4.6, length: 17, height: 2.9, special: true },
    { path: 0, s: 2480, d: -2.1, width: 4.6, length: 15, height: 2.1, special: false },
    { path: 0, s: 2800, d: -2.1, width: 4.6, length: 17, height: 2.9, special: true },
    { path: 2, s: 118, d: 0, width: 6, length: 13, height: 2.2, special: true },
  ],
  shortcuts: [
    {
      name: 'Rua da Calçada',
      from: 1062,
      to: 1395,
      side: 1,
      halfWidth: 4.2,
      surface: 'cobble',
      points: [
        [66, 38, -658],
        [138, 38.6, -664],
        [205, 38.6, -652],
      ],
    },
    {
      name: 'Pedreira Velha',
      from: 1858,
      to: 2290,
      side: 1,
      halfWidth: 4.4,
      surface: 'dirt',
      points: [
        [374, 23, -100],
        [381, 21, -15],
        [374, 18.6, 65],
      ],
    },
  ],
  pickups: [
    ...row(0, 120, [-2.1, 2.1], 'nitro'),
    ...row(0, 340, [-2.1], 'nitro'),
    ...row(0, 700, [-6.2, 0, 6.2], 'nitro'),
    ...row(0, 940, [6.4], 'shield'),
    ...row(0, 1290, [-5, 3], 'nitro'),
    ...row(0, 1640, [-2.1, 2.1], 'nitro'),
    ...row(0, 1960, [5.5], 'nitro'),
    ...row(0, 2180, [-5.5], 'shield'),
    ...row(0, 2420, [0, 5.5], 'nitro'),
    ...row(0, 2720, [-2.1], 'nitro'),
    ...row(0, 3130, [-4, 0, 4], 'nitro'),
    ...row(1, 150, [-1.5, 1.5], 'nitro'),
    ...row(2, 60, [0], 'shield'),
    ...row(2, 185, [0], 'nitro'),
  ],
};
