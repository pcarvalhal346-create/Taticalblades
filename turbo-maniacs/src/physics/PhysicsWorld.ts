import RAPIER from '@dimforge/rapier3d-compat';
import type { SurfaceType } from '../tracks/types';

// Rapier is used for every collision query in the game:
//   - ground probing (ray casts against road/terrain/ramp/bridge colliders),
//   - kart movement against walls and obstacles (kinematic character controller),
//   - moving hazards (kinematic colliders updated each fixed step).
// Kart dynamics themselves are an arcade controller (vehicles/KartPhysics.ts),
// which is the standard way to get responsive kart handling.

export const GROUP_GROUND = 0x0001;
export const GROUP_WALL = 0x0002;
export const GROUP_HAZARD = 0x0004;
export const GROUP_KART = 0x0008;

/** Rapier interaction groups: (membership << 16) | filter. */
export function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface GroundHit {
  hit: boolean;
  distance: number;
  nx: number;
  ny: number;
  nz: number;
  surface: SurfaceType;
  /** Upward kick (m/s) granted when leaving this collider (ramps). */
  kick: number;
}

export interface WallContact {
  nx: number;
  nz: number;
  /** Hazard id when the contact was with a hazard collider, else -1. */
  hazard: number;
}

let initPromise: Promise<void> | null = null;

