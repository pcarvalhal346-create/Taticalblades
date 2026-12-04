import { box, pipeRack, span, type LevelDefinition, type Obstacle, type PropPlacement } from '../../game/mission/level';

/** Facing helpers (yaw): north = −Z. */
const N = 0;
const E = -Math.PI / 2;
const S = Math.PI;
const W = Math.PI / 2;

const LAMPS = [
  { x: -26, z: -24.5 }, // gate booth
  { x: 11.5, z: -19.6 }, // site office
  { x: -3, z: -4.5 }, // warehouse loading door
  { x: 22, z: -15 }, // container yard
  { x: 0, z: 15 }, // quay
  { x: 14.6, z: 16.2 }, // pier head
];

/** Harbour water surface height (MissionWorld's water plane). */
const WATER = -0.35;

/** Licensed set dressing (Poly Haven, CC0): fenders, buoys, wall lamps, clutter on crates. */
const PROPS: PropPlacement[] = [
  // Tyre fenders hung on the quay face between the bollards, and along the pier.
  ...[-29, -19, -9, 1, 11, 30].map((x): PropPlacement => ({ model: 'old-tyre', x, z: 18.1, y: -0.38, mount: 'water' })),
  { model: 'old-tyre', x: 15.9, z: 23, y: -0.38, yaw: W, mount: 'water' },
  { model: 'old-tyre', x: 15.9, z: 28, y: -0.38, yaw: W, mount: 'water' },
  { model: 'old-tyre', x: 20.1, z: 24, y: -0.38, yaw: E, mount: 'water' },
  // Channel buoys, riding low in the water.
  { model: 'ocean-buoy', x: -20, z: 26.5, y: WATER - 0.6, yaw: 0.4, mount: 'water' },
  { model: 'ocean-buoy', x: 32, z: 28.5, y: WATER - 0.6, yaw: -0.9, mount: 'water' },
  // Life rings on the quay lamp posts, facing the water.
  { model: 'lifebuoy', x: 0, z: 15.24, y: 1.0, mount: 'wall' },
  { model: 'lifebuoy', x: 14.6, z: 16.44, y: 1.0, mount: 'wall' },
  // Caged lamps over the warehouse openings and on the site office (glow only; lighting stays the lamp posts').
  { model: 'industrial-wall-lamp', x: -18.75, z: -14.29, y: 2.6, yaw: S, mount: 'wall' },
  { model: 'industrial-wall-lamp', x: -12.6, z: 4.29, y: 2.6, mount: 'wall' },
  { model: 'industrial-wall-lamp', x: -5.71, z: -6.6, y: 2.6, yaw: W, mount: 'wall' },
  { model: 'industrial-wall-lamp', x: 9, z: -20.91, y: 3.0, mount: 'wall' },
  { model: 'industrial-wall-lamp', x: 19, z: -20.91, y: 3.0, mount: 'wall' },
  // Clutter left on the crates.
  { model: 'metal-jerrycan-green', x: -3.25, z: 11.85, y: 1, yaw: 0.3, mount: 'top' },
  { model: 'plastic-crate-02', x: 7.4, z: 10.4, y: 1, yaw: 0.1, mount: 'top' },
  { model: 'propane-tank', x: 8.6, z: 10.6, y: 1, mount: 'top' },
  { model: 'metal-jerrycan-green', x: -21.6, z: 11.4, y: 1, yaw: -0.2, mount: 'top' },
  { model: 'metal-jerrycan-green', x: -21.15, z: 11.6, y: 1, yaw: 0.15, mount: 'top' },
  { model: 'propane-tank', x: 4.3, z: -15.6, y: 1.1, mount: 'top' },
  { model: 'plastic-crate-02', x: 4.75, z: -15.3, y: 1.1, yaw: -0.3, mount: 'top' },
  { model: 'metal-jerrycan-green', x: 29.7, z: -7.1, y: 1, yaw: 1.2, mount: 'top' },
];

