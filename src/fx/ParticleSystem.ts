import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Group, NormalBlending, Points, ShaderMaterial, type Blending } from 'three';

interface EmitOpts { x: number; y: number; z: number; vx?: number; vy?: number; vz?: number; size: number; grow?: number; life: number; color: number; alpha?: number; gravity?: number; drag?: number }

/** Reserva circular de partículas numa única draw call: nunca aloca durante a corrida. */
class Pool {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly pos: Float32Array; private readonly col: Float32Array; private readonly size: Float32Array;
  private readonly vel: Float32Array; private readonly life: Float32Array; private readonly max: Float32Array;
  private readonly grow: Float32Array; private readonly alpha: Float32Array; private readonly grav: Float32Array; private readonly drag: Float32Array;
  private head = 0;
  private readonly tmp = new Color();
  private live = 0;

  constructor(private readonly n: number, blending: Blending, soft: number) {
    const a = (k: number): Float32Array => new Float32Array(n * k);
    this.pos = a(3); this.col = a(4); this.size = a(1); this.vel = a(3); this.life = a(1); this.max = a(1);
    this.grow = a(1); this.alpha = a(1); this.grav = a(1); this.drag = a(1);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('aCol', new BufferAttribute(this.col, 4));
    g.setAttribute('aSize', new BufferAttribute(this.size, 1));
    this.points = new Points(g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: 'attribute vec4 aCol; attribute float aSize; varying vec4 vCol; uniform float uScale; void main(){ vCol=aCol; vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; gl_PointSize=aCol.a<=0.0?0.0:min(260.0,aSize*uScale/max(0.3,-m.z)); }',
      fragmentShader: `varying vec4 vCol; void main(){ float d=length(gl_PointCoord-0.5)*2.0; float a=smoothstep(1.0,${soft.toFixed(2)},d)*vCol.a; if(a<0.004) discard; gl_FragColor=vec4(vCol.rgb,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }));
    this.points.frustumCulled = false;
  }

  emit(o: EmitOpts): void {
    const i = this.head;
    this.head = (i + 1) % this.n;
    this.pos[i * 3] = o.x; this.pos[i * 3 + 1] = o.y; this.pos[i * 3 + 2] = o.z;
    this.vel[i * 3] = o.vx ?? 0; this.vel[i * 3 + 1] = o.vy ?? 0; this.vel[i * 3 + 2] = o.vz ?? 0;
    this.tmp.set(o.color);
    this.col[i * 4] = this.tmp.r; this.col[i * 4 + 1] = this.tmp.g; this.col[i * 4 + 2] = this.tmp.b;
    this.size[i] = o.size; this.grow[i] = o.grow ?? 0; this.alpha[i] = o.alpha ?? 1;
    this.life[i] = this.max[i] = o.life; this.grav[i] = o.gravity ?? 0; this.drag[i] = o.drag ?? 0;
    this.live = Math.max(this.live, o.life);
  }

  update(dt: number): void {
    this.points.visible = this.live > 0;
    if (this.live <= 0) return;
    this.live -= dt;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      const k = Math.max(0, this.life[i]! / this.max[i]!);
      const d = Math.exp(-this.drag[i]! * dt);
      const j = i * 3;
      this.vel[j]! *= d; this.vel[j + 2]! *= d;
      this.vel[j + 1] = this.vel[j + 1]! * d - this.grav[i]! * dt;
      this.pos[j]! += this.vel[j]! * dt; this.pos[j + 1]! += this.vel[j + 1]! * dt; this.pos[j + 2]! += this.vel[j + 2]! * dt;
      this.size[i]! += this.grow[i]! * dt;
      this.col[i * 4 + 3] = this.alpha[i]! * k;
    }
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('aCol').needsUpdate = true;
    g.getAttribute('aSize').needsUpdate = true;
  }
}

export class ParticleSystem {
  readonly group = new Group();
  private readonly glow: Pool;
  private readonly smoke: Pool;

  constructor(readonly density: number) {
    this.glow = new Pool(Math.round(700 * density) + 100, AdditiveBlending, 0.1);
    this.smoke = new Pool(Math.round(420 * density) + 80, NormalBlending, 0.0);
    this.group.add(this.smoke.points, this.glow.points);
  }

  setViewport(height: number, fovRad: number): void {
    const s = height / (2 * Math.tan(fovRad / 2));
    this.glow.points.material.uniforms.uScale!.value = s;
    this.smoke.points.material.uniforms.uScale!.value = s;
  }

  update(dt: number): void { this.glow.update(dt); this.smoke.update(dt); }

  private count(n: number): number { return Math.max(1, Math.round(n * this.density)); }

  sparks(x: number, y: number, z: number, vx: number, vz: number, n: number, color = 0xffb347): void {
    for (let i = this.count(n); i--;) {
      const r = Math.random, s = 3 + r() * 9;
      this.glow.emit({
        x, y, z, vx: vx * (0.35 + r() * 0.4) + (r() - 0.5) * s, vy: 1.5 + r() * 6, vz: vz * (0.35 + r() * 0.4) + (r() - 0.5) * s,
        size: 0.05 + r() * 0.08, life: 0.25 + r() * 0.45, color: r() > 0.4 ? color : 0xfff1c9, gravity: 18, drag: 0.8,
      });
    }
  }

  puff(x: number, y: number, z: number, vx: number, vz: number, size: number, color: number, alpha = 0.4, life = 0.8): void {
    const r = Math.random;
    this.smoke.emit({ x: x + (r() - 0.5) * 0.3, y, z: z + (r() - 0.5) * 0.3, vx: vx + (r() - 0.5) * 2, vy: 0.5 + r() * 1.2, vz: vz + (r() - 0.5) * 2, size, grow: size * 2.6, life: life * (0.7 + r() * 0.6), color, alpha, drag: 1.6 });
  }

  burst(x: number, y: number, z: number, vx: number, vz: number, n: number, color: number): void {
    for (let i = this.count(n); i--;) this.puff(x, y + Math.random() * 0.6, z, vx * 0.5 + (Math.random() - 0.5) * 7, vz * 0.5 + (Math.random() - 0.5) * 7, 0.7, color, 0.5, 1);
  }

  flame(x: number, y: number, z: number, vx: number, vz: number, color: number, power: number): void {
    const r = Math.random;
    this.glow.emit({ x, y, z, vx: vx + (r() - 0.5) * 1.5, vy: (r() - 0.4) * 1.2, vz: vz + (r() - 0.5) * 1.5, size: 0.16 + power * 0.12, grow: -0.3, life: 0.16 + r() * 0.12, color, alpha: 0.85, drag: 2 });
  }

  impact(x: number, y: number, z: number, vx: number, vz: number, color: number): void {
    this.glow.emit({ x, y, z, vx, vz, size: 0.6, grow: 9, life: 0.16, color, alpha: 0.75 });
    this.sparks(x, y, z, vx, vz, 12, color);
  }
}
