import { AdditiveBlending, BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Vector3, type PerspectiveCamera } from 'three';

/** Riscos de ar que passam pela câmara a alta velocidade. */
export class SpeedLines {
  readonly mesh: LineSegments<BufferGeometry, LineBasicMaterial>;
  private readonly p: Float32Array;
  private readonly arr: Float32Array;
  private readonly v = new Vector3();

  constructor(private readonly n: number) {
    this.p = new Float32Array(n * 3);
    this.arr = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) this.seed(i, -Math.random() * 40);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.arr, 3));
    this.mesh = new LineSegments(g, new LineBasicMaterial({ color: 0xfff3df, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, fog: false }));
    this.mesh.frustumCulled = false;
  }

  private seed(i: number, z: number): void {
    const a = Math.random() * Math.PI * 2, r = 2.6 + Math.random() * 6;
    this.p[i * 3] = Math.cos(a) * r; this.p[i * 3 + 1] = Math.sin(a) * r * 0.62; this.p[i * 3 + 2] = z;
  }

  update(camera: PerspectiveCamera, speed: number, strength: number, dt: number): void {
    this.mesh.material.opacity = strength * 0.42;
    this.mesh.visible = strength > 0.02;
    if (!this.mesh.visible) return;
    const len = 0.6 + strength * 3.4;
    for (let i = 0; i < this.n; i++) {
      this.p[i * 3 + 2]! += speed * dt * 0.8;
      if (this.p[i * 3 + 2]! > 0) this.seed(i, -34 - Math.random() * 10);
      for (const [o, dz] of [[0, 0], [3, -len]] as const) {
        this.v.set(this.p[i * 3]!, this.p[i * 3 + 1]!, this.p[i * 3 + 2]! + dz).applyMatrix4(camera.matrixWorld);
        this.arr[i * 6 + o] = this.v.x; this.arr[i * 6 + o + 1] = this.v.y; this.arr[i * 6 + o + 2] = this.v.z;
      }
    }
    this.mesh.geometry.getAttribute('position').needsUpdate = true;
  }
}
