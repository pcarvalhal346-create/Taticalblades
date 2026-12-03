import { box, type LevelDefinition, type Obstacle } from '../../game/mission/level';

/** Facing helpers (yaw): north = −Z. */
const N = 0;
const E = -Math.PI / 2;
const S = Math.PI;
const W = Math.PI / 2;

const LAMPS = [
  { x: -6.5, z: -3 },
  { x: 9.5, z: -1 },
  { x: -17, z: 17 },
  { x: 4, z: 21 },
  { x: -26, z: -21 },
  { x: 25, z: 15 },
];

const obstacles: Obstacle[] = [
  // Perimeter
  box('wall', 0, -30.5, 62, 1, 3.5),
  box('wall', 0, 30.5, 62, 1, 3.5),
  box('wall', -30.5, 0, 1, 60, 3.5),
  box('wall', 30.5, 0, 1, 60, 3.5),
  // Buildings
  box('building', -14, -6, 12, 14, 6),
  box('building', 14, -20, 16, 8, 6),
  box('building', 17, 15, 12, 8, 4),
  box('booth', -20, 14, 3, 3, 2.8),
  // Containers (2.6 m high, one double stack)
  box('container', 0, 10, 6.1, 2.5, 2.6, 0),
  box('container', -2, -18, 2.5, 6.1, 2.6, 1),
  box('container', 2, -4, 2.5, 6.1, 2.6, 2),
  box('container', 24, 4, 2.5, 6.1, 5.2, 1),
  box('vehicle', 22, -6, 2.5, 6, 2.8),
  // Low cover (hides a crouching player)
  box('crate', -24, 6, 1.6, 1.6, 1),
  box('crate', -6, 17.6, 2.4, 1.2, 1),
  box('crate', 6, 2, 1.4, 1.4, 1.1),
  box('crate', 8, -10, 2.6, 1.2, 1),
  box('crate', -3, 6, 1.2, 1.2, 0.9),
  box('crate', 12, 5, 1.4, 2.4, 1),
  box('crate', -24, -16, 1.6, 1.6, 1),
  box('crate', 20, 24, 2, 1.2, 1),
  box('crate', -12, 24, 1.4, 1.4, 1),
  box('crate', -2, 24, 6, 0.8, 1),
  // Bins next to the body hiding spots (dark corners, away from the lamps)
  box('bin', -28.9, 0, 1, 2, 1.2),
  box('bin', 28.9, -25, 1, 2, 1.2),
  box('bin', 28.9, 27, 1, 2, 1.2),
  // Lamp posts
  ...LAMPS.map((l) => box('pole', l.x, l.z, 0.3, 0.3, 4.4)),
];

/**
 * Grey-box test level (Phases M1–M3). Everything here is placeholder geometry for
 * testing movement, perception and takedowns; names are fictional code names.
 */
export const TEST_COMPOUND: LevelDefinition = {
  id: 'test-compound',
  name: 'Test Compound',
  briefing:
    'Grey-box training compound. Reach the target, code name ORCA, without raising the alarm, then exfiltrate at the north-west corner. Guards can be eliminated or neutralised; the target must be eliminated. Stay in the shadows, use bolts to draw guards away, and hide bodies in the bins — but downed guards still miss their radio check-ins.',
  bounds: { minX: -30, minZ: -30, maxX: 30, maxZ: 30 },
  playerSpawn: { x: -25, z: 26, yaw: N },
  obstacles,
  npcs: [
    {
      id: 'orca',
      role: 'target',
      name: 'ORCA',
      patrol: [
        { x: 13, z: -8, wait: 6, look: E },
        { x: 17, z: -11.5, wait: 4, look: S },
        { x: 15, z: -13, wait: 5, look: N },
      ],
    },
    {
      id: 'guard-west',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -5, z: 3, wait: 2, look: S },
        { x: -5, z: -15, wait: 3, look: W },
        { x: -22, z: -15, wait: 2, look: S },
        { x: -22, z: 3, wait: 3, look: E },
      ],
    },
    {
      id: 'guard-east',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: 6, z: -12.5, wait: 2, look: E },
        { x: 6, z: 7.5, wait: 3, look: S },
        { x: 20, z: 8, wait: 3, look: N },
      ],
    },
    {
      id: 'guard-sentry',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -10, z: 20.5, wait: 5, look: W },
        { x: -6, z: 20.5, wait: 5, look: E },
      ],
    },
    {
      id: 'guard-north',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -10, z: -22, wait: 3, look: N },
        { x: 3, z: -27, wait: 2, look: E },
      ],
    },
  ],
  extraction: { minX: -29.5, minZ: -29.5, maxX: -24.5, maxZ: -24.5 },
  lamps: LAMPS,
  hideSpots: [
    { x: -27.5, z: 0, radius: 1.4 },
    { x: 27.5, z: -25, radius: 1.4 },
    { x: 27.5, z: 27, radius: 1.4 },
  ],
  throwables: 3,
};

export const MISSIONS: readonly LevelDefinition[] = [TEST_COMPOUND];

export function missionById(id: string): LevelDefinition | undefined {
  return MISSIONS.find((m) => m.id === id);
}
