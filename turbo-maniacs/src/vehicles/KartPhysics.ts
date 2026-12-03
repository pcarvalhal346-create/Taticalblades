import type { GroundHit, WallContact } from '../physics/PhysicsWorld';
import type { SurfaceType } from '../tracks/types';
import { approach, clamp, damp, wrapAngle } from '../utils/math';
import { deriveStats, type DerivedStats, type KartStats } from './KartStats';

// Arcade kart controller, stepped at a fixed 60 Hz.
// Position is the ground contact point under the kart centre; heading is yaw
// (forward = (sin yaw, 0, cos yaw)). Velocity is world space. The controller
// asks its environment (Rapier in game, a flat plane in tests) for ground hits
// and wall-constrained movement.

export interface KartInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (brake, then reverse)
  steer: number; // -1..1, + = right
  drift: boolean;
  nitro: boolean;
  item: boolean;
  reset: boolean;
  lookBack: boolean;
}

export function emptyInput(): KartInput {
  return { throttle: 0, brake: 0, steer: 0, drift: false, nitro: false, item: false, reset: false, lookBack: false };
}

export interface KartEnv {
  probeGround(x: number, y: number, z: number, maxDist: number, out: GroundHit): GroundHit;
  move(kart: KartPhysics, dx: number, dy: number, dz: number, ghost: boolean, out: { x: number; y: number; z: number }): WallContact[];
}

export type BoostSource = 'mini' | 'pad' | 'item' | 'start' | 'trick';

export const DRIFT_LEVEL_TIMES = [0.85, 1.75, 2.8] as const;
const DRIFT_BOOST = [
  { time: 0.6, power: 1.22 },
  { time: 1.1, power: 1.3 },
  { time: 1.8, power: 1.38 },
] as const;

const GRAVITY = 30;
const RADIUS = 0.8;

export class KartPhysics {
  readonly stats: DerivedStats;
  // ── state ──
  x = 0; y = 0; z = 0;
  heading = 0;
  vx = 0; vy = 0; vz = 0;
  /** Smoothed ground normal. */
  nx = 0; ny = 1; nz = 0;
  grounded = true;
  airTime = 0;
  surface: SurfaceType = 'road';
  /** Forward speed along the heading (m/s). */
  speed = 0;

  // drift
  drifting = false;
  driftDir = 0;
  driftCharge = 0;
  driftLevel = 0;
  private driftWasHeld = false;
  hopTime = 0;

  // boosts
  boostTime = 0;
  boostPower = 1;
  nitro = 0; // 0..1 energy
  nitroActive = false;

  // status effects
  spinTime = 0;
  spinAngle = 0;
  slipTime = 0;
  shockTime = 0;
  shieldTime = 0;
  ghostTime = 0;
  invulnTime = 0;
  stunTime = 0; // brief loss of control (shockwave)

  // trick
  private rampLaunch = 0;
  trick = false;
  trickSpin = 0;

  // multipliers set by the race (difficulty / rubber band)
  speedScale = 1;
  /** Off-road penalty applied by the track (fraction of top speed). */
  offroadSpeed = 0.62;
  roadGrip = 1;
  offroadGrip = 0.8;

  // events for audio/fx (cleared by consumer)
  impact = 0;
  landed = 0;
  boostStarted: BoostSource | null = null;
  driftReleasedLevel = 0;

  // visual helpers
  wheelSpin = 0;
  steerVisual = 0;
  bodyRoll = 0;
  bodyPitch = 0;
  suspension = 0;
  driftVisualYaw = 0;
  lastSteer = 0;

  private readonly hit: GroundHit = { hit: false, distance: 0, nx: 0, ny: 1, nz: 0, surface: 'road', kick: 0 };
  private groundKick = 0;
  private readonly moveOut = { x: 0, y: 0, z: 0 };
  collider: unknown = null;

  constructor(stats: KartStats) {
    this.stats = deriveStats(stats);
  }

  get radius(): number {
    return RADIUS;
  }

  get forwardX(): number {
    return Math.sin(this.heading);
  }

  get forwardZ(): number {
    return Math.cos(this.heading);
  }

  get planarSpeed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get isSpinning(): boolean {
    return this.spinTime > 0;
  }

  get effectiveTopSpeed(): number {
    return this.stats.topSpeed * this.speedScale;
  }

  place(x: number, y: number, z: number, heading: number): void {
    this.x = x; this.y = y; this.z = z;
    this.heading = heading;
    this.vx = this.vy = this.vz = 0;
    this.speed = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.boostTime = 0;
    this.spinTime = 0;
    this.slipTime = 0;
    this.stunTime = 0;
    this.grounded = true;
    this.airTime = 0;
    this.nx = 0; this.ny = 1; this.nz = 0;
  }

