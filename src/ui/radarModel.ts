import type { Rect, Solid } from '../game/mission/geometry';
import type { NpcState } from '../game/mission/Npc';

/**
 * Mission radar maths (pure, no DOM). The radar is centred on the player and
 * turns with them: their facing is always up. One world metre is `scale`
 * pixels from the centre. The radar only reads the simulation; what it shows
 * never changes the outcome of anything.
 *
 * World conventions (as in the simulation): yaw 0 faces −z, yaw grows
 * counter-clockwise seen from above, the right of a yaw is (cos, −sin).
 */
export interface RadarFrame {
  /** Centre (the player) and facing. */
  cx: number;
  cz: number;
  yaw: number;
  /** World metres shown from the centre to the rim. */
  range: number;
  /** Rim radius in pixels. */
  radius: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Pixels per metre. */
export const radarScale = (f: RadarFrame) => f.radius / f.range;

/** World (x, z) → radar pixels relative to the centre (+x right, +y down). */
export function project(f: RadarFrame, x: number, z: number, out: Point): Point {
  const dx = x - f.cx;
  const dz = z - f.cz;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const k = radarScale(f);
  // Components along the player's right and forward.
  const right = dx * c - dz * s;
  const fwd = -dx * s - dz * c;
  out.x = right * k;
  out.y = -fwd * k;
  return out;
}

/** Canvas angle (rad, 0 = +x, clockwise) of a world heading on this radar. */
export function screenHeading(f: RadarFrame, yaw: number): number {
  return -Math.PI / 2 - (yaw - f.yaw);
}

/** Does a rectangle come within the radar's reach (cheap test before drawing it)? */
export function rectNear(f: RadarFrame, r: Rect): boolean {
  const nx = Math.max(r.minX, Math.min(f.cx, r.maxX));
  const nz = Math.max(r.minZ, Math.min(f.cz, r.maxZ));
  return Math.hypot(nx - f.cx, nz - f.cz) <= f.range;
}

/** The four projected corners of a rectangle, in order, into `out` (8 numbers). */
export function rectCorners(f: RadarFrame, r: Rect, out: Float32Array, p: Point = { x: 0, y: 0 }): Float32Array {
  for (let i = 0; i < 4; i++) {
    project(f, i === 1 || i === 2 ? r.maxX : r.minX, i >= 2 ? r.maxZ : r.minZ, p);
    out[i * 2] = p.x;
    out[i * 2 + 1] = p.y;
  }
  return out;
}

/**
 * Where a point of interest is drawn: at its place when on the radar, else
 * pinned to the rim `margin` px inside it, in its direction.
 */
export function pinned(f: RadarFrame, x: number, z: number, margin: number, out: Point & { inside: boolean }): Point & { inside: boolean } {
  project(f, x, z, out);
  const d = Math.hypot(out.x, out.y);
  const max = f.radius - margin;
  out.inside = d <= max;
  if (!out.inside) {
    out.x *= max / d;
    out.y *= max / d;
  }
  return out;
}

export type BlipTone = 'calm' | 'wary' | 'alert';

/** How a figure shows: calm on its round, wary when checking something, alert when it has seen the player. */
export function blipTone(state: NpcState): BlipTone {
  switch (state) {
    case 'suspicious':
    case 'investigate':
    case 'search':
      return 'wary';
    case 'alerted':
    case 'spotting':
    case 'stunned':
      return 'alert';
    default:
      return 'calm';
  }
}

/** Solids drawn as walls (water and backdrop ships are drawn apart or not at all). */
export function radarSolidKind(s: Solid & { kind?: string }): 'water' | 'wall' | 'low' | null {
  if (s.kind === 'ship') return null;
  if (s.kind === 'water') return 'water';
  // Raised pipe racks and see-through fences read as lighter, low obstacles.
  if (s.seeThrough || (s.base ?? 0) > 0.5 || s.kind === 'pipe' || s.kind === 'fence') return 'low';
  return 'wall';
}

/** Radar range for the viewport: a little more ground on large screens. */
export function radarRange(radiusPx: number): number {
  return radiusPx >= 70 ? 26 : 22;
}