/** Walk-in warehouse: cladded shell with three openings, racks inside, roofed. */
const WAREHOUSE: Obstacle[] = [
  // North wall, split by the locked service door (x −20 … −17.5).
  span('shell', -26.2, -14.2, -20, -13.8, 6.5),
  span('shell', -17.5, -14.2, -5.8, -13.8, 6.5),
  { kind: 'shell', minX: -20, minZ: -14.2, maxX: -17.5, maxZ: -13.8, base: 3, height: 6.5 },
  // West wall.
  span('shell', -26.2, -14.2, -25.8, 4.2, 6.5),
  // East wall with the open loading door (z −6 … −1).
  span('shell', -6.2, -14.2, -5.8, -6, 6.5),
  span('shell', -6.2, -1, -5.8, 4.2, 6.5),
  { kind: 'shell', minX: -6.2, minZ: -6, maxX: -5.8, maxZ: -1, base: 4.5, height: 6.5 },
  // South wall with a side door to the quay (x −12 … −10.5).
  span('shell', -26.2, 3.8, -12, 4.2, 6.5),
  span('shell', -10.5, 3.8, -5.8, 4.2, 6.5),
  { kind: 'shell', minX: -12, minZ: 3.8, maxX: -10.5, maxZ: 4.2, base: 2.4, height: 6.5 },
  // Racks (aisles at z ≈ −12.5, −7.7, −2.1 and 2.4; ends open on both sides).
  span('rack', -23, -11.2, -9, -10.2, 2.6),
  span('rack', -23, -5.2, -9, -4.2, 2.6),
  span('rack', -23, 0, -9, 1, 2.6),
  box('crate', -24.5, 2.6, 1.2, 1.2, 0.9),
  box('crate', -8, 2.4, 1.4, 1.4, 1),
];

const obstacles: Obstacle[] = [
  // Perimeter on land; the south side is open water.
  span('wall', -41, -31, 41, -30, 3.5),
  span('wall', -41, -30, -40, 18, 3.5),
  span('wall', 40, -30, 41, 18, 3.5),
  // Harbour water either side of the pier (x 16 … 20).
  span('water', -40, 18, 16, 30, 0.4),
  span('water', 20, 18, 40, 30, 0.4),
  box('boat', 21.5, 25.5, 2.2, 6, 1.3),
  // Distant freighter (backdrop, outside the bounds).
  box('ship', 6, 82, 70, 11, 10),
  // Gate booth and the north yard.
  box('booth', -30.5, -26.5, 3, 3, 2.8),
  box('container', -14, -24.5, 6.1, 2.5, 2.6, 2),
  box('vehicle', -1, -23, 2.5, 6, 2.8),
  box('crate', -9, -21, 1.4, 1.4, 1),
  box('crate', -21, -19.5, 2.4, 1.2, 1),
  box('crate', 4.5, -15.5, 1.4, 1.4, 1.1),
  box('crate', 7, -27, 2.6, 1.2, 1),
  // Site office (solid).
  box('building', 14, -25, 16, 8, 5),
  // Container yard.
  box('container', 25, -10, 6.1, 2.5, 2.6, 0),
  box('container', 35, -10, 6.1, 2.5, 5.2, 1),
  box('container', 25, -4.5, 6.1, 2.5, 2.6, 2),
  box('container', 35, -4.5, 6.1, 2.5, 2.6, 0),
  box('container', 24, 2, 6.1, 2.5, 5.2, 1),
  box('container', 33, 2, 6.1, 2.5, 2.6, 2),
  box('container', 27, 8, 6.1, 2.5, 2.6, 0),
  box('container', 35, 8, 6.1, 2.5, 5.2, 2),
  box('crate', 30, -7, 1.4, 1.4, 1),
  ...WAREHOUSE,
  // West passage: a fence with a low pipe rack over its only gap (crouch to pass).
  span('fence', -40, -0.1, -38.5, 0.1, 2.6),
  span('fence', -36.5, -0.1, -26.2, 0.1, 2.6),
  pipeRack(-38.5, -0.6, -36.5, 0.6, 1.25, 2.2),
  // Quay: cover, bollards and the bins used as hiding spots.
  box('crate', -30, 12.5, 1.6, 1.6, 1),
  box('crate', -21, 11.5, 2.4, 1.2, 1),
  box('crate', -3, 12, 1.4, 1.4, 1),
  box('crate', 8, 10.5, 2.6, 1.2, 1),
  box('container', 6, 5.5, 6.1, 2.5, 2.6, 1),
  ...[-34, -24, -14, -4, 6, 26, 34].map((x) => box('bollard', x, 17.4, 0.4, 0.4, 0.7)),
  box('bin', -39.4, 10, 1, 2, 1.2),
  box('bin', 39.4, -26, 1, 2, 1.2),
  box('bin', -16, 5, 2, 1, 1.2),
  // Lamp posts
  ...LAMPS.map((l) => box('pole', l.x, l.z, 0.3, 0.3, 4.4)),
];

/**
 * Phase M4: first authored mission. A fictional freight depot at night; the
 * target follows a routine with an escort, and there are three ways in
 * (the lit yard, the warehouse through a locked service door, the dark west
 * passage under a pipe rack). Names and places are invented.
 */
