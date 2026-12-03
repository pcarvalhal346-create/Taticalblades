import { BufferAttribute, BufferGeometry, Points, PointsMaterial, type Texture } from 'three';
import { radialTexture } from './missionTextures';

const COUNT = 36;

/**
 * Stylised, short-lived particle burst for lethal takedowns (only when the
 * player enabled blood effects). Fixed-size buffers: no per-frame allocation.
 */
export class ImpactEffects {
  readonly points: Points;
  private readonly positions = new Float32Array(COUNT * 3);
  private readonly velocity = new Float32Array(COUNT * 3);
  private readonly material: PointsMaterial;
  private readonly sprite: Texture = radialTexture(32, 0.35, 1);
  private life = 0;

  constructor() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.positions, 3));
    this.material = new PointsMaterial({ color: '#5c0d0d', map: this.sprite, size: 0.05, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.name = 'ImpactEffects';
  }

  get active(): boolean {
    return this.life > 0;
  }

  /** Burst at (x, y, z), spraying mostly along the (dx, dz) direction. */
  burst(x: number, y: number, z: number, dx: number, dz: number): void {
    for (let i = 0; i < COUNT; i++) {
      // Deterministic spread (golden-angle sequence) keeps effects reproducible.
      const a = i * 2.39996;
      const r = ((i * 37) % 11) / 11;
      this.positions.set([x, y, z], i * 3);
      this.velocity[i * 3] = dx * (0.6 + r * 0.8) + Math.cos(a) * 0.5;
      this.velocity[i * 3 + 1] = 0.6 + r * 1.2;
      this.velocity[i * 3 + 2] = dz * (0.6 + r * 0.8) + Math.sin(a) * 0.5;
    }
    this.life = 0.9;
    this.points.visible = true;
  }

  update(dt: number): void {
    if (this.life <= 0) return;
    this.life -= dt;
    const p = this.positions;
    for (let i = 0; i < COUNT; i++) {
      const k = i * 3;
      this.velocity[k + 1] -= 9.8 * dt;
      p[k] += this.velocity[k] * dt;
      p[k + 1] = Math.max(0.01, p[k + 1] + this.velocity[k + 1] * dt);
      p[k + 2] += this.velocity[k + 2] * dt;
    }
    (this.points.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    this.material.opacity = Math.max(0, Math.min(1, this.life / 0.5));
    if (this.life <= 0) this.points.visible = false;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.sprite.dispose();
    this.points.removeFromParent();
  }
}
