import { PerspectiveCamera, Vector3 } from 'three';
import type { KartPhysics } from '../vehicles/KartPhysics';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { clamp, damp, dampAngle, valueNoise2 } from '../utils/math';

export type CameraMode = 'near' | 'far';

const tmp = new Vector3();
const desired = new Vector3();
const look = new Vector3();

/**
 * Third-person kart camera: smoothed follow with corner anticipation,
 * speed-dependent FOV, drift roll, impact shake, jump compensation,
 * clipping prevention (ray cast against walls/terrain) and a rear view.
 */
export class ChaseCamera {
  readonly camera: PerspectiveCamera;
  mode: CameraMode = 'near';
  shakeEnabled = true;
  private yaw = 0;
  private height = 0;
  private fov = 68;
  private roll = 0;
  private shake = 0;
  private t = 0;
  private readonly pos = new Vector3();
  private readonly target = new Vector3();
  private initialised = false;

  constructor(private readonly physics: PhysicsWorld | null) {
    this.camera = new PerspectiveCamera(68, 16 / 9, 0.1, 2200);
  }

  addShake(amount: number): void {
    if (this.shakeEnabled) this.shake = Math.min(1.2, this.shake + amount);
  }

  reset(k: KartPhysics): void {
    this.initialised = false;
    this.update(k, 1 / 60, false);
  }

  update(k: KartPhysics, dt: number, lookBack: boolean, renderPos?: Vector3): void {
    this.t += dt;
    const kx = renderPos?.x ?? k.x;
    const ky = renderPos?.y ?? k.y;
    const kz = renderPos?.z ?? k.z;
    const speed = Math.abs(k.speed);
    const boosting = k.boostTime > 0 || k.nitroActive;
    // anticipate corners: follow a blend of heading and velocity direction, plus steer lead
    const velYaw = k.planarSpeed > 3 ? Math.atan2(k.vx, k.vz) : k.heading;
    const targetYaw = (k.drifting ? k.heading * 0.6 + velYaw * 0.4 : k.heading) - k.lastSteer * 0.12 + (lookBack ? Math.PI : 0);
    if (!this.initialised) {
      this.yaw = targetYaw;
      this.height = ky;
    }
    this.yaw = lookBack ? targetYaw : dampAngle(this.yaw, targetYaw, k.isSpinning ? 1.2 : 5.5, dt);
    // jump compensation: follow height lazily while airborne
    this.height = damp(this.height, ky, k.grounded ? 8 : 1.6, dt);
    const far = this.mode === 'far';
    const dist = (far ? 8.4 : 6.2) + clamp(speed / 36, 0, 1) * (far ? 2.2 : 1.6) + (boosting ? 0.9 : 0);
    const h = (far ? 3.6 : 2.55) + clamp(speed / 36, 0, 1) * 0.3;
    desired.set(kx - Math.sin(this.yaw) * dist, this.height + h, kz - Math.cos(this.yaw) * dist);
    look.set(kx + Math.sin(this.yaw) * 4, this.height + 1.1, kz + Math.cos(this.yaw) * 4);

    // avoid clipping: cast from the kart to the desired camera position
    if (this.physics) {
      tmp.set(kx, ky + 1.4, kz);
      const dir = desired.clone().sub(tmp);
      const len = dir.length();
      dir.normalize();
      const hit = this.physics.castCameraRay(tmp, dir, len);
      if (hit < len) desired.copy(tmp).addScaledVector(dir, Math.max(1.2, hit - 0.4));
      // never below the ground under the camera
      const g = this.physics.groundHeightBelow(desired.x, desired.y + 4, desired.z, 12);
      if (g !== null && desired.y < g + 0.6) desired.y = g + 0.6;
    }

    if (!this.initialised) {
      this.pos.copy(desired);
      this.target.copy(look);
      this.initialised = true;
    } else {
      const follow = lookBack ? 30 : 9;
      this.pos.x = damp(this.pos.x, desired.x, follow, dt);
      this.pos.y = damp(this.pos.y, desired.y, follow * 0.8, dt);
      this.pos.z = damp(this.pos.z, desired.z, follow, dt);
      this.target.x = damp(this.target.x, look.x, 14, dt);
      this.target.y = damp(this.target.y, look.y, 10, dt);
      this.target.z = damp(this.target.z, look.z, 14, dt);
    }

    // FOV kick for speed / boost
    const fovTarget = 66 + clamp(speed / 38, 0, 1.2) * 10 + (boosting ? 9 : 0);
    this.fov = damp(this.fov, fovTarget, 4, dt);
    this.camera.fov = this.fov;
    // drift roll
    this.roll = damp(this.roll, k.drifting ? k.driftDir * 0.05 : -k.lastSteer * 0.015, 5, dt);
    // shake
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const sAmt = this.shake * this.shake * 0.35 + (boosting ? 0.015 : 0) + (k.grounded && k.surface === 'offroad' ? speed * 0.0012 : 0);
    const sx = valueNoise2(this.t * 22, 0.5) * sAmt;
    const sy = valueNoise2(0.5, this.t * 22) * sAmt;

    this.camera.position.set(this.pos.x + sx, this.pos.y + sy, this.pos.z);
    this.camera.lookAt(this.target);
    this.camera.rotateZ(this.roll);
  }

  /** Raw placement (for cinematics). */
  set(px: number, py: number, pz: number, tx: number, ty: number, tz: number, fov = 55): void {
    this.camera.position.set(px, py, pz);
    this.camera.lookAt(tx, ty, tz);
    this.camera.fov = fov;
    this.pos.set(px, py, pz);
    this.target.set(tx, ty, tz);
  }

  /** After a cinematic, blend smoothly into the chase view. */
  handOver(): void {
    this.initialised = true;
  }
}
