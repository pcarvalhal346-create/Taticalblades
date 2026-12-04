import { pointInRect, type Rect, type Solid } from './geometry';

/**
 * Mission level data. Levels are plain data (see `data/missions/`): adding a
 * level never needs new code paths. All dimensions are metres, yaw radians.
 */

export type ObstacleKind =
  | 'wall'
  | 'building'
  | 'container'
  | 'crate'
  | 'vehicle'
  | 'booth'
  | 'pole'
  | 'bin'
  // Phase M4
  | 'shell' // thin cladded wall of a walk-in building (roofed with `roofs`)
  | 'rack' // warehouse shelving
  | 'fence' // chain-link: blocks movement, not sight or sound
  | 'pipe' // raised pipe rack: pass underneath crouched
  | 'water' // harbour water: blocks movement, not sight
  | 'bollard'
  | 'boat' // moored launch (decor, sits in water)
  | 'ship'; // distant freighter (backdrop, outside the bounds)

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
  /** What the NPC does here (a target's routine, shown once intel reveals it). Fictional. */
  label?: string;
}

export type NpcRole = 'guard' | 'target';

export interface NpcSpawn {
  id: string;
  role: NpcRole;
  /** Display name shown in the HUD for targets. Fictional. */
  name: string;
  /** First point is the spawn position. A single point = stationary post. */
  patrol: PatrolPoint[];
  /** Escort: stay `distance` m from this NPC instead of patrolling (Phase M4). */
  follow?: { id: string; distance: number };
}

export interface LampPost {
  x: number;
  z: number;
}

/** A place where a carried body can be dropped out of sight (next to a bin). */
export interface HideSpot {
  x: number;
  z: number;
  /** Drop radius (m). */
  radius: number;
}

/** A locked door (roll-up shutter): solid until the intel that opens it is found. */
export interface DoorDefinition extends Solid {
  id: string;
  name: string;
}

/** Collectible intel (Phase M4). Text is fictional. */
export interface IntelDefinition {
  id: string;
  x: number;
  z: number;
  title: string;
  text: string;
  /** Reveals this NPC's routine (its patrol labels and stops). */
  revealsRoutine?: string;
  /** Unlocks this door. */
  unlocksDoor?: string;
}

/** An extra extraction point. */
export interface ExitDefinition extends Rect {
  name: string;
}

export interface LevelDefinition {
  id: string;
  name: string;
  /** Eyebrow shown on the mission card and briefing, e.g. "Operation · Low Tide". */
  label?: string;
  /** Short fictional briefing shown before deployment. */
  briefing: string;
  /** One-line pitch for the mission card (defaults to the briefing). */
  summary?: string;
  /** Phase M5: first-completion reward (XP and fictional credits); defaults apply when absent. */
  reward?: { xp: number; credits: number };
  /** Playable ground area (inside the perimeter). */
  bounds: Rect;
  playerSpawn: { x: number; z: number; yaw: number };
  obstacles: Obstacle[];
  npcs: NpcSpawn[];
  extraction: Rect;
  lamps: LampPost[];
  /** Body hiding spots (Phase M3). */
  hideSpots?: HideSpot[];
  /** Distraction throwables the player starts with (default 3). */
  throwables?: number;
  /** Phase M4: locked doors, intel, extra exits and visual roofs (top height). */
  doors?: DoorDefinition[];
  intel?: IntelDefinition[];
  exits?: ExitDefinition[];
  roofs?: Solid[];
  /** Licensed 3D set dressing (presentation only, never collides; see `data/missionProps.ts`). */
  props?: PropPlacement[];
  /** Licensed HDRI id (`data/hdris.ts`) for the first-person knife's reflections; presentation only. */
  reflectionHdri?: string;
}

/**
 * A decorative model in a level. `mount` says what holds it, which keeps
 * dressing out of walkable space (checked by `validatePropPlacements`):
 *  - `top`: standing on an obstacle, inside its footprint, at its height;
 *  - `wall`: fixed to the outside face of an obstacle (lamps, rings);
 *  - `water`: in harbour water (floating, or hung on the quay face).
 */
export interface PropPlacement {
  model: string;
  x: number;
  z: number;
  /** Height of the model's base (m). */
  y: number;
  yaw?: number;
  mount: 'top' | 'wall' | 'water';
}

/** Helper for authoring: box centred at (cx, cz). */
export function box(kind: ObstacleKind, cx: number, cz: number, width: number, depth: number, height: number, tint?: number): Obstacle {
  return { kind, minX: cx - width / 2, minZ: cz - depth / 2, maxX: cx + width / 2, maxZ: cz + depth / 2, height, tint };
}

/** Helper: rectangle from its corners (walls, water, fences). */
export function span(kind: ObstacleKind, minX: number, minZ: number, maxX: number, maxZ: number, height: number): Obstacle {
  const o: Obstacle = { kind, minX, minZ, maxX, maxZ, height };
  if (kind === 'fence') o.seeThrough = true;
  return o;
}

/** Helper: raised pipe rack spanning a passage, `base` m above the ground. */
export function pipeRack(minX: number, minZ: number, maxX: number, maxZ: number, base: number, top: number): Obstacle {
  return { kind: 'pipe', minX, minZ, maxX, maxZ, height: top, base };
}

