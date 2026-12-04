/**
 * Pure helpers for the procedural audio (no Web Audio here, so they can be
 * unit-tested in Node): deterministic noise, distance and stereo placement,
 * footstep timing and the ground surface under a point.
 */

/** Deterministic noise samples in −1…1. Brown and pink are normalised to a similar loudness. */
export function makeNoise(length: number, colour: 'white' | 'pink' | 'brown', seed = 1): Float32Array {
  const out = new Float32Array(length);
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let last = 0;
  let peak = 1e-6;
  for (let i = 0; i < length; i++) {
    const w = rand();
    let v: number;
    if (colour === 'white') v = w;
    else if (colour === 'pink') {
      // Paul Kellet's economy pink filter.
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      v = b0 + b1 + b2 + w * 0.1848;
    } else {
      last = (last + 0.02 * w) / 1.02;
      v = last;
    }
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  if (colour !== 'white') for (let i = 0; i < length; i++) out[i] /= peak;
  // Fade the ends so a looped buffer has no click at the seam.
  const fade = Math.min(256, Math.floor(length / 8));
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] *= k;
    out[length - 1 - i] *= k;
  }
  return out;
}

/**
 * Loudness of a source at `distance` metres: full inside `ref`, then
 * inverse-distance, faded smoothly to silence at `max` (so far sources cost
 * nothing and never pop when they come into range).
 */
export function distanceGain(distance: number, ref: number, max: number): number {
  if (distance >= max) return 0;
  const inv = distance <= ref ? 1 : ref / distance;
  const edge = Math.min(1, (max - distance) / (max * 0.25));
  return inv * edge * edge * (3 - 2 * edge);
}

export interface Placement {
  gain: number;
  /** −1 left … 1 right. */
  pan: number;
  /** 0 in front … 1 straight behind (used to dull sources behind the listener). */
  behind: number;
}

/**
 * Where a source at (x, z) sits for a listener at (lx, lz) facing `yaw`
 * (the camera looks down −z at yaw 0, right is +x). Equal-power stereo is
 * cheap on phones; a full HRTF panner per source is not.
 */
export function place(lx: number, lz: number, yaw: number, x: number, z: number, ref: number, max: number, out: Placement): Placement {
  const dx = x - lx;
  const dz = z - lz;
  const d = Math.hypot(dx, dz);
  out.gain = distanceGain(d, ref, max);
  if (d < 1e-3) {
    out.pan = 0;
    out.behind = 0;
    return out;
  }
  const right = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d;
  const forward = (-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / d;
  // Close sources are wide; very close ones collapse to the centre.
  out.pan = Math.max(-1, Math.min(1, right)) * Math.min(1, d / 1.5) * 0.85;
  out.behind = Math.max(0, -forward);
  return out;
}

/**
 * Triggers footsteps from distance travelled, like the camera bob, so the
 * rhythm follows the real speed at any frame rate. `advance` returns how many
 * steps landed (0 or 1 at normal speeds).
 */
export class StepTracker {
  private travelled = 0;
  private lastX: number | null = null;
  private lastZ = 0;

  reset(): void {
    this.travelled = 0;
    this.lastX = null;
  }

  advance(x: number, z: number, stride: number): number {
    if (this.lastX === null) {
      this.lastX = x;
      this.lastZ = z;
      return 0;
    }
    const d = Math.hypot(x - this.lastX, z - this.lastZ);
    this.lastX = x;
    this.lastZ = z;
    // Teleports (respawn, takedown snap) are not steps.
    if (d > 1.5) return 0;
    this.travelled += d;
    let steps = 0;
    while (this.travelled >= stride) {
      this.travelled -= stride;
      steps++;
    }
    return steps;
  }
}

/** Stride (m per footstep) for a gait. */
export function strideFor(gait: 'idle' | 'walk' | 'run', crouched: boolean): number {
  if (gait === 'run') return 0.95;
  return crouched ? 0.55 : 0.72;
}

export type Surface = 'concrete' | 'puddle';

/** The ground shader draws puddles where the wetness field passes this (groundShading.ts). */
export const PUDDLE_THRESHOLD = 0.675;

export interface RectLike {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function insideAny(x: number, z: number, rects: readonly RectLike[]): boolean {
  for (const r of rects) if (x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) return true;
  return false;
}

/** Distance from (x, z) to a rectangle (0 inside). */
export function distanceToRect(x: number, z: number, r: RectLike): number {
  const dx = Math.max(r.minX - x, 0, x - r.maxX);
  const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
  return Math.hypot(dx, dz);
}

/** Nearest point of a rectangle to (x, z). */
export function nearestOnRect(x: number, z: number, r: RectLike, out: { x: number; z: number }): { x: number; z: number } {
  out.x = Math.min(r.maxX, Math.max(r.minX, x));
  out.z = Math.min(r.maxZ, Math.max(r.minZ, z));
  return out;
}
