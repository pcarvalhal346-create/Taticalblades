/**
 * Walking gait for the procedural figures (presentation only, pure maths).
 *
 * The leg follows where the foot must be, not a sine wave on its joints. Each
 * foot goes through the phases a human foot does. It lands on the heel with
 * the toes up, rolls flat, then lifts the heel and rolls over the toe before
 * it pushes off. While it touches the ground, the contact point does not
 * move, so the feet never slide. The swing brings the foot forward with the
 * toe clear of the ground and the heel set for the next landing. Leg IK
 * (`solveLeg`) turns the ankle targets into hip and knee angles. The pelvis
 * height comes from the legs' reach, so it rises over the standing leg and
 * dips while both feet are down, like a person's.
 *
 * Units are the figure's bind-pose metres. The frame is the figure's own:
 * origin on the ground under the pelvis, +y up, forward −z. Phase 0 is the
 * left heel landing; the right leg runs half a cycle behind.
 */

/** Ankle pivot height, and the heel and toe tip relative to the ankle (z, forward −z). */
export const FOOT = { ankleY: 0.085, heelZ: 0.1, toeZ: -0.195 } as const;

/** Hip joint height in the bind pose, and the thigh and shin (knee → ankle) lengths. */
export const HIP_Y = 0.92;
export const THIGH = 0.43;
export const SHIN_TO_ANKLE = 0.405;
/** Hip-to-ankle distance with the knee bent by `flex` (rad). */
const legReach = (flex: number) => Math.sqrt(THIGH * THIGH + SHIN_TO_ANKLE * SHIN_TO_ANKLE + 2 * THIGH * SHIN_TO_ANKLE * Math.cos(flex));
const DEG = Math.PI / 180;
/** Knee bend of a relaxed standing figure. */
const STAND_KNEE = 3 * DEG;

export interface GaitParams {
  /** One step (heel to opposite heel), m. */
  step: number;
  /** One full cycle (two steps), m. */
  stride: number;
  /** Fraction of the cycle a foot is on the ground. */
  duty: number;
  /** Foot angle at heel strike (toes up) and at toe-off (toes down), rad. */
  strikePitch: number;
  toeOffPitch: number;
  /** Peak extra ankle lift during the swing, m. */
  swingLift: number;
}

/** Gait for a walking speed (m/s in bind-pose units): longer, brisker steps when faster. Writes into `out` (no allocation per frame). */
export function gaitParams(speed: number, out: GaitParams = { step: 0, stride: 0, duty: 0, strikePitch: 0, toeOffPitch: 0, swingLift: 0 }): GaitParams {
  const v = Math.max(0.3, speed);
  out.step = Math.min(0.74, Math.max(0.36, 0.36 + 0.18 * v));
  out.stride = out.step * 2;
  out.duty = Math.min(0.66, Math.max(0.56, 0.65 - 0.03 * v));
  out.strikePitch = Math.min(0.36, 0.16 + 0.1 * v);
  out.toeOffPitch = Math.min(0.75, 0.38 + 0.14 * v);
  out.swingLift = Math.min(0.09, 0.035 + 0.02 * v);
  return out;
}

export interface FootState {
  /** Ankle position in the figure's frame. */
  x: number;
  y: number;
  z: number;
  /** Foot angle to the ground (rad, + toes up). */
  pitch: number;
  /** On the ground (heel, flat or toe). */
  planted: boolean;
  /**
   * Knee bend (rad) this leg holds when it carries the body. It is the
   * loading-response flexion after heel strike, nearly straight at mid-stance,
   * then bending toward toe-off. The pelvis height is set from it.
   */
  knee: number;
}

export interface GaitPose {
  left: FootState;
  right: FootState;
  /** Hip joint height the legs can reach this instant (pelvis bone = this + 0.02). */
  hipY: number;
}

export function createGaitPose(): GaitPose {
  const foot = (): FootState => ({ x: 0, y: FOOT.ankleY, z: 0, pitch: 0, planted: true, knee: 0 });
  return { left: foot(), right: foot(), hipY: HIP_Y };
}

const smooth = (u: number) => u * u * (3 - 2 * u);
/** Minimum-jerk profile: zero speed and acceleration at both ends. */
const minJerk = (u: number) => u * u * u * (10 + u * (-15 + 6 * u));

// Where the stance phases change, as fractions of the stance.
const FLAT_AT = 0.16;
const HEEL_RISE_AT = 0.58;

/** Knee bend through the stance (fraction u): load on landing, straighten, then fold for push-off. */
export function stanceKnee(u: number): number {
  if (u < 0.2) return (4 + 12 * smooth(u / 0.2)) * DEG;
  if (u < 0.5) return (16 - 11 * smooth((u - 0.2) / 0.3)) * DEG;
  return (5 + 30 * smooth((u - 0.5) / 0.5)) * DEG;
}