export const LOW_TIDE: LevelDefinition = {
  id: 'low-tide',
  name: 'Low Tide',
  label: 'Operation · Saltmarsh depot',
  summary: 'Night at a freight depot. Learn HERON’s routine, slip past the escort and choose your way in: the lit yard, a locked warehouse, or the fenced passage by the water.',
  briefing:
    'A freight depot on the estuary, 02:40. The target, code name HERON, keeps a tight routine between the site office, the container yard, the pier and the quay, with an escort never far behind. A shift roster in the yard lists the routine; the gate booth keeps the code for the warehouse’s north service door; a ledger is somewhere in the warehouse. The west passage is fenced, but a pipe rack crosses the only gap. Eliminate HERON, then leave by the breach point or the launch at the end of the pier.',
  reward: { xp: 200, credits: 300 },
  bounds: { minX: -40, minZ: -30, maxX: 40, maxZ: 30 },
  playerSpawn: { x: -34.5, z: -27, yaw: S },
  obstacles,
  npcs: [
    {
      id: 'heron',
      role: 'target',
      name: 'HERON',
      patrol: [
        { x: 14, z: -18.5, wait: 22, look: N, label: 'Paperwork at the site office' },
        { x: 30, z: -1.2, wait: 12, look: E, label: 'Checks a shipment in the container yard' },
        { x: 18, z: 28.2, wait: 25, look: S, label: 'Phone call at the end of the pier' },
        { x: -11.3, z: 7, wait: 15, look: S, label: 'Smoke break behind the warehouse' },
      ],
    },
    { id: 'escort', role: 'guard', name: 'Escort', patrol: [{ x: 15.3, z: -16.7, wait: 0 }], follow: { id: 'heron', distance: 2.2 } },
    { id: 'guard-booth', role: 'guard', name: 'Guard', patrol: [{ x: -27.5, z: -21.5, wait: 0, look: E }] },
    {
      id: 'guard-yard',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -18, z: -17.5, wait: 3, look: W },
        { x: 2, z: -18.5, wait: 2, look: S },
        { x: 2, z: 9, wait: 3, look: W },
        { x: 2, z: -18.5, wait: 2, look: E },
      ],
    },
    {
      id: 'guard-inside',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -24.4, z: -7.7, wait: 3, look: E },
        { x: -7.6, z: -7.7, wait: 2, look: S },
        { x: -7.6, z: -2.1, wait: 3, look: W },
        { x: -24.4, z: -2.1, wait: 2, look: N },
      ],
    },
    { id: 'guard-office', role: 'guard', name: 'Guard', patrol: [{ x: 9, z: -17, wait: 0, look: S }] },
    {
      id: 'guard-containers',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: 21, z: -13.5, wait: 2, look: E },
        { x: 38.6, z: -13.5, wait: 2, look: S },
        { x: 38.6, z: 11.5, wait: 3, look: W },
        { x: 21, z: 11.5, wait: 2, look: N },
      ],
    },
    {
      id: 'guard-quay',
      role: 'guard',
      name: 'Guard',
      patrol: [
        { x: -32, z: 14.5, wait: 3, look: S },
        { x: 12, z: 14.5, wait: 3, look: E },
      ],
    },
  ],
  extraction: { minX: -39.6, minZ: -29.6, maxX: -36, maxZ: -26 },
  exits: [{ name: 'Launch at the end of the pier', minX: 16.4, minZ: 29, maxX: 19.6, maxZ: 29.9 }],
  lamps: LAMPS,
  hideSpots: [
    { x: -38.2, z: 10, radius: 1.3 },
    { x: 38.2, z: -26, radius: 1.3 },
    { x: -16, z: 6.6, radius: 1.2 },
  ],
  throwables: 4,
  doors: [{ id: 'service-door', name: 'Warehouse north service door', minX: -20, minZ: -14.2, maxX: -17.5, maxZ: -13.8, height: 3 }],
  intel: [
    {
      id: 'roster',
      x: -9,
      z: -21,
      title: 'Shift roster',
      text: 'HERON’s night routine: site office, container yard, a call at the end of the pier, a smoke break behind the warehouse — then round again. The escort never leaves HERON’s side unless something draws it away.',
      revealsRoutine: 'heron',
    },
    {
      id: 'door-code',
      x: -28.3,
      z: -26.5,
      title: 'Door code',
      text: 'A code for the warehouse’s north service door, taped inside the gate booth. The door is now unlocked; the warehouse is dark inside and has one guard.',
      unlocksDoor: 'service-door',
    },
    {
      id: 'ledger',
      x: -24.5,
      z: 2.6,
      title: 'Cargo ledger',
      text: 'A ledger of the depot’s night shipments. Bonus intel: it adds to the score.',
    },
  ],
  roofs: [{ minX: -26.2, minZ: -14.2, maxX: -5.8, maxZ: 4.2, height: 6.8 }],
  props: PROPS,
  reflectionHdri: 'blue-lagoon-night',
};
