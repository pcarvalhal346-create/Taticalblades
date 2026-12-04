/**
 * Leg IK for the procedural figures (presentation only, pure maths).
 *
 * `solveLeg` is an analytic two-bone solver for a leg that hangs along −y
 * with the knee bending forward: it returns the thigh's rotations (Euler
 * order 'ZXY': swing forward about x, then out to the side about z) and the
 * knee's flexion that put the foot point on a target.
 *
 * `FootPlanter` keeps standing feet where they were put down while the body
 * sways or turns on the spot, and takes a short step when a foot falls too
 * far behind where it should be, one foot at a time.
 */

export interface LegSolution {
  /** Thigh rotation about x (forward swing) and z (sideways), Euler order 'ZXY'. */
  thighX: number;
  thighZ: number;
  /** Knee rotation about x (≤ 0: the shin folds back). */
  knee: number;
  /** Distance from the hip to the target, after clamping to the leg's reach. */
  reach: number;
}

/**
 * @param tx,ty,tz target of the foot point relative to the hip joint, in the
 *                 thigh's parent frame
 * @param upper,lower bone lengths (hip → knee, knee → foot point)
 */
export function solveLeg(tx: number, ty: number, tz: number, upper: number, lower: number, out: LegSolution): LegSolution {
  const max = upper + lower - 1e-4;
  const min = Math.abs(upper - lower) + 1e-3;
  let d = Math.hypot(tx, ty, tz);
  if (d < 1e-6) {
    ty = -1;
    d = 1;
  }
  const reach = Math.min(max, Math.max(min, d));
  const k = reach / d;
  const x = tx * k;
  const y = ty * k;
  const z = tz * k;
  // Knee flexion from the law of cosines (π − interior angle).
  const cosK = (upper * upper + lower * lower - reach * reach) / (2 * upper * lower);
  const flex = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosK)));
  // Foot point with the thigh unrotated: knee straight down, shin folded back (+z).
  const fy = -upper - lower * Math.cos(flex);
  const fz = lower * Math.sin(flex);
  // Sideways first (about z) brings the target's x into the yz plane…
  const rxy = Math.hypot(x, y);
  const thighZ = Math.atan2(x, -y);
  // …then the forward swing (about x) turns the folded leg onto it.
  const thighX = Math.atan2(z, -rxy) - Math.atan2(fz, fy);
  out.thighX = wrap(thighX);
  out.thighZ = thighZ;
  out.knee = -flex;
  out.reach = reach;
  return out;
}

const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** Planted foot: world position on the ground and the lift of a step in progress. */
export interface Foot {
  x: number;
  z: number;
  lift: number;
}

/** Seconds a step takes, distance (m) at which a foot steps, step height (m). */
export const STEP_TIME = 0.3;
export const STEP_AT = 0.11;
export const STEP_HEIGHT = 0.05;

export class FootPlanter {
  readonly feet: [Foot, Foot] = [
    { x: 0, z: 0, lift: 0 },
    { x: 0, z: 0, lift: 0 },
  ];
  private placed = false;
  private stepping = -1;
  private stepT = 0;
  private readonly from = { x: 0, z: 0 };

  /** Lose the plant (e.g. while walking or lying down): feet follow their homes next time. */
  release(): void {
    this.placed = false;
    this.stepping = -1;
  }

  /**
   * @param homes where each foot would stand under the body now ([x, z] pairs, world)
   * @returns the feet, planted or stepping toward their homes
   */
  update(dt: number, homeLx: number, homeLz: number, homeRx: number, homeRz: number): readonly [Foot, Foot] {
    const homes = [homeLx, homeLz, homeRx, homeRz];
    if (!this.placed) {
      for (let i = 0; i < 2; i++) {
        this.feet[i].x = homes[i * 2];
        this.feet[i].z = homes[i * 2 + 1];
        this.feet[i].lift = 0;
      }
      this.placed = true;
      return this.feet;
    }
    if (this.stepping >= 0) {
      const f = this.feet[this.stepping];
      this.stepT += dt / STEP_TIME;
      const u = Math.min(1, this.stepT);
      const s = u * u * (3 - 2 * u);
      // The step aims at the current home, which keeps moving while the body turns.
      f.x = this.from.x + (homes[this.stepping * 2] - this.from.x) * s;
      f.z = this.from.z + (homes[this.stepping * 2 + 1] - this.from.z) * s;
      f.lift = Math.sin(Math.PI * u) * STEP_HEIGHT;
      if (u >= 1) {
        f.lift = 0;
        this.stepping = -1;
      }
      return this.feet;
    }
    // Step with the foot that is furthest from where it belongs, if it is too far.
    let far = -1;
    let farD = STEP_AT;
    for (let i = 0; i < 2; i++) {
      const d = Math.hypot(this.feet[i].x - homes[i * 2], this.feet[i].z - homes[i * 2 + 1]);
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far >= 0) {
      this.stepping = far;
      this.stepT = 0;
      this.from.x = this.feet[far].x;
      this.from.z = this.feet[far].z;
    }
    return this.feet;
  }
}