export function initPhysics(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

export class PhysicsWorld {
  readonly world: RAPIER.World;
  private readonly surfaces = new Map<number, SurfaceType>();
  private readonly hazardIds = new Map<number, number>();
  private readonly kicks = new Map<number, number>();
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly groundGroups = groups(GROUP_KART, GROUP_GROUND);
  private readonly moveGroupsAll = groups(GROUP_KART, GROUP_WALL | GROUP_HAZARD);
  private readonly moveGroupsWalls = groups(GROUP_KART, GROUP_WALL);
  readonly contacts: WallContact[] = [];
  private disabledGround = new Set<number>();

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.world.timestep = 1 / 60;
    this.controller = this.world.createCharacterController(0.02);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setSlideEnabled(true);
    this.controller.disableAutostep();
    this.controller.disableSnapToGround();
    this.controller.setMaxSlopeClimbAngle((80 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((85 * Math.PI) / 180);
  }

  addTrimesh(vertices: Float32Array, indices: Uint32Array, surface: SurfaceType, group = GROUP_GROUND): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(groups(group, 0xffff));
    const c = this.world.createCollider(desc);
    this.surfaces.set(c.handle, surface);
    return c;
  }

  addHeightfield(nrows: number, ncols: number, heights: Float32Array, sizeX: number, sizeZ: number, cx: number, cz: number, surface: SurfaceType): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, { x: sizeX, y: 1, z: sizeZ })
      .setTranslation(cx, 0, cz)
      .setCollisionGroups(groups(GROUP_GROUND, 0xffff));
    const c = this.world.createCollider(desc);
    this.surfaces.set(c.handle, surface);
    return c;
  }

  /** Oriented box (yaw only) — walls, crates, ramps sides. */
  addBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw: number, group = GROUP_WALL, surface: SurfaceType = 'road'): RAPIER.Collider {
    const q = yawQuat(yaw);
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setRotation(q)
      .setCollisionGroups(groups(group, 0xffff));
    const c = this.world.createCollider(desc);
    this.surfaces.set(c.handle, surface);
    return c;
  }

  addCylinder(x: number, y: number, z: number, radius: number, halfHeight: number, group = GROUP_WALL): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius).setTranslation(x, y, z).setCollisionGroups(groups(group, 0xffff));
    return this.world.createCollider(desc);
  }

  addBall(x: number, y: number, z: number, radius: number, group = GROUP_HAZARD): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.ball(radius).setTranslation(x, y, z).setCollisionGroups(groups(group, 0xffff));
    return this.world.createCollider(desc);
  }

  setKick(collider: RAPIER.Collider, kick: number): void {
    this.kicks.set(collider.handle, kick);
  }

  registerHazard(collider: RAPIER.Collider, hazardId: number): void {
    this.hazardIds.set(collider.handle, hazardId);
  }

  setGroundEnabled(collider: RAPIER.Collider, enabled: boolean): void {
    collider.setEnabled(enabled);
    if (enabled) this.disabledGround.delete(collider.handle);
    else this.disabledGround.add(collider.handle);
  }

  /** Kart body: a kinematic ball collider moved by the character controller. */
  createKartCollider(x: number, y: number, z: number, radius: number): RAPIER.Collider {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z));
    const desc = RAPIER.ColliderDesc.ball(radius).setCollisionGroups(groups(GROUP_KART, GROUP_WALL | GROUP_HAZARD));
    return this.world.createCollider(desc, body);
  }

  /**
   * Cast a ray straight down from (x, y, z). Fills `out` with the closest
   * ground surface within maxDist.
   */
  probeGround(x: number, y: number, z: number, maxDist: number, out: GroundHit): GroundHit {
    this.ray.origin.x = x;
    this.ray.origin.y = y;
    this.ray.origin.z = z;
    this.ray.dir.x = 0;
    this.ray.dir.y = -1;
    this.ray.dir.z = 0;
    const hit = this.world.castRayAndGetNormal(this.ray, maxDist, true, undefined, this.groundGroups);
    if (!hit) {
      out.hit = false;
      out.distance = maxDist;
      out.nx = 0; out.ny = 1; out.nz = 0;
      out.surface = 'offroad';
      out.kick = 0;
      return out;
    }
    out.hit = true;
    out.distance = hit.timeOfImpact;
    out.nx = hit.normal.x;
    out.ny = hit.normal.y;
    out.nz = hit.normal.z;
    // Heightfields/trimeshes can return the back-face normal; ground always faces up.
    if (out.ny < 0) { out.nx = -out.nx; out.ny = -out.ny; out.nz = -out.nz; }
    out.surface = this.surfaces.get(hit.collider.handle) ?? 'road';
    out.kick = this.kicks.get(hit.collider.handle) ?? 0;
    return out;
  }

  private readonly camRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private readonly camGroups = groups(GROUP_KART, GROUP_WALL | GROUP_GROUND);

  /** Distance to the first wall/ground along a ray (Infinity if none). */
  castCameraRay(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, maxLen: number): number {
    this.camRay.origin.x = o.x; this.camRay.origin.y = o.y; this.camRay.origin.z = o.z;
    this.camRay.dir.x = d.x; this.camRay.dir.y = d.y; this.camRay.dir.z = d.z;
    const hit = this.world.castRay(this.camRay, maxLen, true, undefined, this.camGroups);
    return hit ? hit.timeOfImpact : Infinity;
  }

  /** Ground height below a point (null if nothing within maxDist). */
  groundHeightBelow(x: number, y: number, z: number, maxDist: number): number | null {
    this.camRay.origin.x = x; this.camRay.origin.y = y; this.camRay.origin.z = z;
    this.camRay.dir.x = 0; this.camRay.dir.y = -1; this.camRay.dir.z = 0;
    const hit = this.world.castRay(this.camRay, maxDist, true, undefined, this.groundGroups);
    return hit ? y - hit.timeOfImpact : null;
  }

  /**
   * Move a kart collider by (dx, dy, dz) against walls/hazards. Returns the
   * allowed translation in `out` and fills `this.contacts`.
   */
  moveKart(collider: RAPIER.Collider, dx: number, dy: number, dz: number, ghost: boolean, out: { x: number; y: number; z: number }): void {
    this.controller.computeColliderMovement(
      collider,
      { x: dx, y: dy, z: dz },
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      ghost ? this.moveGroupsWalls : this.moveGroupsAll,
    );
    const m = this.controller.computedMovement();
    out.x = m.x;
    out.y = m.y;
    out.z = m.z;
    this.contacts.length = 0;
    const n = this.controller.numComputedCollisions();
    for (let i = 0; i < n; i++) {
      const c = this.controller.computedCollision(i);
      if (!c) continue;
      // normal2 is on the obstacle, pointing back towards the kart
      const nx = c.normal2.x;
      const nz = c.normal2.z;
      const len = Math.hypot(nx, nz);
      if (len < 0.3) continue; // floor/ceiling contact of an obstacle top, ignore
      const handle = c.collider?.handle ?? -1;
      this.contacts.push({ nx: nx / len, nz: nz / len, hazard: this.hazardIds.get(handle) ?? -1 });
    }
  }

  setKartPosition(collider: RAPIER.Collider, x: number, y: number, z: number): void {
    const body = collider.parent();
    if (body) body.setTranslation({ x, y, z }, false);
  }

  /** Advance the broad-phase so moved colliders are visible to queries. */
  step(): void {
    this.world.step();
  }

  dispose(): void {
    this.controller.free();
    this.world.free();
  }
}

function yawQuat(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}
