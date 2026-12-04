import { castRay, type Solid } from '../../game/mission/geometry';

/**
 * Where a falling figure goes (presentation only, pure): a body that falls
 * straight into a wall or a container would sink through it. Before a fall
 * plays, rays the length of the body are cast across the sim's solids for the
 * natural fall direction and for directions turned progressively away from
 * it. The first clear one wins; when every one is blocked (a body in a
 * corner), the figure takes the freest one and stops leaning against what it
 * hits. No physics engine: a few ray casts once per fall.
 */
export interface FallPlan {
  /** Turn (rad, about the vertical) applied while falling. */
  turn: number;
  /** Fraction (0…1] of the full fall the body reaches: 1 is flat on the ground. */
  tilt: number;
}

/** Turns tried, in order: the natural direction first, then alternating sides. */
const TURNS = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.75, -1.75, Math.PI];
/** Solids lower than this (kerbs, sills) are fallen over; higher bases are fallen under. */
const BODY_HEIGHT = 0.25;
/** Half-width of the body for the side rays. */
const HALF_WIDTH = 0.18;
/** Keeps the head a little off what it leans on. */
const MARGIN = 0.08;

/**
 * @param x,z    feet position (world)
 * @param yaw    figure yaw (three.js: facing (−sin yaw, −cos yaw))
 * @param lx,lz  natural fall direction in the figure's frame (unit; −z is forward)
 * @param length distance from the feet to the top of the head
 */
export function planFall(x: number, z: number, yaw: number, lx: number, lz: number, length: number, solids: readonly Solid[]): FallPlan {
  let best: FallPlan = { turn: 0, tilt: 0 };
  let bestFree = -1;
  for (const turn of TURNS) {
    const a = yaw + turn;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // Object.rotation.y applied to the local direction.
    const dx = lx * c + lz * s;
    const dz = -lx * s + lz * c;
    const free = freeDistance(x, z, dx, dz, length + MARGIN, solids) - MARGIN;
    if (free >= length) return { turn, tilt: 1 };
    if (free > bestFree + 1e-6) {
      bestFree = free;
      best = { turn, tilt: free <= 0 ? 0 : Math.asin(Math.min(1, free / length)) / (Math.PI / 2) };
    }
  }
  return best;
}

/** Clear distance along (dx, dz) for a body-wide strip: the shortest of three parallel rays. */
function freeDistance(x: number, z: number, dx: number, dz: number, reach: number, solids: readonly Solid[]): number {
  let free = reach;
  for (const side of [-HALF_WIDTH, 0, HALF_WIDTH]) {
    // Side rays start beside the feet, perpendicular to the fall.
    const ox = x - dz * side;
    const oz = z + dx * side;
    const t = castRay(ox, oz, ox + dx * reach, oz + dz * reach, solids, BODY_HEIGHT);
    free = Math.min(free, Math.max(0, t) * reach);
  }
  return free;
}