  boost(source: BoostSource, time: number, power: number): void {
    const p = 1 + (power - 1) * this.stats.boostMul;
    if (this.boostTime <= 0 || p >= this.boostPower) this.boostPower = p;
    this.boostTime = Math.max(this.boostTime, time);
    this.boostStarted = source;
  }

  /** Item hit: returns false if absorbed by shield/ghost/invulnerability. */
  spinOut(duration = 1.1, launch = 0): boolean {
    if (this.ghostTime > 0 || this.invulnTime > 0) return false;
    if (this.shieldTime > 0) {
      this.shieldTime = 0;
      this.invulnTime = 0.5;
      return false;
    }
    this.spinTime = duration * this.stats.recovery;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.boostTime = 0;
    this.nitroActive = false;
    if (launch > 0) {
      this.vy = launch;
      this.grounded = false;
    }
    this.invulnTime = this.spinTime + 0.6;
    return true;
  }

  step(dt: number, input: KartInput, env: KartEnv): void {
    this.impact = 0;
    this.landed = 0;
    this.driftReleasedLevel = 0;
    const st = this.stats;
    const controllable = this.spinTime <= 0 && this.stunTime <= 0;
    const steer = controllable ? clamp(input.steer, -1, 1) : 0;
    const throttle = controllable ? clamp(input.throttle, 0, 1) : 0;
    const brake = controllable ? clamp(input.brake, 0, 1) : 0;

    // timers
    this.boostTime = Math.max(0, this.boostTime - dt);
    if (this.boostTime <= 0) this.boostPower = 1;
    this.spinTime = Math.max(0, this.spinTime - dt);
    this.slipTime = Math.max(0, this.slipTime - dt);
    this.shockTime = Math.max(0, this.shockTime - dt);
    this.shieldTime = Math.max(0, this.shieldTime - dt);
    this.ghostTime = Math.max(0, this.ghostTime - dt);
    this.invulnTime = Math.max(0, this.invulnTime - dt);
    this.stunTime = Math.max(0, this.stunTime - dt);
    this.hopTime = Math.max(0, this.hopTime - dt);
    this.rampLaunch = Math.max(0, this.rampLaunch - dt);
    if (this.spinTime > 0) this.spinAngle += dt * 13;
    else this.spinAngle = damp(this.spinAngle, Math.round(this.spinAngle / (Math.PI * 2)) * Math.PI * 2, 8, dt);

    // nitro
    this.nitroActive = controllable && input.nitro && this.nitro > 0.01;
    if (this.nitroActive) this.nitro = Math.max(0, this.nitro - dt * 0.36);

    // ── ground probe ──
    const probeUp = 1.4;
    const wasGrounded = this.grounded;
    const snap = wasGrounded && this.vy < 3 ? 0.7 : 0.08;
    const g = env.probeGround(this.x, this.y + probeUp, this.z, probeUp + snap + Math.max(0, -this.vy * dt), this.hit);
    let groundY = -Infinity;
    if (g.hit) groundY = this.y + probeUp - g.distance;
    const onGround = g.hit && this.y + this.vy * dt <= groundY + snap;

    if (onGround) {
      if (!wasGrounded) {
        this.landed = Math.max(0, -this.vy);
        this.suspension = Math.min(1, this.landed / 14);
        if (this.trick) {
          this.boost('trick', 0.7, 1.25);
          this.trick = false;
        }
      }
      this.grounded = true;
      this.airTime = 0;
      this.surface = g.surface;
      this.groundKick = g.kick;
      this.nx = damp(this.nx, g.nx, 14, dt);
      this.ny = damp(this.ny, g.ny, 14, dt);
      this.nz = damp(this.nz, g.nz, 14, dt);
      const nl = Math.hypot(this.nx, this.ny, this.nz) || 1;
      this.nx /= nl; this.ny /= nl; this.nz /= nl;
      this.y = groundY;
    } else {
      if (wasGrounded) {
        // leaving the ground: ramps add a kick
        const kick = this.groundKick;
        if (kick > 0) {
          this.vy = Math.max(this.vy, 0) + kick;
          this.rampLaunch = 0.45;
        }
      }
      this.grounded = false;
      this.airTime += dt;
      this.nx = damp(this.nx, 0, 3, dt);
      this.ny = damp(this.ny, 1, 3, dt);
      this.nz = damp(this.nz, 0, 3, dt);
    }

    // ── frame ──
    let fx = Math.sin(this.heading);
    let fy = 0;
    let fz = Math.cos(this.heading);
    if (this.grounded) {
      // project forward onto the ground plane
      const d = fx * this.nx + fy * this.ny + fz * this.nz;
      fx -= this.nx * d; fy -= this.ny * d; fz -= this.nz * d;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
    }
    // right = forward × normal
    let rx = fy * this.nz - fz * this.ny;
    let ry = fz * this.nx - fx * this.nz;
    let rz = fx * this.ny - fy * this.nx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;

    let vF = this.vx * fx + this.vy * fy + this.vz * fz;
    let vR = this.vx * rx + this.vy * ry + this.vz * rz;

    // ── surface modifiers ──
    let speedMul = this.speedScale;
    let grip = 11 * this.roadGrip;
    let accelMul = 1;
    const boosting = this.boostTime > 0 || this.nitroActive;
    switch (this.surface) {
      case 'offroad':
        if (!boosting) speedMul *= this.offroadSpeed;
        grip *= this.offroadGrip;
        break;
      case 'ice':
        grip *= 0.22;
        accelMul *= 0.65;
        break;
      case 'slick':
        grip *= 0.18;
        break;
      case 'sticky':
        if (!boosting) speedMul *= 0.55;
        grip *= 1.2;
        break;
      case 'boost':
        if (this.grounded) this.boost('pad', 1.0, 1.36);
        break;
      default:
        break;
    }
    if (this.slipTime > 0) grip *= 0.12;
    if (this.shockTime > 0) speedMul *= 0.62;

    let boostPower = this.boostPower;
    if (this.nitroActive) boostPower = Math.max(boostPower, 1 + 0.3 * this.stats.boostMul);
    const target = st.topSpeed * speedMul * boostPower;

    // ── drift state machine ──
    const driftHeld = controllable && input.drift;
    const driftPressed = driftHeld && !this.driftWasHeld;
    this.driftWasHeld = driftHeld;
    if (driftPressed && this.grounded && !this.drifting) {
      // little hop that starts a drift
      this.vy = 4.2;
      this.grounded = false;
      this.hopTime = 0.3;
    }
    if (driftPressed && !this.grounded && this.rampLaunch > 0 && !this.trick) {
      this.trick = true;
      this.trickSpin = 0;
    }
    if (!this.drifting && driftHeld && Math.abs(steer) > 0.25 && vF > 9 && (this.grounded || this.hopTime > 0)) {
      this.drifting = true;
      this.driftDir = steer > 0 ? 1 : -1;
      this.driftCharge = 0;
      this.driftLevel = 0;
    }
    if (this.drifting) {
      if (!driftHeld) {
        if (this.driftLevel > 0) {
          const b = DRIFT_BOOST[this.driftLevel - 1]!;
          this.boost('mini', b.time, b.power);
          this.driftReleasedLevel = this.driftLevel;
        }
        this.endDrift();
      } else if (vF < 7 || !controllable) {
        this.endDrift();
      } else if (this.grounded) {
        const tight = clamp(steer * this.driftDir, -1, 1);
        this.driftCharge += dt * st.driftRate * (0.75 + 0.45 * Math.max(0, tight)) * (this.surface === 'offroad' ? 0.5 : 1);
        this.driftLevel = this.driftCharge > DRIFT_LEVEL_TIMES[2] ? 3 : this.driftCharge > DRIFT_LEVEL_TIMES[1] ? 2 : this.driftCharge > DRIFT_LEVEL_TIMES[0] ? 1 : 0;
      }
    }

    // ── longitudinal ──
    if (this.grounded) {
      if (throttle > 0 && vF >= -0.5) {
        if (vF < target) {
          const a = st.accel * accelMul * (boosting ? 2.6 : 1) * throttle;
          const ratio = clamp(vF / Math.max(1, target), 0, 1);
          vF += a * (1 - ratio * ratio * 0.92) * dt;
          if (vF > target) vF = target;
        } else {
          vF = approach(vF, target, 14 * dt);
        }
      } else if (brake > 0) {
        if (vF > 0.5) vF = approach(vF, 0, 30 * brake * dt);
        else vF = approach(vF, -9, 12 * brake * dt);
      } else if (throttle > 0 && vF < -0.5) {
        vF = approach(vF, 0, 30 * dt);
      } else if (boosting) {
        vF = approach(vF, target, st.accel * 2 * dt);
      } else {
        vF = approach(vF, 0, (this.surface === 'offroad' ? 9 : 5.5) * dt);
      }
      if (vF > target && !boosting) vF = approach(vF, target, 12 * dt);
      // slope: gravity along forward
      vF -= GRAVITY * 0.55 * fy * dt;
      // lateral grip (drifts slide outward)
      const driftGrip = this.drifting ? 0.28 : 1;
      vR *= Math.exp(-grip * driftGrip * dt);
      if (this.drifting) {
        // gentle outward push sells the slide
        vR += -this.driftDir * Math.min(Math.abs(vF), 30) * 0.08 * dt * 6;
      }
      if (this.spinTime > 0) {
        vF *= Math.exp(-2.4 * dt);
        vR *= Math.exp(-3 * dt);
      }
    } else {
      vF *= Math.exp(-0.08 * dt);
    }

    // ── steering ──
    const absF = Math.abs(vF);
    const speedFactor = clamp(absF / 7, 0, 1) * (1 - 0.22 * clamp((absF - 22) / 14, 0, 1));
    let yawRate = 0;
    if (this.drifting) {
      const tight = clamp(steer * this.driftDir, -1, 1);
      yawRate = this.driftDir * st.turnRate * (0.72 + 0.48 * tight) * 1.05;
    } else {
      yawRate = steer * st.turnRate * speedFactor * (vF >= 0 ? 1 : -1);
      if (this.surface === 'ice' || this.slipTime > 0) yawRate *= 0.85;
    }
    if (!this.grounded) yawRate *= 0.35;
    if (this.slipTime > 0) yawRate += Math.sin(this.slipTime * 18) * 1.6;
    this.heading = wrapAngle(this.heading - yawRate * dt);

    // ── recompose velocity ──
    if (this.grounded) {
      // rotate velocity frame with the new heading so grip acts relative to it
      let nfx = Math.sin(this.heading);
      let nfy = 0;
      let nfz = Math.cos(this.heading);
      const d = nfx * this.nx + nfz * this.nz;
      nfx -= this.nx * d; nfy -= this.ny * d; nfz -= this.nz * d;
      const fl = Math.hypot(nfx, nfy, nfz) || 1;
      nfx /= fl; nfy /= fl; nfz /= fl;
      let nrx = nfy * this.nz - nfz * this.ny;
      let nry = nfz * this.nx - nfx * this.nz;
      let nrz = nfx * this.ny - nfy * this.nx;
      const nrl = Math.hypot(nrx, nry, nrz) || 1;
      nrx /= nrl; nry /= nrl; nrz /= nrl;
      this.vx = nfx * vF + nrx * vR;
      this.vy = this.vy > 0.5 && !onGround ? this.vy : nfy * vF + nry * vR;
      this.vz = nfz * vF + nrz * vR;
      fx = nfx; fz = nfz; rx = nrx; rz = nrz;
    } else {
      this.vy -= GRAVITY * dt;
      if (this.trick) this.trickSpin = Math.min(Math.PI * 2, this.trickSpin + dt * 14);
    }
    this.speed = this.vx * Math.sin(this.heading) + this.vz * Math.cos(this.heading);

    // ── move with collisions ──
    const out = this.moveOut;
    const contacts = env.move(this, this.vx * dt, this.vy * dt, this.vz * dt, this.ghostTime > 0, out);
    this.x += out.x;
    this.z += out.z;
    this.y += this.grounded ? 0 : out.y;
    for (const c of contacts) {
      const vn = this.vx * c.nx + this.vz * c.nz;
      if (vn < 0) {
        const bounce = c.hazard >= 0 ? 0.6 : 0.35;
        this.vx -= c.nx * vn * (1 + bounce);
        this.vz -= c.nz * vn * (1 + bounce);
        this.vx *= 0.93;
        this.vz *= 0.93;
        this.impact = Math.max(this.impact, -vn);
        if (-vn > 7 && this.drifting) this.endDrift();
        // nudge heading along the wall so the kart doesn't stay pinned
        const tx = -c.nz;
        const tz = c.nx;
        const along = Math.sin(this.heading) * tx + Math.cos(this.heading) * tz;
        const targetHeading = Math.atan2(tx * Math.sign(along || 1), tz * Math.sign(along || 1));
        if (-vn > 3 && Math.abs(along) > 0.35) this.heading = wrapAngle(this.heading + wrapAngle(targetHeading - this.heading) * 0.25);
      }
    }
    this.contacts = contacts;

    // ── visual state ──
    this.wheelSpin += (this.speed * dt) / 0.32;
    this.steerVisual = damp(this.steerVisual, (this.drifting ? this.driftDir * 0.35 : 0) + steer * 0.45, 12, dt);
    const lateralAccel = this.grounded ? yawRate * vF : 0;
    this.bodyRoll = damp(this.bodyRoll, clamp(lateralAccel * 0.012, -0.16, 0.16) + (this.drifting ? this.driftDir * 0.06 : 0), 8, dt);
    this.bodyPitch = damp(this.bodyPitch, clamp((throttle - brake) * -0.03 - (boosting ? 0.04 : 0), -0.08, 0.08), 6, dt);
    this.suspension = damp(this.suspension, 0, 7, dt);
    this.driftVisualYaw = damp(this.driftVisualYaw, this.drifting ? this.driftDir * -0.42 : 0, 9, dt);
    this.lastSteer = steer;
    void rx; void rz;
  }

  contacts: WallContact[] = [];

  private endDrift(): void {
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.driftDir = 0;
  }
}
