import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry, Vector3 } from 'three';
import type { Solid } from '../../game/mission/geometry';
import type { Thrown } from '../../game/mission/MissionSimulation';
import { missionGround, solidsNear, WATER_SURFACE } from './ragdoll';
import { poseRod } from './ragdollPose';
import { StickBody } from './stickBody';

/** Bolts in flight or lying where they landed; the oldest lying one is reused. */
const MAX_BOLTS = 6;
const BOLT_LENGTH = 0.13;
const BOLT_RADIUS = 0.02;
const Z_AXIS = new Vector3(0, 0, 1);
const dir = new Vector3();

interface Bolt {
  mesh: Mesh;
  /** The simulation's projectile while it flies along its arc. */
  flight: Thrown | null;
  /** After landing: a rigid body that bounces, skids and lies still. */
  body: StickBody | null;
  landedAt: number;
}
const MAX_RINGS = 4;
const RING_LIFE = 0.8;

/**
 * Presentation of distractions: the thrown bolt along the simulation's arc,
 * then (once the sim has landed it) a rigid body that bounces off the ground
 * and solids, skids and stays lying there; and an expanding ring on the
 * ground showing how far its noise carries. Fixed mesh pools; a landing
 * allocates its small body (an event, not per frame).
 */
export class ThrowEffects {
  readonly root = new Group();
  private readonly bolts: Bolt[] = [];
  private clock = 0;
  private readonly rings: Array<{ mesh: Mesh; material: MeshBasicMaterial; life: number; radius: number }> = [];
  private readonly boltGeo = new BoxGeometry(0.04, 0.04, 0.13);
  private readonly boltMat = new MeshStandardMaterial({ name: 'bolt', color: '#7d8184', metalness: 0.9, roughness: 0.35 });
  private readonly ringGeo = new RingGeometry(0.94, 1, 48);

  /** @param solids the simulation's solids (a landing bolt bounces off them; water swallows it) */
  constructor(private readonly solids: readonly Solid[] = []) {
    this.root.name = 'ThrowEffects';
    this.ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_BOLTS; i++) {
      const mesh = new Mesh(this.boltGeo, this.boltMat);
      mesh.visible = false;
      mesh.castShadow = false;
      this.bolts.push({ mesh, flight: null, body: null, landedAt: 0 });
      this.root.add(mesh);
    }
    for (let i = 0; i < MAX_RINGS; i++) {
      const material = new MeshBasicMaterial({ name: 'noiseRing', color: '#e8ad52', transparent: true, opacity: 0, depthWrite: false, side: DoubleSide });
      const mesh = new Mesh(this.ringGeo, material);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.rings.push({ mesh, material, life: 0, radius: 1 });
      this.root.add(mesh);
    }
  }

  get active(): boolean {
    return this.rings.some((r) => r.life > 0) || this.bolts.some((b) => b.flight !== null || (b.body !== null && !b.body.asleep));
  }

  /** Show the noise of a landing distraction. */
  ring(x: number, z: number, radius: number): void {
    const r = this.rings.reduce((a, b) => (b.life < a.life ? b : a));
    r.life = RING_LIFE;
    r.radius = radius;
    r.mesh.position.set(x, 0.05, z);
    r.mesh.visible = true;
  }

  update(dt: number, projectiles: readonly Thrown[], reduceMotion: boolean): void {
    this.clock += dt;
    // A flight the simulation has finished: the bolt lands and turns physical.
    for (const b of this.bolts) {
      if (b.flight && !projectiles.includes(b.flight)) this.land(b);
    }
    // New flights take a free bolt, else the one that has lain longest.
    for (const p of projectiles) {
      if (this.bolts.some((b) => b.flight === p)) continue;
      let pick: Bolt | null = null;
      for (const b of this.bolts) {
        if (b.flight) continue;
        if (!b.mesh.visible) {
          pick = b;
          break;
        }
        if (!pick || b.landedAt < pick.landedAt) pick = b;
      }
      if (!pick) continue;
      pick.flight = p;
      pick.body = null;
      pick.mesh.visible = true;
    }
    for (const b of this.bolts) {
      const p = b.flight;
      if (p) {
        const u = Math.min(1, p.t / p.duration);
        const dist = Math.hypot(p.toX - p.fromX, p.toZ - p.fromZ);
        const arc = 0.8 + dist * 0.12;
        b.mesh.position.set(p.fromX + (p.toX - p.fromX) * u, 1.45 * (1 - u) + 0.05 * u + arc * 4 * u * (1 - u), p.fromZ + (p.toZ - p.fromZ) * u);
        b.mesh.rotation.set(u * 14, u * 9, 0);
      } else if (b.body && !b.body.asleep) {
        b.body.update(dt);
        poseRod(b.mesh, b.body.pos, Z_AXIS, b.body.roll);
        // Sunk under the harbour water: gone.
        if (b.body.asleep && b.body.pos[1] < -0.3) b.mesh.visible = false;
      }
    }
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life = Math.max(0, r.life - dt);
      const k = 1 - r.life / RING_LIFE;
      r.mesh.scale.setScalar(reduceMotion ? r.radius : Math.max(0.05, r.radius * (0.15 + 0.85 * k)));
      r.material.opacity = 0.6 * (1 - k);
      r.mesh.visible = r.life > 0;
    }
  }

  /** Hand a bolt from its arc to a rigid body, with the arc's end velocity and spin. */
  private land(b: Bolt): void {
    const p = b.flight!;
    b.flight = null;
    b.landedAt = this.clock;
    const dist = Math.hypot(p.toX - p.fromX, p.toZ - p.fromZ);
    const arc = 0.8 + dist * 0.12;
    const d = Math.max(p.duration, 0.05);
    // Arc derivative at u = 1, per second.
    const vx = (p.toX - p.fromX) / d;
    const vz = (p.toZ - p.fromZ) / d;
    const vy = (-1.4 - 4 * arc) / d;
    // Carry on from where the arc was drawn last (its orientation too).
    dir.copy(Z_AXIS).applyEuler(b.mesh.rotation);
    const at = b.mesh.position;
    const body = new StickBody(BOLT_LENGTH, BOLT_RADIUS, { solids: solidsNear(this.solids, p.toX, p.toZ, 1.5), ground: missionGround(this.solids, true), water: WATER_SURFACE });
    body.launch(at.x, Math.max(at.y, BOLT_RADIUS + 0.01), at.z, dir.x, dir.y, dir.z, vx * 0.22, Math.max(vy, -5), vz * 0.22, 14 / d);
    b.body = body;
    poseRod(b.mesh, body.pos, Z_AXIS, 0);
  }

  dispose(): void {
    this.boltGeo.dispose();
    this.boltMat.dispose();
    this.ringGeo.dispose();
    for (const r of this.rings) r.material.dispose();
    this.root.removeFromParent();
  }
}
