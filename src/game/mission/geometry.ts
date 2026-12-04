/**
 * 2D (XZ ground plane) geometry for the mission simulation. Pure maths, no
 * three.js, so movement, line of sight and AI can be unit-tested in Node.
 *
 * Yaw convention (matches three.js cameras and figures built facing −Z):
 * forward(yaw) = (−sin yaw, −cos yaw).
 */

export interface Vec2 {
  x: number;
  z: number;
}

/** Axis-aligned rectangle on the ground plane. */
export interface Rect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/**
 * A solid obstacle: a rectangle extruded from `base` (default 0, the ground)
 * to `height` metres. A raised solid (base > 0, e.g. a pipe rack) can be
 * passed underneath when low enough; a see-through solid (a chain-link fence)
 * blocks movement but not sight or sound.
 */
export interface Solid extends Rect {
  height: number;
  base?: number;
  seeThrough?: boolean;
}

/** A movable round blocker (e.g. a standing person). */
export interface Circle {
  x: number;
  z: number;
  r: number;
}

export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Wrap an angle to (−π, π]. */
export function wrapAngle(a: number): number {
  a = a % TAU;
  if (a <= -Math.PI) a += TAU;
  else if (a > Math.PI) a -= TAU;
  return a;
}

/** Signed shortest difference `to − from` in (−π, π]. */
export function angleDiff(from: number, to: number): number {
  return wrapAngle(to - from);
}

/** Yaw that faces along the direction (dx, dz). */
export function yawTowards(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

export function forwardX(yaw: number): number {
  return -Math.sin(yaw);
}

export function forwardZ(yaw: number): number {
  return -Math.cos(yaw);
}

/** Turn `current` toward `target` by at most `maxStep` radians. */
export function turnTowards(current: number, target: number, maxStep: number): number {
  const d = angleDiff(current, target);
  if (Math.abs(d) <= maxStep) return wrapAngle(target);
  return wrapAngle(current + Math.sign(d) * maxStep);
}

export function rectFromCenter(cx: number, cz: number, width: number, depth: number): Rect {
  return { minX: cx - width / 2, minZ: cz - depth / 2, maxX: cx + width / 2, maxZ: cz + depth / 2 };
}

export function pointInRect(x: number, z: number, r: Rect, margin = 0): boolean {
  return x >= r.minX - margin && x <= r.maxX + margin && z >= r.minZ - margin && z <= r.maxZ + margin;
}

export function distance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

/** A circle at (x, z) overlaps the rectangle. */
export function circleOverlapsRect(x: number, z: number, radius: number, r: Rect): boolean {
  const dx = x - clamp(x, r.minX, r.maxX);
  const dz = z - clamp(z, r.minZ, r.maxZ);
  return dx * dx + dz * dz < radius * radius;
}

/**
 * Push a circle out of every rectangle and circle it overlaps (in place).
 * A few relaxation passes resolve corners where two boxes meet.
 */
export function resolveCircle(p: Vec2, radius: number, solids: readonly Rect[], circles: readonly Circle[] = []): void {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const r of solids) {
      const cx = clamp(p.x, r.minX, r.maxX);
      const cz = clamp(p.z, r.minZ, r.maxZ);
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * radius;
        p.z = cz + (dz / d) * radius;
      } else {
        // Centre inside the box: leave through the nearest side.
        const left = p.x - r.minX;
        const right = r.maxX - p.x;
        const near = p.z - r.minZ;
        const far = r.maxZ - p.z;
        const m = Math.min(left, right, near, far);
        if (m === left) p.x = r.minX - radius;
        else if (m === right) p.x = r.maxX + radius;
        else if (m === near) p.z = r.minZ - radius;
        else p.z = r.maxZ + radius;
      }
      moved = true;
    }
    for (const c of circles) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const min = radius + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-12) continue;
      const d = Math.sqrt(d2);
      p.x = c.x + (dx / d) * min;
      p.z = c.z + (dz / d) * min;
      moved = true;
    }
    if (!moved) return;
  }
}

/**
 * Move a circle by (dx, dz) with collision, sliding along walls. The move is
 * split into sub-steps no longer than half the radius so fast movement
 * cannot tunnel through thin walls.
 */
export function moveCircle(p: Vec2, dx: number, dz: number, radius: number, solids: readonly Rect[], circles: readonly Circle[] = []): void {
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / (radius * 0.5)));
  const sx = dx / steps;
  const sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    p.x += sx;
    p.z += sz;
    resolveCircle(p, radius, solids, circles);
  }
}

const SEGMENT_MISS = { tEnter: Infinity, tExit: Infinity };

/**
 * Slab test of segment A→B against a rectangle. Returns the parametric
 * entry/exit (0..1) or Infinity when it misses. Reuses one result object:
 * copy the values before calling again.
 */
export function segmentRect(ax: number, az: number, bx: number, bz: number, r: Rect): { tEnter: number; tExit: number } {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) < 1e-12) {
    if (ax < r.minX || ax > r.maxX) return SEGMENT_MISS;
  } else {
    let ta = (r.minX - ax) / dx;
    let tb = (r.maxX - ax) / dx;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return SEGMENT_MISS;
  }
  if (Math.abs(dz) < 1e-12) {
    if (az < r.minZ || az > r.maxZ) return SEGMENT_MISS;
  } else {
    let ta = (r.minZ - az) / dz;
    let tb = (r.maxZ - az) / dz;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return SEGMENT_MISS;
  }
  hit.tEnter = t0;
  hit.tExit = t1;
  return hit;
}
const hit = { tEnter: 0, tExit: 0 };

/**
 * Fraction (0..1) along A→B where the first solid that spans `minHeight` is
 * hit; 1 when the path is clear. `sight` ignores see-through solids (vision
 * cones); thrown objects pass `sight = false`.
 */
export function castRay(ax: number, az: number, bx: number, bz: number, solids: readonly Solid[], minHeight = 0, sight = false): number {
  let best = 1;
  for (const s of solids) {
    if (s.height < minHeight || (s.base ?? 0) > minHeight || (sight && s.seeThrough)) continue;
    const h = segmentRect(ax, az, bx, bz, s);
    if (h.tEnter < best) best = h.tEnter;
  }
  return best;
}

/**
 * 3D line of sight between two points over extruded rectangles: a solid
 * blocks the line where the line passes through its footprint between its
 * base and its height. A 1 m crate hides a crouching figure but not a
 * standing one; see-through solids never block.
 */
export function hasLineOfSight(ax: number, az: number, ah: number, bx: number, bz: number, bh: number, solids: readonly Solid[]): boolean {
  for (const s of solids) {
    if (s.seeThrough) continue;
    const h = segmentRect(ax, az, bx, bz, s);
    if (h.tEnter === Infinity) continue;
    const hEnter = ah + (bh - ah) * h.tEnter;
    const hExit = ah + (bh - ah) * h.tExit;
    if (s.height > Math.min(hEnter, hExit) && (s.base ?? 0) < Math.max(hEnter, hExit)) return false;
  }
  return true;
}
