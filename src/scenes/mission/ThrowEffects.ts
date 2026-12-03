import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry } from 'three';
import type { Thrown } from '../../game/mission/MissionSimulation';

const MAX_PROJECTILES = 4;
const MAX_RINGS = 4;
const RING_LIFE = 0.8;

/**
 * Presentation of distractions: the thrown bolt along its arc, and an
 * expanding ring on the ground showing how far its noise carries. Fixed pools,
 * no per-frame allocation.
 */
export class ThrowEffects {
  readonly root = new Group();
  private readonly bolts: Mesh[] = [];
  private readonly rings: Array<{ mesh: Mesh; material: MeshBasicMaterial; life: number; radius: number }> = [];
  private readonly boltGeo = new BoxGeometry(0.04, 0.04, 0.13);
  private readonly boltMat = new MeshStandardMaterial({ name: 'bolt', color: '#7d8184', metalness: 0.9, roughness: 0.35 });
  private readonly ringGeo = new RingGeometry(0.94, 1, 48);

  constructor() {
    this.root.name = 'ThrowEffects';
    this.ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const m = new Mesh(this.boltGeo, this.boltMat);
      m.visible = false;
      this.bolts.push(m);
      this.root.add(m);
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
    return this.rings.some((r) => r.life > 0);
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
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const bolt = this.bolts[i];
      const p = projectiles[i];
      bolt.visible = !!p;
      if (!p) continue;
      const u = Math.min(1, p.t / p.duration);
      const dist = Math.hypot(p.toX - p.fromX, p.toZ - p.fromZ);
      const arc = 0.8 + dist * 0.12;
      bolt.position.set(p.fromX + (p.toX - p.fromX) * u, 1.45 * (1 - u) + 0.05 * u + arc * 4 * u * (1 - u), p.fromZ + (p.toZ - p.fromZ) * u);
      bolt.rotation.set(u * 14, u * 9, 0);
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

  dispose(): void {
    this.boltGeo.dispose();
    this.boltMat.dispose();
    this.ringGeo.dispose();
    for (const r of this.rings) r.material.dispose();
    this.root.removeFromParent();
  }
}
