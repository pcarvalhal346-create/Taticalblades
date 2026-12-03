import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Blending,
} from 'three';
import { particleTexture } from '../rendering/textures';

// CPU-simulated, GPU-rendered pooled particles (one draw call per blend mode).
// The pool size comes from the quality preset; when full, the oldest slot is
// recycled, so the particle density is always bounded.

const tmpColor = new Color();

export interface EmitOptions {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  spread?: number;
  color: string | number;
  size: number;
  life: number;
  gravity?: number;
  drag?: number;
  grow?: number;
  count?: number;
}

class ParticlePool {
  readonly points: Points;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private readonly grow: Float32Array;
  private readonly baseSize: Float32Array;
  private cursor = 0;
  private alive = 0;

  constructor(readonly capacity: number, blending: Blending, fade: number) {
    const g = new BufferGeometry();
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grow = new Float32Array(capacity);
    this.baseSize = new Float32Array(capacity);
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('color', new BufferAttribute(this.col, 3));
    g.setAttribute('size', new BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new BufferAttribute(this.alpha, 1));
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      uniforms: { map: { value: particleTexture() }, fade: { value: fade }, scale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha; attribute vec3 color;
        varying vec3 vColor; varying float vAlpha;
        uniform float scale;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vColor = color;
          // fade out particles right in front of the lens (no screen-filling blobs)
          vAlpha = alpha * smoothstep(1.5, 7.0, -mv.z);
          gl_PointSize = min(size * scale / max(1.0, -mv.z), scale * 0.35);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; uniform float fade;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor * (1.0 + fade), t.a * vAlpha);
          if (gl_FragColor.a < 0.01) discard;
        }
      `,
    });
    this.points = new Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(o: EmitOptions): void {
    const n = o.count ?? 1;
    tmpColor.set(o.color);
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const sp = o.spread ?? 0;
      this.pos[i * 3] = o.x + (Math.random() - 0.5) * sp * 0.3;
      this.pos[i * 3 + 1] = o.y + (Math.random() - 0.5) * sp * 0.3;
      this.pos[i * 3 + 2] = o.z + (Math.random() - 0.5) * sp * 0.3;
      this.vel[i * 3] = (o.vx ?? 0) + (Math.random() - 0.5) * sp;
      this.vel[i * 3 + 1] = (o.vy ?? 0) + (Math.random() - 0.5) * sp;
      this.vel[i * 3 + 2] = (o.vz ?? 0) + (Math.random() - 0.5) * sp;
      this.col[i * 3] = tmpColor.r;
      this.col[i * 3 + 1] = tmpColor.g;
      this.col[i * 3 + 2] = tmpColor.b;
      const life = o.life * (0.7 + Math.random() * 0.6);
      if (this.life[i]! <= 0) this.alive++;
      this.life[i] = life;
      this.maxLife[i] = life;
      this.baseSize[i] = o.size * (0.7 + Math.random() * 0.6);
      this.gravity[i] = o.gravity ?? 0;
      this.drag[i] = o.drag ?? 0;
      this.grow[i] = o.grow ?? 0;
    }
  }

  update(dt: number): void {
    if (this.alive <= 0) return;
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      let l = this.life[i]!;
      if (l <= 0) {
        if (this.alpha[i] !== 0) { this.alpha[i] = 0; this.size[i] = 0; }
        continue;
      }
      l -= dt;
      this.life[i] = l;
      if (l <= 0) { this.alpha[i] = 0; this.size[i] = 0; continue; }
      alive++;
      const d = Math.exp(-this.drag[i]! * dt);
      this.vel[i * 3]! *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1]! * d - this.gravity[i]! * dt;
      this.vel[i * 3 + 2]! *= d;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      const t = l / this.maxLife[i]!;
      this.alpha[i] = Math.min(1, t * 2.2);
      this.size[i] = this.baseSize[i]! * (1 + (1 - t) * this.grow[i]!);
    }
    this.alive = alive;
    const g = this.points.geometry;
    g.attributes.position!.needsUpdate = true;
    g.attributes.color!.needsUpdate = true;
    g.attributes.size!.needsUpdate = true;
    g.attributes.alpha!.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as ShaderMaterial).dispose();
  }
}

export class ParticleSystem {
  /** Glowing: sparks, boosts, explosions, pickups. */
  readonly glow: ParticlePool;
  /** Soft: dust, smoke, splashes, snow. */
  readonly soft: ParticlePool;

  constructor(budget: number) {
    this.glow = new ParticlePool(Math.round(budget * 0.55), AdditiveBlending, 0.6);
    this.soft = new ParticlePool(Math.round(budget * 0.45), NormalBlending, 0);
  }

  get objects(): Points[] {
    return [this.glow.points, this.soft.points];
  }

  setScale(viewportHeight: number): void {
    for (const p of [this.glow, this.soft]) (p.points.material as ShaderMaterial).uniforms.scale!.value = viewportHeight * 0.6;
  }

  burst(x: number, y: number, z: number, color: string, count: number, speed: number, size = 0.5, life = 0.6): void {
    this.glow.emit({ x, y, z, spread: speed, color, size, life, gravity: 6, drag: 2, count });
  }

  smoke(x: number, y: number, z: number, color: string, size = 1.2, life = 1.2, count = 1): void {
    this.soft.emit({ x, y, z, vy: 1.2, spread: 1.2, color, size, life, drag: 1.5, grow: 1.8, count });
  }

  update(dt: number): void {
    this.glow.update(dt);
    this.soft.update(dt);
  }

  dispose(): void {
    this.glow.dispose();
    this.soft.dispose();
  }
}
