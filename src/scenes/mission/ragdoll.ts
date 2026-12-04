import type { Solid } from '../../game/mission/geometry';

/**
 * A small ragdoll for falling figures (presentation only; the project uses
 * no physics engine, so this is written here). Position-based dynamics:
 * Verlet particles at the joints, distance constraints for the bones, a rigid
 * torso, range and hinge constraints so knees and elbows bend only the way
 * they can, collisions with the ground and the sim's solids (boxes on the
 * ground plane), friction on contact. Fixed 120 Hz step, so a fall plays the
 * same at any frame rate and on any device; it sleeps once it comes to rest.
 * Pure maths, no rendering: NpcFigure maps the particles onto its bones.
 */

/** Particle indices: torso corners, head, then each leg and arm from the body outward. */
export const RP = {
  hipL: 0,
  hipR: 1,
  shL: 2,
  shR: 3,
  head: 4,
  kneeL: 5,
  ankleL: 6,
  kneeR: 7,
  ankleR: 8,
  elbowL: 9,
  wristL: 10,
  elbowR: 11,
  wristR: 12,
} as const;
export const PARTICLES = 13;

/** Collision radius of each particle (m, before the figure's scale). */
const RADII = [0.11, 0.11, 0.1, 0.1, 0.11, 0.065, 0.055, 0.065, 0.055, 0.05, 0.045, 0.05, 0.045];

const STEP = 1 / 120;
const ITERATIONS = 10;
const GRAVITY = 9.81;
const DAMPING = 0.998;
/** Fraction of sliding kept by a particle touching a surface each step. */
const FRICTION = 0.35;
/** Below this slide per step (m; 0.18 m/s) a touching particle sticks. */
const STATIC_SLIP = 0.0015;
/** Rest: total speed below this (m/s) for SLEEP_AFTER seconds. */
const REST_SPEED = 0.06;
const SLEEP_AFTER = 0.4;
/** Hard stop: a fall never simulates for longer than this. */
const MAX_TIME = 6;

interface Constraint {
  a: number;
  b: number;
  min: number;
  max: number;
}

export interface RagdollWorld {
  /** Solid boxes to collide with (the sim's solids near the body). */
  solids: readonly Solid[];
  /** Ground height at (x, z): 0 on land, lower over water. */
  ground: (x: number, z: number) => number;
}

export class Ragdoll {
  readonly pos = new Float64Array(PARTICLES * 3);
  private readonly prev = new Float64Array(PARTICLES * 3);
  private readonly radius = new Float64Array(PARTICLES);
  private readonly constraints: Constraint[] = [];
  private acc = 0;
  private still = 0;
  private time = 0;
  asleep = false;

