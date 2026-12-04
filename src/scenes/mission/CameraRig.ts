/**
 * First-person camera motion (presentation only; the simulation owns the
 * player's position and stance). Pure maths, frame-rate independent:
 *  - eye height eases between stand and crouch with a critically damped
 *    spring (smooth start and stop, no overshoot),
 *  - head bob is driven by distance walked, so its rhythm follows the
 *    footsteps at any speed or frame rate: a dip at each footfall, a sway
 *    from foot to foot and a slight roll,
 *  - idle breathing (a slow rise and a hint of pitch),
 *  - a small roll into strafes and a few percent of extra field of view
 *    while running.
 * Everything except the eye height scales with `motion` (0 = off; the
 * *Camera motion* setting, forced to 0 by *Reduce motion*).
 */

export interface CameraMotionInput {
  dt: number;
  x: number;
  z: number;
  /** View yaw (rad), for the strafe direction. */
  yaw: number;
  /** Ground speed (m/s). */
  speed: number;
  running: boolean;
  /** Target eye height (stand or crouch). */
  eyeTarget: number;
  /** 0…1 strength of the optional motion. */
  motion: number;
}

export interface CameraMotionOutput {
  eyeY: number;
  /** Sideways offset along the view's right vector (m). */
  side: number;
  pitch: number;
  roll: number;
  fovScale: number;
}

/** Exponential approach, independent of the step size. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return target + (current - target) * Math.exp(-lambda * dt);
}

/**
 * Critically damped spring toward `target` reaching it in about
 * `smoothTime` seconds (Game Programming Gems 4, 1.10). Returns the new
 * value and updates `state.v`.
 */
export function smoothDamp(current: number, target: number, state: { v: number }, smoothTime: number, dt: number): number {
  if (dt <= 0) return current;
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (state.v + omega * change) * dt;
  state.v = (state.v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

const RUN_SPEED = 4.6;

export class CameraRig {
  readonly out: CameraMotionOutput = { eyeY: 1.62, side: 0, pitch: 0, roll: 0, fovScale: 1 };
  private eye = 1.62;
  private readonly eyeV = { v: 0 };
  private amp = 0;
  private readonly ampV = { v: 0 };
  /** Step phase: advances by π per footstep. */
  private phase = 0;
  private time = 0;
  private roll = 0;
  private fov = 1;
  private readonly fovV = { v: 0 };
  private lastX: number | null = null;
  private lastZ = 0;

  reset(eye: number): void {
    this.eye = eye;
    this.eyeV.v = 0;
    this.amp = 0;
    this.lastX = null;
    this.roll = 0;
    this.fov = 1;
  }

  update(i: CameraMotionInput): CameraMotionOutput {
    const dt = Math.max(0, Math.min(0.1, i.dt));
    this.time += dt;
    this.eye = smoothDamp(this.eye, i.eyeTarget, this.eyeV, 0.16, dt);
    const m = Math.max(0, Math.min(1, i.motion));

    // Distance walked this step (teleports and respawns are ignored).
    let dist = 0;
    let lateral = 0;
    if (this.lastX !== null && dt > 0) {
      const dx = i.x - this.lastX;
      const dz = i.z - this.lastZ;
      dist = Math.hypot(dx, dz);
      if (dist > 1) dist = 0;
      // View right vector for yaw (camera looks down −z at yaw 0).
      lateral = dist > 0 ? (dx * Math.cos(i.yaw) - dz * Math.sin(i.yaw)) / dt : 0;
    }
    this.lastX = i.x;
    this.lastZ = i.z;

    const walk = Math.min(1, i.speed / RUN_SPEED);
    this.amp = smoothDamp(this.amp, i.speed > 0.15 ? 0.45 + 0.55 * walk : 0, this.ampV, 0.22, dt);
    const stride = 0.72 + 0.28 * walk;
    this.phase += (dist / stride) * Math.PI;
    const s = Math.sin(this.phase);
    const a = this.amp * m;
    const breath = Math.sin(this.time * 1.25) * (1 - Math.min(1, this.amp * 2)) * m;

    this.roll = damp(this.roll, -Math.max(-1, Math.min(1, lateral / 2.4)) * 0.012 * m, 8, dt);
    const fovTarget = i.running && i.speed > RUN_SPEED * 0.7 ? 1 + 0.045 * m : 1;
    this.fov = smoothDamp(this.fov, fovTarget, this.fovV, 0.35, dt);

    const o = this.out;
    o.eyeY = this.eye + 0.032 * a * (Math.abs(s) - 0.64) + 0.0035 * breath;
    o.side = 0.014 * a * s;
    o.roll = this.roll + 0.0055 * a * s;
    o.pitch = 0.0022 * Math.sin(this.time * 1.25 + 0.7) * (1 - Math.min(1, this.amp * 2)) * m - 0.004 * a * Math.abs(Math.cos(this.phase));
    o.fovScale = this.fov;
    return o;
  }
}
