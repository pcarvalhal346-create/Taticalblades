import type { KnifeDefinition } from '../game/mission/knives';

/**
 * Mission knives (Phase M2). Knife *types* are real categories; every shape
 * here is a generic placeholder silhouette (no brand, no specific product).
 * Tempo, reach and noise are game balance, and the moves are stylised game
 * choreography — not technique.
 */
export const KNIVES: readonly KnifeDefinition[] = [
  {
    id: 'karambit',
    name: 'Karambit',
    type: 'Curved blade · reverse grip',
    summary: 'Fastest sequences and the quietest moves. Short reach. Can take a guard’s weapon from the front.',
    price: 0,
    workshopCategories: ['karambit'],
    tempo: 0.8,
    reach: 1.6,
    shape: {
      grip: 'reverse',
      profile: [
        [0, 0.012],
        [0.03, 0.014],
        [0.055, 0.006],
        [0.072, -0.012],
        [0.078, -0.032],
        [0.062, -0.019],
        [0.042, -0.008],
        [0.02, -0.009],
        [0, -0.011],
      ],
      handleLength: 0.1,
      handleRadius: 0.014,
      ring: true,
      knuckleGuard: false,
      handleColor: '#2b2d2a',
      accentColor: '#d4983c',
      bladeColor: '#8e9396',
    },
    moves: [
      { id: 'reverse-arc', name: 'Reverse arc', zone: 'high', outcome: 'eliminate', context: 'rear', motion: 'arc', reaction: 'collapse', noise: 1 },
      { id: 'hook-sweep', name: 'Hook sweep', zone: 'low', outcome: 'neutralize', context: 'rear', motion: 'hook', reaction: 'sweep', noise: 1.5 },
      { id: 'ring-disarm', name: 'Ring disarm', zone: 'weapon', outcome: 'disarm', context: 'front', motion: 'trap', reaction: 'stagger', noise: 1 },
    ],
  },
  {
    id: 'tanto',
    name: 'Tanto',
    type: 'Angular point · forward grip',
    summary: 'Direct and reliable from behind, with average reach. No disarm: avoid being seen from the front.',
    price: 250,
    workshopCategories: ['tactical-fixed-blade', 'modern-tactical'],
    tempo: 1,
    reach: 1.8,
    shape: {
      grip: 'forward',
      profile: [
        [0, 0.014],
        [0.14, 0.014],
        [0.156, 0.008],
        [0.126, -0.013],
        [0, -0.014],
      ],
      handleLength: 0.12,
      handleRadius: 0.016,
      ring: false,
      knuckleGuard: false,
      thumb: 'spine',
      handleColor: '#1c1d1e',
      accentColor: '#a7a29a',
      bladeColor: '#5d6266',
    },
    moves: [
      { id: 'straight-thrust', name: 'Straight thrust', zone: 'high', outcome: 'eliminate', context: 'rear', motion: 'thrust', reaction: 'collapse', noise: 1 },
      { id: 'pommel-strike', name: 'Pommel strike', zone: 'high', outcome: 'neutralize', context: 'rear', motion: 'pommel', reaction: 'slump', noise: 1.5 },
    ],
  },
  {
    id: 'tracker',
    name: 'Tracker',
    type: 'Heavy utility blade · forward grip',
    summary: 'Longest reach, but slow and loud: impacts can be heard by nearby guards.',
    price: 350,
    workshopCategories: ['tracker', 'survival'],
    tempo: 1.15,
    reach: 2,
    shape: {
      grip: 'forward',
      profile: [
        [0, 0.018],
        [0.06, 0.02],
        [0.075, 0.012],
        [0.12, 0.014],
        [0.165, 0.004],
        [0.135, -0.016],
        [0.06, -0.02],
        [0.045, -0.015],
        [0.03, -0.02],
        [0, -0.018],
      ],
      handleLength: 0.12,
      handleRadius: 0.018,
      ring: false,
      knuckleGuard: false,
      handleColor: '#3a3226',
      accentColor: '#6e6a5e',
      bladeColor: '#7c8184',
    },
    moves: [
      { id: 'heavy-chop', name: 'Heavy chop', zone: 'high', outcome: 'eliminate', context: 'rear', motion: 'chop', reaction: 'collapse', noise: 4 },
      { id: 'flat-strike', name: 'Flat-side strike', zone: 'high', outcome: 'neutralize', context: 'rear', motion: 'pommel', reaction: 'slump', noise: 3.5 },
      { id: 'blade-bind', name: 'Blade bind', zone: 'weapon', outcome: 'disarm', context: 'front', motion: 'trap', reaction: 'stagger', noise: 3 },
    ],
  },
  {
    id: 'trench',
    name: 'Trench knife',
    type: 'Knuckle-guard dagger · forward grip',
    summary: 'The most options: two non-lethal moves, a disarm and an elimination.',
    price: 450,
    workshopCategories: ['military-historical'],
    tempo: 0.95,
    reach: 1.7,
    shape: {
      grip: 'forward',
      profile: [
        [0, 0.012],
        [0.1, 0.008],
        [0.15, 0],
        [0.1, -0.008],
        [0, -0.012],
      ],
      handleLength: 0.11,
      handleRadius: 0.015,
      ring: false,
      knuckleGuard: true,
      handleColor: '#4a4036',
      accentColor: '#8a7a5c',
      bladeColor: '#6f7477',
    },
    moves: [
      { id: 'guard-strike', name: 'Guard strike', zone: 'high', outcome: 'neutralize', context: 'rear', motion: 'pommel', reaction: 'slump', noise: 1 },
      { id: 'low-sweep', name: 'Low sweep', zone: 'low', outcome: 'neutralize', context: 'rear', motion: 'hook', reaction: 'sweep', noise: 1.5 },
      { id: 'guard-trap', name: 'Guard trap', zone: 'weapon', outcome: 'disarm', context: 'front', motion: 'trap', reaction: 'stagger', noise: 1.5 },
      { id: 'dagger-thrust', name: 'Thrust', zone: 'high', outcome: 'eliminate', context: 'rear', motion: 'thrust', reaction: 'collapse', noise: 1.5 },
    ],
  },
];

export const DEFAULT_KNIFE_ID = 'karambit';

/** The knife with this id, or the default knife. */
export function knifeById(id: string | null | undefined): KnifeDefinition {
  return KNIVES.find((k) => k.id === id) ?? KNIVES.find((k) => k.id === DEFAULT_KNIFE_ID)!;
}