  /**
   * @param joints initial world positions (PARTICLES × 3), the standing pose
   *               the fall starts from; rest lengths are measured from them
   * @param scale  the figure's size (radii scale with it)
   */
  constructor(
    joints: ArrayLike<number>,
    scale: number,
    private readonly world: RagdollWorld,
  ) {
    for (let i = 0; i < PARTICLES * 3; i++) this.pos[i] = this.prev[i] = joints[i];
    for (let i = 0; i < PARTICLES; i++) this.radius[i] = RADII[i] * scale;
    const d = (a: number, b: number) => this.distance(a, b);
    const bone = (a: number, b: number) => this.constraints.push({ a, b, min: d(a, b), max: d(a, b) });
    const range = (a: number, b: number, min: number, max: number) => this.constraints.push({ a, b, min, max });
    // Torso: a rigid quad (all six distances), the head held to it with a little give.
    const torso = [RP.hipL, RP.hipR, RP.shL, RP.shR];
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) bone(torso[i], torso[j]);
    bone(RP.head, RP.shL);
    bone(RP.head, RP.shR);
    range(RP.head, RP.hipL, d(RP.head, RP.hipL) - 0.04 * scale, d(RP.head, RP.hipL) + 0.015 * scale);
    range(RP.head, RP.hipR, d(RP.head, RP.hipR) - 0.04 * scale, d(RP.head, RP.hipR) + 0.015 * scale);
    // Limbs: bones, and how far each can fold (hip–ankle, shoulder–wrist).
    for (const [hip, knee, ankle] of [
      [RP.hipL, RP.kneeL, RP.ankleL],
      [RP.hipR, RP.kneeR, RP.ankleR],
    ]) {
      const l = d(hip, knee) + d(knee, ankle);
      bone(hip, knee);
      bone(knee, ankle);
      range(hip, ankle, l * 0.55, l);
    }
    for (const [sh, elbow, wrist] of [
      [RP.shL, RP.elbowL, RP.wristL],
      [RP.shR, RP.elbowR, RP.wristR],
    ]) {
      const l = d(sh, elbow) + d(elbow, wrist);
      bone(sh, elbow);
      bone(elbow, wrist);
      range(sh, wrist, l * 0.3, l);
    }
    // Limbs do not pass through each other or the torso.
    range(RP.kneeL, RP.kneeR, 0.13 * scale, Infinity);
    range(RP.ankleL, RP.ankleR, 0.11 * scale, Infinity);
    range(RP.elbowL, RP.hipL, 0.12 * scale, Infinity);
    range(RP.elbowR, RP.hipR, 0.12 * scale, Infinity);
  }

  /** Add a velocity (m/s) to one particle. */
  push(i: number, vx: number, vy: number, vz: number): void {
    this.prev[i * 3] -= vx * STEP;
    this.prev[i * 3 + 1] -= vy * STEP;
    this.prev[i * 3 + 2] -= vz * STEP;
    this.wake();
  }

  /** Move the whole body (a carried or dropped body) and let it settle again. */
  translate(dx: number, dz: number): void {
    for (let i = 0; i < PARTICLES; i++) {
      this.pos[i * 3] += dx;
      this.prev[i * 3] += dx;
      this.pos[i * 3 + 2] += dz;
      this.prev[i * 3 + 2] += dz;
    }
    this.wake();
  }

  wake(): void {
    this.asleep = false;
    this.still = 0;
    this.time = Math.min(this.time, MAX_TIME - 2);
  }

  /** Advance by `dt` seconds of real time (fixed internal steps). Returns true while moving. */
  update(dt: number): boolean {
    if (this.asleep) return false;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP && !this.asleep) {
      this.acc -= STEP;
      this.step();
    }
    return !this.asleep;
  }

  distance(a: number, b: number): number {
    const p = this.pos;
    return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  }

  private step(): void {
    const p = this.pos;
    const q = this.prev;
    for (let i = 0; i < PARTICLES * 3; i += 3) {
      const vx = (p[i] - q[i]) * DAMPING;
      const vy = (p[i + 1] - q[i + 1]) * DAMPING - GRAVITY * STEP * STEP;
      const vz = (p[i + 2] - q[i + 2]) * DAMPING;
      q[i] = p[i];
      q[i + 1] = p[i + 1];
      q[i + 2] = p[i + 2];
      p[i] += vx;
      p[i + 1] += vy;
      p[i + 2] += vz;
    }
    for (let it = 0; it < ITERATIONS; it++) {
      for (const c of this.constraints) this.solve(c);
      this.hinges();
      for (let i = 0; i < PARTICLES; i++) this.collide(i);
    }
    this.time += STEP;
    // Mean speed per particle over the step (after contacts): rest once it stays low.
    let speed = 0;
    for (let i = 0; i < PARTICLES * 3; i += 3) speed += Math.hypot(p[i] - q[i], p[i + 1] - q[i + 1], p[i + 2] - q[i + 2]) / STEP;
    this.still = speed / PARTICLES < REST_SPEED ? this.still + STEP : 0;
    if (this.still >= SLEEP_AFTER || this.time >= MAX_TIME) {
      this.asleep = true;
      for (let i = 0; i < PARTICLES * 3; i++) q[i] = p[i];
    }
  }

  private solve(c: Constraint): void {
    const p = this.pos;
    const a = c.a * 3;
    const b = c.b * 3;
    const dx = p[b] - p[a];
    const dy = p[b + 1] - p[a + 1];
    const dz = p[b + 2] - p[a + 2];
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-9) return;
    const target = d < c.min ? c.min : d > c.max ? c.max : d;
    if (target === d) return;
    const k = (d - target) / d / 2;
    p[a] += dx * k;
    p[a + 1] += dy * k;
    p[a + 2] += dz * k;
    p[b] -= dx * k;
    p[b + 1] -= dy * k;
    p[b + 2] -= dz * k;
  }

  /**
   * Knees fold so the shin goes back (the knee stays in front of the
   * hip–ankle line) and elbows so the forearm comes forward (the elbow stays
   * behind the shoulder–wrist line), relative to the torso's facing.
   */
  private hinges(): void {
    const p = this.pos;
    // Torso facing: (hipR − hipL) × (shoulders − hips) points backward (+z when standing), so negate.
    const ax = p[3] - p[0];
    const ay = p[4] - p[1];
    const az = p[5] - p[2];
    const ux = (p[6] + p[9] - p[0] - p[3]) / 2;
    const uy = (p[7] + p[10] - p[1] - p[4]) / 2;
    const uz = (p[8] + p[11] - p[2] - p[5]) / 2;
    let fx = -(ay * uz - az * uy);
    let fy = -(az * ux - ax * uz);
    let fz = -(ax * uy - ay * ux);
    const fl = Math.hypot(fx, fy, fz);
    if (fl < 1e-9) return;
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const keep = (root: number, mid: number, end: number, sign: number) => {
      const m = mid * 3;
      const ox = p[m] - (p[root * 3] + p[end * 3]) / 2;
      const oy = p[m + 1] - (p[root * 3 + 1] + p[end * 3 + 1]) / 2;
      const oz = p[m + 2] - (p[root * 3 + 2] + p[end * 3 + 2]) / 2;
      const s = (ox * fx + oy * fy + oz * fz) * sign;
      if (s >= 0) return;
      p[m] -= fx * s * sign;
      p[m + 1] -= fy * s * sign;
      p[m + 2] -= fz * s * sign;
    };
    keep(RP.hipL, RP.kneeL, RP.ankleL, 1);
    keep(RP.hipR, RP.kneeR, RP.ankleR, 1);
    keep(RP.shL, RP.elbowL, RP.wristL, -1);
    keep(RP.shR, RP.elbowR, RP.wristR, -1);
  }

  private collide(i: number): void {
    const p = this.pos;
    const q = this.prev;
    const k = i * 3;
    const r = this.radius[i];
    let touched = false;
    const g = this.world.ground(p[k], p[k + 2]) + r;
    if (p[k + 1] < g) {
      p[k + 1] = g;
      touched = true;
    }
    for (const s of this.world.solids) {
      const base = s.base ?? 0;
      if (p[k + 1] - r >= s.height || p[k + 1] + r <= base) continue;
      if (p[k] <= s.minX - r || p[k] >= s.maxX + r || p[k + 2] <= s.minZ - r || p[k + 2] >= s.maxZ + r) continue;
      // Push out the shortest way: a side, the top, or (raised solids) the underside.
      const outs = [p[k] - (s.minX - r), s.maxX + r - p[k], p[k + 2] - (s.minZ - r), s.maxZ + r - p[k + 2], s.height + r - p[k + 1], base > 0 ? p[k + 1] - (base - r) : Infinity];
      let best = 0;
      for (let j = 1; j < 6; j++) if (outs[j] < outs[best]) best = j;
      if (best === 0) p[k] = s.minX - r;
      else if (best === 1) p[k] = s.maxX + r;
      else if (best === 2) p[k + 2] = s.minZ - r;
      else if (best === 3) p[k + 2] = s.maxZ + r;
      else if (best === 4) p[k + 1] = s.height + r;
      else p[k + 1] = base - r;
      touched = true;
    }
    if (touched) {
      const sx = p[k] - q[k];
      const sz = p[k + 2] - q[k + 2];
      if (Math.hypot(sx, sz) < STATIC_SLIP) {
        // Static friction: a slow slide on a surface stops dead.
        p[k] = q[k];
        p[k + 2] = q[k + 2];
      } else {
        // Sliding friction: keep only part of the slide.
        q[k] = p[k] - sx * FRICTION;
        q[k + 2] = p[k + 2] - sz * FRICTION;
      }
      q[k + 1] = p[k + 1] - (p[k + 1] - q[k + 1]) * FRICTION;
    }
  }
}

/** Solids within `reach` of (x, z) that a body can hit (water is ground, not a box). */
export function solidsNear(solids: readonly (Solid & { kind?: string })[], x: number, z: number, reach: number): Solid[] {
  return solids.filter((s) => s.kind !== 'water' && x > s.minX - reach && x < s.maxX + reach && z > s.minZ - reach && z < s.maxZ + reach);
}

/** Height of the harbour water's surface (MissionWorld's water plane). */
export const WATER_SURFACE = -0.33;

/**
 * Ground height for presentation physics: 0, or lower inside harbour water.
 * A body comes to rest at the surface; a small dense object (`sink`) settles
 * below it, out of sight under the water plane.
 */
export function missionGround(solids: readonly (Solid & { kind?: string })[], sink = false): (x: number, z: number) => number {
  const waters = solids.filter((s) => s.kind === 'water');
  const low = sink ? -1 : WATER_SURFACE;
  return (x, z) => {
    for (const w of waters) if (x > w.minX && x < w.maxX && z > w.minZ && z < w.maxZ) return low;
    return 0;
  };
}