/** A crouching player fits under a raised solid whose base is at least this high. */
export const CROUCH_CLEARANCE = 1.2;
/** A standing player (and a walking NPC) passes under anything based at least this high (door lintels). */
export const HEAD_CLEARANCE = 1.9;

/** Clearance a walking figure needs from obstacles (collision radius + margin). */
export const NPC_CLEARANCE = 0.4;

/**
 * Structural checks for level data. Reachability between patrol points is
 * checked separately with the navigation grid (see `navigation.ts`).
 */
export function validateLevel(level: LevelDefinition): string[] {
  const problems: string[] = [];
  const blocked = (x: number, z: number, margin: number) => level.obstacles.some((o) => o.height > 0.3 && (o.base ?? 0) < HEAD_CLEARANCE && pointInRect(x, z, o, margin));
  const doorBlocked = (x: number, z: number, margin: number) => (level.doors ?? []).some((d) => pointInRect(x, z, d, margin));
  const inBounds = (x: number, z: number) => pointInRect(x, z, level.bounds);
  if (!level.id) problems.push('Level has no id.');
  if (level.reward && !(Number.isInteger(level.reward.xp) && Number.isInteger(level.reward.credits) && level.reward.xp >= 0 && level.reward.credits >= 0 && level.reward.xp <= 5000 && level.reward.credits <= 5000)) {
    problems.push('Reward must be whole XP and credits in 0–5000.');
  }
  if (!inBounds(level.playerSpawn.x, level.playerSpawn.z)) problems.push('Player spawn is outside the bounds.');
  if (blocked(level.playerSpawn.x, level.playerSpawn.z, NPC_CLEARANCE)) problems.push('Player spawn overlaps an obstacle.');
  for (const o of level.obstacles) {
    if (!(o.maxX > o.minX && o.maxZ > o.minZ && o.height > 0)) problems.push(`Obstacle at ${o.minX},${o.minZ} has no volume.`);
    if (o.base !== undefined && !(o.base >= 0 && o.base < o.height)) problems.push(`Obstacle at ${o.minX},${o.minZ} has a base above its top.`);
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
      if (blocked(p.x, p.z, NPC_CLEARANCE) || doorBlocked(p.x, p.z, NPC_CLEARANCE)) problems.push(`NPC “${npc.id}” point ${i} overlaps an obstacle.`);
      if (!(p.wait >= 0)) problems.push(`NPC “${npc.id}” point ${i} has an invalid wait.`);
    });
    if (npc.follow) {
      const leader = level.npcs.find((n) => n.id === npc.follow!.id);
      if (!leader || leader === npc) problems.push(`NPC “${npc.id}” follows an unknown NPC.`);
      else if (leader.follow) problems.push(`NPC “${npc.id}” follows an escort.`);
      if (!(npc.follow.distance >= 1 && npc.follow.distance <= 6)) problems.push(`NPC “${npc.id}” follow distance must be 1–6 m.`);
      if (npc.role === 'target') problems.push(`Target “${npc.id}” cannot be an escort.`);
    }
  }
  if (targets === 0) problems.push('Level has no target.');
  (level.hideSpots ?? []).forEach((h, i) => {
    if (!inBounds(h.x, h.z)) problems.push(`Hide spot ${i} is outside the bounds.`);
    if (blocked(h.x, h.z, 0.3)) problems.push(`Hide spot ${i} overlaps an obstacle.`);
    if (!(h.radius >= 0.5 && h.radius <= 3)) problems.push(`Hide spot ${i} radius must be 0.5–3 m.`);
  });
  const intelIds = new Set<string>();
  for (const it of level.intel ?? []) {
    if (intelIds.has(it.id)) problems.push(`Duplicate intel id “${it.id}”.`);
    intelIds.add(it.id);
    if (!inBounds(it.x, it.z)) problems.push(`Intel “${it.id}” is outside the bounds.`);
    if (it.revealsRoutine && !ids.has(it.revealsRoutine)) problems.push(`Intel “${it.id}” reveals an unknown NPC.`);
    if (it.unlocksDoor && !(level.doors ?? []).some((d) => d.id === it.unlocksDoor)) problems.push(`Intel “${it.id}” unlocks an unknown door.`);
  }
  for (const d of level.doors ?? []) {
    if (!(d.maxX > d.minX && d.maxZ > d.minZ && d.height > 0)) problems.push(`Door “${d.id}” has no volume.`);
    if (!(level.intel ?? []).some((it) => it.unlocksDoor === d.id)) problems.push(`Door “${d.id}” can never be unlocked.`);
  }
  for (const x of level.exits ?? []) if (!(x.maxX > x.minX && x.maxZ > x.minZ)) problems.push(`Exit “${x.name}” has no area.`);
  if (level.throwables !== undefined && !(Number.isInteger(level.throwables) && level.throwables >= 0 && level.throwables <= 9)) problems.push('Throwables must be an integer 0–9.');
  const e = level.extraction;
  if (!(e.maxX > e.minX && e.maxZ > e.minZ)) problems.push('Extraction zone has no area.');
  return problems;
}
