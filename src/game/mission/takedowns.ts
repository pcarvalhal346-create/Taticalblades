import { angleDiff, distance, forwardX, forwardZ, hasLineOfSight, yawTowards, type Solid } from './geometry';
import type { MoveContext, ResolvedMove } from './knives';

/**
 * Takedown rules: when a move is possible and from which context. The moves
 * themselves (timings, choreography) come from the knife data in knives.ts.
 * All of this is game abstraction, never real-world technique.
 */

/** Player must approach outside this half-angle of the NPC's facing ("from behind"). */
export const TAKEDOWN_REAR_HALF = (100 * Math.PI) / 180;
/** Player must be looking at the NPC within this half-angle. */
export const TAKEDOWN_AIM_HALF = (55 * Math.PI) / 180;
/** Distance from the NPC where the player ends the approach. */
export const TAKEDOWN_ANCHOR = 0.75;
/** A stunned NPC can be reached from a little further away. */
export const STUNNED_REACH_BONUS = 0.4;

export interface TakedownCheck {
  player: { x: number; z: number; yaw: number };
  npc: { x: number; z: number; yaw: number; role: 'guard' | 'target'; armed: boolean; stunned: boolean };
  /** The knife's reach (m). */
  reach: number;
}

/**
 * Which kind of move is possible on this NPC right now:
 *  - a stunned NPC: rear moves from any angle;
 *  - behind an NPC (outside its front arc): rear moves;
 *  - in front of an armed guard: front moves (disarms);
 * or null when out of reach, not aimed at, or blocked.
 */
export function approachContext(c: TakedownCheck, solids: readonly Solid[]): MoveContext | null {
  const { player: p, npc: n } = c;
  const d = distance(p.x, p.z, n.x, n.z);
  if (d > c.reach + (n.stunned ? STUNNED_REACH_BONUS : 0)) return null;
  if (Math.abs(angleDiff(p.yaw, yawTowards(n.x - p.x, n.z - p.z))) > TAKEDOWN_AIM_HALF) return null;
  if (!hasLineOfSight(p.x, p.z, 1.2, n.x, n.z, 1.2, solids)) return null;
  if (n.stunned) return 'rear';
  const fromNpc = yawTowards(p.x - n.x, p.z - n.z);
  if (Math.abs(angleDiff(n.yaw, fromNpc)) >= TAKEDOWN_REAR_HALF) return 'rear';
  return n.role === 'guard' && n.armed ? 'front' : null;
}

/** The knife's moves usable in this context. Targets can only be eliminated. */
export function movesFor(moves: readonly ResolvedMove[], context: MoveContext, role: 'guard' | 'target'): ResolvedMove[] {
  return moves.filter((m) => m.context === context && (role === 'guard' || m.outcome === 'eliminate'));
}

/**
 * Where the player stands to perform the sequence: on the line from the NPC
 * toward the player, facing the NPC (behind it for rear moves, in front for
 * disarms).
 */
export function takedownAnchor(n: { x: number; z: number; yaw: number }, p: { x: number; z: number }): { x: number; z: number; yaw: number } {
  let dx = p.x - n.x;
  let dz = p.z - n.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) {
    dx = -forwardX(n.yaw);
    dz = -forwardZ(n.yaw);
  } else {
    dx /= len;
    dz /= len;
  }
  return { x: n.x + dx * TAKEDOWN_ANCHOR, z: n.z + dz * TAKEDOWN_ANCHOR, yaw: yawTowards(-dx, -dz) };
}