/** Ankle (z, y) for a foot pivoting on a ground point at `pz`, offset (oz, oy) from that point when flat, pitched by `a`. */
function pivot(pz: number, oz: number, oy: number, a: number, out: FootState): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  // Same rotation as three.js about +x: toes (−z) go up for a > 0.
  out.y = oy * c - oz * s;
  out.z = pz + oz * c + oy * s;
}

/** Stance foot at cycle phase p ∈ [0, duty], before centring (heel lands at z = 0). */
function stance(p: number, g: GaitParams, out: FootState): void {
  const heelZ = g.stride * p; // the ground slides back under the body
  const u = p / g.duty;
  out.planted = true;
  out.knee = stanceKnee(u);
  if (u < FLAT_AT) {
    out.pitch = g.strikePitch * (1 - smooth(u / FLAT_AT));
    pivot(heelZ, -FOOT.heelZ, FOOT.ankleY, out.pitch, out);
  } else if (u < HEEL_RISE_AT) {
    out.pitch = 0;
    out.y = FOOT.ankleY;
    out.z = heelZ - FOOT.heelZ;
  } else {
    const k = (u - HEEL_RISE_AT) / (1 - HEEL_RISE_AT);
    out.pitch = -g.toeOffPitch * k * k * (2 - k); // heel peels off slowly, then fast
    const toeZ = heelZ - FOOT.heelZ + FOOT.toeZ;
    pivot(toeZ, -FOOT.toeZ, FOOT.ankleY, out.pitch, out);
  }
}

const A = createGaitPose().left;
const B = createGaitPose().left;

/**
 * One foot at cycle phase `p` (any real number; wraps), `amount` 0 … 1 blending
 * from feet together under the hips to the full walk.
 */
export function footAt(p: number, g: GaitParams, side: -1 | 1, amount: number, out: FootState): FootState {
  p -= Math.floor(p);
  // Centre the stance under the hip: as far ahead at heel strike as behind at toe-off.
  stance(0, g, A);
  stance(g.duty, g, B);
  const centre = (A.z + B.z) / 2;
  if (p <= g.duty) {
    stance(p, g, out);
  } else {
    // Swing: from toe-off back to the next heel strike, lifted clear of the ground.
    const u = (p - g.duty) / (1 - g.duty);
    const m = minJerk(u);
    out.planted = false;
    // Free leg: it only limits the pelvis as it reaches for the next landing.
    out.knee = 4 * DEG;
    out.z = B.z + (A.z - B.z) * m;
    // Lift peaks early (the knee folds right after toe-off), then the heel comes down to land.
    const bump = Math.sin(Math.PI * Math.pow(u, 0.8));
    out.y = B.y + (A.y - B.y) * smooth(u) + g.swingLift * bump;
    // Toes come up through the swing, a little past neutral to clear the ground, then set for the strike.
    out.pitch = B.pitch + (A.pitch - B.pitch) * smooth(Math.min(1, u * 1.6)) + 0.12 * bump;
  }
  out.z -= centre;
  // Feet track slightly toward the midline at speed (narrower base).
  const width = 0.098 - 0.022 * amount;
  out.x = side * width;
  if (amount < 1) {
    out.z *= amount;
    out.y = FOOT.ankleY + (out.y - FOOT.ankleY) * amount;
    out.pitch *= amount;
    // Standing: knees almost straight, whatever the phase the walk stopped at.
    out.knee = STAND_KNEE + (out.knee - STAND_KNEE) * amount;
  }
  return out;
}

/** Highest hip joint height from which the leg reaches this ankle with its knee bent `f.knee`. */
export function hipReach(f: FootState, hipX: number): number {
  const r = legReach(f.knee);
  const dx = f.x - hipX;
  const h2 = r * r - dx * dx - f.z * f.z;
  return f.y + Math.sqrt(Math.max(0, h2));
}

/** Polynomial soft minimum: ≤ min(a, b), smooth where a ≈ b (within k). */
export function softMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Both feet and the pelvis height at phase `p` of the left leg. */
export function gaitPose(p: number, g: GaitParams, amount: number, out: GaitPose): GaitPose {
  footAt(p, g, -1, amount, out.left);
  footAt(p + 0.5, g, 1, amount, out.right);
  // The pelvis rides on the leg that reaches least, never above standing
  // height. The swing leg counts too, so that the pelvis has already come
  // down when that heel lands (no drop at heel strike).
  // A soft minimum (never above the hard one, so both feet stay reachable)
  // rounds the hand-over between legs into a smooth rise and fall.
  const k = 1e-4 + 0.05 * amount;
  const hip = softMin(softMin(hipReach(out.left, -0.095), hipReach(out.right, 0.095), k), HIP_Y, 1e-4 + 0.02 * amount);
  out.hipY = hip;
  return out;
}

/** Cycles per second for a speed: the foot on the ground moves back exactly as fast as the body moves forward. */
export function cycleRate(speed: number, g: GaitParams): number {
  return speed / g.stride;
}
