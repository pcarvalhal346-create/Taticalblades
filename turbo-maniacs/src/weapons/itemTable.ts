// Power-up definitions and the position-weighted roll. Pure logic (tested).

export type ItemId =
  | 'rocket'
  | 'slime'
  | 'shockwave'
  | 'turbo'
  | 'shield'
  | 'magnet'
  | 'thunder'
  | 'bomb'
  | 'ghost'
  | 'oil';

export interface ItemInfo {
  id: ItemId;
  name: string;
  short: string;
  description: string;
  color: string;
  icon: string; // emoji-free glyph used by the HUD (rendered with CSS)
}

export const ITEMS: Record<ItemId, ItemInfo> = {
  rocket: { id: 'rocket', name: 'Rocket Punch', short: 'PUNCH', description: 'A rocket glove that homes in on the racer ahead.', color: '#ff3b3b', icon: 'R' },
  slime: { id: 'slime', name: 'Slime Trap', short: 'SLIME', description: 'Drops a gooey trap behind you. Anyone who drives in spins out.', color: '#5bff4a', icon: 'S' },
  shockwave: { id: 'shockwave', name: 'Shockwave', short: 'SHOCK', description: 'Energy blast that throws nearby karts away.', color: '#53d8ff', icon: 'W' },
  turbo: { id: 'turbo', name: 'Turbo Canister', short: 'TURBO', description: 'Instant, powerful speed boost.', color: '#ffb000', icon: 'T' },
  shield: { id: 'shield', name: 'Energy Shield', short: 'SHIELD', description: 'Blocks the next hit for a few seconds.', color: '#7aa8ff', icon: 'D' },
  magnet: { id: 'magnet', name: 'Magnet Pulse', short: 'MAGNET', description: 'Pulls every nearby nitro capsule towards you.', color: '#ff4fd8', icon: 'M' },
  thunder: { id: 'thunder', name: 'Thunder Orb', short: 'THUNDER', description: 'Zaps every racer ahead of you: slowed and item lost.', color: '#ffe94a', icon: 'Z' },
  bomb: { id: 'bomb', name: 'Chaos Bomb', short: 'BOMB', description: 'Lobbed forward (or dropped while braking). Big blast radius.', color: '#ff7b2a', icon: 'B' },
  ghost: { id: 'ghost', name: 'Ghost Mode', short: 'GHOST', description: 'Pass through racers, traps and moving obstacles.', color: '#c9b8ff', icon: 'G' },
  oil: { id: 'oil', name: 'Oil Blast', short: 'OIL', description: 'Sprays a slick oil trail behind you.', color: '#6b6b8a', icon: 'O' },
};

export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];

/**
 * Weights per position bracket. `rank` is 0 for the leader and 1 for last place.
 * Leaders get defensive / trap items, the back of the pack gets catch-up tools —
 * but nothing is exclusive, so no position is guaranteed anything.
 */
const WEIGHTS: Record<ItemId, [front: number, mid: number, back: number]> = {
  rocket: [2, 5, 5],
  slime: [8, 4, 1],
  shockwave: [3, 4, 3],
  turbo: [2, 5, 8],
  shield: [7, 4, 2],
  magnet: [5, 3, 2],
  thunder: [0, 1, 4],
  bomb: [4, 4, 3],
  ghost: [1, 3, 5],
  oil: [7, 4, 1],
};

export function itemWeights(rank: number): Record<ItemId, number> {
  const r = Math.min(1, Math.max(0, rank));
  const out = {} as Record<ItemId, number>;
  for (const id of ITEM_IDS) {
    const [f, m, b] = WEIGHTS[id];
    out[id] = r < 0.5 ? f + (m - f) * (r / 0.5) : m + (b - m) * ((r - 0.5) / 0.5);
  }
  return out;
}

/** Roll an item for a racer at `position` (1-based) out of `racers`. */
export function rollItem(position: number, racers: number, rand: () => number, exclude: ItemId[] = []): ItemId {
  const rank = racers <= 1 ? 0.5 : (position - 1) / (racers - 1);
  const w = itemWeights(rank);
  let total = 0;
  for (const id of ITEM_IDS) if (!exclude.includes(id)) total += w[id];
  let x = rand() * total;
  for (const id of ITEM_IDS) {
    if (exclude.includes(id)) continue;
    x -= w[id];
    if (x <= 0) return id;
  }
  return 'turbo';
}
