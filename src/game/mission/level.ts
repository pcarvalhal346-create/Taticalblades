import { pointInRect, type Rect, type Solid } from './geometry';

/**
 * Mission level data. Levels are plain data (see `data/missions/`): adding a
 * level never needs new code paths. All dimensions are metres, yaw radians.
 */

export type ObstacleKind = 'wall' | 'building' | 'container' | 'crate' | 'vehicle' | 'booth' | 'pole';

export interface Obstacle extends Solid {
  kind: ObstacleKind;
  /** Visual tint index for containers (cycled through a muted palette). */
  tint?: number;
}

export interface PatrolPoint {
  x: number;
  z: number;
  /** Seconds to wait on arrival. */
  wait: number;
  /** Optional facing (yaw) while waiting. */
  look?: number;
}

export type NpcRole = 'guard' | 'target';

export interface NpcSpawn {
  id: string;
  role: NpcRole;
  /** Display name shown in the HUD for targets. Fictional. */
  name: string;
  /** First point is the spawn position. A single point = stationary post. */
  patrol: PatrolPoint[];
}

export interface LampPost {
  x: number;
  z: number;
}

export interface LevelDefinition {
  id: string;
  name: string;
  /** Short fictional briefing shown before deployment. */
  briefing: string;
  /** Playable ground area (inside the perimeter). */
  bounds: Rect;
  playerSpawn: { x: number; z: number; yaw: number };
  obstacles: Obstacle[];
  npcs: NpcSpawn[];
  extraction: Rect;
  lamps: LampPost[];
}

/** Helper for authoring: box centred at (cx, cz). */
export function box(kind: ObstacleKind, cx: number, cz: number, width: number, depth: number, height: number, tint?: number): Obstacle {
  return { kind, minX: cx - width / 2, minZ: cz - depth / 2, maxX: cx + width / 2, maxZ: cz + depth / 2, height, tint };
}

/** Clearance a walking figure needs from obstacles (collision radius + margin). */
export const NPC_CLEARANCE = 0.4;

/**
 * Structural checks for level data. Reachability between patrol points is
 * checked separately with the navigation grid (see `navigation.ts`).
 */
export function validateLevel(level: LevelDefinition): string[] {
  const problems: string[] = [];
  const blocked = (x: number, z: number, margin: number) => level.obstacles.some((o) => o.height > 0.3 && pointInRect(x, z, o, margin));
  const inBounds = (x: number, z: number) => pointInRect(x, z, level.bounds);
  if (!level.id) problems.push('Level has no id.');
  if (!inBounds(level.playerSpawn.x, level.playerSpawn.z)) problems.push('Player spawn is outside the bounds.');
  if (blocked(level.playerSpawn.x, level.playerSpawn.z, NPC_CLEARANCE)) problems.push('Player spawn overlaps an obstacle.');
  for (const o of level.obstacles) {
    if (!(o.maxX > o.minX && o.maxZ > o.minZ && o.height > 0)) problems.push(`Obstacle at ${o.minX},${o.minZ} has no volume.`);
  }
  const ids = new Set<string>();
  let targets = 0;
  for (const npc of level.npcs) {
    if (ids.has(npc.id)) problems.push(`Duplicate NPC id “${npc.id}”.`);
    ids.add(npc.id);
    if (npc.role === 'target') targets++;
    if (!npc.patrol.length) problems.push(`NPC “${npc.id}” has no patrol points.`);
    npc.patrol.forEach((p, i) => {
      if (!inBounds(p.x, p.z)) problems.push(`NPC “${npc.id}” point ${i} is outside the bounds.`);
      if (blocked(p.x, p.z, NPC_CLEARANCE)) problems.push(`NPC “${npc.id}” point ${i} overlaps an obstacle.`);
      if (!(p.wait >= 0)) problems.push(`NPC “${npc.id}” point ${i} has an invalid wait.`);
    });
  }
  if (targets === 0) problems.push('Level has no target.');
  const e = level.extraction;
  if (!(e.maxX > e.minX && e.maxZ > e.minZ)) problems.push('Extraction zone has no area.');
  return problems;
}
